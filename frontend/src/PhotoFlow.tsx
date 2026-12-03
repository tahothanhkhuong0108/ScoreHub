import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Camera, ImagePlus, LoaderCircle, Trash2, UploadCloud } from "lucide-react";
import { ScanCamera } from "./ScanCamera";
import { Modal, ErrorBox } from "./ui";
import { api } from "./api";

export type PhotoPurpose = "structure" | "entry" | "compare";
function PhotoPreview({ file }: { file: File }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <img
      src={src || undefined}
      width={80}
      height={70}
      style={{ objectFit: "contain" }}
      alt={file.name}
    />
  );
}
export function PhotoFlow({
  purpose,
  classId,
  startCamera = false,
  onClose,
}: {
  purpose: PhotoPurpose;
  classId?: string;
  startCamera?: boolean;
  onClose: () => void;
}) {
  const [camera, setCamera] = useState(startCamera),
    [files, setFiles] = useState<File[]>([]);
  const [name, setName] = useState("Lớp từ ảnh");
  const [requestId] = useState(() => crypto.randomUUID());
  const picker = useRef<HTMLInputElement>(null),
    nav = useNavigate(),
    client = useQueryClient();
  const creating = purpose === "structure";
  const submit = useMutation({
    mutationFn: () => {
      const data = new FormData();
      data.set("purpose", purpose);
      data.set("requestId", requestId);
      if (classId) data.set("classId", classId);
      if (creating) data.set("name", name.trim());
      files.forEach((f) => data.append("files", f));
      return api<{ classId: string; jobId?: string }>("/photo-jobs", {
        method: "POST",
        body: data,
      });
    },
    onSuccess: (r) => {
      if (r.jobId) {
        try {
          sessionStorage.setItem(`scorehub.showJob.${r.classId}`, r.jobId);
        } catch {
          /* ignore */
        }
      }
      void client.invalidateQueries({ queryKey: ["classes"] });
      void client.invalidateQueries({ queryKey: ["jobs", r.classId] });
      onClose();
      nav("/classes/" + r.classId);
    },
  });
  if (camera)
    return (
      <ScanCamera
        onClose={() => setCamera(false)}
        onCapture={(items) => {
          setFiles((old) => [...old, ...items]);
          setCamera(false);
        }}
      />
    );
  return (
    <Modal
      title={
        creating
          ? "Tạo lớp từ ảnh"
          : purpose === "entry"
            ? "Nhập điểm & đối chiếu từ ảnh"
            : "Đối chiếu điểm"
      }
      onClose={() => {
        if (!submit.isPending) onClose();
      }}
    >
      <fieldset disabled={submit.isPending} className="modal-fieldset">
        <div className="modal-form photo-flow-form">
          {creating && (
            <label>
              Tên lớp
              <input
                value={name}
                maxLength={200}
                placeholder="Nhập tên lớp…"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          <div className="photo-flow-actions">
            <button
              type="button"
              className="button secondary"
              onClick={() => setCamera(true)}
            >
              <Camera size={16} />
              Chụp ảnh
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => picker.current?.click()}
            >
              <ImagePlus size={16} />
              Chọn ảnh
            </button>
          </div>
          <input
            hidden
            type="file"
            multiple
            accept="image/png,image/jpeg"
            ref={picker}
            onChange={(e) => {
              const items = Array.from(e.target.files ?? []);
              setFiles((old) => [...old, ...items]);
              e.target.value = "";
            }}
          />
          {files.length > 0 && (
            <div className="photo-preview-list">
              {files.map((f, i) => (
                <div className="photo-preview-item" key={`${f.name}-${i}`}>
                  <PhotoPreview file={f} />
                  <div className="photo-preview-meta">
                    <strong>Trang {i + 1}</strong>
                    <span>{f.name}</span>
                  </div>
                  <button
                    type="button"
                    className="icon-button photo-remove-btn"
                    aria-label={`Bỏ trang ${i + 1}`}
                    title={`Bỏ trang ${i + 1}`}
                    onClick={() =>
                      setFiles((previous) => previous.filter((_, j) => i !== j))
                    }
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {submit.error && <ErrorBox error={submit.error} />}
          {files.length > 50 && (
            <p className="photo-limit-warn">Mỗi lượt nhận tối đa 50 ảnh.</p>
          )}
          <div className="form-footer">
            <button
              type="button"
              className="button secondary"
              onClick={onClose}
            >
              Hủy
            </button>
            <button
              type="button"
              className="button primary"
              disabled={
                !files.length || files.length > 50 || (creating && !name.trim())
              }
              onClick={() => submit.mutate()}
            >
              {submit.isPending ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <UploadCloud size={16} />
              )}
              {submit.isPending
                ? "Đang tải ảnh…"
                : creating
                  ? "Tải lên và tạo lớp"
                  : purpose === "entry"
                    ? "Nhập điểm từ ảnh"
                    : "Đối chiếu với ảnh"}
            </button>
          </div>
        </div>
      </fieldset>
    </Modal>
  );
}
