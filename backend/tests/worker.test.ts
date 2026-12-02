import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { worker } from "../src/worker-client";
test(
  "persistent worker recovers after an interrupted request",
  { skip: !existsSync("python-worker/.venv/Scripts/python.exe") },
  async () => {
    try {
      const first = await worker.request({ command: "health" }, 10000);
      assert.ok(first.dependencies.opencv);
      const interrupted = worker.request(
        {
          command: "ocr",
          path: "data/BANGDIEM/form_1.1.jpg",
          outputDir: "storage/tests/interrupted",
          columns: [{ key: "c7", sourceColumn: 7 }],
          identifierColumn: 0,
        },
        15000,
      );
      worker.stop();
      await assert.rejects(interrupted, /đã dừng/);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const restarted = await worker.request({ command: "health" }, 10000);
      assert.equal(restarted.ready, true);
      assert.ok(restarted.cachedModels >= 2);
    } finally {
      worker.stop();
    }
  },
);
