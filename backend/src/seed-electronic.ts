import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  ActivityModel,
  ClassModel,
  ScoreCellModel,
  StudentModel,
  UserModel,
  cleanDoc,
  cleanDocs,
  connectDb,
  disconnectDb,
  type UserDoc,
} from "./db";
import { root, saveAsset } from "./files";
import { parseWorkbook, type DraftSheet } from "./imports";

export interface SeedSummary {
  userId: string;
  email: string;
  username: string;
  classes: number;
  students: number;
  cells: number;
  details: Array<{
    group: string;
    name: string;
    templateType: string;
    columnCount: number;
    studentCount: number;
  }>;
}

export async function collectElectronicSheets(ownerId: string) {
  const dataDir = path.join(root, "data");
  const groups = await readdir(dataDir, { withFileTypes: true });
  const sheets: DraftSheet[] = [];

  for (const folder of groups) {
    if (!folder.isDirectory()) continue;
    const groupDir = path.join(dataDir, folder.name);
    const files = (await readdir(groupDir)).filter(
      (name) => !name.startsWith("~$") && /\.xlsx$/i.test(name),
    );
    const checked = files.filter((name) => /check/i.test(name));
    const selectedFiles = checked;

    for (const filename of selectedFiles) {
      const asset = await saveAsset(
        ownerId,
        filename,
        await readFile(path.join(groupDir, filename)),
      );
      const parsed = await parseWorkbook(asset, folder.name);
      sheets.push(...parsed);
    }
  }
  return sheets;
}

export async function seedElectronicForUser(
  user: UserDoc,
): Promise<SeedSummary> {
  const sheets = await collectElectronicSheets(user.id);
  let totalStudents = 0;
  let totalCells = 0;
  const details: SeedSummary["details"] = [];

  for (const sheet of sheets) {
    const importKey = createHash("sha256")
      .update(`${sheet.hash}:${sheet.name}`)
      .digest("hex");

    const existingClass = cleanDoc(
      await ClassModel.findOne({ ownerId: user.id, importKey }).lean(),
    );

    let classId: string;
    if (existingClass) {
      classId = existingClass.id;
      await ClassModel.updateOne(
        { _id: classId },
        {
          $set: {
            name: sheet.className,
            description: sheet.group,
            templateType: sheet.templateType,
            sourceGroup: sheet.group,
            sourceWorkbookName: sheet.workbookName,
            identifierLabel: sheet.identifierLabel,
            workbookId: sheet.workbookId,
            sheetName: sheet.name,
            identifierColumn: sheet.identifierColumn,
            columns: sheet.columns,
            columnsJson: JSON.stringify(sheet.columns),
          },
        },
      );
    } else {
      const created = cleanDoc(
        await ClassModel.create({
          ownerId: user.id,
          importKey,
          name: sheet.className,
          description: sheet.group,
          templateType: sheet.templateType,
          sourceGroup: sheet.group,
          sourceWorkbookName: sheet.workbookName,
          identifierLabel: sheet.identifierLabel,
          workbookId: sheet.workbookId,
          sheetName: sheet.name,
          identifierColumn: sheet.identifierColumn,
          columns: sheet.columns,
          columnsJson: JSON.stringify(sheet.columns),
        }),
      )!;
      classId = created.id;
    }

    const existingStudents = cleanDocs(
      await StudentModel.find({ classId }).lean(),
    );
    const studentByExtId = new Map(
      existingStudents.map((s) => [s.externalId, s]),
    );

    const studentOps: any[] = [];
    const cellOps: any[] = [];
    const sheetStudentCount = sheet.rows.length;

    for (const row of sheet.rows) {
      const existingStudent = studentByExtId.get(row.externalId);
      const studentId = existingStudent?.id ?? randomUUID();

      studentOps.push({
        updateOne: {
          filter: { classId, externalId: row.externalId },
          update: {
            $set: {
              name: row.name,
              homeroom: row.homeroom,
              birthDate: row.birthDate,
              sheetCount: row.sheetCount,
              ordinal: row.ordinal,
              extraFields: row.extraFields,
            },
            $setOnInsert: {
              _id: studentId,
              classId,
              externalId: row.externalId,
            },
          },
          upsert: true,
        },
      });

      for (const col of sheet.columns) {
        cellOps.push({
          updateOne: {
            filter: { studentId, columnKey: col.key },
            update: {
              $set: {
                classId,
                columnRole: col.role ?? null,
                expectedValue: row.values[col.key]?.value ?? null,
                expectedAddress: row.values[col.key]?.address ?? null,
              },
              $setOnInsert: {
                _id: randomUUID(),
                studentId,
                columnKey: col.key,
                finalGrade: null,
              },
            },
            upsert: true,
          },
        });
      }
    }

    if (studentOps.length) await StudentModel.bulkWrite(studentOps);
    if (cellOps.length) await ScoreCellModel.bulkWrite(cellOps);

    totalStudents += sheetStudentCount;
    totalCells += cellOps.length;
    details.push({
      group: sheet.group,
      name: sheet.className,
      templateType: sheet.templateType,
      columnCount: sheet.columns.length,
      studentCount: sheetStudentCount,
    });
  }

  await ActivityModel.create({
    ownerId: user.id,
    text: `Đã nạp ${sheets.length} lớp dữ liệu điện tử (${totalStudents} SV/HS) từ Excel.`,
  });

  return {
    userId: user.id,
    email: user.email,
    username: user.username,
    classes: sheets.length,
    students: totalStudents,
    cells: totalCells,
    details,
  };
}

function parseCliArgs(argv: string[]) {
  const args: { email?: string; username?: string; allUsers?: boolean } = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--email" && argv[i + 1]) args.email = argv[++i].toLowerCase();
    else if (token === "--username" && argv[i + 1]) args.username = argv[++i];
    else if (token === "--all-users") args.allUsers = true;
  }
  return args;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  await connectDb();
  try {
    let users: UserDoc[];
    if (opts.email) {
      users = cleanDocs(
        await UserModel.find({ email: opts.email }).lean(),
      ) as UserDoc[];
    } else if (opts.username) {
      users = cleanDocs(
        await UserModel.find({ username: opts.username }).lean(),
      ) as UserDoc[];
    } else {
      users = cleanDocs(await UserModel.find({}).lean()) as UserDoc[];
    }

    if (!users.length) {
      console.error(
        "Không tìm thấy tài khoản nào trong MongoDB. Hãy đăng ký tài khoản trên web trước hoặc truyền --email / --username hợp lệ.",
      );
      process.exitCode = 1;
      return;
    }

    for (const user of users) {
      const summary = await seedElectronicForUser(user);
      console.log(
        `\n[MongoDB Seed] Tài khoản: ${summary.username} (${summary.email})`,
      );
      console.log(
        `  Tổng cộng: ${summary.classes} lớp | ${summary.students} SV/HS | ${summary.cells} ô điểm điện tử`,
      );
      for (const item of summary.details) {
        console.log(
          `  - [${item.group}] ${item.name} | mẫu=${item.templateType} | ${item.columnCount} cột điểm | ${item.studentCount} SV/HS`,
        );
      }
    }
  } finally {
    await disconnectDb();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  await main();
}
