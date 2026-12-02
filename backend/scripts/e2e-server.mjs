import { mkdirSync } from "node:fs";
import path from "node:path";

const folder = path.resolve("storage/tests", `browser-${Date.now()}`);
mkdirSync(folder, { recursive: true });
process.env.SCOREHUB_OCR_RESULTS_DIR = path.join(folder, "ocr-results");
process.env.SCOREHUB_MONGODB_URI = `mongodb://127.0.0.1:27017/scorehub_e2e_${Date.now()}`;
process.env.PORT = "4173";

const { app, startServer, db, worker, stopReportWorker } = await import(
  "../dist-server/index.mjs"
);

async function cleanup() {
  worker.stop();
  stopReportWorker();
  await db.Class.db?.dropDatabase().catch(() => undefined);
  await db.$disconnect();
}

app.post("/__test/shutdown", (_req, res) => {
  res.json({ ok: true });
  setTimeout(() => {
    server.closeAllConnections();
    server.close();
    void cleanup().finally(() => process.exit(0));
  }, 150);
});

const server = await startServer(4173);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    server.close();
    void cleanup().finally(() => process.exit(0));
  });
