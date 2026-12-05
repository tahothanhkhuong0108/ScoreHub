import fs from "node:fs";
import path from "node:path";
import type { ReportScan, ReportCell } from "./report-data";
import { pickHighestGrade } from "./domain";

export class ProviderError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export class InvalidGradebookImageError extends Error {
  public status = 422;
  constructor(message: string) {
    super(message);
    this.name = "InvalidGradebookImageError";
  }
}

export const GEMINI_MODELS = [
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
] as const;

export const GEMINI_PRIMARY_MODEL = GEMINI_MODELS[0];

const THINKING_BUDGET_MODELS = new Set<string>([
  "gemini-3.6-flash",
  "gemini-3.5-flash",
]);

function mimeFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  return "image/jpeg";
}

async function callGeminiWithFallback(
  key: string,
  payload: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
  timeoutMs = 60_000,
): Promise<{ text: string; model: string }> {
  let lastStatus = 502;
  let lastMessage = "Gemini đang không khả dụng. Hãy thử lại sau.";
  for (const model of GEMINI_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let response: Response;
      const modelPayload =
        THINKING_BUDGET_MODELS.has(model) &&
        payload.generationConfig &&
        typeof payload.generationConfig === "object"
          ? {
              ...payload,
              generationConfig: {
                ...(payload.generationConfig as Record<string, unknown>),
                thinkingConfig: { thinkingBudget: 0 },
              },
            }
          : payload;
      try {
        response = await fetcher(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": key,
            },
            signal: AbortSignal.timeout(timeoutMs),
            body: JSON.stringify(modelPayload),
          },
        );
      } catch (err: any) {
        lastStatus = 504;
        lastMessage = err?.message || "Hết thời gian kết nối Gemini.";
        break;
      }

      if (response.ok) {
        const body = (await response.json()) as any;
        const text =
          body.candidates?.[0]?.content?.parts
            ?.filter((p: any) => p.text)
            .map((p: any) => p.text)
            .join("") ?? "";
        return { text, model };
      }

      lastStatus = response.status;
      if (response.status === 401 || response.status === 403) {
        throw new ProviderError(
          "API key chưa hợp lệ hoặc chưa được cấp quyền truy cập model.",
          response.status,
        );
      }
      if (response.status === 429) {
        lastMessage =
          "Gemini đã hết hạn mức. Hệ thống sẽ chuyển về OCR local hoặc bạn có thể thử lại sau.";
        // Try next model in fallback chain in case quota is per-model
        break;
      }
      if (response.status === 503 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 1200));
        continue;
      }
      // 404 (model unavailable) or persistent 503 -> try next model
      break;
    }
  }
  throw new ProviderError(lastMessage, lastStatus);
}

export async function testGeminiConnection(
  key: string,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: true; model: string; message: string }> {
  let lastStatus = 502;
  for (const model of GEMINI_MODELS) {
    const response = await fetcher(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}`,
      {
        headers: { "x-goog-api-key": key },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (response.ok) {
      return {
        ok: true,
        model,
        message: `Kết nối Gemini thành công (${model}).`,
      };
    }
    lastStatus = response.status;
    if (response.status === 401 || response.status === 403) {
      throw new ProviderError("API key chưa hợp lệ hoặc chưa được cấp quyền.", response.status);
    }
  }
  throw new ProviderError(
    lastStatus === 429
      ? "Gemini đang giới hạn truy cập."
      : "API key chưa truy cập được model.",
    lastStatus,
  );
}

export async function readGradeWithGemini(
  key: string,
  image: Buffer,
  mime: string,
  fetcher: typeof fetch = fetch,
) {
  const { text } = await callGeminiWithFallback(
    key,
    {
      contents: [
        {
          parts: [
            {
              text: 'Transcribe the handwritten numeric grade in this isolated score cell. Preserve every decimal digit and decimal punctuation. Do not infer, calculate, or repair a number. Return null if blank, crossed out, or ambiguous. JSON only: {"value": string or null}.',
            },
            {
              inlineData: { mimeType: mime, data: image.toString("base64") },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 256,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: { value: { type: "STRING", nullable: true } },
          required: ["value"],
        },
      },
    },
    fetcher,
    30_000,
  );
  try {
    const parsed = JSON.parse(text);
    if (parsed.value !== null && typeof parsed.value !== "string")
      throw new Error();
    return parsed.value as string | null;
  } catch {
    throw new ProviderError(
      "Gemini chưa trả về điểm hợp lệ. Giữ ô này để kiểm duyệt.",
      502,
    );
  }
}

const SCORE_KEY_META: Record<string, { role: string; label: string }> = {
  tx1: { role: "score:regular:1", label: "ĐĐGtx 1" },
  tx2: { role: "score:regular:2", label: "ĐĐGtx 2" },
  tx3: { role: "score:regular:3", label: "ĐĐGtx 3" },
  tx4: { role: "score:regular:4", label: "ĐĐGtx 4" },
  gk: { role: "score:midterm", label: "ĐĐG gk" },
  ck: { role: "score:final", label: "ĐĐG ck" },
  tb: { role: "score:average", label: "ĐTB mhk" },
  tb1: { role: "score:average:1", label: "ĐTB mhkI" },
  tb2: { role: "score:average:2", label: "ĐTB mhkII" },
  tbcn: { role: "score:average:year", label: "ĐTB mcn" },
  d1: { role: "score:number:1", label: "Điểm 1" },
  d2: { role: "score:number:2", label: "Điểm 2" },
  qt1: { role: "score:component:1", label: "Điểm QT 1" },
  qt2: { role: "score:component:2", label: "Điểm QT 2" },
  thi: { role: "score:exam", label: "Điểm thi" },
};

const TABLE_PROMPT = `Extract all student score rows from this Vietnamese gradebook photo. No bounding boxes, no coordinates, no explanations.

If the image is NOT a student gradebook/score table, or is too blurry/unreadable to read scores, return ONLY:
{"isGradebook":false,"reason":"Ảnh không phải bảng điểm hoặc quá mờ không đọc được."}

Score column keys:
- "tx1","tx2","tx3","tx4" = ĐĐGtx 1..4
- "gk" = ĐĐG gk, "ck" = ĐĐG ck, "tb" = ĐTB mhk, "tb1"/"tb2"/"tbcn" = HK1/HK2/CN
- "qt1","qt2","thi" = university grades, "d1","d2" = compact 2-column grades

Rules:
- Crossed-out blue/black + corrected RED ink -> output ONLY the RED score.
- CRITICAL: If a single cell has TWO handwritten scores written side-by-side (e.g. "5,0 5,5" or "3,5 5,5" or "7 9"), transcribe BOTH numbers separated by a space (e.g. "5.0 5.5" or "3.5 5.5") — NEVER drop the second number.
- Use "." for decimals (e.g. "8.5"). Do NOT invent averages.
- Keep exact horizontal row alignment with STT and name.
- To save tokens: OMIT blank score keys from "scores", and OMIT "studentId" if not printed on the sheet.

Strict JSON:
{"isGradebook":true,"columns":["tx1","tx2","gk"],"rows":[{"stt":1,"name":"Nguyễn Văn A","scores":{"tx1":"5.0 5.5","gk":"7.5"}}]}`;

const EMPTY_POLY: [number, number][] = [
  [0, 0],
  [0, 0],
  [0, 0],
  [0, 0],
];

export async function readTableWithGemini(
  key: string,
  imagePath: string,
  fetcher: typeof fetch = fetch,
): Promise<{ scan: ReportScan; model: string }> {
  const image = fs.readFileSync(imagePath);
  const mime = mimeFromPath(imagePath);
  const { text, model } = await callGeminiWithFallback(
    key,
    {
      contents: [
        {
          parts: [
            { text: TABLE_PROMPT },
            { inlineData: { mimeType: mime, data: image.toString("base64") } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 16384,
        responseMimeType: "application/json",
        mediaResolution: "MEDIA_RESOLUTION_HIGH",
      },
    },
    fetcher,
    90_000,
  );

  let parsed: {
    isGradebook?: boolean;
    reason?: string;
    columns?: string[];
    rows?: Array<{
      stt?: number | string | null;
      studentId?: string | null;
      name?: string | null;
      scores?: Record<string, string | number | null>;
    }>;
  };
  try {
    const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    parsed = JSON.parse(cleaned);
  } catch {
    throw new ProviderError("Dữ liệu nhận dạng bảng điểm không hợp lệ.", 502);
  }

  if (parsed.isGradebook === false) {
    throw new InvalidGradebookImageError(
      parsed.reason?.trim() ||
        "Ảnh tải lên không phải bảng điểm hoặc quá mờ không thể nhận dạng.",
    );
  }

  const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];
  if (!rawRows.length) {
    throw new InvalidGradebookImageError(
      "Không tìm thấy bảng điểm hợp lệ trên ảnh. Hãy kiểm tra lại ảnh gốc.",
    );
  }

  const detectedKeys: string[] = [];
  const addKey = (k: string) => {
    const nk = k.trim().toLowerCase();
    if (SCORE_KEY_META[nk] && !detectedKeys.includes(nk)) detectedKeys.push(nk);
  };
  for (const k of parsed.columns ?? []) addKey(String(k));
  for (const r of rawRows) {
    if (r.scores && typeof r.scores === "object") {
      for (const k of Object.keys(r.scores)) addKey(k);
    }
  }
  if (!detectedKeys.length) {
    throw new InvalidGradebookImageError(
      "Không tìm thấy cột điểm nào trên ảnh. Hãy kiểm tra lại ảnh gốc.",
    );
  }

  const hasStudentId = rawRows.some((r) => String(r.studentId ?? "").trim().length > 0);
  const columns: ReportScan["columns"] = [
    { role: "ordinal", label: "Số TT" },
    ...(hasStudentId ? [{ role: "studentId", label: "Mã học sinh" }] : []),
    { role: "studentName", label: "Họ và tên" },
    ...detectedKeys.map((k) => SCORE_KEY_META[k]),
  ];

  const rows: ReportCell[][] = [];
  const rowPositions: number[] = [];

  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i];
    const sttStr = r.stt !== null && r.stt !== undefined ? String(r.stt).trim() : String(i + 1);
    const idStr = String(r.studentId ?? "").trim();
    const nameStr = String(r.name ?? "").trim();
    const cells: ReportCell[] = [
      { raw: sttStr, confidence: 0.99, polygon: EMPTY_POLY, blank: !sttStr },
      ...(hasStudentId
        ? [{ raw: idStr, confidence: idStr ? 0.99 : 0, polygon: EMPTY_POLY, blank: !idStr }]
        : []),
      { raw: nameStr, confidence: nameStr ? 0.99 : 0, polygon: EMPTY_POLY, blank: !nameStr },
      ...detectedKeys.map((k): ReportCell => {
        const val = r.scores?.[k];
        const rawText =
          val === null || val === undefined
            ? ""
            : String(val).trim().replace(/,/g, ".");
        const isBlank = !rawText || rawText.toLowerCase() === "null";
        // Deterministically pick the highest valid grade when a cell contains 2 scores side-by-side (e.g. "5.0 5.5" -> "5.5")
        const resolved = isBlank ? "" : (pickHighestGrade(rawText) ?? rawText);
        return {
          raw: resolved,
          confidence: isBlank ? 0 : 0.98,
          polygon: EMPTY_POLY,
          blank: isBlank,
        };
      }),
    ];
    rows.push(cells);
    rowPositions.push(i);
  }

  return {
    model,
    scan: {
      columns,
      rows,
      rowPositions,
      warnings: [],
    },
  };
}
