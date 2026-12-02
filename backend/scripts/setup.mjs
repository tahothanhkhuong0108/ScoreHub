import { mkdirSync, copyFileSync, existsSync } from "node:fs";
import { restoreDb } from "./restore-db.mjs";

for (const dir of [
  "storage",
  "storage/files",
  "storage/models",
  "storage/derived",
  "storage/tmp",
])
  mkdirSync(dir, { recursive: true });
if (!existsSync(".env")) copyFileSync(".env.example", ".env");
try {
  await restoreDb({ ifEmpty: true });
} catch (err) {
  console.warn("ScoreHub: bỏ qua tự khôi phục DB (chưa bật MongoDB?):", err.message);
}
console.log("ScoreHub: thư mục dữ liệu và cấu hình MongoDB đã sẵn sàng.");
