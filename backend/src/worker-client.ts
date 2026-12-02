import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { root, storage } from "./files";
export class WorkerClient {
  private process?: ChildProcessWithoutNullStreams;
  private pending = new Map<
    string,
    {
      resolve: (value: any) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private start() {
    if (this.process) return;
    const local = path.join(
      root,
      "python-worker",
      ".venv",
      process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
    );
    const executable =
      process.env.PYTHON_PATH || (existsSync(local) ? local : "python");
    const proc = spawn(
      executable,
      ["-u", path.join(root, "worker/worker.py")],
      {
        cwd: root,
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONUTF8: "1",
          OMP_NUM_THREADS: "2",
          OPENBLAS_NUM_THREADS: "2",
          SCOREHUB_MODELS: path.join(storage, "models"),
        },
      },
    );
    this.process = proc;
    createInterface({ input: proc.stdout }).on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      const pending = this.pending.get(message.id);
      if (!pending) return;
      if (message.event === "progress") return;
      clearTimeout(pending.timer);
      this.pending.delete(message.id);
      if (message.error !== undefined)
        pending.reject(new Error(message.error || "Lỗi nội bộ từ worker OCR."));
      else pending.resolve(message.result);
    });
    proc.stderr.on("data", () => {
      /* OCR libraries emit diagnostics here; never mix them into protocol or HTTP output. */
    });
    const stopped = () => {
      if (this.process !== proc) return;
      this.process = undefined;
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error("Worker OCR đã dừng. Có thể chạy lại tác vụ."));
      }
      this.pending.clear();
    };
    proc.on("error", stopped);
    proc.on("exit", stopped);
  }
  async request(
    payload: Record<string, unknown>,
    timeout = 15 * 60 * 1000,
  ): Promise<any> {
    this.start();
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Worker xử lý quá thời gian; hãy thử lại trang này."));
        if (payload.command !== "health") this.stop();
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.process!.stdin.write(
        JSON.stringify({ id, ...payload }) + "\n",
        (error) => {
          if (error) {
            clearTimeout(timer);
            this.pending.delete(id);
            reject(error);
          }
        },
      );
    });
  }
  stop() {
    const proc = this.process;
    if (proc) proc.kill();
  }
}
export const worker = new WorkerClient();
