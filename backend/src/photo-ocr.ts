import path from "node:path";
import { randomUUID } from "node:crypto";
import { storage } from "./files";
import {
  ClassModel,
  JobModel,
  PageModel,
  StudentModel,
  ScoreCellModel,
  OcrRevisionModel,
  ObservationModel,
  UserModel,
  type JobDoc,
} from "./db";
import { decryptSecret } from "./auth";
import {
  readTableWithGemini,
  InvalidGradebookImageError,
} from "./gemini";
import { fold, normalizeGrade, normalizeIdentifier, pickHighestGrade } from "./domain";
import { reportColumnRole, type ReportScan } from "./report-data";
import { worker } from "./worker-client";
import {
  refineScanWithOllamaVision,
  type ReportScanWithVision,
} from "./ollama-vision";

export async function processPhotoPage(
  job: JobDoc,
  pageId: string,
  assetId: string,
  filename: string,
  pageIndex = 0,
  totalPages = 1,
  jobState: { v1Exhausted?: boolean } = {},
) {
  const cls = await ClassModel.findById(job.classId).orFail();
  const structure = job.purpose === "structure";
  const threshold = job.threshold ?? 0.9;
  const inferProfile = () => {
    if (structure || !cls.columns?.length) return undefined;
    const roles = new Set(
      cls.columns.map((c) => c.role || reportColumnRole(c.label)).filter(Boolean),
    );
    if (
      cls.columns.length === 10 &&
      (roles.has("score:average:year") ||
        roles.has("score:reassessment") ||
        (roles.has("score:average:1") && roles.has("score:average:2")))
    )
      return "schoolYear";
    if (
      cls.columns.length === 7 &&
      roles.has("score:regular:1") &&
      (roles.has("score:average") || roles.has("score:midterm"))
    )
      return "schoolTerm";
    if (
      cls.columns.length === 3 &&
      (roles.has("score:component:1") || roles.has("score:exam"))
    )
      return "university";
    if (
      cls.columns.length === 2 &&
      (roles.has("score:number:1") || roles.has("score:number:2"))
    )
      return "compact";
    return undefined;
  };
  const hintProfile = inferProfile();
  let geminiScan: ReportScanWithVision | null = null;
  let usedGeminiTable = false;
  // Strictly use the Gemini API key of the exact account that triggered this job (admin and other accounts keep separate keys)
  const actorUser = await UserModel.findById(
    job.createdByUserId || job.ownerId,
  )
    .select({ geminiKey: 1 })
    .lean();
  if (actorUser?.geminiKey && !jobState.v1Exhausted) {
    try {
      const apiKey = decryptSecret(actorUser.geminiKey);
      if (apiKey) {
        const startPct = Math.min(
          90,
          Math.round(((pageIndex + 0.15) / totalPages) * 100),
        );
        await JobModel.updateOne(
          { _id: job.id },
          {
            $set: {
              progressPercent: startPct,
              message: `Đang nhận dạng bảng điểm bằng ScoreHub v1 (${pageIndex + 1}/${totalPages})…`,
            },
          },
        );
        const gRes = await readTableWithGemini(apiKey, filename);
        geminiScan = gRes.scan;
        usedGeminiTable = true;
      }
    } catch (err: any) {
      // If ScoreHub v1 explicitly rejected an unrelated or unreadable image, stop immediately instead of falling back
      if (err instanceof InvalidGradebookImageError) {
        throw err;
      }
      console.warn(
        "[ScoreHub v1] Falling back to ScoreHub v2:",
        err?.message || err,
      );
      const isQuota = err?.status === 429;
      if (isQuota || err?.status === 401 || err?.status === 403) {
        jobState.v1Exhausted = true;
      }
      await JobModel.updateOne(
        { _id: job.id },
        {
          $set: {
            message: isQuota
              ? "ScoreHub v1 đã hết lượt trong ngày — đang chuyển qua ScoreHub v2…"
              : "ScoreHub v1 đang bận — đang chuyển qua ScoreHub v2…",
          },
        },
      );
    }
  }
  const scan: ReportScanWithVision =
    geminiScan ??
    (await (async () => {
      if (!actorUser?.geminiKey || jobState.v1Exhausted) {
        await JobModel.updateOne(
          { _id: job.id },
          {
            $set: {
              message: `Đang nhận dạng bảng điểm bằng ScoreHub v2 (${pageIndex + 1}/${totalPages})…`,
            },
          },
        );
      }
      return worker.request(
        {
          command: "photo_ocr",
          path: filename,
          outputDir: path.join(storage, "derived", randomUUID()),
          skipRowCrops: true,
          ...(hintProfile ? { profile: hintProfile } : {}),
          ...(structure ? { skipScoreRefinement: true } : {}),
        },
        120_000,
      );
    })());
  if (!scan.rows.length)
    throw new Error("Chưa nhận diện được hàng. Hãy kiểm tra ảnh gốc.");
  let visionUsed = usedGeminiTable;
  if (!structure && !usedGeminiTable && scan.visionSheet?.cells?.length) {
    const vRes = await refineScanWithOllamaVision(
      scan,
      job.id,
      pageIndex,
      totalPages,
    );
    visionUsed = vRes.used;
  }
  const saveBase = visionUsed ? 0.88 : 0.25;
  const basePct = Math.min(95, Math.round(((pageIndex + saveBase) / totalPages) * 100));
  await JobModel.updateOne(
    { _id: job.id },
    {
      $set: {
        progressPercent: basePct,
        message: `Đang đối chiếu & lưu ${scan.rows.length} hàng trên ảnh…`,
      },
    },
  );
  const idIndex = scan.columns.findIndex((c) => c.role === "studentId");
  const nameIndices = scan.columns
    .map((c, idx) => (c.role === "studentName" ? idx : -1))
    .filter((idx) => idx >= 0);
  const nameIndex = nameIndices[0] ?? -1;
  const rowFullName = (row: (typeof scan.rows)[number]) =>
    nameIndices
      .map((idx) => (row[idx]?.raw ?? "").trim())
      .filter(Boolean)
      .join(" ")
      .normalize("NFC");
  const rowNameConfidence = (row: (typeof scan.rows)[number]) => {
    const confs = nameIndices
      .map((idx) => row[idx]?.confidence)
      .filter((c): c is number => typeof c === "number");
    return confs.length ? Math.min(...confs) : 0;
  };
  const names = scan.rows.map((row) => rowFullName(row));
  const ids = scan.rows.map((row) =>
    normalizeIdentifier(row[idIndex]?.raw ?? ""),
  );
  const page = await PageModel.findById(pageId).orFail();
  const rowMap = JSON.parse(page.rowMappingJson || "{}");
  const norm = (s: string) => fold(s).replace(/[^a-z0-9]/g, "");
  const scoreColIndices = scan.columns
    .map((c, idx) => (c.role.startsWith("score:") ? idx : -1))
    .filter((idx) => idx >= 0);
  const columns = scan.columns.map((c, i) => {
    if (!c.role.startsWith("score:")) return;
    const linked = page.photoColumns?.[i];
    if (linked?.role === c.role && linked.key)
      return cls.columns.find((x) => x.key === linked.key);
    const uniqueRole =
      scan.columns.filter((x) => x.role === c.role).length === 1;
    if (uniqueRole) {
      const matches = cls.columns.filter(
        (x) => (x.role || reportColumnRole(x.label)) === c.role,
      );
      if (matches.length === 1) return matches[0];
      // Allow single-term "ĐTB mhk" (score:average) to align with "ĐTB mhkI" (score:average:1) on the unified THPT form
      if (c.role === "score:average") {
        const hk1 = cls.columns.filter(
          (x) => (x.role || reportColumnRole(x.label)) === "score:average:1",
        );
        if (hk1.length === 1) return hk1[0];
      }
    }
    const labelMatches = cls.columns.filter(
      (x) => norm(x.label) === norm(c.label),
    );
    if (labelMatches.length === 1) return labelMatches[0];
    if (!structure) return;
    const baseKey = c.role.replace(/:/g, "_");
    if (cls.columns.some((x) => x.key === baseKey)) return;
    const column = {
      key: baseKey,
      role: c.role,
      label: c.label,
      sourceColumn: i + 1,
    };
    cls.columns.push(column);
    return column;
  });
  await PageModel.updateOne(
    { _id: pageId },
    {
      $set: {
        photoColumns: scan.columns.map((c, i) => ({
          ...c,
          key: columns[i]?.key,
        })),
      },
    },
  );
  if (!structure) {
    const matchedCols = scoreColIndices.map((idx) => columns[idx]).filter(Boolean);
    // Flexible entry & compare: match whichever score columns exist on both photo and Excel;
    // blank/missing columns on either side simply stay empty rather than blocking score entry.
    if (!cls.columns.length && scoreColIndices.length > 0 && job.purpose === "entry") {
      // If the class was created from a pure roster (0 score columns), auto-initialize matched columns from the photo!
      const addedCols: typeof cls.columns = [];
      for (const idx of scoreColIndices) {
        const sc = scan.columns[idx];
        const baseKey = sc.role.replace(/:/g, "_");
        if (cls.columns.some((x) => x.key === baseKey)) continue;
        const col = {
          key: baseKey,
          role: sc.role,
          label: sc.label,
          sourceColumn: (cls.excelColumns?.length ?? 4) + addedCols.length + 1,
        };
        cls.columns.push(col);
        columns[idx] = col;
        addedCols.push(col);
      }
      if (addedCols.length) {
        cls.columnsJson = JSON.stringify(cls.columns);
        if (cls.excelColumns?.length) {
          cls.excelColumns = [
            ...cls.excelColumns,
            ...addedCols.map((c) => ({
              key: c.key,
              label: c.label,
              kind: "score" as const,
              sourceColumn: c.sourceColumn ?? 100,
            })),
          ];
        }
        await cls.save();
        const allStudents = await StudentModel.find({ classId: cls._id }).select("_id").lean();
        if (allStudents.length) {
          await ScoreCellModel.bulkWrite(
            allStudents.flatMap((st) =>
              addedCols.map((c) => ({
                updateOne: {
                  filter: { studentId: st._id, columnKey: c.key },
                  update: { $setOnInsert: { classId: cls._id, columnRole: c.role ?? null } },
                  upsert: true,
                },
              })),
            ),
          );
        }
      }
    }
    const finalMatchedCols = scoreColIndices.map((idx) => columns[idx]).filter(Boolean);
    if (!finalMatchedCols.length) {
      const detectedLabels =
        scoreColIndices.map((idx) => scan.columns[idx].label).join(", ") ||
        "không nhận diện được cột điểm";
      const expectedLabels = cls.columns.map((c) => c.label).join(", ");
      throw new Error(
        `Không tìm thấy cột điểm trùng khớp giữa ảnh (${detectedLabels}) và bảng điện tử (${expectedLabels}).`,
      );
    }
  }
  if (structure) {
    if (idIndex < 0 && !scan.columns.some((c) => c.role === "ordinal")) {
      throw new Error(
        "Ảnh bảng điểm thiếu cột bắt buộc STT hoặc MSSV / Mã học sinh.",
      );
    }
    if (!cls.excelColumns?.length && scan.columns.length) {
      cls.excelColumns = scan.columns.map((c, idx) => ({
        key: columns[idx]?.key || `p${idx + 1}`,
        label: c.label,
        kind:
          c.role === "ordinal"
            ? "stt"
            : c.role === "studentId"
              ? "id"
              : c.role.startsWith("score:")
                ? "score"
                : "meta",
        sourceColumn: idx + 1,
      }));
    }
    cls.columnsJson = JSON.stringify(cls.columns);
    await cls.save();
  }
  const counts = { written: 0, skipped: 0, review: 0 };
  await ObservationModel.deleteMany({ pageId });
  const roster = !structure
    ? await StudentModel.find({ classId: cls._id }).sort({ ordinal: 1 }).lean()
    : [];
  const normName = (s: string) =>
    fold(s)
      .replace(/[^a-z0-9 ]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const sttIndex = scan.columns.findIndex((c) => c.role === "ordinal");
  const matchedRoster: Array<(typeof roster)[number] | null> = new Array(
    scan.rows.length,
  ).fill(null);
  if (!structure && roster.length) {
    const byExternalId = new Map<string, number>();
    const byName = new Map<string, number[]>();
    for (const [idx, s] of roster.entries()) {
      byExternalId.set(normalizeIdentifier(s.externalId), idx);
      const full = normName(
        s.name ||
        [s.extraFields?.["Họ và tên lót"], s.extraFields?.["Tên"]]
          .filter(Boolean)
          .join(" "),
      );
      if (full.length >= 4) {
        const list = byName.get(full) ?? [];
        list.push(idx);
        byName.set(full, list);
      }
    }
    const usedStudentIdx = new Set<number>();
    const anchors: Array<{ rowIdx: number; studentIdx: number }> = [];
    const assign = (rowIdx: number, studentIdx: number) => {
      if (
        studentIdx < 0 ||
        studentIdx >= roster.length ||
        usedStudentIdx.has(studentIdx) ||
        matchedRoster[rowIdx]
      )
        return false;
      matchedRoster[rowIdx] = roster[studentIdx];
      usedStudentIdx.add(studentIdx);
      anchors.push({ rowIdx, studentIdx });
      return true;
    };

    // Pass 1: exact manual map, unique ID, unique Name, or exact STT
    for (const [i, row] of scan.rows.entries()) {
      const pos = String(scan.rowPositions?.[i] ?? i);
      const mapped = rowMap[pos];
      if (mapped) {
        const idx = byExternalId.get(normalizeIdentifier(mapped));
        if (idx !== undefined && assign(i, idx)) continue;
      }
      const id = ids[i];
      if (id && ids.indexOf(id) === ids.lastIndexOf(id)) {
        const idx = byExternalId.get(id);
        if (idx !== undefined && assign(i, idx)) continue;
      }
      const n = nameIndex >= 0 ? normName(row[nameIndex]?.raw ?? "") : "";
      if (n.length >= 4) {
        const hits = byName.get(n);
        if (hits && hits.length === 1 && assign(i, hits[0])) continue;
      }
    }

    // Pass 2: interpolate & extrapolate sequentially from anchors (handles garbled OCR IDs)
    anchors.sort((a, b) => a.rowIdx - b.rowIdx);
    if (anchors.length > 0) {
      for (let k = 0; k < anchors.length - 1; k++) {
        const a1 = anchors[k],
          a2 = anchors[k + 1];
        if (a2.rowIdx - a1.rowIdx === a2.studentIdx - a1.studentIdx) {
          for (let r = a1.rowIdx + 1; r < a2.rowIdx; r++) {
            assign(r, a1.studentIdx + (r - a1.rowIdx));
          }
        }
      }
      for (let i = 0; i < scan.rows.length; i++) {
        if (matchedRoster[i]) continue;
        let nearest = anchors[0];
        let bestDist = Math.abs(i - nearest.rowIdx);
        for (const a of anchors) {
          const d = Math.abs(i - a.rowIdx);
          if (d < bestDist) {
            bestDist = d;
            nearest = a;
          }
        }
        assign(i, nearest.studentIdx + (i - nearest.rowIdx));
      }
    } else if (sttIndex >= 0) {
      const sttOffsets: number[] = [];
      for (const [i, row] of scan.rows.entries()) {
        const rawStt = String(row[sttIndex]?.raw ?? "").trim();
        if (/^\d+$/.test(rawStt)) {
          const sNum = Number(rawStt);
          if (sNum >= 1 && sNum <= roster.length) sttOffsets.push(sNum - 1 - i);
        }
      }
      if (sttOffsets.length >= 2) {
        sttOffsets.sort((a, b) => a - b);
        const offset = sttOffsets[Math.floor(sttOffsets.length / 2)];
        for (let i = 0; i < scan.rows.length; i++) assign(i, i + offset);
      }
    }

    // Guard: if the photo clearly contains student names/IDs (>= 3 rows) yet ZERO matched the class roster,
    // reject instead of blindly mapping row-for-row (prevents uploading another class's sheet by mistake).
    if (anchors.length === 0 && roster.length >= 3) {
      const readableIdentities = scan.rows.filter((row, i) => {
        const hasId = Boolean(ids[i] && ids[i].length >= 4);
        const cleaned =
          nameIndex >= 0
            ? normName(
                String(row[nameIndex]?.raw ?? "").replace(
                  /^\d{1,3}[\s.,:|-]+/,
                  "",
                ),
              )
            : "";
        const hasName = cleaned.split(" ").filter(Boolean).length >= 2 && cleaned.length >= 6;
        return hasId || hasName;
      });
      if (readableIdentities.length >= Math.min(3, scan.rows.length)) {
        const rosterTokenSets = roster.map((s) =>
          new Set(
            normName(
              s.name ||
                [s.extraFields?.["Họ và tên lót"], s.extraFields?.["Tên"]]
                  .filter(Boolean)
                  .join(" "),
            )
              .split(" ")
              .filter(Boolean),
          ),
        );
        const hasAnyFuzzyMatch = scan.rows.some((row) => {
          if (nameIndex < 0) return false;
          const tokens = normName(
            String(row[nameIndex]?.raw ?? "").replace(/^\d{1,3}[\s.,:|-]+/, ""),
          )
            .split(" ")
            .filter(Boolean);
          if (tokens.length < 2) return false;
          return rosterTokenSets.some(
            (set) => tokens.filter((t) => set.has(t)).length >= Math.max(2, tokens.length - 1),
          );
        });
        if (!hasAnyFuzzyMatch) {
          throw new Error(
            "Danh sách học sinh trên ảnh không khớp với lớp hiện tại. Hãy kiểm tra xem bạn có tải nhầm ảnh của lớp khác không.",
          );
        }
      }
    }

    // Pass 3: if still unanchored on a single-page or first-page upload, match row-for-row
    if (
      anchors.length === 0 &&
      matchedRoster.every((x) => !x) &&
      (totalPages === 1 || pageIndex === 0) &&
      scan.rows.length <= roster.length
    ) {
      for (let i = 0; i < scan.rows.length; i++) assign(i, i);
    }
  }
  for (const [i, row] of scan.rows.entries()) {
    const mapped = rowMap[String(scan.rowPositions?.[i] ?? i)];
    let externalId = mapped || ids[i];
    if (
      !externalId &&
      names[i] &&
      rowNameConfidence(row) >= threshold &&
      names.indexOf(names[i]) === names.lastIndexOf(names[i])
    ) {
      const matches = await StudentModel.find({
        classId: cls._id,
        name: names[i],
      }).limit(2);
      if (matches.length === 1) externalId = matches[0].externalId;
      else if (structure && !matches.length)
        externalId =
          "HS-" + pageId.split(":").slice(-2).join("-") + "-" + (i + 1);
    }
    // Row-crop evidence images are disabled in the backend pipeline
    const rowCropAssetId = null;
    const rowBirthIdx = scan.columns.findIndex((c) => c.role === "birthDate");
    const rowHomeIdx = scan.columns.findIndex((c) => c.role === "homeroom");
    const rowSheetIdx = scan.columns.findIndex((c) => c.role === "sheetCount");
    const mapScanColToExcelLabel = (scanCol: { role: string; label: string }) => {
      const targetCol = (cls.excelColumns ?? []).find(
        (ec) =>
          norm(ec.label) === norm(scanCol.label) ||
          (scanCol.role === "name" && /ho.*ten/.test(fold(ec.label)) && !/lot/.test(fold(ec.label))) ||
          (scanCol.role === "lastName" && /ho.*lot/.test(fold(ec.label))) ||
          (scanCol.role === "firstName" && /^ten$/.test(fold(ec.label))) ||
          (scanCol.role === "birthDate" && /ngay.*sinh/.test(fold(ec.label))) ||
          (scanCol.role === "homeroom" && /lop/.test(fold(ec.label))) ||
          (scanCol.role === "sheetCount" && /so.*to/.test(fold(ec.label))) ||
          (scanCol.role === "note" && /ghi.*chu|nhan.*xet/.test(fold(ec.label))) ||
          (scanCol.role === "stt" && ec.kind === "stt"),
      );
      return targetCol?.label || scanCol.label;
    };
    const readExtraFromRow = () => {
      const out: Record<string, string | number | null> = {};
      for (const [colIdx, scanCol] of scan.columns.entries()) {
        if (scanCol.role.startsWith("score:") || scanCol.role === "studentId") continue;
        const txt = String(row[colIdx]?.raw ?? "").trim();
        if (txt) {
          const key = mapScanColToExcelLabel(scanCol);
          out[key] = txt;
          if (key !== scanCol.label) out[scanCol.label] = txt;
        }
      }
      const fullName = rowFullName(row);
      if (fullName) {
        const nameCol = (cls.excelColumns ?? []).find(
          (ec) => ec.kind === "meta" && /ho.*ten/.test(fold(ec.label)) && !/lot/.test(fold(ec.label)),
        );
        if (nameCol && !out[nameCol.label]) out[nameCol.label] = fullName;
      }
      return out;
    };
    const rowSttRaw = sttIndex >= 0 ? String(row[sttIndex]?.raw ?? "").trim() : "";
    const rowSttNum = /^\d+$/.test(rowSttRaw) ? Number(rowSttRaw) : null;
    const rowBirthVal = rowBirthIdx >= 0 ? String(row[rowBirthIdx]?.raw ?? "").trim() : "";
    const rowHomeVal = rowHomeIdx >= 0 ? String(row[rowHomeIdx]?.raw ?? "").trim() : "";
    const rowSheetRaw = rowSheetIdx >= 0 ? String(row[rowSheetIdx]?.raw ?? "").trim() : "";
    const rowSheetNum = /^\d+$/.test(rowSheetRaw) ? Number(rowSheetRaw) : null;
    const observation = async (reason: string) => {
      await ObservationModel.updateOne(
        { _id: pageId + ":" + i },
        {
          $set: {
            pageId,
            payloadJson: JSON.stringify({
              externalId,
              name: rowFullName(row),
              birthDate: rowBirthVal,
              homeroom: rowHomeVal,
              sheetCount: rowSheetNum,
              stt: rowSttNum,
              extraFields: readExtraFromRow(),
              rowCropAssetId,
              rowIndex: scan.rowPositions?.[i] ?? i,
              reason,
              identifierConfidence: row[idIndex]?.confidence ?? 0,
              cells: structure
                ? []
                : row.flatMap((c, j) =>
                  columns[j]
                    ? [
                      {
                        columnKey: columns[j]!.key,
                        rawText: c.raw,
                        value: structure ? null : normalizeGrade(c.raw),
                        confidence: c.confidence,
                        bbox: {
                          polygon: c.polygon,
                          x: Math.min(...c.polygon.map((p) => p[0])),
                          y: Math.min(...c.polygon.map((p) => p[1])),
                          width:
                            Math.max(...c.polygon.map((p) => p[0])) -
                            Math.min(...c.polygon.map((p) => p[0])),
                          height:
                            Math.max(...c.polygon.map((p) => p[1])) -
                            Math.min(...c.polygon.map((p) => p[1])),
                        },
                      },
                    ]
                    : [],
                ),
            }),
          },
        },
        { upsert: true },
      );
      counts.review++;
    };
    const preMatched = !structure ? matchedRoster[i] : null;
    if (
      !preMatched &&
      (!externalId ||
        (!mapped &&
          ids[i] &&
          (row[idIndex].confidence < threshold ||
            ids.indexOf(externalId) !== ids.lastIndexOf(externalId))))
    ) {
      const hasAnyScore = row.some(
        (c, j) => Boolean(columns[j]) && normalizeGrade(c.raw) !== null,
      );
      if (!externalId && !rowFullName(row) && !rowBirthVal && !hasAnyScore) {
        continue;
      }
      await observation("Cần xác nhận mã học sinh trên ảnh.");
      continue;
    }
    const filter = { classId: cls._id, externalId };
    const student = structure
      ? await StudentModel.findOneAndUpdate(
        filter,
        {
          $setOnInsert: {
            ...filter,
            ordinal:
              (await StudentModel.countDocuments({ classId: cls._id })) + 1,
            name: rowFullName(row),
            birthDate: rowBirthVal,
            homeroom: rowHomeVal,
            sheetCount: rowSheetNum,
            extraFields: readExtraFromRow(),
          },
        },
        { upsert: true, new: true },
      )
      : preMatched;
    if (!student) {
      await observation("Không tìm thấy mã trong lớp");
      continue;
    }
    if (structure) continue;
    // Entry mode: fill any blank metadata/text fields from the photo too (without overwriting existing values).
    if (job.purpose === "entry") {
      const fillSet: Record<string, unknown> = {};
      const fullName = rowFullName(row);
      if (!student.name && fullName) fillSet.name = fullName;
      if (rowBirthIdx >= 0 && !student.birthDate) {
        const b = String(row[rowBirthIdx]?.raw ?? "").trim();
        if (b) fillSet.birthDate = b;
      }
      if (rowHomeIdx >= 0 && !student.homeroom) {
        const h = String(row[rowHomeIdx]?.raw ?? "").trim();
        if (h) fillSet.homeroom = h;
      }
      if (rowSheetIdx >= 0 && (student.sheetCount === null || student.sheetCount === undefined)) {
        const sc = String(row[rowSheetIdx]?.raw ?? "").trim();
        if (/^\d+$/.test(sc)) fillSet.sheetCount = Number(sc);
      }
      const existingExtra = { ...(student.extraFields ?? {}) };
      let extraChanged = false;
      for (const [colIdx, scanCol] of scan.columns.entries()) {
        if (scanCol.role.startsWith("score:") || scanCol.role === "studentId") continue;
        const txt = String(row[colIdx]?.raw ?? "").trim();
        if (!txt) continue;
        const key = mapScanColToExcelLabel(scanCol);
        if (!existingExtra[key]) {
          existingExtra[key] = txt;
          extraChanged = true;
        }
      }
      if (extraChanged) fillSet.extraFields = existingExtra;
      if (Object.keys(fillSet).length) {
        await StudentModel.updateOne({ _id: student._id }, { $set: fillSet });
        Object.assign(student, fillSet);
      }
    }
    const ocrMeta: Record<
      string,
      { raw: string; status: "matched" | "mismatched" | "review" }
    > = {};
    const normDate = (s: string) => {
      const t = s.trim();
      const iso = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
      if (iso) return `${iso[3].padStart(2, "0")}${iso[2].padStart(2, "0")}${iso[1]}`;
      const dmy = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
      if (dmy) {
        const yr = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
        return `${dmy[1].padStart(2, "0")}${dmy[2].padStart(2, "0")}${yr}`;
      }
      return fold(t).replace(/[^a-z0-9]/g, "");
    };
    if (idIndex >= 0 && row[idIndex]) {
      const readId = normalizeIdentifier(row[idIndex].raw);
      const expectedId = normalizeIdentifier(student.externalId);
      ocrMeta.id = {
        raw: row[idIndex].raw || readId,
        status:
          readId === expectedId
            ? row[idIndex].confidence >= threshold
              ? "matched"
              : "review"
            : readId
              ? "mismatched"
              : "review",
      };
    }
    if (nameIndices.length > 0) {
      const rawFullName = rowFullName(row);
      // Strip leading STT digits that sometimes bleed into the name column on compact sheets (e.g. "31 Ng Thi Thanh Nhan")
      const cleanedFullName = rawFullName.replace(/^\d{1,3}[\s.,:|-]+/, "").trim();
      const readName = normName(cleanedFullName || rawFullName);
      const expectedName = normName(
        student.name ||
        [
          student.extraFields?.["Họ và tên lót"] ?? student.extraFields?.["Họ lót"],
          student.extraFields?.["Tên"],
        ]
          .filter(Boolean)
          .join(" "),
      );
      if (expectedName) {
        const readTokens = readName.split(" ").filter(Boolean);
        const expTokens = expectedName.split(" ").filter(Boolean);
        const sharedTokens = readTokens.filter((t) => expTokens.includes(t)).length;
        const match =
          readName === expectedName ||
          (readName.length >= 4 && expectedName.includes(readName)) ||
          (expectedName.length >= 4 && readName.includes(expectedName)) ||
          (expTokens.length >= 2 &&
            sharedTokens >= Math.max(2, expTokens.length - 1));
        ocrMeta.name = {
          raw: cleanedFullName || rawFullName,
          status: match
            ? "matched"
            : readName
              ? "mismatched"
              : "review",
        };
      }
      const lastIdx = scan.columns.findIndex((c) => c.role === "lastName");
      const firstIdx = scan.columns.findIndex((c) => c.role === "firstName");
      const splitParts = String(student.name ?? "").trim().split(/\s+/).filter(Boolean);
      const fallbackLast = splitParts.length > 1 ? splitParts.slice(0, -1).join(" ") : "";
      const fallbackFirst = splitParts.length ? splitParts[splitParts.length - 1] : "";
      if (lastIdx >= 0 && row[lastIdx]) {
        const rawLast = String(row[lastIdx].raw ?? "").trim();
        const expLast = String(
          student.extraFields?.["Họ và tên lót"] ??
            student.extraFields?.["Họ lót"] ??
            fallbackLast,
        ).trim();
        if (expLast || rawLast) {
          const rN = normName(rawLast);
          const eN = normName(expLast);
          const mLast = Boolean(rN && eN && (rN === eN || (rN.length >= 3 && eN.includes(rN)) || (eN.length >= 3 && rN.includes(eN))));
          ocrMeta.lastName = {
            raw: rawLast,
            status: mLast
              ? "matched"
              : rawLast
                ? "mismatched"
                : "review",
          };
        }
      }
      if (firstIdx >= 0 && row[firstIdx]) {
        const rawFirst = String(row[firstIdx].raw ?? "").trim();
        const expFirst = String(
          student.extraFields?.["Tên"] ?? fallbackFirst,
        ).trim();
        if (expFirst || rawFirst) {
          const rN = normName(rawFirst);
          const eN = normName(expFirst);
          const mFirst = Boolean(rN && eN && rN === eN);
          ocrMeta.firstName = {
            raw: rawFirst,
            status: mFirst
              ? "matched"
              : rawFirst
                ? "mismatched"
                : "review",
          };
        }
      }
    }
    if (sttIndex >= 0 && row[sttIndex]) {
      const rawStt = String(row[sttIndex].raw ?? "").trim();
      const readNum = rawStt.replace(/\D/g, "");
      const expectedNum = String(student.ordinal);
      const rowConfirmedByNameOrId =
        ocrMeta.name?.status === "matched" || ocrMeta.id?.status === "matched";
      ocrMeta.stt = {
        raw: rowConfirmedByNameOrId ? expectedNum : rawStt,
        status:
          readNum === expectedNum || rowConfirmedByNameOrId
            ? "matched"
            : rawStt
              ? "mismatched"
              : "review",
      };
    }
    for (const [colIdx, scanCol] of scan.columns.entries()) {
      if (
        !["birthDate", "homeroom", "sheetCount", "note"].includes(scanCol.role) ||
        !row[colIdx]
      )
        continue;
      const rawText = String(row[colIdx].raw ?? "").trim();
      const expectedText =
        scanCol.role === "birthDate"
          ? String(student.birthDate ?? "").trim()
          : scanCol.role === "homeroom"
            ? String(student.homeroom ?? "").trim()
            : scanCol.role === "sheetCount"
              ? student.sheetCount !== null && student.sheetCount !== undefined
                ? String(student.sheetCount)
                : ""
              : String(
                student.extraFields?.[scanCol.label] ??
                student.extraFields?.["Ghi chú"] ??
                "",
              ).trim();
      if (!expectedText && !rawText) continue;
      const normText = (s: string) => fold(s).replace(/[^a-z0-9]/g, "");
      const isMatch =
        scanCol.role === "birthDate"
          ? normDate(rawText) === normDate(expectedText)
          : normText(rawText) === normText(expectedText);
      ocrMeta[scanCol.role] = {
        raw: rawText,
        status: isMatch
          ? row[colIdx].confidence >= threshold
            ? "matched"
            : "review"
          : rawText
            ? "mismatched"
            : "review",
      };
    }
    if (Object.keys(ocrMeta).length) {
      await StudentModel.updateOne(
        { _id: student._id },
        { $set: { ocrMeta } },
      );
    }
    for (const [j, read] of row.entries()) {
      if (!scan.columns[j].role.startsWith("score:")) continue;
      const column = columns[j];
      if (!column) {
        // Photo column does not exist in Excel — skip silently (only import columns present in Excel).
        counts.skipped++;
        continue;
      }
      const cell = await ScoreCellModel.findOne({
        studentId: student._id,
        columnKey: column.key,
      });
      if (!cell) {
        counts.skipped++;
        continue;
      }
      const value = pickHighestGrade(read.raw);
      const confident = value !== null && read.confidence >= threshold;
      const currentVal = cell.finalGrade ?? cell.expectedValue;
      const equal = confident && value === currentVal;
      if (job.purpose === "entry" && (read.blank || (!String(read.raw ?? "").trim() && value === null))) {
        counts.skipped++;
        continue;
      }
      const xs = read.polygon.map((p) => p[0]),
        ys = read.polygon.map((p) => p[1]);
      await OcrRevisionModel.updateOne(
        { _id: job.id + ":" + pageId + ":" + cell._id },
        {
          $setOnInsert: {
            cellId: cell._id,
            pageId,
            assetId,
            rowCropAssetId,
            jobId: job.id,
            purpose: job.purpose,
            rawText: read.raw,
            value,
            confidence: read.confidence,
            bboxJson: JSON.stringify({
              x: Math.min(...xs),
              y: Math.min(...ys),
              width: Math.max(...xs) - Math.min(...xs),
              height: Math.max(...ys) - Math.min(...ys),
              polygon: read.polygon,
            }),
          },
        },
        { upsert: true },
      );
      if (job.purpose === "entry" && equal) {
        if (cell.pendingVerification && !cell.ocrFilledBlank) {
          await ScoreCellModel.updateOne(
            {
              _id: cell._id,
              expectedValue: cell.expectedValue,
              finalGrade: cell.finalGrade,
            },
            { $set: { pendingVerification: false } },
          );
        }
        counts.skipped++;
        continue;
      }
      if (job.purpose === "entry" && confident) {
        const update = await ScoreCellModel.updateOne(
          { _id: cell._id, expectedValue: null, finalGrade: null },
          {
            $set: {
              expectedValue: value,
              pendingVerification: true,
              ocrFilledBlank: true,
            },
          },
        );
        if (update.modifiedCount) {
          counts.written++;
          continue;
        }
        // Existing non-blank cell differs from newly scanned score: flag for review/suggestion without overwriting
        if (currentVal !== null && value !== currentVal) {
          await ScoreCellModel.updateOne(
            { _id: cell._id },
            { $set: { pendingVerification: true } },
          );
        }
      }
      if (job.purpose === "compare" && equal) {
        await ScoreCellModel.updateOne(
          {
            _id: cell._id,
            expectedValue: cell.expectedValue,
            finalGrade: cell.finalGrade,
          },
          { $set: { pendingVerification: false } },
        );
        counts.skipped++;
      } else counts.review++;
    }
    if ((i + 1) % 4 === 0 || i + 1 === scan.rows.length) {
      const pct = Math.min(
        99,
        Math.round(
          ((pageIndex + saveBase + (1 - saveBase) * ((i + 1) / scan.rows.length)) /
            totalPages) *
          100,
        ),
      );
      await JobModel.updateOne(
        { _id: job.id },
        {
          $set: {
            progressPercent: pct,
            message: `Đang đọc ${i + 1}/${scan.rows.length} hàng (${pct}%)…`,
          },
        },
      );
    }
  }
  if (structure) {
    for (const student of await StudentModel.find({ classId: cls._id }).select(
      "_id",
    )) {
      if (cls.columns.length)
        await ScoreCellModel.bulkWrite(
          cls.columns.map((c) => ({
            updateOne: {
              filter: { studentId: student._id, columnKey: c.key },
              update: {
                $setOnInsert: { classId: cls._id, columnRole: c.role },
              },
              upsert: true,
            },
          })),
        );
    }
  }
  return counts;
}
