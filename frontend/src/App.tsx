import {
  createContext,
  useContext,
  useEffect,
  useState,
  type CSSProperties,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import {
  Link,
  NavLink,
  Routes,
  Route,
  Navigate,
  useLocation,
  useMatch,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  FileCheck2,
  GraduationCap,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Menu,
  PanelLeftClose,
  Search,
  Settings2,
  ShieldCheck,
  TriangleAlert,
  Users,
  X,
  Activity,
  FolderOpen,
  ScanLine,
  ArrowUpRight,
  LockKeyhole,
  Eye,
  EyeOff,
} from "lucide-react";
import { api, post, number, date, ApiError } from "./api";
import {
  Brand,
  Spinner,
  ErrorBox,
  Empty,
  JobProgress,
  useToast,
  Badge,
} from "./ui";
import type { User, ClassSummary, ClassDetail } from "./types";
import { ClassesPage, ClassPage } from "./classes";
import { ImportPage } from "./import";
import { GradeAnalysis } from "./GradeAnalysis";
import { SettingsPage } from "./settings";
import { Landing } from "./landing";
const UserContext = createContext<User | null>(null);
export function useUser() {
  return useContext(UserContext)!;
}
export function App() {
  const query = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await api<User>("/auth/me");
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    retry: false,
  });
  const location = useLocation();
  if (
    query.isPending &&
    !["/", "/login", "/register"].includes(location.pathname)
  )
    return <Spinner text="Đang mở ScoreHub…" />;
  return query.data ? (
    <UserContext.Provider value={query.data}>
      {["/login", "/register"].includes(location.pathname) ? (
        <Navigate to="/" replace />
      ) : (
        <Shell />
      )}
    </UserContext.Provider>
  ) : (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Auth key="login" />} />
      <Route path="/register" element={<Auth key="register" />} />
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}
function Auth() {
  const location = useLocation();
  const navigate = useNavigate();
  const register = location.pathname === "/register";
  const [show, setShow] = useState(false),
    [error, setError] = useState("");
  const client = useQueryClient();
  const action = useMutation({
    mutationFn: ({ url, body }: { url: string; body: unknown }) =>
      post<User>(url, body),
    onSuccess: (user) => {
      client.setQueryData(["me"], user);
      client.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      navigate("/", { replace: true });
    },
    onError: (e) => setError(e.message),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const values = Object.fromEntries(new FormData(event.currentTarget));
    action.mutate({
      url: register ? "/auth/register" : "/auth/login",
      body: values,
    });
  }
  return (
    <div className="auth-page">
      <aside className="auth-art">
        <Link to="/" aria-label="ScoreHub — trang giới thiệu">
          <Brand variant="light" />
        </Link>
        <div className="auth-art-body">
          <div className="eyebrow light">VN-HANDSCOREOCR / SCOREHUB</div>
          <h1>
            Mỗi con điểm.
            <br />
            Một bằng chứng.
          </h1>
          <p>
            Từ bảng điểm viết tay đến dữ liệu được xác minh.
            <br />
            Một nơi để quản lý, đối chiếu và kiểm tra.
          </p>
          <div className="document-art" aria-hidden="true">
            <div className="art-doc-head">
              <ScanLine size={20} />
              <span>BẢNG ĐIỂM · ĐỐI SOÁT</span>
              <span className="art-scan-dot" />
            </div>
            {["matched", "review", "matched", "mismatched", "matched"].map(
              (status, i) => (
                <div className="art-doc-row" key={i}>
                  <span className="art-line" />
                  <span className="art-line short" />
                  <span className={`art-score ${status}`}>
                    {status === "matched" ? (
                      <CheckCircle2 size={17} />
                    ) : status === "review" ? (
                      <Search size={17} />
                    ) : (
                      <X size={17} />
                    )}
                  </span>
                </div>
              ),
            )}
            <div className="art-proof">
              <ShieldCheck size={18} />
              Truy vết đến từng ô điểm
            </div>
          </div>
        </div>
        <div className="auth-art-foot">
          <span>Được thiết kế cho sự chính xác.</span>
          <span>01 — 03</span>
        </div>
      </aside>
      <main className="auth-form-area">
        <Link className="auth-back-link" to="/">
          <ArrowUpRight size={16} /> Về trang giới thiệu
        </Link>
        <div className="auth-mobile-brand">
          <Brand />
        </div>
        <div className="auth-form">
          <span className="eyebrow">KHÔNG GIAN LÀM VIỆC CỦA BẠN</span>
          <h2>{register ? "Bắt đầu với ScoreHub" : "Chào mừng trở lại"}</h2>
          <p className="muted">
            {register
              ? "Tạo tài khoản để quản lý và xác minh bảng điểm."
              : "Đăng nhập để tiếp tục đối soát điểm số."}
          </p>
          <form onSubmit={submit}>
            <label>
              Email
              <input
                name="email"
                type="text"
                autoComplete="email"
                placeholder="ban@example.com"
                required
              />
            </label>
            {register && (
              <label>
                Tên đăng nhập
                <input
                  name="username"
                  autoComplete="username"
                  placeholder="minhanh"
                  required
                />
              </label>
            )}
            <label>
              Mật khẩu
              <div className="password-input">
                <input
                  name="password"
                  type={show ? "text" : "password"}
                  autoComplete={register ? "new-password" : "current-password"}
                  placeholder="Nhập mật khẩu"
                  maxLength={256}
                  required
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={show ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button className="button primary full" disabled={action.isPending}>
              {action.isPending ? (
                <LoaderCircle size={18} className="spin" />
              ) : null}
              {register ? "Tạo tài khoản" : "Đăng nhập"}
              <ArrowRight size={17} />
            </button>
          </form>
          <p className="auth-switch">
            {register ? "Bạn đã có tài khoản?" : "Bạn chưa có tài khoản?"}{" "}
            <button
              className="text-button"
              onClick={() => {
                navigate(register ? "/login" : "/register");
              }}
            >
              {register ? "Đăng nhập" : "Tạo tài khoản"}
            </button>
          </p>
          <div className="auth-private">
            <LockKeyhole size={15} />
            <span>
              Dữ liệu riêng cho mỗi tài khoản · Lưu trữ trên máy của bạn
            </span>
          </div>
        </div>
      </main>
    </div>
  );
}
function Shell() {
  const user = useUser(),
    location = useLocation(),
    navigate = useNavigate(),
    client = useQueryClient(),
    toast = useToast();
  const [mobile, setMobile] = useState(false),
    [search, setSearch] = useState("");
  const classMatch = useMatch("/classes/:id");
  const classId = classMatch?.params.id;
  const [searchParams] = useSearchParams();
  const classQuery = useQuery({
    queryKey: ["class", classId],
    queryFn: () => api<ClassDetail>(`/classes/${classId}`),
    enabled: Boolean(classId),
  });
  const classTabLabel =
    searchParams.get("view") === "documents" ? "Phiên bản" : "Bảng điểm";
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = Number(localStorage.getItem("scorehub.sidebar.width"));
    return Number.isFinite(saved) && saved >= 200 && saved <= 360 ? saved : 248;
  });
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem("scorehub.sidebar.collapsed") === "1",
  );
  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    localStorage.setItem("scorehub.sidebar.width", String(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    localStorage.setItem("scorehub.sidebar.collapsed", collapsed ? "1" : "0");
  }, [collapsed]);

  function startResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (window.innerWidth <= 760) return;
    event.preventDefault();
    setResizing(true);
    const onMove = (moveEvent: PointerEvent) => {
      const next = moveEvent.clientX;
      if (next < 130) {
        setCollapsed(true);
      } else {
        setCollapsed(false);
        setSidebarWidth(Math.min(360, Math.max(200, Math.round(next))));
      }
    };
    const onUp = () => {
      setResizing(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  const title = location.pathname.startsWith("/settings")
    ? "Cài đặt"
    : location.pathname.startsWith("/import")
      ? "Nhập tài liệu"
      : location.pathname.startsWith("/classes")
          ? "Quản lý điểm theo lớp"
          : "Tổng quan";
  async function logout() {
    try {
      await post("/auth/logout");
      client.setQueryData(["me"], null);
      client.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      navigate("/");
    } catch (e) {
      toast((e as Error).message, true);
    }
  }
  const effectiveWidth = collapsed ? 72 : sidebarWidth;
  return (
    <div
      className={`app-shell ${resizing ? "resizing" : ""}`}
      style={{ "--sidebar-w": `${effectiveWidth}px` } as CSSProperties}
    >
      <aside
        className={`sidebar ${mobile ? "sidebar-open" : ""} ${collapsed ? "sidebar-collapsed" : ""}`}
      >
        <div className="sidebar-top">
          <Link
            to="/"
            className="brand-link"
            title={collapsed && !mobile ? "Mở rộng thanh bên" : undefined}
            onClick={(e) => {
              if (collapsed && !mobile) {
                e.preventDefault();
                setCollapsed(false);
                return;
              }
              setMobile(false);
            }}
          >
            <Brand compact={(collapsed && !mobile) || (!mobile && sidebarWidth < 185)} />
          </Link>
          {!(collapsed && !mobile) && (
            <button
              type="button"
              className="icon-button sidebar-toggle"
              aria-label="Thu gọn thanh bên"
              title="Thu gọn thanh bên"
              onClick={() => setCollapsed(true)}
            >
              <PanelLeftClose size={17} />
            </button>
          )}
        </div>
        <nav>
          {[
            { to: "/", icon: LayoutDashboard, label: "Tổng quan", end: true },
            {
              to: "/classes",
              icon: GraduationCap,
              label: "Quản lý điểm theo lớp",
            },
            { to: "/settings", icon: Settings2, label: "Cài đặt" },
          ].map(({ to, icon: Icon, label, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              title={collapsed && !mobile ? label : undefined}
              onClick={() => setMobile(false)}
              className={({ isActive }) =>
                `nav-item ${isActive ? "active" : ""}`
              }
            >
              <Icon size={19} />
              <span>{label}</span>
              {to === "/classes" && (
                <ChevronRight size={14} className="nav-arrow" />
              )}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-user">
            <div className="avatar" title={user.name || user.username}>
              {(user.name || user.username)
                .split(" ")
                .map((s) => s[0])
                .slice(-2)
                .join("")
                .toUpperCase()}
            </div>
            <div className="sidebar-user-info">
              <strong>{user.name || user.username}</strong>
              <span>{user.email}</span>
            </div>
            <button
              className="icon-button"
              title="Đăng xuất"
              aria-label="Đăng xuất"
              onClick={logout}
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
        <div
          className="sidebar-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Kéo để thay đổi độ rộng thanh bên"
          title="Kéo để điều chỉnh độ rộng · Nhấp đúp để thu gọn"
          onPointerDown={startResize}
          onDoubleClick={() => setCollapsed((c) => !c)}
        />
      </aside>
      {mobile && (
        <button
          className="mobile-scrim"
          aria-label="Đóng menu"
          onClick={() => setMobile(false)}
        />
      )}
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb" aria-label="Đường dẫn">
            <button
              className="icon-button mobile-menu"
              aria-label="Mở menu"
              onClick={() => setMobile(!mobile)}
            >
              <Menu size={20} />
            </button>
            <Link to="/" className="breadcrumb-link">
              Không gian làm việc
            </Link>
            <ChevronRight size={14} />
            {classId ? (
              <>
                <Link to="/classes" className="breadcrumb-link breadcrumb-back">
                  Quản lý điểm theo lớp
                </Link>
                <ChevronRight size={14} />
                <Link
                  to={`/classes/${classId}`}
                  className="breadcrumb-link breadcrumb-current-class"
                >
                  {classQuery.data?.name ?? "Chi tiết lớp"}
                </Link>
                <ChevronRight size={14} />
                <strong>{classTabLabel}</strong>
              </>
            ) : location.pathname.startsWith("/import") ? (
              <>
                <Link to="/classes" className="breadcrumb-link breadcrumb-back">
                  Quản lý điểm theo lớp
                </Link>
                <ChevronRight size={14} />
                <strong>Nhập tài liệu</strong>
              </>
            ) : (
              <strong>{title}</strong>
            )}
          </div>
          <form
            className="global-search"
            onSubmit={(e) => {
              e.preventDefault();
              navigate(`/classes?q=${encodeURIComponent(search)}`);
            }}
          >
            <Search size={16} />
            <input
              aria-label="Tìm kiếm lớp học"
              placeholder="Tìm lớp học…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <kbd>↵</kbd>
          </form>
          <span className="topbar-date">
            {new Intl.DateTimeFormat("vi-VN", {
              day: "2-digit",
              month: "short",
              year: "numeric",
              timeZone: "Asia/Ho_Chi_Minh",
            }).format(new Date())}
          </span>
        </header>
        <main className="main-content">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/classes" element={<ClassesPage />} />
            <Route path="/classes/:id" element={<ClassPage />} />
            <Route path="/import/:batchId?" element={user.role === "admin" || searchParams.get("class") ? <ImportPage /> : <Navigate to="/classes" replace />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route
              path="*"
              element={
                <Empty
                  title="Trang không tồn tại"
                  description="Quay lại không gian làm việc để tiếp tục."
                >
                  <Link className="button primary" to="/">
                    Về tổng quan
                  </Link>
                </Empty>
              }
            />
          </Routes>
        </main>
        <footer className="app-footer">
          <span>
            ScoreHub <span className="muted">/</span> Xác minh từng con điểm.
          </span>
          <span>VN-HandScoreOCR</span>
        </footer>
      </div>
    </div>
  );
}
function Dashboard() {
  const query = useQuery({
    queryKey: ["classes", false],
    refetchInterval: 5000,
    queryFn: () => api<ClassSummary[]>("/classes?archived=false"),
  });
  if (query.isPending) return <Spinner />;
  if (query.error)
    return <ErrorBox error={query.error} retry={() => void query.refetch()} />;
  const classes = query.data;
  const deadlines = classes
    .filter((cls) => cls.dueDate)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  const totalStudents = classes.reduce((sum, c) => sum + c._count.students, 0);
  const totalPages = classes.reduce((sum, c) => sum + c._count.pages, 0);
  const matchedCells = classes.reduce((sum, c) => sum + c.counts.matched, 0);
  const attentionCells = classes.reduce(
    (sum, c) => sum + c.counts.mismatched + c.counts.review,
    0,
  );
  const pendingCells = classes.reduce((sum, c) => sum + c.counts.pending, 0);
  const totalScoreCells = classes.reduce(
    (sum, c) =>
      sum +
      c.counts.matched +
      c.counts.mismatched +
      c.counts.review +
      c.counts.pending +
      c.counts.empty,
    0,
  );

  return (
    <div className="page-enter">
      <div className="page-heading">
        <div>
          <div className="eyebrow">KHÔNG GIAN LÀM VIỆC</div>
          <h1>
            Tổng quan<span className="heading-dot">.</span>
          </h1>
          <p>
            Theo dõi lớp học, phân bố điểm điện tử và tiến độ đối soát trong một
            nơi.
          </p>
        </div>
        <div className="button-group">
          <Link className="button secondary" to="/classes">
            <GraduationCap size={16} />
            Danh sách lớp
          </Link>

        </div>
      </div>

      <div className="stats-grid">
        <section className="stat-card">
          <div className="stat-label">
            Lớp đang quản lý
            <span className="stat-icon">
              <GraduationCap size={15} />
            </span>
          </div>
          <strong>{number(classes.length)}</strong>
          <p>{number(totalPages)} trang tài liệu đã gắn</p>
        </section>
        <section className="stat-card">
          <div className="stat-label">
            Tổng học sinh / SV
            <span className="stat-icon">
              <Users size={15} />
            </span>
          </div>
          <strong>{number(totalStudents)}</strong>
          <p>Trên {number(classes.length)} lớp đang hoạt động</p>
        </section>
        <section className="stat-card green">
          <div className="stat-label">
            Điểm đã khớp
            <span className="stat-icon">
              <CheckCircle2 size={15} />
            </span>
          </div>
          <strong>{number(matchedCells)}</strong>
          <p>{number(totalScoreCells)} ô điểm điện tử</p>
        </section>
        <section className={`stat-card ${attentionCells > 0 ? "yellow" : ""}`}>
          <div className="stat-label">
            Cần kiểm duyệt
            <span className="stat-icon">
              <TriangleAlert size={15} />
            </span>
          </div>
          <strong>{number(attentionCells)}</strong>
          <p>{number(pendingCells)} ô chưa đối soát ảnh</p>
        </section>
      </div>

      <GradeAnalysis classes={classes} />

      <div className="dashboard-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Lớp học gần đây</h2>
              <p>Truy cập nhanh vào bảng điểm và dữ liệu đối chứng.</p>
            </div>
            <Link className="text-link" to="/classes">
              Xem tất cả <ArrowRight size={13} />
            </Link>
          </div>
          {classes.length ? (
            classes.slice(0, 5).map((cls) => (
              <Link
                className="recent-class"
                key={cls.id}
                to={`/classes/${cls.id}`}
              >
                <span className="class-icon">
                  <GraduationCap size={18} />
                </span>
                <div>
                  <strong>{cls.name}</strong>
                  <span>
                    {[
                      cls.description,
                      `${number(cls._count.students)} SV/HS`,
                      `${cls.columns.length} cột điểm`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
                <ChevronRight size={15} />
              </Link>
            ))
          ) : (
            <Empty
              icon={<GraduationCap size={25} />}
              title="Chưa có lớp nào"
              description="Nhập file Excel hoặc ảnh bảng điểm để bắt đầu."
            />
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Hạn nộp bảng điểm</h2>
              <p>Theo dõi mốc thời gian hoàn tất của các lớp.</p>
            </div>
          </div>
          {deadlines.length ? (
            deadlines.map((cls) => (
              <Link
                className="recent-class"
                key={cls.id}
                to={`/classes/${cls.id}`}
              >
                <span className="class-icon">
                  <FileCheck2 size={18} />
                </span>
                <div>
                  <strong>{cls.name}</strong>
                  <span>{cls.description || "Lớp học"}</span>
                </div>
                <time dateTime={cls.dueDate!}>
                  {cls.dueDate!.split("-").reverse().join("/")}
                </time>
              </Link>
            ))
          ) : (
            <Empty
              icon={<GraduationCap size={25} />}
              title="Chưa có hạn nộp"
              description="Bạn có thể đặt hạn nộp trong phần thông tin của từng lớp."
            />
          )}
        </section>
      </div>
    </div>
  );
}
