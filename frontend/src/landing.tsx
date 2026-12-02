import { useState } from "react";
import { Link } from "react-router-dom";
import { Lottie } from "lottie-react";
import {
  ArrowDown,
  ArrowUpRight,
  BarChart3,
  BrainCircuit,
  Check,
  CheckCheck,
  ChevronDown,
  Columns2,
  FileCheck2,
  FileSpreadsheet,
  FolderLock,
  LockKeyhole,
  Menu,
  Phone,
  ScanLine,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { Brand } from "./ui";
import {
  aiBrainLottie,
  scoreScanLottie,
  smartChartLottie,
} from "./lottie/animations";

const demoRows = [
  {
    name: "Nguyễn Minh Anh",
    code: "HS1001",
    image: "8,5",
    excel: "8,5",
    status: "Khớp",
    type: "matched" as const,
  },
  {
    name: "Trần Bảo Châu",
    code: "HS1002",
    image: "6,8",
    excel: "5,8",
    status: "Không khớp",
    type: "mismatched" as const,
  },
  {
    name: "Lê Minh Cường",
    code: "HS1003",
    image: "9,0",
    excel: "9,0",
    status: "Khớp",
    type: "matched" as const,
  },
  {
    name: "Phạm Hải Đăng",
    code: "HS1004",
    image: "6,75?",
    excel: "6,75",
    status: "Cần kiểm tra",
    type: "review" as const,
  },
];

const showcaseTabs = [
  {
    id: "ai-compare",
    badge: "Ứng dụng AI",
    title: "Đối chiếu AI & gợi ý sửa từng ô",
    subtitle:
      "AI tự động đối chiếu đồng bộ mọi cột từ STT, Mã học sinh, Họ tên, Ngày sinh đến từng cột điểm. Ô lệch tô đỏ kèm nút gợi ý “Ảnh: ...” để áp dụng chỉ bằng 1 chạm.",
    image: "/landing/shot-ai-compare.png",
    url: "scorehub-app.vercel.app/classes/lop-5-6",
    highlights: [
      "Tô màu cả ô xanh / vàng / đỏ đồng bộ trên mọi cột",
      "Nút gợi ý “Ảnh: 6.8” ngay trong ô để sửa nhanh hoặc tick ✓ xác nhận",
      "Tự phát hiện thiếu học sinh / thiếu cột và gợi ý bổ sung đúng vị trí",
    ],
  },
  {
    id: "row-evidence",
    badge: "Nhận diện điểm số",
    title: "Ảnh cắt bằng chứng ngang cho từng hàng",
    subtitle:
      "Nhấp vào bất kỳ học sinh nào để mở ngay dải ảnh chữ viết tay cắt sát từng hàng ngay phía dưới — đối chiếu trực tiếp mà không cần mở lại cả tập giấy.",
    image: "/landing/shot-row-evidence.png",
    url: "scorehub-app.vercel.app/classes/lop-1-6",
    highlights: [
      "Tự động xoay thẳng và cắt chính xác từng dòng bảng điểm",
      "Hiển thị ngay bên dưới hàng đang kiểm duyệt, đối chiếu trong 1 giây",
      "Giữ nguyên ảnh gốc mới nhất cho mỗi lần tải ảnh lên",
    ],
  },
  {
    id: "side-by-side",
    badge: "Đối chiếu trực quan",
    title: "Xem song song bảng điểm & ảnh chụp gốc",
    subtitle:
      "Bật chế độ Song song để xem đồng thời toàn bộ bảng điểm điện tử bên trái và ảnh chụp bảng điểm gốc bên phải, hỗ trợ xoay góc 90° và phóng to thu nhỏ.",
    image: "/landing/shot-side-by-side.png",
    url: "scorehub-app.vercel.app/classes/lop-1-6?split=1",
    highlights: [
      "Chuyển nhanh giữa nhiều trang chụp (Trang 1, Trang 2…)",
      "Xoay ảnh, phóng to/thu nhỏ trực tiếp ngay cạnh bảng điểm",
      "Sửa trực tiếp mọi ô thông tin và điểm số ngay trên bảng",
    ],
  },
  {
    id: "ai-entry",
    badge: "Nhập điểm tự động",
    title: "Nhập điểm từ ảnh cho bảng trống",
    subtitle:
      "Với bảng Excel chưa có điểm, chỉ cần chụp ảnh bảng điểm giấy: AI tự điền điểm vào đúng học sinh và cột điểm, đánh dấu tam giác xanh chờ giáo viên rà soát.",
    image: "/landing/shot-ai-entry.png",
    url: "scorehub-app.vercel.app/classes/lop-2-6",
    highlights: [
      "Tự động điền hàng chục ô điểm chỉ trong vài giây",
      "Không ghi đè điểm đã sửa tay; phát hiện lệch sẽ báo đỏ kèm gợi ý",
      "Nút “Xác nhận tất cả” giúp duyệt nhanh sau khi kiểm tra",
    ],
  },
];

const chartBands = [
  { id: 0, label: "Điểm < 5", short: "< 5", color: "#dc4059", bg: "#fff1f3" },
  { id: 1, label: "5 ≤ Điểm < 8", short: "5 – < 8", color: "#b7730c", bg: "#fff8eb" },
  { id: 2, label: "Điểm ≥ 8", short: "≥ 8", color: "#0c8256", bg: "#eaf8f2" },
];

const chartColumns = [
  {
    label: "TX 1",
    full: "Điểm thường xuyên 1",
    counts: [2, 11, 15],
    students: [
      [
        { name: "Nguyễn Hữu Tài", code: "HS1014", score: "4.5", phone: "0912 340 112" },
        { name: "Đỗ Minh Khôi", code: "HS1019", score: "4.75", phone: "0983 221 904" },
      ],
      [
        { name: "Trần Bảo Châu", code: "HS1002", score: "6.8", phone: "0905 418 220" },
        { name: "Phạm Hải Đăng", code: "HS1004", score: "5.5", phone: "0934 712 889" },
        { name: "Hoàng Hương Giang", code: "HS1005", score: "7.25", phone: "0971 552 301" },
      ],
      [
        { name: "Lê Minh Cường", code: "HS1003", score: "8.5", phone: "0908 119 450" },
        { name: "Vũ Quốc Huy", code: "HS1006", score: "9.0", phone: "0913 884 720" },
        { name: "Nguyễn An Bình", code: "HS1001", score: "8.25", phone: "0965 301 998" },
      ],
    ],
  },
  {
    label: "TX 2",
    full: "Điểm thường xuyên 2",
    counts: [1, 10, 17],
    students: [
      [{ name: "Đỗ Minh Khôi", code: "HS1019", score: "4.5", phone: "0983 221 904" }],
      [
        { name: "Trần Bảo Châu", code: "HS1002", score: "7.0", phone: "0905 418 220" },
        { name: "Phạm Hải Đăng", code: "HS1004", score: "6.75", phone: "0934 712 889" },
      ],
      [
        { name: "Lê Minh Cường", code: "HS1003", score: "8.75", phone: "0908 119 450" },
        { name: "Vũ Quốc Huy", code: "HS1006", score: "8.5", phone: "0913 884 720" },
        { name: "Nguyễn An Bình", code: "HS1001", score: "8.25", phone: "0965 301 998" },
      ],
    ],
  },
  {
    label: "Giữa kỳ",
    full: "Điểm giữa kỳ",
    counts: [3, 13, 12],
    students: [
      [
        { name: "Nguyễn Hữu Tài", code: "HS1014", score: "4.25", phone: "0912 340 112" },
        { name: "Đỗ Minh Khôi", code: "HS1019", score: "4.8", phone: "0983 221 904" },
        { name: "Bùi Gia Bảo", code: "HS1017", score: "4.5", phone: "0903 662 411" },
      ],
      [
        { name: "Trần Bảo Châu", code: "HS1002", score: "6.9", phone: "0905 418 220" },
        { name: "Hoàng Hương Giang", code: "HS1005", score: "7.4", phone: "0971 552 301" },
      ],
      [
        { name: "Vũ Quốc Huy", code: "HS1006", score: "9.1", phone: "0913 884 720" },
        { name: "Lê Minh Cường", code: "HS1003", score: "8.8", phone: "0908 119 450" },
      ],
    ],
  },
  {
    label: "Cuối kỳ",
    full: "Điểm cuối kỳ",
    counts: [1, 9, 18],
    students: [
      [{ name: "Bùi Gia Bảo", code: "HS1017", score: "4.75", phone: "0903 662 411" }],
      [
        { name: "Trần Bảo Châu", code: "HS1002", score: "7.4", phone: "0905 418 220" },
        { name: "Hoàng Hương Giang", code: "HS1005", score: "7.6", phone: "0971 552 301" },
      ],
      [
        { name: "Vũ Quốc Huy", code: "HS1006", score: "9.35", phone: "0913 884 720" },
        { name: "Lê Minh Cường", code: "HS1003", score: "9.1", phone: "0908 119 450" },
        { name: "Nguyễn An Bình", code: "HS1001", score: "8.15", phone: "0965 301 998" },
      ],
    ],
  },
  {
    label: "TB HK",
    full: "Điểm trung bình học kỳ",
    counts: [1, 10, 17],
    students: [
      [{ name: "Nguyễn Hữu Tài", code: "HS1014", score: "4.8", phone: "0912 340 112" }],
      [
        { name: "Trần Bảo Châu", code: "HS1002", score: "7.3", phone: "0905 418 220" },
        { name: "Phạm Hải Đăng", code: "HS1004", score: "6.4", phone: "0934 712 889" },
      ],
      [
        { name: "Lê Minh Cường", code: "HS1003", score: "8.9", phone: "0908 119 450" },
        { name: "Vũ Quốc Huy", code: "HS1006", score: "9.1", phone: "0913 884 720" },
        { name: "Nguyễn An Bình", code: "HS1001", score: "8.3", phone: "0965 301 998" },
      ],
    ],
  },
];

export function Landing() {
  const [menu, setMenu] = useState(false);
  const [selected, setSelected] = useState(1);
  const [activeShot, setActiveShot] = useState(0);
  const [activeBand, setActiveBand] = useState(2);
  const [activeCol, setActiveCol] = useState(3);

  const row = demoRows[selected];
  const shot = showcaseTabs[activeShot];
  const currentBand = chartBands[activeBand];
  const currentChartCol = chartColumns[activeCol];
  const maxBar = Math.max(...chartColumns.map((c) => c.counts[activeBand]), 1);
  const bandStudents = currentChartCol.students[activeBand];

  return (
    <div className="landing">
      <header className="lp-header">
        <a href="#" className="lp-logo" aria-label="ScoreHub — trang chủ">
          <Brand />
        </a>
        <nav
          className={menu ? "lp-nav is-open" : "lp-nav"}
          aria-label="Điều hướng chính"
        >
          <a href="#ung-dung-ai" onClick={() => setMenu(false)}>
            Ứng dụng AI
          </a>
          <a href="#nhan-dien-diem" onClick={() => setMenu(false)}>
            Nhận diện điểm số
          </a>
          <a href="#bieu-do-thong-minh" onClick={() => setMenu(false)}>
            Biểu đồ thông minh
          </a>
          <a href="#cach-su-dung" onClick={() => setMenu(false)}>
            Cách sử dụng
          </a>
          <a href="#cau-hoi" onClick={() => setMenu(false)}>
            Hỏi đáp
          </a>
        </nav>
        <div className="lp-header-actions">
          <Link
            className="lp-button lp-button-green lp-header-login"
            to="/login"
          >
            Đăng nhập <ArrowUpRight size={17} />
          </Link>
          <button
            className="lp-menu"
            aria-label={menu ? "Đóng điều hướng" : "Mở điều hướng"}
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            {menu ? <X /> : <Menu />}
          </button>
        </div>
      </header>

      <main>
        {/* HERO */}
        <section className="lp-hero" aria-labelledby="hero-title">
          <div className="lp-hero-photo" />
          <div className="lp-hero-copy">
            <span className="lp-kicker">
              <span /> AI OCR · MỘT KHÔNG GIAN. MỌI BẢNG ĐIỂM.
            </span>
            <h1 id="hero-title">
              Điểm số rõ ràng.
              <br />
              An tâm
              <br />
              <em>mỗi ngày.</em>
            </h1>
            <p>
              Ứng dụng trí tuệ nhân tạo nhận diện bảng điểm viết tay, đối chiếu
              từng ô với Excel và trực quan hóa phổ điểm thông minh trong một
              không gian duy nhất.
            </p>
            <div className="lp-hero-cta-row">
              <Link className="lp-button lp-button-green" to="/register">
                Bắt đầu đối soát <ArrowUpRight size={19} />
              </Link>
              <a className="lp-hero-ghost-btn" href="#nhan-dien-diem">
                Xem giao diện thực tế <ArrowDown size={16} />
              </a>
            </div>
            <div className="lp-hero-pills">
              <span>
                <BrainCircuit size={14} /> Ứng dụng AI
              </span>
              <span>
                <ScanLine size={14} /> Nhận diện điểm số
              </span>
              <span>
                <BarChart3 size={14} /> Biểu đồ thông minh
              </span>
            </div>
            <span className="lp-hero-note">
              <LockKeyhole size={14} /> Dữ liệu riêng theo từng tài khoản. Bảo
              mật & lưu trữ chủ động.
            </span>
          </div>

          <div className="lp-hero-floats" aria-hidden="true">
            <div className="lp-message">
              <span className="lp-message-icon lp-lottie-mini">
                <Lottie
                  src={aiBrainLottie}
                  autoplay
                  loop
                  style={{ width: 42, height: 42 }}
                />
              </span>
              <div>
                <strong>Trợ lý AI kiểm soát điểm số</strong>
                <span>Đọc chữ viết tay · Gợi ý sửa tức thì</span>
              </div>
              <CheckCheck size={19} />
            </div>

            <div className="lp-hero-sheet">
              <div className="lp-sheet-top">
                <span>
                  <FileSpreadsheet size={17} /> Bảng điểm lớp 5/6
                </span>
                <span className="lp-sample-label">AI ĐỐI CHIẾU</span>
              </div>
              <div className="lp-sheet-head">
                <span>HỌ VÀ TÊN</span>
                <span>ẢNH GỐC</span>
                <span>EXCEL</span>
              </div>
              {demoRows.slice(0, 3).map((r) => (
                <div className="lp-sheet-row" key={r.code}>
                  <span>{r.name}</span>
                  <span className={r.type}>{r.image}</span>
                  <span>{r.excel}</span>
                  <span className={`lp-mini-status ${r.type}`}>
                    {r.type === "matched" ? <Check size={13} /> : "!"}
                  </span>
                </div>
              ))}
              <div className="lp-sheet-foot">
                <ShieldCheck size={15} /> Mỗi con điểm, một bằng chứng đối chiếu.
              </div>
            </div>

            <div className="lp-message lp-message-success">
              <span>Phát hiện 1 ô lệch · Gợi ý Ảnh: 6,8</span>
              <span className="lp-success-circle">
                <Check size={16} />
              </span>
            </div>
          </div>
        </section>

        <div className="lp-hero-caption">
          <span>
            Được thiết kế riêng cho giáo viên, giảng viên và cán bộ quản lý điểm
            tại Việt Nam.
          </span>
          <a href="#ung-dung-ai">
            Khám phá 3 trụ cột AI <ArrowDown size={14} />
          </a>
        </div>

        {/* SECTION 1: 3 CORE PILLARS WITH LOTTIE ANIMATIONS */}
        <section className="lp-pillars" id="ung-dung-ai">
          <div className="lp-section-head">
            <span className="lp-section-label">
              <span /> NĂNG LỰC CỐT LÕI CỦA SCOREHUB
            </span>
            <h2>
              Trí tuệ nhân tạo phục vụ <em>từng con điểm.</em>
            </h2>
            <p>
              Kết hợp nhận diện chữ viết tay AI, đối chiếu đa cột chính xác và
              biểu đồ phân tích thông minh — rút ngắn hàng giờ dò điểm xuống chỉ
              còn vài phút.
            </p>
          </div>

          <div className="lp-pillars-grid">
            <article className="lp-pillar-card">
              <div className="lp-pillar-top">
                <div className="lp-lottie-box">
                  <Lottie
                    src={aiBrainLottie}
                    autoplay
                    loop
                    style={{ width: 84, height: 84 }}
                  />
                </div>
                <span className="lp-pillar-index">01 · AI ENGINE</span>
              </div>
              <h3>Ứng dụng trí tuệ nhân tạo</h3>
              <p>
                Tự động xoay thẳng ảnh chụp nghiêng, cắt chuẩn từng ô lưới bảng
                điểm THPT &amp; Đại học, nhận diện cả chữ viết tay lẫn in máy và
                đề xuất sửa ngay tại từng ô sai lệch.
              </p>
              <ul className="lp-pillar-tags">
                <li>
                  <Check size={14} /> Tự căn lưới &amp; chống nghiêng trang chụp
                </li>
                <li>
                  <Check size={14} /> Gợi ý “Ảnh: ...” cho cả họ tên, ngày sinh &amp; điểm
                </li>
                <li>
                  <Check size={14} /> Phát hiện thiếu cột, thiếu học sinh tự động
                </li>
              </ul>
            </article>

            <article className="lp-pillar-card lp-pillar-featured">
              <div className="lp-pillar-top">
                <div className="lp-lottie-box">
                  <Lottie
                    src={scoreScanLottie}
                    autoplay
                    loop
                    style={{ width: 84, height: 84 }}
                  />
                </div>
                <span className="lp-pillar-index">02 · SCORE OCR</span>
              </div>
              <h3>Nhận diện điểm số</h3>
              <p>
                Hỗ trợ hai chế độ linh hoạt: <strong>Nhập điểm tự động</strong>{" "}
                vào bảng Excel trống và <strong>Đối chiếu điểm</strong> song song
                toàn bộ bảng. Tô màu xanh – vàng – đỏ rõ ràng từng ô cần duyệt.
              </p>
              <ul className="lp-pillar-tags">
                <li>
                  <Check size={14} /> Nhập điểm 2 mặt tự động, không ghi đè điểm đã sửa
                </li>
                <li>
                  <Check size={14} /> Ảnh cắt ngang bằng chứng ngay dưới từng hàng
                </li>
                <li>
                  <Check size={14} /> Hỗ trợ form Excel mẫu chuẩn in ấn &amp; xuất 1 bản sạch
                </li>
              </ul>
            </article>

            <article className="lp-pillar-card">
              <div className="lp-pillar-top">
                <div className="lp-lottie-box">
                  <Lottie
                    src={smartChartLottie}
                    autoplay
                    loop
                    style={{ width: 84, height: 84 }}
                  />
                </div>
                <span className="lp-pillar-index">03 · ANALYTICS</span>
              </div>
              <h3>Biểu đồ thông minh</h3>
              <p>
                Tự động tổng hợp phổ điểm của từng lớp theo 3 mức học lực (
                <code>&lt; 5</code>, <code>5 – &lt; 8</code>, <code>≥ 8</code>).
                Bấm trực tiếp vào từng cột biểu đồ để xem danh sách học sinh và
                thông tin liên hệ.
              </p>
              <ul className="lp-pillar-tags">
                <li>
                  <Check size={14} /> Phân tích tức thì theo từng cột điểm thành phần
                </li>
                <li>
                  <Check size={14} /> Lọc nhanh học sinh cần phụ đạo chỉ với 1 chạm
                </li>
                <li>
                  <Check size={14} /> Đồng bộ số liệu theo thời gian thực khi chốt điểm
                </li>
              </ul>
            </article>
          </div>
        </section>

        {/* SECTION 2: REAL PRODUCT SCREENSHOTS SHOWCASE */}
        <section className="lp-showcase" id="nhan-dien-diem">
          <div className="lp-section-head">
            <span className="lp-section-label">
              <span /> GIAO DIỆN THỰC TẾ TRÊN WEB
            </span>
            <h2>
              Nhận diện điểm số rõ ràng, <em>nhìn là hiểu ngay.</em>
            </h2>
            <p>
              Ảnh chụp trực tiếp từ hệ thống ScoreHub đang vận hành — chọn từng
              tính năng bên dưới để xem cách AI hỗ trợ giáo viên thao tác từng
              bước.
            </p>
          </div>

          <div className="lp-showcase-tabs" role="tablist" aria-label="Tính năng giao diện">
            {showcaseTabs.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={activeShot === idx}
                className={activeShot === idx ? "lp-tab-btn is-active" : "lp-tab-btn"}
                onClick={() => setActiveShot(idx)}
              >
                <span className="lp-tab-badge">{item.badge}</span>
                <strong>{item.title}</strong>
              </button>
            ))}
          </div>

          <div className="lp-showcase-stage">
            <div className="lp-browser-frame">
              <div className="lp-demo-bar">
                <div className="lp-window-dots">
                  <i />
                  <i />
                  <i />
                </div>
                <span className="lp-browser-url">
                  <LockKeyhole size={12} /> {shot.url}
                </span>
                <span className="lp-sample-label">ẢNH CHỤP THỰC TẾ</span>
              </div>
              <div className="lp-shot-viewport">
                <img
                  key={shot.id}
                  src={shot.image}
                  alt={shot.title}
                  className="lp-shot-img"
                />
              </div>
            </div>

            <div className="lp-showcase-meta">
              <div className="lp-showcase-desc">
                <span className="lp-chip-emerald">{shot.badge}</span>
                <h3>{shot.title}</h3>
                <p>{shot.subtitle}</p>
                <Link className="lp-text-link" to="/register">
                  Trải nghiệm trực tiếp trên web <ArrowUpRight size={17} />
                </Link>
              </div>
              <ul className="lp-showcase-bullets">
                {shot.highlights.map((hl) => (
                  <li key={hl}>
                    <span className="lp-bullet-icon">
                      <Check size={14} />
                    </span>
                    <span>{hl}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* SECTION 3: INTERACTIVE MINI DEMO (QUICK TRY) */}
        <section className="lp-demo-section">
          <div className="lp-demo-window">
            <div className="lp-demo-bar">
              <div className="lp-window-dots">
                <i />
                <i />
                <i />
              </div>
              <span>
                <ScanLine size={13} /> Thử bấm chọn học sinh để xem AI đối chiếu
              </span>
              <span className="lp-sample-label">TƯƠNG TÁC NHANH</span>
            </div>
            <div className="lp-demo-content">
              <div className="lp-demo-title">
                <div>
                  <span>THỬ NGHIỆM TRỰC QUAN · LỚP 5/6</span>
                  <h3>Chạm vào từng hàng để xem bằng chứng.</h3>
                </div>
                <span className="lp-demo-count">
                  <span /> 4 học sinh mẫu
                </span>
              </div>
              <div className="lp-demo-body">
                <div className="lp-demo-table-wrap">
                  <table className="lp-demo-table">
                    <thead>
                      <tr>
                        <th>Học sinh</th>
                        <th>Ảnh quét</th>
                        <th>Excel</th>
                        <th>Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody>
                      {demoRows.map((r, i) => (
                        <tr
                          key={r.code}
                          className={selected === i ? "is-selected" : ""}
                        >
                          <td>
                            <button
                              type="button"
                              onClick={() => setSelected(i)}
                              aria-pressed={selected === i}
                              aria-label={`Xem đối chiếu ${r.name}`}
                            >
                              <span className="lp-student-avatar">
                                {r.name.split(" ").slice(-1)[0][0]}
                              </span>
                              <span>
                                <strong>{r.name}</strong>
                                <small>{r.code}</small>
                              </span>
                            </button>
                          </td>
                          <td>{r.image}</td>
                          <td>{r.excel}</td>
                          <td>
                            <span className={`lp-status ${r.type}`}>
                              <span />
                              {r.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="lp-demo-hint">
                    <Sparkles size={14} /> Bấm vào từng học sinh để xem ô chữ viết
                    tay và gợi ý AI bên cạnh.
                  </p>
                </div>
                <aside className="lp-evidence" aria-live="polite">
                  <div>
                    <ScanLine size={16} />
                    <strong>Bằng chứng ảnh gốc</strong>
                  </div>
                  <span>
                    {row.name} · {row.code}
                  </span>
                  <div className={`lp-handwriting ${row.type}`}>
                    <span>Điểm viết tay</span>
                    <strong>{row.image}</strong>
                    <i />
                  </div>
                  <div className={`lp-evidence-result ${row.type}`}>
                    <span className="lp-status">
                      <span />
                      {row.status}
                    </span>
                    <p>
                      {row.type === "matched"
                        ? "Điểm AI đọc từ ảnh trùng khớp hoàn toàn với bảng Excel."
                        : row.type === "mismatched"
                          ? "Phát hiện sai lệch với Excel. Bấm gợi ý “Ảnh: 6,8” để cập nhật ngay hoặc bấm ✓ nếu bảng đúng."
                          : "Độ tin cậy OCR thấp hơn ngưỡng. Kiểm tra ảnh cắt rồi bấm ✓ để xác nhận."}
                    </p>
                  </div>
                </aside>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 4: INTERACTIVE SMART ANALYTICS CHART */}
        <section className="lp-analytics" id="bieu-do-thong-minh">
          <div className="lp-analytics-inner">
            <div className="lp-analytics-copy">
              <div className="lp-analytics-kicker-row">
                <div className="lp-lottie-pill">
                  <Lottie
                    src={smartChartLottie}
                    autoplay
                    loop
                    style={{ width: 44, height: 44 }}
                  />
                </div>
                <span className="lp-section-label">
                  <span /> BIỂU ĐỒ THÔNG MINH
                </span>
              </div>
              <h2>
                Phân tích phổ điểm lớp học <em>chỉ trong 1 chạm.</em>
              </h2>
              <p>
                Ngay sau khi nhập hoặc đối chiếu điểm, ScoreHub tự động vẽ biểu
                đồ phân bố điểm theo từng cột kiểm tra. Giáo viên lọc ngay nhóm
                học sinh dưới trung bình, khá hoặc giỏi để kịp thời trao đổi với
                phụ huynh.
              </p>

              <div className="lp-analytics-stats">
                <div>
                  <strong>3 ngưỡng</strong>
                  <span>Phân loại &lt;5, 5–&lt;8, ≥8</span>
                </div>
                <div>
                  <strong>100%</strong>
                  <span>Đồng bộ trực tiếp từ bảng điểm</span>
                </div>
                <div>
                  <strong>1 bản Excel</strong>
                  <span>Xuất file chuẩn đẹp để nộp</span>
                </div>
              </div>

              <div className="lp-analytics-preview-thumb">
                <img
                  src="/landing/shot-classes-overview.png"
                  alt="Danh sách quản lý lớp học và tiến độ đối chiếu trên ScoreHub"
                />
                <span>Quản lý tập trung toàn bộ lớp học cùng tiến độ đối chiếu</span>
              </div>
            </div>

            <div className="lp-chart-card">
              <div className="lp-chart-head">
                <div>
                  <span className="lp-chart-eyebrow">PHÂN TÍCH ĐIỂM THEO LỚP · LỚP 5/6</span>
                  <h3>Phổ điểm tương tác</h3>
                </div>
                <span className="lp-chart-live-pill">
                  <i /> 28 học sinh
                </span>
              </div>

              <div className="lp-band-switcher" role="tablist" aria-label="Chọn khoảng điểm">
                {chartBands.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    role="tab"
                    aria-selected={activeBand === b.id}
                    className={activeBand === b.id ? "lp-band-btn is-active" : "lp-band-btn"}
                    style={
                      activeBand === b.id
                        ? { borderColor: b.color, background: b.bg, color: b.color }
                        : undefined
                    }
                    onClick={() => setActiveBand(b.id)}
                  >
                    <i style={{ background: b.color }} />
                    {b.label}
                  </button>
                ))}
              </div>

              <div className="lp-bars-wrap" role="group" aria-label="Biểu đồ số học sinh theo cột điểm">
                {chartColumns.map((col, idx) => {
                  const val = col.counts[activeBand];
                  const pct = Math.max(14, Math.round((val / maxBar) * 100));
                  const isSel = activeCol === idx;
                  return (
                    <button
                      key={col.label}
                      type="button"
                      className={isSel ? "lp-bar-col is-selected" : "lp-bar-col"}
                      onClick={() => setActiveCol(idx)}
                      aria-pressed={isSel}
                    >
                      <span className="lp-bar-value">{val} HS</span>
                      <div className="lp-bar-track">
                        <div
                          className="lp-bar-fill"
                          style={{
                            height: `${pct}%`,
                            background: currentBand.color,
                          }}
                        />
                      </div>
                      <span className="lp-bar-label">{col.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="lp-chart-drilldown">
                <div className="lp-drill-head">
                  <strong>
                    {currentChartCol.full} ·{" "}
                    <span style={{ color: currentBand.color }}>
                      {currentBand.label}
                    </span>
                  </strong>
                  <span>{currentChartCol.counts[activeBand]} học sinh</span>
                </div>
                <div className="lp-drill-list">
                  {bandStudents.map((st) => (
                    <div className="lp-drill-item" key={st.code}>
                      <div>
                        <strong>{st.name}</strong>
                        <small>{st.code}</small>
                      </div>
                      <div className="lp-drill-right">
                        <span className="lp-drill-contact">
                          <Phone size={12} /> {st.phone}
                        </span>
                        <span
                          className="lp-drill-score"
                          style={{
                            color: currentBand.color,
                            background: currentBand.bg,
                          }}
                        >
                          {st.score}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 5: PRIVACY */}
        <section className="lp-privacy" id="rieng-tu">
          <div className="lp-privacy-art" aria-hidden="true">
            <div className="lp-orbit orbit-one" />
            <div className="lp-orbit orbit-two" />
            <div className="lp-secure-file">
              <span>
                <FileSpreadsheet size={19} /> BangDiem_Lop5_6.xlsx
              </span>
              <div className="lp-secure-lines">
                <i />
                <i />
                <i />
                <i />
              </div>
              <div className="lp-secure-lock">
                <LockKeyhole size={40} strokeWidth={1.6} />
              </div>
              <span className="lp-secure-tag">
                <CheckCheck size={16} /> Chỉ trong không gian lớp của bạn
              </span>
            </div>
            <span className="lp-privacy-bubble">
              <ShieldCheck size={18} /> Riêng tư từ những điều nhỏ nhất.
            </span>
          </div>
          <div className="lp-privacy-copy">
            <span className="lp-section-label">
              <span /> BẢO MẬT &amp; QUYỀN RIÊNG TƯ
            </span>
            <h2>
              Điểm số của lớp.
              <br />
              <em>Không gian riêng của bạn.</em>
            </h2>
            <p>
              Toàn bộ bảng điểm, ảnh chụp đối chứng và phiên bản lưu trữ được
              vận hành cục bộ an toàn. Phân quyền rành mạch giữa Quản trị viên
              tạo lớp và Giáo viên phụ trách nhập &amp; đối chiếu điểm.
            </p>
            <div className="lp-privacy-details">
              <span>
                <FolderLock size={18} /> Phân quyền rõ ràng Quản trị viên &amp; Giáo viên
              </span>
              <span>
                <ShieldCheck size={18} /> OCR chạy local tốc độ cao, chủ động kiểm soát
              </span>
              <span>
                <Columns2 size={18} /> Lưu bằng chứng ảnh gốc và lịch sử đối chiếu
              </span>
            </div>
            <Link className="lp-text-link" to="/register">
              Tạo không gian của bạn <ArrowUpRight size={18} />
            </Link>
          </div>
        </section>

        {/* SECTION 6: WORKFLOW */}
        <section className="lp-workflow" id="cach-su-dung">
          <div className="lp-workflow-heading">
            <div>
              <span className="lp-section-label">
                <span /> QUY TRÌNH 3 BƯỚC GỌN GÀNG
              </span>
              <h2>
                Tải lên. AI đối chiếu.
                <br />
                <em>Xuất bảng điểm hoàn chỉnh.</em>
              </h2>
            </div>
            <Link className="lp-button lp-button-outline" to="/register">
              Bắt đầu miễn phí <ArrowUpRight size={18} />
            </Link>
          </div>
          <div className="lp-steps">
            {[
              {
                n: "01",
                icon: FileSpreadsheet,
                title: "Nhập Excel hoặc tải mẫu chuẩn",
                text: "Tải bảng Excel có sẵn hoặc dùng mẫu 14 cột có sẵn khung in ngang chuẩn OCR của ScoreHub để in ra viết điểm và chụp lại dễ dàng.",
              },
              {
                n: "02",
                icon: ScanLine,
                title: "Chạy AI nhập điểm & đối chiếu",
                text: "Đẩy ảnh chụp bảng điểm (1 mặt hoặc 2 mặt). Hệ thống tự căn thẳng, đọc từng ô và tô màu xanh – vàng – đỏ kèm nút gợi ý “Ảnh: ...”.",
              },
              {
                n: "03",
                icon: FileCheck2,
                title: "Xác minh, xem biểu đồ & xuất Excel",
                text: "Kiểm tra nhanh bằng ảnh cắt từng hàng hoặc chế độ Song song, xem phổ điểm thông minh và xuất 1 file Excel đẹp hoàn chỉnh.",
              },
            ].map((s) => (
              <div className="lp-step" key={s.n}>
                <div className="lp-step-top">
                  <span>{s.n}</span>
                  <div className="lp-step-icon">
                    <s.icon size={22} strokeWidth={1.6} />
                  </div>
                </div>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* SECTION 7: FAQ */}
        <section className="lp-faq" id="cau-hoi">
          <div>
            <span className="lp-section-label">
              <span /> GIẢI ĐÁP NHANH
            </span>
            <h2>
              Câu hỏi
              <br />
              <em>thường gặp.</em>
            </h2>
            <p>
              Mọi điều giáo viên và nhà trường cần biết trước khi triển khai
              ScoreHub.
            </p>
          </div>
          <div className="lp-faq-list">
            {[
              [
                "ScoreHub hỗ trợ những mẫu bảng điểm nào?",
                "Hệ thống hỗ trợ linh hoạt bảng điểm THPT (Học kỳ 11 cột, Cả năm 14 cột), bảng điểm Đại học (9 cột tách Họ lót / Tên) và cho phép tải sẵn file Excel mẫu 14 cột đã cài khổ in ngang A4 & viền đen chuẩn OCR.",
              ],
              [
                "Nếu bảng điểm giấy có thêm cột hoặc thêm học sinh chưa có trên Excel thì sao?",
                "ScoreHub tự động phát hiện và hiện dải gợi ý bổ sung cột/hàng ngay trên đầu bảng. Chỉ cần bấm Chấp nhận, học sinh mới được chèn vào đúng vị trí STT kèm đầy đủ tên, ngày sinh và điểm số.",
              ],
              [
                "Độ chính xác nhận diện chữ viết tay như thế nào?",
                "AI OCR xử lý nhanh trên máy chủ, đánh dấu rõ 3 màu: Xanh (khớp tin cậy cao), Vàng (cần xem lại), Đỏ (lệch dữ liệu kèm nút gợi ý “Ảnh: ...”). Mọi ô đều có ảnh bằng chứng cắt sát hàng để giáo viên quyết định cuối cùng.",
              ],
              [
                "File Xuất Excel sau khi kiểm duyệt có dùng nộp trực tiếp được không?",
                "Có. Chức năng Xuất Excel xuất ra 1 sheet bảng điểm điện tử duy nhất đã định dạng đẹp (viền, cỡ chữ, căn lề, điểm số dạng số, khổ in ngang) để bạn lưu trữ hoặc nộp ngay.",
              ],
            ].map(([q, a]) => (
              <details key={q}>
                <summary>
                  {q}
                  <span>
                    <ChevronDown size={18} />
                  </span>
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* CTA */}
        <section className="lp-cta">
          <span className="lp-section-label">
            <span /> BỚT THAO TÁC. THÊM THỜI GIAN.
          </span>
          <h2>
            Để mỗi con điểm
            <br />
            đều <em>thật an tâm.</em>
          </h2>
          <Link className="lp-button lp-button-dark" to="/register">
            Bắt đầu với ScoreHub <ArrowUpRight size={20} />
          </Link>
          <span>
            Không gian đối chiếu AI của bạn chỉ cách một cú nhấp chuột.
          </span>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-footer-top">
          <div>
            <Brand variant="light" />
            <p>
              Nền tảng ứng dụng AI nhận diện, đối chiếu bảng điểm và phân tích
              phổ điểm thông minh.
            </p>
          </div>
          <div>
            <span>TÍNH NĂNG</span>
            <a href="#ung-dung-ai">Ứng dụng trí tuệ nhân tạo</a>
            <a href="#nhan-dien-diem">Nhận diện điểm số</a>
            <a href="#bieu-do-thong-minh">Biểu đồ thông minh</a>
          </div>
          <div>
            <span>HƯỚNG DẪN</span>
            <a href="#cach-su-dung">Quy trình 3 bước</a>
            <a href="#rieng-tu">Quyền riêng tư</a>
            <a href="#cau-hoi">Câu hỏi thường gặp</a>
          </div>
          <Link className="lp-button lp-button-green" to="/login">
            Vào không gian làm việc <ArrowUpRight size={17} />
          </Link>
        </div>
        <div className="lp-footer-bottom">
          <span>© {new Date().getFullYear()} ScoreHub · VN-HandScoreOCR</span>
          <span>Thiết kế cho sự chính xác trong giáo dục.</span>
          <a href="#">
            Tiếng Việt <ChevronDown size={13} />
          </a>
        </div>
      </footer>
    </div>
  );
}
