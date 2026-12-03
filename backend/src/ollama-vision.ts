import { readFile } from "node:fs/promises";
import { JobModel } from "./db";
import { pickHighestGrade } from "./domain";
import type { ReportScan } from "./report-data";

export interface VisionSheetCell {
  index: number;
  rowIdx: number;
  colIdx: number;
  colLabel: string;
  stage1Raw: string;
  stage1Conf: number;
}

export interface VisionSheet {
  path: string;
  cells: VisionSheetCell[];
}

export type ReportScanWithVision = ReportScan & {
  rowCrops?: Record<string, string>;
  visionSheet?: VisionSheet;
};

const OLLAMA_URL = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
const OLLAMA_MODEL = process.env.OLLAMA_VISION_MODEL || "qwen2.5vl:3b";

export async function checkOllamaVisionStatus(): Promise<{
  available: boolean;
  model: string;
  url: string;
}> {
  if (process.env.DISABLE_OLLAMA_VISION === "1") {
    return { available: false, model: OLLAMA_MODEL, url: OLLAMA_URL };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1800);
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: ctrl.signal });
    if (!res.ok) return { available: false, model: OLLAMA_MODEL, url: OLLAMA_URL };
    const data = (await res.json()) as { models?: Array<{ name?: string; model?: string }> };
    const names = (data.models ?? []).map((m) => String(m.name || m.model || "").toLowerCase());
    const target = OLLAMA_MODEL.toLowerCase();
    const base = target.split(":")[0];
    const available = names.some((n) => n === target || n.startsWith(target) || n.startsWith(`${base}:`));
    return { available, model: OLLAMA_MODEL, url: OLLAMA_URL };
  } catch {
    return { available: false, model: OLLAMA_MODEL, url: OLLAMA_URL };
  } finally {
    clearTimeout(timer);
  }
}

export async function queryContactSheetCell(
  sheetB64: string,
  totalBoxes: number,
  boxIndex: number,
  timeoutMs = 25_000,
): Promise<{ ok: boolean; value: string | null; raw: string }> {
  // Keep prompt prefix 100% identical across all boxIndex calls so Ollama hits KV prompt cache (~0.5s/cell)!
  const prompt =
    `This image has ${totalBoxes} boxes labeled #1 to #${totalBoxes} with handwritten Vietnamese school scores ` +
    `(0-10, comma like 7,5 means 7.5, letter grade Đ or CĐ, if 2 scores in one box return ONLY the higher score, if blank return NONE). ` +
    `Reply ONLY the score in box #${boxIndex}:`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        stream: false,
        keep_alive: "10m",
        options: {
          temperature: 0,
          num_predict: 10,
        },
        messages: [
          {
            role: "user",
            content: prompt,
            images: [sheetB64],
          },
        ],
      }),
    });
    if (!res.ok) return { ok: false, value: null, raw: "" };
    const data = (await res.json()) as { message?: { content?: string } };
    const reply = String(data.message?.content ?? "").trim();
    if (!reply || /^(none|null|blank|empty|trống|-|—)$/i.test(reply)) {
      return { ok: true, value: null, raw: reply };
    }
    const parsed = pickHighestGrade(reply);
    return { ok: true, value: parsed, raw: reply };
  } catch {
    return { ok: false, value: null, raw: "" };
  } finally {
    clearTimeout(timer);
  }
}

export async function refineScanWithOllamaVision(
  scan: ReportScanWithVision,
  jobId: string,
  pageIndex = 0,
  totalPages = 1,
): Promise<{ used: boolean; checked: number; updatedCells: number; model: string }> {
  const sheet = scan.visionSheet;
  if (!sheet || !sheet.cells.length) {
    return { used: false, checked: 0, updatedCells: 0, model: OLLAMA_MODEL };
  }
  const status = await checkOllamaVisionStatus();
  if (!status.available) {
    return { used: false, checked: 0, updatedCells: 0, model: status.model };
  }

  const sheetB64 = (await readFile(sheet.path)).toString("base64");
  const total = sheet.cells.length;
  let updatedCells = 0;
  let checked = 0;

  await JobModel.updateOne(
    { _id: jobId },
    {
      $set: {
        progressPercent: Math.min(95, Math.round(((pageIndex + 0.30) / totalPages) * 100)),
        message: `AI Thị giác (${status.model}) đang phân tích ảnh lưới ${total} ô (lần đầu ~1 phút)…`,
      },
    },
  );

  for (let i = 0; i < total; i++) {
    if (i > 0 && i % 4 === 0) {
      const liveJob = await JobModel.findById(jobId).select("status").lean();
      if (liveJob?.status === "cancelled") break;
    }

    const vc = sheet.cells[i];
    const target = scan.rows[vc.rowIdx]?.[vc.colIdx];
    if (!target) continue;

    // First query encodes the contact sheet into Ollama's KV cache (~90s on CPU); subsequent queries hit cache (~0.55s/cell)!
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    if (i === 0) {
      let step = 0;
      heartbeat = setInterval(() => {
        step++;
        const frac = Math.min(0.49, 0.30 + step * 0.02);
        const pct = Math.min(92, Math.round(((pageIndex + frac) / totalPages) * 100));
        void JobModel.updateOne(
          { _id: jobId },
          {
            $set: {
              progressPercent: pct,
              message: `AI Thị giác (${status.model}) đang phân tích ảnh lưới ${total} ô (${pct}%)…`,
            },
          },
        );
      }, 6000);
    }
    const res = await queryContactSheetCell(sheetB64, total, vc.index, i === 0 ? 180_000 : 25_000).finally(() => {
      if (heartbeat) clearInterval(heartbeat);
    });
    checked++;
    if (res.ok) {
      const stage1Val = pickHighestGrade(target.raw);
      if (res.value === null) {
        target.raw = "";
        target.blank = true;
        target.confidence = 0.95;
        updatedCells++;
      } else if (res.value === stage1Val) {
        target.raw = res.value;
        target.blank = false;
        target.confidence = 0.98;
        updatedCells++;
      } else {
        target.raw = res.value;
        target.blank = false;
        target.confidence = 0.94;
        updatedCells++;
      }
    }

    if (i === 0 || (i + 1) % 2 === 0 || i + 1 === total) {
      const frac = 0.50 + 0.38 * ((i + 1) / total);
      const pct = Math.min(92, Math.round(((pageIndex + frac) / totalPages) * 100));
      await JobModel.updateOne(
        { _id: jobId },
        {
          $set: {
            progressPercent: pct,
            message: `AI Thị giác (${status.model}) đã đọc ${i + 1}/${total} ô (${pct}%)…`,
          },
        },
      );
    }
  }

  return { used: true, checked, updatedCells, model: status.model };
}
