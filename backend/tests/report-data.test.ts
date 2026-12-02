import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compareReport,
  reportColumnRole,
  scoreReport,
  type ReportScan,
} from "../src/report-data";
import {
  corroboratedRowLinks,
  formReferenceScope,
} from "../src/report-evaluation";

const ordinal = { label: "STT", role: "ordinal" };
const id = { label: "MSSV", role: "studentId" };
const score = { label: "Điểm TP 1", role: "score:component:1" };
const otherScore = { label: "Điểm TP 2", role: "score:component:2" };
const cell = (raw: string, confidence = 0.98, blank = raw === "") => ({
  raw,
  confidence,
  blank,
  polygon: [],
});
const scan = (
  columns: ReportScan["columns"],
  rows: ReportScan["rows"],
): ReportScan => ({
  columns,
  rows,
  warnings: [],
});

test("classifies printed labels by role and excludes page counts", () => {
  assert.equal(reportColumnRole("Số thứ tự"), "ordinal");
  assert.equal(reportColumnRole("Mã số sinh viên"), "studentId");
  assert.equal(reportColumnRole("Điểm TP 2"), "score:component:2");
  assert.equal(reportColumnRole("Điểm thi kết thúc Tr.số:..."), "score:exam");
  assert.equal(reportColumnRole("ĐĐGtx 1"), "score:regular:1");
  assert.equal(reportColumnRole("ĐTB mhkII"), "score:average:2");
  assert.equal(reportColumnRole("Số tờ"), null);
});

test("matches by role and exact printed ID and handles blanks and uncertain OCR", () => {
  const report = compareReport(
    scan(
      [id, score, otherScore],
      [
        [cell("001234"), cell("8,5"), cell("")],
        [cell("001235"), cell("5"), cell("1", 0.76)],
        [cell("1234"), cell("8.5"), cell("")],
        [cell("001236"), cell("", 0, false), cell("")],
      ],
    ),
    {
      columns: [otherScore, id, score],
      rows: [
        ["7", "001235", "6"],
        ["", "001234", "8.50"],
        ["", "001236", ""],
      ],
    },
    0.9,
  );
  assert.deepEqual(
    report.rows.map((row) => row.cells.map(({ status }) => status)),
    [
      ["matched", "matched", "empty"],
      ["matched", "mismatched", "review"],
      ["review", "review", "review"],
      ["matched", "review", "empty"],
    ],
  );
  assert.equal(report.rows[0].cells[1].expected, "8.50");
});

test("uses printed STT when IDs are absent and rejects duplicate or contradictory keys", () => {
  const byOrdinal = compareReport(
    scan(
      [ordinal, score],
      [
        [cell("04"), cell("6")],
        [cell("5"), cell("8")],
        [cell("5"), cell("8")],
      ],
    ),
    {
      columns: [ordinal, score],
      rows: [
        ["4", "6"],
        ["5", "8"],
      ],
    },
    0.9,
  );
  assert.equal(byOrdinal.rows[0].cells[1].status, "matched");
  assert.equal(byOrdinal.rows[1].cells[1].status, "review");
  assert.match(byOrdinal.rows[2].note, /STT bị trùng/);
  const conflicting = compareReport(
    scan([ordinal, id, score], [[cell("4"), cell("1235"), cell("6")]]),
    {
      columns: [ordinal, id],
      rows: [
        ["4", "1234"],
        ["5", "1235"],
      ],
    },
    0.9,
  );
  assert.match(conflicting.rows[0].note, /hai hàng Excel/);
  assert.equal(conflicting.rows[0].cells[2].status, "review");
  assert.ok(
    conflicting.warnings.some((warning) => warning.includes("thiếu cột")),
  );
  const onlyScores = compareReport(
    scan([score], [[cell("6")]]),
    { columns: [score], rows: [["6"]] },
    0.9,
  );
  assert.equal(onlyScores.rows[0].cells[0].status, "review");
});

test("scores OCR against every numeric Excel cell in a verified form", () => {
  const result = scoreReport(
    scan(
      [id, score],
      [
        [cell("001"), cell("8,50", 0.51)],
        [cell("002"), cell("7")],
        [cell("004"), cell("99")],
      ],
    ),
    {
      columns: [id, score, otherScore],
      rows: [
        ["001", "8.5", ""],
        ["002", "6", "2"],
        ["003", "5", ""],
        ["004", "8", ""],
      ],
    },
  );
  assert.deepEqual(result, { expected: 5, recognized: 2, correct: 1 });
});

test("scope uses a whole known sheet or corroborated split-page anchors", () => {
  const reference = {
    columns: [id, score],
    rows: [
      ["001", "8"],
      ["002", "8"],
      ["003", "8"],
      ["004", "8"],
    ],
  };
  const partial = {
    ...scan([id], [[cell("003")], [cell("004")]]),
    rowPositions: [0, 1],
    rowCount: 2,
  };
  assert.deepEqual(
    formReferenceScope(
      partial,
      reference,
      "BANGDIEM",
      "form_1.2.jpg",
      "HỌC PHẦN 1",
    ),
    { start: 2, end: 4 },
  );
  const unreadable = scan([], []);
  assert.deepEqual(
    formReferenceScope(unreadable, reference, "DIEMMOI", "ảnh scan 1.jpg", "1"),
    { start: 0, end: 4 },
  );
  assert.equal(
    formReferenceScope(
      unreadable,
      reference,
      "BANGDIEM",
      "form_1.2.jpg",
      "HỌC PHẦN 1",
    ),
    null,
  );
});

test("links only a bounded row supported by exact IDs and keeps the OCR code", () => {
  const reference = {
    columns: [id, score],
    rows: [
      ["001", "8"],
      ["002", "6"],
      ["003", "7"],
      ["004", "5"],
      ["005", "4"],
    ],
  };
  const observed = {
    ...scan(
      [id, score],
      [
        [cell("001"), cell("8")],
        [cell("002"), cell("6")],
        [cell("00"), cell("7")],
        [cell("004"), cell("5")],
        [cell(""), cell("4")],
      ],
    ),
    rowPositions: [0, 1, 2, 3, 4],
    rowCount: 5,
  };
  const links = corroboratedRowLinks(observed, reference);
  assert.deepEqual([...links], [[2, 2]]);
  assert.deepEqual(scoreReport(observed, reference, links), {
    expected: 5,
    recognized: 4,
    correct: 4,
  });
  const report = compareReport(observed, reference, 0.75, links);
  assert.equal(report.rows[2].cells[0].raw, "00");
  assert.equal(report.rows[2].cells[0].expected, "003");
  assert.match(report.warnings[0], /ghép giữa các mã/);
  const legacy = {
    columns: observed.columns,
    warnings: [],
    rows: observed.rows.map((row, index) =>
      row.map((value) => ({
        ...value,
        polygon: [
          [0, index / 5],
          [0.1, index / 5],
          [0.1, (index + 1) / 5],
          [0, (index + 1) / 5],
        ],
      })),
    ),
  };
  assert.deepEqual([...corroboratedRowLinks(legacy, reference)], [[2, 2]]);
  const referenceWithOrdinal = {
    columns: [...reference.columns, ordinal],
    rows: reference.rows.map((row, index) => [...row, String(index + 1)]),
  };
  assert.deepEqual(
    [...corroboratedRowLinks(legacy, referenceWithOrdinal)],
    [[2, 2]],
  );
  const withOrdinal = {
    ...legacy,
    columns: [...legacy.columns, ordinal],
    rows: legacy.rows.map((row, index) => [...row, cell(String(index + 1))]),
  };
  assert.deepEqual(
    [...corroboratedRowLinks(withOrdinal, referenceWithOrdinal)],
    [[2, 2]],
  );
  withOrdinal.rows[2][2] = cell("4");
  assert.equal(corroboratedRowLinks(withOrdinal, referenceWithOrdinal).size, 0);
  observed.rows[2][0] = cell("005");
  assert.equal(corroboratedRowLinks(observed, reference).size, 0);
  observed.rows[4][0] = cell("005");
  assert.deepEqual([...corroboratedRowLinks(observed, reference)].sort(), [
    [2, 2],
    [4, 4],
  ]);
});
