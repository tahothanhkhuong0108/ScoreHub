import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownToLine,
  ArrowRight,
  Check,
  ChevronRight,
  ExternalLink,
  History,
  Image,
  LoaderCircle,
  Maximize2,
  Minus,
  Plus,
  ScanLine,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { api, post, fileUrl, date } from "./api";
import { Badge, Modal, useToast, Spinner } from "./ui";
import { useUser } from "./App";
import type { Cell, ClassDetail, Student, Review, Revision } from "./types";

export function EvidenceViewer({
  assetId,
  bbox,
}: {
  assetId: string;
  bbox?: Revision["bbox"];
}) {
  const [zoom, setZoom] = useState(1),
    pane = useRef<HTMLDivElement>(null),
    inner = useRef<HTMLDivElement>(null),
    drag = useRef<{ x: number; y: number; left: number; top: number } | null>(
      null,
    );
  function center() {
    if (!pane.current || !inner.current || !bbox) return;
    pane.current.scrollTo({
      left:
        (bbox.x + bbox.width / 2) * inner.current.clientWidth -
        pane.current.clientWidth / 2,
      top:
        (bbox.y + bbox.height / 2) * inner.current.clientHeight -
        pane.current.clientHeight / 2,
      behavior: "smooth",
    });
  }
  useEffect(() => {
    const timer = setTimeout(center, 100);
    return () => clearTimeout(timer);
  }, [bbox?.x, bbox?.y, zoom, assetId]);
  return (
    <div className="evidence-viewer">
      <div className="image-tools">
        <span>
          <Image size={14} />
          Ảnh gốc
        </span>
        <div>
          <button
            className="icon-button"
            aria-label="Thu nhỏ"
            onClick={() => setZoom(Math.max(0.6, zoom - 0.4))}
          >
            <Minus size={15} />
          </button>
          <span className="zoom-label">{Math.round(zoom * 100)}%</span>
          <button
            className="icon-button"
            aria-label="Phóng to"
            onClick={() => setZoom(Math.min(5, zoom + 0.4))}
          >
            <Plus size={15} />
          </button>
          <button
            className="icon-button"
            aria-label="Vừa ảnh"
            onClick={() => setZoom(1)}
          >
            <Maximize2 size={14} />
          </button>
          {bbox && (
            <button
              className="icon-button"
              title="Đến ô điểm"
              aria-label="Đến ô điểm"
              onClick={center}
            >
              <ScanLine size={15} />
            </button>
          )}
          <a
            className="icon-button"
            title="Mở ảnh gốc"
            aria-label="Mở ảnh gốc"
            href={fileUrl(assetId)}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink size={14} />
          </a>
        </div>
      </div>
      <div
        className="image-pan"
        ref={pane}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            left: e.currentTarget.scrollLeft,
            top: e.currentTarget.scrollTop,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current) {
            e.currentTarget.scrollLeft =
              drag.current.left - (e.clientX - drag.current.x);
            e.currentTarget.scrollTop =
              drag.current.top - (e.clientY - drag.current.y);
          }
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        <div
          ref={inner}
          className="image-inner"
          style={{ width: `${zoom * 100}%` }}
        >
          <img
            draggable={false}
            src={fileUrl(assetId)}
            alt="Ảnh bảng điểm gốc với ô đang kiểm tra được đánh dấu"
            onLoad={center}
          />
          {bbox && (
            <div
              className="evidence-bbox"
              style={{
                left: `${bbox.x * 100}%`,
                top: `${bbox.y * 100}%`,
                width: `${bbox.width * 100}%`,
                height: `${bbox.height * 100}%`,
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
export function ReviewPanel({
  cls,
  cell,
  student,
  onClose,
  onNext,
}: {
  cls: ClassDetail;
  cell: Cell;
  student: Student;
  onClose: () => void;
  onNext: () => void;
}) {
  const toast = useToast(),
    client = useQueryClient(),
    user = useUser();
  const [tab, setTab] = useState<"evidence" | "history">("evidence"),
    [confirmed, setConfirmed] = useState(""),
    [blank, setBlank] = useState(false),
    [source, setSource] = useState("image"),
    [manual, setManual] = useState(""),
    [note, setNote] = useState(""),
    [gemini, setGemini] = useState(false),
    [safe, setSafe] = useState(false);
  useEffect(() => {
    setConfirmed(cell.review?.confirmedValue ?? cell.revision?.value ?? "");
    setBlank(Boolean(cell.review && cell.review.confirmedValue === null));
    setNote(cell.review?.note ?? "");
    setManual(cell.finalGrade ?? "");
    setSource(
      cell.finalGrade !== null &&
        cell.finalGrade !==
          (cell.review?.confirmedValue ?? cell.revision?.value)
        ? "manual"
        : "image",
    );
  }, [cell.id, cell.review?.id, cell.revision?.id]);
  const history = useQuery({
    queryKey: ["history", cell.id],
    queryFn: () =>
      api<{ revisions: Revision[]; reviews: Review[] }>(
        `/cells/${cell.id}/history`,
      ),
    enabled: tab === "history",
  });
  const final =
    source === "excel"
      ? cell.expectedValue
      : source === "manual"
        ? manual
        : blank
          ? null
          : confirmed;
  const save = useMutation({
    mutationFn: () =>
      post(`/cells/${cell.id}/reviews`, {
        revisionId: cell.revision?.id ?? null,
        confirmedValue: blank ? null : confirmed,
        finalGrade: final === "" ? null : final,
        note,
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["class", cls.id] });
      void client.invalidateQueries({ queryKey: ["history", cell.id] });
      void client.invalidateQueries({ queryKey: ["overview"] });
      void client.invalidateQueries({ queryKey: ["classes"] });
      toast("Đã lưu kiểm duyệt và điểm chốt.");
    },
    onError: (e) => toast(e.message, true),
  });
  const ai = useMutation({
    mutationFn: () =>
      post<{ suggestion: string | null }>(`/cells/${cell.id}/gemini`, {
        confirmedScoreCrop: safe,
      }),
    onSuccess: (d) => {
      toast(
        d.suggestion === null
          ? "Gemini chưa đọc được ô này."
          : `Gợi ý Gemini: ${d.suggestion}. Hãy kiểm tra trên ảnh trước khi lưu.`,
      );
      void client.invalidateQueries({ queryKey: ["class", cls.id] });
      setGemini(false);
    },
    onError: (e) => toast(e.message, true),
  });
  const column = cls.columns.find((c) => c.key === cell.columnKey),
    revision = cell.revision;
  return (
    <aside className="review-panel panel">
      <div className="review-header">
        <div>
          <span className="eyebrow">KIỂM DUYỆT Ô ĐIỂM</span>
          <h2>{student.name || student.externalId}</h2>
          <p>
            {student.externalId} <ChevronRight size={12} />
            {column?.label}
          </p>
        </div>
        <button
          className="icon-button"
          aria-label="Đóng kiểm duyệt"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      <div className="review-status">
        <Badge status={cell.status} />
        {cell.review ? (
          <span className="reviewed-label">
            <ShieldCheck size={13} />
            Đã kiểm duyệt
          </span>
        ) : cell.stale ? (
          <span className="yellow-text">Có phiên bản OCR mới</span>
        ) : (
          <span className="muted">Chưa kiểm duyệt</span>
        )}
      </div>
      <div className="tabs compact">
        <button
          className={tab === "evidence" ? "selected" : ""}
          onClick={() => setTab("evidence")}
        >
          <Image size={14} />
          Bằng chứng
        </button>
        <button
          className={tab === "history" ? "selected" : ""}
          onClick={() => setTab("history")}
        >
          <History size={14} />
          Lịch sử
        </button>
      </div>
      {tab === "history" ? (
        <div className="history-pane">
          {history.isPending ? (
            <Spinner />
          ) : (
            <>
              {history.data?.reviews.length === 0 &&
                history.data.revisions.length === 0 && (
                  <p className="muted">Chưa có lịch sử cho ô điểm này.</p>
                )}
              {history.data?.reviews.map((r) => (
                <div className="history-entry" key={r.id}>
                  <span className="history-type">
                    <ShieldCheck size={14} />
                    Kiểm duyệt <time>{date(r.createdAt)}</time>
                  </span>
                  <p>
                    Điểm ảnh: <strong>{r.confirmedValue ?? "Trống"}</strong> ·
                    Điểm chốt: <strong>{r.finalGrade ?? "—"}</strong>
                  </p>
                  {r.note && <p className="muted">{r.note}</p>}
                </div>
              ))}
              {history.data?.revisions.map((r, i) => (
                <div className="history-entry" key={r.id}>
                  <span className="history-type">
                    <ScanLine size={14} />
                    OCR {i === 0 ? "hiện tại" : "trước đó"}
                    <time>{date(r.createdAt)}</time>
                  </span>
                  <p>
                    Đọc được: <strong>{r.rawText || "Trống"}</strong> ·{" "}
                    {Math.round(r.confidence * 100)}%
                  </p>
                  <a
                    className="text-link"
                    href={fileUrl(r.assetId)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Ảnh của phiên bản này <ExternalLink size={12} />
                  </a>
                </div>
              ))}
            </>
          )}
        </div>
      ) : (
        <>
          {revision ? (
            <EvidenceViewer assetId={revision.assetId} bbox={revision.bbox} />
          ) : (
            <div className="no-evidence">
              <ScanLine size={28} />
              <strong>Chưa có bằng chứng OCR</strong>
              <p>Thêm ảnh và chạy nhận dạng để truy vết ô điểm này.</p>
            </div>
          )}
          <div className="review-body">
            <div className="comparison-box">
              <div>
                <span>Điểm điện tử</span>
                <strong>{cell.expectedValue ?? "—"}</strong>
                <small>
                  {cls.sheetName
                    ? `${cls.sheetName} · ${cell.expectedAddress ?? ""}`
                    : "Chưa có Excel"}
                </small>
              </div>
              <span className="comparison-arrow">
                <ArrowRight size={18} />
              </span>
              <div>
                <span>Điểm OCR gốc</span>
                <strong>{revision?.value ?? "—"}</strong>
                <small>
                  {revision
                    ? `${Math.round(revision.confidence * 100)}% độ tin cậy`
                    : "Chưa nhận dạng"}
                </small>
              </div>
              {revision?.cropAssetId && (
                <img
                  className="score-crop"
                  src={fileUrl(revision.cropAssetId)}
                  alt="Ảnh cắt ô điểm gốc"
                />
              )}
            </div>
            {revision?.suggestion && (
              <div className="ai-suggestion">
                <Sparkles size={15} />
                <span>
                  Gợi ý Gemini: <strong>{revision.suggestion}</strong>
                </span>
                <button
                  className="text-button"
                  onClick={() => {
                    setConfirmed(revision.suggestion!);
                    setBlank(false);
                  }}
                >
                  Điền vào ô
                </button>
              </div>
            )}
            <label>
              Điểm trên ảnh đã xác minh
              <div className="review-grade-input">
                <input
                  inputMode="decimal"
                  placeholder="Ví dụ: 7,50"
                  value={confirmed}
                  disabled={blank}
                  onChange={(e) => setConfirmed(e.target.value)}
                />
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={blank}
                    onChange={(e) => setBlank(e.target.checked)}
                  />
                  Ô trống
                </label>
              </div>
              <small>
                Điền đúng nội dung trên ảnh. Màu đối soát vẫn dựa trên giá trị
                này.
              </small>
            </label>
            <div className="form-grid">
              <label>
                Nguồn điểm chốt
                <select
                  aria-label="Nguồn điểm chốt"
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                >
                  <option value="image">Điểm ảnh đã xác minh</option>
                  <option value="excel" disabled={cell.expectedValue === null}>
                    Điểm điện tử
                  </option>
                  <option value="manual">Nhập điểm khác</option>
                </select>
              </label>
              <label>
                Điểm chốt
                <input
                  inputMode="decimal"
                  value={source === "manual" ? manual : (final ?? "")}
                  placeholder="—"
                  readOnly={source !== "manual"}
                  onChange={(e) => setManual(e.target.value)}
                />
              </label>
            </div>
            <label>
              Ghi chú
              <textarea
                rows={2}
                placeholder="Lý do điều chỉnh hoặc kết quả kiểm tra…"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={2000}
              />
            </label>
            <button
              className="button secondary small full"
              disabled={
                !revision?.cropAssetId || !user.hasGeminiKey || ai.isPending
              }
              onClick={() => {
                setSafe(false);
                setGemini(true);
              }}
            >
              <Sparkles size={15} />
              Nhờ Gemini đọc lại ô này
              {!user.hasGeminiKey && (
                <span className="muted">· thêm key trong Cài đặt</span>
              )}
            </button>
          </div>
          <div className="review-actions">
            <button
              className="button secondary"
              disabled={save.isPending || (!blank && !confirmed.trim())}
              onClick={() => save.mutate()}
            >
              <Check size={16} />
              Lưu
            </button>
            <button
              className="button primary"
              disabled={save.isPending || (!blank && !confirmed.trim())}
              onClick={() => save.mutate(undefined, { onSuccess: onNext })}
            >
              {save.isPending ? (
                <LoaderCircle className="spin" size={15} />
              ) : (
                <ShieldCheck size={15} />
              )}
              Lưu & tiếp
              <ArrowRight size={14} />
            </button>
          </div>
        </>
      )}
      {gemini && revision?.cropAssetId && (
        <Modal
          title="Đọc lại ô điểm bằng Gemini"
          description="Ảnh dưới đây sẽ được gửi tới Google Gemini khi bạn bấm gửi."
          onClose={() => setGemini(false)}
        >
          <div className="modal-form">
            <div className="gemini-crop">
              <img
                src={fileUrl(revision.cropAssetId)}
                alt="Ô điểm sẽ gửi tới Gemini"
              />
            </div>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={safe}
                onChange={(e) => setSafe(e.target.checked)}
              />
              Tôi đã kiểm tra ảnh chỉ chứa ô điểm, không chứa tên hoặc mã học
              sinh.
            </label>
            <p className="muted">
              Gợi ý luôn cần bạn xác minh trên ảnh. Hạn mức miễn phí phụ thuộc
              tài khoản API.
            </p>
            <div className="form-footer">
              <button
                className="button secondary"
                onClick={() => setGemini(false)}
              >
                Hủy
              </button>
              <button
                className="button primary"
                disabled={!safe || ai.isPending}
                onClick={() => ai.mutate()}
              >
                {ai.isPending ? (
                  <LoaderCircle className="spin" size={16} />
                ) : (
                  <Sparkles size={16} />
                )}
                Gửi ô điểm
              </button>
            </div>
          </div>
        </Modal>
      )}
    </aside>
  );
}
