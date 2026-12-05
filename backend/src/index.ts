import "dotenv/config";
import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";
import multer from "multer";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import ExcelJS from "exceljs";
import {
  ActivityModel,
  AssetModel,
  ClassModel,
  EmailLogModel,
  ImportBatchModel,
  JobModel,
  ObservationModel,
  OcrRevisionModel,
  PageModel,
  PageVariantModel,
  ReviewModel,
  ScoreCellModel,
  SessionModel,
  StudentModel,
  UserModel,
  cleanDoc,
  cleanDocs,
  db,
  type UserDoc,
} from "./db";
import {
  authenticate,
  passwordHash,
  verifyPassword,
  createSession,
  sessionId,
  publicUser,
  encryptSecret,
  decryptSecret,
} from "./auth";
import { root, storage, assetPath, saveAsset, saveDerived } from "./files";
import { buildDraft, sampleDraft, commitDraft } from "./imports";
import {
  classResults,
  loadCellWithRelations,
  loadCellsWithRelations,
  presentCell,
} from "./results";
import {
  normalizeGrade,
  normalizeIdentifier,
  parseJson,
  reportColumnRole,
  type Column,
} from "./domain";
import {
  buildAlertEmailHtml,
  buildStudentExcelBuffer,
  defaultAlertMessage,
  defaultAlertSubject,
  extractStudentEmail,
  extractStudentPhone,
  formatSmtpError,
  friendlyColumnLabel,
  getTransporter,
  interpolateTemplate,
  normalizeAppPassword,
  parseNumericScore,
  safeAttachmentFilename,
  setSmtpTransporterFactory,
  verifyAndTestGoogleSmtp,
  type ClassReportMeta,
  type StudentReportInput,
} from "./mailer";
export { setSmtpTransporterFactory };
import { worker } from "./worker-client";
import { drainQueue, recoverQueue, queueState } from "./queue";
import { readGradeWithGemini, testGeminiConnection, ProviderError } from "./gemini";
import {
  createReportRun,
  getReportRun,
  recoverReportQueue,
  reportSources,
  stopReportWorker,
} from "./ocr-reports";

process.env.TEMP = path.join(storage, "tmp");
process.env.TMP = process.env.TEMP;
export const app = express();
export { db, worker, recoverQueue, recoverReportQueue, stopReportWorker };
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "3mb" }));
const extraOrigins = new Set(
  (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
function isAllowedOrigin(origin: string) {
  const local = new Set([
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    `http://127.0.0.1:${process.env.PORT || 3001}`,
    `http://localhost:${process.env.PORT || 3001}`,
  ]);
  if (local.has(origin) || extraOrigins.has(origin)) return true;
  return (
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin) ||
    /^https:\/\/[a-z0-9.-]+\.ts\.net$/i.test(origin)
  );
}
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("X-Frame-Options", "DENY");
  if (req.path.startsWith("/api")) res.setHeader("Cache-Control", "no-store");
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && origin) {
    if (!isAllowedOrigin(origin)) {
      res.status(403).json({ error: "Nguồn yêu cầu không hợp lệ." });
      return;
    }
  }
  next();
});
const route =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(handler(req, res)).catch(next);
    };
class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
function check(
  condition: unknown,
  message: string,
  status = 400,
): asserts condition {
  if (!condition) throw new HttpError(status, message);
}

const emailSchema = z
  .string()
  .trim()
  .min(1, "Vui lòng nhập email.")
  .max(200)
  .transform((v) => v.toLowerCase());
const usernameSchema = z
  .string()
  .trim()
  .min(1, "Vui lòng nhập tên đăng nhập.")
  .max(100);
const passwordSchema = z
  .string()
  .min(1, "Vui lòng nhập mật khẩu.")
  .max(256);

const attempts = new Map<string, { count: number; until: number }>();
function rateLimit(req: Request) {
  const key = req.ip || "local",
    now = Date.now();
  if (attempts.size > 5000)
    for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
  const entry = attempts.get(key);
  if (entry && entry.until > now && entry.count >= 30)
    throw new HttpError(
      429,
      "Đã thử đăng nhập nhiều lần. Vui lòng đợi 10 phút.",
    );
  attempts.set(
    key,
    entry && entry.until > now
      ? { ...entry, count: entry.count + 1 }
      : { count: 1, until: now + 600000 },
  );
}

app.get("/api/health", (_req, res) => res.json({ ok: true, name: "ScoreHub" }));

app.post(
  "/api/auth/register",
  route(async (req, res) => {
    rateLimit(req);
    const body = z
      .object({
        email: emailSchema,
        username: usernameSchema,
        password: passwordSchema,
        name: z.string().trim().max(100).optional(),
      })
      .parse(req.body);
    if (await UserModel.findOne({ email: body.email }).lean())
      throw new HttpError(409, "Email đã có tài khoản.");
    if (await UserModel.findOne({ username: body.username }).lean())
      throw new HttpError(409, "Tên đăng nhập đã tồn tại.");
    const created = await UserModel.create({
      email: body.email,
      username: body.username,
      name: body.name || body.username,
      passwordHash: passwordHash(body.password),
    });
    const user = cleanDoc(created)! as UserDoc;
    await createSession(user.id, res);
    res.status(201).json(publicUser(user));
  }),
);

app.post(
  "/api/auth/login",
  route(async (req, res) => {
    rateLimit(req);
    const body = z
      .object({
        email: z.string().trim().max(200).optional(),
        username: z.string().trim().max(100).optional(),
        password: passwordSchema,
      })
      .parse(req.body);
    const rawEmail = body.email?.toLowerCase();
    const rawUsername = body.username;
    check(rawEmail || rawUsername, "Vui lòng nhập email hoặc tên đăng nhập.");
    let found = rawEmail
      ? await UserModel.findOne({ email: rawEmail }).lean()
      : null;
    if (!found && rawUsername)
      found = await UserModel.findOne({ username: rawUsername }).lean();
    if (!found && rawEmail && !rawUsername)
      found = await UserModel.findOne({
        username: body.email!.trim(),
      }).lean();
    const user = cleanDoc(found) as UserDoc | null;
    if (!user || user.disabled || !verifyPassword(body.password, user.passwordHash))
      throw new HttpError(401, "Email hoặc mật khẩu chưa đúng.");
    await createSession(user.id, res);
    res.json(publicUser(user));
  }),
);

app.use("/api", authenticate);

app.get(
  "/api/ocr-reports/sources",
  route(async (_req, res) => res.json(await reportSources())),
);
app.post(
  "/api/ocr-reports/runs",
  route(async (req, res) => {
    const selections = z
      .array(
        z.object({
          imageId: z.string().regex(/^[a-f0-9]{64}$/),
          workbookId: z.string().regex(/^[a-f0-9]{64}$/),
          sheetName: z.string().min(1).max(100),
        }),
      )
      .min(1)
      .max(100)
      .parse(req.body);
    res
      .status(202)
      .json(await createReportRun(req.ownerKey, req.user.threshold, selections));
  }),
);
app.get(
  "/api/ocr-reports/runs/:id",
  route(async (req, res) => {
    const run = await getReportRun(req.ownerKey, req.params.id);
    if (!run) throw new HttpError(404, "Không tìm thấy lượt đối chiếu.");
    res.json(run);
  }),
);
app.get("/api/auth/me", (req, res) => res.json(publicUser(req.user)));
app.post(
  "/api/auth/logout",
  route(async (req, res) => {
    await SessionModel.deleteMany({
      _id: sessionId(req),
      userId: req.user.id,
    });
    res.clearCookie("scorehub_session", { path: "/" }).json({ ok: true });
  }),
);

async function ownedClass(req: Request, classId = req.params.id) {
  const cls = cleanDoc(
    await ClassModel.findOne({ _id: classId, ownerId: req.ownerKey }).lean(),
  );
  if (!cls) throw new HttpError(404, "Không tìm thấy lớp.");
  return cls;
}

async function ownedPage(req: Request) {
  const page = cleanDoc(await PageModel.findById(req.params.id).lean());
  const cls = page
    ? cleanDoc(
      await ClassModel.findOne({
        _id: page.classId,
        ownerId: req.ownerKey,
      }).lean(),
    )
    : null;
  if (!page || !cls) throw new HttpError(404, "Không tìm thấy trang.");
  const variants = cleanDocs(
    await PageVariantModel.find({ pageId: page.id }).lean(),
  );
  const assetIds = [...new Set(variants.map((v) => v.assetId))];
  const assets = assetIds.length
    ? cleanDocs(await AssetModel.find({ _id: { $in: assetIds } }).lean())
    : [];
  const assetById = new Map(assets.map((a) => [a.id, a]));
  return {
    ...page,
    class: cls,
    variants: variants.map((v) => ({
      ...v,
      asset: assetById.get(v.assetId)!,
    })),
  };
}

async function ownedCell(req: Request) {
  const cell = await loadCellWithRelations(req.params.id);
  const student = cell
    ? cleanDoc(await StudentModel.findById(cell.studentId).lean())
    : null;
  const cls = student
    ? cleanDoc(
      await ClassModel.findOne({
        _id: student.classId,
        ownerId: req.ownerKey,
      }).lean(),
    )
    : null;
  if (!cell || !student || !cls)
    throw new HttpError(404, "Không tìm thấy ô điểm.");
  return {
    ...cell,
    student: {
      ...student,
      class: cls,
    },
  };
}

async function ensureClassIdle(classId: string) {
  check(
    !(await JobModel.findOne({
      classId,
      status: { $in: ["queued", "running"] },
    }).lean()),
    "Lớp đang có tác vụ OCR. Hãy đợi hoàn tất trước khi đổi cấu trúc tài liệu.",
    409,
  );
}

app.get(
  "/api/overview",
  route(async (req, res) => {
    const classes = cleanDocs(
      await ClassModel.find({ ownerId: req.ownerKey, archived: false })
        .sort({ updatedAt: -1 })
        .lean(),
    );
    const classIds = classes.map((c) => c.id);
    const [students, pageCounts] = classIds.length
      ? await Promise.all([
        StudentModel.find({ classId: { $in: classIds } })
          .lean()
          .then(cleanDocs),
        PageModel.aggregate([
          { $match: { classId: { $in: classIds } } },
          { $group: { _id: "$classId", count: { $sum: 1 } } },
        ]),
      ])
      : [[], []];
    const cellsByStudent = await loadCellsWithRelations(
      students.map((s) => s.id),
    );
    const studentsByClass = new Map<string, any[]>();
    for (const s of students) {
      const list = studentsByClass.get(s.classId) ?? [];
      list.push(s);
      studentsByClass.set(s.classId, list);
    }
    const pageCountByClass = new Map<string, number>(
      pageCounts.map((p: any) => [p._id, p.count]),
    );
    const counts: Record<string, number> = {
      matched: 0,
      mismatched: 0,
      review: 0,
      pending: 0,
      empty: 0,
    };
    let studentCount = 0;
    const needsReview: any[] = [];
    for (const cls of classes) {
      const clsStudents = studentsByClass.get(cls.id) ?? [];
      studentCount += clsStudents.length;
      const effectiveCols = getEffectiveClassColumns(cls, clsStudents);
      for (const student of clsStudents) {
        countStudentMetaStatuses(effectiveCols, student, counts);
        for (const cell of cellsByStudent.get(student.id) ?? []) {
          const result = presentCell(cell, req.user.threshold);
          counts[result.status]++;
          if (
            ["review", "mismatched"].includes(result.status) &&
            !result.review &&
            needsReview.length < 8
          )
            needsReview.push({
              classId: cls.id,
              className: cls.name,
              studentName: student.name || student.externalId,
              columnKey: cell.columnKey,
              cellId: cell.id,
              status: result.status,
            });
        }
      }
    }
    const [jobsRaw, activities, pagesInActiveClasses] = await Promise.all([
      JobModel.find({ ownerId: req.ownerKey })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean()
        .then(cleanDocs),
      ActivityModel.find({ ownerId: req.ownerKey })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean()
        .then(cleanDocs),
      classIds.length
        ? PageModel.find({ classId: { $in: classIds } }).lean().then(cleanDocs)
        : Promise.resolve([]),
    ]);
    const classNameById = new Map(classes.map((c) => [c.id, c.name]));
    const jobClassIds = [
      ...new Set(
        jobsRaw
          .map((j) => j.classId)
          .filter((id) => !classNameById.has(id)),
      ),
    ];
    if (jobClassIds.length) {
      const extraClasses = cleanDocs(
        await ClassModel.find({ _id: { $in: jobClassIds } })
          .select({ _id: 1, name: 1 })
          .lean(),
      );
      for (const c of extraClasses) classNameById.set(c.id, c.name);
    }
    const jobs = jobsRaw.map((j) => ({
      ...j,
      class: { name: classNameById.get(j.classId) ?? "" },
    }));
    const activePageIds = pagesInActiveClasses.map((p) => p.id);
    const obsAgg = activePageIds.length
      ? await ObservationModel.aggregate([
        { $match: { pageId: { $in: activePageIds } } },
        { $group: { _id: "$pageId", count: { $sum: 1 } } },
        { $limit: 8 },
      ])
      : [];
    const pageById = new Map(pagesInActiveClasses.map((p) => [p.id, p]));
    const mappingPages = obsAgg
      .map((o: any) => {
        const p = pageById.get(o._id);
        if (!p) return null;
        return {
          id: p.id,
          label: p.label,
          classId: p.classId,
          class: { name: classNameById.get(p.classId) ?? "" },
          _count: { observations: o.count },
        };
      })
      .filter(Boolean);
    res.json({
      classCount: classes.length,
      studentCount,
      counts,
      needsReview,
      jobs,
      activities,
      mappingPages,
      recentClasses: classes.slice(0, 4).map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        studentCount: (studentsByClass.get(c.id) ?? []).length,
        pageCount: pageCountByClass.get(c.id) ?? 0,
      })),
    });
  }),
);

app.get(
  "/api/classes",
  route(async (req, res) => {
    const classes = cleanDocs(
      await ClassModel.find({
        ownerId: req.ownerKey,
        archived: req.query.archived === "true",
      })
        .sort({ updatedAt: -1 })
        .lean(),
    );
    const classIds = classes.map((c) => c.id);
    const [students, pageCounts] = classIds.length
      ? await Promise.all([
        StudentModel.find({ classId: { $in: classIds } })
          .lean()
          .then(cleanDocs),
        PageModel.aggregate([
          { $match: { classId: { $in: classIds } } },
          { $group: { _id: "$classId", count: { $sum: 1 } } },
        ]),
      ])
      : [[], []];
    const cellsByStudent = await loadCellsWithRelations(
      students.map((s) => s.id),
    );
    const studentsByClass = new Map<string, any[]>();
    for (const s of students) {
      const list = studentsByClass.get(s.classId) ?? [];
      list.push(s);
      studentsByClass.set(s.classId, list);
    }
    const pageCountByClass = new Map<string, number>(
      pageCounts.map((p: any) => [p._id, p.count]),
    );
    res.json(
      classes.map((cls) => {
        const clsStudents = studentsByClass.get(cls.id) ?? [];
        const counts: Record<string, number> = {
          matched: 0,
          mismatched: 0,
          review: 0,
          pending: 0,
          empty: 0,
        };
        let reviewed = 0;
        let resolved = 0;
        const effectiveCols = getEffectiveClassColumns(cls, clsStudents);
        for (const student of clsStudents) {
          resolved += countStudentMetaStatuses(effectiveCols, student, counts);
          for (const cell of cellsByStudent.get(student.id) ?? []) {
            const result = presentCell(cell, req.user.threshold);
            counts[result.status]++;
            if (result.review) reviewed++;
            if (result.status === "matched" || result.status === "empty" || (result.review && !result.stale)) resolved++;
          }
        }
        return {
          ...cls,
          _count: {
            students: clsStudents.length,
            pages: pageCountByClass.get(cls.id) ?? 0,
          },
          columns: cls.columns?.length
            ? cls.columns
            : parseJson(cls.columnsJson, []),
          columnsJson: undefined,
          counts,
          reviewed,
          completed: resolved > 0 && resolved === Object.values(counts).reduce((a, b) => a + b, 0),
        };
      }),
    );
  }),
);

const classBody = z.object({
  name: z.string().trim().min(1).max(200),
  subject: z.string().max(150).default(""),
  term: z.string().max(100).default(""),
  description: z.string().max(1000).default(""),
  identifierColumn: z.number().int().min(0).max(50).default(1),
  columns: z
    .array(
      z.object({
        key: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/),
        label: z.string().min(1).max(100),
        role: z.string().nullable().optional(),
        sourceColumn: z.number().int().min(1).max(100).optional(),
      }),
    )
    .min(1)
    .max(30)
    .optional(),
});

app.post(
  "/api/classes",
  route(async (req, res) => {
    if (req.user.role !== "admin") throw new HttpError(403, "Chỉ quản trị viên được tạo lớp.");
    const body = classBody.parse(req.body);
    const { columns, ...data } = body;
    const resolvedCols = (
      columns ?? [
        { key: "score1", label: "Điểm 1", role: "score:number:1" },
        { key: "score2", label: "Điểm 2", role: "score:number:2" },
      ]
    ).map((c) => ({ ...c, role: c.role ?? reportColumnRole(c.label) }));
    const cls = cleanDoc(
      await ClassModel.create({
        ...data,
        ownerId: req.ownerKey,
        columns: resolvedCols,
        columnsJson: JSON.stringify(resolvedCols),
      }),
    );
    if (cls) {
      await ClassModel.updateOne(
        { _id: cls.id, finalizedAt: { $ne: null } },
        { $set: { dirtySinceFinalize: true } },
      );
    }
    res.status(201).json(cls);
  }),
);

app.get(
  "/api/classes/:id",
  route(async (req, res) => {
    const cls = await classResults(
      req.ownerKey,
      req.params.id,
      req.user.threshold,
    );
    if (!cls) throw new HttpError(404, "Không tìm thấy lớp.");
    res.json(cls);
  }),
);

function foldLabel(s: string) {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();
}

function buildStudentExtraFields(
  cls: { excelColumns?: Array<{ key: string; label: string; kind: string }> | null },
  info: {
    name?: string;
    birthDate?: string;
    homeroom?: string;
    sheetCount?: number | null;
    ordinal?: number;
    rawExtra?: Record<string, string | number | null>;
  },
) {
  const out: Record<string, string | number | null> = { ...(info.rawExtra ?? {}) };
  const excelCols = Array.isArray(cls.excelColumns) ? cls.excelColumns : [];
  const fullName = String(info.name ?? "").trim();
  const nameParts = fullName ? fullName.split(/\s+/) : [];
  const lastName = nameParts.length > 1 ? nameParts.slice(0, -1).join(" ") : "";
  const firstName = nameParts.length ? nameParts[nameParts.length - 1] : "";
  for (const col of excelCols) {
    if (col.kind === "score" || col.kind === "id") continue;
    const fl = foldLabel(col.label);
    if (col.kind === "stt") {
      if (info.ordinal !== undefined) out[col.label] = info.ordinal;
      continue;
    }
    if (out[col.label] !== undefined && out[col.label] !== null && String(out[col.label]).trim() !== "") {
      continue;
    }
    if (/ho.*lot/.test(fl)) {
      if (lastName) out[col.label] = lastName;
    } else if (/^ten$/.test(fl)) {
      if (firstName) out[col.label] = firstName;
    } else if (/ho.*ten/.test(fl)) {
      if (fullName) out[col.label] = fullName;
    } else if (/ngay.*sinh/.test(fl)) {
      if (info.birthDate) out[col.label] = info.birthDate;
    } else if (/lop/.test(fl)) {
      if (info.homeroom) out[col.label] = info.homeroom;
    } else if (/so.*to/.test(fl)) {
      if (info.sheetCount !== null && info.sheetCount !== undefined) {
        out[col.label] = info.sheetCount;
      }
    }
  }
  return out;
}

async function insertStudentAtOrdinal(
  cls: {
    id: string;
    excelColumns?: Array<{ key: string; label: string; kind: string }> | null;
  },
  targetOrdinal: number | null | undefined,
  data: {
    studentId: string;
    externalId: string;
    name: string;
    birthDate: string;
    homeroom: string;
    sheetCount?: number | null;
    rawExtra?: Record<string, string | number | null>;
    fromOcr?: boolean;
  },
) {
  const currentCount = await StudentModel.countDocuments({ classId: cls.id });
  const rawOrd =
    typeof targetOrdinal === "number" && Number.isFinite(targetOrdinal) && targetOrdinal >= 1
      ? Math.round(targetOrdinal)
      : currentCount + 1;
  const ordinal = Math.max(1, Math.min(rawOrd, currentCount + 1));

  if (ordinal <= currentCount) {
    const toShift = await StudentModel.find({
      classId: cls.id,
      ordinal: { $gte: ordinal },
    })
      .select({ _id: 1, ordinal: 1, ocrMeta: 1, extraFields: 1 })
      .lean();
    if (toShift.length) {
      const sttCol = (cls.excelColumns ?? []).find((c) => c.kind === "stt");
      const ops = toShift.map((st: any) => {
        const nextOrd = Number(st.ordinal ?? 0) + 1;
        const setObj: Record<string, unknown> = { ordinal: nextOrd };
        if (sttCol && st.extraFields && st.extraFields[sttCol.label] !== undefined) {
          setObj.extraFields = { ...st.extraFields, [sttCol.label]: nextOrd };
        }
        if (st.ocrMeta?.stt) {
          const readNum = String(st.ocrMeta.stt.raw ?? "").replace(/\D/g, "");
          if (readNum && readNum === String(nextOrd)) {
            setObj.ocrMeta = {
              ...st.ocrMeta,
              stt: { raw: st.ocrMeta.stt.raw, status: "matched" },
            };
          }
        }
        return {
          updateOne: {
            filter: { _id: st._id },
            update: { $set: setObj },
          },
        };
      });
      await StudentModel.bulkWrite(ops);
    }
  }

  const extraFields = buildStudentExtraFields(cls, {
    name: data.name,
    birthDate: data.birthDate,
    homeroom: data.homeroom,
    sheetCount: data.sheetCount,
    ordinal,
    rawExtra: data.rawExtra,
  });

  const ocrMeta: Record<string, { raw: string; status: "matched" | "mismatched" | "review" }> = {};
  if (data.fromOcr) {
    ocrMeta.stt = { raw: String(ordinal), status: "matched" };
    ocrMeta.id = { raw: data.externalId, status: "matched" };
    if (data.name) ocrMeta.name = { raw: data.name, status: "matched" };
    if (data.birthDate) ocrMeta.birthDate = { raw: data.birthDate, status: "matched" };
    if (data.homeroom) ocrMeta.homeroom = { raw: data.homeroom, status: "matched" };
    if (data.sheetCount !== null && data.sheetCount !== undefined) {
      ocrMeta.sheetCount = { raw: String(data.sheetCount), status: "matched" };
    }
  }

  const created = cleanDoc(
    await StudentModel.create({
      _id: data.studentId,
      classId: cls.id,
      externalId: data.externalId,
      name: data.name,
      homeroom: data.homeroom,
      birthDate: data.birthDate,
      ...(data.sheetCount !== undefined ? { sheetCount: data.sheetCount } : {}),
      extraFields,
      ...(Object.keys(ocrMeta).length ? { ocrMeta } : {}),
      ordinal,
    }),
  )!;
  return created;
}

app.post(
  "/api/classes/:id/students",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    const body = z
      .object({
        externalId: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .transform((v) => v.toUpperCase()),
        name: z.string().trim().max(150).default(""),
        homeroom: z.string().max(100).default(""),
        birthDate: z.string().trim().max(40).default(""),
      })
      .parse(req.body);
    const studentId = randomUUID();
    const student = await insertStudentAtOrdinal(cls, null, {
      studentId,
      externalId: body.externalId,
      name: body.name,
      homeroom: body.homeroom,
      birthDate: body.birthDate,
    });
    const cols = cls.columns?.length
      ? cls.columns
      : parseJson<Column[]>(cls.columnsJson, []);
    if (cols.length) {
      await ScoreCellModel.insertMany(
        cols.map((c) => ({
          _id: randomUUID(),
          classId: cls.id,
          studentId,
          columnKey: c.key,
          columnRole: c.role ?? null,
        })),
      );
    }
    await ClassModel.updateOne(
      { _id: cls.id, finalizedAt: { $ne: null } },
      { $set: { dirtySinceFinalize: true } },
    );
    res.status(201).json(student);
  }),
);

app.delete(
  "/api/classes/:id/students/:studentId",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    const student = cleanDoc(
      await StudentModel.findOne({
        _id: req.params.studentId,
        classId: cls.id,
      }).lean(),
    );
    if (!student) throw new HttpError(404, "Không tìm thấy học sinh.");
    const cells = cleanDocs(
      await ScoreCellModel.find({ studentId: student.id }).lean(),
    );
    const cellIds = cells.map((c) => c.id);
    if (cellIds.length) {
      await Promise.all([
        OcrRevisionModel.deleteMany({ cellId: { $in: cellIds } }),
        ReviewModel.deleteMany({ cellId: { $in: cellIds } }),
        ScoreCellModel.deleteMany({ studentId: student.id }),
      ]);
    }
    await StudentModel.deleteOne({ _id: student.id });
    await ClassModel.updateOne(
      { _id: cls.id, finalizedAt: { $ne: null } },
      { $set: { dirtySinceFinalize: true } },
    );
    res.json({ ok: true });
  }),
);

app.patch(
  "/api/classes/:id/students/:studentId/contact",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    const student = cleanDoc(
      await StudentModel.findOne({
        _id: req.params.studentId,
        classId: cls.id,
      }).lean(),
    );
    if (!student) throw new HttpError(404, "Không tìm thấy học sinh.");
    const body = z
      .object({
        email: z.string().trim().max(200).optional(),
        phone: z.string().trim().max(50).optional(),
      })
      .parse(req.body);
    const nextExtra = {
      ...(student.extraFields ?? {}),
      ...(body.email !== undefined ? { Email: body.email } : {}),
      ...(body.phone !== undefined ? { SĐT: body.phone } : {}),
    };
    await StudentModel.updateOne(
      { _id: student.id },
      { $set: { extraFields: nextExtra } },
    );
    await ClassModel.updateOne(
      { _id: cls.id, finalizedAt: { $ne: null } },
      { $set: { dirtySinceFinalize: true } },
    );
    res.json({ ok: true });
  }),
);

app.patch(
  "/api/classes/:id/cells/:cellId",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    const body = z
      .object({
        value: z.union([z.string().max(30), z.null()]).optional(),
        confirm: z.boolean().optional(),
      })
      .parse(req.body);
    const cell = await loadCellWithRelations(req.params.cellId);
    const student = cell
      ? cleanDoc(
        await StudentModel.findOne({
          _id: cell.studentId,
          classId: cls.id,
        }).lean(),
      )
      : null;
    if (!cell || !student) throw new HttpError(404, "Không tìm thấy ô điểm.");
    const latestRev = cell.revisions[0] ?? null;
    let raw: string | null = null;
    let updateExpected = false;
    if (body.confirm) {
      const expectedNorm = normalizeGrade(cell.expectedValue);
      const revNorm = normalizeGrade(latestRev?.value);
      raw =
        body.value !== undefined
          ? body.value === null || body.value.trim() === ""
            ? null
            : normalizeGrade(body.value)
          : expectedNorm ?? revNorm ?? null;
      if (cell.expectedValue === null && raw !== null) {
        updateExpected = true;
      }
    } else {
      const val = body.value ?? null;
      raw = val === null || val.trim() === "" ? null : normalizeGrade(val);
      if (val !== null && val.trim() !== "" && raw === null)
        throw new HttpError(400, "Điểm phải nằm trong khoảng 0–10 hoặc Đ / CĐ.");
      updateExpected = !latestRev;
    }
    if (latestRev) {
      await ReviewModel.create({
        cellId: cell.id,
        revisionId: latestRev.id,
        reviewerId: req.user.id,
        confirmedValue: raw,
        finalGrade: raw,
        note: body.confirm ? "Xác nhận nhanh" : "",
        previousJson: JSON.stringify({
          review: cell.reviews[0] ?? null,
          finalGrade: cell.finalGrade ?? null,
        }),
      });
      await ScoreCellModel.updateOne(
        { _id: cell.id },
        {
          $set: {
            pendingVerification: false,
            ocrFilledBlank: false,
            finalGrade: raw,
            ...(updateExpected ? { expectedValue: raw } : {}),
          },
        },
      );
    } else {
      await ScoreCellModel.updateOne(
        { _id: cell.id },
        {
          $set: {
            expectedValue: raw,
            finalGrade: raw,
            pendingVerification: false,
            ocrFilledBlank: false,
          },
        },
      );
    }
    await ClassModel.updateOne(
      { _id: cls.id, finalizedAt: { $ne: null } },
      { $set: { dirtySinceFinalize: true } },
    );
    res.json({ ok: true, value: raw });
  }),
);

function metaFieldForColumn(col: { kind: string; label: string }): string | null {
  if (col.kind === "stt") return "stt";
  if (col.kind === "id") return "id";
  if (col.kind === "score") return null;
  const fl = foldLabel(col.label);
  if (/ho.*lot/.test(fl)) return "lastName";
  if (/^ten$/.test(fl)) return "firstName";
  if (/ho|ten/.test(fl)) return "name";
  if (/ngay.*sinh/.test(fl)) return "birthDate";
  if (/lop/.test(fl)) return "homeroom";
  if (/so.*to/.test(fl)) return "sheetCount";
  if (/ghi.*chu|nhan.*xet/.test(fl)) return "note";
  return null;
}

function countStudentMetaStatuses(
  effectiveCols: Array<{ key: string; label: string; kind: string }>,
  student: { ocrMeta?: Record<string, { raw: string; status: string }> | null },
  counts: Record<string, number>,
): number {
  let resolvedMeta = 0;
  const m = student.ocrMeta ?? null;
  for (const col of effectiveCols) {
    if (col.kind === "score") continue;
    const field = metaFieldForColumn(col);
    const entry =
      field && m
        ? m[field] ?? (field === "lastName" || field === "firstName" ? m.name : null)
        : null;
    const status = entry?.status ?? "pending";
    counts[status] = (counts[status] ?? 0) + 1;
    if (status === "matched") resolvedMeta++;
  }
  return resolvedMeta;
}

app.patch(
  "/api/classes/:id/students/:studentId/meta-confirm",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    const body = z
      .object({
        field: z.enum([
          "stt",
          "id",
          "name",
          "lastName",
          "firstName",
          "birthDate",
          "homeroom",
          "sheetCount",
          "note",
        ]),
      })
      .parse(req.body);
    const student = await StudentModel.findOne({
      _id: req.params.studentId,
      classId: cls.id,
    });
    if (!student) throw new HttpError(404, "Không tìm thấy học sinh.");
    const ocrMeta = { ...(student.ocrMeta ?? {}) };
    const existing = ocrMeta[body.field] ?? { raw: "", status: "matched" as const };
    ocrMeta[body.field] = { raw: existing.raw, status: "matched" };
    if ((body.field === "lastName" || body.field === "firstName") && ocrMeta.name) {
      const other = body.field === "lastName" ? ocrMeta.firstName : ocrMeta.lastName;
      if (!other || other.status === "matched") {
        ocrMeta.name = { raw: ocrMeta.name.raw, status: "matched" };
      }
    }
    await StudentModel.updateOne(
      { _id: student._id },
      { $set: { ocrMeta } },
    );
    await ClassModel.updateOne(
      { _id: cls.id, finalizedAt: { $ne: null } },
      { $set: { dirtySinceFinalize: true } },
    );
    res.json({ ok: true });
  }),
);

app.patch(
  "/api/classes/:id/students/:studentId/meta",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    const body = z
      .object({
        field: z.enum([
          "stt",
          "id",
          "name",
          "lastName",
          "firstName",
          "birthDate",
          "homeroom",
          "sheetCount",
          "note",
          "extra",
        ]),
        value: z.string().max(200),
        label: z.string().max(200).optional(),
      })
      .parse(req.body);
    const student = await StudentModel.findOne({
      _id: req.params.studentId,
      classId: cls.id,
    });
    if (!student) throw new HttpError(404, "Không tìm thấy học sinh.");
    const val = body.value.trim();
    const setObj: Record<string, unknown> = {};
    const nextExtra: Record<string, string | number | null> = {
      ...(student.extraFields ?? {}),
    };
    const excelCols = Array.isArray(cls.excelColumns) ? cls.excelColumns : [];

    if (body.field === "id") {
      const normId = normalizeIdentifier(val);
      if (!normId) throw new HttpError(400, "Mã học sinh không được để trống.");
      if (normId !== student.externalId) {
        const dup = await StudentModel.findOne({
          classId: cls.id,
          externalId: normId,
          _id: { $ne: student._id },
        }).lean();
        if (dup) throw new HttpError(409, `Mã học sinh ${normId} đã tồn tại trong lớp.`);
      }
      setObj.externalId = normId;
    } else if (body.field === "stt") {
      if (val && /^\d+$/.test(val) && Number(val) >= 1) {
        setObj.ordinal = Number(val);
        if (body.label) nextExtra[body.label] = Number(val);
      } else if (body.label) {
        nextExtra[body.label] = val;
      }
    } else if (body.field === "lastName" || body.field === "firstName") {
      const lastCol = excelCols.find((c) => c.kind === "meta" && /ho.*lot/.test(foldLabel(c.label)));
      const firstCol = excelCols.find((c) => c.kind === "meta" && /^ten$/.test(foldLabel(c.label)));
      const targetLabel =
        body.label || (body.field === "lastName" ? lastCol?.label ?? "Họ và tên lót" : firstCol?.label ?? "Tên");
      nextExtra[targetLabel] = val;
      const lastVal =
        body.field === "lastName"
          ? val
          : String(nextExtra[lastCol?.label ?? "Họ và tên lót"] ?? "").trim();
      const firstVal =
        body.field === "firstName"
          ? val
          : String(nextExtra[firstCol?.label ?? "Tên"] ?? "").trim();
      const combined = [lastVal, firstVal].filter(Boolean).join(" ").trim();
      if (combined) setObj.name = combined;
    } else if (body.field === "name") {
      setObj.name = val;
      if (body.label) nextExtra[body.label] = val;
      const nameCol = excelCols.find(
        (c) => c.kind === "meta" && /ho.*ten/.test(foldLabel(c.label)) && !/lot/.test(foldLabel(c.label)),
      );
      if (nameCol) nextExtra[nameCol.label] = val;
    } else if (body.field === "birthDate") {
      setObj.birthDate = val;
      if (body.label) nextExtra[body.label] = val;
      const bCol = excelCols.find((c) => c.kind === "meta" && /ngay.*sinh/.test(foldLabel(c.label)));
      if (bCol) nextExtra[bCol.label] = val;
    } else if (body.field === "homeroom") {
      setObj.homeroom = val;
      if (body.label) nextExtra[body.label] = val;
      const hCol = excelCols.find((c) => c.kind === "meta" && /lop/.test(foldLabel(c.label)));
      if (hCol) nextExtra[hCol.label] = val;
    } else if (body.field === "sheetCount") {
      setObj.sheetCount = val && /^\d+$/.test(val) ? Number(val) : null;
      if (body.label) nextExtra[body.label] = setObj.sheetCount as number | null;
      const sCol = excelCols.find((c) => c.kind === "meta" && /so.*to/.test(foldLabel(c.label)));
      if (sCol) nextExtra[sCol.label] = setObj.sheetCount as number | null;
    } else if (body.label) {
      nextExtra[body.label] = val;
    }

    setObj.extraFields = nextExtra;
    if (body.field !== "extra") {
      const ocrMeta = { ...(student.ocrMeta ?? {}) };
      const existing = ocrMeta[body.field] ?? { raw: val, status: "matched" as const };
      ocrMeta[body.field] = { raw: existing.raw || val, status: "matched" };
      if ((body.field === "lastName" || body.field === "firstName") && ocrMeta.name) {
        const other = body.field === "lastName" ? ocrMeta.firstName : ocrMeta.lastName;
        if (!other || other.status === "matched") {
          ocrMeta.name = { raw: ocrMeta.name.raw, status: "matched" };
        }
      }
      setObj.ocrMeta = ocrMeta;
    }

    await StudentModel.updateOne({ _id: student._id }, { $set: setObj });
    await ClassModel.updateOne(
      { _id: cls.id, finalizedAt: { $ne: null } },
      { $set: { dirtySinceFinalize: true } },
    );
    res.json({ ok: true, value: val });
  }),
);

app.post(
  "/api/classes/:id/cells/confirm-all",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    const students = cleanDocs(
      await StudentModel.find({ classId: cls.id }).select({ _id: 1, ocrMeta: 1 }).lean(),
    );
    const studentIds = students.map((s) => s.id);
    const cellsByStudent = await loadCellsWithRelations(studentIds);
    const reviewDocs: any[] = [];
    const cellOps: any[] = [];
    const metaOps: any[] = [];
    let metaConfirmed = 0;
    for (const st of students) {
      if (st.ocrMeta && typeof st.ocrMeta === "object") {
        let changed = false;
        const nextMeta: Record<string, { raw: string; status: "matched" | "mismatched" | "review" }> = {
          ...st.ocrMeta,
        };
        for (const [k, v] of Object.entries(nextMeta)) {
          if (v && (v.status === "review" || v.status === "mismatched")) {
            nextMeta[k] = { raw: v.raw, status: "matched" };
            changed = true;
            metaConfirmed++;
          }
        }
        if (changed) {
          metaOps.push({
            updateOne: {
              filter: { _id: st.id },
              update: { $set: { ocrMeta: nextMeta } },
            },
          });
        }
      }
    }
    for (const sid of studentIds) {
      for (const rawCell of cellsByStudent.get(sid) ?? []) {
        const presented = presentCell(rawCell, req.user.threshold);
        if (
          !["review", "mismatched"].includes(presented.status) &&
          !rawCell.pendingVerification
        )
          continue;
        const latestRev = rawCell.revisions?.[0] ?? null;
        const targetVal =
          normalizeGrade(rawCell.expectedValue) ??
          normalizeGrade(latestRev?.value) ??
          null;
        if (targetVal === null) continue;
        const updateExpected = rawCell.expectedValue === null;
        if (latestRev) {
          reviewDocs.push({
            _id: randomUUID(),
            cellId: rawCell.id,
            revisionId: latestRev.id,
            reviewerId: req.user.id,
            confirmedValue: targetVal,
            finalGrade: targetVal,
            note: "Xác nhận tất cả",
            previousJson: JSON.stringify({
              review: rawCell.reviews?.[0] ?? null,
              finalGrade: rawCell.finalGrade ?? null,
            }),
          });
        }
        cellOps.push({
          updateOne: {
            filter: { _id: rawCell.id },
            update: {
              $set: {
                pendingVerification: false,
                ocrFilledBlank: false,
                finalGrade: targetVal,
                ...(updateExpected ? { expectedValue: targetVal } : {}),
              },
            },
          },
        });
      }
    }
    if (reviewDocs.length) await ReviewModel.insertMany(reviewDocs);
    if (cellOps.length) await ScoreCellModel.bulkWrite(cellOps);
    if (metaOps.length) await StudentModel.bulkWrite(metaOps);
    const totalConfirmed = cellOps.length + metaConfirmed;
    if (totalConfirmed) {
      await ClassModel.updateOne(
      { _id: cls.id, finalizedAt: { $ne: null } },
      { $set: { dirtySinceFinalize: true } },
    );
      await ActivityModel.create({
        ownerId: req.ownerKey,
        classId: cls.id,
        text: `Đã xác nhận nhanh ${totalConfirmed} ô.`,
      });
    }
    res.json({ ok: true, confirmed: totalConfirmed });
  }),
);

app.post(
  "/api/classes/:id/cells/cancel-all",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    await ensureClassIdle(cls.id);
    const students = cleanDocs(
      await StudentModel.find({ classId: cls.id }).select({ _id: 1, ocrMeta: 1 }).lean(),
    );
    const studentIds = students.map((s) => s.id);
    const cellsByStudent = await loadCellsWithRelations(studentIds);
    const cellOps: any[] = [];
    const revIdsToDelete: string[] = [];
    const touchedPageIds = new Set<string>();
    let revertedCells = 0;

    for (const sid of studentIds) {
      for (const rawCell of cellsByStudent.get(sid) ?? []) {
        const confirmedRevIds = new Set(
          (rawCell.reviews ?? [])
            .map((r: any) => r.revisionId)
            .filter(Boolean),
        );
        for (const rev of rawCell.revisions ?? []) {
          if (!confirmedRevIds.has(rev.id)) {
            revIdsToDelete.push(rev.id);
            if (rev.pageId) touchedPageIds.add(rev.pageId);
          }
        }
        if (rawCell.ocrFilledBlank && rawCell.pendingVerification) {
          cellOps.push({
            updateOne: {
              filter: { _id: rawCell.id },
              update: {
                $set: {
                  expectedValue: null,
                  finalGrade: null,
                  pendingVerification: false,
                  ocrFilledBlank: false,
                },
              },
            },
          });
          revertedCells++;
        } else if (rawCell.pendingVerification || rawCell.ocrFilledBlank) {
          cellOps.push({
            updateOne: {
              filter: { _id: rawCell.id },
              update: {
                $set: {
                  pendingVerification: false,
                  ocrFilledBlank: false,
                },
              },
            },
          });
          revertedCells++;
        }
      }
    }

    if (revIdsToDelete.length) {
      await OcrRevisionModel.deleteMany({ _id: { $in: revIdsToDelete } });
    }
    if (cellOps.length) {
      await ScoreCellModel.bulkWrite(cellOps);
    }

    const metaRes = await StudentModel.updateMany(
      { classId: cls.id, ocrMeta: { $ne: null } },
      { $set: { ocrMeta: null } },
    );

    const classPages = cleanDocs(
      await PageModel.find({ classId: cls.id }).select({ _id: 1 }).lean(),
    );
    const classPageIds = classPages.map((p) => p.id);
    let obsDeleted = 0;
    if (classPageIds.length) {
      const pendingObs = cleanDocs(
        await ObservationModel.find({
          pageId: { $in: classPageIds },
          status: "pending",
        })
          .select({ _id: 1, pageId: 1 })
          .lean(),
      );
      if (pendingObs.length) {
        for (const ob of pendingObs) {
          if (ob.pageId) touchedPageIds.add(ob.pageId);
        }
        const delObs = await ObservationModel.deleteMany({
          _id: { $in: pendingObs.map((o) => o.id) },
        });
        obsDeleted = delObs.deletedCount ?? 0;
      }
    }

    let pagesRemoved = 0;
    for (const pid of touchedPageIds) {
      const [remRevs, remObs] = await Promise.all([
        OcrRevisionModel.countDocuments({ pageId: pid }),
        ObservationModel.countDocuments({ pageId: pid }),
      ]);
      if (remRevs === 0 && remObs === 0) {
        await PageVariantModel.deleteMany({ pageId: pid });
        const delP = await PageModel.deleteOne({ _id: pid, classId: cls.id });
        pagesRemoved += delP.deletedCount ?? 0;
      }
    }

    const totalCancelled =
      revertedCells + revIdsToDelete.length + (metaRes.modifiedCount ?? 0) + obsDeleted;
    if (totalCancelled || pagesRemoved) {
      await ActivityModel.create({
        ownerId: req.ownerKey,
        classId: cls.id,
        text: "Đã hủy kết quả nhận dạng chưa xác nhận và giữ nguyên bảng điểm hiện tại.",
      });
    }
    res.json({
      ok: true,
      cancelled: totalCancelled,
      revertedCells,
      pagesRemoved,
    });
  }),
);

app.post(
  "/api/classes/:id/suggestions/accept-all",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    await ensureClassIdle(cls.id);
    const body = z
      .object({
        columns: z
          .array(
            z.object({
              label: z.string().trim().min(1).max(200),
              pageId: z.string().optional(),
              gridIndex: z.number().int().min(0).max(99).optional(),
            }),
          )
          .optional(),
      })
      .parse(req.body ?? {});

    let cols = cls.columns?.length
      ? [...cls.columns]
      : parseJson<Column[]>(cls.columnsJson, []);
    let addedCols = 0;
    const existingStudents = cleanDocs(
      await StudentModel.find({ classId: cls.id }).lean(),
    );

    for (const c of body.columns ?? []) {
      const keyBase =
        c.gridIndex !== undefined ? `c${c.gridIndex + 1}` : `c_add_${Date.now()}`;
      const key = cols.some((x) => x.key === keyBase)
        ? `${keyBase}_${Date.now()}_${addedCols}`
        : keyBase;
      const newCol: Column = {
        key,
        label: c.label,
        role: reportColumnRole(c.label),
        ...(c.gridIndex !== undefined ? { sourceColumn: c.gridIndex + 1 } : {}),
      };
      cols = [...cols, newCol];
      addedCols++;
      if (existingStudents.length) {
        await ScoreCellModel.insertMany(
          existingStudents.map((s) => ({
            _id: randomUUID(),
            classId: cls.id,
            studentId: s.id,
            columnKey: newCol.key,
            columnRole: newCol.role ?? null,
          })),
        );
      }
      if (c.pageId && c.gridIndex !== undefined) {
        const page = cleanDoc(
          await PageModel.findOne({ _id: c.pageId, classId: cls.id }).lean(),
        );
        if (page?.photoColumns?.[c.gridIndex]) {
          await PageModel.updateOne(
            { _id: page.id },
            { $set: { [`photoColumns.${c.gridIndex}.key`]: newCol.key } },
          );
        }
        const layout = parseJson<any>(page?.layoutJson, null);
        if (
          page &&
          layout &&
          Array.isArray(layout.scoreColumns) &&
          !layout.scoreColumns.some((x: any) => x.index === c.gridIndex)
        ) {
          layout.scoreColumns.push({ key: newCol.key, index: c.gridIndex });
          await PageModel.updateOne(
            { _id: page.id },
            { $set: { layoutJson: JSON.stringify(layout) } },
          );
        }
      }
    }
    if (addedCols > 0) {
      const nextExcelCols = cls.excelColumns?.length
        ? [
            ...cls.excelColumns,
            ...cols
              .filter((c) => !cls.excelColumns!.some((ec) => ec.key === c.key))
              .map((c) => ({
                key: c.key,
                label: c.label,
                kind: "score" as const,
                sourceColumn: c.sourceColumn ?? 0,
              })),
          ]
        : cls.excelColumns;
      await ClassModel.updateOne(
        { _id: cls.id },
        {
          $set: {
            columns: cols,
            columnsJson: JSON.stringify(cols),
            ...(nextExcelCols ? { excelColumns: nextExcelCols } : {}),
          },
        },
      );
    }

    const pages = cleanDocs(await PageModel.find({ classId: cls.id }).lean());
    const pageIds = pages.map((p) => p.id);
    const obsDocs = pageIds.length
      ? cleanDocs(
          await ObservationModel.find({ pageId: { $in: pageIds } })
            .sort({ createdAt: 1 })
            .lean(),
        )
      : [];
    const seenIds = new Set(existingStudents.map((s) => s.externalId));
    let addedRows = 0;

    const parsedObs = obsDocs
      .map((obs) => ({
        obs,
        payload: parseJson<any>(obs.payloadJson, {}),
      }))
      .sort((a, b) => {
        const ordA =
          typeof a.payload.stt === "number" && a.payload.stt >= 1
            ? a.payload.stt
            : Number(a.payload.rowIndex ?? 0) + 1;
        const ordB =
          typeof b.payload.stt === "number" && b.payload.stt >= 1
            ? b.payload.stt
            : Number(b.payload.rowIndex ?? 0) + 1;
        return ordA - ordB;
      });

    for (const { obs, payload } of parsedObs) {
      const externalId = normalizeIdentifier(payload.externalId ?? "");
      const cells = Array.isArray(payload.cells) ? payload.cells : [];
      const hasNumericCell = cells.some(
        (c: any) => c.value !== null && c.value !== undefined && c.value !== "",
      );
      if (
        payload.reason === "Không tìm thấy mã trong lớp" &&
        !/\d/.test(externalId) &&
        !hasNumericCell
      ) {
        await ObservationModel.deleteOne({ _id: obs.id });
        continue;
      }
      if (!externalId || seenIds.has(externalId)) {
        await ObservationModel.deleteOne({ _id: obs.id });
        continue;
      }
      seenIds.add(externalId);
      const targetOrd =
        typeof payload.stt === "number" && payload.stt >= 1
          ? payload.stt
          : typeof payload.rowIndex === "number" && payload.rowIndex >= 0
            ? payload.rowIndex + 1
            : null;
      const studentId = randomUUID();
      await insertStudentAtOrdinal(cls, targetOrd, {
        studentId,
        externalId,
        name: String(payload.name ?? "").trim(),
        birthDate: String(payload.birthDate ?? "").trim(),
        homeroom: String(payload.homeroom ?? "").trim(),
        sheetCount:
          typeof payload.sheetCount === "number" ? payload.sheetCount : null,
        rawExtra:
          payload.extraFields && typeof payload.extraFields === "object"
            ? payload.extraFields
            : undefined,
        fromOcr: true,
      });
      const obsCells = new Map<string, any>(
        cells.map((c: any) => [String(c.columnKey), c]),
      );
      const variant =
        cleanDoc(
          await PageVariantModel.findOne({ pageId: obs.pageId, primary: true }).lean(),
        ) ??
        cleanDoc(await PageVariantModel.findOne({ pageId: obs.pageId }).lean());
      for (const col of cols) {
        const obsCell = obsCells.get(col.key);
        const val = normalizeGrade(obsCell?.value ?? obsCell?.rawText ?? null);
        const cellId = randomUUID();
        await ScoreCellModel.create({
          _id: cellId,
          classId: cls.id,
          studentId,
          columnKey: col.key,
          columnRole: col.role ?? null,
          expectedValue: val,
          finalGrade: val,
        });
        if (obsCell && variant) {
          const rev = cleanDoc(
            await OcrRevisionModel.create({
              _id: randomUUID(),
              cellId,
              pageId: obs.pageId,
              assetId: variant.assetId,
              rawText: String(obsCell.rawText ?? ""),
              value: val,
              confidence: Number(obsCell.confidence ?? 1),
              bboxJson: JSON.stringify(obsCell.bbox ?? null),
              cropAssetId: obsCell.cropAssetId ?? null,
              rowCropAssetId: payload.rowCropAssetId ?? null,
              provider: "local-ocr",
            }),
          )!;
          if (val !== null) {
            await ReviewModel.create({
              cellId,
              revisionId: rev.id,
              reviewerId: req.user.id,
              confirmedValue: val,
              finalGrade: val,
              note: "Chấp nhận tất cả gợi ý",
              previousJson: JSON.stringify({ review: null, finalGrade: null }),
            });
          }
        }
      }
      await ObservationModel.deleteOne({ _id: obs.id });
      addedRows++;
    }
    await ClassModel.updateOne(
      { _id: cls.id, finalizedAt: { $ne: null } },
      { $set: { dirtySinceFinalize: true } },
    );
    if (addedRows > 0 || addedCols > 0) {
      await ActivityModel.create({
        ownerId: req.ownerKey,
        classId: cls.id,
        text: `Đã chấp nhận ${addedRows} hàng và ${addedCols} cột gợi ý từ ảnh.`,
      });
    }
    res.json({ ok: true, addedRows, addedCols });
  }),
);

app.post(
  "/api/classes/:id/suggestions/rows/:observationId/accept",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    const body = z
      .object({
        externalId: z.string().trim().min(1).max(100).optional(),
        name: z.string().trim().max(150).optional(),
      })
      .parse(req.body ?? {});
    const obs = cleanDoc(
      await ObservationModel.findById(req.params.observationId).lean(),
    );
    if (!obs) throw new HttpError(404, "Không tìm thấy gợi ý hàng.");
    const page = cleanDoc(
      await PageModel.findOne({ _id: obs.pageId, classId: cls.id }).lean(),
    );
    if (!page) throw new HttpError(404, "Gợi ý không thuộc lớp này.");
    const payload = parseJson<any>(obs.payloadJson, {});
    const externalId = normalizeIdentifier(
      body.externalId ?? payload.externalId ?? "",
    );
    if (!externalId) throw new HttpError(400, "Cần mã học sinh hợp lệ.");
    const existing = cleanDoc(
      await StudentModel.findOne({ classId: cls.id, externalId }).lean(),
    );
    if (existing) {
      throw new HttpError(409, `Học sinh ${externalId} đã có trong lớp.`);
    }
    const cols = cls.columns?.length
      ? cls.columns
      : parseJson<Column[]>(cls.columnsJson, []);
    const studentId = randomUUID();
    const targetOrd =
      typeof payload.stt === "number" && payload.stt >= 1
        ? payload.stt
        : typeof payload.rowIndex === "number" && payload.rowIndex >= 0
          ? payload.rowIndex + 1
          : null;
    const student = await insertStudentAtOrdinal(cls, targetOrd, {
      studentId,
      externalId,
      name: (body.name || String(payload.name ?? "")).trim(),
      birthDate: String(payload.birthDate ?? "").trim(),
      homeroom: String(payload.homeroom ?? "").trim(),
      sheetCount:
        typeof payload.sheetCount === "number" ? payload.sheetCount : null,
      rawExtra:
        payload.extraFields && typeof payload.extraFields === "object"
          ? payload.extraFields
          : undefined,
      fromOcr: true,
    });
    const obsCells = new Map<string, any>(
      (Array.isArray(payload.cells) ? payload.cells : []).map((c: any) => [
        String(c.columnKey),
        c,
      ]),
    );
    const variant = cleanDoc(
      await PageVariantModel.findOne({ pageId: page.id, primary: true }).lean(),
    );
    const fallbackVariant =
      variant ??
      cleanDoc(await PageVariantModel.findOne({ pageId: page.id }).lean());
    for (const col of cols) {
      const obsCell = obsCells.get(col.key);
      const val = normalizeGrade(obsCell?.value ?? obsCell?.rawText ?? null);
      const cellId = randomUUID();
      await ScoreCellModel.create({
        _id: cellId,
        classId: cls.id,
        studentId,
        columnKey: col.key,
        columnRole: col.role ?? null,
        expectedValue: val,
        finalGrade: val,
      });
      if (obsCell && fallbackVariant) {
        const rev = cleanDoc(
          await OcrRevisionModel.create({
            _id: randomUUID(),
            cellId,
            pageId: page.id,
            assetId: fallbackVariant.assetId,
            rawText: String(obsCell.rawText ?? ""),
            value: val,
            confidence: Number(obsCell.confidence ?? 1),
            bboxJson: JSON.stringify(obsCell.bbox ?? null),
            cropAssetId: obsCell.cropAssetId ?? null,
            rowCropAssetId: payload.rowCropAssetId ?? null,
            provider: "local-ocr",
          }),
        )!;
        if (val !== null) {
          await ReviewModel.create({
            cellId,
            revisionId: rev.id,
            reviewerId: req.user.id,
            confirmedValue: val,
            finalGrade: val,
            note: "Bổ sung từ gợi ý",
            previousJson: JSON.stringify({ review: null, finalGrade: null }),
          });
        }
      }
    }
    await ObservationModel.deleteOne({ _id: obs.id });
    await ClassModel.updateOne(
      { _id: cls.id, finalizedAt: { $ne: null } },
      { $set: { dirtySinceFinalize: true } },
    );
    await ActivityModel.create({
      ownerId: req.ownerKey,
      classId: cls.id,
      text: `Đã bổ sung học sinh ${externalId} từ gợi ý đối chiếu.`,
    });
    res.status(201).json(student);
  }),
);

app.delete(
  "/api/classes/:id/suggestions/rows/:observationId",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    const obs = cleanDoc(
      await ObservationModel.findById(req.params.observationId).lean(),
    );
    if (!obs) throw new HttpError(404, "Không tìm thấy gợi ý hàng.");
    const page = cleanDoc(
      await PageModel.findOne({ _id: obs.pageId, classId: cls.id }).lean(),
    );
    if (!page) throw new HttpError(404, "Gợi ý không thuộc lớp này.");
    await ObservationModel.deleteOne({ _id: obs.id });
    res.json({ ok: true });
  }),
);

app.post(
  "/api/classes/:id/suggestions/columns",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    await ensureClassIdle(cls.id);
    const body = z
      .object({
        label: z.string().trim().min(1).max(200),
        pageId: z.string().optional(),
        gridIndex: z.number().int().min(0).max(99).optional(),
      })
      .parse(req.body);
    const cols = cls.columns?.length
      ? [...cls.columns]
      : parseJson<Column[]>(cls.columnsJson, []);
    const keyBase =
      body.gridIndex !== undefined ? `c${body.gridIndex + 1}` : `c_add_${Date.now()}`;
    const key = cols.some((c) => c.key === keyBase)
      ? `${keyBase}_${Date.now()}`
      : keyBase;
    const newCol: Column = {
      key,
      label: body.label,
      role: reportColumnRole(body.label),
      ...(body.gridIndex !== undefined ? { sourceColumn: body.gridIndex + 1 } : {}),
    };
    const nextCols = [...cols, newCol];
    const nextExcelCols = cls.excelColumns?.length
      ? [
          ...cls.excelColumns,
          {
            key: newCol.key,
            label: newCol.label,
            kind: "score" as const,
            sourceColumn: newCol.sourceColumn ?? 0,
          },
        ]
      : cls.excelColumns;
    await ClassModel.updateOne(
      { _id: cls.id },
      {
        $set: {
          columns: nextCols,
          columnsJson: JSON.stringify(nextCols),
          ...(nextExcelCols ? { excelColumns: nextExcelCols } : {}),
        },
      },
    );
    const students = cleanDocs(
      await StudentModel.find({ classId: cls.id }).lean(),
    );
    if (students.length) {
      await ScoreCellModel.insertMany(
        students.map((s) => ({
          _id: randomUUID(),
          classId: cls.id,
          studentId: s.id,
          columnKey: newCol.key,
          columnRole: newCol.role ?? null,
        })),
      );
    }
    if (body.pageId && body.gridIndex !== undefined) {
      const page = cleanDoc(
        await PageModel.findOne({ _id: body.pageId, classId: cls.id }).lean(),
      );
      if(page?.photoColumns?.[body.gridIndex]) {
        await PageModel.updateOne({_id:page.id},{$set:{[`photoColumns.${body.gridIndex}.key`]:newCol.key}});
      }
      const layout = parseJson<any>(page?.layoutJson, null);
      if (
        page &&
        layout &&
        Array.isArray(layout.scoreColumns) &&
        !layout.scoreColumns.some((c: any) => c.index === body.gridIndex)
      ) {
        layout.scoreColumns.push({ key: newCol.key, index: body.gridIndex });
        await PageModel.updateOne(
          { _id: page.id },
          { $set: { layoutJson: JSON.stringify(layout) } },
        );
      }
    }
    await ClassModel.updateOne(
      { _id: cls.id, finalizedAt: { $ne: null } },
      { $set: { dirtySinceFinalize: true } },
    );
    await ActivityModel.create({
      ownerId: req.ownerKey,
      classId: cls.id,
      text: `Đã bổ sung cột điểm "${newCol.label}".`,
    });
    res.status(201).json(newCol);
  }),
);

app.patch(
  "/api/classes/:id",
  route(async (req, res) => {
    await ownedClass(req);
    const body = classBody
      .partial()
      .extend({
        archived: z.boolean().optional(),
        dueDate: z.string().max(30).nullable().optional(),
      })
      .parse(req.body);
    const { columns, ...data } = body;
    const resolvedCols = columns?.map((c) => ({
      ...c,
      role: c.role ?? reportColumnRole(c.label),
    }));
    if (resolvedCols || body.identifierColumn !== undefined)
      await ensureClassIdle(req.params.id);
    await ClassModel.updateOne(
      { _id: req.params.id },
      {
        $set: {
          ...data,
          ...(resolvedCols
            ? {
              columns: resolvedCols,
              columnsJson: JSON.stringify(resolvedCols),
            }
            : {}),
        },
      },
    );
    if (resolvedCols) {
      const students = cleanDocs(
        await StudentModel.find({ classId: req.params.id }).lean(),
      );
      for (const student of students)
        for (const col of resolvedCols)
          await ScoreCellModel.updateOne(
            { studentId: student.id, columnKey: col.key },
            {
              $set: { columnRole: col.role ?? null, classId: req.params.id },
              $setOnInsert: {
                _id: randomUUID(),
                studentId: student.id,
                columnKey: col.key,
              },
            },
            { upsert: true },
          );
    }
    res.json({ ok: true });
  }),
);

app.delete(
  "/api/classes/:id",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    await ensureClassIdle(cls.id);
    const [cells, pages] = await Promise.all([
      ScoreCellModel.find({ classId: cls.id }).select("_id").lean(),
      PageModel.find({ classId: cls.id }).select("_id").lean(),
    ]);
    const cellIds = cells.map((c: any) => c._id);
    const pageIds = pages.map((p: any) => p._id);
    await Promise.all([
      cellIds.length
        ? OcrRevisionModel.deleteMany({ cellId: { $in: cellIds } })
        : Promise.resolve(),
      cellIds.length
        ? ReviewModel.deleteMany({ cellId: { $in: cellIds } })
        : Promise.resolve(),
      pageIds.length
        ? PageVariantModel.deleteMany({ pageId: { $in: pageIds } })
        : Promise.resolve(),
      pageIds.length
        ? ObservationModel.deleteMany({ pageId: { $in: pageIds } })
        : Promise.resolve(),
      ScoreCellModel.deleteMany({ classId: cls.id }),
      StudentModel.deleteMany({ classId: cls.id }),
      PageModel.deleteMany({ classId: cls.id }),
      EmailLogModel.deleteMany({ classId: cls.id }),
      JobModel.deleteMany({ classId: cls.id }),
      ActivityModel.deleteMany({ classId: cls.id }),
    ]);
    await ClassModel.deleteOne({ _id: cls.id });
    res.json({ ok: true });
  }),
);

app.post(
  "/api/classes/:id/ocr",
  route(async (req, res) => {
    const cls = await ownedClass(req);
    const body = z
      .object({ pageIds: z.array(z.string()).optional() })
      .parse(req.body);
    if (
      await JobModel.findOne({
        classId: cls.id,
        status: { $in: ["queued", "running"] },
      }).lean()
    )
      throw new HttpError(
        409,
        "Lớp đang có tác vụ OCR. Hãy đợi tác vụ hoàn tất.",
      );
    const pages = cleanDocs(
      await PageModel.find({
        classId: cls.id,
        ...(body.pageIds ? { _id: { $in: body.pageIds } } : {}),
      })
        .sort({ ordinal: 1 })
        .lean(),
    );
    check(pages.length, "Lớp chưa có trang ảnh để đọc.");
    if (body.pageIds && pages.length !== new Set(body.pageIds).size)
      throw new HttpError(404, "Có trang không thuộc lớp này.");
    const job = cleanDoc(
      await JobModel.create({
        ownerId: req.ownerKey,
        createdByUserId: req.user.id,
        classId: cls.id,
        purpose: pages.find((p) => p.photoPurpose)?.photoPurpose,
        threshold: req.user.threshold,
        pageIdsJson: JSON.stringify(pages.map((p) => p.id)),
        total: pages.length,
      }),
    );
    void drainQueue();
    res.status(202).json(job);
  }),
);

app.get(
  "/api/jobs",
  route(async (req, res) => {
    res.json(
      cleanDocs(
        await JobModel.find({
          ownerId: req.ownerKey,
          ...(req.query.classId ? { classId: String(req.query.classId) } : {}),
        })
          .sort({ createdAt: -1 })
          .limit(20)
          .lean(),
      ),
    );
  }),
);

app.get(
  "/api/jobs/:id",
  route(async (req, res) => {
    const job = cleanDoc(
      await JobModel.findOne({
        _id: req.params.id,
        ownerId: req.ownerKey,
      }).lean(),
    );
    if (!job) throw new HttpError(404, "Không tìm thấy tác vụ.");
    res.json(job);
  }),
);

app.post(
  "/api/jobs/:id/cancel",
  route(async (req, res) => {
    const job = cleanDoc(
      await JobModel.findOne({
        _id: req.params.id,
        ownerId: req.ownerKey,
      }).lean(),
    );
    if (!job) throw new HttpError(404, "Không tìm thấy tác vụ.");
    if (["queued", "running"].includes(job.status)) {
      const wasRunning = job.status === "running";
      await JobModel.updateOne(
        { _id: job.id },
        {
          $set: {
            status: "failed",
            message: "Đã hủy bởi người dùng.",
            error: "Đã hủy tác vụ đối chiếu.",
          },
        },
      );
      if (wasRunning) worker.stop();
    }
    res.json({ ok: true });
  }),
);

const uploads = multer({
  dest: path.join(storage, "tmp"),
  limits: { fileSize: 25 * 1024 * 1024, files: 100, fields: 10 },
});
app.get(
  "/api/templates/class-excel",
  route(async (_req, res) => {
    const wb = new ExcelJS.Workbook();
    wb.creator = "ScoreHub";
    wb.created = new Date();
    const ws = wb.addWorksheet("Bang_Diem_Mau", {
      properties: { defaultRowHeight: 24 },
      pageSetup: {
        paperSize: 9, // A4
        orientation: "landscape",
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        horizontalCentered: true,
        printTitlesRow: "1:1",
        margins: {
          left: 0.35,
          right: 0.35,
          top: 0.45,
          bottom: 0.45,
          header: 0.2,
          footer: 0.2,
        },
      },
    });
    const headerDefs: { label: string; required: boolean; width: number }[] = [
      { label: "STT", required: true, width: 7 },
      { label: "Mã học sinh", required: true, width: 15 },
      { label: "Họ và tên học sinh", required: false, width: 26 },
      { label: "Ngày sinh", required: false, width: 14 },
      { label: "Email", required: false, width: 26 },
      { label: "ĐĐGtx 1", required: false, width: 10 },
      { label: "ĐĐGtx 2", required: false, width: 10 },
      { label: "ĐĐGtx 3", required: false, width: 10 },
      { label: "ĐĐGtx 4", required: false, width: 10 },
      { label: "ĐĐGgk", required: false, width: 10 },
      { label: "ĐĐGck", required: false, width: 10 },
      { label: "ĐTB mhk", required: false, width: 10 },
    ];
    ws.columns = headerDefs.map((h) => ({ width: h.width }));
    const totalCols = headerDefs.length;
    const blackThin: Partial<ExcelJS.Border> = { style: "thin", color: { argb: "FF000000" } };
    const blackMed: Partial<ExcelJS.Border> = { style: "medium", color: { argb: "FF000000" } };

    // Row 1: Print & OCR-friendly header (high-contrast black text on light fill + crisp black grid)
    const headerRow = ws.getRow(1);
    headerRow.height = 32;
    headerDefs.forEach((h, idx) => {
      const colNum = idx + 1;
      const cell = headerRow.getCell(colNum);
      if (h.required) {
        cell.value = {
          richText: [
            { text: `${h.label} `, font: { name: "Arial", size: 10.5, bold: true, color: { argb: "FF000000" } } },
            { text: "*", font: { name: "Arial", size: 10, bold: true, color: { argb: "FFDC2626" } } },
          ],
        };
      } else {
        cell.value = h.label;
        cell.font = { name: "Arial", size: 10.5, bold: true, color: { argb: "FF000000" } };
      }
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFF1F5F2" },
      };
      cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      cell.border = {
        top: blackMed,
        bottom: blackMed,
        left: colNum === 1 ? blackMed : blackThin,
        right: colNum === totalCols ? blackMed : blackThin,
      };
    });

    const sample: (string | number | null)[][] = [
      [1, "4861145291", "Nguyễn Hà Khánh An", "25/08/2015", "", null, null, null, null, null, null, null],
      [2, "4861115272", "Nguyễn Lê Hoài An", "01/04/2015", "", null, null, null, null, null, null, null],
      [3, "4826216610", "Trương Tuấn Anh", "12/05/2015", "", null, null, null, null, null, null, null],
      [4, "4861146418", "Vi Thị Quỳnh Anh", "19/12/2015", "", null, null, null, null, null, null, null],
      [5, "4847029990", "Nguyễn Phạm Văn Bảo", "25/02/2015", "", null, null, null, null, null, null, null],
    ];
    const templateRowCount = 30; // 5 sample rows (blank scores) + 25 pre-bordered blank rows ready to fill & print
    for (let rIdx = 0; rIdx < templateRowCount; rIdx++) {
      const rowNum = rIdx + 2;
      const values = sample[rIdx] ?? Array(totalCols).fill(null);
      const row = ws.getRow(rowNum);
      row.height = 24;
      const isLast = rIdx === templateRowCount - 1;
      for (let cIdx = 0; cIdx < totalCols; cIdx++) {
        const colNum = cIdx + 1;
        const cell = row.getCell(colNum);
        cell.value = values[cIdx];
        cell.font = { name: "Arial", size: 11, color: { argb: "FF000000" } };
        if (colNum === 3 || colNum === 5) {
          cell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
        } else {
          cell.alignment = { vertical: "middle", horizontal: "center" };
        }
        if (colNum === 2 || colNum === 4 || colNum === 5) {
          cell.numFmt = "@";
        } else if (colNum >= 6) {
          cell.numFmt = "0.0#";
        }
        cell.border = {
          top: blackThin,
          bottom: isLast ? blackMed : blackThin,
          left: colNum === 1 ? blackMed : blackThin,
          right: colNum === totalCols ? blackMed : blackThin,
        };
      }
    }
    ws.views = [{ state: "frozen", ySplit: 1, xSplit: 3 }];

    const guide = wb.addWorksheet("Huong_Dan");
    guide.columns = [{ width: 115 }];
    [
      "HƯỚNG DẪN NHẬP & IN BẢNG ĐIỂM SCOREHUB (MẪU CHUẨN NHẬP ĐIỂM HỌC KỲ)",
      "",
      "1. Chỉ nhập dữ liệu ở sheet Bang_Diem_Mau. Dòng 1 là dòng tiêu đề cột (không cần điền sẵn điểm nếu bạn muốn nhập điểm bằng ảnh OCR).",
      "2. CHỈ CÓ 2 CỘT ĐÁNH DẤU * ĐỎ LÀ BẮT BUỘC: STT và Mã học sinh (đảm bảo ghép đúng từng học sinh khi quét ảnh).",
      "3. Các cột Họ và tên học sinh, Ngày sinh, Email và các cột điểm (ĐĐGtx 1..4, ĐĐGgk, ĐĐGck, ĐTB mhk) đều KHÔNG bắt buộc.",
      "4. Cột Email mặc định để trống — có thể điền sẵn để gửi thông báo bảng điểm cho phụ huynh/học sinh hoặc bổ sung sau trên web.",
      "5. Hệ thống hỗ trợ cả điểm số (0–10, viết 7.5 hoặc 7,5) lẫn điểm nhận xét chữ (Đ / CĐ cho môn HĐTN). Nếu 1 ô trên ảnh có 2 con điểm (VD 4,2 và 7,5), OCR sẽ tự chọn điểm cao hơn.",
      "6. Khi quét ảnh nhập điểm: hệ thống tự khớp đúng cột hiện có trong Excel và chỉ điền những hàng/ô có điểm, ô trống vẫn giữ nguyên trống.",
      "7. Cột Mã học sinh, Ngày sinh và Email đã định dạng Text (@) để không bị lỗi số khoa học hay đảo ngày/tháng trong Excel.",
      "8. Bạn cũng có thể tải lên trực tiếp file Sổ điểm bộ môn xuất từ hệ thống nhà trường (có sheet Bia / Huong Dan và ô gộp ĐĐGtx) — ScoreHub sẽ tự tách cột và bỏ qua sheet bìa.",
    ].forEach((text, i) => {
      const row = guide.addRow([text]);
      if (i === 0) row.font = { name: "Arial", bold: true, size: 13, color: { argb: "FF14532D" } };
      else row.font = { name: "Arial", size: 10.5 };
    });

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Mau_Bang_Diem_ScoreHub.xlsx"; filename*=UTF-8''${encodeURIComponent("Mẫu_Bảng_Điểm_ScoreHub.xlsx")}`,
    );
    res.send(buffer);
  }),
);
app.post("/api/photo-jobs", uploads.array("files", 50), route(async (req, res) => {
  const files = req.files as Express.Multer.File[];
  try {
    const data = z.object({
      purpose: z.enum(["structure", "entry", "compare"]),
      requestId: z.string().uuid(), name: z.string().trim().max(200).optional(),
      classId: z.string().optional(),
    }).parse(req.body);
    const creating = data.purpose === "structure";
    if (creating && req.user.role !== "admin") throw new HttpError(403, "Chỉ quản trị viên được tạo lớp.");
    check(files.length && (creating ? data.name : data.classId), "Thiếu ảnh, tên lớp hoặc lớp đích.");
    const jobId = req.ownerKey + ":" + data.requestId;
    const classId = creating ? jobId : (await ownedClass(req, data.classId!)).id;
    const existing = await JobModel.findById(jobId).lean();
    if (existing) {
      check(existing.classId === classId && existing.purpose === data.purpose, "Lượt tải này đã dùng cho thao tác khác.", 409);
      res.json({ classId, jobId });
      return;
    }
    const assets = [];
    for (const file of files) {
      const bytes = await readFile(file.path);
      const png = bytes.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex"));
      check(png || bytes.subarray(0,3).equals(Buffer.from("ffd8ff","hex")), "Chỉ nhận ảnh PNG hoặc JPEG.");
      const decoded = Buffer.from(file.originalname,"latin1").toString("utf8");
      assets.push(await saveAsset(req.ownerKey, decoded.includes("\uFFFD") ? file.originalname : decoded, bytes));
    }
    if (creating) await ClassModel.updateOne({ _id: classId }, { $setOnInsert: {
      ownerId: req.ownerKey, name: data.name, sourceGroup: "Ảnh bảng điểm",
    } }, { upsert: true });
    const offset = await PageModel.countDocuments({ classId });
    const pageIds = [];
    for (const [i,asset] of assets.entries()) {
      const pageId = jobId + ":" + i;
      await PageModel.updateOne({ _id: pageId }, { $setOnInsert: {
        classId, photoPurpose:data.purpose, ordinal: offset+i+1, label: asset.originalName,
      } }, { upsert: true });
      await PageVariantModel.updateOne({ _id: pageId }, { $setOnInsert: {
        pageId, assetId: asset.id, primary: true,
      } }, { upsert: true });
      pageIds.push(pageId);
    }
    await JobModel.updateOne({ _id: jobId }, { $setOnInsert: {
      ownerId: req.ownerKey, createdByUserId: req.user.id, classId, purpose: data.purpose, threshold: req.user.threshold,
      total: pageIds.length, pageIdsJson: JSON.stringify(pageIds),
    } }, { upsert: true });
    void drainQueue();
    res.status(202).json({ classId, jobId });
  } finally { for (const f of files) await unlink(f.path).catch(() => {}); }
}));
app.post(
  "/api/imports/samples",
  route(async (req, res) => {
    if (!existsSync(path.join(root, "data")))
      throw new HttpError(404, "Chưa có thư mục data trên máy chủ.");
    const batch = await sampleDraft(req.ownerKey);
    res.json({ id: batch.id, ...parseJson(batch.payloadJson, {}) });
  }),
);
app.post(
  "/api/imports",
  uploads.array("files", 100),
  route(async (req, res) => {
    const files = req.files as Express.Multer.File[];
    const inputs = [];
    const paths = parseJson<string[]>(req.body.paths, []);
    try {
      for (let index = 0; index < files.length; index++) {
        const file = files[index];
        let name = file.originalname;
        const decoded = Buffer.from(name, "latin1").toString("utf8");
        if (!decoded.includes("\uFFFD")) name = decoded;
        if (name.startsWith("~$")) continue;
        const group = path.posix.dirname(
          (paths[index] ?? "").replace(/\\/g, "/"),
        );
        inputs.push({
          asset: await saveAsset(req.ownerKey, name, await readFile(file.path)),
          group: group === "." ? "Tài liệu tải lên" : group,
        });
      }
      const batch = await buildDraft(req.ownerKey, inputs);
      res.json({ id: batch.id, ...parseJson(batch.payloadJson, {}) });
    } finally {
      for (const file of files) await unlink(file.path).catch(() => { });
    }
  }),
);
app.post(
  "/api/imports/:id/commit",
  route(async (req, res) => {
    const body = z
      .object({
        targetClassId: z.string().optional(),
        sheets: z
          .array(
            z.object({
              id: z.string(),
              selected: z.boolean(),
              className: z.string().trim().min(1).max(200),
              columns: z
                .array(
                  z.object({
                    key: z.string().regex(/^c\d+$/),
                    label: z.string().min(1).max(200),
                    sourceColumn: z.number().int().positive().optional(),
                  }),
                )
                .max(50),
            }),
          )
          .max(100),
        images: z
          .array(
            z.object({
              id: z.string(),
              assetId: z.string(),
              name: z.string(),
              group: z.string(),
              sheetId: z.string(),
              pageKey: z.string().min(1).max(200),
              primary: z.boolean(),
              order: z.number().int().min(0).max(1000),
              excluded: z.boolean(),
            }),
          )
          .max(200),
      })
      .parse(req.body);
    res.json({ classIds: await commitDraft(req.ownerKey, req.params.id, body, () => {
      if (req.user.role !== "admin") throw new HttpError(403, "Chỉ quản trị viên được tạo lớp.");
    }) });
  }),
);
app.get(
  "/api/imports/:id",
  route(async (req, res) => {
    const batch = cleanDoc(
      await ImportBatchModel.findOne({
        _id: req.params.id,
        ownerId: req.ownerKey,
      }).lean(),
    );
    if (!batch) throw new HttpError(404, "Không tìm thấy lần nhập.");
    res.json({
      id: batch.id,
      committed: batch.committed,
      ...parseJson(batch.payloadJson, {}),
    });
  }),
);

app.patch(
  "/api/pages/:id",
  route(async (req, res) => {
    const page = await ownedPage(req);
    const body = z
      .object({
        label: z.string().trim().min(1).max(200).optional(),
        ordinal: z.number().int().min(0).max(10000).optional(),
        primaryVariantId: z.string().optional(),
        rowMapping: z
          .record(z.string().regex(/^(0|[1-9]\d{0,2})$/), z.string().max(100))
          .optional(),
        layout: z.any().optional(),
        viewRotation: z
          .number()
          .int()
          .refine((v) => [0, 90, 180, 270].includes(v))
          .optional(),
      })
      .parse(req.body);
    if (
      body.label !== undefined ||
      body.ordinal !== undefined ||
      body.primaryVariantId !== undefined ||
      body.rowMapping !== undefined ||
      body.layout !== undefined
    ) {
      await ensureClassIdle(page.classId);
    }
    if (body.primaryVariantId)
      check(
        page.variants.some((v) => v.id === body.primaryVariantId),
        "Ảnh không thuộc trang.",
        404,
      );
    if (body.rowMapping) {
      const ids = Object.values(body.rowMapping).filter(Boolean);
      check(
        ids.length === new Set(ids).size,
        "Mỗi học sinh chỉ được ghép một hàng trên cùng trang.",
      );
      const students = await StudentModel.find({
        classId: page.classId,
        externalId: { $in: ids },
      }).lean();
      check(
        students.length === new Set(ids).size,
        "Mã học sinh không thuộc lớp.",
      );
    }
    if (body.layout) {
      const l = body.layout;
      check(
        Array.isArray(l.xLines) &&
        Array.isArray(l.yLines) &&
        l.xLines.length >= 3 &&
        l.yLines.length >= 2 &&
        l.xLines.length <= 100 &&
        l.yLines.length <= 1000,
        "Cần ít nhất 2 cột và 1 hàng.",
      );
      for (const [lines, max] of [
        [l.xLines, l.width],
        [l.yLines, l.height],
      ] as [number[], number][]) {
        check(
          Number.isFinite(max) &&
          max > 0 &&
          lines.every(
            (n, i) =>
              Number.isFinite(n) &&
              n >= 0 &&
              n <= max &&
              (i === 0 || n > lines[i - 1] + 2),
          ),
          "Đường lưới phải tăng dần và nằm trong ảnh.",
        );
      }
      check([0, 90, 180, 270].includes(l.rotation), "Góc xoay không hợp lệ.");
      check(
        Number.isInteger(l.idColumn) &&
        l.idColumn >= 0 &&
        l.idColumn < l.xLines.length - 1,
        "Cột mã học sinh không hợp lệ.",
      );
      check(
        Number.isInteger(l.headerRows) &&
        l.headerRows >= 0 &&
        l.headerRows < l.yLines.length - 1,
        "Số hàng tiêu đề không hợp lệ.",
      );
      const columns = page.class.columns?.length
        ? page.class.columns
        : parseJson<Column[]>(page.class.columnsJson, []);
      check(
        Array.isArray(l.scoreColumns) &&
        l.scoreColumns.length === columns.length &&
        new Set(l.scoreColumns.map((c: any) => c.key)).size ===
        columns.length &&
        new Set(l.scoreColumns.map((c: any) => c.index)).size ===
        columns.length &&
        l.scoreColumns.every(
          (c: any) =>
            columns.some((col) => col.key === c.key) &&
            Number.isInteger(c.index) &&
            c.index >= 0 &&
            c.index < l.xLines.length - 1 &&
            c.index !== l.idColumn,
        ),
        "Ánh xạ cột điểm chưa hợp lệ.",
      );
    }
    if (body.primaryVariantId) {
      await PageVariantModel.updateMany(
        { pageId: page.id },
        { $set: { primary: false } },
      );
      await PageVariantModel.updateOne(
        { _id: body.primaryVariantId },
        { $set: { primary: true } },
      );
    }
    const pageUpdates: Record<string, any> = {
      ...(body.label ? { label: body.label } : {}),
      ...(body.ordinal !== undefined ? { ordinal: body.ordinal } : {}),
      ...(body.viewRotation !== undefined
        ? { viewRotation: body.viewRotation }
        : {}),
      ...(body.rowMapping
        ? { rowMappingJson: JSON.stringify(body.rowMapping) }
        : {}),
      ...(body.layout
        ? { layoutJson: JSON.stringify(body.layout) }
        : body.primaryVariantId
          ? { layoutJson: null }
          : {}),
    };
    if (Object.keys(pageUpdates).length)
      await PageModel.updateOne({ _id: page.id }, { $set: pageUpdates });
    await ClassModel.updateOne(
      { _id: page.classId, finalizedAt: { $ne: null } },
      { $set: { dirtySinceFinalize: true } },
    );
    res.json({ ok: true });
  }),
);

app.post(
  "/api/pages/:id/inspect",
  route(async (req, res) => {
    const page = await ownedPage(req);
    if (queueState().busy)
      throw new HttpError(
        409,
        "Worker đang đọc bảng điểm. Hãy đợi tác vụ hoàn tất để căn chỉnh.",
      );
    const variant = page.variants.find((v) => v.primary) ?? page.variants[0];
    check(variant, "Trang chưa có ảnh.");
    const body = z
      .object({
        rotation: z
          .number()
          .refine((v) => [0, 90, 180, 270].includes(v))
          .optional(),
      })
      .parse(req.body);
    const result = await worker.request({
      command: "inspect",
      path: assetPath(variant.asset),
      outputDir: path.join(storage, "derived", randomUUID()),
      columns: page.class.columns?.length
        ? page.class.columns
        : parseJson(page.class.columnsJson, []),
      identifierColumn: page.class.identifierColumn,
      ...body,
    });
    const processed = await saveDerived(req.ownerKey, result.processedPath);
    res.json({
      ...result,
      processedPath: undefined,
      layout: { ...result.layout, processedAssetId: processed.id },
    });
  }),
);

app.get(
  "/api/pages/:id/observations",
  route(async (req, res) => {
    const page = await ownedPage(req);
    const rows = cleanDocs(
      await ObservationModel.find({ pageId: page.id })
        .sort({ createdAt: -1 })
        .limit(500)
        .lean(),
    );
    res.json(
      rows.map((r) => ({
        id: r.id,
        ...parseJson(r.payloadJson, {}),
        createdAt: r.createdAt,
      })),
    );
  }),
);

app.post(
  "/api/pages/:id/split",
  route(async (req, res) => {
    const page = await ownedPage(req);
    const { variantId } = z.object({ variantId: z.string() }).parse(req.body);
    await ensureClassIdle(page.classId);
    const variant = page.variants.find((v) => v.id === variantId);
    check(
      variant && page.variants.length > 1,
      "Cần chọn một phiên bản trong trang có nhiều ảnh.",
    );
    check(
      (await OcrRevisionModel.countDocuments({ pageId: page.id })) === 0,
      "Trang đã có OCR. Hãy giữ cấu trúc trang để bảo toàn bằng chứng.",
    );
    const target = cleanDoc(
      await PageModel.create({
        classId: page.classId,
        label: `${page.label} · tách`,
        ordinal: page.ordinal + 1,
      }),
    )!;
    await PageVariantModel.updateOne(
      { _id: variant.id },
      { $set: { pageId: target.id, primary: true } },
    );
    const remaining = page.variants.find((v) => v.id !== variant.id)!;
    await PageVariantModel.updateOne(
      { _id: remaining.id },
      { $set: { primary: true } },
    );
    res.json(target);
  }),
);

app.post(
  "/api/pages/:id/merge",
  route(async (req, res) => {
    const page = await ownedPage(req);
    const { targetId } = z.object({ targetId: z.string() }).parse(req.body);
    await ensureClassIdle(page.classId);
    const target = cleanDoc(
      await PageModel.findOne({
        _id: targetId,
        classId: page.classId,
      }).lean(),
    );
    check(target && target.id !== page.id, "Trang đích không hợp lệ.");
    check(
      (await OcrRevisionModel.countDocuments({ pageId: page.id })) === 0,
      "Trang đã có OCR; không thể gộp mất bằng chứng.",
    );
    await PageVariantModel.updateMany(
      { pageId: page.id },
      { $set: { pageId: target.id, primary: false } },
    );
    await PageModel.deleteOne({ _id: page.id });
    res.json({ ok: true });
  }),
);

const gradeInput = z
  .union([z.string().max(30), z.null()])
  .refine(
    (v) => v === null || normalizeGrade(v) !== null,
    "Điểm phải nằm trong khoảng 0–10 hoặc Đ / CĐ.",
  );

app.post(
  "/api/cells/:id/reviews",
  route(async (req, res) => {
    const cell = await ownedCell(req);
    const body = z
      .object({
        revisionId: z.string().nullable(),
        confirmedValue: gradeInput,
        finalGrade: gradeInput,
        note: z.string().max(2000).default(""),
      })
      .parse(req.body);
    check(
      (cell.revisions[0]?.id ?? null) === body.revisionId,
      "Kết quả OCR đã thay đổi. Hãy tải lại ô điểm trước khi chốt.",
      409,
    );
    const current = await loadCellWithRelations(cell.id);
    check(
      (current?.revisions[0]?.id ?? null) === body.revisionId,
      "Kết quả OCR đã thay đổi. Hãy tải lại trước khi chốt.",
      409,
    );
    await ReviewModel.create({
      cellId: cell.id,
      revisionId: body.revisionId,
      reviewerId: req.user.id,
      confirmedValue: normalizeGrade(body.confirmedValue),
      finalGrade: normalizeGrade(body.finalGrade),
      note: body.note,
      previousJson: JSON.stringify({
        review: current?.reviews[0] ?? null,
        finalGrade: current?.finalGrade ?? null,
      }),
    });
    await ScoreCellModel.updateOne(
      { _id: cell.id },
      {
        $set: {
          finalGrade: normalizeGrade(body.finalGrade),
          pendingVerification: false,
          ocrFilledBlank: false,
        },
      },
    );
    await ActivityModel.create({
      ownerId: req.ownerKey,
      classId: cell.student.classId,
      text: `Đã kiểm duyệt ${cell.student.externalId} · ${cell.student.class.name}.`,
    });
    await ClassModel.updateOne(
      { _id: cell.student.classId, finalizedAt: { $ne: null } },
      { $set: { dirtySinceFinalize: true } },
    );
    res.json({ ok: true });
  }),
);

app.get(
  "/api/cells/:id/history",
  route(async (req, res) => {
    const cell = await ownedCell(req);
    const [revisions, reviews] = await Promise.all([
      OcrRevisionModel.find({ cellId: cell.id })
        .sort({ createdAt: -1 })
        .lean()
        .then(cleanDocs),
      ReviewModel.find({ cellId: cell.id })
        .sort({ createdAt: -1 })
        .lean()
        .then(cleanDocs),
    ]);
    res.json({
      revisions: revisions.map((r) => ({
        ...r,
        bbox: parseJson(r.bboxJson, null),
      })),
      reviews,
    });
  }),
);

app.post(
  "/api/cells/:id/gemini",
  route(async (req, res) => {
    const cell = await ownedCell(req);
    check(
      req.body.confirmedScoreCrop === true,
      "Hãy kiểm tra ảnh cắt chỉ chứa ô điểm trước khi gửi.",
    );
    check(req.user.geminiKey, "Chưa cấu hình API key trong Cài đặt.");
    const revision = cell.revisions[0];
    check(revision?.cropAssetId, "Ô này chưa có ảnh bằng chứng.");
    const asset = cleanDoc(
      await AssetModel.findOne({
        _id: revision.cropAssetId,
        ownerId: req.ownerKey,
      }).lean(),
    );
    check(asset, "Không tìm thấy ảnh ô điểm.", 404);
    const suggestion = await readGradeWithGemini(
      decryptSecret(req.user.geminiKey!),
      await readFile(assetPath(asset)),
      asset.mime,
    );
    await OcrRevisionModel.updateOne(
      { _id: revision.id },
      { $set: { suggestion: suggestion ?? "Không đọc được" } },
    );
    res.json({ suggestion, requiresReview: true });
  }),
);

function formatExportDate(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return s;
}

function getEffectiveClassColumns(
  cls: {
    identifierLabel?: string;
    columns?: Column[];
    columnsJson?: string;
    excelColumns?: Array<{ key: string; label: string; kind: string; sourceColumn?: number }> | null;
  },
  students: Array<{
    name?: string;
    birthDate?: string;
    homeroom?: string;
    sheetCount?: number | null;
    extraFields?: Record<string, string | number | null>;
  }>,
) {
  const scoreCols: Column[] = cls.columns?.length
    ? cls.columns
    : parseJson<Column[]>(cls.columnsJson, []);
  if (cls.excelColumns?.length) {
    const seenScoreKeys = new Set(
      cls.excelColumns.filter((c) => c.kind === "score").map((c) => c.key),
    );
    const extraScoreCols = scoreCols
      .filter((c) => !seenScoreKeys.has(c.key))
      .map((c, idx) => ({
        key: c.key,
        label: c.label,
        kind: "score" as const,
        sourceColumn: 1000 + idx,
      }));
    const list = [...cls.excelColumns, ...extraScoreCols];
    if (!list.some((c) => c.kind === "stt")) {
      list.unshift({
        key: "__auto_stt",
        label: "STT",
        kind: "stt" as const,
        sourceColumn: 0,
      });
    }
    return list;
  }
  const cols: Array<{ key: string; label: string; kind: "stt" | "id" | "meta" | "score" }> = [
    { key: "__auto_stt", label: "STT", kind: "stt" },
    { key: "__auto_id", label: cls.identifierLabel || "Mã học sinh", kind: "id" },
  ];
  if (students.some((s) => Boolean(s.name?.trim()))) {
    cols.push({ key: "__meta_name", label: "Họ và tên", kind: "meta" });
  }
  if (students.some((s) => Boolean(s.birthDate?.trim()))) {
    cols.push({ key: "__meta_birth", label: "Ngày sinh", kind: "meta" });
  }
  if (students.some((s) => Boolean(s.homeroom?.trim()))) {
    cols.push({ key: "__meta_home", label: "Lớp", kind: "meta" });
  }
  if (students.some((s) => s.sheetCount !== null && s.sheetCount !== undefined)) {
    cols.push({ key: "__meta_sheet", label: "Số tờ", kind: "meta" });
  }
  const extraKeys = new Set<string>();
  for (const s of students) {
    if (!s.extraFields) continue;
    for (const [k, v] of Object.entries(s.extraFields)) {
      if (k === "SĐT") continue;
      if (v !== null && v !== undefined && String(v).trim() !== "") extraKeys.add(k);
    }
  }
  extraKeys.add("Email");
  for (const k of extraKeys) {
    cols.push({ key: `__extra_${k}`, label: k, kind: "meta" });
  }
  for (const c of scoreCols) {
    cols.push({ key: c.key, label: c.label, kind: "score" });
  }
  return cols;
}

app.get(
  "/api/classes/:id/export",
  route(async (req, res) => {
    const cls = await classResults(
      req.ownerKey,
      req.params.id,
      req.user.threshold,
    );
    if (!cls) throw new HttpError(404, "Không tìm thấy lớp.");
    const book = new ExcelJS.Workbook();
    book.creator = "ScoreHub";
    book.created = new Date();
    const sheet = book.addWorksheet("Bảng điểm", {
      views: [{ state: "frozen", ySplit: 8 }],
      pageSetup: {
        orientation: "landscape",
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });

    // Extract clean class label (e.g. "Lớp 6/5 - Toán" -> "6/5") and subject/teacher metadata,
    // allowing optional user overrides from Export modal query params.
    const qStr = (key: string) =>
      typeof req.query[key] === "string" ? req.query[key].trim() : "";
    const rawClassName = String(cls.name || "").trim();
    const defaultClassShort = rawClassName
      .replace(/^lớp\s+/i, "")
      .split(/\s*[-–—]\s*/)[0]
      .trim() || rawClassName;
    const defaultSubject = String(cls.subject || "").trim() ||
      (rawClassName.includes("-") ? rawClassName.split(/\s*[-–—]\s*/).slice(1).join(" - ").trim() : "Toán");
    const classShort = qStr("className") || defaultClassShort;
    const subjectLabel = qStr("subject") || defaultSubject;
    const teacherName = qStr("teacher") || String(req.user.name || "").trim() || "Giáo viên";
    const schoolName = qStr("school") || String((req.user as any).school || "").trim() || "Trường THCS Nguyễn Bỉnh Khiêm";
    const wardName = qStr("ward") || "Phường Hòa Khánh";
    const schoolYear = qStr("schoolYear") || "2026-2027";
    const semesterLabel = qStr("semester") || "1";

    const thinBorder = {
      top: { style: "thin" as const, color: { argb: "FF000000" } },
      bottom: { style: "thin" as const, color: { argb: "FF000000" } },
      left: { style: "thin" as const, color: { argb: "FF000000" } },
      right: { style: "thin" as const, color: { argb: "FF000000" } },
    };

    // Row 1: blank
    sheet.addRow([]).height = 10;

    // Row 2: Ward + Title
    const r2 = sheet.addRow([wardName, "", "", "BẢNG ĐIỂM HỌC KỲ", "", "", "", "", "", "", ""]);
    r2.height = 20;
    sheet.mergeCells("A2:C2");
    sheet.mergeCells("D2:K2");
    r2.getCell(1).font = { name: "Times New Roman", size: 11, bold: false };
    r2.getCell(1).alignment = { horizontal: "left", vertical: "middle" };
    r2.getCell(4).font = { name: "Times New Roman", size: 12, bold: true };
    r2.getCell(4).alignment = { horizontal: "center", vertical: "middle" };

    // Row 3: School + School year / Semester
    const r3 = sheet.addRow([`Trường: ${schoolName}`, "", "", `Năm học: ${schoolYear} - Học kỳ: ${semesterLabel}`, "", "", "", "", "", "", ""]);
    r3.height = 19;
    sheet.mergeCells("A3:C3");
    sheet.mergeCells("D3:K3");
    r3.getCell(1).font = { name: "Times New Roman", size: 11, bold: false };
    r3.getCell(1).alignment = { horizontal: "left", vertical: "middle" };
    r3.getCell(4).font = { name: "Times New Roman", size: 11, bold: false };
    r3.getCell(4).alignment = { horizontal: "center", vertical: "middle" };

    // Row 4: Class + Subject / Teacher
    const r4 = sheet.addRow([`Lớp: ${classShort}`, "", "", `Môn học: ${subjectLabel} - GV: ${teacherName}`, "", "", "", "", "", "", ""]);
    r4.height = 19;
    sheet.mergeCells("A4:C4");
    sheet.mergeCells("D4:K4");
    r4.getCell(1).font = { name: "Times New Roman", size: 11, bold: false };
    r4.getCell(1).alignment = { horizontal: "left", vertical: "middle" };
    r4.getCell(4).font = { name: "Times New Roman", size: 11, bold: false };
    r4.getCell(4).alignment = { horizontal: "center", vertical: "middle" };

    // Row 5: blank
    sheet.addRow([]).height = 14;

    // Rows 6-8: Official 3-row merged table header (A..K = 11 columns, column I hidden like CSDL Ngành)
    const r6 = sheet.addRow([
      "STT",
      "Mã định danh Bộ GD&ĐT",
      "Họ và tên",
      "Ngày sinh",
      "ĐĐGtx",
      "",
      "",
      "",
      "",
      "ĐĐGgk",
      "ĐĐGck",
    ]);
    const r7 = sheet.addRow(["", "", "", "", "", "", "", "", "", "", ""]);
    const r8 = sheet.addRow(["", "", "", "", 1, 2, 3, 4, 5, "", ""]);
    r6.height = 38;
    r7.height = 16;
    r8.height = 19;

    sheet.mergeCells("A6:A8");
    sheet.mergeCells("B6:B8");
    sheet.mergeCells("C6:C8");
    sheet.mergeCells("D6:D8");
    sheet.mergeCells("E6:I7");
    sheet.mergeCells("J6:J8");
    sheet.mergeCells("K6:K8");

    for (const hr of [r6, r7, r8]) {
      for (let c = 1; c <= 11; c++) {
        const cell = hr.getCell(c);
        const isRequiredCol = c <= 4;
        cell.font = {
          name: "Times New Roman",
          size: 11,
          bold: true,
          color: { argb: isRequiredCol ? "FFFF0000" : "FF000000" },
        };
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
        cell.border = thinBorder;
      }
    }

    // Map class score columns to official slots: tx1..tx5, gk, ck
    const slotRoleMap: Record<string, string | null> = {
      tx1: null,
      tx2: null,
      tx3: null,
      tx4: null,
      tx5: null,
      gk: null,
      ck: null,
    };
    const roleToSlot: Record<string, keyof typeof slotRoleMap> = {
      "score:regular:1": "tx1",
      "score:regular:2": "tx2",
      "score:regular:3": "tx3",
      "score:regular:4": "tx4",
      "score:regular:5": "tx5",
      "score:midterm": "gk",
      "score:final": "ck",
    };
    const fallbackUnmapped: string[] = [];
    for (const col of cls.columns ?? []) {
      const role = col.role || reportColumnRole(col.label) || "";
      const slot = roleToSlot[role];
      if (slot && !slotRoleMap[slot]) {
        slotRoleMap[slot] = col.key;
      } else if (/tx\s*5|thuong\s*xuyen\s*5/i.test(foldLabel(col.label)) && !slotRoleMap.tx5) {
        slotRoleMap.tx5 = col.key;
      } else if (!role.startsWith("score:average")) {
        fallbackUnmapped.push(col.key);
      }
    }
    // Fill remaining empty slots only if class had non-standard column labels
    const slotOrder: Array<keyof typeof slotRoleMap> = ["tx1", "tx2", "tx3", "tx4", "tx5", "gk", "ck"];
    for (const key of fallbackUnmapped) {
      const emptySlot = slotOrder.find((s) => !slotRoleMap[s]);
      if (emptySlot) slotRoleMap[emptySlot] = key;
    }

    const readScoreVal = (cellByKey: Map<string, any>, colKey: string | null): string | number => {
      if (!colKey) return "";
      const c = cellByKey.get(colKey);
      const raw = c?.finalGrade ?? c?.expectedValue ?? null;
      if (raw === null || raw === undefined || String(raw).trim() === "") return "";
      const num = Number(raw);
      return Number.isFinite(num) ? num : String(raw);
    };

    // Row 9+: Student rows
    let maxNameLen = 24;
    cls.students.forEach((student) => {
      const cellByKey = new Map(student.cells.map((c) => [c.columnKey, c]));
      const fullName =
        student.name ||
        String(student.extraFields?.["Họ và tên"] ?? "").trim() ||
        [
          student.extraFields?.["Họ và tên lót"] ?? student.extraFields?.["Họ lót"],
          student.extraFields?.["Tên"],
        ]
          .filter(Boolean)
          .join(" ");
      if (fullName.length + 4 > maxNameLen) maxNameLen = fullName.length + 4;
      const dob = formatExportDate(
        student.birthDate || student.extraFields?.["Ngày sinh"],
      );
      const values: Array<string | number> = [
        student.ordinal,
        String(student.externalId ?? ""),
        fullName,
        dob,
        readScoreVal(cellByKey, slotRoleMap.tx1),
        readScoreVal(cellByKey, slotRoleMap.tx2),
        readScoreVal(cellByKey, slotRoleMap.tx3),
        readScoreVal(cellByKey, slotRoleMap.tx4),
        readScoreVal(cellByKey, slotRoleMap.tx5),
        readScoreVal(cellByKey, slotRoleMap.gk),
        readScoreVal(cellByKey, slotRoleMap.ck),
      ];
      const row = sheet.addRow(values);
      row.height = 19;
      for (let c = 1; c <= 11; c++) {
        const cell = row.getCell(c);
        cell.font = { name: "Times New Roman", size: 11, color: { argb: "FF000000" } };
        cell.alignment = {
          horizontal: c === 1 ? "center" : "left",
          vertical: "middle",
        };
        if (c === 2 || c === 4) {
          cell.numFmt = "@";
        } else if (c >= 5 && typeof cell.value === "number") {
          cell.numFmt = "General";
        }
        cell.border = thinBorder;
      }
    });

    // Column widths + hide column I (ĐĐGtx 5) to match the official CSDL Ngành sheet exactly
    const colWidths = [6, 16, Math.min(34, maxNameLen), 12, 7, 7, 7, 7, 7, 11, 11];
    colWidths.forEach((w, i) => {
      sheet.getColumn(i + 1).width = w;
    });
    sheet.getColumn(9).hidden = true;

    // Sheet 2: Hướng dẫn (exact match to official template)
    const guide = book.addWorksheet("Hướng dẫn");
    const guideRows: Array<Array<string | number>> = [
      ["STT", "Tên cột ", "Hướng dẫn nhập", "Bắt buộc"],
      [1, "Mã học sinh", "Nhập đúng theo Mã học sinh trên hệ thống", "x"],
      [2, "Họ và tên", "Nhập đúng theo Họ và tên trên hệ thống", "x"],
      [3, "Ngày sinh", "Nhập đúng theo Ngày sinh của HS trên hệ thống", "x"],
      [4, "", "", ""],
      [5, "", "", ""],
      [6, "", "", ""],
      [7, "", "", ""],
      [8, "", "", ""],
    ];
    guideRows.forEach((vals, idx) => {
      const row = guide.addRow(vals);
      row.height = idx === 0 ? 22 : 20;
      for (let c = 1; c <= 4; c++) {
        const cell = row.getCell(c);
        cell.font = {
          name: "Times New Roman",
          size: 11,
          bold: idx === 0,
        };
        cell.alignment = {
          horizontal: c === 1 || c === 4 ? "center" : "left",
          vertical: "middle",
        };
        if (idx === 0) {
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FFD9E1F2" },
          };
        }
        cell.border = thinBorder;
      }
    });
    guide.getColumn(1).width = 8;
    guide.getColumn(2).width = 20;
    guide.getColumn(3).width = 45;
    guide.getColumn(4).width = 12;

    const rawCustomFile = qStr("fileName").replace(/\.xlsx$/i, "").trim();
    const baseFileName = rawCustomFile || `BangDiem-${cls.name}`;
    const safeName = baseFileName.replace(/[^\p{L}\p{N} _.-]/gu, "_").replace(/\s+/g, "_");
    res.attachment(`${safeName}.xlsx`);
    await book.xlsx.write(res);
    res.end();
  }),
);

app.get(
  "/api/files/:id",
  route(async (req, res) => {
    const asset = cleanDoc(
      await AssetModel.findOne({
        _id: req.params.id,
        ownerId: req.ownerKey,
      }).lean(),
    );
    if (!asset) throw new HttpError(404, "Không tìm thấy tài liệu.");
    res.type(asset.mime);
    if (req.query.download === "true") res.attachment(asset.originalName);
    res.sendFile(assetPath(asset));
  }),
);

function buildStudentReportInput(
  cls: NonNullable<Awaited<ReturnType<typeof classResults>>>,
  student: NonNullable<Awaited<ReturnType<typeof classResults>>>["students"][number],
): StudentReportInput {
  const scores = cls.columns.map((col) => {
    const cell = student.cells.find((c) => c.columnKey === col.key);
    const raw = String(cell?.finalGrade ?? cell?.expectedValue ?? "").trim();
    return {
      columnKey: col.key,
      label: col.label,
      fullLabel: friendlyColumnLabel(col.label),
      raw,
      numeric: parseNumericScore(raw),
    };
  });
  return {
    id: student.id,
    externalId: student.externalId,
    name: student.name,
    homeroom: student.homeroom,
    birthDate: student.birthDate,
    email: extractStudentEmail(student.extraFields),
    phone: extractStudentPhone(student.extraFields),
    scores,
  };
}

function buildClassReportMeta(
  cls: NonNullable<Awaited<ReturnType<typeof classResults>>>,
): ClassReportMeta {
  return {
    id: cls.id,
    name: cls.name,
    description: cls.description,
    subject: cls.subject,
    term: cls.term,
    columns: cls.columns,
  };
}

app.get(
  "/api/classes/:id/email-logs",
  route(async (req, res) => {
    await ownedClass(req, req.params.id);
    const logs = cleanDocs(
      await EmailLogModel.find({
        ownerId: req.ownerKey,
        classId: req.params.id,
      })
        .sort({ sentAt: -1 })
        .limit(500)
        .lean(),
    );
    const latestByStudent: Record<string, (typeof logs)[number]> = {};
    const latestByStudentColumn: Record<string, (typeof logs)[number]> = {};
    const attemptsByStudent: Record<string, number> = {};
    for (const log of logs) {
      attemptsByStudent[log.studentId] =
        (attemptsByStudent[log.studentId] ?? 0) + 1;
      if (!latestByStudent[log.studentId]) {
        latestByStudent[log.studentId] = log;
      }
      const key = `${log.studentId}:${log.columnKey}`;
      if (!latestByStudentColumn[key]) {
        latestByStudentColumn[key] = log;
      }
    }
    res.json({
      logs,
      latestByStudent,
      latestByStudentColumn,
      attemptsByStudent,
    });
  }),
);

app.get(
  "/api/classes/:id/students/:studentId/report.xlsx",
  route(async (req, res) => {
    const cls = await classResults(
      req.ownerKey,
      req.params.id,
      req.user.threshold,
    );
    if (!cls) throw new HttpError(404, "Không tìm thấy lớp.");
    const student = cls.students.find((s) => s.id === req.params.studentId);
    if (!student) throw new HttpError(404, "Không tìm thấy học sinh.");
    const studentReport = buildStudentReportInput(cls, student);
    const buffer = await buildStudentExcelBuffer(
      buildClassReportMeta(cls),
      studentReport,
    );
    const filename = safeAttachmentFilename(studentReport);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    res.send(buffer);
  }),
);

async function deliverClassLowScoreEmails(params: {
  ownerKey: string;
  user: UserDoc;
  cls: NonNullable<Awaited<ReturnType<typeof classResults>>>;
  studentIds: string[];
  columnKey?: string;
  subject?: string;
  message?: string;
  attachExcel?: boolean;
}) {
  const { ownerKey, user, cls, studentIds } = params;
  const classMeta = buildClassReportMeta(cls);
  const focusCol = params.columnKey
    ? cls.columns.find((c) => c.key === params.columnKey)
    : undefined;
  const focusColLabel = focusCol ? friendlyColumnLabel(focusCol.label) : "";
  const attachExcel = params.attachExcel !== false;
  const messageTemplate = params.message?.trim() || defaultAlertMessage();

  const smtpEmail = user.smtpEmail!.trim();
  const smtpPass = decryptSecret(user.smtpAppPassword!);
  const senderName =
    user.smtpSenderName?.trim() || user.name || "Giáo viên ScoreHub";

  const transporter = getTransporter({
    email: smtpEmail,
    appPassword: smtpPass,
    senderName,
  });

  const uniqueIds = [...new Set(studentIds)];
  const results: Array<{
    studentId: string;
    studentName: string;
    externalId: string;
    toEmail: string;
    status: "sent" | "failed" | "skipped";
    error?: string;
    attemptCount?: number;
    sentAt?: string;
  }> = [];

  let sentCount = 0;
  let failedCount = 0;
  let skippedCount = 0;

  try {
    for (const sid of uniqueIds) {
      const student = cls.students.find((s) => s.id === sid);
      if (!student) {
        skippedCount++;
        results.push({
          studentId: sid,
          studentName: "",
          externalId: "",
          toEmail: "",
          status: "skipped",
          error: "Không tìm thấy học sinh trong lớp.",
        });
        continue;
      }
      const report = buildStudentReportInput(cls, student);
      const toEmail = report.email;
      if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
        skippedCount++;
        results.push({
          studentId: student.id,
          studentName: student.name || student.externalId,
          externalId: student.externalId,
          toEmail,
          status: "skipped",
          error: "Học sinh chưa có địa chỉ email hợp lệ.",
        });
        continue;
      }

      const prevAttempts = await EmailLogModel.countDocuments({
        ownerId: ownerKey,
        classId: cls.id,
        studentId: student.id,
      });
      const attemptCount = prevAttempts + 1;

      const focusScoreObj = focusCol
        ? report.scores.find((s) => s.columnKey === focusCol.key)
        : report.scores.find((s) => s.numeric !== null && s.numeric < 5);

      const { html, renderedMessage, vars } = buildAlertEmailHtml(
        classMeta,
        report,
        {
          message: messageTemplate,
          senderName,
          focusColumnKey: focusCol?.key,
          attachExcel,
        },
      );
      const subject = params.subject?.trim()
        ? interpolateTemplate(params.subject.trim(), vars)
        : defaultAlertSubject(classMeta, report, focusColLabel);

      const attachments = attachExcel
        ? [
            {
              filename: safeAttachmentFilename(report),
              content: await buildStudentExcelBuffer(
                classMeta,
                report,
                renderedMessage,
              ),
              contentType:
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            },
          ]
        : [];

      const now = new Date();
      try {
        const info = await transporter.sendMail({
          from: `"${senderName.replace(/"/g, "")}" <${smtpEmail}>`,
          to: toEmail,
          subject,
          text: renderedMessage,
          html,
          attachments,
        });
        await EmailLogModel.create({
          ownerId: ownerKey,
          classId: cls.id,
          studentId: student.id,
          columnKey: focusCol?.key || "all",
          columnLabel: focusColLabel,
          triggerScore: focusScoreObj?.numeric ?? null,
          toEmail,
          subject,
          status: "sent",
          errorMessage: "",
          messageId: String(info?.messageId || ""),
          attemptCount,
          attachExcel,
          sentByUserId: user.id,
          sentAt: now,
        });
        sentCount++;
        results.push({
          studentId: student.id,
          studentName: student.name || student.externalId,
          externalId: student.externalId,
          toEmail,
          status: "sent",
          attemptCount,
          sentAt: now.toISOString(),
        });
      } catch (err) {
        const errMsg = formatSmtpError(err);
        await EmailLogModel.create({
          ownerId: ownerKey,
          classId: cls.id,
          studentId: student.id,
          columnKey: focusCol?.key || "all",
          columnLabel: focusColLabel,
          triggerScore: focusScoreObj?.numeric ?? null,
          toEmail,
          subject,
          status: "failed",
          errorMessage: errMsg,
          messageId: "",
          attemptCount,
          attachExcel,
          sentByUserId: user.id,
          sentAt: now,
        });
        failedCount++;
        results.push({
          studentId: student.id,
          studentName: student.name || student.externalId,
          externalId: student.externalId,
          toEmail,
          status: "failed",
          error: errMsg,
          attemptCount,
          sentAt: now.toISOString(),
        });
      }
    }
  } finally {
    if (typeof transporter.close === "function") transporter.close();
  }

  if (sentCount > 0) {
    await ActivityModel.create({
      ownerId: ownerKey,
      classId: cls.id,
      text: `Đã gửi email bảng điểm (< 5đ) cho ${sentCount} học sinh${focusColLabel ? ` (${focusColLabel})` : ""}.`,
    }).catch(() => {});
  }

  return { sentCount, failedCount, skippedCount, results };
}

app.post(
  "/api/classes/:id/send-low-score-emails",
  route(async (req, res) => {
    const body = z
      .object({
        studentIds: z.array(z.string().min(1)).min(1).max(200),
        columnKey: z.string().trim().max(120).optional(),
        subject: z.string().trim().max(260).optional(),
        message: z.string().max(4000).optional(),
        attachExcel: z.boolean().optional(),
      })
      .parse(req.body);

    check(
      req.user.smtpEmail && req.user.smtpAppPassword,
      "Chưa cấu hình Google SMTP. Vào Cài đặt → Email & Google SMTP để nhập Gmail và Google App Password.",
    );

    const cls = await classResults(
      req.ownerKey,
      req.params.id,
      req.user.threshold,
    );
    if (!cls) throw new HttpError(404, "Không tìm thấy lớp.");

    const summary = await deliverClassLowScoreEmails({
      ownerKey: req.ownerKey,
      user: req.user,
      cls,
      studentIds: body.studentIds,
      columnKey: body.columnKey,
      subject: body.subject,
      message: body.message,
      attachExcel: body.attachExcel,
    });
    res.json(summary);
  }),
);

app.post(
  "/api/classes/:id/finalize",
  route(async (req, res) => {
    const body = z
      .object({
        autoSend: z.boolean().optional(),
        resendAlreadySent: z.boolean().optional(),
      })
      .parse(req.body ?? {});

    const cls = await classResults(
      req.ownerKey,
      req.params.id,
      req.user.threshold,
    );
    if (!cls) throw new HttpError(404, "Không tìm thấy lớp.");

    const now = new Date();
    await ClassModel.updateOne(
      { _id: cls.id },
      {
        $set: {
          finalizedAt: now,
          finalizedByUserId: req.user.id,
          dirtySinceFinalize: false,
        },
      },
    );

    await ActivityModel.create({
      ownerId: req.ownerKey,
      classId: cls.id,
      text: `Đã xác nhận lưu bảng điểm cuối lớp ${cls.name}.`,
    }).catch(() => {});

    // Collect all students with at least one score < 5 or CĐ across the whole gradebook
    const lowStudents = cls.students.filter((s) =>
      s.cells.some((c) => {
        const raw = c.finalGrade ?? c.expectedValue;
        const num = parseNumericScore(raw);
        if (num !== null) return num < 5;
        return String(raw ?? "").trim().toUpperCase() === "CĐ";
      }),
    );
    const lowWithEmail = lowStudents.filter((s) =>
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(extractStudentEmail(s.extraFields)),
    );
    const lowMissingEmailCount = lowStudents.length - lowWithEmail.length;

    const shouldAutoSend =
      body.autoSend !== undefined ? body.autoSend : Boolean(req.user.smtpAutoSend);
    const hasSmtp = Boolean(req.user.smtpEmail && req.user.smtpAppPassword);

    let emailSummary: {
      triggered: boolean;
      reason?: string;
      sentCount: number;
      failedCount: number;
      skippedCount: number;
      alreadySentCount: number;
      results: Array<{
        studentId: string;
        studentName: string;
        externalId: string;
        toEmail: string;
        status: "sent" | "failed" | "skipped";
        error?: string;
        attemptCount?: number;
        sentAt?: string;
      }>;
    } = {
      triggered: false,
      sentCount: 0,
      failedCount: 0,
      skippedCount: lowMissingEmailCount,
      alreadySentCount: 0,
      results: [],
    };

    if (shouldAutoSend) {
      if (!hasSmtp) {
        emailSummary.reason = "Chưa cấu hình Google SMTP trong Cài đặt.";
      } else if (lowWithEmail.length > 0) {
        let targetStudents = lowWithEmail;
        let alreadySentCount = 0;
        if (!body.resendAlreadySent) {
          const sentLogs = await EmailLogModel.find({
            ownerId: req.ownerKey,
            classId: cls.id,
            status: "sent",
            studentId: { $in: lowWithEmail.map((s) => s.id) },
          })
            .select("studentId")
            .lean();
          const sentSet = new Set(sentLogs.map((l: any) => l.studentId));
          targetStudents = lowWithEmail.filter((s) => !sentSet.has(s.id));
          alreadySentCount = lowWithEmail.length - targetStudents.length;
        }
        emailSummary.alreadySentCount = alreadySentCount;
        if (targetStudents.length > 0) {
          const delivered = await deliverClassLowScoreEmails({
            ownerKey: req.ownerKey,
            user: req.user,
            cls,
            studentIds: targetStudents.map((s) => s.id),
            attachExcel: true,
          });
          emailSummary = {
            triggered: true,
            sentCount: delivered.sentCount,
            failedCount: delivered.failedCount,
            skippedCount: delivered.skippedCount + lowMissingEmailCount,
            alreadySentCount,
            results: delivered.results,
          };
        } else {
          emailSummary.reason =
            "Tất cả học sinh dưới 5 điểm có email đã được gửi trước đó.";
        }
      }
    }

    res.json({
      finalizedAt: now.toISOString(),
      lowScoreCount: lowStudents.length,
      lowWithEmailCount: lowWithEmail.length,
      lowMissingEmailCount,
      emailSummary,
    });
  }),
);

app.get(
  "/api/settings/health",
  route(async (_req, res) => {
    if (queueState().busy) {
      res.json({
        busy: true,
        ready: true,
        message: "Worker đang xử lý bảng điểm.",
      });
      return;
    }
    try {
      res.json(await worker.request({ command: "health" }, 8000));
    } catch (error) {
      res.json({ ready: false, error: (error as Error).message });
    }
  }),
);

app.patch(
  "/api/settings",
  route(async (req, res) => {
    const body = z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
        threshold: z.number().min(0.5).max(1).optional(),
        geminiKey: z.string().max(300).optional(),
        smtpEmail: z.string().trim().max(200).optional(),
        smtpAppPassword: z.string().max(200).optional(),
        smtpSenderName: z.string().trim().max(120).optional(),
        smtpAutoSend: z.boolean().optional(),
        clearSmtp: z.boolean().optional(),
        currentPassword: z.string().max(256).optional(),
        newPassword: z.string().min(1).max(256).optional(),
      })
      .parse(req.body);
    if (body.newPassword)
      check(
        body.currentPassword &&
        verifyPassword(body.currentPassword, req.user.passwordHash),
        "Mật khẩu hiện tại chưa đúng.",
      );
    if (body.smtpEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.smtpEmail)) {
      throw new HttpError(400, "Địa chỉ Gmail gửi đi chưa đúng định dạng.");
    }
    const smtpSet: Record<string, unknown> = {};
    if (body.clearSmtp) {
      smtpSet.smtpEmail = null;
      smtpSet.smtpAppPassword = null;
      smtpSet.smtpSenderName = null;
      smtpSet.smtpAutoSend = false;
    } else {
      if (body.smtpEmail !== undefined) {
        smtpSet.smtpEmail = body.smtpEmail || null;
      }
      if (body.smtpAppPassword !== undefined) {
        const cleanedPass = normalizeAppPassword(body.smtpAppPassword);
        smtpSet.smtpAppPassword = cleanedPass ? encryptSecret(cleanedPass) : null;
      }
      if (body.smtpSenderName !== undefined) {
        smtpSet.smtpSenderName = body.smtpSenderName || null;
      }
      if (body.smtpAutoSend !== undefined) {
        smtpSet.smtpAutoSend = body.smtpAutoSend;
      }
    }
    const updated = await UserModel.findOneAndUpdate(
      { _id: req.user.id },
      {
        $set: {
          ...(body.name ? { name: body.name } : {}),
          ...(body.threshold !== undefined ? { threshold: body.threshold } : {}),
          ...(body.geminiKey !== undefined
            ? { geminiKey: body.geminiKey ? encryptSecret(body.geminiKey) : null }
            : {}),
          ...smtpSet,
          ...(body.newPassword
            ? { passwordHash: passwordHash(body.newPassword) }
            : {}),
        },
      },
      { new: true },
    ).lean();
    const user = cleanDoc(updated)! as UserDoc;
    if (req.ownerKey !== user.id) {
      if (body.threshold !== undefined)
        await UserModel.updateOne({ _id: req.ownerKey }, { $set: { threshold: body.threshold } });
      user.threshold = body.threshold ?? req.user.threshold;
    }
    if (body.newPassword)
      await SessionModel.deleteMany({
        userId: user.id,
        _id: { $ne: sessionId(req) },
      });
    res.json(publicUser(user));
  }),
);

app.get(
  "/api/settings/smtp-password",
  route(async (req, res) => {
    const raw = req.user.smtpAppPassword
      ? decryptSecret(req.user.smtpAppPassword)
      : "";
    res.json({ smtpAppPassword: raw });
  }),
);

app.post(
  "/api/settings/smtp-test",
  route(async (req, res) => {
    const body = z
      .object({
        smtpEmail: z.string().trim().max(200).optional(),
        smtpAppPassword: z.string().max(200).optional(),
        smtpSenderName: z.string().trim().max(120).optional(),
      })
      .parse(req.body ?? {});

    const email = (body.smtpEmail || req.user.smtpEmail || "").trim();
    const rawPass = body.smtpAppPassword
      ? normalizeAppPassword(body.smtpAppPassword)
      : req.user.smtpAppPassword
        ? decryptSecret(req.user.smtpAppPassword)
        : "";
    check(
      email && rawPass,
      "Vui lòng nhập đầy đủ Gmail và Google App Password (16 ký tự) trước khi kiểm tra.",
    );
    const senderName =
      body.smtpSenderName?.trim() ||
      req.user.smtpSenderName?.trim() ||
      req.user.name ||
      "ScoreHub";
    const result = await verifyAndTestGoogleSmtp({
      email,
      appPassword: rawPass,
      senderName,
    });
    res.json(result);
  }),
);

app.post(
  "/api/settings/gemini-test",
  route(async (req, res) => {
    check(req.user.geminiKey, "Chưa có API key.");
    const result = await testGeminiConnection(decryptSecret(req.user.geminiKey!));
    res.json(result);
  }),
);

app.use("/api", (_req, res) =>
  res.status(404).json({ error: "Không tìm thấy API." }),
);
const frontendDist = path.resolve(root, "../frontend/dist");
if (existsSync(path.join(frontendDist, "index.html"))) {
  app.use(express.static(frontendDist));
  app.get("*", (_req, res) =>
    res.sendFile(path.join(frontendDist, "index.html")),
  );
}
app.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof z.ZodError) {
    res
      .status(400)
      .json({ error: error.issues.map((i) => i.message).join(" ") });
    return;
  }
  if (error.code === 11000) {
    res
      .status(409)
      .json({ error: "Dữ liệu đã tồn tại. Hãy tải lại và thử lại." });
    return;
  }
  const status =
    error instanceof HttpError
      ? error.status
      : error instanceof ProviderError
        ? error.status === 429
          ? 429
          : 502
        : 400;
  res.status(status).json({
    error:
      error instanceof multer.MulterError
        ? "Tệp quá lớn hoặc vượt giới hạn 100 tệp (25 MB/tệp)."
        : error.message || "Có lỗi khi xử lý yêu cầu.",
  });
});

export async function startServer(port = Number(process.env.PORT || 3001)) {
  await db.$connect();
  await recoverQueue();
  await recoverReportQueue();
  return app.listen(port, "127.0.0.1", () =>
    console.log(`ScoreHub API: http://127.0.0.1:${port}`),
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const server = await startServer();
  const shutdown = () => {
    worker.stop();
    stopReportWorker();
    server.close();
    void db.$disconnect().finally(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
