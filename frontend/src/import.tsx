import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useLocation,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FileSpreadsheet,
  Files,
  FolderOpen,
  Image,
  LoaderCircle,
  Plus,
  UploadCloud,
  TriangleAlert,
  X,
} from "lucide-react";
import { api, post, fileUrl, number } from "./api";
import { Spinner, ErrorBox, useToast } from "./ui";
import type { Draft, DraftImage, DraftSheet } from "./types";
type Preview = Draft & { id: string; committed?: boolean };
export function ImportPage() {
  const location = useLocation();
  const captured = useRef(false);
  const { batchId } = useParams(),
    [searchParams] = useSearchParams(),
    targetClassId = searchParams.get("class") || undefined,
    navigate = useNavigate(),
    toast = useToast(),
    client = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null),
    folderRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Preview | null>(null),
    [tab, setTab] = useState<"sheets" | "images">("sheets"),
    [filter, setFilter] = useState("all");
  const query = useQuery({
    queryKey: ["import", batchId],
    queryFn: () => api<Preview>(`/imports/${batchId}`),
    enabled: Boolean(batchId),
  });
  useEffect(() => {
    if (query.data) setDraft(query.data);
  }, [query.data]);
  const load = useMutation({
    mutationFn: async (files: File[]) => {
      const data = new FormData();
      for (const file of files) data.append("files", file);
      data.append(
        "paths",
        JSON.stringify(files.map((f) => f.webkitRelativePath || f.name)),
      );
      return api<Preview>("/imports", { method: "POST", body: data });
    },
    onSuccess: (d) => {
      setDraft(d);
      navigate(
        `/import/${d.id}${targetClassId ? "?class=" + encodeURIComponent(targetClassId) : ""}`,
      );
    },
    onError: (e) => toast(e.message, true),
  });
  useEffect(() => {
    const files = (location.state as { scanFiles?: File[] } | null)?.scanFiles;
    if (files?.length && !captured.current) {
      captured.current = true;
      load.mutate(files);
    }
  }, [location.state]);
  const commit = useMutation({
    mutationFn: () =>
      post<{ classIds: string[] }>(`/imports/${batchId}/commit`, {
        sheets: draft!.sheets.map(({ id, selected, className, columns }) => ({
          id,
          selected,
          className,
          columns,
        })),
        images: draft!.images,
        targetClassId,
      }),
    onSuccess: (d) => {
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["overview"] });
      toast(`Đã nhập ${d.classIds.length} lớp. Tài liệu đã được lưu.`);
      navigate(
        d.classIds.length === 1 ? `/classes/${d.classIds[0]}` : "/classes",
      );
    },
    onError: (e) => toast(e.message, true),
  });
  function setSheet(id: string, update: Partial<DraftSheet>) {
    setDraft((d) =>
      d
        ? {
            ...d,
            sheets: d.sheets.map((s) =>
              s.id === id ? { ...s, ...update } : s,
            ),
          }
        : d,
    );
  }
  function setImage(id: string, update: Partial<DraftImage>) {
    setDraft((d) => {
      if (!d) return d;
      const target = d.images.find((i) => i.id === id)!;
      return {
        ...d,
        images: d.images.map((i) =>
          i.id === id
            ? { ...i, ...update }
            : update.primary &&
                i.pageKey === target.pageKey &&
                i.group === target.group &&
                i.sheetId === target.sheetId
              ? { ...i, primary: false }
              : i,
        ),
      };
    });
  }
  const selectedSheets = draft?.sheets.filter((s) => s.selected) ?? [],
    selectedImages = draft?.images.filter((i) => !i.excluded) ?? [];
  if (batchId && query.isPending && !draft) return <Spinner />;
  if (query.error)
    return <ErrorBox error={query.error} retry={() => void query.refetch()} />;
  return (
    <div className="page-enter">
      <Link className="back-link" to="/classes">
        <ArrowLeft size={15} />
        Quản lý điểm theo lớp
      </Link>
      <div className="page-heading">
        <div>
          <div className="eyebrow">TỪ TÀI LIỆU ĐẾN DỮ LIỆU</div>
          <h1>
            Nhập bảng điểm<span className="heading-dot">.</span>
          </h1>
          <p>Mỗi sheet là một lớp. Mỗi trang ảnh là một nguồn bằng chứng.</p>
        </div>
      </div>
      <div className="import-steps">
        <span className={!draft ? "current" : "done"}>
          <i>{draft ? <Check size={13} /> : 1}</i>Chọn tài liệu
        </span>
        <div />
        <span className={draft ? "current" : ""}>
          <i>2</i>Kiểm tra & ghép trang
        </span>
        <div />
        <span>
          <i>3</i>Nhận dạng & đối soát
        </span>
      </div>
      {!draft ? (
        <>
          <section
            className={`upload-zone ${load.isPending ? "upload-busy" : ""}`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!load.isPending)
                load.mutate(Array.from(e.dataTransfer.files));
            }}
          >
            <span className="upload-symbol">
              <UploadCloud size={32} />
            </span>
            <h2>
              {load.isPending
                ? "Đang chuẩn bị tài liệu…"
                : "Đưa bảng điểm vào không gian của bạn"}
            </h2>
            <p>
              {load.isPending
                ? "Đang đọc cấu trúc Excel và chuẩn bị ảnh xem trước."
                : "Kéo thả ảnh, PDF và Excel vào đây hoặc chọn từ máy tính."}
            </p>
            <div className="upload-buttons">
              <button
                className="button primary"
                onClick={() => fileRef.current?.click()}
                disabled={load.isPending}
              >
                {load.isPending ? (
                  <LoaderCircle className="spin" size={16} />
                ) : (
                  <Plus size={16} />
                )}
                Chọn tệp
              </button>
              <button
                className="button secondary"
                onClick={() => folderRef.current?.click()}
                disabled={load.isPending}
              >
                <FolderOpen size={16} />
                Chọn thư mục
              </button>
            </div>
            <small>JPG, PNG, PDF, XLSX · tối đa 25 MB/tệp, 100 tệp/lần</small>
            <input
              ref={fileRef}
              type="file"
              accept=".jpg,.jpeg,.png,.pdf,.xlsx"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files?.length)
                  load.mutate(Array.from(e.target.files));
                e.target.value = "";
              }}
            />
            <input
              ref={folderRef}
              type="file"
              multiple
              hidden
              {...{ webkitdirectory: "", directory: "" }}
              onChange={(e) => {
                if (e.target.files?.length)
                  load.mutate(
                    Array.from(e.target.files).filter((f) =>
                      /\.(jpg|jpeg|png|pdf|xlsx)$/i.test(f.name),
                    ),
                  );
                e.target.value = "";
              }}
            />
          </section>
          <section className="sample-card">
            <span className="sample-icon">
              <Files size={25} />
            </span>
            <div>
              <span className="eyebrow">MẪU EXCEL CHUẨN NHẬP ĐIỂM</span>
              <h3>Chưa có file bảng điểm đúng cấu trúc?</h3>
              <p>
                Tải file mẫu chuẩn học kỳ (chỉ bắt buộc <strong>STT</strong> và{" "}
                <strong>Mã học sinh</strong>, có sẵn cột <strong>Email</strong>{" "}
                không bắt buộc và các cột điểm trống sẵn sàng nhập điểm bằng ảnh).
              </p>
            </div>
            <a
              className="button secondary"
              href="/api/templates/class-excel"
              download
            >
              <FileSpreadsheet size={16} />
              Tải Excel mẫu
            </a>
          </section>
          <div className="import-notes">
            <div>
              <FileSpreadsheet size={20} />
              <strong>Excel làm đối chứng</strong>
              <p>
                Tự nhận cột mã học sinh, tên và điểm. Ưu tiên workbook “đã
                check” khi cùng bộ dữ liệu.
              </p>
            </div>
            <div>
              <Image size={20} />
              <strong>Ảnh chụp hoặc bản scan</strong>
              <p>
                Gom các phiên bản cùng một trang để không tạo trùng học sinh.
              </p>
            </div>
            <div>
              <Check size={20} />
              <strong>Giữ nguyên nguồn</strong>
              <p>
                Điểm chốt và các lần sửa được lưu riêng, luôn có thể kiểm tra
                lại.
              </p>
            </div>
          </div>
        </>
      ) : (
        <>
          {draft.committed ? (
            <div className="notice">
              <Check size={18} />
              Lần nhập này đã hoàn tất.{" "}
              <Link to="/classes">Mở danh sách lớp</Link>
            </div>
          ) : null}
          {targetClassId && (
            <div className="notice">
              Ảnh chưa ghép sheet sẽ được thêm vào lớp bạn đang mở. Excel vẫn
              tạo lớp theo từng sheet.
            </div>
          )}
          {draft.warnings.length > 0 && (
            <details className="notice notice-details">
              <summary>
                <TriangleAlert size={17} />
                {draft.warnings.length} lưu ý cần kiểm tra trước khi nhập
              </summary>
              {draft.warnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </details>
          )}
          <div className="panel import-preview">
            <div className="tabs">
              <button
                className={tab === "sheets" ? "selected" : ""}
                onClick={() => setTab("sheets")}
              >
                <FileSpreadsheet size={16} />
                Lớp & cột điểm <span>{draft.sheets.length}</span>
              </button>
              <button
                className={tab === "images" ? "selected" : ""}
                onClick={() => setTab("images")}
              >
                <Image size={16} />
                Ghép ảnh & phiên bản <span>{draft.images.length}</span>
              </button>
            </div>
            {tab === "sheets" ? (
              <div className="sheet-list">
                {draft.sheets.length ? (
                  draft.sheets.map((sheet) => (
                    <section
                      className={`sheet-card ${!sheet.selected ? "excluded" : ""}`}
                      key={sheet.id}
                    >
                      <div className="sheet-card-top">
                        <input
                          type="checkbox"
                          aria-label={`Nhập ${sheet.name}`}
                          checked={sheet.selected}
                          onChange={(e) =>
                            setSheet(sheet.id, { selected: e.target.checked })
                          }
                        />
                        <span className="file-icon">
                          <FileSpreadsheet size={21} />
                        </span>
                        <div>
                          <span className="eyebrow">
                            {sheet.group} / {sheet.name}
                          </span>
                          <input
                            className="inline-name"
                            aria-label={`Tên lớp ${sheet.name}`}
                            value={sheet.className}
                            onChange={(e) =>
                              setSheet(sheet.id, { className: e.target.value })
                            }
                          />
                        </div>
                        <span className="count-label">
                          {number(sheet.rows.length)} học sinh
                        </span>
                      </div>
                      <div className="column-map">
                        <span>Cột điểm đối soát</span>
                        <div>
                          {sheet.headers
                            .filter(
                              (h) => h.index !== sheet.identifierColumn + 1,
                            )
                            .map((h) => {
                              const key = `c${h.index}`,
                                selected = sheet.columns.some(
                                  (c) => c.key === key,
                                );
                              return (
                                <button
                                  type="button"
                                  key={h.index}
                                  className={`column-chip ${selected ? "selected" : ""}`}
                                  onClick={() =>
                                    setSheet(sheet.id, {
                                      columns: selected
                                        ? sheet.columns.filter(
                                            (c) => c.key !== key,
                                          )
                                        : [
                                            ...sheet.columns,
                                            {
                                              key,
                                              label: h.label,
                                              sourceColumn: h.index,
                                            },
                                          ].sort(
                                            (a, b) =>
                                              (a.sourceColumn ?? 0) -
                                              (b.sourceColumn ?? 0),
                                          ),
                                    })
                                  }
                                >
                                  {selected ? (
                                    <Check size={12} />
                                  ) : (
                                    <Plus size={12} />
                                  )}
                                  <span>{h.label || `Cột ${h.index}`}</span>
                                </button>
                              );
                            })}
                        </div>
                      </div>
                      <div className="sheet-foot">
                        <span>
                          {
                            draft.images.filter(
                              (i) => i.sheetId === sheet.id && !i.excluded,
                            ).length
                          }{" "}
                          ảnh được ghép
                        </span>
                        <span>
                          {sheet.columns.length} cột điểm
                          {!sheet.columns.length
                            ? " · Hãy chọn ít nhất một cột"
                            : ""}
                        </span>
                      </div>
                    </section>
                  ))
                ) : (
                  <div className="empty">
                    <h3>Số hóa từ ảnh</h3>
                    <p>
                      Chưa có Excel. Các ảnh sẽ vào lớp “Tài liệu chờ đối
                      chứng”, với hai cột điểm ban đầu có thể chỉnh trong lớp.
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="image-filter">
                  <label>
                    Lọc theo lớp
                    <select
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                    >
                      <option value="all">Tất cả ảnh</option>
                      <option value="unassigned">Chưa ghép với sheet</option>
                      {draft.sheets.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.group} / {s.className}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p>
                    Cùng “Trang tài liệu” và lớp sẽ được gom thành các phiên
                    bản. Chọn một ảnh chính để OCR.
                  </p>
                </div>
                <div className="image-mapping-list">
                  {draft.images
                    .filter(
                      (i) =>
                        filter === "all" ||
                        (filter === "unassigned"
                          ? !i.sheetId
                          : i.sheetId === filter),
                    )
                    .map((img) => (
                      <div
                        className={`image-mapping-row ${img.excluded ? "excluded" : ""}`}
                        key={img.id}
                      >
                        <a
                          href={fileUrl(img.assetId)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <img
                            loading="lazy"
                            src={fileUrl(img.assetId)}
                            alt={img.name}
                          />
                        </a>
                        <div className="image-mapping-main">
                          <strong>{img.name}</strong>
                          <small>{img.group}</small>
                          <label>
                            Lớp / sheet
                            <select
                              value={img.sheetId}
                              onChange={(e) =>
                                setImage(img.id, { sheetId: e.target.value })
                              }
                            >
                              <option value="">
                                {targetClassId
                                  ? "Ghép vào lớp đang mở"
                                  : "Tạo lớp chờ đối chứng"}
                              </option>
                              {draft.sheets.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.group} / {s.className}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <div className="image-mapping-page">
                          <label>
                            Trang tài liệu
                            <input
                              value={img.pageKey}
                              onChange={(e) =>
                                setImage(img.id, { pageKey: e.target.value })
                              }
                            />
                          </label>
                          <div className="mapping-options">
                            <label>
                              Thứ tự
                              <input
                                type="number"
                                min={0}
                                max={1000}
                                value={img.order}
                                onChange={(e) =>
                                  setImage(img.id, {
                                    order: Number(e.target.value),
                                  })
                                }
                              />
                            </label>
                            <label className="checkbox-label">
                              <input
                                type="checkbox"
                                checked={img.primary}
                                onChange={(e) =>
                                  setImage(img.id, {
                                    primary: e.target.checked,
                                  })
                                }
                              />
                              Ảnh chính
                            </label>
                            <label className="checkbox-label">
                              <input
                                type="checkbox"
                                checked={img.excluded}
                                onChange={(e) =>
                                  setImage(img.id, {
                                    excluded: e.target.checked,
                                  })
                                }
                              />
                              Bỏ qua
                            </label>
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              </>
            )}
          </div>
          <div className="import-footer">
            <div>
              <strong>{selectedSheets.length} lớp từ Excel</strong>
              <span>
                {selectedImages.length} ảnh ·{" "}
                {selectedImages.filter((i) => !i.sheetId).length} ảnh chờ đối
                chứng
              </span>
            </div>
            <button
              className="button secondary"
              onClick={() => {
                setDraft(null);
                navigate("/import");
              }}
            >
              Chọn lại tài liệu
            </button>
            <button
              className="button primary"
              disabled={
                commit.isPending ||
                draft.committed ||
                (!selectedSheets.length && !selectedImages.length) ||
                selectedSheets.some(
                  (s) => !s.columns.length || !s.className.trim(),
                )
              }
              onClick={() => commit.mutate()}
            >
              {commit.isPending ? (
                <LoaderCircle className="spin" size={17} />
              ) : (
                <Check size={17} />
              )}
              Nhập vào tài khoản
              <ArrowRight size={16} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
