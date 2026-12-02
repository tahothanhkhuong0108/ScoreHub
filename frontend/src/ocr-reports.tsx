import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { ArrowDownToLine, ScanLine } from "lucide-react";
import { api, fileUrl, post } from "./api";
import { ErrorBox, Spinner } from "./ui";
import "./ocr-reports.css";

type ReportImage = {
  id: string;
  name: string;
  suggestedWorkbookId: string | null;
  suggestedSheet: string | null;
};
type Source = {
  group: string;
  images: ReportImage[];
  workbooks: { id: string; name: string; sheets: string[] }[];
};
type Reference = { workbookId: string; sheetName: string };
type Run = {
  id: string;
  status: "queued" | "running" | "completed" | "partial" | "failed";
  version: number | null;
  items: {
    imageName: string;
    outputName: string;
    workbookName: string;
    sheetName: string;
    status: "queued" | "running" | "completed" | "failed";
    assetId?: string;
    warnings?: string[];
    error?: string;
  }[];
};
const statusText = {
  queued: "Đang chờ",
  running: "Đang nhận dạng",
  completed: "Đã xuất PNG",
  failed: "Không xử lý được",
  partial: "Đã xử lý, có ảnh lỗi",
};

function ActiveRun({ run }: { run: Run }) {
  const done = run.items.filter(
    ({ status }) => status === "completed" || status === "failed",
  ).length;
  const [previewId, setPreviewId] = useState<string>();
  const preview =
    run.items.find(({ assetId }) => assetId && assetId === previewId) ??
    run.items.find(({ assetId }) => assetId);
  return (
    <section
      className="panel ocr-report-results"
      aria-labelledby="ocr-report-results"
    >
      <div className="panel-heading">
        <div>
          <h2 id="ocr-report-results">Kết quả đối chiếu</h2>
          {run.version != null && (
            <p>
              Thư mục xuất <code>AI/results/v{run.version}</code>
            </p>
          )}
          <p role="status">
            {statusText[run.status]} · {done}/{run.items.length} ảnh đã xử lý
          </p>
        </div>
      </div>
      <progress aria-label="Tiến độ OCR" value={done} max={run.items.length} />
      <ul className="ocr-report-result-list">
        {run.items.map((item, i) => (
          <li key={i}>
            <div>
              <strong>{item.imageName}</strong>
              <span className="muted">
                {item.workbookName} · {item.sheetName}
              </span>
              {item.warnings?.map((warning) => (
                <span key={warning} className="ocr-report-warning">
                  {warning}
                </span>
              ))}
              {item.error && <span className="form-error">{item.error}</span>}
            </div>
            {item.assetId ? (
              <div className="ocr-report-result-actions">
                <button
                  type="button"
                  className="button secondary small"
                  aria-pressed={preview?.assetId === item.assetId}
                  onClick={() => setPreviewId(item.assetId)}
                >
                  Xem trước
                </button>
                <a
                  className="button secondary small"
                  aria-label={"Tải PNG " + item.outputName}
                  href={fileUrl(item.assetId) + "?download=true"}
                >
                  <ArrowDownToLine size={15} /> Tải PNG
                </a>
              </div>
            ) : (
              <span className="muted">{statusText[item.status]}</span>
            )}
          </li>
        ))}
      </ul>
      {preview?.assetId && (
        <figure className="ocr-report-preview">
          <figcaption>{preview.outputName}</figcaption>
          <a
            href={fileUrl(preview.assetId)}
            target="_blank"
            rel="noreferrer"
            aria-label={"Mở ảnh kích thước đầy đủ " + preview.outputName}
          >
            <img
              src={fileUrl(preview.assetId)}
              alt={"Báo cáo đối chiếu của " + preview.imageName}
            />
          </a>
        </figure>
      )}
    </section>
  );
}

export function OcrReportsPage() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [dataset, setDataset] = useState("");
  const [selections, setSelections] = useState<Record<string, Reference>>({});
  const sources = useQuery({
    queryKey: ["ocr-report-sources"],
    queryFn: () => api<Source[]>("/ocr-reports/sources"),
  });
  const runId = params.get("run") ?? "";
  const run = useQuery({
    queryKey: ["ocr-report-run", runId],
    queryFn: () => api<Run>("/ocr-reports/runs/" + encodeURIComponent(runId)),
    enabled: Boolean(runId),
    retry: false,
    refetchInterval: ({ state }) =>
      state.data?.status === "queued" || state.data?.status === "running"
        ? 1200
        : false,
  });
  const start = useMutation({
    mutationFn: () =>
      post<Run>(
        "/ocr-reports/runs",
        Object.entries(selections).map(([imageId, reference]) => ({
          imageId,
          ...reference,
        })),
      ),
    onSuccess: (newRun) => {
      queryClient.setQueryData(["ocr-report-run", newRun.id], newRun);
      setParams({ run: newRun.id });
    },
  });
  const groups = sources.data ?? [];
  const active = groups.find(({ group }) => group === dataset) ?? groups[0];
  const selected = groups.flatMap((source) =>
    source.images
      .filter(({ id }) => selections[id])
      .map((image) => ({ source, image })),
  );
  const missingReference = selected.some(
    ({ image }) => !selections[image.id].sheetName,
  );
  const running =
    run.data?.status === "queued" || run.data?.status === "running";

  function toggle(image: ReportImage) {
    setSelections((previous) => {
      const next = { ...previous };
      if (next[image.id]) {
        delete next[image.id];
      } else {
        next[image.id] = {
          workbookId: image.suggestedWorkbookId ?? "",
          sheetName: image.suggestedSheet ?? "",
        };
      }
      return next;
    });
  }
  function selectReference(imageId: string, reference: Reference) {
    setSelections((previous) => ({ ...previous, [imageId]: reference }));
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selected.length && !missingReference && !running && !start.isPending)
      start.mutate();
  }

  return (
    <div className="ocr-reports-page">
      <div className="page-heading">
        <div>
          <h1>Đối chiếu OCR</h1>
          <p className="muted">
            Chọn ảnh bảng điểm và sheet Excel đối chứng. Mỗi ảnh xuất một PNG.
          </p>
        </div>
      </div>
      {sources.isPending && <Spinner text="Đang đọc bộ dữ liệu…" />}
      {sources.isError && (
        <ErrorBox error={sources.error} retry={() => sources.refetch()} />
      )}
      {sources.isSuccess && !active && (
        <p className="notice">Chưa có ảnh trong backend/data.</p>
      )}
      {active && (
        <form className="ocr-report-form" onSubmit={submit}>
          <section className="panel ocr-report-source">
            <h2>Ảnh bảng điểm</h2>
            <label>
              Bộ dữ liệu
              <select
                value={active.group}
                onChange={(e) => setDataset(e.target.value)}
              >
                {groups.map(({ group }) => (
                  <option key={group}>{group}</option>
                ))}
              </select>
            </label>
            <div className="ocr-report-images">
              {active.images.map((image) => (
                <label key={image.id}>
                  <input
                    type="checkbox"
                    checked={Boolean(selections[image.id])}
                    onChange={() => toggle(image)}
                  />
                  <span>{image.name}</span>
                </label>
              ))}
            </div>
          </section>
          <section className="panel ocr-report-reference">
            <h2>Excel đối chứng</h2>
            {selected.length === 0 && (
              <p className="muted">Chọn ảnh để kiểm tra workbook và sheet.</p>
            )}
            <div className="ocr-report-sheets">
              {selected.map(({ source, image }) => {
                const reference = selections[image.id];
                const workbook = source.workbooks.find(
                  ({ id }) => id === reference.workbookId,
                );
                return (
                  <fieldset key={image.id}>
                    <legend>{image.name}</legend>
                    <label>
                      Workbook
                      <select
                        value={reference.workbookId}
                        onChange={(e) =>
                          selectReference(image.id, {
                            workbookId: e.target.value,
                            sheetName: "",
                          })
                        }
                      >
                        <option value="">Chọn workbook</option>
                        {source.workbooks.map(({ id, name, sheets }) => (
                          <option key={id} value={id} disabled={!sheets.length}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Sheet
                      <select
                        value={reference.sheetName}
                        disabled={!workbook}
                        onChange={(e) =>
                          selectReference(image.id, {
                            ...reference,
                            sheetName: e.target.value,
                          })
                        }
                      >
                        <option value="">Chọn sheet</option>
                        {workbook?.sheets.map((sheet) => (
                          <option key={sheet}>{sheet}</option>
                        ))}
                      </select>
                    </label>
                  </fieldset>
                );
              })}
            </div>
            {missingReference && (
              <p className="ocr-report-warning">
                Chọn sheet cho từng ảnh trước khi chạy.
              </p>
            )}
            {start.isError && (
              <p className="form-error" role="alert">
                {start.error.message}
              </p>
            )}
            <button
              className="button primary"
              type="submit"
              disabled={
                !selected.length ||
                missingReference ||
                running ||
                start.isPending
              }
            >
              <ScanLine size={18} />{" "}
              {start.isPending ? "Đang tạo lượt chạy…" : "Chạy nhận dạng OCR"}
            </button>
          </section>
        </form>
      )}
      {runId && run.isPending && <Spinner text="Đang tải lượt đối chiếu…" />}
      {run.isError && (
        <ErrorBox error={run.error} retry={() => run.refetch()} />
      )}
      {run.data && <ActiveRun key={run.data.id} run={run.data} />}
    </div>
  );
}
