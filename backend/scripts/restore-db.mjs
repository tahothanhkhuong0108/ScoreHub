import "dotenv/config";
import mongoose from "mongoose";
import { EJSON } from "bson";
import { readFileSync, existsSync, cpSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const backendRoot = fileURLToPath(new URL("../", import.meta.url));
const backupDir = path.join(backendRoot, "db-backup");
const dumpPath = path.join(backupDir, "scorehub-db.ejson");
const filesBackupDir = path.join(backupDir, "files");
const storageRoot = process.env.SCOREHUB_STORAGE
  ? path.resolve(process.env.SCOREHUB_STORAGE)
  : path.join(backendRoot, "storage");

const mongoUri =
  process.env.SCOREHUB_MONGODB_URI ||
  process.env.MONGODB_URI ||
  "mongodb://127.0.0.1:27017/scorehub";

export async function restoreDb({ ifEmpty = false } = {}) {
  if (!existsSync(dumpPath)) {
    if (!ifEmpty) {
      throw new Error(`Không tìm thấy file backup: ${dumpPath}`);
    }
    return false;
  }

  await mongoose.connect(mongoUri);
  try {
    const db = mongoose.connection.db;
    if (!db) throw new Error("Không kết nối được MongoDB.");

    if (ifEmpty) {
      const existingUsers = await db.collection("users").countDocuments();
      if (existingUsers > 0) {
        return false;
      }
      console.log("ScoreHub: phát hiện MongoDB trống, đang tự động khôi phục dữ liệu mẫu & 2 tài khoản...");
    }

    const dump = EJSON.parse(readFileSync(dumpPath, "utf8"));
    const collections = dump.collections || {};
    let totalRestored = 0;

    for (const [name, docs] of Object.entries(collections)) {
      const col = db.collection(name);
      await col.deleteMany({});
      if (Array.isArray(docs) && docs.length > 0) {
        await col.insertMany(docs, { ordered: false });
        totalRestored += docs.length;
      }
      if (!ifEmpty) {
        console.log(`  - ${name}: ${Array.isArray(docs) ? docs.length : 0} documents`);
      }
    }
    if ((await db.listCollections({ name: "class_versions" }).toArray()).length > 0) {
      await db.dropCollection("class_versions").catch(() => {});
    }

    if (existsSync(filesBackupDir)) {
      mkdirSync(storageRoot, { recursive: true });
      cpSync(filesBackupDir, storageRoot, { recursive: true, force: true });
    }

    console.log(
      `ScoreHub: đã khôi phục xong ${Object.keys(collections).length} collections (${totalRestored} documents) và tệp storage.`,
    );
    return true;
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ifEmpty = process.argv.includes("--if-empty");
  restoreDb({ ifEmpty }).catch((err) => {
    console.error("Lỗi khôi phục MongoDB:", err);
    process.exit(1);
  });
}
