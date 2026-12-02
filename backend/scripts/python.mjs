import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
const local = path.resolve(
  "python-worker/.venv",
  process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
);
const executable =
  process.env.PYTHON_PATH || (existsSync(local) ? local : "python");
const temporary = path.resolve("storage/tmp");
mkdirSync(temporary, { recursive: true });
const result = spawnSync(executable, ["-X", "utf8", ...process.argv.slice(2)], {
  stdio: "inherit",
  windowsHide: true,
  env: { ...process.env, PYTHONUTF8: "1", TEMP: temporary, TMP: temporary },
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
