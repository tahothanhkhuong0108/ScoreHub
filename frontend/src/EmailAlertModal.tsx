import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  LoaderCircle,
  Mail,
  Pencil,
  RotateCcw,
  Send,
  Settings2,
  UserPlus,
  X,
} from "lucide-react";
import { patch, post } from "./api";
import { useUser } from "./App";
import { useToast } from "./ui";
import type {
  ClassDetail,
  ClassEmailLogs,
  Student,
} from "./types";
import "./email-alert.css";

export type LowScoreColumnInfo = {
  key: string;
  shortLabel: string;
  fullLabel: string;
  score: number;
};

export type LowScoreItem = {
  student: Student;
  /** Lowest score among < 5 columns, used for badge summary */
  minScore: number;
  /** All columns where this student scored < 5 */
  lowColumns: LowScoreColumnInfo[];
  email: string;
  phone: string;
};

type SendResultItem = {
  studentId: string;
  studentName: string;
  externalId: string;
  toEmail: string;
  status: "sent" | "failed" | "skipped";
  error?: string;
  attemptCount?: number;
  sentAt?: string;
};

type SendResponse = {
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  results: SendResultItem[];
};

const DEFAULT_MESSAGE = [
  "Kính gửi phụ huynh và em {ten_hoc_sinh},",
  "",
  "Giáo viên phụ trách xin gửi thông báo bảng điểm học tập {mon_va_lop}.",
  "Hiện tại em có điểm dưới ngưỡng 5 ở các mục: {cac_cot_duoi_5}. Gia đình và em vui lòng xem chi tiết toàn bộ bảng điểm bên dưới cùng tệp Excel đính kèm để kịp thời ôn tập và cải thiện trong thời gian tới.",
  "",
  "Trân trọng,",
].join("\n");

function friendlyColLabel(label: string) {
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

function cleanSubject(cls: Pick<ClassDetail, "subject">) {
  const s = (cls.subject || "").trim();
  if (!s || /^tài liệu tải lên$/i.test(s)) return "";
  return s;
}

function formatClassLabel(name: string) {
  const n = (name || "").trim();
  if (!n) return "";
  return /^lớp\b/i.test(n) ? n : `lớp ${n}`;
}

function parseNum(raw: string | null | undefined): number | null {
  const s = String(raw ?? "")
    .trim()
    .replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= 10 ? n : null;
}

function safeExcelFilename(student: Student) {
  const slug = (student.name || student.externalId || "hoc-sinh")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "d")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  const code = String(student.externalId || "HS")
    .replace(/[^a-zA-Z0-9_-]+/g, "")
    .slice(0, 20);
  return `Bang_diem_${code}${slug ? `_${slug}` : ""}.xlsx`;
}

function interpolate(tpl: string, vars: Record<string, string>) {
  return tpl.replace(/\{([a-z0-9_]+)\}/gi, (m, k) => {
    const key = String(k).toLowerCase();
    return Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : m;
  });
}

function formatSentTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
  });
}

export function EmailAlertModal({
  cls,
  items,
  initialSelectedIds,
  emailLogs,
  onClose,
  onRefreshContacts,
}: {
  cls: ClassDetail;
  items: LowScoreItem[];
  initialSelectedIds?: string[];
  emailLogs?: ClassEmailLogs;
  onClose: () => void;
  onRefreshContacts: () => Promise<void>;
}) {
  const user = useUser();
  const toast = useToast();
  const client = useQueryClient();

  const withEmail = useMemo(() => items.filter((i) => Boolean(i.email)), [items]);
  const withoutEmail = useMemo(() => items.filter((i) => !i.email), [items]);

  const [listTab, setListTab] = useState<"has_email" | "no_email">(() =>
    withEmail.length > 0 ? "has_email" : "no_email",
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    if (initialSelectedIds?.length) {
      return new Set(
        initialSelectedIds.filter((id) =>
          withEmail.some((i) => i.student.id === id),
        ),
      );
    }
    return new Set(withEmail.map((i) => i.student.id));
  });
  const [focusedId, setFocusedId] = useState<string>(
    initialSelectedIds?.[0] ||
      withEmail[0]?.student.id ||
      withoutEmail[0]?.student.id ||
      "",
  );
  const [rightTab, setRightTab] = useState<"preview" | "compose">("preview");
  const subjText = cleanSubject(cls);
  const defaultSubj = `[Thông báo học tập] Bảng điểm${subjText ? ` môn ${subjText}` : ""} - ${cls.name} · {ten_hoc_sinh}`;
  const [subject, setSubject] = useState(defaultSubj);
  const [message, setMessage] = useState(DEFAULT_MESSAGE);
  const [attachExcel, setAttachExcel] = useState(true);
  const [savingStudentId, setSavingStudentId] = useState("");
  const [lastReport, setLastReport] = useState<SendResponse | null>(null);

  // If all missing emails get filled, auto-switch to the "Có Email" list cleanly
  useEffect(() => {
    if (listTab === "no_email" && withoutEmail.length === 0 && withEmail.length > 0) {
      setListTab("has_email");
    }
  }, [listTab, withoutEmail.length, withEmail.length]);

  const focusedItem =
    items.find((i) => i.student.id === focusedId) ||
    withEmail[0] ||
    withoutEmail[0] ||
    null;

  const sendMutation = useMutation({
    mutationFn: (studentIds: string[]) =>
      post<SendResponse>(`/classes/${cls.id}/send-low-score-emails`, {
        studentIds,
        subject: subject.trim(),
        message: message.trim(),
        attachExcel,
      }),
    onSuccess: (res) => {
      setLastReport(res);
      void client.invalidateQueries({ queryKey: ["class-email-logs", cls.id] });
      if (res.sentCount > 0 && res.failedCount === 0) {
        toast(`Đã gửi thành công ${res.sentCount} email bảng điểm (< 5đ).`);
      } else if (res.sentCount > 0 && res.failedCount > 0) {
        toast(
          `Đã gửi ${res.sentCount} email, ${res.failedCount} email thất bại (có thể bấm Gửi lại).`,
          true,
        );
      } else {
        toast(
          res.results[0]?.error || "Không gửi được email. Vui lòng kiểm tra lại.",
          true,
        );
      }
    },
    onError: (err) => toast((err as Error).message, true),
  });

  function toggleStudent(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function saveInlineEmail(
    e: FormEvent<HTMLFormElement>,
    item: LowScoreItem,
  ) {
    e.preventDefault();
    const form = e.currentTarget;
    const formData = new FormData(form);
    const email = String(formData.get("email") || "").trim();
    if (!email) return;
    setSavingStudentId(item.student.id);
    try {
      await patch(`/classes/${cls.id}/students/${item.student.id}/contact`, {
        email,
        phone: item.phone,
      });
      await onRefreshContacts();
      setSelectedIds((prev) => new Set(prev).add(item.student.id));
      setFocusedId(item.student.id);
      form.reset();
      toast(
        `Đã thêm email cho ${item.student.name || item.student.externalId} và chuyển sang mục Có Email.`,
      );
    } catch (err) {
      toast((err as Error).message, true);
    } finally {
      setSavingStudentId("");
    }
  }

  const sendableSelectedIds = useMemo(
    () =>
      withEmail
        .filter((i) => selectedIds.has(i.student.id))
        .map((i) => i.student.id),
    [withEmail, selectedIds],
  );

  // Build live preview data for the focused student (whole gradebook)
  const preview = useMemo(() => {
    if (!focusedItem) return null;
    const s = focusedItem.student;
    const scoreRows = cls.columns.map((c) => {
      const cell = s.cells.find((x) => x.columnKey === c.key);
      const raw = String(cell?.finalGrade ?? cell?.expectedValue ?? "").trim();
      return {
        key: c.key,
        label: friendlyColLabel(c.label),
        raw,
        numeric: parseNum(raw),
      };
    });
    const lowCols = scoreRows.filter(
      (r) =>
        (r.numeric !== null && r.numeric < 5) ||
        String(r.raw ?? "").trim().toUpperCase() === "CĐ",
    );
    const lowSummary = lowCols
      .map(
        (c) =>
          `${c.label} (${c.numeric !== null ? c.numeric.toLocaleString("vi-VN") : c.raw})`,
      )
      .join(", ");
    const lopRaw = s.homeroom || cls.name;
    const monVaLop = [subjText ? `môn ${subjText}` : "", formatClassLabel(lopRaw)]
      .filter(Boolean)
      .join(" của ");

    const vars: Record<string, string> = {
      ten_hoc_sinh: s.name || s.externalId,
      ma_hoc_sinh: s.externalId || "—",
      lop: lopRaw,
      mon_hoc: subjText || cls.name,
      mon_va_lop: monVaLop || cls.name,
      hoc_ky: cls.term || "",
      cot_diem: lowCols[0]?.label || "bảng điểm",
      diem: focusedItem.minScore.toLocaleString("vi-VN"),
      cac_cot_duoi_5: lowSummary || "chưa có",
    };
    return {
      student: s,
      email: focusedItem.email,
      scoreRows,
      lowCols,
      renderedSubject: interpolate(subject, vars),
      renderedMessage: interpolate(message, vars),
      filename: safeExcelFilename(s),
    };
  }, [focusedItem, cls, subjText, subject, message]);

  const failedIdsFromLastRun = useMemo(
    () =>
      lastReport?.results
        .filter((r) => r.status === "failed")
        .map((r) => r.studentId) ?? [],
    [lastReport],
  );

  return (
    <div
      className="modal-backdrop email-alert-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !sendMutation.isPending) onClose();
      }}
    >
      <div
        className="modal modal-wide email-alert-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="email-modal-title"
      >
        <div className="email-modal-head">
          <div className="email-modal-title-wrap">
            <div className="email-modal-icon">
              <Mail size={18} />
            </div>
            <div>
              <h2 id="email-modal-title">Gửi bảng điểm cảnh báo (&lt; 5 điểm)</h2>
              <p>
                {cls.name}
                {subjText ? ` · Môn ${subjText}` : ""} ·{" "}
                <strong>{items.length} học sinh</strong> có điểm dưới 5 trên toàn
                bảng điểm
              </p>
            </div>
          </div>
          <div className="email-modal-head-right">
            {user.hasSmtpConfig ? (
              <span className="smtp-status-chip ready">
                <CheckCircle2 size={13} />
                {user.smtpEmail}
              </span>
            ) : (
              <Link
                to="/settings?tab=smtp"
                className="smtp-status-chip warning"
                onClick={onClose}
              >
                <Settings2 size={13} />
                Chưa cấu hình SMTP
              </Link>
            )}
            <button
              type="button"
              className="icon-button"
              aria-label="Đóng"
              disabled={sendMutation.isPending}
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {!user.hasSmtpConfig && (
          <div className="email-smtp-banner">
            <AlertCircle size={17} />
            <div>
              <strong>Chưa kết nối Google SMTP.</strong> Bạn cần nhập Gmail và{" "}
              <strong>Google App Password (16 ký tự)</strong> trong Cài đặt trước
              khi gửi email.
            </div>
            <Link
              to="/settings?tab=smtp"
              className="button primary small"
              onClick={onClose}
            >
              Cấu hình ngay
            </Link>
          </div>
        )}

        {lastReport && (
          <div
            className={`email-result-banner ${lastReport.failedCount > 0 ? "has-error" : "all-ok"}`}
          >
            <div className="email-result-summary">
              {lastReport.failedCount === 0 ? (
                <CheckCircle2 size={17} />
              ) : (
                <AlertCircle size={17} />
              )}
              <span>
                Đã gửi <strong>{lastReport.sentCount}</strong> email thành công
                {lastReport.failedCount > 0 && (
                  <>
                    {" "}
                    · <strong>{lastReport.failedCount}</strong> thất bại
                  </>
                )}
              </span>
            </div>
            {failedIdsFromLastRun.length > 0 && (
              <button
                type="button"
                className="button secondary small"
                disabled={sendMutation.isPending}
                onClick={() => sendMutation.mutate(failedIdsFromLastRun)}
              >
                <RotateCcw size={13} />
                Gửi lại {failedIdsFromLastRun.length} email lỗi
              </button>
            )}
          </div>
        )}

        <div className="email-modal-body">
          {/* LEFT COLUMN: Clean 2-tab separation */}
          <aside className="email-recipients-pane">
            <div className="email-pane-header">
              <div className="email-two-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={listTab === "has_email"}
                  className={listTab === "has_email" ? "active" : ""}
                  onClick={() => setListTab("has_email")}
                >
                  <Mail size={13} />
                  Có Email <span>{withEmail.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={listTab === "no_email"}
                  className={listTab === "no_email" ? "active warn" : ""}
                  onClick={() => setListTab("no_email")}
                >
                  <UserPlus size={13} />
                  Chưa có Email <span>{withoutEmail.length}</span>
                </button>
              </div>

              {listTab === "has_email" && withEmail.length > 0 && (
                <div className="email-select-bar">
                  <span>
                    Đã tick <strong>{sendableSelectedIds.length}</strong>/
                    {withEmail.length}
                  </span>
                  <div>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() =>
                        setSelectedIds(
                          new Set(withEmail.map((i) => i.student.id)),
                        )
                      }
                    >
                      Chọn tất cả
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setSelectedIds(new Set())}
                    >
                      Bỏ chọn
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="email-recipients-list">
              {listTab === "has_email" ? (
                withEmail.length === 0 ? (
                  <div className="email-empty-list">
                    Chưa có học sinh nào có email. Hãy chuyển sang mục{" "}
                    <strong>Chưa có Email ({withoutEmail.length})</strong> để nhập
                    nhanh — lưu xong sẽ tự chuyển qua đây.
                  </div>
                ) : (
                  withEmail.map((item) => {
                    const s = item.student;
                    const checked = selectedIds.has(s.id);
                    const isFocused = focusedItem?.student.id === s.id;
                    const log = emailLogs?.latestByStudent?.[s.id];
                    const attempts = emailLogs?.attemptsByStudent?.[s.id] ?? 0;
                    const lastRunRes = lastReport?.results.find(
                      (r) => r.studentId === s.id,
                    );
                    return (
                      <div
                        key={s.id}
                        className={`email-recipient-card ${isFocused ? "focused" : ""}`}
                        onClick={() => setFocusedId(s.id)}
                      >
                        <div className="email-recipient-top">
                          <label
                            className="email-check-wrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleStudent(s.id)}
                            />
                            <span className="email-recipient-name">
                              {s.name || s.externalId}
                            </span>
                          </label>
                          <span className="email-score-badge">
                            {item.lowColumns.length} cột &lt; 5
                          </span>
                        </div>

                        <div className="email-recipient-sub">
                          <span>{s.externalId}</span>
                          <span className="email-addr">{item.email}</span>
                        </div>

                        <div className="email-low-col-tags">
                          {item.lowColumns.map((lc) => (
                            <span key={lc.key}>
                              {lc.shortLabel}: {lc.score.toLocaleString("vi-VN")}đ
                            </span>
                          ))}
                        </div>

                        <div className="email-recipient-footer">
                          {lastRunRes?.status === "failed" ? (
                            <span
                              className="email-log-pill failed"
                              title={lastRunRes.error}
                            >
                              Lỗi: {lastRunRes.error}
                            </span>
                          ) : log?.status === "sent" ? (
                            <span className="email-log-pill sent">
                              <CheckCircle2 size={11} />
                              Đã gửi {attempts > 1 ? `(lần ${attempts})` : ""} ·{" "}
                              {formatSentTime(log.sentAt)}
                            </span>
                          ) : log?.status === "failed" ? (
                            <span
                              className="email-log-pill failed"
                              title={log.errorMessage}
                            >
                              Gửi lỗi trước đó
                            </span>
                          ) : (
                            <span className="email-log-pill idle">Chưa gửi</span>
                          )}

                          {log?.status === "sent" && (
                            <button
                              type="button"
                              className="email-inline-resend"
                              disabled={!user.hasSmtpConfig || sendMutation.isPending}
                              onClick={(e) => {
                                e.stopPropagation();
                                sendMutation.mutate([s.id]);
                              }}
                            >
                              <RotateCcw size={11} /> Gửi lại
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )
              ) : withoutEmail.length === 0 ? (
                <div className="email-empty-list">
                  Tất cả học sinh dưới 5 điểm đã có địa chỉ email!
                </div>
              ) : (
                withoutEmail.map((item) => {
                  const s = item.student;
                  const isFocused = focusedItem?.student.id === s.id;
                  const isSaving = savingStudentId === s.id;
                  return (
                    <div
                      key={s.id}
                      className={`email-recipient-card no-email ${isFocused ? "focused" : ""}`}
                      onClick={() => setFocusedId(s.id)}
                    >
                      <div className="email-recipient-top">
                        <strong className="email-recipient-name">
                          {s.name || s.externalId}
                        </strong>
                        <span className="email-score-badge">
                          {item.lowColumns.length} cột &lt; 5
                        </span>
                      </div>
                      <div className="email-recipient-sub no-pad">
                        <span>{s.externalId}</span>
                        {item.lowColumns.map((lc) => (
                          <span key={lc.key} className="email-mini-red">
                            {lc.shortLabel}: {lc.score.toLocaleString("vi-VN")}đ
                          </span>
                        ))}
                      </div>
                      <form
                        className="email-inline-form no-pad"
                        onClick={(e) => e.stopPropagation()}
                        onSubmit={(e) => void saveInlineEmail(e, item)}
                      >
                        <input
                          name="email"
                          type="email"
                          required
                          placeholder="Nhập email để chuyển sang gửi…"
                          disabled={isSaving}
                        />
                        <button
                          type="submit"
                          className="button primary small"
                          disabled={isSaving}
                        >
                          {isSaving ? "…" : "Lưu"}
                        </button>
                      </form>
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* RIGHT COLUMN: Composer & Live Preview */}
          <section className="email-preview-pane">
            <div className="email-right-toolbar">
              <div className="email-mode-switch" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightTab === "preview"}
                  className={rightTab === "preview" ? "active" : ""}
                  onClick={() => setRightTab("preview")}
                >
                  <Eye size={14} />
                  Xem trước Email &amp; Excel
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightTab === "compose"}
                  className={rightTab === "compose" ? "active" : ""}
                  onClick={() => setRightTab("compose")}
                >
                  <Pencil size={14} />
                  Soạn tiêu đề &amp; lời nhắn
                </button>
              </div>
              {preview && (
                <span className="email-previewing-who">
                  Đang xem:{" "}
                  <strong>{preview.student.name || preview.student.externalId}</strong>
                </span>
              )}
            </div>

            {rightTab === "compose" ? (
              <div className="email-compose-form">
                <label>
                  <span>Tiêu đề email</span>
                  <input
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Tiêu đề email gửi đi..."
                  />
                </label>
                <label>
                  <span>Nội dung lời nhắn của giáo viên</span>
                  <textarea
                    rows={7}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                </label>
                <div className="email-var-chips">
                  <span>Chèn nhanh:</span>
                  {[
                    ["{ten_hoc_sinh}", "Tên HS"],
                    ["{ma_hoc_sinh}", "Mã HS"],
                    ["{lop}", "Lớp"],
                    ["{mon_hoc}", "Môn học"],
                    ["{cac_cot_duoi_5}", "Các cột < 5"],
                  ].map(([token, label]) => (
                    <button
                      key={token}
                      type="button"
                      onClick={() => setMessage((m) => `${m} ${token}`)}
                    >
                      {label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="reset-chip"
                    onClick={() => {
                      setSubject(defaultSubj);
                      setMessage(DEFAULT_MESSAGE);
                    }}
                  >
                    Khôi phục mẫu
                  </button>
                </div>
              </div>
            ) : (
              preview && (
                <div className="email-live-preview">
                  <div className="email-meta-bar">
                    <div>
                      <span>Người nhận:</span>{" "}
                      <strong>
                        {preview.email ||
                          "Chưa có email (nhập ở tab Chưa có Email bên trái)"}
                      </strong>
                    </div>
                    <div>
                      <span>Tiêu đề:</span>{" "}
                      <strong>{preview.renderedSubject}</strong>
                    </div>
                  </div>

                  {/* Realistic email card */}
                  <div className="email-card-mockup">
                    <div className="email-card-banner">
                      <div className="email-card-eyebrow">
                        SCOREHUB · THÔNG BÁO KẾT QUẢ HỌC TẬP
                      </div>
                      <h3>Phiếu báo điểm cá nhân</h3>
                      <p>
                        {cls.name}
                        {subjText ? ` · Môn ${subjText}` : ""}
                        {cls.term ? ` · ${cls.term}` : ""}
                      </p>
                    </div>

                    <div className="email-card-content">
                      <div className="email-student-info-box">
                        <div>
                          <strong>Học sinh:</strong>{" "}
                          {preview.student.name || preview.student.externalId}
                        </div>
                        <div>
                          <strong>Mã HS:</strong> {preview.student.externalId}
                          {preview.student.homeroom
                            ? ` · Lớp ${preview.student.homeroom}`
                            : ""}
                          {preview.student.birthDate
                            ? ` · NS: ${preview.student.birthDate}`
                            : ""}
                        </div>
                      </div>

                      <div className="email-rendered-text">
                        {preview.renderedMessage.split(/\r?\n/).map((line, i) =>
                          line.trim() ? (
                            <p key={i}>{line}</p>
                          ) : (
                            <div key={i} className="email-para-gap" />
                          ),
                        )}
                      </div>

                      {preview.lowCols.length > 0 && (
                        <div className="email-low-callout">
                          <div className="email-low-callout-title">
                            Cần lưu ý ({preview.lowCols.length} cột điểm dưới 5)
                          </div>
                          <div className="email-low-pills">
                            {preview.lowCols.map((c) => (
                              <span key={c.key}>
                                {c.label}:{" "}
                                {c.numeric !== null
                                  ? `${c.numeric.toLocaleString("vi-VN")} điểm`
                                  : c.raw}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="email-score-table-wrap">
                        <div className="email-score-table-title">
                          Bảng điểm chi tiết của học sinh
                        </div>
                        <table className="email-score-table">
                          <thead>
                            <tr>
                              <th>Cột điểm</th>
                              <th>Điểm</th>
                              <th>Đánh giá</th>
                            </tr>
                          </thead>
                          <tbody>
                            {preview.scoreRows.map((r) => {
                              const upperRaw = String(r.raw ?? "").trim().toUpperCase();
                              const isLetterFail = upperRaw === "CĐ";
                              const isLetterPass = upperRaw === "Đ";
                              const isLow = (r.numeric !== null && r.numeric < 5) || isLetterFail;
                              const isMid =
                                r.numeric !== null &&
                                r.numeric >= 5 &&
                                r.numeric < 8;
                              const isHigh = (r.numeric !== null && r.numeric >= 8) || isLetterPass;
                              return (
                                <tr
                                  key={r.key}
                                  className={isLow ? "low-row" : ""}
                                >
                                  <td>{r.label}</td>
                                  <td
                                    className={`num ${isLow ? "low" : isMid ? "mid" : isHigh ? "high" : ""}`}
                                  >
                                    {r.numeric !== null
                                      ? r.numeric.toLocaleString("vi-VN")
                                      : r.raw || "—"}
                                  </td>
                                  <td className="status-col">
                                    <span
                                      className={`score-status-pill ${isLow ? "low" : isMid ? "mid" : isHigh ? "high" : "ungraded"}`}
                                    >
                                      {isLetterFail
                                        ? "Chưa đạt (CĐ) · Cần cải thiện"
                                        : isLetterPass
                                          ? "Đạt (Đ)"
                                          : isLow
                                            ? "Dưới 5 · Cần cải thiện"
                                            : isMid
                                              ? "Đạt (5 – < 8)"
                                              : isHigh
                                                ? "Tốt (≥ 8)"
                                                : "Chưa có điểm"}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              )
            )}

            {/* Excel Attachment Card */}
            {preview && (
              <div className="email-excel-card">
                <label className="email-excel-toggle">
                  <input
                    type="checkbox"
                    checked={attachExcel}
                    onChange={(e) => setAttachExcel(e.target.checked)}
                  />
                  <div className="email-excel-icon">
                    <FileSpreadsheet size={18} />
                  </div>
                  <div className="email-excel-meta">
                    <strong>Đính kèm file Excel toàn bộ bảng điểm (.xlsx)</strong>
                    <span>{preview.filename}</span>
                  </div>
                </label>
                <a
                  className="button secondary small"
                  href={`/api/classes/${cls.id}/students/${preview.student.id}/report.xlsx`}
                  download={preview.filename}
                >
                  <Download size={14} />
                  Tải xem thử Excel
                </a>
              </div>
            )}
          </section>
        </div>

        <div className="email-modal-footer">
          <div className="email-footer-hint">
            {attachExcel
              ? "Mỗi học sinh nhận 1 email kèm file Excel toàn bộ bảng điểm cá nhân."
              : "Chỉ gửi nội dung bảng điểm HTML (không đính kèm tệp Excel)."}
          </div>
          <div className="email-footer-actions">
            <button
              type="button"
              className="button secondary"
              disabled={sendMutation.isPending}
              onClick={onClose}
            >
              Đóng
            </button>
            <button
              type="button"
              className="button primary email-send-btn"
              disabled={
                !user.hasSmtpConfig ||
                sendableSelectedIds.length === 0 ||
                sendMutation.isPending
              }
              onClick={() => sendMutation.mutate(sendableSelectedIds)}
            >
              {sendMutation.isPending ? (
                <>
                  <LoaderCircle className="spin" size={16} />
                  Đang gửi email…
                </>
              ) : (
                <>
                  <Send size={15} />
                  Gửi email ngay ({sendableSelectedIds.length} học sinh)
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
