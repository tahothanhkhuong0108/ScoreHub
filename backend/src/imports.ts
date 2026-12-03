import ExcelJS from "exceljs";
import { randomUUID, createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import {
  ActivityModel,
  ClassModel,
  ImportBatchModel,
  PageModel,
  PageVariantModel,
  ScoreCellModel,
  StudentModel,
  cleanDoc,
  cleanDocs,
  type AssetDoc,
  type ClassTemplateType,
  type ImportBatchDoc,
} from "./db";
import { saveAsset, assetPath, root, storage, saveDerived } from "./files";
import {
  fold,
  normalizeGrade,
  normalizeIdentifier,
  parseJson,
  reportColumnRole,
  type Column,
} from "./domain";
import { worker } from "./worker-client";

export { fold };

type ImportedRow = {
  externalId: string;
  name: string;
  homeroom: string;
  birthDate: string;
  sheetCount: number | null;
  ordinal: number;
  extraFields: Record<string, string | number | null>;
  values: Record<string, { value: string | null; address: string }>;
};

export type DraftExcelColumn = {
  key: string;
  label: string;
  kind: "stt" | "id" | "meta" | "score";
  sourceColumn: number;
};

export type DraftSheet = {
  id: string;
  name: string;
  className: string;
  subject?: string;
  term?: string;
  group: string;
  workbookId: string;
  workbookName: string;
  hash: string;
  templateType: ClassTemplateType;
  identifierLabel: string;
  columns: Column[];
  excelColumns?: DraftExcelColumn[];
  identifierColumn: number;
  rows: ImportedRow[];
  selected: boolean;
  headers: { index: number; label: string }[];
};

export type DraftImage = {
  id: string;
  assetId: string;
  name: string;
  group: string;
  sheetId: string;
  pageKey: string;
  primary: boolean;
  order: number;
  excluded: boolean;
};

export type Draft = {
  sheets: DraftSheet[];
  images: DraftImage[];
  warnings: string[];
};

export function cellText(cell: ExcelJS.Cell): string {
  const value = cell.value;
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if ("result" in value)
      return value.result === undefined ? "" : String(value.result);
    if ("richText" in value) return value.richText.map((t) => t.text).join("");
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return cell.text;
  }
  return String(value).trim();
}

export function cleanHeaderLabel(raw: string): string {
  return raw
    .replace(/\s*\*+\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeHeaderKey(label: string): string {
  return fold(cleanHeaderLabel(label)).replace(/[^a-z0-9]/g, "");
}

export function inferTemplateType(columns: Column[]): ClassTemplateType {
  const roles = new Set(columns.map((c) => c.role).filter(Boolean));
  if (
    roles.has("score:average:year") ||
    roles.has("score:reassessment") ||
    (roles.has("score:average:1") && roles.has("score:average:2"))
  )
    return "school_year";
  if (
    roles.has("score:regular:1") ||
    roles.has("score:midterm") ||
    roles.has("score:endterm")
  )
    return "school_term";
  if (roles.has("score:component:1") || roles.has("score:exam"))
    return "university";
  if (
    columns.length === 2 &&
    (roles.has("score:number:1") || roles.has("score:number:2"))
  )
    return "compact";
  return "custom";
}

export async function parseWorkbook(
  asset: AssetDoc,
  group: string,
): Promise<DraftSheet[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(assetPath(asset));
  if (workbook.worksheets.length > 100)
    throw new Error("Một workbook được nhập tối đa 100 sheet.");
  const sheets: DraftSheet[] = [];
  const skippedSheetErrors: string[] = [];
  for (const sheet of workbook.worksheets) {
    const foldedSheetName = fold(sheet.name).replace(/\s+/g, " ").trim();
    if (
      /^(?:huong\s*_?\s*dan|instruction|bia|bia\s*lot|cover|muc\s*luc|tong\s*hop)$/.test(
        foldedSheetName,
      ) ||
      /huong\s*_?\s*dan|instruction/i.test(foldedSheetName)
    )
      continue;
    let headerRow = 0,
      idColumn = 0,
      sttHeaderCol = 0,
      identifierLabel = "Mã học sinh";
    for (let r = 1; r <= Math.min(sheet.rowCount, 30); r++) {
      let rowIdCol = 0,
        rowIdLabel = "Mã học sinh",
        rowSttCol = 0;
      sheet.getRow(r).eachCell((cell, col) => {
        const label = cleanHeaderLabel(cellText(cell));
        const t = normalizeHeaderKey(label);
        if (
          [
            "mssv",
            "mshs",
            "mahs",
            "mahocsinh",
            "masinhvien",
            "mssinhvien",
            "msv",
            "masv",
            "masohs",
            "masosv",
          ].includes(t) &&
          !rowIdCol
        ) {
          rowIdCol = col;
          rowIdLabel = label || "Mã học sinh";
        }
        if (["stt", "sott", "sothutu"].includes(t) && !rowSttCol) {
          rowSttCol = col;
        }
      });
      if (rowIdCol && rowSttCol) {
        headerRow = r;
        idColumn = rowIdCol;
        sttHeaderCol = rowSttCol;
        identifierLabel = rowIdLabel;
        break;
      }
      if (!headerRow && (rowIdCol || rowSttCol)) {
        headerRow = r;
        idColumn = rowIdCol;
        sttHeaderCol = rowSttCol;
        identifierLabel = rowIdCol ? rowIdLabel : "STT";
      }
    }
    if (!headerRow) {
      if (sheet.actualRowCount > 0) {
        skippedSheetErrors.push(
          `Sheet "${sheet.name}": không tìm thấy đủ 2 cột bắt buộc STT và Mã học sinh / MSSV.`,
        );
      }
      continue;
    }
    // Extract class/subject/term banner metadata from rows above headerRow (e.g. "LỚP: 6/5 | Môn: Toán | HỌC KỲ I")
    let detectedClassLabel = "";
    let detectedSubject = "";
    let detectedTerm = "";
    for (let r = 1; r < headerRow; r++) {
      const seenBanner = new Set<string>();
      sheet.getRow(r).eachCell((cell) => {
        const txt = cellText(cell).replace(/\s+/g, " ").trim();
        if (!txt || seenBanner.has(txt)) return;
        seenBanner.add(txt);
        const mClass = txt.match(/^(?:lớp|lop)\s*[:：]\s*(.+)$/i);
        if (mClass && !detectedClassLabel) detectedClassLabel = mClass[1].trim();
        const mSubj = txt.match(/^(?:môn|mon(?:\s*học)?)\s*[:：]\s*(.+)$/i);
        if (mSubj && !detectedSubject) detectedSubject = mSubj[1].trim();
        if (/^(?:học\s*kỳ|hoc\s*ky|hk)\b/i.test(txt) && !detectedTerm)
          detectedTerm = txt.trim();
      });
    }
    const headers: { index: number; label: string }[] = [];
    const headerCells = sheet.getRow(headerRow);
    const nextRow = sheet.getRow(headerRow + 1);
    const nextIdText = idColumn ? cellText(nextRow.getCell(idColumn)) : "";
    const isVerticalSubMerge = (colIdx: number) => {
      const nc = nextRow.getCell(colIdx);
      return (
        nc.isMerged &&
        Number(nc.master.row) === headerRow &&
        Number(nc.master.col) === colIdx
      );
    };
    const hasHorizontalMerge = (() => {
      for (let c = 1; c <= sheet.columnCount; c++) {
        if (headerCells.getCell(c).type === ExcelJS.ValueType.Merge) return true;
      }
      return false;
    })();
    const hasSubHeaderRow =
      hasHorizontalMerge &&
      headerRow + 1 <= sheet.rowCount &&
      !/\d{3,}/.test(nextIdText) &&
      (() => {
        let subCount = 0;
        for (let c = 1; c <= sheet.columnCount; c++) {
          const topText = fold(cellText(headerCells.getCell(c)));
          const nc = nextRow.getCell(c);
          const subText = isVerticalSubMerge(c) ? "" : cellText(nc).trim();
          if (!subText) continue;
          // If STT already has a number like "1" or any cell looks like a date/decimal score, it's a data row.
          if (/^stt$/i.test(topText) && /^\d+$/.test(subText)) return false;
          if (/\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b/.test(subText)) return false;
          if (/\b\d+[.,]\d+\b/.test(subText)) return false;
          if (
            headerCells.getCell(c).type === ExcelJS.ValueType.Merge &&
            subText.length <= 25
          ) {
            subCount++;
          }
        }
        return subCount > 0;
      })();

    for (let index = 1; index <= sheet.columnCount; index++) {
      const cell = headerCells.getCell(index);
      const rawTop = cleanHeaderLabel(cellText(cell));
      const rawSub =
        hasSubHeaderRow && !isVerticalSubMerge(index)
          ? cleanHeaderLabel(cellText(nextRow.getCell(index)))
          : "";
      if (cell.type !== ExcelJS.ValueType.Merge) {
        if (rawTop || rawSub) {
          const combined =
            hasSubHeaderRow && rawSub
              ? /ho.*ten/i.test(fold(rawTop)) && /ho|ten/i.test(fold(rawSub))
                ? rawSub
                : rawTop
                  ? `${rawTop} ${rawSub}`.trim()
                  : rawSub
              : rawTop;
          headers.push({ index, label: cleanHeaderLabel(combined) });
        }
      } else if (cell.isMerged) {
        const master = cell.master;
        const masterLabel = cleanHeaderLabel(cellText(master));
        if (hasSubHeaderRow && rawSub) {
          const isSplitName =
            /ho.*ten/i.test(fold(masterLabel)) && /ho|ten/i.test(fold(rawSub));
          if (isSplitName && /^ten$/i.test(fold(rawSub))) {
            const prev = headers.find((h) => h.index === Number(master.col));
            if (prev && /^ho\s*(va\s*)?ten$/i.test(fold(prev.label))) {
              prev.label = "Họ và tên lót";
            }
          }
          const combined = isSplitName
            ? rawSub
            : `${masterLabel} ${rawSub}`.trim();
          headers.push({ index, label: cleanHeaderLabel(combined) });
        } else if (/ho.*ten/.test(fold(masterLabel))) {
          // Single-row merged "Họ và tên" over surname + given-name columns
          const prev = headers.find((h) => h.index === Number(master.col));
          if (prev && /^ho\s*(va\s*)?ten$/i.test(fold(prev.label))) {
            prev.label = "Họ và tên lót";
          }
          headers.push({ index, label: "Tên" });
        } else if (
          masterLabel &&
          /diem|ddg|dtb|danh gia|kiem tra|giua ky|cuoi ky/.test(fold(masterLabel))
        ) {
          // Single-row horizontal merge for repeated score sub-columns (e.g. ĐĐGtx spanning C5..C8 -> ĐĐGtx 1..4)
          const masterCol = Number(master.col);
          const offset = index - masterCol + 1;
          const prev = headers.find((h) => h.index === masterCol);
          if (prev && prev.label === masterLabel) {
            prev.label = `${masterLabel} 1`;
          }
          headers.push({ index, label: `${masterLabel} ${offset}` });
        }
      }
    }
    const dataStartRow = hasSubHeaderRow ? headerRow + 2 : headerRow + 1;
    const isScoreHeader = (label: string) =>
      /diem|ddg|dtb|danh gia lai|kiem tra|giua ky|cuoi ky/.test(fold(label));
    const nameColumns = headers
      .filter((h) => /ho.*ten|^ho(\s*(va\s*ten\s*lot|lot|dem))?$|^ten$/.test(fold(h.label)))
      .map((h) => h.index);
    // Some supplied workbooks merge only the name header across surname/given-name columns.
    for (const col of [...nameColumns]) {
      const next = sheet.getRow(headerRow).getCell(col + 1);
      if (
        next.type === ExcelJS.ValueType.Merge &&
        !nameColumns.includes(col + 1)
      )
        nameColumns.push(col + 1);
    }
    const homeCol = headers.find((h) => /lop/.test(fold(h.label)))?.index;
    const birthCol = headers.find((h) => /ngay.*sinh/.test(fold(h.label)))?.index;
    const sheetCountCol = headers.find((h) =>
      /so.*to/.test(fold(h.label)),
    )?.index;
    const nonScoreKnown = new Set<number>([
      ...(idColumn ? [idColumn] : []),
      ...nameColumns,
      ...(homeCol ? [homeCol] : []),
      ...(birthCol ? [birthCol] : []),
      ...(sheetCountCol ? [sheetCountCol] : []),
      ...headers
        .filter((h) => ["stt", "sott", "sothutu"].includes(normalizeHeaderKey(h.label)))
        .map((h) => h.index),
    ]);
    const isNumericScoreCol = (colIdx: number) => {
      const hLabel = fold(headers.find((h) => h.index === colIdx)?.label ?? "");
      if (/ghi chu|note|email|sdt|dien thoai|nhan xet/.test(hLabel)) return false;
      let hasGrade = false;
      for (let r = headerRow + 1; r <= Math.min(sheet.rowCount, headerRow + 100); r++) {
        const raw = cellText(sheet.getRow(r).getCell(colIdx));
        if (!raw) continue;
        if (normalizeGrade(raw) === null) return false;
        hasGrade = true;
      }
      return hasGrade;
    };
    const columns: Column[] = headers
      .filter(
        (h) =>
          !nonScoreKnown.has(h.index) &&
          (isScoreHeader(h.label) || isNumericScoreCol(h.index)),
      )
      .map((h) => ({
        key: `c${h.index}`,
        label: h.label,
        role: reportColumnRole(h.label),
        sourceColumn: h.index,
      }));
    const scoreCols = new Set(columns.map((c) => c.sourceColumn));
    const sttCol =
      headers.find((h) =>
        ["stt", "sott", "sothutu"].includes(normalizeHeaderKey(h.label)),
      )?.index ?? (sttHeaderCol || undefined);
    // Only STT and Mã học sinh / MSSV are required (Ngày sinh, Họ tên, Email, và cột điểm đều không bắt buộc).
    const allowAutoStt =
      group === "BANGDIEM" || group === "DIEMMOI" || group === "Ảnh test THPT";
    const missingRequired: string[] = [];
    if (!sttCol && !allowAutoStt) missingRequired.push("STT");
    if (!idColumn) missingRequired.push("Mã học sinh / MSSV");
    if (missingRequired.length) {
      throw new Error(
        `Sheet "${sheet.name}": thiếu cột bắt buộc (${missingRequired.join(", ")}). Chỉ cần đảm bảo có đủ 2 cột STT và Mã học sinh (đánh dấu * đỏ trong file mẫu).`,
      );
    }
    const excelColumns: DraftExcelColumn[] = headers.map((h) => ({
      key: `c${h.index}`,
      label: h.label,
      kind:
        h.index === sttCol
          ? "stt"
          : h.index === idColumn
            ? "id"
            : scoreCols.has(h.index)
              ? "score"
              : "meta",
      sourceColumn: h.index,
    }));
    // Always include a default optional Email column right before the first score column if not already in the sheet.
    const hasEmailCol = excelColumns.some((c) => /e-?mail/i.test(fold(c.label)));
    if (!hasEmailCol) {
      const firstScoreIdx = excelColumns.findIndex((c) => c.kind === "score");
      const emailCol: DraftExcelColumn = {
        key: "__meta_email",
        label: "Email",
        kind: "meta",
        sourceColumn: 0,
      };
      if (firstScoreIdx >= 0) {
        excelColumns.splice(firstScoreIdx, 0, emailCol);
      } else {
        excelColumns.push(emailCol);
      }
    }
    const metaCols = excelColumns.filter((c) => c.kind === "meta" && c.sourceColumn > 0);
    const rows: ImportedRow[] = [],
      seen = new Set<string>();
    const isFooterSummaryRow = (cellsText: string[]) => {
      const joined = fold(cellsText.join(" ")).replace(/\s+/g, " ").trim();
      if (!joined) return false;
      return (
        /so\s*hoc\s*sinh\s*dat|ty\s*le\s*%|tong\s*so\s*hoc\s*sinh|giao\s*vien\s*bo\s*mon|ky\s*ten/.test(
          joined,
        ) ||
        /^-\s*(tot|kha|dat|chua\s*dat)\b/.test(joined) ||
        /\bsl\s*:\s*\d/.test(joined)
      );
    };
    for (let r = dataStartRow; r <= Math.min(sheet.rowCount, 10001); r++) {
      const row = sheet.getRow(r);
      const rawIdCell = idColumn ? cellText(row.getCell(idColumn)).trim() : "";
      const rawSttCell = sttCol ? cellText(row.getCell(sttCol)).trim() : "";
      const fullName = nameColumns
        .map((c) => cellText(row.getCell(c)))
        .join(" ")
        .trim();
      const rawBirth = birthCol ? cellText(row.getCell(birthCol)).trim() : "";
      const rowPreviewTexts: string[] = [];
      for (let c = 1; c <= Math.min(sheet.columnCount, 12); c++) {
        const t = cellText(row.getCell(c)).trim();
        if (t) rowPreviewTexts.push(t);
      }
      if (!rowPreviewTexts.length) continue;
      if (!/^\d+$/.test(rawSttCell) && isFooterSummaryRow(rowPreviewTexts)) {
        break;
      }
      const hasAnyScore = columns.some(
        (col) => col.sourceColumn ? cellText(row.getCell(col.sourceColumn)).trim() !== "" : false,
      );
      // Skip completely empty trailing rows or signature/note footers with no ID, STT, name, birth date, or score
      if (!rawIdCell && !rawSttCell && !fullName && !rawBirth && !hasAnyScore) {
        continue;
      }
      if (sttCol && !/^\d+$/.test(rawSttCell)) {
        // Ignore trailing notes/signatures below student rows
        if (!rawIdCell && rows.length > 0) continue;
        throw new Error(
          `Sheet "${sheet.name}" dòng ${r}: thiếu STT dạng số hợp lệ (cột bắt buộc).`,
        );
      }
      const externalId = normalizeIdentifier(rawIdCell);
      if (!externalId) {
        throw new Error(
          `Sheet "${sheet.name}" dòng ${r}: thiếu Mã học sinh / MSSV bắt buộc.`,
        );
      }
      if (!/\d/.test(externalId)) {
        throw new Error(
          `Sheet "${sheet.name}" dòng ${r}: Mã học sinh / MSSV "${rawIdCell}" không hợp lệ (cần chứa chữ số).`,
        );
      }
      if (seen.has(externalId))
        throw new Error(
          `Sheet ${sheet.name}: mã ${externalId} bị trùng. Hãy sửa Excel trước khi nhập.`,
        );
      seen.add(externalId);
      const values: ImportedRow["values"] = {};
      // Retain every non-identifier source cell so the preview can remap score columns.
      for (let c = 1; c <= sheet.columnCount; c++) {
        const raw = cellText(row.getCell(c));
        values[`c${c}`] = {
          value: raw === "" ? null : (normalizeGrade(raw) ?? raw),
          address: row.getCell(c).address,
        };
      }
      const rawSheetCount = sheetCountCol
        ? cellText(row.getCell(sheetCountCol))
        : "";
      const parsedSheetCount = /^\d+$/.test(rawSheetCount)
        ? Number(rawSheetCount)
        : null;
      const extraFields: Record<string, string | number | null> = {};
      for (const col of metaCols) {
        const val = cellText(row.getCell(col.sourceColumn));
        if (val !== "") {
          const isEmail = /e-?mail/i.test(fold(col.label));
          extraFields[isEmail ? "Email" : col.label] = val;
        }
      }
      rows.push({
        externalId,
        name: nameColumns
          .sort((a, b) => a - b)
          .map((c) => cellText(row.getCell(c)))
          .join(" ")
          .trim(),
        homeroom: homeCol ? cellText(row.getCell(homeCol)) : "",
        birthDate: birthCol ? cellText(row.getCell(birthCol)) : "",
        sheetCount: parsedSheetCount,
        ordinal: /^\d+$/.test(rawSttCell) ? Number(rawSttCell) : rows.length + 1,
        extraFields,
        values,
      });
    }
    const friendlyClassName = detectedClassLabel
      ? `${/^lớp\b/i.test(detectedClassLabel) ? detectedClassLabel : `Lớp ${detectedClassLabel}`}${detectedSubject ? ` - ${detectedSubject}` : ""}`
      : sheet.name;
    sheets.push({
      id: randomUUID(),
      name: sheet.name,
      className: friendlyClassName,
      subject: detectedSubject,
      term: detectedTerm,
      group,
      workbookId: asset.id,
      workbookName: asset.originalName,
      hash: asset.hash,
      templateType: inferTemplateType(columns),
      identifierLabel,
      columns,
      excelColumns,
      identifierColumn: Math.max(0, (idColumn || sttCol || 1) - 1),
      rows,
      selected: true,
      headers,
    });
  }
  if (!sheets.length && skippedSheetErrors.length) {
    throw new Error(skippedSheetErrors[0]);
  }
  return sheets;
}

export async function buildDraft(
  ownerId: string,
  inputs: { asset: AssetDoc; group: string }[],
): Promise<ImportBatchDoc> {
  const draft: Draft = { sheets: [], images: [], warnings: [] };
  for (const input of inputs) {
    if (input.asset.mime.includes("spreadsheet")) {
      const checkedExists = inputs.some(
        (x) => x.group === input.group && /check/i.test(x.asset.originalName),
      );
      if (checkedExists && !/check/i.test(input.asset.originalName)) {
        draft.warnings.push(
          `Giữ ${input.asset.originalName} làm tài liệu bổ sung; dùng bản đã check để đối chứng.`,
        );
        continue;
      }
      const sheets = await parseWorkbook(input.asset, input.group);
      if (!sheets.length)
        draft.warnings.push(
          `${input.asset.originalName}: chưa tìm thấy cột MSSV / Mã học sinh.`,
        );
      draft.sheets.push(...sheets);
    }
  }
  for (const input of inputs) {
    if (input.asset.mime.startsWith("image/"))
      addImage(input.asset, input.group);
    if (input.asset.mime === "application/pdf") {
      const rendered = await worker.request({
        command: "render_pdf",
        path: assetPath(input.asset),
        outputDir: path.join(storage, "derived", randomUUID()),
      });
      for (const filename of rendered.files as string[])
        addImage(await saveDerived(ownerId, filename), input.group);
    }
  }
  function addImage(asset: AssetDoc, group: string) {
    const name = fold(asset.originalName),
      number =
        name.match(/(?:form[_ ]*|anh(?: test)?(?: scan)?[_ ]*)(\d+)/)?.[1] ??
        name.match(/(\d+)/)?.[1];
    const sheet = draft.sheets.find(
      (s) => s.group === group && s.name.match(/(\d+)\s*$/)?.[1] === number,
    );
    const pageKey = name
      .replace(/scan[_ ]*/g, "")
      .replace(/\.(jpe?g|png)$/, "")
      .replace(/\s+/g, " ")
      .trim();
    const previous = draft.images.find(
      (i) => i.group === group && i.pageKey === pageKey,
    );
    const isScan = name.includes("scan");
    if (previous && isScan) previous.primary = false;
    draft.images.push({
      id: randomUUID(),
      assetId: asset.id,
      name: asset.originalName,
      group,
      sheetId: sheet?.id ?? "",
      pageKey,
      primary: !previous || isScan,
      order: draft.images.filter((i) => i.sheetId === sheet?.id).length + 1,
      excluded: false,
    });
  }
  if (draft.images.some((i) => !i.sheetId))
    draft.warnings.push(
      "Có ảnh chưa ghép được với sheet. Hãy chọn lớp hoặc tạo lớp số hóa trước khi nhập.",
    );
  const created = await ImportBatchModel.create({
    ownerId,
    payloadJson: JSON.stringify(draft),
  });
  return cleanDoc(created)! as ImportBatchDoc;
}

export async function sampleDraft(ownerId: string) {
  const inputs: { asset: AssetDoc; group: string }[] = [];
  const sampleGroups = new Set(["BANGDIEM", "DIEMMOI", "Ảnh test THPT"]);
  for (const folder of await readdir(path.join(root, "data"), {
    withFileTypes: true,
  })) {
    if (!folder.isDirectory() || !sampleGroups.has(folder.name)) continue;
    for (const name of await readdir(path.join(root, "data", folder.name))) {
      if (name.startsWith("~$") || !/\.(jpe?g|png|xlsx|pdf)$/i.test(name))
        continue;
      inputs.push({
        asset: await saveAsset(
          ownerId,
          name,
          await readFile(path.join(root, "data", folder.name, name)),
        ),
        group: folder.name,
      });
    }
  }
  return buildDraft(ownerId, inputs);
}

export async function commitDraft(
  ownerId: string,
  batchId: string,
  incoming: {
    sheets: Partial<DraftSheet>[];
    images: DraftImage[];
    targetClassId?: string;
  },
  onCreateClass?: () => void,
) {
  const batch = cleanDoc(
    await ImportBatchModel.findOne({ _id: batchId, ownerId }).lean(),
  );
  if (!batch) throw new Error("Không tìm thấy lần nhập.");
  if (batch.committed) throw new Error("Lần nhập này đã được hoàn tất.");
  const draft = parseJson<Draft>(batch.payloadJson, {
    sheets: [],
    images: [],
    warnings: [],
  });
  const images = incoming.images;
  const targetClass = incoming.targetClassId
    ? cleanDoc(
      await ClassModel.findOne({
        _id: incoming.targetClassId,
        ownerId,
      }).lean(),
    )
    : null;
  if (incoming.targetClassId && !targetClass)
    throw new Error("Không tìm thấy lớp đích.");
  if (
    images.some(
      (i) => i.sheetId && !draft.sheets.some((s) => s.id === i.sheetId),
    )
  )
    throw new Error("Sheet ghép ảnh không hợp lệ.");
  if (
    images.length > draft.images.length ||
    images.some(
      (i) =>
        !draft.images.some((d) => d.id === i.id && d.assetId === i.assetId),
    )
  )
    throw new Error("Danh sách ảnh không hợp lệ.");
  // User choices may change mappings, never source rows or ownership.
  const sheets = draft.sheets.map((s) => {
    const update = incoming.sheets.find((x) => x.id === s.id);
    return {
      ...s,
      selected: update?.selected ?? s.selected,
      className: String(update?.className ?? s.className).slice(0, 200),
      columns: (update?.columns ?? s.columns).map((col) => ({
        ...col,
        role: col.role ?? reportColumnRole(col.label),
      })),
    };
  });

  const ids: string[] = [];
  for (const sheet of sheets.filter((s) => s.selected)) {
    if (
      sheet.columns.some(
        (c) => !sheet.headers.some((h) => `c${h.index}` === c.key),
      )
    )
      throw new Error(`Ánh xạ cột của ${sheet.name} chưa hợp lệ.`);
    const importKey = createHash("sha256")
      .update(`${sheet.hash}:${sheet.name}`)
      .digest("hex");
    const existing = cleanDoc(
      await ClassModel.findOne({ ownerId, importKey }).lean(),
    );
    if (!existing) onCreateClass?.();
    const cls =
      existing ??
      cleanDoc(
        await ClassModel.create({
          ownerId,
          importKey,
          name: sheet.className,
          subject: sheet.subject ?? "",
          term: sheet.term ?? "",
          description: sheet.group,
          templateType: sheet.templateType,
          sourceGroup: sheet.group,
          sourceWorkbookName: sheet.workbookName,
          identifierLabel: sheet.identifierLabel,
          workbookId: sheet.workbookId,
          sheetName: sheet.name,
          identifierColumn: sheet.identifierColumn,
          columns: sheet.columns,
          excelColumns: sheet.excelColumns,
          columnsJson: JSON.stringify(sheet.columns),
        }),
      )!;
    ids.push(cls.id);
    if (!existing && sheet.rows.length) {
      const studentDocs: any[] = [];
      const cellDocs: any[] = [];
      for (const row of sheet.rows) {
        const studentId = randomUUID();
        studentDocs.push({
          _id: studentId,
          classId: cls.id,
          externalId: row.externalId,
          name: row.name,
          homeroom: row.homeroom,
          birthDate: row.birthDate,
          sheetCount: row.sheetCount,
          ordinal: row.ordinal,
          extraFields: row.extraFields,
        });
        for (const col of sheet.columns) {
          cellDocs.push({
            _id: randomUUID(),
            classId: cls.id,
            studentId,
            columnKey: col.key,
            columnRole: col.role ?? null,
            expectedValue: row.values[col.key]?.value ?? null,
            expectedAddress: row.values[col.key]?.address ?? null,
          });
        }
      }
      await StudentModel.insertMany(studentDocs);
      if (cellDocs.length) await ScoreCellModel.insertMany(cellDocs);
    }
    const selected = images.filter(
      (i) => i.sheetId === sheet.id && !i.excluded,
    );
    await attachPages(cls.id, selected);
  }
  const unassigned = images.filter((i) => !i.sheetId && !i.excluded);
  if (unassigned.length) {
    const key = createHash("sha256")
      .update(
        unassigned
          .map((i) => i.assetId)
          .sort()
          .join(":"),
      )
      .digest("hex");
    const defaultCols: Column[] = [
      { key: "score1", label: "Điểm 1", role: "score:number:1" },
      { key: "score2", label: "Điểm 2", role: "score:number:2" },
    ];
    const cls =
      targetClass ??
      cleanDoc(await ClassModel.findOne({ ownerId, importKey: key }).lean()) ??
      cleanDoc(
        await ClassModel.create({
          ownerId,
          importKey: key,
          name: "Tài liệu chờ đối chứng",
          description: "Số hóa từ ảnh; chưa có Excel đối chứng.",
          templateType: "compact",
          identifierColumn: 1,
          columns: defaultCols,
          columnsJson: JSON.stringify(defaultCols),
        }),
      )!;
    ids.push(cls.id);
    await attachPages(cls.id, unassigned);
  }
  await ImportBatchModel.updateOne(
    { _id: batchId },
    { $set: { committed: true } },
  );
  await ActivityModel.create({
    ownerId,
    text: `Đã nhập ${ids.length} lớp từ tài liệu.`,
  });
  return ids;
}

async function attachPages(classId: string, images: DraftImage[]) {
  const grouped = new Map<string, DraftImage[]>();
  for (const img of [...images].sort((a, b) => a.order - b.order)) {
    const key = `${img.group}:${img.pageKey}`;
    grouped.set(key, [...(grouped.get(key) ?? []), img]);
  }
  const pages = cleanDocs(await PageModel.find({ classId }).lean());
  const pageIds = pages.map((p) => p.id);
  const allVariants = pageIds.length
    ? cleanDocs(
      await PageVariantModel.find({ pageId: { $in: pageIds } }).lean(),
    )
    : [];
  const current = pages.map((p) => ({
    ...p,
    variants: allVariants.filter((v) => v.pageId === p.id),
  }));
  let ordinal = current.length;
  for (const imgs of grouped.values()) {
    const found = current.find((p) =>
      p.variants.some((v) => imgs.some((i) => i.assetId === v.assetId)),
    );
    const page =
      found ??
      cleanDoc(
        await PageModel.create({
          classId,
          label: imgs[0].pageKey,
          ordinal: ordinal++,
        }),
      )!;
    for (const img of imgs)
      if (!found?.variants.some((v) => v.assetId === img.assetId))
        await PageVariantModel.create({
          pageId: page.id,
          assetId: img.assetId,
          primary:
            img.primary || (!imgs.some((i) => i.primary) && imgs[0] === img),
        });
  }
}
