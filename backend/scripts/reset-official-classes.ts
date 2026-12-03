/**
 * Reset toàn bộ dữ liệu lớp cũ trong MongoDB (giữ nguyên tài khoản users & sessions),
 * dọn sạch file rác trong backend/storage/{uploads,derived},
 * làm mới thư mục backend/data/Mẫu import web theo 3 lớp chính thức có ảnh từ data chi Phuong
 * (xóa sạch điểm có sẵn, thêm cột Email mặc định không bắt buộc, chỉ bắt buộc STT & Mã học sinh),
 * và nạp sạch 3 lớp chính thức lên MongoDB cho tài khoản giáo viên (mặc định: lephuong2026).
 *
 * Cách chạy:
 *   npm run db:reset-official
 *   npm run db:reset-official -- --username lephuong2026
 */
import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync, copyFileSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import mongoose from "mongoose";
import {
  ActivityModel,
  ClassModel,
  ScoreCellModel,
  StudentModel,
  UserModel,
  cleanDoc,
  connectDb,
  disconnectDb,
} from "../src/db";
import { root, saveAsset, storage } from "../src/files";
import { parseWorkbook } from "../src/imports";

const OFFICIAL_DIR = path.join(root, "data", "data chi Phuong");
const OFFICIAL_WORKBOOK = path.join(
  OFFICIAL_DIR,
  "SO_DIEM_BO_MON__LeThiPhuong_HK1_2026-2027.xlsx",
);
const SAMPLE_IMPORT_DIR = path.join(root, "data", "Mẫu import web");

// Chỉ giữ các lớp chính thức CÓ ẢNH trong data chi Phuong
const OFFICIAL_PHOTO_CLASSES: Array<{
  sheetName: string;
  folderName: string;
  excelFilename: string;
  photos: string[];
}> = [
  {
    sheetName: "Toan_65_HK1",
    folderName: "Lớp 6_5 - Toán",
    excelFilename: "Lop_6_5_Toan.xlsx",
    photos: ["lop6_5.jpg", "lop6_5(mat_sau).jpg"],
  },
  {
    sheetName: "Toan_66_HK1",
    folderName: "Lớp 6_6 - Toán",
    excelFilename: "Lop_6_6_Toan.xlsx",
    photos: ["lop6_6.jpg", "lop6_6(2).jpg", "lop6_6(mat_sau).jpg"],
  },
  {
    sheetName: "Toan_84_HK1",
    folderName: "Lớp 8_4 - Toán",
    excelFilename: "Lop_8_4_Toan.xlsx",
    photos: ["lop8_4.jpg"],
  },
];

async function generateBlankOfficialExcel(
  sheet: Awaited<ReturnType<typeof parseWorkbook>>[number],
  outPath: string,
) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ScoreHub";
  wb.created = new Date();
  const safeSheetName = sheet.className.replace(/[\\/*?:[\]]/g, "_").slice(0, 31);
  const ws = wb.addWorksheet(safeSheetName, {
    properties: { defaultRowHeight: 23 },
    pageSetup: {
      paperSize: 9,
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
    },
  });

  const headers: Array<{ label: string; required: boolean; width: number }> = [
    { label: "STT", required: true, width: 7 },
    { label: "Mã học sinh", required: true, width: 15 },
    { label: "Họ và tên học sinh", required: false, width: 26 },
    { label: "Ngày sinh", required: false, width: 14 },
    { label: "Email", required: false, width: 26 },
    ...sheet.columns.map((c) => ({ label: c.label, required: false, width: 10 })),
  ];
  ws.columns = headers.map((h) => ({ width: h.width }));
  const totalCols = headers.length;
  const thin: Partial<ExcelJS.Border> = { style: "thin", color: { argb: "FF000000" } };
  const med: Partial<ExcelJS.Border> = { style: "medium", color: { argb: "FF000000" } };

  // Row 1: Metadata banner matching official structure
  const banner = ws.getRow(1);
  banner.height = 24;
  ws.mergeCells(1, 1, 1, 3);
  banner.getCell(1).value = `LỚP: ${sheet.className.replace(/^Lớp\s+/i, "").replace(/\s*-\s*.*$/, "")}`;
  banner.getCell(1).font = { name: "Arial", size: 11, bold: true };
  if (sheet.subject) {
    ws.mergeCells(1, 4, 1, Math.min(totalCols, 8));
    banner.getCell(4).value = `Môn: ${sheet.subject}`;
    banner.getCell(4).font = { name: "Arial", size: 11, bold: true };
    banner.getCell(4).alignment = { horizontal: "center", vertical: "middle" };
  }
  if (sheet.term && totalCols >= 9) {
    ws.mergeCells(1, 9, 1, totalCols);
    banner.getCell(9).value = sheet.term;
    banner.getCell(9).font = { name: "Arial", size: 11, bold: true };
    banner.getCell(9).alignment = { horizontal: "right", vertical: "middle" };
  }

  // Row 2: Column headers (* red only on STT & Mã học sinh)
  const hRow = ws.getRow(2);
  hRow.height = 30;
  headers.forEach((h, idx) => {
    const colNum = idx + 1;
    const cell = hRow.getCell(colNum);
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
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F2" } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = {
      top: med,
      bottom: med,
      left: colNum === 1 ? med : thin,
      right: colNum === totalCols ? med : thin,
    };
  });

  // Rows 3+: Students with ALL score columns BLANK (ready for Nhập điểm OCR!)
  sheet.rows.forEach((st, idx) => {
    const r = ws.getRow(3 + idx);
    r.height = 22;
    const isLast = idx === sheet.rows.length - 1;
    const rowVals: Array<string | number | null> = [
      st.ordinal,
      st.externalId,
      st.name,
      st.birthDate,
      String(st.extraFields?.Email ?? ""),
      ...sheet.columns.map(() => null),
    ];
    rowVals.forEach((val, cIdx) => {
      const colNum = cIdx + 1;
      const cell = r.getCell(colNum);
      cell.value = val;
      cell.font = { name: "Arial", size: 11, color: { argb: "FF000000" } };
      cell.alignment = {
        vertical: "middle",
        horizontal: colNum === 3 || colNum === 5 ? "left" : "center",
      };
      if (colNum === 2 || colNum === 4 || colNum === 5) cell.numFmt = "@";
      else if (colNum >= 6) cell.numFmt = "0.##";
      cell.border = {
        top: thin,
        bottom: isLast ? med : thin,
        left: colNum === 1 ? med : thin,
        right: colNum === totalCols ? med : thin,
      };
    });
  });

  ws.views = [{ state: "frozen", ySplit: 2, xSplit: 3 }];
  mkdirSync(path.dirname(outPath), { recursive: true });
  await wb.xlsx.writeFile(outPath);
}

async function main() {
  const args = process.argv.slice(2);
  let targetUsername = "lephuong2026";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--username" && args[i + 1]) targetUsername = args[++i];
  }

  if (!existsSync(OFFICIAL_WORKBOOK)) {
    throw new Error(`Không tìm thấy file Excel chính thức: ${OFFICIAL_WORKBOOK}`);
  }

  await connectDb();
  try {
    const db = mongoose.connection.db!;
    const user =
      cleanDoc(await UserModel.findOne({ username: targetUsername }).lean()) ??
      cleanDoc(await UserModel.findOne({ role: "teacher" }).lean()) ??
      cleanDoc(await UserModel.findOne({}).lean());
    if (!user) {
      throw new Error(
        "Không tìm thấy tài khoản nào trong MongoDB. Hãy chạy npm run db:restore hoặc tạo tài khoản trước.",
      );
    }

    console.log(`=== Reset dữ liệu lớp cũ cho tài khoản: ${user.username} (${user.id}) ===`);

    // 1. Delete all old class/score/OCR/asset/email data while preserving users & sessions
    const collectionsToClear = [
      "classes",
      "students",
      "score_cells",
      "pages",
      "page_variants",
      "ocr_revisions",
      "observations",
      "reviews",
      "jobs",
      "import_batches",
      "email_logs",
      "activities",
      "assets",
      "ocr_report_runs",
    ];
    for (const name of collectionsToClear) {
      const exists = (await db.listCollections({ name }).toArray()).length > 0;
      if (!exists) continue;
      const res = await db.collection(name).deleteMany({});
      console.log(`  - Đã xóa ${res.deletedCount} bản ghi cũ trong ${name}`);
    }
    // Drop orphaned class_versions collection completely
    if ((await db.listCollections({ name: "class_versions" }).toArray()).length > 0) {
      await db.dropCollection("class_versions");
      console.log("  - Đã xóa bỏ hoàn toàn collection thừa class_versions");
    }

    // 2. Clean stale uploaded/derived storage files (never touch models/, ignore Windows locked handles)
    for (const sub of ["uploads", "derived"]) {
      const dir = path.join(storage, sub);
      if (existsSync(dir)) {
        for (const entry of readdirSync(dir)) {
          try {
            rmSync(path.join(dir, entry), { recursive: true, force: true });
          } catch {
            // Skip any file locked by OS/antivirus on Windows
          }
        }
      }
      mkdirSync(dir, { recursive: true });
    }
    console.log("  - Đã dọn sạch tệp tạm trong backend/storage/{uploads,derived}");

    // 3. Parse official workbook & keep ONLY the 3 classes that have photos
    const rawBuf = await readFile(OFFICIAL_WORKBOOK);
    const asset = await saveAsset(
      user.id,
      path.basename(OFFICIAL_WORKBOOK),
      rawBuf,
    );
    const parsedSheets = await parseWorkbook(asset, "Sổ điểm chính thức HK1");
    const bySheetName = new Map(parsedSheets.map((s) => [s.name, s]));

    // Refresh backend/data/Mẫu import web (best-effort cleanup for Windows)
    if (existsSync(SAMPLE_IMPORT_DIR)) {
      for (const entry of readdirSync(SAMPLE_IMPORT_DIR)) {
        try {
          rmSync(path.join(SAMPLE_IMPORT_DIR, entry), { recursive: true, force: true });
        } catch {
          // ignore locked folder
        }
      }
    }
    mkdirSync(SAMPLE_IMPORT_DIR, { recursive: true });

    let totalStudents = 0;
    let totalCells = 0;

    for (const spec of OFFICIAL_PHOTO_CLASSES) {
      const sheet = bySheetName.get(spec.sheetName);
      if (!sheet) {
        throw new Error(`Không tìm thấy sheet "${spec.sheetName}" trong file Excel chính thức.`);
      }

      // Write blank-score official Excel + photos into Mẫu import web/<folderName>
      const sampleFolder = path.join(SAMPLE_IMPORT_DIR, spec.folderName);
      mkdirSync(sampleFolder, { recursive: true });
      const sampleExcelPath = path.join(sampleFolder, spec.excelFilename);
      await generateBlankOfficialExcel(sheet, sampleExcelPath);
      for (const photo of spec.photos) {
        const src = path.join(OFFICIAL_DIR, photo);
        if (existsSync(src)) {
          copyFileSync(src, path.join(sampleFolder, photo));
        }
      }

      // Save the blank official Excel as the class's workbook asset so exports & structure match 100%
      const blankAsset = await saveAsset(
        user.id,
        spec.excelFilename,
        await readFile(sampleExcelPath),
      );
      const [blankSheet] = await parseWorkbook(blankAsset, "Sổ điểm chính thức HK1");

      const importKey = createHash("sha256")
        .update(`official:${spec.sheetName}`)
        .digest("hex");

      const cls = cleanDoc(
        await ClassModel.create({
          ownerId: user.id,
          importKey,
          name: blankSheet.className,
          subject: blankSheet.subject || "Toán",
          term: blankSheet.term || "HỌC KỲ I",
          description: "Sổ điểm chính thức HK1 (trống điểm, sẵn sàng nhập điểm OCR)",
          templateType: blankSheet.templateType,
          sourceGroup: "Sổ điểm chính thức HK1",
          sourceWorkbookName: spec.excelFilename,
          identifierLabel: blankSheet.identifierLabel,
          workbookId: blankAsset.id,
          sheetName: blankSheet.name,
          identifierColumn: blankSheet.identifierColumn,
          columns: blankSheet.columns,
          excelColumns: blankSheet.excelColumns,
          columnsJson: JSON.stringify(blankSheet.columns),
        }),
      )!;

      const studentDocs: any[] = [];
      const cellDocs: any[] = [];
      for (const row of blankSheet.rows) {
        const studentId = randomUUID();
        studentDocs.push({
          _id: studentId,
          classId: cls.id,
          externalId: row.externalId,
          name: row.name,
          homeroom: row.homeroom || blankSheet.className.replace(/^Lớp\s+/i, "").replace(/\s*-\s*.*$/, ""),
          birthDate: row.birthDate,
          sheetCount: row.sheetCount,
          ordinal: row.ordinal,
          extraFields: { ...row.extraFields, Email: String(row.extraFields?.Email ?? "") },
        });
        // All score cells initialized BLANK (expectedValue = null, finalGrade = null) for Nhập điểm!
        for (const col of blankSheet.columns) {
          cellDocs.push({
            _id: randomUUID(),
            classId: cls.id,
            studentId,
            columnKey: col.key,
            columnRole: col.role ?? null,
            expectedValue: null,
            expectedAddress: row.values[col.key]?.address ?? null,
            finalGrade: null,
          });
        }
      }
      if (studentDocs.length) await StudentModel.insertMany(studentDocs);
      if (cellDocs.length) await ScoreCellModel.insertMany(cellDocs);

      totalStudents += studentDocs.length;
      totalCells += cellDocs.length;
      console.log(
        `  + Đã nạp lớp "${cls.name}" (${studentDocs.length} HS, ${blankSheet.columns.length} cột điểm trống, có cột Email mặc định)`,
      );
    }

    await ActivityModel.create({
      ownerId: user.id,
      text: `Đã reset dữ liệu cũ và nạp ${OFFICIAL_PHOTO_CLASSES.length} lớp chính thức (${totalStudents} học sinh, điểm trống sẵn sàng nhập điểm).`,
    });

    console.log(
      `\nHoàn tất! Đã nạp ${OFFICIAL_PHOTO_CLASSES.length} lớp chính thức (${totalStudents} HS, ${totalCells} ô điểm trống) và làm mới thư mục Mẫu import web.`,
    );
  } finally {
    await disconnectDb();
  }
}

main().catch((err) => {
  console.error("Lỗi reset dữ liệu chính thức:", err);
  process.exit(1);
});
