import ExcelJS from "exceljs";
import nodemailer, { type Transporter } from "nodemailer";
import { fold } from "./domain";
import type { ClassColumnDef } from "./models";

export interface StudentScoreRow {
  columnKey: string;
  label: string;
  fullLabel: string;
  raw: string;
  numeric: number | null;
}

export interface StudentReportInput {
  id: string;
  externalId: string;
  name: string;
  homeroom: string;
  birthDate?: string;
  email: string;
  phone?: string;
  scores: StudentScoreRow[];
}

export interface ClassReportMeta {
  id: string;
  name: string;
  description?: string;
  subject?: string;
  term?: string;
  columns: ClassColumnDef[];
}

export interface SmtpCredentials {
  email: string;
  appPassword: string;
  senderName?: string;
}

export function normalizeAppPassword(raw: string) {
  return raw.replace(/\s+/g, "").trim();
}

export function extractStudentEmail(
  extraFields?: Record<string, string | number | null>,
) {
  if (!extraFields) return "";
  if (extraFields.Email) return String(extraFields.Email).trim();
  const hit = Object.entries(extraFields).find(([k]) => /e-?mail/i.test(k));
  return hit?.[1] ? String(hit[1]).trim() : "";
}

export function extractStudentPhone(
  extraFields?: Record<string, string | number | null>,
) {
  if (!extraFields) return "";
  if (extraFields["SĐT"]) return String(extraFields["SĐT"]).trim();
  const hit = Object.entries(extraFields).find(([k]) =>
    /sđt|điện thoại|phone|mobile/i.test(k),
  );
  return hit?.[1] ? String(hit[1]).trim() : "";
}

export function friendlyColumnLabel(label: string) {
  const key = label.toLowerCase().replace(/\s+/g, "");
  const frequent = key.match(/^đđgtx(\d+)$/);
  if (frequent) return `Điểm thường xuyên ${frequent[1]}`;
  if (key === "đđgtx") return "Điểm thường xuyên";
  const component = key.match(/^điểmtp(\d+)$/);
  if (component) return `Điểm thành phần ${component[1]}`;
  const names: Record<string, string> = {
    đđggk: "Điểm giữa kỳ",
    đđgck: "Điểm cuối kỳ",
    đtbmhk: "Điểm TB môn học kỳ",
    đtbmhki: "Điểm TB môn học kỳ I",
    đtbmhkii: "Điểm TB môn học kỳ II",
    đtbmcn: "Điểm TB môn cả năm",
  };
  if (key.startsWith("điểmthikếtthúc")) return "Điểm thi kết thúc";
  return names[key] ?? label;
}

export function parseNumericScore(raw: string | null | undefined): number | null {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 && n <= 10 ? n : null;
}

export function isLowAlertGrade(raw: string | null | undefined): boolean {
  const num = parseNumericScore(raw);
  if (num !== null) return num < 5;
  return String(raw ?? "").trim().toUpperCase() === "CĐ";
}

export function formatScoreVi(n: number) {
  return n.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
}

export function safeAttachmentFilename(student: Pick<StudentReportInput, "externalId" | "name">) {
  const slug = fold(student.name || student.externalId || "hoc-sinh")
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  const code = String(student.externalId || "HS")
    .replace(/[^a-zA-Z0-9_-]+/g, "")
    .slice(0, 20);
  return `Bang_diem_${code}${slug ? `_${slug}` : ""}.xlsx`;
}

export function formatSmtpError(err: unknown): string {
  const msg = String((err as Error)?.message || err || "");
  if (
    /535|534|Invalid login|Username and Password not accepted|Application-specific password|BadCredentials/i.test(
      msg,
    )
  ) {
    return "Email hoặc Google App Password chưa đúng. Vui lòng bật Xác minh 2 bước và lấy mã App Password 16 ký tự tại myaccount.google.com/apppasswords.";
  }
  if (/EAUTH|authentication/i.test(msg)) {
    return "Xác thực Google SMTP thất bại. Kiểm tra lại Email và App Password 16 ký tự.";
  }
  if (/ETIMEDOUT|ECONNREFUSED|ENOTFOUND|ECONNRESET|socket/i.test(msg)) {
    return "Không kết nối được tới máy chủ smtp.gmail.com (cổng 465). Kiểm tra kết nối Internet hoặc tường lửa.";
  }
  if (/550|553|Recipient|Invalid recipient|No recipients/i.test(msg)) {
    return "Địa chỉ email người nhận không hợp lệ hoặc không tồn tại.";
  }
  if (/421|454|Daily user sending|quota|limit/i.test(msg)) {
    return "Tài khoản Gmail đang chạm giới hạn gửi tạm thời. Vui lòng thử lại sau ít phút.";
  }
  return msg || "Gửi email thất bại. Vui lòng kiểm tra cấu hình SMTP.";
}

export function interpolateTemplate(
  template: string,
  vars: Record<string, string>,
) {
  return template.replace(/\{([a-z0-9_]+)\}/gi, (match, key) => {
    const k = String(key).toLowerCase();
    return Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : match;
  });
}

function escapeHtml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function cleanSubjectName(cls: Pick<ClassReportMeta, "subject">) {
  const s = (cls.subject || "").trim();
  if (!s || /^tài liệu tải lên$/i.test(s)) return "";
  return s;
}

export function formatClassLabel(name: string) {
  const n = (name || "").trim();
  if (!n) return "";
  return /^lớp\b/i.test(n) ? n : `lớp ${n}`;
}

export function defaultAlertSubject(
  cls: ClassReportMeta,
  student: StudentReportInput,
  focusColumnLabel?: string,
) {
  const subj = cleanSubjectName(cls);
  const subjectPart = subj ? ` môn ${subj}` : "";
  const colPart = focusColumnLabel ? ` (${focusColumnLabel})` : "";
  return `[Thông báo học tập] Bảng điểm${subjectPart}${colPart} - ${cls.name} · ${student.name || student.externalId}`;
}

export function defaultAlertMessage() {
  return [
    "Kính gửi phụ huynh và em {ten_hoc_sinh},",
    "",
    "Giáo viên phụ trách xin gửi thông báo bảng điểm học tập {mon_va_lop}.",
    "Hiện tại em có điểm dưới ngưỡng 5 ở các mục: {cac_cot_duoi_5}. Gia đình và em vui lòng xem chi tiết toàn bộ bảng điểm bên dưới cùng tệp Excel đính kèm để kịp thời ôn tập và cải thiện trong thời gian tới.",
    "",
    "Trân trọng,",
  ].join("\n");
}

export async function buildStudentExcelBuffer(
  cls: ClassReportMeta,
  student: StudentReportInput,
  teacherNote?: string,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "ScoreHub";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Phiếu báo điểm", {
    views: [{ showGridLines: true }],
    pageSetup: {
      paperSize: 9,
      orientation: "portrait",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
  });

  sheet.columns = [
    { key: "stt", width: 8 },
    { key: "col", width: 32 },
    { key: "score", width: 16 },
    { key: "note", width: 28 },
  ];

  // Row 1: Title Banner
  sheet.mergeCells("A1:D1");
  const titleCell = sheet.getCell("A1");
  titleCell.value = `PHIẾU BÁO ĐIỂM HỌC SINH — ${cls.name.toUpperCase()}`;
  titleCell.font = { name: "Segoe UI", size: 14, bold: true, color: { argb: "FFFFFFFF" } };
  titleCell.alignment = { vertical: "middle", horizontal: "center" };
  titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0D4A3E" } };
  sheet.getRow(1).height = 34;

  // Row 2: Subtitle
  sheet.mergeCells("A2:D2");
  const metaParts = [
    cls.subject ? `Môn: ${cls.subject}` : null,
    cls.term ? `Học kỳ: ${cls.term}` : null,
    `Ngày xuất: ${new Date().toLocaleDateString("vi-VN")}`,
  ].filter(Boolean);
  const subCell = sheet.getCell("A2");
  subCell.value = metaParts.join("   ·   ");
  subCell.font = { name: "Segoe UI", size: 10, italic: true, color: { argb: "FF374151" } };
  subCell.alignment = { vertical: "middle", horizontal: "center" };
  subCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDF8F4" } };
  sheet.getRow(2).height = 22;

  // Blank spacer
  sheet.getRow(3).height = 8;

  // Student info rows (rows 4..7)
  const infoRows: Array<[string, string, string, string]> = [
    ["Họ và tên:", student.name || "—", "Mã học sinh:", student.externalId || "—"],
    ["Lớp:", student.homeroom || cls.name, "Ngày sinh:", student.birthDate || "—"],
    ["Email:", student.email || "—", "Số điện thoại:", student.phone || "—"],
  ];
  infoRows.forEach((pair, idx) => {
    const r = sheet.getRow(4 + idx);
    r.height = 21;
    r.getCell(1).value = pair[0];
    r.getCell(1).font = { name: "Segoe UI", size: 10, bold: true, color: { argb: "FF4B5563" } };
    r.getCell(2).value = pair[1];
    r.getCell(2).font = { name: "Segoe UI", size: 10, bold: idx === 0, color: { argb: "FF111827" } };
    r.getCell(3).value = pair[2];
    r.getCell(3).font = { name: "Segoe UI", size: 10, bold: true, color: { argb: "FF4B5563" } };
    r.getCell(4).value = pair[3];
    r.getCell(4).font = { name: "Segoe UI", size: 10, color: { argb: "FF111827" } };
    for (let c = 1; c <= 4; c++) {
      r.getCell(c).alignment = { vertical: "middle", horizontal: "left" };
      r.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF9FAFB" } };
      r.getCell(c).border = {
        top: { style: "thin", color: { argb: "FFE5E7EB" } },
        bottom: { style: "thin", color: { argb: "FFE5E7EB" } },
        left: { style: "thin", color: { argb: "FFE5E7EB" } },
        right: { style: "thin", color: { argb: "FFE5E7EB" } },
      };
    }
  });

  sheet.getRow(7).height = 10;

  // Table header (row 8)
  const headerRow = sheet.getRow(8);
  headerRow.height = 26;
  ["STT", "Cột điểm", "Điểm số", "Đánh giá"].forEach((label, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = label;
    cell.font = { name: "Segoe UI", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A5F" } };
    cell.alignment = { vertical: "middle", horizontal: i === 1 ? "left" : "center" };
    cell.border = {
      top: { style: "thin", color: { argb: "FF1E3A5F" } },
      bottom: { style: "thin", color: { argb: "FF1E3A5F" } },
      left: { style: "thin", color: { argb: "FF334155" } },
      right: { style: "thin", color: { argb: "FF334155" } },
    };
  });

  let lowCount = 0;
  const numericScores: number[] = [];
  student.scores.forEach((sc, idx) => {
    const row = sheet.getRow(9 + idx);
    row.height = 23;
    const upperRaw = String(sc.raw ?? "").trim().toUpperCase();
    const isLetterFail = upperRaw === "CĐ";
    const isLetterPass = upperRaw === "Đ";
    const isLow = (sc.numeric !== null && sc.numeric < 5) || isLetterFail;
    const isMid = sc.numeric !== null && sc.numeric >= 5 && sc.numeric < 8;
    const isHigh = (sc.numeric !== null && sc.numeric >= 8) || isLetterPass;
    if (isLow) lowCount++;
    if (sc.numeric !== null) numericScores.push(sc.numeric);

    const statusText = isLetterFail
      ? "Chưa đạt (CĐ) · Cần cải thiện"
      : isLetterPass
        ? "Đạt (Đ)"
        : isLow
          ? "Cần cải thiện (< 5)"
          : isMid
            ? "Đạt (5 – < 8)"
            : isHigh
              ? "Tốt (≥ 8)"
              : sc.raw
                ? sc.raw
                : "Chưa có điểm";

    row.getCell(1).value = idx + 1;
    row.getCell(2).value = sc.fullLabel;
    row.getCell(3).value = sc.numeric !== null ? sc.numeric : sc.raw || "—";
    row.getCell(4).value = statusText;

    const fillArgb = isLow
      ? "FFFFF1F3"
      : isMid
        ? "FFFFF8EB"
        : isHigh
          ? "FFEDF8F4"
          : "FFFFFFFF";
    const textArgb = isLow
      ? "FFDC4059"
      : isMid
        ? "FFA66709"
        : isHigh
          ? "FF087B63"
          : "FF6B7280";

    for (let c = 1; c <= 4; c++) {
      const cell = row.getCell(c);
      cell.alignment = {
        vertical: "middle",
        horizontal: c === 2 ? "left" : "center",
      };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fillArgb } };
      cell.font = {
        name: "Segoe UI",
        size: 10,
        bold: (c === 3 || c === 4) && isLow,
        color: { argb: c >= 3 ? textArgb : "FF111827" },
      };
      if (c === 3 && sc.numeric !== null) {
        cell.numFmt = "0.##";
      }
      cell.border = {
        top: { style: "thin", color: { argb: "FFE5E7EB" } },
        bottom: { style: "thin", color: { argb: "FFE5E7EB" } },
        left: { style: "thin", color: { argb: "FFE5E7EB" } },
        right: { style: "thin", color: { argb: "FFE5E7EB" } },
      };
    }
  });

  // Summary row
  const sumIdx = 9 + student.scores.length;
  const sumRow = sheet.getRow(sumIdx);
  sumRow.height = 24;
  sheet.mergeCells(`A${sumIdx}:B${sumIdx}`);
  const avg = numericScores.length
    ? numericScores.reduce((a, b) => a + b, 0) / numericScores.length
    : null;
  sumRow.getCell(1).value = `Tổng kết (${numericScores.length}/${student.scores.length} cột đã có điểm)`;
  sumRow.getCell(3).value = avg !== null ? Number(avg.toFixed(2)) : "—";
  sumRow.getCell(4).value = lowCount > 0 ? `${lowCount} cột dưới 5 điểm` : "Không có cột dưới 5";
  for (let c = 1; c <= 4; c++) {
    const cell = sumRow.getCell(c);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
    cell.font = {
      name: "Segoe UI",
      size: 10,
      bold: true,
      color: { argb: c === 4 && lowCount > 0 ? "FFDC4059" : "FF111827" },
    };
    cell.alignment = { vertical: "middle", horizontal: c === 1 ? "left" : "center" };
    if (c === 3 && avg !== null) cell.numFmt = "0.##";
    cell.border = {
      top: { style: "medium", color: { argb: "FFCBD5E1" } },
      bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
      left: { style: "thin", color: { argb: "FFE5E7EB" } },
      right: { style: "thin", color: { argb: "FFE5E7EB" } },
    };
  }

  if (teacherNote && teacherNote.trim()) {
    const noteStart = sumIdx + 2;
    sheet.mergeCells(`A${noteStart}:D${noteStart}`);
    const lbl = sheet.getCell(`A${noteStart}`);
    lbl.value = "Lời nhắn của giáo viên:";
    lbl.font = { name: "Segoe UI", size: 10, bold: true, color: { argb: "FF0D4A3E" } };
    sheet.mergeCells(`A${noteStart + 1}:D${noteStart + 3}`);
    const body = sheet.getCell(`A${noteStart + 1}`);
    body.value = teacherNote.trim();
    body.font = { name: "Segoe UI", size: 10, color: { argb: "FF1F2937" } };
    body.alignment = { vertical: "top", horizontal: "left", wrapText: true };
  }

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}

export function buildAlertEmailHtml(
  cls: ClassReportMeta,
  student: StudentReportInput,
  options: {
    message: string;
    senderName: string;
    focusColumnKey?: string;
    attachExcel?: boolean;
  },
) {
  const lowScores = student.scores.filter(
    (s) =>
      (s.numeric !== null && s.numeric < 5) ||
      String(s.raw ?? "").trim().toUpperCase() === "CĐ",
  );
  const focusScore =
    (options.focusColumnKey &&
      student.scores.find((s) => s.columnKey === options.focusColumnKey)) ||
    lowScores[0] ||
    student.scores[0];

  const lowSummary = lowScores.length
    ? lowScores
        .map(
          (s) =>
            `${s.fullLabel} (${s.numeric !== null ? formatScoreVi(s.numeric) : s.raw})`,
        )
        .join(", ")
    : focusScore
      ? `${focusScore.fullLabel} (${focusScore.numeric !== null ? formatScoreVi(focusScore.numeric) : focusScore.raw || "—"})`
      : "chưa có";
  const subj = cleanSubjectName(cls);
  const lopRaw = student.homeroom || cls.name;
  const monVaLop = [subj ? `môn ${subj}` : "", formatClassLabel(lopRaw)]
    .filter(Boolean)
    .join(" của ");

  const vars: Record<string, string> = {
    ten_hoc_sinh: student.name || student.externalId,
    ma_hoc_sinh: student.externalId || "—",
    lop: lopRaw,
    mon_hoc: subj || cls.name,
    mon_va_lop: monVaLop || cls.name,
    hoc_ky: cls.term || "",
    cot_diem: focusScore?.fullLabel || "bài kiểm tra",
    diem:
      focusScore?.numeric !== null && focusScore?.numeric !== undefined
        ? formatScoreVi(focusScore.numeric)
        : focusScore?.raw || "—",
    cac_cot_duoi_5: lowSummary,
  };

  const renderedMessage = interpolateTemplate(options.message, vars);
  const paragraphs = renderedMessage
    .split(/\r?\n/)
    .map((line) =>
      line.trim()
        ? `<p style="margin:0 0 10px 0;color:#1f2937;font-size:14px;line-height:1.65;">${escapeHtml(line)}</p>`
        : `<div style="height:6px;"></div>`,
    )
    .join("");

  const lowBadgesHtml = lowScores
    .map(
      (s) => `
      <span style="display:inline-block;margin:4px 6px 4px 0;padding:6px 12px;border-radius:999px;background:#fff1f3;border:1px solid #fecdd3;color:#dc4059;font-size:13px;font-weight:700;">
        ${escapeHtml(s.fullLabel)}: ${s.numeric !== null ? `${formatScoreVi(s.numeric)} điểm` : escapeHtml(s.raw)}
      </span>`,
    )
    .join("");

  const rowsHtml = student.scores
    .map((sc) => {
      const upperRaw = String(sc.raw ?? "").trim().toUpperCase();
      const isLetterFail = upperRaw === "CĐ";
      const isLetterPass = upperRaw === "Đ";
      const isLow = (sc.numeric !== null && sc.numeric < 5) || isLetterFail;
      const isMid = sc.numeric !== null && sc.numeric >= 5 && sc.numeric < 8;
      const isHigh = (sc.numeric !== null && sc.numeric >= 8) || isLetterPass;
      const rowBg = isLow ? "#fff5f6" : "#ffffff";
      const pillBg = isLow
        ? "#ffe4e8"
        : isMid
          ? "#fef3c7"
          : isHigh
            ? "#d1fae5"
            : "#f3f4f6";
      const pillColor = isLow
        ? "#dc4059"
        : isMid
          ? "#a66709"
          : isHigh
            ? "#087b63"
            : "#6b7280";
      const scoreDisplay =
        sc.numeric !== null ? formatScoreVi(sc.numeric) : sc.raw || "—";
      const statusLabel = isLetterFail
        ? "Chưa đạt (CĐ) · Cần cải thiện"
        : isLetterPass
          ? "Đạt (Đ)"
          : isLow
            ? "Dưới 5 · Cần cải thiện"
            : isMid
              ? "Đạt (5 – < 8)"
              : isHigh
                ? "Tốt (≥ 8)"
                : "Chưa có điểm";
      return `
        <tr style="background:${rowBg};">
          <td style="padding:10px 12px;border-bottom:1px solid #eef0f3;font-size:13px;color:#111827;font-weight:${isLow ? "700" : "500"};">
            ${escapeHtml(sc.fullLabel)}
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #eef0f3;text-align:center;font-size:14px;font-weight:700;color:${pillColor};">
            ${escapeHtml(scoreDisplay)}
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #eef0f3;text-align:right;">
            <span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${pillBg};color:${pillColor};font-size:12px;font-weight:600;">
              ${escapeHtml(statusLabel)}
            </span>
          </td>
        </tr>`;
    })
    .join("");

  const fileName = safeAttachmentFilename(student);
  const attachmentBox = options.attachExcel
    ? `
      <div style="margin-top:18px;padding:12px 14px;border-radius:10px;background:#edf8f4;border:1px solid #bfe6d9;font-size:13px;color:#0d4a3e;">
        <strong>Tệp Excel đính kèm:</strong> <code>${escapeHtml(fileName)}</code><br/>
        <span style="color:#2b5d50;font-size:12px;">Quý phụ huynh và học sinh có thể mở tệp đính kèm để lưu trữ phiếu báo điểm chi tiết.</span>
      </div>`
    : "";

  const html = `<!doctype html>
<html lang="vi">
<body style="margin:0;padding:24px 12px;background:#f4f6f8;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;box-shadow:0 8px 24px rgba(15,23,42,0.06);">
    <tr>
      <td style="padding:24px 28px;background:linear-gradient(135deg,#0d4a3e 0%,#087b63 100%);color:#ffffff;">
        <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.85;font-weight:700;">SCOREHUB · THÔNG BÁO KẾT QUẢ HỌC TẬP</div>
        <h1 style="margin:8px 0 4px 0;font-size:21px;line-height:1.3;font-weight:700;color:#ffffff;">Phiếu báo điểm cá nhân</h1>
        <div style="font-size:13px;opacity:0.92;">${escapeHtml(cls.name)}${cls.subject ? ` · Môn ${escapeHtml(cls.subject)}` : ""}${cls.term ? ` · ${escapeHtml(cls.term)}` : ""}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px 28px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:18px;background:#f8fafc;border:1px solid #e5e7eb;border-radius:12px;">
          <tr>
            <td style="padding:14px 16px;font-size:13px;color:#374151;line-height:1.7;">
              <div><strong style="color:#111827;">Học sinh:</strong> ${escapeHtml(student.name || student.externalId)}</div>
              <div><strong style="color:#111827;">Mã học sinh:</strong> ${escapeHtml(student.externalId)} ${student.homeroom ? ` · <strong style="color:#111827;">Lớp:</strong> ${escapeHtml(student.homeroom)}` : ""}</div>
              ${student.birthDate ? `<div><strong style="color:#111827;">Ngày sinh:</strong> ${escapeHtml(student.birthDate)}</div>` : ""}
            </td>
          </tr>
        </table>

        ${paragraphs}

        ${
          lowScores.length
            ? `<div style="margin:18px 0;padding:14px 16px;border-radius:12px;background:#fff8f9;border:1px solid #fecdd3;">
                <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#dc4059;margin-bottom:6px;">
                  Cần lưu ý (${lowScores.length} cột điểm dưới 5)
                </div>
                <div>${lowBadgesHtml}</div>
              </div>`
            : ""
        }

        <div style="margin-top:20px;">
          <div style="font-size:13px;font-weight:700;color:#111827;margin-bottom:8px;">Bảng điểm chi tiết của học sinh</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;">
            <thead>
              <tr style="background:#f3f6f4;">
                <th style="padding:10px 12px;text-align:left;font-size:12px;color:#4b5563;text-transform:uppercase;letter-spacing:0.03em;border-bottom:1px solid #e5e7eb;">Cột điểm</th>
                <th style="padding:10px 12px;text-align:center;font-size:12px;color:#4b5563;text-transform:uppercase;letter-spacing:0.03em;border-bottom:1px solid #e5e7eb;">Điểm</th>
                <th style="padding:10px 12px;text-align:right;font-size:12px;color:#4b5563;text-transform:uppercase;letter-spacing:0.03em;border-bottom:1px solid #e5e7eb;">Mức đánh giá</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>

        ${attachmentBox}

        <div style="margin-top:24px;padding-top:16px;border-top:1px solid #eef0f3;font-size:13px;color:#4b5563;">
          <strong style="color:#111827;">${escapeHtml(options.senderName)}</strong><br/>
          <span style="font-size:12px;color:#6b7280;">Email được gửi tự động từ hệ thống quản lý bảng điểm ScoreHub.</span>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { html, renderedMessage, vars };
}

export function createGoogleSmtpTransporter(creds: SmtpCredentials): Transporter {
  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: {
      user: creds.email.trim(),
      pass: normalizeAppPassword(creds.appPassword),
    },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  });
}

let customTransporterFactory:
  | ((creds: SmtpCredentials) => Transporter)
  | null = null;

/** Test hook so automated tests can mock SMTP delivery without contacting Gmail. */
export function setSmtpTransporterFactory(
  factory: ((creds: SmtpCredentials) => Transporter) | null,
) {
  customTransporterFactory = factory;
}

export function getTransporter(creds: SmtpCredentials): Transporter {
  return customTransporterFactory
    ? customTransporterFactory(creds)
    : createGoogleSmtpTransporter(creds);
}

export async function verifyAndTestGoogleSmtp(creds: SmtpCredentials) {
  const transporter = getTransporter(creds);
  try {
    await transporter.verify();
    const sender = creds.senderName?.trim() || "ScoreHub";
    await transporter.sendMail({
      from: `"${sender.replace(/"/g, "")}" <${creds.email.trim()}>`,
      to: creds.email.trim(),
      subject: "[ScoreHub] Kiểm tra kết nối Google SMTP thành công",
      text: "Xin chúc mừng! Cấu hình Google SMTP (App Password) trên ScoreHub của bạn đã hoạt động bình thường. Bạn có thể gửi email thông báo bảng điểm cho học sinh dưới 5 điểm ngay bây giờ.",
      html: `<div style="font-family:'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:14px;">
        <div style="font-size:12px;font-weight:700;color:#087b63;letter-spacing:0.06em;">SCOREHUB · GOOGLE SMTP</div>
        <h2 style="margin:8px 0 10px 0;color:#111827;">Kết nối Google SMTP thành công!</h2>
        <p style="margin:0;color:#374151;font-size:14px;line-height:1.6;">
          Tài khoản <strong>${escapeHtml(creds.email.trim())}</strong> đã kết nối thành công tới <code>smtp.gmail.com</code>.
          Bạn đã có thể gửi phiếu báo điểm kèm file Excel cho các học sinh dưới 5 điểm trực tiếp từ ScoreHub.
        </p>
      </div>`,
    });
    return {
      ok: true,
      message: `Kết nối Google SMTP thành công! Đã gửi thư kiểm tra tới ${creds.email.trim()}.`,
    };
  } catch (err) {
    throw new Error(formatSmtpError(err));
  } finally {
    if (typeof transporter.close === "function") transporter.close();
  }
}

