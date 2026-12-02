import ExcelJS from "exceljs";
import { normalizeGrade, normalizeIdentifier } from "./domain";
import { cellText, fold } from "./imports";
import reportRoles from "../worker/report_roles.json";

export type ReportColumn = { role: string; label: string };
export type ReportCell = {
  raw: string;
  confidence: number;
  blank: boolean;
  polygon: number[][];
};
export type ReportScan = {
  columns: ReportColumn[];
  rows: ReportCell[][];
  rowPositions?: number[];
  rowCount?: number;
  warnings: string[];
};
export type Reference = {
  columns: ReportColumn[];
  rows: string[][];
};
type ReportStatus = "matched" | "mismatched" | "review" | "empty";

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

export async function readReportReference(
  filename: string,
  sheetName: string,
): Promise<Reference> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filename);
  const sheet = workbook.getWorksheet(sheetName);
  if (!sheet) throw new Error("Không tìm thấy sheet Excel đã chọn.");
  return readReportWorksheet(sheet);
}

export function readReportWorksheet(sheet: ExcelJS.Worksheet): Reference {
  let headerRow = 0;
  let headers: (ReportColumn & { index: number })[] = [];
  for (let r = 1; r <= Math.min(sheet.rowCount, 30); r++) {
    const candidates: typeof headers = [];
    sheet.getRow(r).eachCell((cell, index) => {
      if (cell.type === ExcelJS.ValueType.Merge) return;
      const label = cellText(cell).replace(/\s+/g, " ").trim();
      const role = reportColumnRole(label);
      if (role) candidates.push({ index, label, role });
    });
    if (candidates.length > headers.length) {
      headerRow = r;
      headers = candidates;
    }
  }
  if (!headers.length) return { columns: [], rows: [] };

  const rows: string[][] = [];
  for (let r = headerRow + 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const values = headers.map(({ role, index }) => {
      const cell = row.getCell(index);
      const value = cellText(cell).trim();
      if (
        role === "studentId" &&
        typeof cell.value === "number" &&
        /^\d+$/.test(value) &&
        /^0+$/.test(cell.numFmt)
      )
        return value.padStart(cell.numFmt.length, "0");
      return value;
    });
    if (values.some(Boolean)) rows.push(values);
  }
  return { columns: headers.map(({ role, label }) => ({ role, label })), rows };
}

function normalized(role: string, raw: string): string | null {
  if (role === "studentId") {
    const id = normalizeIdentifier(raw).replace(/\s+/g, "");
    return /^(?=.*\d)[A-Z0-9-]+$/.test(id) ? id : null;
  }
  if (role === "ordinal") {
    const value = raw.trim().replace(/[.)]$/, "");
    if (!/^\d+$/.test(value)) return null;
    const ordinal = BigInt(value);
    return ordinal > 0n ? ordinal.toString() : null;
  }
  return normalizeGrade(raw.replace(/\s/g, ""));
}

function uniqueColumn(columns: ReportColumn[], role: string) {
  const index = columns.findIndex((column) => column.role === role);
  return columns.some((column, i) => i > index && column.role === role)
    ? -1
    : index;
}

function indexRows(keys: (string | null)[]) {
  const rows = new Map<string, number | null>();
  keys.forEach((key, i) => {
    if (key !== null) rows.set(key, rows.has(key) ? null : i);
  });
  return rows;
}

function matchReportRows(
  scan: ReportScan,
  reference: Reference,
  threshold: number,
  rowLinks?: ReadonlyMap<number, number>,
) {
  function rowKeys(role: string) {
    const imageIndex = uniqueColumn(scan.columns, role);
    const excelIndex = uniqueColumn(reference.columns, role);
    const image = scan.rows.map((row) => {
      const cell = row[imageIndex];
      return cell && cell.confidence >= threshold
        ? normalized(role, cell.raw)
        : null;
    });
    const excel = reference.rows.map((row) =>
      normalized(role, row[excelIndex] ?? ""),
    );
    return {
      image,
      excel,
      imageRows: indexRows(image),
      excelRows: indexRows(excel),
    };
  }
  const ids = rowKeys("studentId");
  const ordinals = rowKeys("ordinal");

  function matchRow(i: number) {
    const id = ids.image[i];
    const ordinal = ordinals.image[i];
    const byId =
      id && ids.imageRows.get(id) === i ? ids.excelRows.get(id) : null;
    const byOrdinal =
      ordinal && ordinals.imageRows.get(ordinal) === i
        ? ordinals.excelRows.get(ordinal)
        : null;
    if (id && (ids.imageRows.get(id) === null || byId === null))
      return { index: null, note: "Mã học sinh/sinh viên bị trùng" };
    if (typeof byId === "number") {
      return typeof byOrdinal === "number" && byOrdinal !== byId
        ? { index: null, note: "Mã và STT trỏ đến hai hàng Excel khác nhau" }
        : { index: byId, note: "" };
    }
    if (typeof byOrdinal === "number" && (!id || !ids.excel[byOrdinal]))
      return { index: byOrdinal, note: "" };
    return {
      index: null,
      note:
        ordinal &&
        (ordinals.imageRows.get(ordinal) === null || byOrdinal === null)
          ? "STT bị trùng"
          : id
            ? "Mã không khớp với hàng nào trong Excel"
            : "Chưa ghép được hàng theo mã hoặc STT",
    };
  }
  const matches = scan.rows.map((_, i) => {
    const matched = matchRow(i);
    const linked = rowLinks?.get(i);
    return matched.index === null && linked !== undefined
      ? { index: linked, note: "" }
      : matched;
  });
  const matchedRows = indexRows(
    matches.map(({ index }) => index?.toString() ?? null),
  );
  return matches.map((match) =>
    match.index !== null && matchedRows.get(String(match.index)) === null
      ? { index: null, note: "Nhiều hàng ảnh cùng trỏ đến một hàng Excel" }
      : match,
  );
}

export function scoreReport(
  scan: ReportScan,
  reference: Reference,
  rowLinks?: ReadonlyMap<number, number>,
) {
  const matches = matchReportRows(scan, reference, 0, rowLinks);
  const imageByReference = new Map<number, ReportCell[]>();
  matches.forEach(({ index }, i) => {
    if (index !== null) imageByReference.set(index, scan.rows[i]);
  });
  const scoreColumns = reference.columns.flatMap(({ role }, index) =>
    role.startsWith("score:")
      ? [{ index, imageIndex: uniqueColumn(scan.columns, role), role }]
      : [],
  );
  let expected = 0;
  let recognized = 0;
  let correct = 0;
  reference.rows.forEach((row, index) => {
    const image = imageByReference.get(index);
    for (const column of scoreColumns) {
      const target = normalized(column.role, row[column.index] ?? "");
      if (target === null) continue;
      expected++;
      const actual = normalized(
        column.role,
        image?.[column.imageIndex]?.raw ?? "",
      );
      if (actual === null) continue;
      recognized++;
      if (actual === target) correct++;
    }
  });
  return expected ? { expected, recognized, correct } : null;
}

export function compareReport(
  scan: ReportScan,
  reference: Reference,
  threshold: number,
  rowLinks?: ReadonlyMap<number, number>,
) {
  const warnings = [...scan.warnings];
  if (rowLinks?.size)
    warnings.push(
      rowLinks.size +
        " hàng được ghép giữa các mã đối chứng. Mã OCR hiển thị theo kết quả đọc ảnh.",
    );
  if (!reference.columns.length)
    warnings.push("Sheet Excel chưa có cột STT, mã hoặc điểm được nhận dạng.");

  const columns = scan.columns.map((column, imageIndex) => ({
    ...column,
    imageIndex,
    excelIndex:
      uniqueColumn(scan.columns, column.role) < 0
        ? -1
        : uniqueColumn(reference.columns, column.role),
  }));
  reference.columns.forEach((column, excelIndex) => {
    if (
      !scan.columns.some(({ role }) => role === column.role) &&
      uniqueColumn(reference.columns, column.role) === excelIndex
    )
      columns.push({ ...column, imageIndex: -1, excelIndex });
  });
  if (columns.some(({ imageIndex }) => imageIndex < 0))
    warnings.push("Một số cột có trong Excel chưa được nhận dạng trên ảnh.");
  if (columns.some(({ excelIndex }) => excelIndex < 0))
    warnings.push(
      "Một số cột trên ảnh thiếu cột đối chứng duy nhất trong Excel.",
    );

  const matches = matchReportRows(scan, reference, threshold, rowLinks);
  const rows = scan.rows.map((row, i) => {
    const match = matches[i];
    const excel =
      match.index !== null ? reference.rows[match.index] : undefined;
    return {
      note: match.note,
      cells: columns.map(({ role, imageIndex, excelIndex }) => {
        const cell = row[imageIndex];
        const expected = excel?.[excelIndex] ?? "";
        const actual = cell ? normalized(role, cell.raw) : null;
        const target = normalized(role, expected);
        let status: ReportStatus = "review";
        if (cell && excel && excelIndex >= 0) {
          if (cell.blank && !expected) status = "empty";
          if (
            actual !== null &&
            target !== null &&
            cell.confidence >= threshold
          )
            status = actual === target ? "matched" : "mismatched";
        }
        return {
          raw: cell?.raw ?? "",
          expected,
          status,
          polygon: cell?.polygon,
        };
      }),
    };
  });
  const unmatched = rows.filter(({ note }) => note).length;
  if (unmatched)
    warnings.push(
      unmatched + "/" + rows.length + " hàng chưa ghép được với Excel.",
    );
  return { columns: columns.map(({ label }) => label), rows, warnings };
}
