export class ProviderError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function readGradeWithGemini(
  key: string,
  image: Buffer,
  mime: string,
  fetcher: typeof fetch = fetch,
) {
  const response = await fetcher(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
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
      }),
    },
  );
  if (!response.ok)
    throw new ProviderError(
      response.status === 429
        ? "Gemini đã hết hạn mức. Kết quả local vẫn được giữ; hãy thử lại sau."
        : response.status === 401 || response.status === 403
          ? "API key chưa hợp lệ hoặc chưa được cấp quyền truy cập model."
          : "Gemini đang không khả dụng. Hãy thử lại sau.",
      response.status,
    );
  const body = (await response.json()) as any;
  const text = body.candidates?.[0]?.content?.parts
    ?.filter((p: any) => p.text)
    .map((p: any) => p.text)
    .join("");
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
