import "dotenv/config";
import mongoose from "mongoose";
import { EJSON } from "bson";
import { mkdirSync, writeFileSync, copyFileSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const backendRoot = fileURLToPath(new URL("../", import.meta.url));
const backupDir = path.join(backendRoot, "db-backup");
const filesBackupDir = path.join(backupDir, "files");
const storageRoot = process.env.SCOREHUB_STORAGE
  ? path.resolve(process.env.SCOREHUB_STORAGE)
  : path.join(backendRoot, "storage");

const mongoUri =
  process.env.SCOREHUB_MONGODB_URI ||
  process.env.MONGODB_URI ||
  "mongodb://127.0.0.1:27017/scorehub";

// Skip transient login sessions when exporting DB snapshot
const SKIP_COLLECTIONS = new Set(["sessions"]);

async function main() {
  await mongoose.connect(mongoUri);
  const db = mongoose.connection.db;
  if (!db) throw new Error("Không kết nối được MongoDB.");

  rmSync(backupDir, { recursive: true, force: true });
  mkdirSync(filesBackupDir, { recursive: true });

  const colInfos = await db.listCollections().toArray();
  const dump = {
    version: 1,
    exportedAt: new Date().toISOString(),
    database: db.databaseName,
    collections: {},
  };

  let totalDocs = 0;
  for (const info of colInfos) {
    if (info.type === "view" || SKIP_COLLECTIONS.has(info.name)) continue;
    let docs = await db.collection(info.name).find({}).toArray();
    if (info.name === "users") {
      // Never export personal SMTP credentials or private API keys into git backups
      docs = docs.map((u) => ({
        ...u,
        smtpEmail: null,
        smtpAppPassword: null,
        smtpSenderName: null,
        geminiKey: null,
      }));
    }
    dump.collections[info.name] = docs;
    totalDocs += docs.length;
    console.log(`  - ${info.name}: ${docs.length} documents`);
  }

  // Copy all physical files referenced by assets collection (Excel workbooks, images, etc.)
  const assets = dump.collections.assets || [];
  let copiedFiles = 0;
  for (const asset of assets) {
    const rel = String(asset.relativePath || "").replace(/\\/g, "/");
    if (!rel) continue;
    const src = path.join(storageRoot, rel);
    if (!existsSync(src)) continue;
    const dst = path.join(filesBackupDir, rel);
    mkdirSync(path.dirname(dst), { recursive: true });
    copyFileSync(src, dst);
    copiedFiles++;
  }

  const outFile = path.join(backupDir, "scorehub-db.ejson");
  writeFileSync(outFile, EJSON.stringify(dump, null, 2), "utf8");
  console.log(
    `\nĐã đóng gói ${Object.keys(dump.collections).length} collections (${totalDocs} documents) và ${copiedFiles} tệp storage vào backend/db-backup/.`,
  );
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error("Lỗi export MongoDB:", err);
  process.exit(1);
});
