import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  LoaderCircle,
  Minus,
  TriangleAlert,
  X,
} from "lucide-react";
import type { Status, Job } from "./types";
const ToastContext = createContext<(text: string, error?: boolean) => void>(
  () => {},
);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{
    text: string;
    error: boolean;
    id: number;
  } | null>(null);
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 6500);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  return (
    <ToastContext.Provider
      value={(text, error = false) => setToast({ text, error, id: Date.now() })}
    >
      {children}
      {toast && (
        <div
          className={`toast ${toast.error ? "toast-error" : ""}`}
          role={toast.error ? "alert" : "status"}
        >
          {toast.error ? <AlertCircle size={19} /> : <CheckCircle2 size={19} />}
          <span>{toast.text}</span>
          <button
            className="icon-button"
            aria-label="Đóng thông báo"
            onClick={() => setToast(null)}
          >
            <X size={16} />
          </button>
        </div>
      )}
    </ToastContext.Provider>
  );
}
export const useToast = () => useContext(ToastContext);
export const labels: Record<Status, string> = {
  matched: "Khớp",
  mismatched: "Không khớp",
  review: "Cần kiểm tra",
  pending: "Chưa xử lý",
  empty: "Ô trống",
};
export function Badge({
  status,
  small = false,
}: {
  status: Status;
  small?: boolean;
}) {
  const Icon =
    status === "matched"
      ? Check
      : status === "mismatched"
        ? X
        : status === "review"
          ? TriangleAlert
          : status === "empty"
            ? Minus
            : Clock3;
  return (
    <span className={`badge ${status} ${small ? "badge-small" : ""}`}>
      <Icon size={small ? 11 : 13} />
      {labels[status]}
    </span>
  );
}
export function Spinner({ text = "Đang tải dữ liệu…" }: { text?: string }) {
  return (
    <div className="loading" role="status">
      <LoaderCircle className="spin" size={24} />
      <span>{text}</span>
    </div>
  );
}
export function Empty({
  icon,
  title,
  description,
  children,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon || <Minus />}</div>
      <h3>{title}</h3>
      <p>{description}</p>
      {children}
    </div>
  );
}
export function ErrorBox({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  return (
    <div className="error-box" role="alert">
      <AlertCircle size={20} />
      <div>
        <strong>Chưa tải được dữ liệu</strong>
        <p>{error instanceof Error ? error.message : String(error)}</p>
        {retry && (
          <button className="button secondary small" onClick={retry}>
            Thử lại
          </button>
        )}
      </div>
    </div>
  );
}
export function Modal({
  title,
  description,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null),
    closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
      if (e.key === "Tab") {
        const nodes = ref.current?.querySelectorAll<HTMLElement>(
          "button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href]",
        );
        if (!nodes?.length) return;
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (
          e.shiftKey &&
          (document.activeElement === first ||
            document.activeElement === ref.current)
        ) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        className={`modal ${wide ? "modal-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <div className="modal-header">
          <div>
            <h2>{title}</h2>
            {description && <p>{description}</p>}
          </div>
          <button className="icon-button" aria-label="Đóng" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
export function JobProgress({
  job,
  onDismiss,
  onCancel,
  cancelling,
}: {
  job: Job;
  onDismiss?: () => void;
  onCancel?: () => void;
  cancelling?: boolean;
}) {
  const active = ["queued", "running"].includes(job.status);
  const pct =
    job.status === "completed"
      ? 100
      : Math.min(
          100,
          Math.max(
            0,
            job.progressPercent ??
              (job.total ? Math.round((job.completed / job.total) * 100) : 0),
          ),
        );
  return (
    <div className={`job ${job.status === "failed" ? "job-failed" : ""}`}>
      <div className="job-top">
        <span>
          {active ? (
            <LoaderCircle className="spin" size={16} />
          ) : job.status === "completed" ? (
            <CheckCircle2 size={16} />
          ) : (
            <TriangleAlert size={16} />
          )}
          <strong>{job.class?.name || "Nhận dạng bảng điểm"}</strong>
        </span>
        <span className="muted job-top-right">
          <span>
            <strong>{pct}%</strong> · {job.completed}/{job.total} trang
          </span>
          {onCancel && active && (
            <button
              type="button"
              className="button secondary small"
              style={{ padding: "2px 8px", minHeight: 24, fontSize: 11 }}
              disabled={cancelling}
              onClick={onCancel}
            >
              {cancelling ? "Đang hủy…" : "Hủy"}
            </button>
          )}
          {onDismiss && !active && (
            <button
              type="button"
              className="icon-button job-close-btn"
              title="Đóng thông báo tiến độ"
              aria-label="Đóng"
              onClick={onDismiss}
            >
              <X size={14} />
            </button>
          )}
        </span>
      </div>
      <p>{job.message || "Đang chờ xử lý…"}</p>
      <div className="progress-track">
        <div
          style={{
            width: `${pct}%`,
          }}
        />
      </div>
      {job.error && (
        <details>
          <summary>
            Xem trang cần xử lý lại <ChevronRight size={13} />
          </summary>
          <p className="job-error">{job.error}</p>
        </details>
      )}
    </div>
  );
}
export function Brand({
  compact = false,
  variant = "dark",
}: {
  compact?: boolean;
  variant?: "dark" | "light";
}) {
  return (
    <div className={`brand ${compact ? "brand-compact" : ""}`}>
      {compact ? (
        <img
          src="/logo-mark.png"
          alt="ScoreHub"
          className="brand-logo-mark"
        />
      ) : (
        <img
          src={variant === "light" ? "/logo-full-light.png" : "/logo-full.png"}
          alt="ScoreHub"
          className="brand-logo-full"
        />
      )}
    </div>
  );
}
