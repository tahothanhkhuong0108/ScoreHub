import { Decimal } from "decimal.js";
import reportRoles from "../worker/report_roles.json";

export type Column = {
  key: string;
  label: string;
  role?: string | null;
  sourceColumn?: number;
};

export type Status = "matched" | "mismatched" | "review" | "pending" | "empty";

export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();

const rolePatterns = reportRoles.map(
  ([role, pattern]) => [role, new RegExp(pattern)] as const,
);

export function reportColumnRole(label: string): string | null {
  const key = fold(label).replace(/[^a-z0-9]/g, "");
  for (const [role, pattern] of rolePatterns) {
    const match = key.match(pattern);
    if (match) return role + (match[1] ?? "");
  }
  return null;
}

export function isLetterGrade(input: unknown): boolean {
  const s = String(input ?? "").trim().toUpperCase();
  return s === "Đ" || s === "CĐ";
}

export function normalizeGrade(input: unknown): string | null {
  if (input === null || input === undefined || String(input).trim() === "")
    return null;
  const raw = String(input).trim();
  const folded = fold(raw).replace(/[^a-z0-9.,]/g, "");
  if (folded === "d" || folded === "dat") return "Đ";
  if (folded === "cd" || folded === "chuadat") return "CĐ";
  const text = raw.replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  try {
    const n = new Decimal(text);
    return n.gte(0) && n.lte(10) ? n.toFixed() : null;
  } catch {
    return null;
  }
}

export function pickHighestGrade(input: unknown): string | null {
  const direct = normalizeGrade(input);
  if (direct !== null) return direct;
  const raw = String(input ?? "").trim();
  if (!raw) return null;
  const tokens = raw
    .replace(/[+/;|]/g, " ")
    .split(/\s+/)
    .map((t) => normalizeGrade(t))
    .filter((v): v is string => v !== null);
  if (!tokens.length) return null;
  const numeric = tokens
    .filter((v) => !isLetterGrade(v))
    .map((v) => ({ raw: v, n: new Decimal(v) }));
  if (numeric.length) {
    numeric.sort((a, b) => b.n.comparedTo(a.n));
    return numeric[0].raw;
  }
  return tokens.includes("Đ") ? "Đ" : tokens[0];
}

export function normalizeIdentifier(input: unknown): string {
  const text = String(input ?? "")
    .normalize("NFC")
    .trim()
    .toUpperCase();
  if (/^\d+(\.\d+)?E[+-]?\d+$/i.test(text)) {
    try {
      return new Decimal(text).toFixed(0);
    } catch {
      return text;
    }
  }
  return text.replace(/\.0$/, "");
}

export function statusFor(
  expected: string | null,
  revision: { value: string | null; confidence: number } | undefined,
  review: { confirmedValue: string | null } | undefined,
  threshold: number,
  stale = false,
): Status {
  if (stale) return "review";
  if (review) {
    if (review.confirmedValue === null && expected === null) return "empty";
    if (
      review.confirmedValue === null ||
      expected === null ||
      normalizeGrade(expected) === null
    )
      return "review";
    return normalizeGrade(review.confirmedValue) === normalizeGrade(expected)
      ? "matched"
      : "mismatched";
  }
  if (!revision) return "pending";
  if (
    revision.value === null ||
    expected === null ||
    normalizeGrade(expected) === null
  )
    return "review";
  if (normalizeGrade(revision.value) !== normalizeGrade(expected))
    return "mismatched";
  return revision.confidence >= threshold ? "matched" : "review";
}

export const parseJson = <T>(
  value: string | null | undefined,
  fallback: T,
): T => {
  try {
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
};
