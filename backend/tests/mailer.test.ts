import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import {
  buildAlertEmailHtml,
  buildStudentExcelBuffer,
  defaultAlertMessage,
  formatSmtpError,
  normalizeAppPassword,
  safeAttachmentFilename,
  setSmtpTransporterFactory,
  verifyAndTestGoogleSmtp,
  type ClassReportMeta,
  type StudentReportInput,
} from "../src/mailer";

const sampleClass: ClassReportMeta = {
  id: "cls-1",
  name: "Lớp 6/5",
  subject: "Toán",
  term: "Học kỳ I",
  columns: [
    { key: "tx1", label: "ĐĐGtx 1" },
    { key: "gk", label: "ĐĐGgk" },
    { key: "ck", label: "ĐĐGck" },
  ],
};

const sampleStudent: StudentReportInput = {
  id: "stu-1",
  externalId: "4861145291",
  name: "Nguyễn Hà Khánh An",
  homeroom: "6/5",
  birthDate: "25/08/2015",
  email: "phuhuynh@gmail.com",
  phone: "0905123456",
  scores: [
    { columnKey: "tx1", label: "ĐĐGtx 1", fullLabel: "Điểm thường xuyên 1", raw: "8.5", numeric: 8.5 },
    { columnKey: "gk", label: "ĐĐGgk", fullLabel: "Điểm giữa kỳ", raw: "3.5", numeric: 3.5 },
    { columnKey: "ck", label: "ĐĐGck", fullLabel: "Điểm cuối kỳ", raw: "6.0", numeric: 6.0 },
  ],
};

test("mailer builds valid per-student Excel workbook highlighting scores below 5", async () => {
  const buf = await buildStudentExcelBuffer(sampleClass, sampleStudent, "Cần ôn tập lại chương 2.");
  assert.ok(buf.length > 500);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const sheet = wb.getWorksheet("Phiếu báo điểm");
  assert.ok(sheet);
  assert.match(String(sheet.getCell("A1").value), /LỚP 6\/5/);
  assert.equal(sheet.getCell("B4").value, "Nguyễn Hà Khánh An");
  assert.equal(sheet.getCell("D4").value, "4861145291");
  // Row 10 is ĐĐGgk = 3.5 (< 5)
  assert.equal(sheet.getCell("B10").value, "Điểm giữa kỳ");
  assert.equal(sheet.getCell("C10").value, 3.5);
  assert.equal(sheet.getCell("D10").value, "Cần cải thiện (< 5)");
  // Summary row (row 12): average of 8.5, 3.5, 6.0 = 6
  assert.equal(sheet.getCell("C12").value, 6);
  assert.match(String(sheet.getCell("D12").value), /1 cột dưới 5/);
});

test("mailer renders responsive HTML alert email and normalizes Google App Passwords", () => {
  assert.equal(normalizeAppPassword("abcd efgh ijkl mnop"), "abcdefghijklmnop");
  assert.equal(safeAttachmentFilename(sampleStudent), "Bang_diem_4861145291_nguyen_ha_khanh_an.xlsx");
  assert.match(formatSmtpError(new Error("535-5.7.8 Username and Password not accepted")), /App Password/);

  const { html, renderedMessage } = buildAlertEmailHtml(sampleClass, sampleStudent, {
    message: defaultAlertMessage(),
    senderName: "Cô Lê Thị Phương",
    focusColumnKey: "gk",
    attachExcel: true,
  });
  assert.match(renderedMessage, /Nguyễn Hà Khánh An/);
  assert.match(renderedMessage, /Điểm giữa kỳ \(3,5\)/);
  assert.doesNotMatch(renderedMessage, /lớp Lớp/);
  assert.match(html, /#dc4059/);
  assert.match(html, /Bang_diem_4861145291_nguyen_ha_khanh_an\.xlsx/);
});

test("verifyAndTestGoogleSmtp verifies credentials and sends test message via transporter", async () => {
  const sent: any[] = [];
  let verified = false;
  setSmtpTransporterFactory(() => ({
    verify: async () => { verified = true; return true; },
    sendMail: async (msg: any) => { sent.push(msg); return { messageId: "test-1" }; },
    close: () => {},
  } as any));
  try {
    const res = await verifyAndTestGoogleSmtp({
      email: "teacher@gmail.com",
      appPassword: "aaaa bbbb cccc dddd",
      senderName: "Cô Phương",
    });
    assert.equal(verified, true);
    assert.equal(res.ok, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "teacher@gmail.com");
  } finally {
    setSmtpTransporterFactory(null);
  }
});
