import {
  AssetModel,
  ClassModel,
  ObservationModel,
  OcrRevisionModel,
  PageModel,
  PageVariantModel,
  ReviewModel,
  ScoreCellModel,
  StudentModel,
  cleanDoc,
  cleanDocs,
} from "./db";
import { parseJson, statusFor } from "./domain";

export async function loadCellsWithRelations(studentIds: string[]) {
  if (!studentIds.length) return new Map<string, any[]>();
  const cells = cleanDocs(
    await ScoreCellModel.find({ studentId: { $in: studentIds } }).lean(),
  );
  const cellIds = cells.map((c) => c.id);
  const [latestRevs, latestReviews] = cellIds.length
    ? await Promise.all([
        OcrRevisionModel.aggregate([
          { $match: { cellId: { $in: cellIds } } },
          { $sort: { createdAt: -1 } },
          { $group: { _id: "$cellId", doc: { $first: "$$ROOT" } } },
        ]),
        ReviewModel.aggregate([
          { $match: { cellId: { $in: cellIds } } },
          { $sort: { createdAt: -1 } },
          { $group: { _id: "$cellId", doc: { $first: "$$ROOT" } } },
        ]),
      ])
    : [[], []];
  const revByCell = new Map<string, any>(
    latestRevs.map((r: any) => [r._id, cleanDoc(r.doc)]),
  );
  const reviewByCell = new Map<string, any>(
    latestReviews.map((r: any) => [r._id, cleanDoc(r.doc)]),
  );
  const byStudent = new Map<string, any[]>();
  for (const cell of cells) {
    const rev = revByCell.get(cell.id);
    const review = reviewByCell.get(cell.id);
    const enriched = {
      ...cell,
      revisions: rev ? [rev] : [],
      reviews: review ? [review] : [],
    };
    const list = byStudent.get(cell.studentId) ?? [];
    list.push(enriched);
    byStudent.set(cell.studentId, list);
  }
  return byStudent;
}

export async function loadCellWithRelations(cellId: string) {
  const cell = cleanDoc(await ScoreCellModel.findById(cellId).lean());
  if (!cell) return null;
  const [revisions, reviews] = await Promise.all([
    OcrRevisionModel.find({ cellId }).sort({ createdAt: -1 }).limit(1).lean(),
    ReviewModel.find({ cellId }).sort({ createdAt: -1 }).limit(1).lean(),
  ]);
  return {
    ...cell,
    revisions: cleanDocs(revisions),
    reviews: cleanDocs(reviews),
  };
}

export function presentCell(cell: any, threshold: number) {
  const revision = cell.revisions[0],
    lastReview = cell.reviews[0];
  const stale = Boolean(
    lastReview && (lastReview.revisionId ?? null) !== (revision?.id ?? null),
  );
  const review = stale ? undefined : lastReview;
  return {
    ...cell,
    revisions: undefined,
    reviews: undefined,
    revision: revision
      ? {
          ...revision,
          bbox: parseJson(revision.bboxJson, null),
          bboxJson: undefined,
          transformJson: undefined,
        }
      : null,
    review: review ?? null,
    previousReview: stale ? lastReview : null,
    stale,
    status: (() => {
      const currentScore = cell.finalGrade ?? cell.expectedValue;
      if (revision?.purpose === "compare") {
        // Every new compare upload evaluates fresh green/red/yellow against the current table score
        return statusFor(currentScore, revision, review, threshold, false);
      }
      if (revision?.purpose === "entry") {
        if (
          cell.pendingVerification &&
          revision.value === currentScore &&
          revision.confidence >= threshold
        ) {
          return "pending";
        }
        return statusFor(currentScore, revision, review, threshold, false);
      }
      return statusFor(cell.expectedValue, revision, review, threshold, stale);
    })(),
  };
}

export async function classResults(
  ownerId: string,
  classId: string,
  threshold: number,
) {
  const cls = cleanDoc(
    await ClassModel.findOne({ _id: classId, ownerId }).lean(),
  );
  if (!cls) return null;
  const [students, pages] = await Promise.all([
    StudentModel.find({ classId }).sort({ ordinal: 1 }).lean().then(cleanDocs),
    PageModel.find({ classId }).sort({ ordinal: 1 }).lean().then(cleanDocs),
  ]);
  const cellsByStudent = await loadCellsWithRelations(
    students.map((s) => s.id),
  );
  const pageIds = pages.map((p) => p.id);
  const [variants, obsDocs] = pageIds.length
    ? await Promise.all([
        PageVariantModel.find({ pageId: { $in: pageIds } })
          .lean()
          .then(cleanDocs),
        ObservationModel.find({ pageId: { $in: pageIds } })
          .sort({ createdAt: 1 })
          .lean()
          .then(cleanDocs),
      ])
    : [[], []];
  const assetIds = [...new Set(variants.map((v) => v.assetId))];
  const assets = assetIds.length
    ? cleanDocs(
        await AssetModel.find({ _id: { $in: assetIds } })
          .select({ _id: 1, originalName: 1, mime: 1 })
          .lean(),
      )
    : [];
  const assetById = new Map(assets.map((a) => [a.id, a]));
  const pageById = new Map(pages.map((p) => [p.id, p]));
  const obsCountByPage = new Map<string, number>();
  const rowSuggestions: Array<{
    id: string;
    pageId: string;
    pageLabel: string;
    rowIndex: number;
    stt: number | null;
    externalId: string;
    name: string;
    birthDate: string;
    identifierConfidence: number;
    reason: string;
    rowCropAssetId: string | null;
    cells: Array<{
      columnKey: string;
      rawText: string;
      value: string | null;
      confidence: number;
      cropAssetId?: string;
    }>;
  }> = [];
  const seenRowKeys = new Set<string>();
  for (const obs of obsDocs) {
    obsCountByPage.set(obs.pageId, (obsCountByPage.get(obs.pageId) ?? 0) + 1);
    const payload = parseJson<any>(obs.payloadJson, null);
    if (!payload) continue;
    const extId = String(payload.externalId ?? "").trim();
    const cells = Array.isArray(payload.cells) ? payload.cells : [];
    const hasNumericCell = cells.some(
      (c: any) => c.value !== null && c.value !== undefined && c.value !== "",
    );
    // Skip table header rows caught before header calibration
    if (
      payload.reason === "Không tìm thấy mã trong lớp" &&
      !/\d/.test(extId) &&
      !hasNumericCell
    ) {
      continue;
    }
    const dedupeKey = `${obs.pageId}:${payload.rowIndex}:${extId}`;
    if (seenRowKeys.has(dedupeKey)) continue;
    seenRowKeys.add(dedupeKey);
    rowSuggestions.push({
      id: obs.id,
      pageId: obs.pageId,
      pageLabel: pageById.get(obs.pageId)?.label ?? "",
      rowIndex: Number(payload.rowIndex ?? 0),
      stt: typeof payload.stt === "number" ? payload.stt : null,
      externalId: extId,
      name: String(payload.name ?? "").trim(),
      birthDate: String(payload.birthDate ?? "").trim(),
      identifierConfidence: Number(payload.identifierConfidence ?? 0),
      reason: String(payload.reason ?? ""),
      rowCropAssetId: payload.rowCropAssetId ?? null,
      cells: cells.map((c: any) => ({
        columnKey: String(c.columnKey ?? ""),
        rawText: String(c.rawText ?? ""),
        value: c.value ?? null,
        confidence: Number(c.confidence ?? 0),
        ...(c.cropAssetId ? { cropAssetId: String(c.cropAssetId) } : {}),
      })),
    });
  }
  const variantsByPage = new Map<string, any[]>();
  for (const v of variants) {
    const list = variantsByPage.get(v.pageId) ?? [];
    list.push({ ...v, asset: assetById.get(v.assetId) ?? null });
    variantsByPage.set(v.pageId, list);
  }
  const mappedPages = pages.map((p) => ({
    ...p,
    viewRotation: p.viewRotation ?? 0,
    variants: variantsByPage.get(p.id) ?? [],
    _count: { observations: obsCountByPage.get(p.id) ?? 0 },
    layout: parseJson<any>(p.layoutJson, null),
    rowMapping: parseJson(p.rowMappingJson, {}),
    layoutJson: undefined,
    rowMappingJson: undefined,
  }));
  const columnSuggestions: Array<{
    id: string;
    pageId: string;
    pageLabel: string;
    gridIndex: number;
    suggestedLabel: string;
  }> = [];
  const seenGridCols = new Set<number>();
  for (const page of mappedPages) {
    if (page.photoColumns) {
      page.photoColumns.forEach((c,gridIndex)=>{
        if (c.role.startsWith("score:") && !c.key) columnSuggestions.push({
          id:page.id+":"+gridIndex,pageId:page.id,pageLabel:page.label,gridIndex,suggestedLabel:c.label,
        });
      });
      continue;
    }
    const layout = page.layout;
    if (!layout || !Array.isArray(layout.xLines) || !Array.isArray(layout.scoreColumns))
      continue;
    const totalGridCols = layout.xLines.length - 1;
    const mappedIndices = new Set<number>(
      layout.scoreColumns.map((c: any) => Number(c.index)),
    );
    const minScoreIndex = layout.scoreColumns.length
      ? Math.min(...layout.scoreColumns.map((c: any) => Number(c.index)))
      : (layout.idColumn ?? 0) + 1;
    for (let idx = minScoreIndex; idx < totalGridCols; idx++) {
      if (idx === layout.idColumn || mappedIndices.has(idx) || seenGridCols.has(idx))
        continue;
      seenGridCols.add(idx);
      columnSuggestions.push({
        id: `${page.id}:${idx}`,
        pageId: page.id,
        pageLabel: page.label,
        gridIndex: idx,
        suggestedLabel: `Cột bổ sung ${idx + 1}`,
      });
    }
  }
  return {
    ...cls,
    columns: cls.columns?.length
      ? cls.columns
      : parseJson(cls.columnsJson, []),
    columnsJson: undefined,
    students: students.map((s) => ({
      ...s,
      cells: (cellsByStudent.get(s.id) ?? []).map((c) =>
        presentCell(c, threshold),
      ),
    })),
    pages: mappedPages,
    suggestions: {
      rows: rowSuggestions,
      columns: columnSuggestions,
    },
  };
}
