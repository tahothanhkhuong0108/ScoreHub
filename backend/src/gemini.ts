import fs from "node:fs";
import path from "node:path";
import type { ReportScan, ReportCell } from "./report-data";

export class ProviderError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export const GEMINI_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-2.5-flash-lite",
  "gemini-3.5-flash",
] as const;

export const GEMINI_PRIMARY_MODEL = GEMINI_MODELS[0];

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
            body: JSON.stringify(payload),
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

const TABLE_PROMPT = `You are reading a Vietnamese school/university gradebook (Sổ điểm) photo.
Extract EVERY student row visible in this table image accurately.

Rules:
1. Read the column headers and map each score column to one of these exact keys:
   - "tx1", "tx2", "tx3", "tx4" for ĐĐGtx 1..4 (Điểm đánh giá thường xuyên)
   - "gk" for ĐĐG gk (Điểm đánh giá giữa kỳ)
   - "ck" for ĐĐG ck (Điểm đánh giá cuối kỳ)
   - "tb" for ĐTB mhk / ĐTB (Điểm trung bình), or "tb1", "tb2", "tbcn" if HK1 / HK2 / Cả năm
   - "qt1", "qt2", "thi" for university component/exam grades
   - "d1", "d2" for compact 2-column score sheets
2. For each student row, output:
   - "stt": integer row number printed in the STT column (or sequential 1..N if not printed)
   - "studentId": printed student ID / Mã học sinh / MSSV string if present, else null
   - "name": student full name (Vietnamese)
   - "scores": object mapping ONLY the detected score column keys to the handwritten score string (e.g. "8", "9.5", "7.8", "Đ", "CĐ") or null if the cell is blank.
3. IMPORTANT for Vietnamese gradebooks:
   - If a cell has a crossed-out blue/black score AND a corrected RED ink score, ALWAYS output the corrected RED ink score.
   - If a cell has two valid scores written side by side (not crossed out), output the higher score (e.g. "9").
   - Use "." as decimal separator (e.g. "8.5", not "8,5").
   - Do NOT invent or calculate averages; if a column is empty/blank, return null for every cell in it.
   - Keep exact row alignment: verify each score is on the exact same horizontal line as its STT and student name.

Return STRICT JSON only:
{
  "columns": ["tx1", "tx2", "gk"],
  "rows": [
    {"stt": 1, "studentId": null, "name": "Nguyễn Văn A", "scores": {"tx1": "8.5", "tx2": null, "gk": "7.5"}}
  ]
}`;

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
        maxOutputTokens: 8192,
        responseMimeType: "application/json",
      },
    },
    fetcher,
    90_000,
  );

  let parsed: {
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
    throw new ProviderError("Gemini trả về dữ liệu bảng điểm không hợp lệ.", 502);
  }

  const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];
  if (!rawRows.length) {
    throw new ProviderError("Gemini chưa nhận diện được hàng học sinh nào trên ảnh.", 502);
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
    throw new ProviderError("Gemini không tìm thấy cột điểm nào trên ảnh.", 502);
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
        const raw =
          val === null || val === undefined
            ? ""
            : String(val).trim().replace(",", ".");
        const isBlank = !raw || raw.toLowerCase() === "null";
        return {
          raw: isBlank ? "" : raw,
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
