import { ChevronDown, FileDown, FileSpreadsheet, LoaderCircle, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api, post } from "./api";
import type { Draft } from "./types";
import { Modal, ErrorBox } from "./ui";

export function QuickExcel({ onPhoto }: { onPhoto: (camera:boolean) => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [name, setName] = useState("");
  const navigate = useNavigate();
  const client = useQueryClient();
  const preview = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append("files", file);
      const draft = await api<Draft & { id: string }>("/imports", { method: "POST", body: form });
      if (!draft.sheets.length) throw new Error("Không tìm thấy sheet có cột họ tên hoặc mã học sinh.");
      return draft;
    },
    onSuccess: draft => {
      setIndex(0);
      setName(draft.sheets[0].name);
    },
  });
  const sheet = preview.data?.sheets[index];
  const create = useMutation({
    mutationFn: () => post<{ classIds: string[] }>(`/imports/${preview.data!.id}/commit`, {
      sheets: preview.data!.sheets.map(s => ({
        id: s.id, className: s.id === sheet!.id ? name.trim() : s.name,
        selected: s.id === sheet!.id, columns: s.columns,
      })),
      images: [],
    }),
    onSuccess: result => {
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["overview"] });
      navigate(`/classes/${result.classIds[0]}`);
    },
  });
  const busy = preview.isPending || create.isPending;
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
            if (file) { create.reset(); preview.mutate(file); }
          }} />
        </label>
        {preview.isPending && (
          <p className="excel-loading">
            <LoaderCircle size={15} className="spin" />
            Đang đọc bảng điểm…
          </p>
        )}
        {preview.error && <ErrorBox error={preview.error} />}
        {sheet && <>
          {preview.data!.sheets.length > 1 && <label>Sheet<select value={index} disabled={busy} onChange={e => {
            const next = Number(e.target.value); setIndex(next); setName(preview.data!.sheets[next].name);
          }}>{preview.data!.sheets.map((s,i) => <option key={s.id} value={i}>{s.name}</option>)}</select></label>}
          <label>Tên lớp<input value={name} maxLength={200} onChange={e => setName(e.target.value)} /></label>
          <div className="excel-preview-card">
            <div className="excel-preview-stat">
              <FileSpreadsheet size={15} />
              <strong>{sheet.rows.length} học sinh</strong>
              <span>· {sheet.columns.length} cột điểm</span>
            </div>
            <div className="excel-preview-cols">
              <span>Cột điểm:</span>
              {sheet.columns.length ? (
                <div className="excel-col-chips">
                  {sheet.columns.map(c => <span key={c.key} className="excel-col-chip">{c.label}</span>)}
                </div>
              ) : <small>Chưa nhận diện được cột điểm</small>}
            </div>
            {sheet.headers.some(h => !sheet.columns.some(c => c.sourceColumn === h.index)) && (
              <div className="excel-preview-cols">
                <span>Cột thông tin:</span>
                <small>{sheet.headers.filter(h => !sheet.columns.some(c => c.sourceColumn === h.index)).map(h => h.label).join(", ")}</small>
              </div>
            )}
          </div>
        </>}
        {create.error && <ErrorBox error={create.error} />}
        <div className="form-footer">
          <button type="button" className="button secondary" disabled={busy} onClick={() => setOpen(false)}>Hủy</button>
          <button
            type="button"
            className="button primary"
            disabled={busy || !sheet || !name.trim() || !sheet.columns.length || !sheet.rows.length}
            onClick={() => create.mutate()}
          >
            {create.isPending ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />}
            {create.isPending ? "Đang tạo lớp…" : "Tạo lớp"}
          </button>
        </div>
      </div>
    </Modal>}
  </>;
}
