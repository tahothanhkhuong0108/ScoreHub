import { ChevronDown, FileDown, FileSpreadsheet, LoaderCircle, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api, post } from "./api";
import type { Draft } from "./types";
import { Modal, ErrorBox, useToast } from "./ui";

type SheetChoice = { id: string; selected: boolean; className: string };

export function QuickExcel({ onPhoto }: { onPhoto: (camera: boolean) => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<SheetChoice[]>([]);
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();

  const preview = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append("files", file);
      const draft = await api<Draft & { id: string }>("/imports", { method: "POST", body: form });
      if (!draft.sheets.length) throw new Error("Không tìm thấy sheet có cột STT và mã học sinh.");
      return draft;
    },
    onSuccess: draft => {
      setChoices(
        draft.sheets.map(s => ({
          id: s.id,
          selected: true,
          className: (s.className || s.name || "").trim(),
        })),
      );
    },
  });

  const sheets = preview.data?.sheets ?? [];
  const selectedChoices = choices.filter(c => c.selected);
  const allSelected = choices.length > 0 && selectedChoices.length === choices.length;

  function updateChoice(id: string, patch: Partial<SheetChoice>) {
    setChoices(prev => prev.map(c => (c.id === id ? { ...c, ...patch } : c)));
  }

  function toggleAll(nextSelected: boolean) {
    setChoices(prev => prev.map(c => ({ ...c, selected: nextSelected })));
  }

  const create = useMutation({
    mutationFn: () =>
      post<{ classIds: string[] }>(`/imports/${preview.data!.id}/commit`, {
        sheets: sheets.map(s => {
          const ch = choices.find(c => c.id === s.id);
          return {
            id: s.id,
            className: (ch?.className || s.className || s.name).trim(),
            selected: Boolean(ch?.selected),
            columns: s.columns,
          };
        }),
        images: [],
      }),
    onSuccess: result => {
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["overview"] });
      setOpen(false);
      toast(
        result.classIds.length === 1
          ? "Đã tạo lớp mới thành công."
          : `Đã tạo ${result.classIds.length} lớp mới thành công.`,
      );
      navigate(result.classIds.length === 1 ? `/classes/${result.classIds[0]}` : "/classes");
    },
  });

  const busy = preview.isPending || create.isPending;
  const canCreate =
    !busy &&
    selectedChoices.length > 0 &&
    selectedChoices.every(c => {
      const s = sheets.find(x => x.id === c.id);
      return Boolean(s && s.rows.length > 0 && c.className.trim());
    });

  const singleSheet = sheets.length === 1 ? sheets[0] : null;
  const singleChoice = singleSheet ? choices.find(c => c.id === singleSheet.id) : null;

  return <>
    <button className="button secondary" aria-label="Tạo lớp" popoverTarget="create-class-options" onClick={event => {
      const bounds = event.currentTarget.getBoundingClientRect();
      if (menu.current) {
        menu.current.style.top = `${bounds.bottom + 4}px`;
        menu.current.style.right = `${Math.max(8, window.innerWidth - bounds.right)}px`;
      }
    }}>Tạo lớp<ChevronDown size={14} /></button>
    <div id="create-class-options" className="create-class-options" popover="auto" ref={menu}>
      <button onClick={() => {
        menu.current?.hidePopover();
        preview.reset();
        create.reset();
        setChoices([]);
        setOpen(true);
      }}>Tạo lớp từ Excel</button>
      <button onClick={() => { menu.current?.hidePopover(); onPhoto(true); }}>Tạo lớp bằng trình quét</button>
      <button onClick={() => { menu.current?.hidePopover(); onPhoto(false); }}>Tạo lớp từ ảnh</button>
    </div>
    {open && <Modal title="Tạo lớp từ Excel" onClose={() => { if (!busy) setOpen(false); }}>
      <div className="modal-form quick-excel-form">
        <div className="excel-template-bar">
          <div>
            <strong>Chưa có bảng điểm chuẩn?</strong>
            <span>Tải file mẫu chuẩn nhập điểm (chỉ bắt buộc STT &amp; Mã học sinh, có sẵn cột Email không bắt buộc và cột điểm trống).</span>
          </div>
          <a className="button secondary small" href="/api/templates/class-excel" download>
            <FileDown size={15} />
            Tải Excel mẫu
          </a>
        </div>
        <label className="excel-file-picker">
          <span>Chọn file bảng điểm (.xlsx)</span>
          <input type="file" accept=".xlsx" disabled={busy} onChange={e => {
            const file = e.target.files?.[0];
            if (file) {
              create.reset();
              setChoices([]);
              preview.mutate(file);
            }
          }} />
        </label>
        {preview.isPending && (
          <p className="excel-loading">
            <LoaderCircle size={15} className="spin" />
            Đang đọc bảng điểm…
          </p>
        )}
        {preview.error && <ErrorBox error={preview.error} />}

        {singleSheet && singleChoice && <>
          <label>
            Tên lớp
            <input
              value={singleChoice.className}
              maxLength={200}
              disabled={busy}
              onChange={e => updateChoice(singleSheet.id, { className: e.target.value })}
            />
          </label>
          <div className="excel-preview-card">
            <div className="excel-preview-stat">
              <FileSpreadsheet size={15} />
              <strong>{singleSheet.rows.length} học sinh</strong>
              <span>· {singleSheet.columns.length} cột điểm</span>
            </div>
            <div className="excel-preview-cols">
              <span>Cột điểm:</span>
              {singleSheet.columns.length ? (
                <div className="excel-col-chips">
                  {singleSheet.columns.map(c => <span key={c.key} className="excel-col-chip">{c.label}</span>)}
                </div>
              ) : <small>Chưa có cột điểm (sẽ tự tạo khi nhập điểm từ ảnh)</small>}
            </div>
            {singleSheet.headers.some(h => !singleSheet.columns.some(c => c.sourceColumn === h.index)) && (
              <div className="excel-preview-cols">
                <span>Cột thông tin:</span>
                <small>{singleSheet.headers.filter(h => !singleSheet.columns.some(c => c.sourceColumn === h.index)).map(h => h.label).join(", ")}</small>
              </div>
            )}
          </div>
        </>}

        {sheets.length > 1 && (
          <div className="quick-excel-multi">
            <div className="quick-excel-toolbar">
              <label className="quick-excel-select-all">
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={busy}
                  onChange={e => toggleAll(e.target.checked)}
                />
                <span>Chọn tất cả ({selectedChoices.length}/{sheets.length} sheet)</span>
              </label>
              <span className="quick-excel-count">
                Tick lớp cần tạo &amp; sửa tên trực tiếp
              </span>
            </div>
            <div className="quick-excel-sheet-list">
              {sheets.map(s => {
                const ch = choices.find(c => c.id === s.id);
                if (!ch) return null;
                return (
                  <div
                    key={s.id}
                    className={`quick-excel-sheet-item${ch.selected ? " is-selected" : ""}`}
                  >
                    <div className="quick-excel-sheet-row">
                      <input
                        type="checkbox"
                        checked={ch.selected}
                        disabled={busy}
                        aria-label={`Chọn sheet ${s.name}`}
                        onChange={e => updateChoice(s.id, { selected: e.target.checked })}
                      />
                      <input
                        className="quick-excel-sheet-name"
                        value={ch.className}
                        maxLength={200}
                        disabled={busy || !ch.selected}
                        placeholder="Nhập tên lớp…"
                        onChange={e => updateChoice(s.id, { className: e.target.value })}
                      />
                      <span className="quick-excel-sheet-tag" title={`Sheet: ${s.name}`}>
                        {s.name}
                      </span>
                    </div>
                    <div className="excel-preview-stat">
                      <FileSpreadsheet size={14} />
                      <strong>{s.rows.length} học sinh</strong>
                      <span>· {s.columns.length} cột điểm</span>
                    </div>
                    {ch.selected && (
                      s.columns.length > 0 ? (
                        <div className="excel-col-chips">
                          {s.columns.map(c => (
                            <span key={c.key} className="excel-col-chip">{c.label}</span>
                          ))}
                        </div>
                      ) : (
                        <small className="quick-excel-empty-cols">
                          Chưa có cột điểm (sẽ tự tạo khi nhập điểm từ ảnh)
                        </small>
                      )
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {create.error && <ErrorBox error={create.error} />}
        <div className="form-footer">
          <button type="button" className="button secondary" disabled={busy} onClick={() => setOpen(false)}>Hủy</button>
          <button
            type="button"
            className="button primary"
            disabled={!canCreate}
            onClick={() => create.mutate()}
          >
            {create.isPending ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />}
            {create.isPending
              ? "Đang tạo lớp…"
              : selectedChoices.length > 1
                ? `Tạo ${selectedChoices.length} lớp`
                : "Tạo lớp"}
          </button>
        </div>
      </div>
    </Modal>}
  </>;
}
