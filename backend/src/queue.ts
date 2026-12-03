import { processPhotoPage } from "./photo-ocr";
import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  ActivityModel,
  AssetModel,
  ClassModel,
  JobModel,
  ObservationModel,
  OcrRevisionModel,
  PageModel,
  PageVariantModel,
  ScoreCellModel,
  StudentModel,
  cleanDoc,
  cleanDocs,
} from "./db";
import { worker } from "./worker-client";
import { storage, assetPath, saveDerived } from "./files";
import { normalizeIdentifier, parseJson, type Column } from "./domain";

let draining = false;
export const queueState = () => ({ busy: draining });

export async function recoverQueue() {
  await JobModel.updateMany(
    { status: "running" },
    {
      $set: {
        status: "queued",
        message: "Tiếp tục sau khi khởi động lại.",
      },
    },
  );
  void drainQueue();
}

export async function drainQueue() {
  if (draining) return;
  draining = true;
  try {
    while (true) {
      const job = cleanDoc(
        await JobModel.findOne({ status: "queued" })
          .sort({ createdAt: 1 })
          .lean(),
      );
      if (!job) break;
      const cls = cleanDoc(await ClassModel.findById(job.classId).lean());
      if (!cls) {
        await JobModel.updateOne(
          { _id: job.id },
          { $set: { status: "failed", error: "Không tìm thấy lớp." } },
        );
        continue;
      }
      await JobModel.updateOne(
        { _id: job.id },
        { $set: { status: "running", message: "Đang chuẩn bị nhận dạng bảng điểm…" } },
      );
      const pageIds = parseJson<string[]>(job.pageIdsJson, []),
        errors: string[] = job.error ? job.error.split("\n") : [];
      let written = job.written ?? 0, skipped = job.skipped ?? 0, review = job.needsReview ?? 0;
      let cancelled = false;
      const jobState = { v1Exhausted: false };
      for (let index = job.completed; index < pageIds.length; index++) {
        const freshJob = await JobModel.findById(job.id).select({ status: 1 }).lean();
        if (!freshJob || freshJob.status !== "running") {
          cancelled = true;
          break;
        }
        const page = cleanDoc(
          await PageModel.findOne({
            _id: pageIds[index],
            classId: job.classId,
          }).lean(),
        );
        try {
          const variants = page
            ? cleanDocs(
              await PageVariantModel.find({ pageId: page.id }).lean(),
            )
            : [];
          const variant =
            variants.find((v) => v.primary) ?? variants[0];
          const asset = variant
            ? cleanDoc(await AssetModel.findById(variant.assetId).lean())
            : null;
          if (!page || !variant || !asset)
            throw new Error("Trang không còn ảnh nguồn.");
          await JobModel.updateOne(
            { _id: job.id },
            {
              $set: {
                message: `Đang đọc ${page.label} (${index + 1}/${pageIds.length})`,
              },
            },
          );
          if (job.purpose) {
            const counts = await processPhotoPage(
              job,
              page.id,
              asset.id,
              assetPath(asset),
              index,
              pageIds.length,
              jobState,
            );
            written += counts.written; skipped += counts.skipped; review += counts.review;
            const pct = Math.round(((index + 1) / pageIds.length) * 100);
            await JobModel.updateOne({ _id: job.id }, { $set: { completed: index + 1, progressPercent: pct, written, skipped, needsReview: review } });
            continue;
          }
          const columns = cls.columns?.length
            ? cls.columns
            : parseJson<Column[]>(cls.columnsJson, []),
            mapping = parseJson<Record<string, string>>(
              page.rowMappingJson,
              {},
            );
          const outputDir = path.join(storage, "derived", randomUUID());
          const result = await worker.request(
            {
              command: "ocr",
              path: assetPath(asset),
              outputDir,
              columns,
              identifierColumn: cls.identifierColumn,
              layout: parseJson(page.layoutJson, null),
              forceRows: Object.keys(mapping).map(Number),
            },
            120_000,
          );
          if (!result.rows.length)
            throw new Error(
              "Chưa đọc được mã học sinh. Hãy căn chỉnh bảng, xác nhận cột mã và đọc lại trang.",
            );
          const processed = await saveDerived(
            job.ownerId,
            result.processedPath,
          );
          for (const row of result.rows) {
            if (row.rowCropPath)
              row.rowCropAssetId = (
                await saveDerived(job.ownerId, row.rowCropPath)
              ).id;
            for (const cell of row.cells)
              cell.cropAssetId = (
                await saveDerived(job.ownerId, cell.cropPath)
              ).id;
          }

          await ObservationModel.deleteMany({ pageId: page.id });
          const seen = new Set<string>();
          for (const row of result.rows) {
            const externalId = normalizeIdentifier(
              mapping[String(row.rowIndex)] ?? row.externalId,
            );
            const mapped = Boolean(mapping[String(row.rowIndex)]);
            let student = cleanDoc(
              await StudentModel.findOne({
                classId: job.classId,
                externalId,
              }).lean(),
            );
            let studentCells = student
              ? cleanDocs(
                await ScoreCellModel.find({ studentId: student.id }).lean(),
              )
              : [];
            if (
              !cls.workbookId &&
              !student &&
              (mapped || row.identifierConfidence >= 0.9) &&
              !seen.has(externalId)
            ) {
              const studentId = randomUUID();
              const ordinal =
                (await StudentModel.countDocuments({ classId: job.classId })) +
                1;
              student = cleanDoc(
                await StudentModel.create({
                  _id: studentId,
                  classId: job.classId,
                  externalId,
                  ordinal,
                }),
              )!;
              if (columns.length) {
                const cellDocs = columns.map((col) => ({
                  _id: randomUUID(),
                  classId: job.classId,
                  studentId,
                  columnKey: col.key,
                  columnRole: col.role ?? null,
                }));
                await ScoreCellModel.insertMany(cellDocs);
                studentCells = cleanDocs(
                  await ScoreCellModel.find({ studentId }).lean(),
                );
              }
            }
            if (
              !student ||
              (!mapped && row.identifierConfidence < 0.9) ||
              seen.has(externalId)
            ) {
              const { cells, ...rest } = row;
              await ObservationModel.create({
                pageId: page.id,
                payloadJson: JSON.stringify({
                  ...rest,
                  reason: seen.has(externalId)
                    ? "Mã học sinh xuất hiện nhiều lần trên trang"
                    : !student
                      ? "Không tìm thấy mã trong lớp"
                      : "Mã nhận dạng chưa chắc chắn",
                  cells: cells.map(({ cropPath, ...c }: any) => c),
                }),
              });
              continue;
            }
            seen.add(externalId);
            for (const cell of row.cells) {
              const target = studentCells.find(
                (c) => c.columnKey === cell.columnKey,
              );
              if (!target) continue;
              if (target.pendingVerification && cell.value !== null && cell.value === target.expectedValue && cell.confidence >= (job.threshold ?? 0.9))
                await ScoreCellModel.updateOne({ _id: target.id, expectedValue: target.expectedValue, finalGrade: target.finalGrade }, { $set: { pendingVerification: false } });
              await OcrRevisionModel.create({
                cellId: target.id,
                pageId: page.id,
                assetId: variant.assetId,
                rawText: cell.rawText,
                value: cell.value,
                confidence: cell.confidence,
                bboxJson: JSON.stringify(cell.bbox),
                cropAssetId: cell.cropAssetId,
                rowCropAssetId: row.rowCropAssetId ?? null,
                processedAssetId: processed.id,
                transformJson: JSON.stringify(result.transform),
              });
            }
          }
          await PageModel.updateOne(
            { _id: page.id },
            {
              $set: {
                layoutJson: JSON.stringify({
                  ...result.layout,
                  processedAssetId: processed.id,
                }),
              },
            },
          );
          await JobModel.updateOne(
            { _id: job.id },
            {
              $set: {
                completed: index + 1,
                progressPercent: Math.round(((index + 1) / pageIds.length) * 100),
              },
            },
          );
        } catch (error) {
          const cur = await JobModel.findById(job.id).select({ status: 1 }).lean();
          if (!cur || cur.status !== "running") {
            cancelled = true;
            break;
          }
          errors.push(`${page?.label ?? "Trang"}: ${(error as Error).message}`);
          await JobModel.updateOne(
            { _id: job.id },
            { $set: { completed: index + 1, error: errors.join("\n") } },
          );
        }
      }
      if (cancelled) continue;
      const status =
        errors.length === pageIds.length
          ? "failed"
          : errors.length
            ? "partial"
            : "completed";
      const summary = job.purpose === "structure"
        ? `Đã dựng danh sách lớp · Cần duyệt ${review}.`
        : `Đã ghi ${written} ô · Bỏ qua hoặc khớp ${skipped} · Cần duyệt ${review}.`;
      await JobModel.updateOne(
        { _id: job.id },
        {
          $set: {
            status,
            progressPercent: status === "completed" ? 100 : Math.round((pageIds.length ? (job.completed / pageIds.length) * 100 : 0)),
            error: errors.join("\n") || null,
            message:
              job.purpose ? summary + (errors.length ? " Hãy kiểm tra và chạy lại trang lỗi." : "")
                : status === "completed" ? "Đã đọc xong. Mở bảng điểm để kiểm duyệt."
                  : "Một số trang cần kiểm tra; có thể chạy lại riêng từng trang.",
          },
        },
      );
      await ActivityModel.create({
        ownerId: job.ownerId,
        classId: job.classId,
        text: `OCR ${cls.name}: ${pageIds.length - errors.length}/${pageIds.length} trang hoàn tất.`,
      });
      if (status !== "failed") {
        await ClassModel.updateOne(
          { _id: job.classId, finalizedAt: { $ne: null } },
          { $set: { dirtySinceFinalize: true } },
        );
      }
    }
  } finally {
    draining = false;
  }
}
