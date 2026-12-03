import { useMemo, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart3,
  CheckCircle2,
  Layers,
  Mail,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Search,
  Send,
} from "lucide-react";
import { api, patch } from "./api";
import { ErrorBox, Spinner } from "./ui";
import {
  EmailAlertModal,
  type LowScoreColumnInfo,
  type LowScoreItem,
} from "./EmailAlertModal";
import type {
  ClassDetail,
  ClassEmailLogs,
  ClassSummary,
  Student,
} from "./types";
import "./grade-analysis.css";

const BANDS = [
  { label: "Điểm < 5", short: "< 5", color: "#dc4059", bg: "#fff1f3" },
  { label: "5 ≤ Điểm < 8", short: "5 – < 8", color: "#d97706", bg: "#fff8eb" },
  { label: "Điểm ≥ 8", short: "≥ 8", color: "#087b63", bg: "#edf8f4" },
] as const;

const HIST_BINS = [
  { label: "< 3", min: 0, max: 3, color: "#be123c", bg: "#ffe4e8" },
  { label: "3 – <4", min: 3, max: 4, color: "#dc4059", bg: "#fff1f3" },
  { label: "4 – <5", min: 4, max: 5, color: "#f43f5e", bg: "#fff5f6" },
  { label: "5 – <6.5", min: 5, max: 6.5, color: "#d97706", bg: "#fff8eb" },
  { label: "6.5 – <8", min: 6.5, max: 8, color: "#eab308", bg: "#fefce8" },
  { label: "8 – <9", min: 8, max: 9, color: "#10b981", bg: "#ecfdf5" },
  { label: "9 – 10", min: 9, max: 10.01, color: "#087b63", bg: "#edf8f4" },
];

function columnLabel(label: string) {
  const key = label.toLowerCase().replace(/\s+/g, "");
  const frequent = key.match(/^đđgtx(\d+)$/);
  if (frequent) return `Điểm thường xuyên ${frequent[1]}`;
  if (key === "đđgtx") return "Điểm thường xuyên";
  const component = key.match(/^điểmtp(\d+)$/);
  if (component) return `Điểm thành phần ${component[1]}`;
  const names: Record<string, string> = {
    đđggk: "Điểm giữa kỳ",
    đđgck: "Điểm cuối kỳ",
    đtbmhk: "Điểm TB môn học kỳ",
    đtbmhki: "Điểm TB môn học kỳ I",
    đtbmhkii: "Điểm TB môn học kỳ II",
    đtbmcn: "Điểm TB môn cả năm",
  };
  if (key.startsWith("điểmthikếtthúc")) return "Điểm thi kết thúc";
  return names[key] ?? label;
}

function shortColumnLabel(label: string) {
  const key = label.toLowerCase().replace(/\s+/g, "");
  const frequent = key.match(/^đđgtx(\d+)$/);
  if (frequent) return `TX ${frequent[1]}`;
  if (key === "đđgtx") return "ĐĐGtx";
  const component = key.match(/^điểmtp(\d+)$/);
  if (component) return `TP ${component[1]}`;
  const names: Record<string, string> = {
    đđggk: "Giữa kỳ",
    đđgck: "Cuối kỳ",
    đtbmhk: "TB HK",
    đtbmhki: "TB HK1",
    đtbmhkii: "TB HK2",
    đtbmcn: "TB năm",
    đánhgiálại: "ĐG lại",
  };
  if (key.startsWith("điểmthikếtthúc")) return "Thi KT";
  return label.length > 11 ? `${label.slice(0, 10)}…` : label;
}

function searchable(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/g, "d");
}

function contacts(s: Student) {
  const fields = Object.entries(s.extraFields ?? {});
  const find = (re: RegExp) =>
    String(fields.find(([key]) => re.test(key))?.[1] ?? "");
  return {
    email: String(s.extraFields?.Email ?? find(/e-?mail/i)).trim(),
    phone: String(s.extraFields?.SĐT ?? find(/sđt|điện thoại|phone|mobile/i)).trim(),
  };
}

function parseScore(raw: string | null | undefined): number | null {
  const s = String(raw ?? "")
    .trim()
    .replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= 10 ? n : null;
}

function parseLetterGrade(raw: string | null | undefined): "Đ" | "CĐ" | null {
  const s = String(raw ?? "").trim().toUpperCase();
  if (s === "Đ" || s === "D") return "Đ";
  if (s === "CĐ" || s === "CD") return "CĐ";
  return null;
}

export function GradeAnalysis({ classes }: { classes: ClassSummary[] }) {
  const [chosen, choose] = useState("");
  const cls = classes.find((c) => c.id === chosen) ?? classes[0];
  return (
    <section className="panel grade-analysis">
      <div className="panel-heading">
        <div>
          <h2>Phân tích điểm thông minh theo lớp</h2>
          <p>
            So sánh từng cột điểm, xem phổ điểm 0–10 và gửi bảng điểm cảnh báo
            học sinh dưới 5 điểm.
          </p>
        </div>
        {cls && (
          <select
            className="grade-class-select"
            aria-label="Lớp cần phân tích"
            value={cls.id}
            onChange={(e) => choose(e.target.value)}
          >
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.subject && !/^tài liệu tải lên$/i.test(c.subject)
                  ? `${c.name} · ${c.subject}`
                  : c.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {cls ? (
        <ClassChart key={cls.id} id={cls.id} />
      ) : (
        <div className="grade-empty">Chưa có lớp để phân tích.</div>
      )}
    </section>
  );
}

function ClassChart({ id }: { id: string }) {
  const query = useQuery({
    queryKey: ["class", id],
    refetchInterval: 5000,
    queryFn: () => api<ClassDetail>(`/classes/${id}`),
  });
  const emailLogsQuery = useQuery({
    queryKey: ["class-email-logs", id],
    queryFn: () => api<ClassEmailLogs>(`/classes/${id}/email-logs`),
  });

  const [chartMode, setChartMode] = useState<"stacked" | "histogram">("stacked");
  const [band, setBand] = useState<number>(0); // default focus on < 5 red alert or first non-empty
  const [colIndex, setColIndex] = useState<number>(-1); // -1 means "Toàn bảng điểm"
  const [histBinIdx, setHistBinIdx] = useState<number>(0);
  const [search, setSearch] = useState("");
  const [editing, edit] = useState("");
  const [error, fail] = useState("");
  const [saving, save] = useState(false);
  const [emailModal, setEmailModal] = useState<{
    selectedIds?: string[];
  } | null>(null);

  const clsData = query.data;
  const students = clsData?.students ?? [];
  const columns = useMemo(
    () =>
      (clsData?.columns ?? []).map((c) => ({
        ...c,
        fullLabel: columnLabel(c.label),
        shortLabel: shortColumnLabel(c.label),
      })),
    [clsData?.columns],
  );

  // Per-column breakdown + overall KPI + whole-gradebook < 5 items
  const analytics = useMemo(() => {
    const colStats = columns.map((col) => {
      const groups: Array<Array<{ student: Student; score: number }>> = [
        [],
        [],
        [],
      ];
      let sum = 0;
      let count = 0;
      for (const s of students) {
        const cell = s.cells.find((c) => c.columnKey === col.key);
        const rawVal = cell?.finalGrade ?? cell?.expectedValue;
        const score = parseScore(rawVal);
        if (score !== null) {
          sum += score;
          count++;
          groups[score < 5 ? 0 : score < 8 ? 1 : 2].push({ student: s, score });
          continue;
        }
        const letter = parseLetterGrade(rawVal);
        if (letter !== null) {
          count++;
          groups[letter === "CĐ" ? 0 : 2].push({
            student: s,
            score: letter === "CĐ" ? 0 : 10,
          });
        }
      }
      return {
        col,
        groups,
        total: count,
        avg: count > 0 ? sum / count : null,
      };
    });

    let allSum = 0;
    let allCount = 0;
    let passCells = 0;
    let goodCells = 0;
    const lowStudentsMap = new Map<string, LowScoreItem>();

    for (const s of students) {
      const lowCols: LowScoreColumnInfo[] = [];
      let minScore = 10;
      for (const col of columns) {
        const cell = s.cells.find((c) => c.columnKey === col.key);
        const rawVal = cell?.finalGrade ?? cell?.expectedValue;
        const score = parseScore(rawVal);
        if (score !== null) {
          allSum += score;
          allCount++;
          if (score >= 5) passCells++;
          if (score >= 8) goodCells++;
          if (score < 5) {
            lowCols.push({
              key: col.key,
              shortLabel: col.shortLabel,
              fullLabel: col.fullLabel,
              score,
            });
            if (score < minScore) minScore = score;
          }
          continue;
        }
        const letter = parseLetterGrade(rawVal);
        if (letter !== null) {
          allCount++;
          if (letter === "Đ") {
            passCells++;
            goodCells++;
          } else {
            lowCols.push({
              key: col.key,
              shortLabel: col.shortLabel,
              fullLabel: col.fullLabel,
              score: 0,
            });
            minScore = 0;
          }
        }
      }
      if (lowCols.length > 0) {
        const { email, phone } = contacts(s);
        lowStudentsMap.set(s.id, {
          student: s,
          minScore,
          lowColumns: lowCols,
          email,
          phone,
        });
      }
    }

    const wholeLowItems = [...lowStudentsMap.values()].sort(
      (a, b) => a.minScore - b.minScore,
    );

    return {
      colStats,
      allCount,
      classAvg: allCount > 0 ? allSum / allCount : null,
      passRate: allCount > 0 ? Math.round((passCells / allCount) * 100) : null,
      goodRate: allCount > 0 ? Math.round((goodCells / allCount) * 100) : null,
      wholeLowItems,
    };
  }, [columns, students]);

  // Histogram bins (either for selected column or all graded scores in class)
  const histogram = useMemo(() => {
    const scopeCols =
      colIndex >= 0 && columns[colIndex] ? [columns[colIndex]] : columns;
    const bins = HIST_BINS.map((b) => ({
      ...b,
      entries: [] as Array<{ student: Student; score: number; colLabel: string }>,
    }));
    const seenInAll = new Map<string, { student: Student; score: number; colLabel: string }>();

    for (const s of students) {
      for (const col of scopeCols) {
        const cell = s.cells.find((c) => c.columnKey === col.key);
        const score = parseScore(cell?.finalGrade ?? cell?.expectedValue);
        if (score === null) continue;
        const binIdx = HIST_BINS.findIndex(
          (b) => score >= b.min && score < b.max,
        );
        if (binIdx >= 0) {
          bins[binIdx].entries.push({
            student: s,
            score,
            colLabel: col.shortLabel,
          });
        }
        if (!seenInAll.has(s.id) || score < seenInAll.get(s.id)!.score) {
          seenInAll.set(s.id, { student: s, score, colLabel: col.shortLabel });
        }
      }
    }
    const maxCount = Math.max(1, ...bins.map((b) => b.entries.length));
    return { bins, maxCount };
  }, [columns, students, colIndex]);

  if (query.isPending) return <Spinner />;
  if (query.error)
    return <ErrorBox error={query.error} retry={() => void query.refetch()} />;
  if (!columns.length)
    return <div className="grade-empty">Lớp chưa có cột điểm.</div>;

  const activeColStat =
    colIndex >= 0 && analytics.colStats[colIndex]
      ? analytics.colStats[colIndex]
      : null;

  // Build right-side roster rows
  type RosterEntry = {
    student: Student;
    score: number;
    tags?: LowScoreColumnInfo[];
    colLabel?: string;
  };
  let rosterTitle = "";
  let rosterSubtitle = "";
  let rosterPill = { text: "", color: "", bg: "" };
  let rosterSource: RosterEntry[] = [];

  if (chartMode === "histogram") {
    const activeBin = histogram.bins[histBinIdx] ?? histogram.bins[0];
    rosterTitle = `${activeBin.entries.length} lượt điểm`;
    rosterSubtitle = activeColStat
      ? `${activeColStat.col.fullLabel} · Mức ${activeBin.label}`
      : `Toàn bảng điểm · Mức ${activeBin.label}`;
    rosterPill = {
      text: activeBin.label,
      color: activeBin.color,
      bg: activeBin.bg,
    };
    rosterSource = activeBin.entries.map((e) => ({
      student: e.student,
      score: e.score,
      colLabel: e.colLabel,
    }));
  } else if (colIndex < 0 && band === 0) {
    // Whole gradebook < 5 mode
    rosterTitle = `${analytics.wholeLowItems.length} học sinh`;
    rosterSubtitle = "Toàn bảng điểm · Có ít nhất 1 cột < 5";
    rosterPill = {
      text: "< 5đ",
      color: BANDS[0].color,
      bg: BANDS[0].bg,
    };
    rosterSource = analytics.wholeLowItems.map((item) => ({
      student: item.student,
      score: item.minScore,
      tags: item.lowColumns,
    }));
  } else {
    // Specific column OR specific band across all columns
    const activeBand = BANDS[band];
    if (activeColStat) {
      const grp = activeColStat.groups[band];
      rosterTitle = `${grp.length} học sinh`;
      rosterSubtitle = activeColStat.col.fullLabel;
      rosterPill = {
        text: activeBand.short,
        color: activeBand.color,
        bg: activeBand.bg,
      };
      rosterSource = grp.map((g) => ({
        student: g.student,
        score: g.score,
      }));
    } else {
      // colIndex === -1 and band !== 0 -> aggregate unique students in that band
      const map = new Map<string, RosterEntry>();
      for (const st of analytics.colStats) {
        for (const g of st.groups[band]) {
          const prev = map.get(g.student.id);
          if (!prev || g.score > prev.score) {
            map.set(g.student.id, {
              student: g.student,
              score: g.score,
              colLabel: st.col.shortLabel,
            });
          }
        }
      }
      rosterSource = [...map.values()];
      rosterTitle = `${rosterSource.length} học sinh`;
      rosterSubtitle = `Toàn bảng điểm · ${activeBand.label}`;
      rosterPill = {
        text: activeBand.short,
        color: activeBand.color,
        bg: activeBand.bg,
      };
    }
  }

  const filteredRoster = rosterSource.filter(({ student }) => {
    const { email, phone } = contacts(student);
    return searchable(
      [student.name, student.externalId, student.homeroom, email, phone].join(
        " ",
      ),
    ).includes(searchable(search.trim()));
  });

  const maxColTotal = Math.max(
    1,
    students.length,
    ...analytics.colStats.map((s) => s.total),
  );
  const redWithEmailCount = analytics.wholeLowItems.filter((i) => i.email).length;

  async function submitContact(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    save(true);
    fail("");
    try {
      await patch(`/classes/${id}/students/${editing}/contact`, body);
      await query.refetch();
      edit("");
    } catch (err) {
      fail((err as Error).message);
    } finally {
      save(false);
    }
  }

  return (
    <div className="smart-analysis-wrap">
      {/* 1. KPI Strip */}
      <div className="smart-kpi-strip">
        <div className="smart-kpi-card">
          <span className="kpi-label">Điểm trung bình lớp</span>
          <strong className="kpi-value">
            {analytics.classAvg !== null
              ? analytics.classAvg.toLocaleString("vi-VN", {
                  maximumFractionDigits: 2,
                })
              : "—"}
          </strong>
          <small>{analytics.allCount} ô điểm đã nhập</small>
        </div>

        <div className="smart-kpi-card alert">
          <div className="kpi-top-row">
            <span className="kpi-label">Học sinh dưới 5 điểm</span>
            {analytics.wholeLowItems.length > 0 && (
              <button
                type="button"
                className="kpi-action-pill"
                onClick={() => setEmailModal({})}
              >
                <Send size={11} /> Gửi bảng điểm
              </button>
            )}
          </div>
          <strong className="kpi-value red">
            {analytics.wholeLowItems.length}
            <span>/{students.length} HS</span>
          </strong>
          <small>
            {redWithEmailCount} bạn có email · tổng hợp cả bảng điểm
          </small>
        </div>

        <div className="smart-kpi-card">
          <span className="kpi-label">Tỉ lệ đạt (≥ 5 điểm)</span>
          <strong className="kpi-value green">
            {analytics.passRate !== null ? `${analytics.passRate}%` : "—"}
          </strong>
          <div className="kpi-bar">
            <span
              style={{
                width: `${analytics.passRate ?? 0}%`,
                background: "#087b63",
              }}
            />
          </div>
        </div>

        <div className="smart-kpi-card">
          <span className="kpi-label">Mức tốt (≥ 8 điểm)</span>
          <strong className="kpi-value">
            {analytics.goodRate !== null ? `${analytics.goodRate}%` : "—"}
          </strong>
          <div className="kpi-bar">
            <span
              style={{
                width: `${analytics.goodRate ?? 0}%`,
                background: "#10b981",
              }}
            />
          </div>
        </div>
      </div>

      {/* 2. Chart + Right Roster */}
      <div className="analysis-columns">
        <div className="analysis-chart">
          <div className="grade-toolbar">
            <div className="chart-mode-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={chartMode === "stacked"}
                className={chartMode === "stacked" ? "active" : ""}
                onClick={() => setChartMode("stacked")}
              >
                <Layers size={14} />
                Theo từng đầu điểm
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={chartMode === "histogram"}
                className={chartMode === "histogram" ? "active" : ""}
                onClick={() => setChartMode("histogram")}
              >
                <BarChart3 size={14} />
                Phổ điểm 0–10
              </button>
            </div>

            <div className="grade-toolbar-right">
              <label className="grade-column">
                <span>Phạm vi</span>
                <select
                  value={colIndex}
                  onChange={(e) => setColIndex(Number(e.target.value))}
                >
                  <option value={-1}>Toàn bảng điểm</option>
                  {columns.map((c, i) => (
                    <option key={c.key} value={i}>
                      {c.fullLabel}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {chartMode === "stacked" ? (
            <>
              <div className="grade-legend smart-legend" role="tablist">
                {BANDS.map((b, k) => {
                  const cnt = activeColStat
                    ? activeColStat.groups[k].length
                    : k === 0
                      ? analytics.wholeLowItems.length
                      : analytics.colStats.reduce(
                          (acc, s) => acc + s.groups[k].length,
                          0,
                        );
                  return (
                    <button
                      key={b.label}
                      type="button"
                      aria-pressed={band === k}
                      onClick={() => setBand(k)}
                      style={{ color: b.color }}
                    >
                      <span
                        className="legend-dot"
                        style={{ background: b.color }}
                      />
                      <span>{b.label}</span>
                      <strong className="legend-count">{cnt}</strong>
                    </button>
                  );
                })}
              </div>

              <div className="stacked-chart-grid">
                {analytics.colStats.map((st, idx) => {
                  const isSelected = colIndex === idx;
                  const lowN = st.groups[0].length;
                  const midN = st.groups[1].length;
                  const highN = st.groups[2].length;
                  const hTotal = st.total > 0 ? (st.total / maxColTotal) * 100 : 0;
                  const lowPct = st.total ? (lowN / st.total) * hTotal : 0;
                  const midPct = st.total ? (midN / st.total) * hTotal : 0;
                  const highPct = st.total ? (highN / st.total) * hTotal : 0;

                  return (
                    <button
                      key={st.col.key}
                      type="button"
                      className={`stacked-col-item ${isSelected ? "selected" : ""} ${st.total === 0 ? "empty" : ""}`}
                      onClick={() =>
                        setColIndex(isSelected ? -1 : idx)
                      }
                      title={`${st.col.fullLabel}: ${lowN} dưới 5 · ${midN} đạt · ${highN} tốt`}
                    >
                      <span className="stacked-avg-badge">
                        {st.avg !== null
                          ? `TB ${st.avg.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}`
                          : "—"}
                      </span>

                      <div className="stacked-bar-track">
                        {st.total === 0 ? (
                          <div className="stacked-bar-placeholder">Chưa nhập</div>
                        ) : (
                          <div className="stacked-bar-stack">
                            {highN > 0 && (
                              <div
                                className="seg high"
                                style={{ height: `${highPct}%` }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setColIndex(idx);
                                  setBand(2);
                                }}
                              >
                                {highPct >= 14 && <span>{highN}</span>}
                              </div>
                            )}
                            {midN > 0 && (
                              <div
                                className="seg mid"
                                style={{ height: `${midPct}%` }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setColIndex(idx);
                                  setBand(1);
                                }}
                              >
                                {midPct >= 14 && <span>{midN}</span>}
                              </div>
                            )}
                            {lowN > 0 && (
                              <div
                                className="seg low"
                                style={{ height: `${lowPct}%` }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setColIndex(idx);
                                  setBand(0);
                                }}
                              >
                                {lowPct >= 12 && <span>{lowN}</span>}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <span className="stacked-col-label">
                        {st.col.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="histogram-wrap">
              <div className="histogram-legend-note">
                <span>Vùng đỏ (&lt; 5,0 điểm)</span>
                <span className="hist-divider-label">Ngưỡng 5,0</span>
                <span>Vùng đạt &amp; tốt (≥ 5,0 điểm)</span>
              </div>
              <div className="histogram-bars">
                {histogram.bins.map((b, idx) => {
                  const pct = Math.round(
                    (b.entries.length / histogram.maxCount) * 100,
                  );
                  const isSel = histBinIdx === idx;
                  return (
                    <button
                      key={b.label}
                      type="button"
                      className={`hist-col ${isSel ? "selected" : ""} ${idx === 2 ? "threshold-edge" : ""}`}
                      onClick={() => setHistBinIdx(idx)}
                    >
                      <span
                        className="hist-count"
                        style={{ color: b.entries.length ? b.color : "#9ca3af" }}
                      >
                        {b.entries.length}
                      </span>
                      <div className="hist-track">
                        <div
                          className="hist-fill"
                          style={{
                            height: b.entries.length ? `${Math.max(8, pct)}%` : "0%",
                            background: b.color,
                          }}
                        />
                      </div>
                      <span className="hist-label">{b.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Roster */}
        <aside className="grade-roster">
          <div className="grade-roster-header">
            <div className="grade-roster-title">
              <div>
                <h3>{rosterTitle}</h3>
                <p>{rosterSubtitle}</p>
              </div>
              <span
                className="roster-band-pill"
                style={{ color: rosterPill.color, background: rosterPill.bg }}
              >
                {rosterPill.text}
              </span>
            </div>
            <label className="search-input">
              <Search size={15} />
              <input
                type="search"
                aria-label="Tìm học sinh"
                placeholder="Tìm tên hoặc mã học sinh…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            {analytics.wholeLowItems.length > 0 &&
              ((chartMode === "stacked" && band === 0) ||
                (chartMode === "histogram" && histBinIdx <= 2)) && (
                <div className="roster-red-alert-bar">
                  <div className="roster-red-alert-info">
                    <strong>
                      {redWithEmailCount}/{analytics.wholeLowItems.length}
                    </strong>{" "}
                    HS &lt; 5 có email
                  </div>
                  <button
                    type="button"
                    className="roster-email-send-all"
                    onClick={() => setEmailModal({})}
                  >
                    <Send size={12} />
                    Gửi cả bảng điểm
                  </button>
                </div>
              )}
          </div>

          <div className="grade-roster-list">
            {!filteredRoster.length && (
              <p className="roster-empty">
                {rosterSource.length
                  ? "Không tìm thấy học sinh phù hợp."
                  : "Không có học sinh trong nhóm này."}
              </p>
            )}
            {filteredRoster.map(({ student: s, score, tags, colLabel }, idx) => {
              const { email, phone } = contacts(s);
              const mailLog = emailLogsQuery.data?.latestByStudent?.[s.id];
              const mailAttempts =
                emailLogsQuery.data?.attemptsByStudent?.[s.id] ?? 0;
              const isLowStudent = analytics.wholeLowItems.some(
                (i) => i.student.id === s.id,
              );
              return (
                <article key={`${s.id}-${idx}`} className="roster-card">
                  <div className="roster-card-top">
                    <strong className="roster-name">
                      {s.name || s.externalId}
                    </strong>
                    <span
                      className="roster-score"
                      style={{
                        color: rosterPill.color,
                        background: rosterPill.bg,
                      }}
                    >
                      {tags
                        ? `${tags.length} cột < 5`
                        : `${score.toLocaleString("vi-VN")} điểm`}
                    </span>
                  </div>
                  <div className="roster-meta">
                    <span>{s.externalId}</span>
                    {s.homeroom && <span>· {s.homeroom}</span>}
                    {colLabel && <span>· {colLabel}</span>}
                  </div>
                  {tags && tags.length > 0 && (
                    <div className="roster-low-tags">
                      {tags.map((t) => (
                        <span key={t.key}>
                          {t.shortLabel}: {t.score.toLocaleString("vi-VN")}đ
                        </span>
                      ))}
                    </div>
                  )}
                  {(email || phone) && (
                    <div className="roster-contacts">
                      {email && (
                        <a href={`mailto:${email}`}>
                          <Mail size={12} /> {email}
                        </a>
                      )}
                      {phone && (
                        <a href={`tel:${phone}`}>
                          <Phone size={12} /> {phone}
                        </a>
                      )}
                    </div>
                  )}
                  {isLowStudent && mailLog && (
                    <div>
                      <span
                        className={`roster-mail-status ${mailLog.status}`}
                        title={mailLog.errorMessage || undefined}
                      >
                        {mailLog.status === "sent" ? (
                          <>
                            <CheckCircle2 size={11} />
                            Đã gửi
                            {mailAttempts > 1 ? ` (lần ${mailAttempts})` : ""} ·{" "}
                            {new Date(mailLog.sentAt).toLocaleString("vi-VN", {
                              hour: "2-digit",
                              minute: "2-digit",
                              day: "2-digit",
                              month: "2-digit",
                            })}
                          </>
                        ) : (
                          <>Gửi lỗi · có thể gửi lại</>
                        )}
                      </span>
                    </div>
                  )}
                  {editing === s.id ? (
                    <form className="roster-edit-form" onSubmit={submitContact}>
                      <label>
                        Email
                        <input
                          name="email"
                          type="email"
                          placeholder="email@example.com"
                          defaultValue={email}
                        />
                      </label>
                      <label>
                        Số điện thoại
                        <input
                          name="phone"
                          type="tel"
                          placeholder="09xx xxx xxx"
                          defaultValue={phone}
                        />
                      </label>
                      {error && (
                        <p className="form-error" role="alert">
                          {error}
                        </p>
                      )}
                      <div className="roster-edit-actions">
                        <button
                          className="button primary small"
                          disabled={saving}
                        >
                          Lưu
                        </button>
                        <button
                          className="button secondary small"
                          type="button"
                          disabled={saving}
                          onClick={() => edit("")}
                        >
                          Hủy
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="roster-card-actions-row">
                      <button
                        type="button"
                        className="roster-edit-trigger"
                        onClick={() => {
                          edit(s.id);
                          fail("");
                        }}
                      >
                        {email || phone ? (
                          <>
                            <Pencil size={11} /> Sửa liên hệ
                          </>
                        ) : (
                          <>
                            <Plus size={12} /> Thêm liên hệ
                          </>
                        )}
                      </button>
                      {isLowStudent && email && (
                        <button
                          type="button"
                          className={`roster-mail-btn ${mailLog?.status === "sent" ? "resend" : ""}`}
                          onClick={() => setEmailModal({ selectedIds: [s.id] })}
                        >
                          {mailLog?.status === "sent" ||
                          mailLog?.status === "failed" ? (
                            <>
                              <RotateCcw size={11} /> Gửi lại
                            </>
                          ) : (
                            <>
                              <Send size={11} /> Gửi email
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </aside>
      </div>

      {emailModal && clsData && (
        <EmailAlertModal
          cls={clsData}
          items={analytics.wholeLowItems}
          initialSelectedIds={emailModal.selectedIds}
          emailLogs={emailLogsQuery.data}
          onClose={() => setEmailModal(null)}
          onRefreshContacts={async () => {
            await query.refetch();
          }}
        />
      )}
    </div>
  );
}
