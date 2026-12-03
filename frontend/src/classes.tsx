import { useUser } from "./App";
import { QuickExcel } from "./QuickExcel";
import { PhotoFlow } from "./PhotoFlow";
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Columns2,
  FileSpreadsheet,
  GraduationCap,
  LoaderCircle,
  Mail,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  RotateCw,
  ScanLine,
  Search,
  Send,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
  ZoomIn,
  ZoomOut,
  Archive,
  UploadCloud,
} from "lucide-react";
import { api, post, patch, del, fileUrl, number } from "./api";
import {
  Spinner,
  Empty,
  ErrorBox,
  Modal,
  useToast,
  Badge,
  JobProgress,
} from "./ui";
import type {
  Cell,
  ClassDetail,
  ClassSummary,
  Column,
  Job,
  Page,
  Status,
  Student,
} from "./types";
import { ReviewPanel } from "./review";
import "./email-alert.css";

function formatBirthDate(raw?: string) {
  if (!raw) return "—";
  const trimmed = raw.trim();
  if (!trimmed) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split("-");
    return `${d}/${m}/${y}`;
  }
  if (/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime()) && trimmed.length > 12) {
    const dd = String(parsed.getDate()).padStart(2, "0");
    const mm = String(parsed.getMonth() + 1).padStart(2, "0");
    return `${dd}/${mm}/${parsed.getFullYear()}`;
  }
  return trimmed;
}

export function ClassForm({
  initial,
  onClose,
}: {
  initial?: ClassDetail | ClassSummary;
  onClose: () => void;
}) {
  const toast = useToast(),
    client = useQueryClient();
  const [columns, setColumns] = useState<Column[]>(
    initial?.columns ?? [
      { key: "score1", label: "Điểm 1" },
      { key: "score2", label: "Điểm 2" },
    ],
  );
  const action = useMutation({
    mutationFn: (body: unknown) =>
      initial ? patch(`/classes/${initial.id}`, body) : post("/classes", body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["class"] });
      void client.invalidateQueries({ queryKey: ["overview"] });
      toast(
        initial
          ? "Đã cập nhật lớp."
          : "Đã tạo lớp. Thêm ảnh hoặc học sinh để bắt đầu.",
      );
      onClose();
    },
    onError: (e) => toast(e.message, true),
  });
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    action.mutate({
      ...values,
      identifierColumn: Number(values.identifierColumn) - 1,
      columns,
    });
  }
  return (
    <Modal
      title={initial ? "Thông tin lớp" : "Tạo lớp mới"}
      description="Tổ chức điểm và tài liệu theo lớp / học phần."
      onClose={onClose}
    >
      <form onSubmit={submit} className="modal-form">
        <label>
          Tên lớp / học phần
          <input
            name="name"
            defaultValue={initial?.name}
            placeholder="Ví dụ: Toán học · 12A1"
            required
            maxLength={200}
          />
        </label>
        <div className="form-grid">
          <label>
            Môn học
            <input
              name="subject"
              defaultValue={initial?.subject}
              placeholder="Tên môn học"
            />
          </label>
          <label>
            Học kỳ / năm học
            <input
              name="term"
              defaultValue={initial?.term}
              placeholder="Học kỳ I · 2026–2027"
            />
          </label>
        </div>
        <label>
          Hạn nộp bảng điểm
          <input type="date" name="dueDate" defaultValue={initial?.dueDate ?? ""} />
        </label>
        <label>
          Mô tả
          <textarea
            name="description"
            defaultValue={initial?.description}
            placeholder="Ghi chú về bộ tài liệu…"
            rows={2}
          />
        </label>
        <div className="field-title">
          Các cột điểm <small>Giữ lịch sử của những cột đã có dữ liệu.</small>
        </div>
        <div className="edit-columns">
          {columns.map((c, i) => (
            <label key={c.key}>
              <span>{i + 1}</span>
              <input
                aria-label={`Tên cột điểm ${i + 1}`}
                value={c.label}
                required
                onChange={(e) =>
                  setColumns(
                    columns.map((col) =>
                      col.key === c.key
                        ? { ...col, label: e.target.value }
                        : col,
                    ),
                  )
                }
              />
              {!initial && columns.length > 1 && (
                <button
                  className="icon-button"
                  type="button"
                  aria-label="Bỏ cột"
                  onClick={() =>
                    setColumns(columns.filter((col) => col.key !== c.key))
                  }
                >
                  <X size={15} />
                </button>
              )}
            </label>
          ))}
        </div>
        <button
          type="button"
          className="text-link"
          onClick={() =>
            setColumns([
              ...columns,
              {
                key: `score_${Date.now()}`,
                label: `Điểm ${columns.length + 1}`,
              },
            ])
          }
          disabled={columns.length >= 30}
        >
          <Plus size={14} />
          Thêm cột điểm
        </button>
        <label>
          Vị trí cột mã học sinh trên ảnh
          <input
            type="number"
            name="identifierColumn"
            min={1}
            max={51}
            defaultValue={(initial?.identifierColumn ?? 1) + 1}
          />
          <small>
            Tính từ trái sang, bắt đầu từ 1. Có thể chỉnh lại riêng từng trang.
          </small>
        </label>
        <div className="form-footer">
          <button type="button" className="button secondary" onClick={onClose}>
            Hủy
          </button>
          <button className="button primary" disabled={action.isPending}>
            {action.isPending ? (
              <LoaderCircle className="spin" size={16} />
            ) : (
              <Check size={16} />
            )}
            Lưu lớp
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function ClassesPage() {
  const isAdmin = useUser().role === "admin";
  const toast = useToast();
  const client = useQueryClient();
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
  const [params, setParams] = useSearchParams(),
    [search, setSearch] = useState(params.get("q") || ""),
    [photoCamera, setPhotoCamera] = useState<boolean|null>(null),
    [filter, setFilter] = useState("all"),
    [archived, setArchived] = useState(false);
  const removeClass = useMutation({
    mutationFn: (id: string) => api(`/classes/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["classes"] });
      toast("Đã xóa lớp.");
    },
    onError: (e: Error) => toast(e.message, true),
  });
  useEffect(() => setSearch(params.get("q") || ""), [params]);
  const query = useQuery({
    queryKey: ["classes", archived],
    refetchInterval: 5000,
    queryFn: () => api<ClassSummary[]>(`/classes?archived=${archived}`),
  });
  const classes = query.data ?? [];
  const shown = classes.filter(
    (c) =>
      [c.name, c.description, c.subject, c.term]
        .join(" ")
        .toLocaleLowerCase("vi")
        .includes(search.toLocaleLowerCase("vi")) &&
      (filter === "all" ||
        (filter === "done" && c.completed) ||
        (filter === "due" && !c.completed && Boolean(c.dueDate && c.dueDate <= today))),
  );
  return (
    <div className="page-enter classes-page">
      <div className="list-toolbar class-tools" role="group" aria-label="Công cụ quản lý lớp">
        <div className="search-input">
          <Search size={17} />
          <input
            aria-label="Tìm lớp"
            placeholder="Tìm tên lớp, môn học hoặc bộ dữ liệu…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setParams(e.target.value ? { q: e.target.value } : {}, {
                replace: true,
              });
            }}
          />
        </div>
        <label className="class-filter" title="Lọc trạng thái lớp"><SlidersHorizontal size={17} aria-hidden="true" /><select aria-label="Lọc trạng thái lớp"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="all">Tất cả trạng thái</option>
          <option value="done">Đã xong</option>
          <option value="due">Đã đến hạn</option>
        </select></label>
        <button
          className={`button secondary small ${archived ? "selected" : ""}`}
          title="Lớp lưu trữ" aria-label="Lớp lưu trữ" aria-pressed={archived} onClick={() => setArchived(!archived)}
        >
          <Archive size={15} />
          
        </button>
        {isAdmin && <QuickExcel onPhoto={setPhotoCamera} />}
      </div>
      {query.isPending ? (
        <Spinner />
      ) : query.error ? (
        <ErrorBox error={query.error} retry={() => void query.refetch()} />
      ) : !shown.length ? (
        <section className="panel">
          <Empty
            icon={<GraduationCap size={30} />}
            title={
              classes.length
                ? "Chưa tìm thấy lớp phù hợp"
                : archived
                  ? "Chưa có lớp lưu trữ"
                  : "Bắt đầu với lớp học đầu tiên"
            }
            description={
              classes.length
                ? "Thử tìm bằng tên khác hoặc thay đổi bộ lọc."
                : "Các lớp do quản trị viên tạo sẽ xuất hiện tại đây."
            }
          />
        </section>
      ) : (
          <section className="panel table-scroll"><table className="score-table class-table"><thead><tr><th>Lớp / học phần</th><th>Bộ dữ liệu</th><th>Trạng thái</th><th>Học sinh</th><th>Trang ảnh</th><th>Hạn nộp</th><th aria-label="Thao tác" /></tr></thead><tbody>{shown.map((cls) => {
            const mismatched = cls.counts?.mismatched ?? 0;
            const review = cls.counts?.review ?? 0;
            const matched = cls.counts?.matched ?? 0;
            const statusInfo = cls.completed
              ? { cls: "matched", text: "Đã xong" }
              : mismatched > 0
                ? { cls: "mismatched", text: `${mismatched} không khớp` }
                : review > 0
                  ? { cls: "review", text: `${review} cần kiểm tra` }
                  : matched > 0
                    ? { cls: "matched", text: `${matched} khớp` }
                    : cls._count.pages > 0
                      ? { cls: "pending", text: `Có ${cls._count.pages} trang ảnh` }
                      : { cls: "is-empty", text: "Chưa đối chiếu" };
            return (
              <tr key={cls.id}>
                <td><Link className="text-link" to={`/classes/${cls.id}`}>{cls.name}</Link></td>
                <td>{cls.description || cls.subject || "—"}</td>
                <td><span className={`class-status-pill ${statusInfo.cls}`}><i className={`dot ${statusInfo.cls}`} />{statusInfo.text}</span></td>
                <td>{number(cls._count.students)}</td>
                <td>{cls._count.pages}</td>
                <td>{cls.dueDate || "Chưa đặt"}</td>
                <td className="class-actions-cell">
                  <button
                    type="button"
                    className="icon-button class-delete-btn"
                    title={`Xóa lớp ${cls.name}`}
                    aria-label={`Xóa lớp ${cls.name}`}
                    disabled={removeClass.isPending}
                    onClick={() => {
                      if (window.confirm(`Xóa lớp "${cls.name}"? Toàn bộ học sinh, điểm số và ảnh của lớp sẽ bị xóa vĩnh viễn.`)) {
                        removeClass.mutate(cls.id);
                      }
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </td>
              </tr>
            );
          })}</tbody></table></section>
      )}
      {photoCamera !== null && <PhotoFlow purpose="structure" startCamera={photoCamera} onClose={()=>setPhotoCamera(null)} />}
    </div>
  );
}
export function ClassPage() {
  const { id } = useParams(),
    [params, setParams] = useSearchParams(),
    toast = useToast(),
    client = useQueryClient(),
    user = useUser();
  const [search, setSearch] = useState(""),
    [filter, setFilter] = useState<Status | "all" | "unreviewed">("all"),
    [edit, setEdit] = useState(false),
    [add, setAdd] = useState(false),
    [finalizeOpen, setFinalizeOpen] = useState(false),
    [purpose, setPurpose] = useState<"entry"|"compare"|null>(null),
    [showJob, setShowJob] = useState(false),
    seenActive = useRef(false),
    [expandedStudentId, setExpandedStudentId] = useState<string | null>(null),
    [editingCell, setEditingCell] = useState<{ id: string; value: string } | null>(null),
    [editingMeta, setEditingMeta] = useState<{
      studentId: string;
      colKey: string;
      field: string;
      label: string;
      value: string;
    } | null>(null),
    [splitView, setSplitView] = useState<boolean>(() => {
      try {
        return localStorage.getItem("scorehub.splitView") === "1";
      } catch {
        return false;
      }
    }),
    [suggestionsOpen, setSuggestionsOpen] = useState(true),
    [colLabels, setColLabels] = useState<Record<string, string>>({}),
    [viewerPageId, setViewerPageId] = useState<string>(""),
    [viewRotations, setViewRotations] = useState<Record<string, number>>({});
  useEffect(() => {
    seenActive.current = false;
    setShowJob(false);
    setViewerPageId("");
  }, [id]);
  useEffect(() => {
    try {
      localStorage.setItem("scorehub.splitView", splitView ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [splitView]);
  const query = useQuery({
    queryKey: ["class", id],
    refetchInterval: 5000,
    queryFn: () => api<ClassDetail>(`/classes/${id}`),
  });
  const jobs = useQuery({
    queryKey: ["jobs", id],
    queryFn: () => api<Job[]>(`/jobs?classId=${id}`),
    refetchInterval: (q) =>
      q.state.data?.some((j) => ["queued", "running"].includes(j.status))
        ? 800
        : 3000,
  });
  const latestJob = jobs.data?.[0],
    active = jobs.data?.some((j) => ["queued", "running"].includes(j.status));
  useEffect(() => {
    if (active) {
      seenActive.current = true;
      setShowJob(true);
      return;
    }
    if (latestJob?.id) {
      try {
        if (sessionStorage.getItem(`scorehub.showJob.${id}`) === latestJob.id) {
          seenActive.current = true;
          setShowJob(true);
        }
      } catch {
        /* ignore */
      }
    }
  }, [active, latestJob?.id, id]);
  useEffect(() => {
    if (
      latestJob &&
      ["completed", "partial", "failed"].includes(latestJob.status)
    ) {
      setViewerPageId("");
      void client.invalidateQueries({ queryKey: ["class", id] });
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["overview"] });
    }
  }, [latestJob?.id, latestJob?.status, client, id]);
  const ocr = useMutation({
    mutationFn: (pageIds?: string[]) =>
      post(`/classes/${id}/ocr`, pageIds ? { pageIds } : {}),
    onSuccess: () => {
      seenActive.current = true;
      setShowJob(true);
      void client.invalidateQueries({ queryKey: ["jobs", id] });
      toast("Đã thêm vào hàng đợi đối chiếu.");
    },
    onError: (e) => toast(e.message, true),
  });
  const saveCell = useMutation({
    mutationFn: ({ cellId, value }: { cellId: string; value: string }) =>
      patch(`/classes/${id}/cells/${cellId}`, { value }),
    onSuccess: () => {
      setEditingCell(null);
      void client.invalidateQueries({ queryKey: ["class", id] });
      void client.invalidateQueries({ queryKey: ["classes"] });
    },
    onError: (e) => toast(e.message, true),
  });
  const confirmCell = useMutation({
    mutationFn: (cellId: string) =>
      patch(`/classes/${id}/cells/${cellId}`, { confirm: true }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["class", id] });
      void client.invalidateQueries({ queryKey: ["classes"] });
    },
    onError: (e) => toast(e.message, true),
  });
  const confirmAllCells = useMutation({
    mutationFn: () =>
      post<{ ok: boolean; confirmed: number }>(
        `/classes/${id}/cells/confirm-all`,
        {},
      ),
    onSuccess: (d) => {
      void client.invalidateQueries({ queryKey: ["class", id] });
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["overview"] });
      toast(`Đã xác nhận ${d.confirmed} ô.`);
    },
    onError: (e) => toast(e.message, true),
  });
  const cancelAllCells = useMutation({
    mutationFn: () =>
      post<{ ok: boolean; cancelled: number; revertedCells: number; pagesRemoved: number }>(
        `/classes/${id}/cells/cancel-all`,
        {},
      ),
    onSuccess: () => {
      select(null);
      void client.invalidateQueries({ queryKey: ["class", id] });
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["overview"] });
      toast("Đã hủy toàn bộ kết quả ảnh và giữ nguyên bảng điểm hiện tại.");
    },
    onError: (e) => toast(e.message, true),
  });
  const cancelJob = useMutation({
    mutationFn: (jobId: string) => post(`/jobs/${jobId}/cancel`, {}),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["jobs", id] });
      toast("Đã hủy tiến trình đối chiếu.");
    },
    onError: (e: Error) => toast(e.message, true),
  });
  const confirmMeta = useMutation({
    mutationFn: ({ studentId, field }: { studentId: string; field: string }) =>
      api(`/classes/${id}/students/${studentId}/meta-confirm`, {
        method: "PATCH",
        body: JSON.stringify({ field }),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["class", id] });
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["overview"] });
      toast("Đã xác nhận thông tin khớp.");
    },
    onError: (e: Error) => toast(e.message, true),
  });
  const saveMeta = useMutation({
    mutationFn: ({
      studentId,
      field,
      label,
      value,
    }: {
      studentId: string;
      field: string;
      label: string;
      value: string;
    }) =>
      api(`/classes/${id}/students/${studentId}/meta`, {
        method: "PATCH",
        body: JSON.stringify({ field, label, value }),
      }),
    onSuccess: () => {
      setEditingMeta(null);
      void client.invalidateQueries({ queryKey: ["class", id] });
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["overview"] });
      toast("Đã cập nhật thông tin.");
    },
    onError: (e: Error) => toast(e.message, true),
  });
  const acceptRowSuggestion = useMutation({
    mutationFn: (observationId: string) =>
      post<{ id: string; externalId: string; name?: string; ordinal: number }>(
        `/classes/${id}/suggestions/rows/${observationId}/accept`,
        {},
      ),
    onSuccess: (student) => {
      void client.invalidateQueries({ queryKey: ["class", id] });
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["overview"] });
      if (student?.id) {
        setExpandedStudentId(student.id);
        setTimeout(() => {
          document
            .querySelector(`tr[data-student-id="${student.id}"]`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 250);
      }
      toast(
        student?.externalId
          ? `Đã bổ sung học sinh ${student.externalId}${student.name ? ` (${student.name})` : ""} vào hàng #${student.ordinal}.`
          : "Đã bổ sung học sinh vào bảng điểm.",
      );
    },
    onError: (e) => toast(e.message, true),
  });
  const dismissRowSuggestion = useMutation({
    mutationFn: (observationId: string) =>
      del(`/classes/${id}/suggestions/rows/${observationId}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["class", id] });
    },
    onError: (e) => toast(e.message, true),
  });
  const acceptColumnSuggestion = useMutation({
    mutationFn: (payload: {
      label: string;
      pageId?: string;
      gridIndex?: number;
    }) => post(`/classes/${id}/suggestions/columns`, payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["class", id] });
      toast("Đã bổ sung cột điểm.");
    },
    onError: (e) => toast(e.message, true),
  });
  const acceptAllSuggestions = useMutation({
    mutationFn: (
      columns: Array<{ label: string; pageId?: string; gridIndex?: number }>,
    ) => post(`/classes/${id}/suggestions/accept-all`, { columns }),
    onSuccess: (d: any) => {
      void client.invalidateQueries({ queryKey: ["class", id] });
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["overview"] });
      const rowsAdded = d?.addedRows ?? 0;
      const colsAdded = d?.addedCols ?? 0;
      if (rowsAdded === 0 && colsAdded === 0) {
        toast("Không có hàng hoặc cột mới nào cần bổ sung.");
      } else {
        toast(`Đã bổ sung ${rowsAdded} hàng và ${colsAdded} cột vào bảng điểm.`);
      }
    },
    onError: (e) => toast(e.message, true),
  });
  const saveViewRotation = useMutation({
    mutationFn: ({
      pageId,
      viewRotation,
    }: {
      pageId: string;
      viewRotation: number;
    }) => patch(`/pages/${pageId}`, { viewRotation }),
    onError: (e) => toast(e.message, true),
  });
  const removeStudent = useMutation({
    mutationFn: (studentId: string) =>
      del(`/classes/${id}/students/${studentId}`),
    onSuccess: (_d, studentId) => {
      if (expandedStudentId === studentId) setExpandedStudentId(null);
      void client.invalidateQueries({ queryKey: ["class", id] });
      void client.invalidateQueries({ queryKey: ["classes"] });
      toast("Đã xóa học sinh.");
    },
    onError: (e) => toast(e.message, true),
  });
  const archive = useMutation({
    mutationFn: () =>
      patch(`/classes/${id}`, { archived: !query.data?.archived }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["class", id] });
      void client.invalidateQueries({ queryKey: ["overview"] });
      toast(
        query.data?.archived
          ? "Đã khôi phục lớp."
          : "Lớp đã được lưu trữ. Có thể mở lại từ bộ lọc Lưu trữ.",
      );
    },
    onError: (e) => toast(e.message, true),
  });
  const extraKeys = useMemo(() => {
    const keys = new Set<string>(["Email"]);
    for (const s of query.data?.students ?? []) {
      if (!s.extraFields) continue;
      for (const [k, v] of Object.entries(s.extraFields)) {
        if (k === "SĐT") continue;
        if (v !== null && v !== undefined && String(v).trim() !== "")
          keys.add(k);
      }
    }
    return [...keys];
  }, [query.data?.students]);
  const excelCols = useMemo(() => {
    const rawExcelCols = query.data?.excelColumns;
    const rawCols = query.data?.columns ?? [];
    if (!rawExcelCols?.length) return null;
    const seenScoreKeys = new Set(
      rawExcelCols.filter((c) => c.kind === "score").map((c) => c.key),
    );
    const extraScoreCols = rawCols
      .filter((c) => !seenScoreKeys.has(c.key))
      .map((c, idx) => ({
        key: c.key,
        label: c.label,
        kind: "score" as const,
        sourceColumn: 1000 + idx,
      }));
    const list = [...rawExcelCols, ...extraScoreCols];
    if (!list.some((c) => c.kind === "stt")) {
      list.unshift({
        key: "__auto_stt",
        label: "STT",
        kind: "stt" as const,
        sourceColumn: 0,
      });
    }
    if (!list.some((c) => /e-?mail/i.test(c.label))) {
      const firstScoreIdx = list.findIndex((c) => c.kind === "score");
      const emailCol = {
        key: "__meta_email",
        label: "Email",
        kind: "meta" as const,
        sourceColumn: 0,
      };
      if (firstScoreIdx >= 0) list.splice(firstScoreIdx, 0, emailCol);
      else list.push(emailCol);
    }
    return list;
  }, [query.data?.excelColumns, query.data?.columns]);
  if (query.isPending) return <Spinner />;
  if (query.error)
    return <ErrorBox error={query.error} retry={() => void query.refetch()} />;
  const cls = query.data;
  const showName = cls.students.some((s) => Boolean(s.name?.trim()));
  const showBirth = cls.students.some((s) => Boolean(s.birthDate?.trim()));
  const showHomeroom = cls.students.some((s) => Boolean(s.homeroom?.trim()));
  const showSheetCount = cls.students.some(
    (s) => s.sheetCount !== null && s.sheetCount !== undefined,
  );
  const metaFieldForCol = (kind: "stt" | "id" | "meta", label: string): string => {
    if (kind === "stt") return "stt";
    if (kind === "id") return "id";
    const l = label.toLocaleLowerCase("vi");
    if (/họ.*lót/.test(l)) return "lastName";
    if (/^tên$/.test(l.trim())) return "firstName";
    if (/họ|tên/.test(l)) return "name";
    if (/ngày\s*sinh/.test(l)) return "birthDate";
    if (/lớp/.test(l)) return "homeroom";
    if (/số\s*tờ/.test(l)) return "sheetCount";
    if (/ghi\s*chú|nhận\s*xét/.test(l)) return "note";
    return "extra";
  };
  const getStudentMetaForCol = (
    student: Student,
    kind: "stt" | "id" | "meta",
    label: string,
  ): { field: string; raw: string; status: "matched" | "mismatched" | "review" } | null => {
    const m = student.ocrMeta;
    if (!m) return null;
    const field = metaFieldForCol(kind, label);
    if (field === "extra") return null;
    const entry =
      m[field] ??
      (field === "lastName" || field === "firstName" ? m.name : undefined);
    return entry ? { field, ...entry } : null;
  };
  const visibleMetaCols: Array<{ key: string; kind: "stt" | "id" | "meta"; label: string }> =
    excelCols
      ? excelCols
          .filter((c) => c.kind !== "score")
          .map((c) => ({
            key: c.key,
            kind: c.kind as "stt" | "id" | "meta",
            label: c.label,
          }))
      : [
          { key: "__stt", kind: "stt" as const, label: "STT" },
          { key: "__id", kind: "id" as const, label: cls.identifierLabel || "Mã học sinh" },
          ...(showName ? [{ key: "__name", kind: "meta" as const, label: "Họ và tên" }] : []),
          ...(showBirth ? [{ key: "__birth", kind: "meta" as const, label: "Ngày sinh" }] : []),
          ...(showHomeroom ? [{ key: "__home", kind: "meta" as const, label: "Lớp" }] : []),
          ...(showSheetCount ? [{ key: "__sheet", kind: "meta" as const, label: "Số tờ" }] : []),
          ...extraKeys.map((k) => ({ key: `__extra_${k}`, kind: "meta" as const, label: k })),
        ];
  const counts = { matched: 0, mismatched: 0, review: 0, pending: 0, empty: 0 };
  for (const s of cls.students) {
    for (const mc of visibleMetaCols) {
      const m = getStudentMetaForCol(s, mc.kind, mc.label);
      const st: Status = m?.status ?? "pending";
      counts[st]++;
    }
    for (const c of s.cells) {
      counts[c.status]++;
    }
  }
  const students = cls.students.filter((s) => {
    const matchesSearch = `${s.name} ${s.externalId} ${s.homeroom}`
      .toLocaleLowerCase("vi")
      .includes(search.toLocaleLowerCase("vi"));
    if (!matchesSearch) return false;
    if (filter === "all") return true;
    const scoreMatches = s.cells.some((c) =>
      filter === "unreviewed"
        ? !c.review && ["review", "mismatched"].includes(c.status)
        : c.status === filter,
    );
    if (scoreMatches) return true;
    return visibleMetaCols.some((mc) => {
      const m = getStudentMetaForCol(s, mc.kind, mc.label);
      const st: Status = m?.status ?? "pending";
      return filter === "unreviewed"
        ? st === "review" || st === "mismatched"
        : st === filter;
    });
  });
  const selectedId = params.get("cell"),
    selectedStudent = cls.students.find((s) =>
      s.cells.some((c) => c.id === selectedId),
    ),
    selectedCell = selectedStudent?.cells.find((c) => c.id === selectedId);
  const totalColSpan = excelCols
    ? excelCols.length
    : 2 +
      (showName ? 1 : 0) +
      (showBirth ? 1 : 0) +
      (showHomeroom ? 1 : 0) +
      (showSheetCount ? 1 : 0) +
      extraKeys.length +
      cls.columns.length;
  const rowSuggestions = cls.suggestions?.rows ?? [];
  const colSuggestions = cls.suggestions?.columns ?? [];
  const hasSuggestions = rowSuggestions.length > 0 || colSuggestions.length > 0;
  const activeSplit = splitView && cls.pages.length > 0 && !selectedCell;
  const activePage =
    cls.pages.find((p) => p.id === viewerPageId) ??
    cls.pages[cls.pages.length - 1] ??
    null;
  function getPageRotation(page: Page) {
    if (viewRotations[page.id] !== undefined) return viewRotations[page.id];
    if (page.viewRotation !== undefined) return page.viewRotation;
    try {
      const cached = localStorage.getItem(`scorehub.viewRot.${page.id}`);
      if (cached !== null) {
        const parsed = Number(cached);
        if ([0, 90, 180, 270].includes(parsed)) return parsed;
      }
    } catch {
      /* ignore */
    }
    return 0;
  }
  function rotatePage(page: Page, delta: number) {
    const nextRot = (((getPageRotation(page) + delta) % 360) + 360) % 360;
    setViewRotations((prev) => ({ ...prev, [page.id]: nextRot }));
    try {
      localStorage.setItem(`scorehub.viewRot.${page.id}`, String(nextRot));
    } catch {
      /* ignore */
    }
    saveViewRotation.mutate({ pageId: page.id, viewRotation: nextRot });
  }
  function select(cellId: string | null) {
    setParams(cellId ? { cell: cellId } : {}, { replace: true });
  }
  function next() {
    const candidates = students
      .flatMap((s) => s.cells)
      .filter((c) => !c.review && ["review", "mismatched"].includes(c.status));
    const after = candidates.findIndex((c) => c.id === selectedId);
    const target =
      candidates[after + 1] ?? candidates.find((c) => c.id !== selectedId);
    select(target?.id ?? null);
  }
  return (
    <div className="page-enter class-detail">
      <div className="class-top-bar">
        <div className="class-title-block">
          <h1>
            <span>{cls.name}</span>
            <button
              className="icon-button heading-edit"
              title="Sửa thông tin lớp"
              onClick={() => setEdit(true)}
            >
              <Pencil size={15} />
            </button>
          </h1>
          <p>
            {cls.description ? `${cls.description} · ` : ""}
            {cls.subject ? `${cls.subject} · ` : ""}
            {cls.term ? `${cls.term} · ` : ""}
            {number(cls.students.length)} học sinh · {cls.columns.length} cột · {cls.pages.length} trang
          </p>
        </div>
        <div className="detail-stats">
          {(["matched", "mismatched", "review", "pending"] as Status[]).map(
            (status) => (
              <button
                className={filter === status ? "selected" : ""}
                key={status}
                onClick={() => setFilter(filter === status ? "all" : status)}
              >
                <Badge status={status} />
                <strong>{number(counts[status])}</strong>
              </button>
            ),
          )}
        </div>
        <div className="button-group class-top-actions">
          <a className="button secondary" href={`/api/classes/${id}/export`}>
            <ArrowDownToLine size={15} />
            Xuất Excel
          </a>
          <button
            type="button"
            className="button secondary finalize-save-btn"
            disabled={active || !cls.students.length}
            onClick={() => setFinalizeOpen(true)}
          >
            <CheckCircle2 size={15} />
            Xác nhận lưu bảng điểm
          </button>
          <button
            type="button"
            className="button primary"
            disabled={active}
            onClick={() => setPurpose("entry")}
            title="Nhập điểm mới từ ảnh và tự động đối chiếu với bảng điểm hiện tại"
          >
            <Camera size={15} />
            Nhập điểm &amp; đối chiếu
          </button>
        </div>
      </div>
      {(active || (showJob && seenActive.current)) && latestJob && (
        <JobProgress
          job={latestJob}
          onCancel={
            active ? () => cancelJob.mutate(latestJob.id) : undefined
          }
          cancelling={cancelJob.isPending}
          onDismiss={() => {
            try {
              sessionStorage.removeItem(`scorehub.showJob.${id}`);
            } catch {
              /* ignore */
            }
            seenActive.current = false;
            setShowJob(false);
          }}
        />
      )}
      {cls.pages.some((p) => p._count.observations > 0) && !hasSuggestions && (
        <div className="notice">
          <Search size={17} />
          <div>
            Có {cls.pages.reduce((n, p) => n + p._count.observations, 0)} hàng
            chưa ghép chắc chắn với học sinh từ ảnh tải lên.
          </div>
        </div>
      )}
      {hasSuggestions && (
        <section className="suggestion-strip">
          <div className="suggestion-strip-head">
            <button
              type="button"
              className="suggestion-toggle"
              onClick={() => setSuggestionsOpen((v) => !v)}
            >
              <ScanLine size={15} />
              <strong>
                Gợi ý bổ sung từ ảnh đối chiếu (
                {rowSuggestions.length > 0 ? `${rowSuggestions.length} hàng` : ""}
                {rowSuggestions.length > 0 && colSuggestions.length > 0 ? " · " : ""}
                {colSuggestions.length > 0 ? `${colSuggestions.length} cột` : ""})
              </strong>
              <ChevronDown
                size={15}
                className={suggestionsOpen ? "rotated" : ""}
              />
            </button>
            <div className="suggestion-strip-actions">
              <button
                type="button"
                className="button secondary small accept-all-btn"
                disabled={acceptAllSuggestions.isPending}
                onClick={() =>
                  acceptAllSuggestions.mutate(
                    colSuggestions.map((colSug) => ({
                      label: (
                        colLabels[colSug.id] ?? colSug.suggestedLabel
                      ).trim(),
                      pageId: colSug.pageId,
                      gridIndex: colSug.gridIndex,
                    })),
                  )
                }
              >
                <Check size={13} />
                Chấp nhận tất cả
              </button>
            </div>
          </div>
          {suggestionsOpen && (
            <div className="suggestion-list">
              {colSuggestions.map((colSug) => {
                const labelVal =
                  colLabels[colSug.id] ?? colSug.suggestedLabel;
                return (
                  <div key={colSug.id} className="suggestion-chip">
                    <span className="suggestion-kind">Cột mới</span>
                    <input
                      className="suggestion-col-input"
                      value={labelVal}
                      aria-label="Tên cột gợi ý"
                      onChange={(e) =>
                        setColLabels((prev) => ({
                          ...prev,
                          [colSug.id]: e.target.value,
                        }))
                      }
                    />
                    <small>{colSug.pageLabel}</small>
                    <button
                      type="button"
                      className="suggestion-tick-btn"
                      title="Xác nhận thêm cột"
                      aria-label="Xác nhận thêm cột"
                      disabled={
                        acceptColumnSuggestion.isPending || !labelVal.trim()
                      }
                      onClick={() =>
                        acceptColumnSuggestion.mutate({
                          label: labelVal.trim(),
                          pageId: colSug.pageId,
                          gridIndex: colSug.gridIndex,
                        })
                      }
                    >
                      <Check size={13} />
                    </button>
                  </div>
                );
              })}
              {rowSuggestions.map((rowSug) => {
                const scorePreview = rowSug.cells
                  .filter((c) => c.value !== null && c.value !== "")
                  .slice(0, 4)
                  .map((c) => c.value)
                  .join(" · ");
                return (
                  <div key={rowSug.id} className="suggestion-chip">
                    <span className="suggestion-kind">
                      Hàng #{rowSug.stt ?? rowSug.rowIndex + 1}
                    </span>
                    <strong>{rowSug.externalId || "Chưa rõ mã"}</strong>
                    {rowSug.name && <span>{rowSug.name}</span>}
                    {scorePreview && <small>{scorePreview}</small>}
                    <button
                      type="button"
                      className="suggestion-tick-btn"
                      title="Xác nhận bổ sung học sinh"
                      aria-label="Xác nhận bổ sung học sinh"
                      disabled={acceptRowSuggestion.isPending}
                      onClick={() => acceptRowSuggestion.mutate(rowSug.id)}
                    >
                      <Check size={13} />
                    </button>
                    <button
                      type="button"
                      className="suggestion-dismiss-btn"
                      title="Bỏ qua gợi ý"
                      aria-label="Bỏ qua gợi ý"
                      disabled={dismissRowSuggestion.isPending}
                      onClick={() => dismissRowSuggestion.mutate(rowSug.id)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
      <div className="detail-tab-row">
        <div className="tabs">
          <button type="button" className="selected">
            <FileSpreadsheet size={16} />
            Bảng điểm<span>{cls.students.length}</span>
          </button>
          {cls.finalizedAt && (
            <span
              className={`finalize-status-pill ${cls.dirtySinceFinalize ? "dirty" : "clean"}`}
            >
              <CheckCircle2 size={13} />
              {cls.dirtySinceFinalize
                ? "Có thay đổi chưa xác nhận lại"
                : `Đã xác nhận bản cuối · ${new Date(cls.finalizedAt).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}`}
            </span>
          )}
        </div>
        <button
          className="text-button muted"
          onClick={() => archive.mutate()}
          disabled={archive.isPending}
        >
          <Archive size={14} />
          {cls.archived ? "Khôi phục lớp" : "Lưu trữ lớp"}
        </button>
      </div>
      <div
        className={`score-workspace ${
          selectedCell ? "with-review" : activeSplit ? "with-sheet" : ""
        }`}
      >
          <section className="panel scores-panel">
            <div className="table-toolbar">
              <div className="search-input">
                <Search size={16} />
                <input
                  value={search}
                  aria-label="Tìm học sinh"
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm tên hoặc mã học sinh…"
                />
              </div>
              <select
                value={filter}
                aria-label="Lọc các ô"
                onChange={(e) => setFilter(e.target.value as typeof filter)}
              >
                <option value="all">Tất cả các ô</option>
                <option value="matched">Khớp</option>
                <option value="mismatched">Không khớp</option>
                <option value="review">Cần kiểm tra</option>
                <option value="pending">Chưa xử lý</option>
                <option value="unreviewed">Chưa kiểm duyệt sai lệch</option>
              </select>
              {(() => {
                const autoFilledPending = cls.students.reduce(
                  (sum, s) =>
                    sum +
                    s.cells.filter(
                      (c) => c.pendingVerification && c.status === "pending",
                    ).length,
                  0,
                );
                const totalPending =
                  counts.review + counts.mismatched + autoFilledPending;
                const hasUnconfirmedOcr =
                  totalPending > 0 ||
                  hasSuggestions ||
                  cls.students.some((s) =>
                    s.cells.some((c) => Boolean(c.revision && !c.review)),
                  );
                return hasUnconfirmedOcr ? (
                  <>
                    {totalPending > 0 && (
                      <button
                        type="button"
                        className="button secondary small confirm-all-btn"
                        title="Xác nhận tất cả các ô điểm và ô thông tin cần kiểm tra / không khớp"
                        disabled={confirmAllCells.isPending || cancelAllCells.isPending || active}
                        onClick={() => confirmAllCells.mutate()}
                      >
                        <Check size={14} />
                        Xác nhận tất cả ({totalPending})
                      </button>
                    )}
                    <button
                      type="button"
                      className="button secondary small cancel-all-btn"
                      title="Hủy toàn bộ kết quả nhận dạng từ ảnh chưa xác nhận và giữ nguyên bảng điểm hiện tại"
                      disabled={cancelAllCells.isPending || confirmAllCells.isPending || active}
                      onClick={() => cancelAllCells.mutate()}
                    >
                      <X size={14} />
                      {cancelAllCells.isPending ? "Đang hủy…" : "Hủy tất cả"}
                    </button>
                  </>
                ) : null;
              })()}
              {cls.pages.length > 0 && (
                <button
                  type="button"
                  className={`button secondary small ${splitView ? "active-toggle" : ""}`}
                  title="Xem song song bảng điểm và ảnh gốc"
                  onClick={() => {
                    if (selectedCell) select(null);
                    setSplitView((v) => !v);
                  }}
                >
                  <Columns2 size={15} />
                  Song song
                </button>
              )}
              <button
                className="icon-button"
                title="Thêm học sinh"
                aria-label="Thêm học sinh"
                onClick={() => setAdd(true)}
              >
                <Plus size={18} />
              </button>
            </div>
            {students.length ? (
              <>
                <div className="table-scroll">
                  <table className="score-table">
                    <thead>
                      {excelCols ? (
                        <tr>
                          {excelCols.map((col) => (
                            <th
                              key={col.key}
                              className={
                                col.kind === "stt"
                                  ? "row-number"
                                  : col.kind === "id"
                                    ? "id-column"
                                    : col.kind === "meta"
                                      ? "meta-col"
                                      : undefined
                              }
                            >
                              <span>{col.label}</span>
                            </th>
                          ))}
                        </tr>
                      ) : (
                        <tr>
                          <th className="row-number">STT</th>
                          <th className="id-column">
                            {cls.identifierLabel || "Mã học sinh"}
                          </th>
                          {showName && (
                            <th className="name-column">Họ và tên</th>
                          )}
                          {showBirth && <th className="meta-col">Ngày sinh</th>}
                          {showHomeroom && <th className="meta-col">Lớp</th>}
                          {showSheetCount && <th className="meta-col">Số tờ</th>}
                          {extraKeys.map((k) => (
                            <th key={k} className="meta-col">
                              <span>{k}</span>
                            </th>
                          ))}
                          {cls.columns.map((col) => (
                            <th key={col.key}>
                              <span>{col.label}</span>
                            </th>
                          ))}
                        </tr>
                      )}
                    </thead>
                    <tbody>
                      {students.map((student) => {
                        const isExpanded = expandedStudentId === student.id;
                        const sortedRevs = student.cells
                          .map((c) => c.revision)
                          .filter((r): r is NonNullable<typeof r> => Boolean(r))
                          .sort(
                            (a, b) =>
                              new Date(b.createdAt).getTime() -
                              new Date(a.createdAt).getTime(),
                          );
                        const rowCropAssetId = sortedRevs.find(
                          (r) => r.rowCropAssetId,
                        )?.rowCropAssetId;
                        const fallbackRev = sortedRevs.find(
                          (r) => r.assetId && r.bbox,
                        );
                        const firstCell = student.cells[0];
                        const renderScoreCell = (colKey: string, colLabel: string) => {
                          const cell = student.cells.find(
                            (c) => c.columnKey === colKey,
                          );
                          if (!cell) return <td key={colKey}>—</td>;
                          const displayValue =
                            cell.finalGrade ?? cell.expectedValue ?? "";
                          const isEditing = editingCell?.id === cell.id;
                          const isNewlyEntered = Boolean(
                            cell.ocrFilledBlank && cell.pendingVerification,
                          );
                          const tdTint = isNewlyEntered
                            ? "meta-cell-entered"
                            : cell.status === "matched" ||
                                cell.status === "mismatched" ||
                                cell.status === "review"
                              ? `meta-cell-${cell.status}`
                              : "";
                          return (
                            <td
                              key={colKey}
                              className={`score-td ${tdTint} ${cell.pendingVerification ? "ai-entry-cell" : ""}`.trim()}
                              title={
                                isNewlyEntered
                                  ? `Ô trống vừa được nhập tạm từ ảnh (${displayValue}). Bấm ✓ hoặc Xác nhận tất cả để lưu, hoặc Hủy tất cả để bỏ.`
                                  : cell.revision?.rawText
                                    ? `OCR đọc: ${cell.revision.rawText}${cell.pendingVerification ? " (đối chiếu từ ảnh, chờ xác nhận)" : ""}`
                                    : cell.pendingVerification
                                      ? "Điểm nhập từ ảnh, chờ đối chiếu"
                                      : undefined
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedStudentId(student.id);
                                setEditingMeta(null);
                                setEditingCell({
                                  id: cell.id,
                                  value: displayValue,
                                });
                              }}
                            >
                              {isEditing ? (
                                <input
                                  autoFocus
                                  className="grade-inline-input"
                                  value={editingCell.value}
                                  onChange={(e) =>
                                    setEditingCell({
                                      id: cell.id,
                                      value: e.target.value,
                                    })
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.currentTarget.blur();
                                    } else if (e.key === "Escape") {
                                      setEditingCell(null);
                                    }
                                  }}
                                  onBlur={() => {
                                    const nextVal = editingCell.value.trim();
                                    if (nextVal !== displayValue) {
                                      saveCell.mutate({
                                        cellId: cell.id,
                                        value: nextVal,
                                      });
                                    } else {
                                      setEditingCell(null);
                                    }
                                  }}
                                />
                              ) : (
                                <div
                                  role="button"
                                  tabIndex={0}
                                  className={`grade-cell compact unified ${cell.status} ${selectedId === cell.id ? "chosen" : ""}`}
                                  aria-label={`${student.externalId}, ${colLabel}: ${displayValue || "trống"}`}
                                >
                                  <div className="grade-value-wrap">
                                    <span className="grade-single-value">
                                      {displayValue !== ""
                                        ? displayValue
                                        : cell.revision?.value
                                          ? `${cell.revision.value}?`
                                          : "—"}
                                    </span>
                                      {isNewlyEntered && displayValue !== "" && (
                                        <span className="grade-entered-pill">
                                          Mới nhập
                                        </span>
                                      )}
                                      {displayValue !== "" &&
                                        cell.revision?.value != null &&
                                        cell.revision.value !== displayValue &&
                                        (cell.status === "mismatched" ||
                                          cell.status === "review") && (
                                          <button
                                            type="button"
                                            className="grade-ocr-suggest"
                                            title={`Ảnh vừa quét: ${cell.revision.value} (lệch điểm hệ thống ${displayValue}). Bấm để áp dụng điểm vừa quét.`}
                                            disabled={saveCell.isPending}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              saveCell.mutate({
                                                cellId: cell.id,
                                                value: cell.revision!.value!,
                                              });
                                            }}
                                          >
                                            Ảnh: {cell.revision.value}
                                          </button>
                                        )}
                                    </div>
                                    {isNewlyEntered ||
                                    cell.status === "review" ||
                                    cell.status === "mismatched" ||
                                    (displayValue === "" &&
                                      cell.revision?.value != null) ? (
                                      <button
                                        type="button"
                                        className={`meta-tick-btn ${cell.status === "mismatched" ? "is-mismatched" : isNewlyEntered ? "is-entered" : ""}`}
                                        title={
                                          isNewlyEntered
                                            ? "Xác nhận điểm vừa nhập từ ảnh"
                                            : cell.status === "mismatched"
                                              ? "Xác nhận số trên bảng đúng (OCR nhận dạng sai)"
                                              : "Xác nhận đúng điểm"
                                        }
                                      aria-label={
                                        cell.status === "mismatched"
                                          ? "Xác nhận số trên bảng đúng"
                                          : "Xác nhận đúng điểm"
                                      }
                                      disabled={confirmCell.isPending}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        confirmCell.mutate(cell.id);
                                      }}
                                    >
                                      <Check size={11} />
                                    </button>
                                  ) : (
                                    cell.status === "matched" && (
                                      <i className="dot meta-dot matched" />
                                    )
                                  )}
                                </div>
                              )}
                            </td>
                          );
                        };
                        const deleteBtn = (
                          <button
                            type="button"
                            className="icon-button row-delete-btn"
                            aria-label="Xóa học sinh"
                            title="Xóa học sinh"
                            disabled={removeStudent.isPending}
                            onClick={(e) => {
                              e.stopPropagation();
                              removeStudent.mutate(student.id);
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        );
                        const metaInfo = (
                          kind: "stt" | "id" | "meta",
                          label: string,
                        ) => getStudentMetaForCol(student, kind, label);
                        const renderMetaBadge = (
                          meta: { field: string; raw: string; status: "matched" | "mismatched" | "review" } | null,
                        ) => {
                          if (!meta) return null;
                          if (meta.status === "mismatched" || meta.status === "review") {
                            return (
                              <button
                                type="button"
                                className={`meta-tick-btn ${meta.status === "mismatched" ? "is-mismatched" : ""}`}
                                title={`Xác nhận thông tin trên bảng đúng (OCR đọc: ${meta.raw || "trống"})`}
                                aria-label="Xác nhận trường thông tin đúng"
                                disabled={confirmMeta.isPending}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  confirmMeta.mutate({
                                    studentId: student.id,
                                    field: meta.field,
                                  });
                                }}
                              >
                                <Check size={11} />
                              </button>
                            );
                          }
                          return <i className="dot meta-dot matched" />;
                        };
                        const renderMetaCell = ({
                          colKey,
                          kind,
                          label,
                          displayValue,
                          rawEditValue,
                          tdClass,
                          bold = false,
                          withDelete = false,
                        }: {
                          colKey: string;
                          kind: "stt" | "id" | "meta";
                          label: string;
                          displayValue: string;
                          rawEditValue: string;
                          tdClass: string;
                          bold?: boolean;
                          withDelete?: boolean;
                        }) => {
                          const meta = metaInfo(kind, label);
                          const field = meta?.field ?? metaFieldForCol(kind, label);
                          const isEditingThis =
                            editingMeta?.studentId === student.id &&
                            editingMeta?.colKey === colKey;
                          const ocrRaw = meta?.raw?.trim() ?? "";
                          const showSuggest =
                            Boolean(meta) &&
                            (meta!.status === "mismatched" || meta!.status === "review") &&
                            ocrRaw !== "" &&
                            ocrRaw.toLocaleLowerCase("vi") !== displayValue.trim().toLocaleLowerCase("vi");
                          return (
                            <td
                              key={colKey}
                              className={`${tdClass} editable-meta-td ${meta ? `meta-cell-${meta.status}` : ""}`.trim()}
                              title={
                                meta
                                  ? `OCR đọc: ${meta.raw || "trống"} · Nhấp để sửa trực tiếp`
                                  : "Nhấp để sửa trực tiếp"
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedStudentId(student.id);
                                setEditingCell(null);
                                setEditingMeta({
                                  studentId: student.id,
                                  colKey,
                                  field,
                                  label,
                                  value: rawEditValue,
                                });
                              }}
                            >
                              {isEditingThis ? (
                                <input
                                  autoFocus
                                  className="grade-inline-input meta-inline-input"
                                  value={editingMeta.value}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) =>
                                    setEditingMeta({
                                      ...editingMeta,
                                      value: e.target.value,
                                    })
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.currentTarget.blur();
                                    } else if (e.key === "Escape") {
                                      setEditingMeta(null);
                                    }
                                  }}
                                  onBlur={() => {
                                    const nextVal = editingMeta.value.trim();
                                    if (nextVal !== rawEditValue.trim()) {
                                      saveMeta.mutate({
                                        studentId: student.id,
                                        field,
                                        label,
                                        value: nextVal,
                                      });
                                    } else {
                                      setEditingMeta(null);
                                    }
                                  }}
                                />
                              ) : (
                                <div className="id-column-inner meta-cell-inner">
                                  {kind === "stt" && (
                                    <button
                                      type="button"
                                      className={`row-expand-btn ${isExpanded ? "is-open" : ""}`}
                                      title={isExpanded ? "Đóng ảnh bằng chứng" : "Mở ảnh bằng chứng"}
                                      aria-label={isExpanded ? "Đóng ảnh bằng chứng" : "Mở ảnh bằng chứng"}
                                      aria-expanded={isExpanded}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setExpandedStudentId(isExpanded ? null : student.id);
                                      }}
                                    >
                                      {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                    </button>
                                  )}
                                  <div className="meta-value-wrap">
                                    {bold ? (
                                      <strong>{displayValue || "—"}</strong>
                                    ) : (
                                      <span>{displayValue || "—"}</span>
                                    )}
                                    {showSuggest && (
                                      <button
                                        type="button"
                                        className="grade-ocr-suggest meta-ocr-suggest"
                                        title={`Ảnh vừa quét: ${ocrRaw} (lệch dữ liệu hệ thống). Bấm để áp dụng theo ảnh.`}
                                        disabled={saveMeta.isPending}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          saveMeta.mutate({
                                            studentId: student.id,
                                            field,
                                            label,
                                            value: ocrRaw,
                                          });
                                        }}
                                      >
                                        Ảnh: {ocrRaw}
                                      </button>
                                    )}
                                  </div>
                                  <div className="meta-actions-inline">
                                    {renderMetaBadge(meta)}
                                    {withDelete && deleteBtn}
                                  </div>
                                </div>
                              )}
                            </td>
                          );
                        };
                        return (
                          <Fragment key={student.id}>
                            <tr
                              data-student-id={student.id}
                              className={`student-row ${isExpanded ? "expanded" : ""}`}
                              onClick={() =>
                                setExpandedStudentId(
                                  isExpanded ? null : student.id,
                                )
                              }
                            >
                              {excelCols ? (
                                excelCols.map((col, colIdx) => {
                                  if (col.kind === "score")
                                    return renderScoreCell(col.key, col.label);
                                  if (col.kind === "stt") {
                                    const valStr = String(student.extraFields?.[col.label] ?? student.ordinal);
                                    return renderMetaCell({
                                      colKey: col.key,
                                      kind: "stt",
                                      label: col.label,
                                      displayValue: valStr,
                                      rawEditValue: valStr,
                                      tdClass: "row-number",
                                    });
                                  }
                                  if (col.kind === "id") {
                                    return renderMetaCell({
                                      colKey: col.key,
                                      kind: "id",
                                      label: col.label,
                                      displayValue: student.externalId,
                                      rawEditValue: student.externalId,
                                      tdClass: "id-column",
                                      withDelete: true,
                                    });
                                  }
                                  const rawVal = student.extraFields?.[col.label];
                                  const strVal =
                                    rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== ""
                                      ? /ngày\s*sinh/i.test(col.label)
                                        ? formatBirthDate(String(rawVal))
                                        : String(rawVal)
                                      : "";
                                  return renderMetaCell({
                                    colKey: col.key,
                                    kind: "meta",
                                    label: col.label,
                                    displayValue: strVal,
                                    rawEditValue: strVal,
                                    tdClass: "meta-col",
                                    withDelete: colIdx === 0 && !excelCols.some((c) => c.kind === "id"),
                                  });
                                })
                              ) : (
                                <>
                                  {renderMetaCell({
                                    colKey: "__stt",
                                    kind: "stt",
                                    label: "STT",
                                    displayValue: String(student.ordinal),
                                    rawEditValue: String(student.ordinal),
                                    tdClass: "row-number",
                                  })}
                                  {renderMetaCell({
                                    colKey: "__id",
                                    kind: "id",
                                    label: cls.identifierLabel || "Mã học sinh",
                                    displayValue: student.externalId,
                                    rawEditValue: student.externalId,
                                    tdClass: "id-column",
                                    withDelete: !showName,
                                  })}
                                  {showName &&
                                    renderMetaCell({
                                      colKey: "__name",
                                      kind: "meta",
                                      label: "Họ và tên",
                                      displayValue: student.name || "",
                                      rawEditValue: student.name || "",
                                      tdClass: "name-column",
                                      bold: true,
                                      withDelete: true,
                                    })}
                                  {showBirth &&
                                    renderMetaCell({
                                      colKey: "__birth",
                                      kind: "meta",
                                      label: "Ngày sinh",
                                      displayValue: formatBirthDate(student.birthDate),
                                      rawEditValue: formatBirthDate(student.birthDate),
                                      tdClass: "meta-col",
                                    })}
                                  {showHomeroom &&
                                    renderMetaCell({
                                      colKey: "__home",
                                      kind: "meta",
                                      label: "Lớp",
                                      displayValue: student.homeroom || "",
                                      rawEditValue: student.homeroom || "",
                                      tdClass: "meta-col",
                                    })}
                                  {showSheetCount &&
                                    renderMetaCell({
                                      colKey: "__sheet",
                                      kind: "meta",
                                      label: "Số tờ",
                                      displayValue:
                                        student.sheetCount !== null && student.sheetCount !== undefined
                                          ? String(student.sheetCount)
                                          : "",
                                      rawEditValue:
                                        student.sheetCount !== null && student.sheetCount !== undefined
                                          ? String(student.sheetCount)
                                          : "",
                                      tdClass: "meta-col",
                                    })}
                                  {extraKeys.map((k) => {
                                    const v = String(student.extraFields?.[k] ?? "");
                                    return renderMetaCell({
                                      colKey: `__extra_${k}`,
                                      kind: "meta",
                                      label: k,
                                      displayValue: v,
                                      rawEditValue: v,
                                      tdClass: "meta-col",
                                    });
                                  })}
                                  {cls.columns.map((col) =>
                                    renderScoreCell(col.key, col.label),
                                  )}
                                </>
                              )}
                            </tr>
                            {isExpanded && (
                              <tr
                                key={`${student.id}-evidence`}
                                className="row-evidence-tr"
                              >
                                <td colSpan={totalColSpan}>
                                  <div className="row-evidence-box">
                                    {rowCropAssetId ? (
                                      <img
                                        className="row-evidence-img"
                                        src={fileUrl(rowCropAssetId)}
                                        alt={student.externalId}
                                      />
                                    ) : fallbackRev?.assetId && fallbackRev?.bbox ? (
                                      <div className="row-evidence-fallback">
                                        <img
                                          src={fileUrl(fallbackRev.assetId)}
                                          alt={student.externalId}
                                          style={{
                                            objectPosition: `50% ${(fallbackRev.bbox.y + fallbackRev.bbox.height / 2) * 100}%`,
                                          }}
                                        />
                                      </div>
                                    ) : (
                                      <div className="row-evidence-empty">
                                        <ScanLine size={15} />
                                        <span>Chưa có bằng chứng ảnh cho học sinh này.</span>
                                        {cls.pages.length > 0 && (
                                          <button
                                            type="button"
                                            className="button secondary small"
                                            disabled={ocr.isPending || active}
                                            onClick={() =>
                                              ocr.mutate(undefined)
                                            }
                                          >
                                            Đối chiếu điểm
                                          </button>
                                        )}
                                      </div>
                                    )}
                                    <div className="row-evidence-actions">
                                      {firstCell && (
                                        <button
                                          type="button"
                                          className="icon-button row-evidence-detail"
                                          title="Chi tiết"
                                          aria-label="Chi tiết"
                                          onClick={() => select(firstCell.id)}
                                        >
                                          <ArrowRight size={15} />
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        className="icon-button row-evidence-close"
                                        title="Đóng"
                                        aria-label="Đóng"
                                        onClick={() => setExpandedStudentId(null)}
                                      >
                                        <X size={15} />
                                      </button>
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="table-footer">
                  <span>
                    {number(students.length)} / {number(cls.students.length)}
                  </span>
                </div>
              </>
            ) : (
              <Empty
                icon={<Users size={28} />}
                title={
                  cls.students.length
                    ? "Không có học sinh phù hợp"
                    : "Lớp chưa có học sinh"
                }
                description={
                  cls.students.length
                    ? "Đổi bộ lọc hoặc từ khóa tìm kiếm."
                    : "Nhập Excel, thêm học sinh hoặc chạy OCR để số hóa từ ảnh."
                }
              >
                <div className="button-group">
                  <Link
                    className="button secondary small"
                    to={`/import?class=${id}`}
                  >
                    <UploadCloud size={15} />
                    Thêm tài liệu
                  </Link>
                  <button
                    className="button secondary small"
                    onClick={() => setAdd(true)}
                  >
                    <Plus size={15} />
                    Thêm học sinh
                  </button>
                </div>
              </Empty>
            )}
          </section>
          {selectedCell && selectedStudent ? (
            <ReviewPanel
              key={selectedCell.id}
              cls={cls}
              cell={selectedCell}
              student={selectedStudent}
              onClose={() => select(null)}
              onNext={next}
            />
          ) : (
            activeSplit &&
            activePage && (
              <SheetViewer
                pages={cls.pages}
                activePage={activePage}
                onSelectPage={setViewerPageId}
                rotation={getPageRotation(activePage)}
                onRotate={(delta) => rotatePage(activePage, delta)}
                onClose={() => setSplitView(false)}
              />
            )
          )}
        </div>
      {purpose && <PhotoFlow classId={cls.id} purpose={purpose} onClose={()=>setPurpose(null)} />}
      {edit && <ClassForm initial={cls} onClose={() => setEdit(false)} />}
      {add && <AddStudent classId={cls.id} onClose={() => setAdd(false)} />}
      {finalizeOpen && (
        <FinalizeClassModal
          cls={cls}
          defaultAutoSend={Boolean(user.smtpAutoSend)}
          hasSmtpConfig={Boolean(user.hasSmtpConfig)}
          onClose={() => setFinalizeOpen(false)}
          onSuccess={() => {
            void client.invalidateQueries({ queryKey: ["class", id] });
            void client.invalidateQueries({ queryKey: ["classes"] });
            void client.invalidateQueries({ queryKey: ["class-email-logs", id] });
          }}
        />
      )}
    </div>
  );
}
function SheetViewer({
  pages,
  activePage,
  onSelectPage,
  rotation,
  onRotate,
  onClose,
}: {
  pages: Page[];
  activePage: Page;
  onSelectPage: (pageId: string) => void;
  rotation: number;
  onRotate: (delta: number) => void;
  onClose: () => void;
}) {
  const [variantId, setVariantId] = useState("");
  const [zoom, setZoom] = useState(1);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const activeVariant =
    activePage.variants.find((v) => v.id === variantId) ??
    activePage.variants.find((v) => v.primary) ??
    activePage.variants[0];
  const imgUrl = activeVariant ? fileUrl(activeVariant.asset.id) : "";
  useEffect(() => {
    setVariantId("");
    setDims(null);
  }, [activePage.id]);
  const swapped = rotation === 90 || rotation === 270;
  const vbW = dims ? (swapped ? dims.h : dims.w) : 1000;
  const vbH = dims ? (swapped ? dims.w : dims.h) : 700;
  const svgTransform = dims
    ? rotation === 90
      ? `translate(${dims.h} 0) rotate(90)`
      : rotation === 180
        ? `translate(${dims.w} ${dims.h}) rotate(180)`
        : rotation === 270
          ? `translate(0 ${dims.w}) rotate(270)`
          : undefined
    : undefined;
  return (
    <aside className="panel sheet-viewer-panel">
      <div className="sheet-viewer-toolbar">
        <div className="sheet-viewer-pages">
          {pages.length > 1 ? (
            <select
              aria-label="Chọn trang ảnh"
              value={activePage.id}
              onChange={(e) => onSelectPage(e.target.value)}
            >
              {pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          ) : (
            <strong className="sheet-viewer-title">{activePage.label}</strong>
          )}
          {activePage.variants.length > 1 && (
            <select
              aria-label="Chọn ảnh gốc"
              value={activeVariant?.id ?? ""}
              onChange={(e) => {
                setVariantId(e.target.value);
                setDims(null);
              }}
            >
              {activePage.variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.asset.originalName}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="sheet-viewer-controls">
          <button
            type="button"
            className="icon-button"
            title="Xoay trái 90°"
            aria-label="Xoay trái 90°"
            onClick={() => onRotate(-90)}
          >
            <RotateCcw size={15} />
          </button>
          <span className="sheet-rot-badge">{rotation}°</span>
          <button
            type="button"
            className="icon-button"
            title="Xoay phải 90°"
            aria-label="Xoay phải 90°"
            onClick={() => onRotate(90)}
          >
            <RotateCw size={15} />
          </button>
          <button
            type="button"
            className="icon-button"
            title="Thu nhỏ"
            aria-label="Thu nhỏ"
            onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(2)))}
          >
            <ZoomOut size={15} />
          </button>
          <button
            type="button"
            className="icon-button"
            title="Phóng to"
            aria-label="Phóng to"
            onClick={() => setZoom((z) => Math.min(2.6, +(z + 0.2).toFixed(2)))}
          >
            <ZoomIn size={15} />
          </button>
          <button
            type="button"
            className="icon-button"
            title="Đóng xem song song"
            aria-label="Đóng xem song song"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>
      </div>
      <div className="sheet-viewer-scroll">
        {imgUrl ? (
          <>
            <img
              src={imgUrl}
              alt=""
              style={{ display: "none" }}
              onLoad={(e) =>
                setDims({
                  w: e.currentTarget.naturalWidth,
                  h: e.currentTarget.naturalHeight,
                })
              }
            />
            {dims ? (
              <svg
                className="sheet-viewer-svg"
                viewBox={`0 0 ${vbW} ${vbH}`}
                style={{ width: `${Math.round(zoom * 100)}%`, height: "auto" }}
                role="img"
                aria-label={activePage.label}
              >
                <image
                  href={imgUrl}
                  width={dims.w}
                  height={dims.h}
                  transform={svgTransform}
                />
              </svg>
            ) : (
              <Spinner text="Đang tải ảnh…" />
            )}
          </>
        ) : (
          <Empty
            icon={<FileSpreadsheet size={28} />}
            title="Trang chưa có ảnh"
            description="Hãy tải ảnh mới từ nút Xử lý bảng điểm."
          />
        )}
      </div>
    </aside>
  );
}
function AddStudent({
  classId,
  onClose,
}: {
  classId: string;
  onClose: () => void;
}) {
  const client = useQueryClient(),
    toast = useToast();
  const action = useMutation({
    mutationFn: (body: unknown) => post(`/classes/${classId}/students`, body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["class", classId] });
      void client.invalidateQueries({ queryKey: ["classes"] });
      toast("Đã thêm học sinh.");
      onClose();
    },
    onError: (e) => toast(e.message, true),
  });
  return (
    <Modal title="Thêm học sinh" onClose={onClose}>
      <form
        className="modal-form"
        onSubmit={(e) => {
          e.preventDefault();
          action.mutate(Object.fromEntries(new FormData(e.currentTarget)));
        }}
      >
        <label>
          Mã học sinh / MSSV
          <input name="externalId" required maxLength={100} />
        </label>
        <label>
          Họ và tên
          <input name="name" maxLength={150} />
        </label>
        <label>
          Ngày sinh
          <input name="birthDate" placeholder="DD/MM/YYYY" maxLength={40} />
        </label>
        <label>
          Lớp sinh hoạt
          <input name="homeroom" maxLength={100} />
        </label>
        <div className="form-footer">
          <button type="button" className="button secondary" onClick={onClose}>
            Hủy
          </button>
          <button className="button primary" disabled={action.isPending}>
            <Plus size={16} />
            Thêm học sinh
          </button>
        </div>
      </form>
    </Modal>
  );
}

function FinalizeClassModal({
  cls,
  defaultAutoSend,
  hasSmtpConfig,
  onClose,
  onSuccess,
}: {
  cls: ClassDetail;
  defaultAutoSend: boolean;
  hasSmtpConfig: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const toast = useToast();
  const [autoSend, setAutoSend] = useState(defaultAutoSend && hasSmtpConfig);
  const [resendAlreadySent, setResendAlreadySent] = useState(false);
  const [doneResult, setDoneResult] = useState<{
    finalizedAt: string;
    lowScoreCount: number;
    lowWithEmailCount: number;
    lowMissingEmailCount: number;
    emailSummary: {
      triggered: boolean;
      reason?: string;
      sentCount: number;
      failedCount: number;
      skippedCount: number;
      alreadySentCount: number;
    };
  } | null>(null);

  const lowStats = useMemo(() => {
    let lowTotal = 0;
    let withEmail = 0;
    for (const s of cls.students) {
      const hasLow = s.cells.some((c) => {
        const raw = String(c.finalGrade ?? c.expectedValue ?? "")
          .trim()
          .replace(",", ".");
        return /^\d+(\.\d+)?$/.test(raw) && Number(raw) < 5;
      });
      if (!hasLow) continue;
      lowTotal++;
      const fields = Object.entries(s.extraFields ?? {});
      const hit = String(
        s.extraFields?.Email ??
          fields.find(([k]) => /e-?mail/i.test(k))?.[1] ??
          "",
      ).trim();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(hit)) withEmail++;
    }
    return { lowTotal, withEmail, missing: lowTotal - withEmail };
  }, [cls.students]);

  const finalize = useMutation({
    mutationFn: () =>
      post<NonNullable<typeof doneResult>>(`/classes/${cls.id}/finalize`, {
        autoSend,
        resendAlreadySent,
      }),
    onSuccess: (res) => {
      setDoneResult(res);
      onSuccess();
      if (res.emailSummary.triggered && res.emailSummary.sentCount > 0) {
        toast(
          `Đã xác nhận lưu bảng điểm và tự động gửi ${res.emailSummary.sentCount} email (< 5 điểm).`,
        );
      } else {
        toast("Đã xác nhận lưu bảng điểm cuối.");
      }
    },
    onError: (e) => toast(e.message, true),
  });

  return (
    <Modal title="Xác nhận lưu bảng điểm cuối" onClose={onClose}>
      <div className="modal-form finalize-modal-body">
        {!doneResult ? (
          <>
            <p className="finalize-intro">
              Xác nhận bảng điểm lớp <strong>{cls.name}</strong> là bản chính
              thức sau khi hoàn tất nhập điểm và đối chiếu.
            </p>
            <div className="finalize-summary-grid">
              <div>
                <span>Sĩ số lớp</span>
                <strong>{cls.students.length} học sinh</strong>
              </div>
              <div>
                <span>Số cột điểm</span>
                <strong>{cls.columns.length} cột</strong>
              </div>
              <div>
                <span>Học sinh có điểm &lt; 5</span>
                <strong className={lowStats.lowTotal > 0 ? "red-text" : ""}>
                  {lowStats.lowTotal} học sinh
                </strong>
              </div>
              <div>
                <span>Đã có email nhận</span>
                <strong>
                  {lowStats.withEmail}/{lowStats.lowTotal} học sinh
                </strong>
              </div>
            </div>

            {hasSmtpConfig ? (
              <div className="finalize-autosend-panel">
                <label className="finalize-check-row">
                  <input
                    type="checkbox"
                    checked={autoSend}
                    onChange={(e) => setAutoSend(e.target.checked)}
                  />
                  <div>
                    <strong>
                      <Send size={13} /> Tự động gửi email bảng điểm cho học sinh
                      dưới 5 điểm
                    </strong>
                    <small>
                      {lowStats.withEmail > 0
                        ? `Sẽ tự động gửi toàn bộ bảng điểm + file Excel cho ${lowStats.withEmail} học sinh < 5 đã có email.`
                        : "Hiện chưa có học sinh dưới 5 điểm nào có địa chỉ email."}
                    </small>
                  </div>
                </label>
                {autoSend && lowStats.withEmail > 0 && (
                  <label className="finalize-check-row sub">
                    <input
                      type="checkbox"
                      checked={resendAlreadySent}
                      onChange={(e) => setResendAlreadySent(e.target.checked)}
                    />
                    <span>
                      Gửi lại cả những học sinh đã từng gửi trước đó
                    </span>
                  </label>
                )}
              </div>
            ) : (
              <div className="notice">
                <Mail size={16} />
                <div>
                  Chưa cấu hình Google SMTP để gửi tự động.{" "}
                  <Link
                    to="/settings?tab=smtp"
                    className="text-link"
                    onClick={onClose}
                  >
                    Thiết lập trong Cài đặt
                  </Link>
                </div>
              </div>
            )}

            <div className="form-footer">
              <button
                type="button"
                className="button secondary"
                disabled={finalize.isPending}
                onClick={onClose}
              >
                Hủy
              </button>
              <button
                type="button"
                className="button primary"
                disabled={finalize.isPending}
                onClick={() => finalize.mutate()}
              >
                {finalize.isPending ? (
                  <>
                    <LoaderCircle className="spin" size={16} />
                    Đang xác nhận…
                  </>
                ) : autoSend && lowStats.withEmail > 0 ? (
                  <>
                    <Send size={15} />
                    Xác nhận &amp; Gửi email ngay
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} />
                    Xác nhận lưu bảng điểm
                  </>
                )}
              </button>
            </div>
          </>
        ) : (
          <div className="finalize-done-box">
            <div className="finalize-done-head">
              <CheckCircle2 size={22} />
              <div>
                <strong>Đã xác nhận lưu bảng điểm cuối!</strong>
                <p>
                  Lúc{" "}
                  {new Date(doneResult.finalizedAt).toLocaleString("vi-VN")}
                </p>
              </div>
            </div>
            {doneResult.emailSummary.triggered ? (
              <div className="finalize-done-mail">
                Đã tự động gửi{" "}
                <strong>{doneResult.emailSummary.sentCount}</strong> email bảng
                điểm kèm Excel
                {doneResult.emailSummary.failedCount > 0 &&
                  ` · ${doneResult.emailSummary.failedCount} thất bại`}
                {doneResult.emailSummary.alreadySentCount > 0 &&
                  ` · ${doneResult.emailSummary.alreadySentCount} đã gửi trước đó`}
                {doneResult.lowMissingEmailCount > 0 &&
                  ` · ${doneResult.lowMissingEmailCount} chưa có email`}
                .
              </div>
            ) : (
              doneResult.emailSummary.reason && (
                <div className="finalize-done-mail muted">
                  {doneResult.emailSummary.reason}
                </div>
              )
            )}
            <div className="form-footer">
              <button
                type="button"
                className="button primary"
                onClick={onClose}
              >
                Đóng
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

