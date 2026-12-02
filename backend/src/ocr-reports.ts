import { createHash } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rmdir,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import {
  OcrReportRunModel,
  cleanDoc,
  type OcrReportRunDoc,
} from "./db";
import { root, saveAsset, storage } from "./files";
import { fold } from "./imports";
import {
  compareReport,
  readReportReference,
  scoreReport,
  type ReportScan,
} from "./report-data";
import {
  corroboratedRowLinks,
  formReferenceScope,
  formSheetNumber,
  scopeReference,
} from "./report-evaluation";
import { WorkerClient } from "./worker-client";

const dataRoot = path.join(root, "data");
const resultsRoot =
  process.env.SCOREHUB_OCR_RESULTS_DIR || path.resolve(root, "../AI/results");
const reportWorker = new WorkerClient();
let draining = false;
let requested = false;
let stopping = false;

type Profile = "compact" | "university" | "schoolTerm" | "schoolYear";
type Selection = { imageId: string; workbookId: string; sheetName: string };
type Item = {
  folder: string;
  imageName: string;
  workbookName: string;
  sheetName: string;
  profile?: Profile;
  status: "queued" | "running" | "completed" | "failed";
  assetId?: string;
  warnings?: string[];
  error?: string;
};

function sourceId(folder: string, name: string) {
  return createHash("sha256")
    .update(folder + "\0" + name)
    .digest("hex");
}

function imageProfile(folder: string, name: string): Profile | undefined {
  if (folder === "DIEMMOI") return "compact";
  if (folder === "BANGDIEM") return "university";
  if (fold(folder) === "anh test thpt") {
    const number = formSheetNumber(folder, name);
    if (number === "1" || number === "2") return "university";
    if (number === "3") return "schoolTerm";
    if (number === "5" || number === "6") return "schoolYear";
  }
  return undefined;
}

export async function reportSources() {
  const groups = await readdir(dataRoot, { withFileTypes: true }).catch(
    (error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    },
  );
  return Promise.all(
    groups
      .filter((entry) => entry.isDirectory())
      .map(async ({ name: group }) => {
        const entries = await readdir(path.join(dataRoot, group), {
          withFileTypes: true,
        });
        const files = entries
          .filter((entry) => entry.isFile())
          .map(({ name }) => name);
        const names = files
          .filter((name) => !name.startsWith("~$") && /\.xlsx$/i.test(name))
          .sort(
            (a, b) =>
              Number(/check/i.test(b)) - Number(/check/i.test(a)) ||
              a.localeCompare(b, "vi"),
          );
        const workbooks = await Promise.all(
          names.map(async (name) => {
            const workbook = new ExcelJS.Workbook();
            const id = sourceId(group, name);
            try {
              await workbook.xlsx.readFile(path.join(dataRoot, group, name));
              return {
                id,
                name,
                sheets: workbook.worksheets.map((sheet) => sheet.name),
              };
            } catch {
              return { id, name, sheets: [] };
            }
          }),
        );
        const preferred = workbooks.find(({ sheets }) => sheets.length);
        const images = files
          .filter((name) => /\.(jpe?g|png)$/i.test(name))
          .sort((a, b) => a.localeCompare(b, "vi", { numeric: true }))
          .map((name) => {
            const number = formSheetNumber(group, name);
            const sheets = number
              ? preferred?.sheets.filter(
                  (sheet) => sheet.match(/(?:^|\s)(\d+)\s*$/)?.[1] === number,
                )
              : undefined;
            return {
              id: sourceId(group, name),
              name,
              suggestedWorkbookId: preferred?.id ?? null,
              suggestedSheet: sheets?.length === 1 ? sheets[0] : null,
            };
          });
        return { group, images, workbooks };
      }),
  ).then((sources) => sources.filter(({ images }) => images.length));
}

function reportFilename(item: Item) {
  return path.parse(item.imageName).name.normalize("NFC") + ".png";
}

function archiveFilename(items: Item[], index: number) {
  const filename = reportFilename(items[index]);
  const collision = items.some(
    (other, i) =>
      i !== index &&
      reportFilename(other).toLowerCase() === filename.toLowerCase(),
  );
  return collision ? path.join(String(index + 1), filename) : filename;
}

function versionFolder(version: number) {
  return path.join(resultsRoot, "v" + version);
}

async function reserveVersion() {
  await mkdir(resultsRoot, { recursive: true });
  const [entries, top] = await Promise.all([
    readdir(resultsRoot),
    OcrReportRunModel.findOne({ version: { $ne: null } })
      .sort({ version: -1 })
      .select({ version: 1 })
      .lean(),
  ]);
  let latest = (top?.version as number | undefined) ?? 0;
  for (const entry of entries) {
    const match = /^v([1-9]\d*)$/i.exec(entry);
    if (match) latest = Math.max(latest, Number(match[1]));
  }
  for (let version = latest + 1; version <= 2_147_483_647; version++) {
    try {
      await mkdir(versionFolder(version));
      return version;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new Error("Đã hết số phiên bản để lưu báo cáo OCR.");
}

function presentRun(run: OcrReportRunDoc) {
  const items = JSON.parse(run.itemsJson) as Item[];
  return {
    id: run.id,
    status: run.status,
    version: run.version,
    items: items.map(({ profile: _profile, ...item }) => ({
      ...item,
      outputName: reportFilename(item),
    })),
  };
}

export async function getReportRun(ownerId: string, id: string) {
  const run = cleanDoc(
    await OcrReportRunModel.findOne({ _id: id, ownerId }).lean(),
  ) as OcrReportRunDoc | null;
  return run ? presentRun(run) : null;
}

export async function createReportRun(
  ownerId: string,
  threshold: number,
  selections: Selection[],
) {
  const sources = await reportSources();
  const selected = new Set<string>();
  const items: Item[] = selections.map(({ imageId, workbookId, sheetName }) => {
    if (selected.has(imageId))
      throw new Error("Mỗi ảnh chỉ được chọn một lần.");
    selected.add(imageId);
    const source = sources.find(({ images }) =>
      images.some(({ id }) => id === imageId),
    );
    const image = source?.images.find(({ id }) => id === imageId);
    const workbook = source?.workbooks.find(({ id }) => id === workbookId);
    if (!source || !image || !workbook?.sheets.includes(sheetName))
      throw new Error(
        "Ảnh, workbook hoặc sheet không còn trong bộ dữ liệu đã chọn.",
      );
    return {
      folder: source.group,
      imageName: image.name,
      workbookName: workbook.name,
      sheetName,
      profile: imageProfile(source.group, image.name),
      status: "queued",
    };
  });
  const version = await reserveVersion();
  const run = cleanDoc(
    await OcrReportRunModel.create({
      ownerId,
      threshold,
      version,
      itemsJson: JSON.stringify(items),
    }).catch(async (error) => {
      await rmdir(versionFolder(version)).catch(() => undefined);
      throw error;
    }),
  )! as OcrReportRunDoc;
  startReportQueue();
  return presentRun(run);
}

async function processItem(
  run: OcrReportRunDoc,
  items: Item[],
  index: number,
) {
  const item = items[index];
  const imagePath = path.join(dataRoot, item.folder, item.imageName);
  const outputPath = path.join(
    storage,
    "tmp",
    "ocr-report-" + run.id + "-" + index + ".png",
  );
  try {
    const scan: ReportScan = await reportWorker.request({
      command: "report_ocr",
      path: imagePath,
      profile: item.profile,
      scoreDecimals: item.folder === "BANGDIEM" ? 1 : undefined,
      identifierDigits:
        item.profile === "university"
          ? item.folder === "BANGDIEM"
            ? 9
            : 10
          : undefined,
    });
    const reference = await readReportReference(
      path.join(dataRoot, item.folder, item.workbookName),
      item.sheetName,
    );
    if (stopping) return item;
    const scope = formReferenceScope(
      scan,
      reference,
      item.folder,
      item.imageName,
      item.sheetName,
    );
    const scoped = scope ? scopeReference(reference, scope) : null;
    const links = scoped ? corroboratedRowLinks(scan, scoped) : undefined;
    const report = compareReport(
      scan,
      scoped ?? reference,
      run.threshold,
      links,
    );
    const evaluation = scoped ? scoreReport(scan, scoped, links) : null;
    await reportWorker.request({
      command: "render_ocr_report",
      path: imagePath,
      outputPath,
      filename: item.imageName,
      workbook: item.workbookName,
      sheet: item.sheetName,
      report: { ...report, evaluation },
    });
    const asset = await saveAsset(
      run.ownerId,
      reportFilename(item),
      await readFile(outputPath),
    );
    if (run.version !== null) {
      const destination = path.join(
        versionFolder(run.version),
        archiveFilename(items, index),
      );
      await mkdir(path.dirname(destination), { recursive: true });
      await rename(outputPath, destination);
    }
    return {
      ...item,
      status: "completed" as const,
      assetId: asset.id,
      warnings: report.warnings,
    };
  } catch (error) {
    return {
      ...item,
      status: "failed" as const,
      error: error instanceof Error ? error.message : "Không xử lý được ảnh.",
    };
  } finally {
    await unlink(outputPath).catch(() => undefined);
  }
}

async function drainReportQueue() {
  if (draining || stopping) return;
  draining = true;
  try {
    for (;;) {
      requested = false;
      const run = cleanDoc(
        await OcrReportRunModel.findOne({ status: "queued" })
          .sort({ createdAt: 1 })
          .lean(),
      ) as OcrReportRunDoc | null;
      if (!run) {
        if (requested) continue;
        return;
      }
      const items = JSON.parse(run.itemsJson) as Item[];
      for (let i = 0; i < items.length; i++) {
        if (stopping) return;
        const item = items[i];
        if (item.status === "completed" || item.status === "failed") continue;
        items[i] = { ...item, status: "running" };
        await OcrReportRunModel.updateOne(
          { _id: run.id },
          { $set: { status: "running", itemsJson: JSON.stringify(items) } },
        );
        if (stopping) return;
        items[i] = await processItem(run, items, i);
        if (stopping) return;
        await OcrReportRunModel.updateOne(
          { _id: run.id },
          { $set: { itemsJson: JSON.stringify(items) } },
        );
      }
      const failed = items.filter(({ status }) => status === "failed").length;
      await OcrReportRunModel.updateOne(
        { _id: run.id },
        {
          $set: {
            status: failed
              ? failed === items.length
                ? "failed"
                : "partial"
              : "completed",
          },
        },
      );
    }
  } finally {
    draining = false;
  }
}

function startReportQueue() {
  requested = true;
  void drainReportQueue().catch((error) =>
    console.error("Hàng đợi đối chiếu OCR:", error),
  );
}

export async function recoverReportQueue() {
  await OcrReportRunModel.updateMany(
    { status: "running" },
    { $set: { status: "queued" } },
  );
  startReportQueue();
}

export function stopReportWorker() {
  stopping = true;
  reportWorker.stop();
}
