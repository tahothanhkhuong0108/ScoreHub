import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));

function isPortOpen(port, host = "127.0.0.1", timeoutMs = 1200) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.once("timeout", () => done(false));
  });
}

async function ensureMongoRunning() {
  if (await isPortOpen(27017)) return true;
  if (process.platform === "win32") {
    console.log("ScoreHub: MongoDB chưa chạy, đang thử khởi động dịch vụ MongoDB…");
    spawnSync("net", ["start", "MongoDB"], { stdio: "ignore", windowsHide: true });
    for (let i = 0; i < 10; i++) {
      if (await isPortOpen(27017)) {
        console.log("ScoreHub: Đã khởi động dịch vụ MongoDB thành công.");
        return true;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  console.error(
    "ScoreHub: Không thể kết nối MongoDB tại 127.0.0.1:27017.\n" +
      "  → Hãy mở PowerShell bằng quyền Administrator và chạy: net start MongoDB\n" +
      "  → Sau đó chạy lại: npm start",
  );
  return false;
}

function findOllamaExe() {
  const candidates = [
    process.env.OLLAMA_EXE,
    "D:\\Ollama\\app\\ollama.exe",
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, "Programs", "Ollama", "ollama.exe")
      : "",
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  const probe = spawnSync(process.platform === "win32" ? "where" : "which", ["ollama"], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (probe.status === 0 && probe.stdout) {
    const first = probe.stdout.split(/\r?\n/).find((l) => l.trim());
    if (first) return first.trim();
  }
  return null;
}

async function fetchOllamaTags(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1500);
  try {
    const res = await fetch(`${url}/api/tags`, { signal: ctrl.signal });
    if (!res.ok) return null;
    const data = await res.json();
    return (data.models ?? []).map((m) => String(m.name || m.model || "").toLowerCase());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function ensureOllamaVision() {
  if (process.env.DISABLE_OLLAMA_VISION === "1") return;
  const ollamaUrl = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
  const targetModel = (process.env.OLLAMA_VISION_MODEL || "qwen2.5vl:3b").toLowerCase();
  let models = await fetchOllamaTags(ollamaUrl);
  if (!models) {
    const exe = findOllamaExe();
    if (!exe) {
      console.log("ScoreHub: Dùng OCR local Tầng 1 (chưa cài Ollama).");
      return;
    }
    const env = { ...process.env };
    if (!env.OLLAMA_MODELS && existsSync("D:\\Ollama\\models")) {
      env.OLLAMA_MODELS = "D:\\Ollama\\models";
    }
    console.log(`ScoreHub: Đang tự động khởi động AI Thị giác Ollama (${exe})…`);
    const child = spawn(exe, ["serve"], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env,
    });
    child.unref();
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 500));
      models = await fetchOllamaTags(ollamaUrl);
      if (models) break;
    }
  }
  if (!models) {
    console.log("ScoreHub: Chưa kết nối được Ollama — sẽ dùng OCR local Tầng 1.");
    return;
  }
  const hasModel = models.some(
    (n) => n === targetModel || n.startsWith(targetModel) || n.startsWith(`${targetModel.split(":")[0]}:`),
  );
  if (hasModel) {
    console.log(`ScoreHub: AI Thị giác Ollama (${targetModel}) đã sẵn sàng.`);
  } else {
    console.log(
      `ScoreHub: Ollama đã chạy nhưng chưa tải model ${targetModel} (chạy: ollama pull ${targetModel}) — tạm dùng OCR local Tầng 1.`,
    );
  }
}

const mongoOk = await ensureMongoRunning();
if (!mongoOk) {
  process.exit(1);
}
await ensureOllamaVision();

await import("./setup.mjs");
// Build on startup so npm start always uses the latest server source.
await import("./build-server.mjs");
const server = spawn(process.execPath, ["dist-server/index.mjs"], {
  stdio: "inherit",
  windowsHide: true,
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => server.kill(signal));
server.once("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
server.once("exit", (code) => {
  process.exitCode = code ?? 0;
});
