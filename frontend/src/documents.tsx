import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { ArrowRight, History } from "lucide-react";
import { api, date } from "./api";
import { Spinner, Empty } from "./ui";
import type { ClassDetail, ClassVersionSummary } from "./types";

export function Documents({
  cls,
}: {
  cls: ClassDetail;
  active: boolean;
  onOcr: (id: string) => void;
}) {
  const navigate = useNavigate();
  const versions = useQuery({
    queryKey: ["class-versions", cls.id],
    queryFn: () =>
      api<{
        activeVersionId: string | null;
        versions: ClassVersionSummary[];
      }>(`/classes/${cls.id}/versions`),
  });
  const latest =
    versions.data?.versions.find(
      (v) => v.id === versions.data?.activeVersionId,
    ) ?? versions.data?.versions[0];

  return (
    <div className="documents-section">
      <section className="panel version-history-panel">
        <div className="panel-heading">
          <div>
            <h2>
              <History size={16} /> Phiên bản
            </h2>
          </div>
        </div>
        {versions.isPending ? (
          <Spinner text="Đang tải phiên bản…" />
        ) : latest ? (
          <div className="version-list">
            <button
              type="button"
              className="version-item active version-single-btn"
              onClick={() => navigate(`/classes/${cls.id}`)}
            >
              <div className="version-meta">
                <strong>Phiên bản mới nhất</strong>
                <span>
                  {date(latest.updatedAt || latest.createdAt)} ·{" "}
                  {cls.students.length} SV/HS · {cls.columns.length} cột điểm
                </span>
              </div>
              <span className="badge matched badge-small">
                Đang dùng <ArrowRight size={12} />
              </span>
            </button>
          </div>
        ) : (
          <Empty
            icon={<History size={28} />}
            title="Chưa có phiên bản"
            description="Mọi thay đổi sau khi nhập, đối chiếu hoặc sửa điểm sẽ tự động cập nhật vào phiên bản mới nhất."
          />
        )}
      </section>
    </div>
  );
}
