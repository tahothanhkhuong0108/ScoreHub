import { normalizeIdentifier } from "./domain";
import { fold } from "./imports";
import type { Reference, ReportScan } from "./report-data";

export type FormScope = { start: number; end: number };

export function formNumber(filename: string) {
  return fold(filename).match(
    /^(?:form[_ ]*|anh(?:[ _]+test)?(?:[ _]+scan)?[ _]+)(\d+)(?:\D|$)/,
  )?.[1];
}

export function formSheetNumber(folder: string, filename: string) {
  if (
    fold(folder) === "anh test thpt" &&
    /^anh test chi phuong\.(jpe?g|png)$/.test(fold(filename))
  )
    return "3";
  return formNumber(filename);
}

// The two photographed portions of each 47-row workbook, checked against
// identifiers at the page boundaries. The suffix order varies by course.
const universitySplits = new Map([
  ["1", [34, 1]],
  ["2", [28, 1]],
  ["3", [28, 1]],
  ["5", [28, 2]],
  ["6", [28, 2]],
  ["7", [28, 2]],
  ["8", [28, 2]],
  ["9", [34, 2]],
  ["10", [28, 1]],
]);

function code(value: string) {
  return normalizeIdentifier(value).replace(/\s/g, "");
}

export function reportIdAnchors(scan: ReportScan, reference: Reference) {
  const sourceId = scan.columns.findIndex(({ role }) => role === "studentId");
  const excelId = reference.columns.findIndex(
    ({ role }) => role === "studentId",
  );
  if (sourceId < 0 || excelId < 0) return [];
  const excelRows = new Map<string, number | null>();
  reference.rows.forEach((row, index) => {
    const id = code(row[excelId] ?? "");
    if (id) excelRows.set(id, excelRows.has(id) ? null : index);
  });
  const positions = scan.rowPositions ?? scan.rows.map((_, i) => i);
  const candidates = scan.rows.flatMap((row, i) => {
    const id = code(row[sourceId]?.raw ?? "");
    const target = excelRows.get(id);
    return typeof target === "number" ? [{ source: positions[i], target }] : [];
  });
  return candidates.filter(
    ({ target }) =>
      candidates.filter((anchor) => anchor.target === target).length === 1,
  );
}

export function formReferenceScope(
  scan: ReportScan,
  reference: Reference,
  folder: string,
  filename: string,
  sheetName: string,
): FormScope | null {
  const total = reference.rows.length;
  if (!total) return null;
  const number = formSheetNumber(folder, filename);
  const sheetNumber = sheetName.match(/(?:^|\s)(\d+)\s*$/)?.[1];
  if (number && number === sheetNumber) {
    if (folder === "DIEMMOI") return { start: 0, end: total };
    if (folder === "BANGDIEM" && total === 47) {
      const split = universitySplits.get(number);
      const part = /^form_\d+\.([12])(?:\(du\))?\.(?:jpe?g|png)$/.exec(
        fold(filename),
      );
      if (split && part) {
        const [firstLength, firstPart] = split;
        return Number(part[1]) === firstPart
          ? { start: 0, end: firstLength }
          : { start: firstLength, end: total };
      }
    }
    if (fold(folder) === "anh test thpt") {
      if (["3", "5", "6"].includes(number)) return { start: 0, end: total };
      if (total === 28) {
        const part =
          /^anh test(?:[ _]+scan)?[ _]+([12])(_[12])?\.(?:jpe?g|png)$/.exec(
            fold(filename),
          );
        if (part) {
          const firstLength = part[1] === "1" ? 19 : 20;
          return part[2]
            ? { start: firstLength, end: total }
            : { start: 0, end: firstLength };
        }
      }
    }
  }

  // For split pages, corroborate the physical grid against printed IDs in the
  // roster. The score values and the number of recognized grades are unused.
  const rowCount =
    scan.rowCount ?? (scan.rowPositions?.at(-1) ?? scan.rows.length - 1) + 1;
  if (!rowCount || rowCount > total) return null;
  const anchors = reportIdAnchors(scan, reference);
  if (anchors.length < 2) return null;
  const leading = Math.min(5, Math.floor(rowCount / 4));
  const offsets = new Set(anchors.map(({ source, target }) => target - source));
  const candidates = [...offsets].flatMap((start) => {
    const end = start + rowCount;
    if (start < 0 || end > total || (start !== 0 && end !== total)) return [];
    const supporting = anchors.filter(
      ({ source, target }) => target - source === start,
    );
    if (supporting.length < Math.max(2, Math.ceil(anchors.length * 0.75)))
      return [];
    if (!supporting.some(({ source }) => source <= leading)) return [];
    if (!supporting.some(({ source }) => source >= rowCount - 1 - leading))
      return [];
    return [{ start, end }];
  });
  return candidates.length === 1 ? candidates[0] : null;
}

export function scopeReference(reference: Reference, scope: FormScope) {
  return { ...reference, rows: reference.rows.slice(scope.start, scope.end) };
}

function legacyGridPositions(scan: ReportScan, rowCount: number) {
  if (rowCount < 3 || scan.rows.length !== rowCount) return undefined;
  const corners = scan.rows.map((row) => row[0]?.polygon?.[0]);
  const first = corners[0];
  const last = corners.at(-1);
  if (!first || !last) return undefined;
  const stepX = (last[0] - first[0]) / (rowCount - 1);
  const stepY = (last[1] - first[1]) / (rowCount - 1);
  const stepSquared = stepX ** 2 + stepY ** 2;
  if (!stepSquared) return undefined;
  const regular = corners.every((corner, index) => {
    if (index === 0) return true;
    const previous = corners[index - 1];
    if (!corner || !previous) return false;
    const advance =
      ((corner[0] - previous[0]) * stepX + (corner[1] - previous[1]) * stepY) /
      stepSquared;
    return Math.abs(advance - 1) < 0.25;
  });
  return regular ? scan.rows.map((_, index) => index) : undefined;
}

export function corroboratedRowLinks(scan: ReportScan, scoped: Reference) {
  const links = new Map<number, number>();
  const imageOrdinal = scan.columns.findIndex(({ role }) => role === "ordinal");
  const excelOrdinal = scoped.columns.findIndex(
    ({ role }) => role === "ordinal",
  );
  const positions =
    scan.rowPositions ?? legacyGridPositions(scan, scoped.rows.length);
  const gridRows =
    scan.rowCount ??
    (positions?.every((position, index) => position === index)
      ? positions.length
      : undefined);
  if (!positions?.length || gridRows !== scoped.rows.length) return links;
  if (
    positions.some(
      (position, i) =>
        position < 0 ||
        position >= scoped.rows.length ||
        (i > 0 && position <= positions[i - 1]),
    )
  )
    return links;
  const anchors = reportIdAnchors(scan, scoped);
  const aligned = anchors.filter(({ source, target }) => source === target);
  if (aligned.length < 3 || aligned.length * 4 < anchors.length * 3)
    return links;
  const conflicts = anchors.filter(({ source, target }) => source !== target);
  const imageId = scan.columns.findIndex(({ role }) => role === "studentId");
  const excelId = scoped.columns.findIndex(({ role }) => role === "studentId");
  const knownIds = new Set(scoped.rows.map((row) => code(row[excelId] ?? "")));
  const observed = scan.rows.map((row) => code(row[imageId]?.raw ?? ""));
  function ordinalMatches(row: number, position: number) {
    if (imageOrdinal < 0 || excelOrdinal < 0) return true;
    const actual = code(scan.rows[row][imageOrdinal]?.raw ?? "");
    const expected = code(scoped.rows[position][excelOrdinal] ?? "");
    return (
      /^\d+$/.test(actual) &&
      /^\d+$/.test(expected) &&
      BigInt(actual) === BigInt(expected)
    );
  }
  const duplicatesWithExactRow = new Set<string>();
  observed.forEach((id, row) => {
    if (
      id &&
      id === code(scoped.rows[positions[row]][excelId] ?? "") &&
      ordinalMatches(row, positions[row]) &&
      observed.indexOf(id) !== observed.lastIndexOf(id)
    ) {
      duplicatesWithExactRow.add(id);
      links.set(row, positions[row]);
    }
  });

  // Recover only inside a short interval bounded by two exact IDs on the
  // verified physical page. A duplicate must also have its own exact row.
  for (let i = 1; i < aligned.length; i++) {
    const lo = aligned[i - 1].source;
    const hi = aligned[i].source;
    if (hi - lo > 7) continue;
    if (
      conflicts.some(
        ({ source, target }) =>
          (lo <= source && source <= hi) || (lo <= target && target <= hi),
      )
    )
      continue;
    positions.forEach((position, row) => {
      if (
        lo < position &&
        position < hi &&
        ordinalMatches(row, position) &&
        (!knownIds.has(observed[row]) ||
          duplicatesWithExactRow.has(observed[row]))
      )
        links.set(row, position);
    });
  }
  return links;
}
