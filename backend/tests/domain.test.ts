import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeGrade,
  normalizeIdentifier,
  pickHighestGrade,
  statusFor,
} from "../src/domain";
import { readGradeWithGemini } from "../src/gemini";
test("exact decimals, zero, identifiers and invalid scores", () => {
  for (const [input, expected] of [
    ["7,50", "7.5"],
    ["9.125", "9.125"],
    ["0.452", "0.452"],
    ["0", "0"],
    ["10.000", "10"],
  ] as const)
    assert.equal(normalizeGrade(input), expected);
  for (const input of ["10.01", "-1", "8/5", "85", "", "NaN", "0x08"])
    assert.equal(normalizeGrade(input), null);
  assert.equal(normalizeIdentifier("3.12023001E8"), "312023001");
  assert.equal(normalizeIdentifier(" 25cntt001 "), "25CNTT001");
  assert.equal(normalizeIdentifier("00123"), "00123");
  // Qualitative letter grades (Đ / CĐ) & multi-score max rule
  assert.equal(normalizeGrade("Đ"), "Đ");
  assert.equal(normalizeGrade("đ"), "Đ");
  assert.equal(normalizeGrade("CĐ"), "CĐ");
  assert.equal(normalizeGrade("cd"), "CĐ");
  assert.equal(pickHighestGrade("4,2 7,5"), "7.5");
  assert.equal(pickHighestGrade("5.0 / 5.5"), "5.5");
  assert.equal(pickHighestGrade("8.0 6.5"), "8");
  assert.equal(pickHighestGrade("Đ"), "Đ");
});
test("comparison colors are independent of review state", () => {
  assert.equal(
    statusFor("7.5", { value: "7.5", confidence: 0.99 }, undefined, 0.9),
    "matched",
  );
  assert.equal(
    statusFor("7.5", { value: "7.4", confidence: 0.99 }, undefined, 0.9),
    "mismatched",
  );
  assert.equal(
    statusFor("7.5", { value: "7.5", confidence: 0.89 }, undefined, 0.9),
    "review",
  );
  assert.equal(
    statusFor("8", { value: "9", confidence: 0.7 }, undefined, 0.9),
    "mismatched",
  );
  assert.equal(statusFor("7.5", undefined, undefined, 0.9), "pending");
  assert.equal(
    statusFor(
      "7.5",
      { value: "7.4", confidence: 0.3 },
      { confirmedValue: "7.4" },
      0.9,
    ),
    "mismatched",
  );
  assert.equal(
    statusFor(null, undefined, { confirmedValue: null }, 0.9),
    "empty",
  );
  assert.equal(
    statusFor(null, { value: "7", confidence: 0.99 }, undefined, 0.9),
    "review",
  );
  assert.equal(
    statusFor("0", { value: "0", confidence: 0.99 }, undefined, 0.9),
    "matched",
  );
  assert.equal(
    statusFor(
      "7",
      { value: "7", confidence: 1 },
      { confirmedValue: "7" },
      0.9,
      true,
    ),
    "review",
  );
});
test("Gemini receives anonymous crop only and reports quota failure", async () => {
  let sent: any;
  const mock = (async (_url: any, options: any) => {
    sent = JSON.parse(options.body);
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"value":"7,50"}' }] } }],
      }),
    );
  }) as typeof fetch;
  assert.equal(
    await readGradeWithGemini(
      "test-key",
      Buffer.from("crop"),
      "image/png",
      mock,
    ),
    "7,50",
  );
  assert.ok(!JSON.stringify(sent).includes("expectedValue"));
  await assert.rejects(
    () =>
      readGradeWithGemini(
        "test-key",
        Buffer.from("crop"),
        "image/png",
        (async () => new Response("{}", { status: 429 })) as typeof fetch,
      ),
    /hết hạn mức/,
  );
});
