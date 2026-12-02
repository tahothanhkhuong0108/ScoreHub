import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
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
