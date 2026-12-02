import "dotenv/config";
import mongoose from "mongoose";
import { connectDb, disconnectDb, UserModel, SessionModel } from "./db";
import { passwordHash } from "./auth";

const collections = [
  "classes", "class_versions", "students", "score_cells", "pages", "page_variants",
  "observations", "ocr_revisions", "reviews", "jobs", "activities", "import_batches",
  "ocr_report_runs",
];

async function reset() {
  const password = process.env.SCOREHUB_RESET_PASSWORD;
  const teacherUsername = process.env.SCOREHUB_TEACHER_USERNAME;
  const teacherName = process.env.SCOREHUB_TEACHER_NAME || "Giáo viên";
  if (!password || !teacherUsername || !process.argv.includes("--reset-scorehub"))
    throw new Error("Cần --reset-scorehub, SCOREHUB_TEACHER_USERNAME và SCOREHUB_RESET_PASSWORD.");
  await connectDb();
  const database = mongoose.connection.db!;
  if (database.databaseName !== "scorehub") throw new Error("Sai cơ sở dữ liệu.");
  const teachers = await UserModel.find({ username: teacherUsername });
  if (teachers.length !== 1) throw new Error("Không xác định được tài khoản giáo viên duy nhất.");
  const teacher = teachers[0];
  const workspaceId = teacher._id;
  await UserModel.updateOne({ _id: workspaceId }, { $set: {
    username: teacherUsername, email: teacherUsername, name: teacherName,
    role: "teacher", workspaceId, disabled: false, passwordHash: passwordHash(password),
  } });
  await UserModel.updateOne({ username: "admin" }, { $set: {
    email: "admin", name: "Quản trị viên", role: "admin",
    workspaceId, disabled: false, passwordHash: passwordHash(password),
  } }, { upsert: true });
  await SessionModel.deleteMany({
    userId: { $nin: [workspaceId, (await UserModel.findOne({ username: "admin" }).lean())?._id] },
  });
  await UserModel.deleteMany({ username: { $nin: ["admin", teacherUsername] } });
  for (const name of collections) {
    await database.collection(name).deleteMany({});
    if (await database.collection(name).countDocuments()) throw new Error(name);
  }
  console.log("Đã kiểm tra 13 collection đều trống.");
}
try { await reset(); } finally { await disconnectDb(); }
