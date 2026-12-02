import {
  ClassModel,
  ClassVersionModel,
  PageModel,
  PageVariantModel,
  ScoreCellModel,
  StudentModel,
  cleanDoc,
  cleanDocs,
  type ClassVersionDoc,
  type ClassVersionPageSnapshot,
  type ClassVersionStudentSnapshot,
} from "./db";
import { parseJson, type Column } from "./domain";

async function buildSnapshot(classId: string) {
  const cls = cleanDoc(await ClassModel.findById(classId).lean());
  if (!cls) return null;
  const columns = cls.columns?.length
    ? cls.columns
    : parseJson<Column[]>(cls.columnsJson, []);
  const [students, pages] = await Promise.all([
    StudentModel.find({ classId }).sort({ ordinal: 1 }).lean().then(cleanDocs),
    PageModel.find({ classId }).sort({ ordinal: 1 }).lean().then(cleanDocs),
  ]);
  const studentIds = students.map((s) => s.id);
  const cells = studentIds.length
    ? cleanDocs(
        await ScoreCellModel.find({ studentId: { $in: studentIds } }).lean(),
      )
    : [];
  const cellsByStudent = new Map<string, any[]>();
  for (const c of cells) {
    const list = cellsByStudent.get(c.studentId) ?? [];
    list.push({
      id: c.id,
      columnKey: c.columnKey,
      columnRole: c.columnRole ?? null,
      pendingVerification: c.pendingVerification ?? false,
      expectedValue: c.expectedValue ?? null,
      expectedAddress: c.expectedAddress ?? null,
      finalGrade: c.finalGrade ?? null,
    });
    cellsByStudent.set(c.studentId, list);
  }
  const pageIds = pages.map((p) => p.id);
  const variants = pageIds.length
    ? cleanDocs(
        await PageVariantModel.find({ pageId: { $in: pageIds } }).lean(),
      )
    : [];
  const variantsByPage = new Map<
    string,
    Array<{ id: string; assetId: string; primary: boolean }>
  >();
  for (const v of variants) {
    const list = variantsByPage.get(v.pageId) ?? [];
    list.push({ id: v.id, assetId: v.assetId, primary: Boolean(v.primary) });
    variantsByPage.set(v.pageId, list);
  }
  const studentsSnapshot: ClassVersionStudentSnapshot[] = students.map((s) => ({
    id: s.id,
    externalId: s.externalId,
    name: s.name ?? "",
    homeroom: s.homeroom ?? "",
    birthDate: s.birthDate ?? "",
    sheetCount: s.sheetCount ?? null,
    ordinal: s.ordinal,
    extraFields: s.extraFields ?? {},
    cells: cellsByStudent.get(s.id) ?? [],
  }));
  const pagesSnapshot: ClassVersionPageSnapshot[] = pages.map((p) => ({
    id: p.id,
    label: p.label,
    ordinal: p.ordinal,
    layoutJson: p.layoutJson ?? null,
    rowMappingJson: p.rowMappingJson ?? "{}",
    viewRotation: p.viewRotation ?? 0,
      photoPurpose:p.photoPurpose,photoColumns:p.photoColumns,
    variants: variantsByPage.get(p.id) ?? [],
  }));
  return { cls, columns, studentsSnapshot, pagesSnapshot };
}

export async function ensureInitialVersion(
  ownerId: string,
  classId: string,
): Promise<ClassVersionDoc | null> {
  const existing = cleanDoc(
    await ClassVersionModel.findOne({ classId })
      .sort({ versionNumber: -1 })
      .lean(),
  ) as ClassVersionDoc | null;
  if (existing) {
    const cls = cleanDoc(await ClassModel.findById(classId).lean());
    if (cls && !cls.activeVersionId) {
      await ClassModel.updateOne(
        { _id: classId },
        { $set: { activeVersionId: existing.id } },
      );
    }
    return existing;
  }
  const snap = await buildSnapshot(classId);
  if (!snap) return null;
  const created = cleanDoc(
    await ClassVersionModel.create({
      classId,
      ownerId,
      versionNumber: 1,
      label: "Phiên bản 1",
      source: "initial",
      columns: snap.columns,
      studentsSnapshot: snap.studentsSnapshot,
      pagesSnapshot: snap.pagesSnapshot,
    }),
  )! as ClassVersionDoc;
  await ClassModel.updateOne(
    { _id: classId },
    { $set: { activeVersionId: created.id } },
  );
  return created;
}

export async function syncActiveVersion(ownerId: string, classId: string) {
  const initial = await ensureInitialVersion(ownerId, classId);
  const snap = await buildSnapshot(classId);
  if (!snap || !initial) return;
  const activeId = snap.cls.activeVersionId ?? initial.id;
  await ClassVersionModel.updateOne(
    { _id: activeId, classId },
    {
      $set: {
        columns: snap.columns,
        studentsSnapshot: snap.studentsSnapshot,
        pagesSnapshot: snap.pagesSnapshot,
      },
    },
  );
}

export async function createNewClassVersion(
  ownerId: string,
  classId: string,
  source = "ocr",
  label?: string,
) {
  const initial = await ensureInitialVersion(ownerId, classId);
  const snap = await buildSnapshot(classId);
  if (!snap) return null;
  const activeId = snap.cls.activeVersionId ?? initial?.id;
  if (activeId) {
    await ClassVersionModel.updateOne(
      { _id: activeId, classId },
      {
        $set: {
          label: label ?? "Phiên bản mới nhất",
          source,
          columns: snap.columns,
          studentsSnapshot: snap.studentsSnapshot,
          pagesSnapshot: snap.pagesSnapshot,
        },
      },
    );
    await ClassVersionModel.deleteMany({ classId, _id: { $ne: activeId } });
    return cleanDoc(
      await ClassVersionModel.findById(activeId).lean(),
    ) as ClassVersionDoc | null;
  }
  const created = cleanDoc(
    await ClassVersionModel.create({
      classId,
      ownerId,
      versionNumber: 1,
      label: label ?? "Phiên bản mới nhất",
      source,
      columns: snap.columns,
      studentsSnapshot: snap.studentsSnapshot,
      pagesSnapshot: snap.pagesSnapshot,
    }),
  )! as ClassVersionDoc;
  await ClassModel.updateOne(
    { _id: classId },
    { $set: { activeVersionId: created.id } },
  );
  return created;
}

export async function listClassVersions(ownerId: string, classId: string) {
  await ensureInitialVersion(ownerId, classId);
  const cls = cleanDoc(
    await ClassModel.findOne({ _id: classId, ownerId }).lean(),
  );
  if (!cls) return null;
  const versions = cleanDocs(
    await ClassVersionModel.find({ classId, ownerId })
      .sort({ versionNumber: -1 })
      .lean(),
  ) as ClassVersionDoc[];
  return {
    activeVersionId: cls.activeVersionId ?? versions[0]?.id ?? null,
    versions: versions.map((v) => ({
      id: v.id,
      versionNumber: v.versionNumber,
      label: v.label,
      source: v.source,
      studentCount: v.studentsSnapshot?.length ?? 0,
      pageCount: v.pagesSnapshot?.length ?? 0,
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
    })),
  };
}

export async function restoreClassVersion(
  ownerId: string,
  classId: string,
  versionId: string,
) {
  const version = cleanDoc(
    await ClassVersionModel.findOne({
      _id: versionId,
      classId,
      ownerId,
    }).lean(),
  ) as ClassVersionDoc | null;
  if (!version) return null;

  await ClassModel.updateOne(
    { _id: classId, ownerId },
    {
      $set: {
        columns: version.columns,
        columnsJson: JSON.stringify(version.columns),
        activeVersionId: version.id,
      },
    },
  );

  const existingStudents = cleanDocs(
    await StudentModel.find({ classId }).lean(),
  );
  const existingStudentIds = existingStudents.map((s) => s.id);
  if (existingStudentIds.length) {
    await ScoreCellModel.deleteMany({
      studentId: { $in: existingStudentIds },
    });
    await StudentModel.deleteMany({ classId });
  }

  const studentDocs: any[] = [];
  const cellDocs: any[] = [];
  for (const s of version.studentsSnapshot ?? []) {
    studentDocs.push({
      _id: s.id,
      classId,
      externalId: s.externalId,
      name: s.name,
      homeroom: s.homeroom,
      birthDate: s.birthDate,
      sheetCount: s.sheetCount,
      ordinal: s.ordinal,
      extraFields: s.extraFields ?? {},
    });
    for (const c of s.cells ?? []) {
      cellDocs.push({
        _id: c.id,
        classId,
        studentId: s.id,
        columnKey: c.columnKey,
        columnRole: c.columnRole ?? null,
        pendingVerification: c.pendingVerification ?? false,
      expectedValue: c.expectedValue ?? null,
        expectedAddress: c.expectedAddress ?? null,
        finalGrade: c.finalGrade ?? null,
      });
    }
  }
  if (studentDocs.length) await StudentModel.insertMany(studentDocs);
  if (cellDocs.length) await ScoreCellModel.insertMany(cellDocs);

  const existingPages = cleanDocs(await PageModel.find({ classId }).lean());
  const existingPageIds = existingPages.map((p) => p.id);
  if (existingPageIds.length) {
    await PageVariantModel.deleteMany({ pageId: { $in: existingPageIds } });
    await PageModel.deleteMany({ classId });
  }
  const pageDocs: any[] = [];
  const variantDocs: any[] = [];
  for (const p of version.pagesSnapshot ?? []) {
    pageDocs.push({
      _id: p.id,
      classId,
      label: p.label,
      ordinal: p.ordinal,
      layoutJson: p.layoutJson ?? null,
      rowMappingJson: p.rowMappingJson ?? "{}",
      viewRotation: p.viewRotation ?? 0,
      photoPurpose:p.photoPurpose,photoColumns:p.photoColumns,
    });
    for (const v of p.variants ?? []) {
      variantDocs.push({
        _id: v.id,
        pageId: p.id,
        assetId: v.assetId,
        primary: v.primary,
      });
    }
  }
  if (pageDocs.length) await PageModel.insertMany(pageDocs);
  if (variantDocs.length) await PageVariantModel.insertMany(variantDocs);

  return version;
}
