import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Mail,
  RefreshCw,
  Save,
  Send,
  Settings2,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { api, patch, post } from "./api";
import { useUser } from "./App";
import { useToast, ErrorBox } from "./ui";
import "./email-alert.css";
export function SettingsPage() {
  const user = useUser(),
    toast = useToast(),
    client = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get("tab") || "profile";
  const [threshold, setThreshold] = useState(user.threshold),
    [key, setKey] = useState(""),
    [smtpEmail, setSmtpEmail] = useState(user.smtpEmail || ""),
    [smtpAppPassword, setSmtpAppPassword] = useState(""),
    [showSmtpPass, setShowSmtpPass] = useState(false),
    [loadingSmtpPass, setLoadingSmtpPass] = useState(false),
    [smtpSenderName, setSmtpSenderName] = useState(
      user.smtpSenderName || user.name || "",
    ),
    [smtpAutoSend, setSmtpAutoSend] = useState(Boolean(user.smtpAutoSend)),
    [tab, setTabState] = useState(
      ["profile", "ocr", "smtp", "gemini", "security"].includes(initialTab)
        ? initialTab
        : "profile",
    );
  function setTab(next: string) {
    setTabState(next);
    setSearchParams(next === "profile" ? {} : { tab: next }, { replace: true });
  }
  const health = useQuery({
    queryKey: ["worker-health"],
    queryFn: () => api<any>("/settings/health"),
    refetchInterval: 30000,
  });
  const save = useMutation({
    mutationFn: (body: unknown) => patch("/settings", body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["me"] });
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["overview"] });
      void client.invalidateQueries({ queryKey: ["class"] });
      toast("Đã lưu cài đặt.");
    },
    onError: (e) => toast(e.message, true),
  });
  const test = useMutation({
    mutationFn: () => post("/settings/gemini-test"),
    onSuccess: (d) => toast(d.message),
    onError: (e) => toast(e.message, true),
  });
  const testSmtp = useMutation({
    mutationFn: () =>
      post<{ ok: boolean; message: string }>("/settings/smtp-test", {
        ...(smtpEmail.trim() ? { smtpEmail: smtpEmail.trim() } : {}),
        ...(smtpAppPassword.trim()
          ? { smtpAppPassword: smtpAppPassword.trim() }
          : {}),
        ...(smtpSenderName.trim()
          ? { smtpSenderName: smtpSenderName.trim() }
          : {}),
      }),
    onSuccess: (d) => toast(d.message),
    onError: (e) => toast(e.message, true),
  });
  function profile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    save.mutate(Object.fromEntries(new FormData(e.currentTarget)));
  }
  function password(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      values = Object.fromEntries(new FormData(form));
    if (values.newPassword !== values.confirmPassword) {
      toast("Hai mật khẩu mới chưa trùng nhau.", true);
      return;
    }
    save.mutate(
      {
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      },
      { onSuccess: () => form.reset() },
    );
  }
  return (
    <div className="page-enter">
      <div className="page-heading">
        <div>
          <div className="eyebrow">CÁ NHÂN HÓA KHÔNG GIAN LÀM VIỆC</div>
          <h1>
            Cài đặt<span className="heading-dot">.</span>
          </h1>
          <p>Thông tin tài khoản và cách ScoreHub đọc tài liệu của bạn.</p>
        </div>
      </div>
      <div className="settings-layout">
        <nav className="settings-nav">
          {[
            { id: "profile", label: "Hồ sơ tài khoản", icon: UserRound },
            { id: "ocr", label: "Nhận dạng & kiểm duyệt", icon: Cpu },
            { id: "smtp", label: "Email & Google SMTP", icon: Mail },
            { id: "gemini", label: "Gemini hỗ trợ", icon: KeyRound },
            { id: "security", label: "Bảo mật", icon: LockKeyhole },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={tab === id ? "selected" : ""}
              onClick={() => setTab(id)}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
        </nav>
        <div className="settings-content">
          {tab === "profile" && (
            <section className="panel settings-panel">
              <div className="panel-heading">
                <div>
                  <h2>Hồ sơ tài khoản</h2>
                  <p>Thông tin hiển thị trong không gian làm việc của bạn.</p>
                </div>
                <UserRound size={21} />
              </div>
              <form onSubmit={profile}>
                <div className="profile-summary">
                  <div className="avatar large">
                    {user.name
                      .split(" ")
                      .map((s) => s[0])
                      .slice(-2)
                      .join("")
                      .toUpperCase()}
                  </div>
                  <div>
                    <strong>{user.name}</strong>
                    <p>{user.email}</p>
                  </div>
                  <span className="subtle-tag">Tài khoản cá nhân</span>
                </div>
                <label>
                  Tên hiển thị
                  <input
                    name="name"
                    defaultValue={user.name}
                    minLength={1}
                    maxLength={100}
                    required
                  />
                </label>
                <label>
                  Tên đăng nhập
                  <input value={user.username} readOnly />
                </label>
                <label>
                  Email
                  <input value={user.email} readOnly />
                  <small>Email được dùng để đăng nhập.</small>
                </label>
                <div className="form-footer">
                  <button className="button primary" disabled={save.isPending}>
                    <Save size={16} />
                    Lưu thay đổi
                  </button>
                </div>
              </form>
            </section>
          )}
          {tab === "ocr" && (
            <>
              <section className="panel settings-panel">
                <div className="panel-heading">
                  <div>
                    <h2>Nhận dạng local</h2>
                    <p>Model nhẹ chạy CPU, dữ liệu được xử lý trên máy này.</p>
                  </div>
                  <Cpu size={21} />
                </div>
                <div className="engine-card">
                  <div className="engine-icon">
                    <Cpu size={25} />
                  </div>
                  <div>
                    <strong>PP-OCRv5 Mobile</strong>
                    <p>OpenCV · RapidOCR · ONNX Runtime CPU</p>
                    <small>
                      English recognizer · 2 luồng CPU · từng trang một
                    </small>
                  </div>
                  <span
                    className={`badge ${health.data?.ready ? "matched" : "review"}`}
                  >
                    {health.data?.ready ? "Sẵn sàng" : "Cần kiểm tra"}
                  </span>
                </div>
                {health.error ? (
                  <ErrorBox error={health.error} />
                ) : (
                  health.data && (
                    <div className="health-grid">
                      <div>
                        <span>Worker Python</span>
                        <strong>
                          {health.data.busy
                            ? "Đang xử lý"
                            : health.data.python || "Chưa sẵn sàng"}
                        </strong>
                      </div>
                      <div>
                        <span>Model đã lưu</span>
                        <strong>{health.data.cachedModels ?? "—"}</strong>
                      </div>
                      {health.data.dependencies &&
                        Object.entries(health.data.dependencies).map(
                          ([name, ready]) => (
                            <div key={name}>
                              <span>{name}</span>
                              <strong
                                className={ready ? "green-text" : "red-text"}
                              >
                                {ready ? "Đã cài" : "Chưa cài"}
                              </strong>
                            </div>
                          ),
                        )}
                    </div>
                  )
                )}
                {!health.data?.ready && (
                  <div className="notice">
                    Chạy <code>npm run ocr:setup</code> để cài worker và tải
                    model. Sau khi tải xong có thể OCR offline.
                    {health.data?.error && <p>{health.data.error}</p>}
                  </div>
                )}
                <button
                  className="button secondary small"
                  onClick={() => void health.refetch()}
                  disabled={health.isFetching}
                >
                  <RefreshCw
                    className={health.isFetching ? "spin" : ""}
                    size={15}
                  />
                  Kiểm tra lại
                </button>
              </section>
              <section className="panel settings-panel">
                <div className="panel-heading">
                  <div>
                    <h2>Ngưỡng cần kiểm duyệt</h2>
                    <p>
                      Ô điểm dưới ngưỡng này sẽ chuyển vàng để người dùng kiểm
                      tra.
                    </p>
                  </div>
                  <ShieldCheck size={20} />
                </div>
                <div className="threshold-display">
                  <strong>
                    {Math.round(threshold * 100)}
                    <span>%</span>
                  </strong>
                  <p>
                    Mặc định 90%. Độ tin cậy của model hỗ trợ sàng lọc;
                    <br />
                    không thay thế bằng chứng trên ảnh.
                  </p>
                </div>
                <input
                  aria-label="Ngưỡng độ tin cậy"
                  type="range"
                  min={0.5}
                  max={1}
                  step={0.01}
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                />
                <div className="range-labels">
                  <span>50% · kiểm duyệt ít hơn</span>
                  <span>100% · kiểm duyệt nhiều hơn</span>
                </div>
                <div className="form-footer">
                  <button
                    className="button primary"
                    disabled={save.isPending}
                    onClick={() => save.mutate({ threshold })}
                  >
                    <Save size={16} />
                    Lưu ngưỡng kiểm duyệt
                  </button>
                </div>
              </section>
            </>
          )}
          {tab === "smtp" && (
            <section className="panel settings-panel">
              <div className="panel-heading">
                <div>
                  <h2>Gửi email qua Google SMTP</h2>
                  <p>
                    Dùng tài khoản Gmail cá nhân và Google App Password để gửi
                    phiếu báo điểm kèm file Excel cho học sinh dưới 5 điểm.
                  </p>
                </div>
                <span
                  className={`badge ${user.hasSmtpConfig ? "matched" : "pending"}`}
                >
                  {user.hasSmtpConfig ? "Đã cấu hình" : "Chưa cấu hình"}
                </span>
              </div>

              <div className="smtp-guide-box">
                <div className="smtp-guide-head">
                  <strong>
                    <ShieldCheck size={16} /> Cách lấy Google App Password (16 ký tự)
                  </strong>
                  <a
                    className="button secondary small"
                    href="https://myaccount.google.com/apppasswords"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Mở trang lấy App Password <ExternalLink size={13} />
                  </a>
                </div>
                <ol className="smtp-guide-steps">
                  <li>
                    Bật <strong>Xác minh 2 bước (2-Step Verification)</strong>{" "}
                    tại{" "}
                    <a
                      href="https://myaccount.google.com/signinoptions/two-step-verification"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Bật Xác minh 2 bước Google <ExternalLink size={11} />
                    </a>
                    .
                  </li>
                  <li>
                    Bấm nút <strong>Mở trang lấy App Password</strong> phía
                    trên, nhập tên ứng dụng là <code>ScoreHub</code> rồi bấm{" "}
                    <strong>Tạo (Create)</strong>.
                  </li>
                  <li>
                    Sao chép <strong>mã 16 ký tự</strong> (dạng{" "}
                    <code>xxxx xxxx xxxx xxxx</code>) và dán vào ô bên dưới —
                    không dùng mật khẩu đăng nhập Gmail thông thường.
                  </li>
                </ol>
              </div>

              <label>
                Email Gmail gửi đi
                <input
                  type="email"
                  autoComplete="email"
                  placeholder="giaovien@gmail.com"
                  value={smtpEmail}
                  onChange={(e) => setSmtpEmail(e.target.value)}
                />
                <small>
                  Hệ thống gửi qua máy chủ <code>smtp.gmail.com</code> (SSL cổng
                  465).
                </small>
              </label>

              <label>
                Google App Password (16 ký tự)
                <div className="password-reveal-wrap">
                  <input
                    type={showSmtpPass ? "text" : "password"}
                    autoComplete="off"
                    placeholder={
                      user.hasSmtpConfig
                        ? "Đã lưu App Password · bấm biểu tượng mắt để xem hoặc nhập mã mới"
                        : "xxxx xxxx xxxx xxxx"
                    }
                    value={smtpAppPassword}
                    onChange={(e) => setSmtpAppPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="password-reveal-btn"
                    title={showSmtpPass ? "Ẩn App Password" : "Hiện App Password"}
                    aria-label={showSmtpPass ? "Ẩn App Password" : "Hiện App Password"}
                    disabled={loadingSmtpPass}
                    onClick={async () => {
                      if (showSmtpPass) {
                        setShowSmtpPass(false);
                        return;
                      }
                      if (!smtpAppPassword && user.hasSmtpConfig) {
                        setLoadingSmtpPass(true);
                        try {
                          const data = await api<{ smtpAppPassword: string }>(
                            "/settings/smtp-password",
                          );
                          if (data.smtpAppPassword) {
                            const formatted = data.smtpAppPassword
                              .replace(/(.{4})(?=.)/g, "$1 ")
                              .trim();
                            setSmtpAppPassword(formatted);
                          }
                          setShowSmtpPass(true);
                        } catch (err) {
                          toast((err as Error).message, true);
                        } finally {
                          setLoadingSmtpPass(false);
                        }
                      } else {
                        setShowSmtpPass(true);
                      }
                    }}
                  >
                    {loadingSmtpPass ? (
                      <LoaderCircle className="spin" size={16} />
                    ) : showSmtpPass ? (
                      <EyeOff size={16} />
                    ) : (
                      <Eye size={16} />
                    )}
                  </button>
                </div>
                <small>
                  Mật khẩu ứng dụng được mã hóa AES-256-GCM phía máy chủ. Bấm
                  biểu tượng con mắt để ẩn/hiện thoải mái khi cần xem lại.
                </small>
              </label>

              <label>
                Tên người gửi hiển thị trong hộp thư
                <input
                  type="text"
                  maxLength={120}
                  placeholder={user.name || "Cô / Thầy · ScoreHub"}
                  value={smtpSenderName}
                  onChange={(e) => setSmtpSenderName(e.target.value)}
                />
              </label>

              <label className="smtp-autosend-box">
                <input
                  type="checkbox"
                  checked={smtpAutoSend}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setSmtpAutoSend(next);
                    if (user.hasSmtpConfig) {
                      save.mutate({ smtpAutoSend: next });
                    }
                  }}
                />
                <div>
                  <strong>
                    Tự động gửi email cảnh báo (&lt; 5 điểm) khi xác nhận lưu bảng điểm
                  </strong>
                  <small>
                    Khi bạn bấm <strong>Xác nhận lưu bảng điểm</strong> trong lớp, hệ thống sẽ tự động gửi toàn bộ bảng điểm + file Excel cho các học sinh có điểm dưới 5 đã có email.
                  </small>
                </div>
              </label>

              <div className="form-footer split">
                <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={
                      testSmtp.isPending ||
                      (!user.hasSmtpConfig &&
                        (!smtpEmail.trim() || !smtpAppPassword.trim()))
                    }
                    onClick={() => testSmtp.mutate()}
                  >
                    {testSmtp.isPending ? (
                      <LoaderCircle className="spin" size={16} />
                    ) : (
                      <Send size={15} />
                    )}
                    Kiểm tra & gửi mail thử
                  </button>
                  {user.hasSmtpConfig && (
                    <button
                      type="button"
                      className="text-button danger-text"
                      disabled={save.isPending}
                      onClick={() => {
                        save.mutate(
                          { clearSmtp: true },
                          {
                            onSuccess: () => {
                              setSmtpEmail("");
                              setSmtpAppPassword("");
                              setShowSmtpPass(false);
                              setSmtpSenderName(user.name || "");
                            },
                          },
                        );
                      }}
                    >
                      Xóa cấu hình SMTP
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className="button primary"
                  disabled={
                    save.isPending ||
                    !smtpEmail.trim() ||
                    (!user.hasSmtpConfig && !smtpAppPassword.trim())
                  }
                  onClick={() => {
                    const payload: Record<string, unknown> = {
                      smtpEmail: smtpEmail.trim(),
                      smtpSenderName: smtpSenderName.trim(),
                      smtpAutoSend,
                    };
                    if (smtpAppPassword.trim()) {
                      payload.smtpAppPassword = smtpAppPassword.trim();
                    }
                    save.mutate(payload, {
                      onSuccess: () => {
                        setSmtpAppPassword("");
                        setShowSmtpPass(false);
                      },
                    });
                  }}
                >
                  <Save size={16} />
                  Lưu cấu hình SMTP
                </button>
              </div>
            </section>
          )}
          {tab === "gemini" && (
            <section className="panel settings-panel">
              <div className="panel-heading">
                <div>
                  <h2>Gemini API nhận dạng nhanh</h2>
                  <p>
                    Khi đã lưu API key, hệ thống sẽ ưu tiên dùng Gemini đọc nhanh
                    toàn trang bảng điểm (~8–12 giây/trang, chỉ trả về kết quả
                    điểm, không cắt ảnh bằng chứng).
                  </p>
                </div>
                <KeyRound size={21} />
              </div>
              <div className="notice">
                <ShieldCheck size={18} />
                <div>
                  Nếu bạn không nhập key hoặc hết hạn mức miễn phí trong ngày,
                  hệ thống sẽ tự động chuyển về OCR Local miễn phí. Gói miễn phí
                  có hạn mức và nội dung gửi có thể được Google dùng để cải
                  thiện dịch vụ.{" "}
                  <a
                    href="https://ai.google.dev/gemini-api/terms"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Xem điều khoản <ExternalLink size={12} />
                  </a>
                </div>
              </div>
              <label>
                Model mặc định
                <input readOnly value="gemini-3.6-flash (độ phân giải cao, tự động fallback)" />
              </label>
              <label>
                API key
                <input
                  type="password"
                  autoComplete="off"
                  placeholder={
                    user.hasGeminiKey
                      ? "Đã lưu key · nhập key mới để thay thế"
                      : "Dán API key của bạn"
                  }
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
                <small>
                  Key được mã hóa phía máy chủ. Không hiển thị lại sau khi lưu.
                </small>
              </label>
              <a
                className="text-link"
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
              >
                Tạo key trong Google AI Studio <ExternalLink size={13} />
              </a>
              <div className="form-footer split">
                <div>
                  <button
                    className="button secondary"
                    disabled={!user.hasGeminiKey || test.isPending}
                    onClick={() => test.mutate()}
                  >
                    {test.isPending ? (
                      <LoaderCircle className="spin" size={16} />
                    ) : (
                      <CheckCircle2 size={16} />
                    )}
                    Kiểm tra kết nối
                  </button>
                  {user.hasGeminiKey && (
                    <button
                      className="text-button danger-text"
                      onClick={() => {
                        save.mutate({ geminiKey: "" });
                        setKey("");
                      }}
                    >
                      Xóa key đã lưu
                    </button>
                  )}
                </div>
                <button
                  className="button primary"
                  disabled={!key.trim() || save.isPending}
                  onClick={() =>
                    save.mutate(
                      { geminiKey: key.trim() },
                      { onSuccess: () => setKey("") },
                    )
                  }
                >
                  <Save size={16} />
                  Lưu key
                </button>
              </div>
            </section>
          )}
          {tab === "security" && (
            <section className="panel settings-panel">
              <div className="panel-heading">
                <div>
                  <h2>Đổi mật khẩu</h2>
                  <p>
                    Các phiên đăng nhập khác sẽ kết thúc sau khi đổi mật khẩu.
                  </p>
                </div>
                <LockKeyhole size={21} />
              </div>
              <form onSubmit={password}>
                <label>
                  Mật khẩu hiện tại
                  <input
                    name="currentPassword"
                    type="password"
                    autoComplete="current-password"
                    required
                  />
                </label>
                <label>
                  Mật khẩu mới
                  <input
                    name="newPassword"
                    type="password"
                    autoComplete="new-password"
                    minLength={1}
                    maxLength={256}
                    required
                  />
                </label>
                <label>
                  Nhập lại mật khẩu mới
                  <input
                    name="confirmPassword"
                    type="password"
                    autoComplete="new-password"
                    minLength={1}
                    maxLength={256}
                    required
                  />
                </label>
                <div className="form-footer">
                  <button className="button primary" disabled={save.isPending}>
                    <LockKeyhole size={16} />
                    Đổi mật khẩu
                  </button>
                </div>
              </form>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
