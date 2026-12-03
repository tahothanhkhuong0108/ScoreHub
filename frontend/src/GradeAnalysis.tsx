import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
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
import { EmailAlertModal, type LowScoreItem } from "./EmailAlertModal";
import type {
  ClassDetail,
  ClassEmailLogs,
  ClassSummary,
  Student,
} from "./types";
import "./grade-analysis.css";

const bands = [
  { label: "Điểm < 5", short: "< 5", color: "#dc4059", bg: "#fff1f3" },
  { label: "5 ≤ Điểm < 8", short: "5 – < 8", color: "#a66709", bg: "#fff8eb" },
  { label: "Điểm ≥ 8", short: "≥ 8", color: "#087b63", bg: "#edf8f4" },
];

function columnLabel(label: string) {
  const key = label.toLowerCase().replace(/\s+/g, "");
  const frequent = key.match(/^đđgtx(\d+)$/);
  if (frequent) return `Điểm thường xuyên ${frequent[1]}`;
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
  return label.length > 12 ? `${label.slice(0, 11)}…` : label;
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
    email: String(s.extraFields?.Email ?? find(/e-?mail/i)),
    phone: String(s.extraFields?.SĐT ?? find(/sđt|điện thoại|phone|mobile/i)),
  };
}

export function GradeAnalysis({ classes }: { classes: ClassSummary[] }) {
  const [chosen, choose] = useState("");
  const cls = classes.find((c) => c.id === chosen) ?? classes[0];
  return (
    <section className="panel grade-analysis">
      <div className="panel-heading">
        <div>
          <h2>Phân tích điểm theo lớp</h2>
          <p>
            Chọn khoảng điểm hoặc bấm trực tiếp vào cột để xem danh sách học
            sinh.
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
                {c.description ? `${c.description} · ${c.name}` : c.name}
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
  const [band, setBand] = useState(1);
  const [index, setIndex] = useState(-1);
  const [search, setSearch] = useState("");
  const [editing, edit] = useState("");
  const [error, fail] = useState("");
  const [saving, save] = useState(false);
  const [emailModal, setEmailModal] = useState<{
    selectedIds?: string[];
  } | null>(null);

  if (query.isPending) return <Spinner />;
  if (query.error)
    return <ErrorBox error={query.error} retry={() => void query.refetch()} />;

  const { students } = query.data;
  const columns = query.data.columns.map((c) => ({
    ...c,
    fullLabel: columnLabel(c.label),
    shortLabel: shortColumnLabel(c.label),
  }));
  if (!columns.length)
    return <div className="grade-empty">Lớp chưa có cột điểm.</div>;

  const data = columns.map((col) => {
    const groups: { student: Student; score: number }[][] = [[], [], []];
    for (const student of students) {
      const cell = student.cells.find((c) => c.columnKey === col.key);
      const raw = String(cell?.finalGrade ?? cell?.expectedValue ?? "")
        .trim()
        .replace(",", ".");
      if (!/^\d+(\.\d+)?$/.test(raw) || Number(raw) > 10) continue;
      const score = Number(raw);
      groups[score < 5 ? 0 : score < 8 ? 1 : 2].push({ student, score });
    }
    return groups;
  });

  const first = data.findIndex((groups) => groups[band].length > 0);
  const selected = Math.min(
    index < 0 ? Math.max(first, 0) : index,
    columns.length - 1,
  );
  const activeCol = columns[selected];
  const group = data[selected][band];
  const rows = group.filter(({ student }) => {
    const { email, phone } = contacts(student);
    return searchable(
      [student.name, student.externalId, student.homeroom, email, phone].join(
        " ",
      ),
    ).includes(searchable(search.trim()));
  });

  const max = Math.max(
    1,
    ...data.flatMap((groups) => groups.map((g) => g.length)),
  );
  const ticks = [...new Set([0, Math.round(max / 2), max])];
  const padLeft = 40;
  const padRight = 28;
  const stepWidth = columns.length > 6 ? 70 : 96;
  const width = Math.max(
    520,
    padLeft + padRight + Math.max(0, columns.length - 1) * stepWidth + 56,
  );
  const x = (i: number) =>
    columns.length === 1
      ? width / 2
      : padLeft +
    28 +
    (i * (width - padLeft - padRight - 56)) / (columns.length - 1);
  const plotHeight = 328;
  const plotTop = 30;
  const baseline = 286;
  const y = (n: number) => baseline - ((baseline - plotTop) * n) / max;

  function pick(b: number, i: number) {
    setBand(b);
    setIndex(i);
    edit("");
    fail("");
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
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

  const activeBand = bands[band];
  const isRedBand = band === 0;
  const redItems: LowScoreItem[] = isRedBand
    ? group.map(({ student, score }) => {
        const { email, phone } = contacts(student);
        return { student, score, email, phone };
      })
    : [];
  const redWithEmailCount = redItems.filter((i) => i.email).length;

  return (
    <div className="analysis-columns">
      <div className="analysis-chart">
        <div className="grade-toolbar">
          <div className="grade-legend" role="tablist" aria-label="Nhóm điểm">
            {bands.map((b, k) => {
              const count = data[selected][k].length;
              return (
                <button
                  key={b.label}
                  type="button"
                  aria-pressed={band === k}
                  onClick={() =>
                    pick(k, data[selected][k].length ? selected : -1)
                  }
                  style={{ color: b.color }}
                >
                  <span
                    className="legend-dot"
                    style={{ background: b.color }}
                  />
                  <span>{b.label}</span>
                  <strong className="legend-count">{count}</strong>
                </button>
              );
            })}
          </div>
          <label className="grade-column">
            <span>Cột điểm</span>
            <select
              value={selected}
              onChange={(e) => pick(band, Number(e.target.value))}
            >
              {columns.map((c, i) => (
                <option key={c.key} value={i}>
                  {c.fullLabel}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grade-plot">
          <svg
            viewBox={`0 0 ${width} ${plotHeight}`}
            style={{ minWidth: Math.min(width, 540) }}
            aria-label="Số học sinh theo nhóm điểm"
          >
            <defs>
              <linearGradient id={`area-${id}`} x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={activeBand.color}
                  stopOpacity="0.16"
                />
                <stop
                  offset="100%"
                  stopColor={activeBand.color}
                  stopOpacity="0"
                />
              </linearGradient>
            </defs>

            {ticks.map((n) => (
              <g key={n}>
                <text className="axis-tick" x="6" y={y(n) + 4}>
                  {n}
                </text>
                <line
                  x1={padLeft}
                  x2={width - padRight}
                  y1={y(n)}
                  y2={y(n)}
                  stroke={n === 0 ? "#dfe3e8" : "#eef0f3"}
                  strokeDasharray={n === 0 ? undefined : "3 3"}
                />
              </g>
            ))}

            <rect
              x={x(selected) - 26}
              y={plotTop - 10}
              width={52}
              height={baseline - plotTop + 14}
              rx={6}
              fill="#f3f6f4"
            />

            {columns.map((c, i) => (
              <text
                key={c.key}
                x={x(i)}
                y={baseline + 22}
                textAnchor="middle"
                className={i === selected ? "x-label active" : "x-label"}
                role="button"
                tabIndex={0}
                aria-label={c.fullLabel}
                aria-pressed={i === selected}
                onClick={() => pick(band, i)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    pick(band, i);
                  }
                }}
              >
                <title>{c.fullLabel}</title>
                {columns.length > 5 ? c.shortLabel : c.fullLabel}
              </text>
            ))}

            {(() => {
              const areaPath = data
                .map((grp, i) => {
                  const count = grp[band].length;
                  if (!count || !data[i + 1]?.[band].length) return "";
                  return `M${x(i)},${y(0)} L${x(i)},${y(count)} L${x(i + 1)},${y(data[i + 1][band].length)} L${x(i + 1)},${y(0)} Z`;
                })
                .join(" ");
              return <path d={areaPath} fill={`url(#area-${id})`} />;
            })()}

            {bands.map((b, k) => {
              const points = data.map((g, i) =>
                g[k].length ? [x(i), y(g[k].length)] : null,
              );
              const linePath = points
                .map((point, i) =>
                  point ? `${points[i - 1] ? "L" : "M"}${point.join(",")}` : "",
                )
                .join(" ");
              const isSelectedBand = band === k;
              return (
                <g
                  key={b.label}
                  style={{ cursor: "pointer" }}
                  opacity={isSelectedBand ? 1 : 0.45}
                >
                  <path
                    d={linePath}
                    fill="none"
                    stroke={b.color}
                    strokeWidth={isSelectedBand ? 2.75 : 1.75}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  <path
                    d={linePath}
                    fill="none"
                    stroke="transparent"
                    strokeWidth="14"
                    onClick={(e) => {
                      const svg = e.currentTarget.ownerSVGElement!;
                      const point = svg.createSVGPoint();
                      point.x = e.clientX;
                      point.y = e.clientY;
                      const px = point.matrixTransform(
                        svg.getScreenCTM()!.inverse(),
                      ).x;
                      pick(
                        k,
                        columns.reduce(
                          (near, _, i) =>
                            Math.abs(x(i) - px) < Math.abs(x(near) - px)
                              ? i
                              : near,
                          0,
                        ),
                      );
                    }}
                  />
                  {data.map((g, i) => {
                    const count = g[k].length;
                    if (!count) return null;
                    const cx = x(i);
                    const cy = y(count);
                    const isActivePoint = isSelectedBand && i === selected;
                    return (
                      <g key={i} onClick={() => pick(k, i)}>
                        {isActivePoint && (
                          <circle
                            cx={cx}
                            cy={cy}
                            r={10}
                            fill={b.color}
                            opacity={0.16}
                          />
                        )}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={isActivePoint ? 5.5 : 4}
                          fill={b.color}
                          stroke="#fff"
                          strokeWidth="1.75"
                        >
                          <title>
                            {columns[i].fullLabel} · {b.label} · {count} học
                            sinh
                          </title>
                        </circle>
                        {isSelectedBand && (
                          <text
                            x={cx}
                            y={cy - 10}
                            textAnchor="middle"
                            className="point-label"
                            fill={b.color}
                          >
                            {count}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      <aside className="grade-roster">
        <div className="grade-roster-header">
          <div className="grade-roster-title">
            <div>
              <h3>{group.length} học sinh</h3>
              <p>{activeCol.fullLabel}</p>
            </div>
            <span
              className="roster-band-pill"
              style={{ color: activeBand.color, background: activeBand.bg }}
            >
              {activeBand.short}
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
          {isRedBand && group.length > 0 && (
            <div className="roster-red-alert-bar">
              <div className="roster-red-alert-info">
                <strong>{redWithEmailCount}/{group.length}</strong> HS có email
              </div>
              <button
                type="button"
                className="roster-email-send-all"
                onClick={() => setEmailModal({})}
              >
                <Send size={12} />
                Gửi email (&lt; 5đ)
              </button>
            </div>
          )}
        </div>
        <div className="grade-roster-list">
          {!rows.length && (
            <p className="roster-empty">
              {group.length
                ? "Không tìm thấy học sinh phù hợp."
                : "Không có học sinh trong khoảng điểm này."}
            </p>
          )}
          {rows.map(({ student: s, score }) => {
            const { email, phone } = contacts(s);
            const mailLog = emailLogsQuery.data?.latestByStudent?.[s.id];
            const mailAttempts = emailLogsQuery.data?.attemptsByStudent?.[s.id] ?? 0;
            return (
              <article key={s.id} className="roster-card">
                <div className="roster-card-top">
                  <strong className="roster-name">
                    {s.name || s.externalId}
                  </strong>
                  <span
                    className="roster-score"
                    style={{
                      color: activeBand.color,
                      background: activeBand.bg,
                    }}
                  >
                    {score.toLocaleString("vi-VN")} điểm
                  </span>
                </div>
                <div className="roster-meta">
                  <span>{s.externalId}</span>
                  {s.homeroom && <span>· {s.homeroom}</span>}
                </div>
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
                {isRedBand && mailLog && (
                  <div>
                    <span
                      className={`roster-mail-status ${mailLog.status}`}
                      title={mailLog.errorMessage || undefined}
                    >
                      {mailLog.status === "sent" ? (
                        <>
                          <CheckCircle2 size={11} />
                          Đã gửi{mailAttempts > 1 ? ` (lần ${mailAttempts})` : ""} ·{" "}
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
                  <form className="roster-edit-form" onSubmit={submit}>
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
                    {isRedBand && email && (
                      <button
                        type="button"
                        className={`roster-mail-btn ${mailLog?.status === "sent" ? "resend" : ""}`}
                        onClick={() => setEmailModal({ selectedIds: [s.id] })}
                      >
                        {mailLog?.status === "sent" || mailLog?.status === "failed" ? (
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
      {emailModal && isRedBand && (
        <EmailAlertModal
          cls={query.data}
          column={activeCol}
          items={redItems}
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
