import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ExcelJS from "exceljs";
let module: any,
  server: any,
  base: string,
  reportResults: string,
  db: any,
  cookieA = "",
  cookieB = "",
  classId = "",
  cellId = "",
  pageId = "",
  assetId = "",
  revisionId = "",
  batch: any;
before(async () => {
  const folder = path.resolve("storage/tests", String(Date.now()));
  mkdirSync(folder, { recursive: true });
  reportResults = path.join(folder, "ocr-results");
  process.env.SCOREHUB_OCR_RESULTS_DIR = reportResults;
  process.env.SCOREHUB_MONGODB_URI = `mongodb://127.0.0.1:27017/scorehub_test_${Date.now()}`;
  module = await import(
    pathToFileURL(path.resolve("dist-server/index.mjs")).href
  );
  db = module.db;
  await db.$connect();
  server = module.app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  module?.worker.stop();
  module?.stopReportWorker();
  await db?.Class.db?.dropDatabase().catch(() => undefined);
  await db?.$disconnect();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});
async function request(
  url: string,
  body?: unknown,
  cookie = cookieA,
  method = body === undefined ? "GET" : "POST",
) {
  const response = await fetch(base + "/api" + url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { response, data: await response.json() };
}
test("sessions and account isolation", async () => {
  assert.equal((await request("/classes")).response.status, 401);
  for (const [email, username, password] of [
    ["a@scorehub.test", "usera", "1234"],
    ["b@scorehub.test", "userb", "test-password-123"],
  ]) {
    const r = await request(
      "/auth/register",
      { email, username, password },
      "",
    );
    assert.equal(r.response.status, 201);
    const cookie = r.response.headers.get("set-cookie")!.split(";")[0];
    if (email.startsWith("a")) {
      cookieA = cookie;
      await db.User.updateOne({ _id: r.data.id }, { $set: { role: "admin" } });
    }
    else cookieB = cookie;
    assert.ok(r.response.headers.get("set-cookie")!.includes("HttpOnly"));
    assert.ok(!r.data.passwordHash);
    assert.equal(r.data.username, username);
  }
  const me = await request("/auth/me");
  assert.equal(me.data.email, "a@scorehub.test");
  assert.equal(me.data.username, "usera");
  assert.equal(
    (
      await request(
        "/auth/login",
        { email: "a@scorehub.test", password: "1234" },
        "",
      )
    ).response.status,
    200,
  );
  assert.equal(
    (
      await request(
        "/auth/login",
        { email: "a@scorehub.test", password: "wrong-password" },
        "",
      )
    ).response.status,
    401,
  );
});
test("all real datasets import; scanned copies and repeated imports do not duplicate", async () => {
  const draft = await request("/imports/samples", {});
  assert.equal(draft.response.status, 200, draft.data.error);
  batch = draft.data;
  assert.ok(batch.images.length >= 41);
  assert.equal(batch.sheets.length, 20);
  assert.equal(
    batch.sheets.find(
      (s: any) => s.group === "BANGDIEM" && s.name === "HỌC PHẦN 1",
    ).rows[0].values.c8.value,
    "1.1",
  );
  const commit = await request(`/imports/${batch.id}/commit`, {
    sheets: batch.sheets,
    images: batch.images,
  });
  assert.equal(commit.response.status, 200, commit.data.error);
  const list = (await request("/classes")).data;
  assert.ok(list.length >= 20);
  assert.equal((await request("/classes", undefined, cookieB)).data.length, 0);
  classId = list.find(
    (c: any) => c.description === "DIEMMOI" && c.sheetName === "1",
  ).id;
  const detail = (await request(`/classes/${classId}`)).data;
  assert.equal(detail.students.length, 40);
  assert.equal(detail.pages.length, 1);
  assert.equal(detail.pages[0].variants.length, 2);
  assert.equal(
    detail.pages[0].variants.filter((v: any) => v.primary).length,
    1,
  );
  cellId = detail.students[0].cells[0].id;
  pageId = detail.pages[0].id;
  assetId = detail.pages[0].variants[0].asset.id;
  const again = (await request("/imports/samples", {})).data;
  assert.equal(
    (
      await request(`/imports/${again.id}/commit`, {
        sheets: again.sheets,
        images: again.images,
      })
    ).response.status,
    200,
  );
  assert.equal((await request("/classes")).data.length, list.length);
  assert.equal((await request(`/classes/${classId}`)).data.pages.length, 1);
  assert.equal(
    (
      await request(`/imports/${batch.id}/commit`, {
        sheets: batch.sheets,
        images: batch.images,
      })
    ).response.status,
    400,
  );
});
test("every evidence and data endpoint checks ownership", async () => {
  for (const url of [
    `/classes/${classId}`,
    `/files/${assetId}`,
    `/pages/${pageId}/observations`,
    `/cells/${cellId}/history`,
    `/imports/${batch.id}`,
  ])
    assert.equal(
      (await request(url, undefined, cookieB)).response.status,
      404,
      url,
    );
  assert.equal(
    (await request(`/classes/${classId}`, { name: "stolen" }, cookieB, "PATCH"))
      .response.status,
    404,
  );
  assert.equal(
    (await request(`/pages/${pageId}`, { label: "stolen" }, cookieB, "PATCH"))
      .response.status,
    404,
  );
  const cls = await db.Class.findById(classId).lean();
  const job = await db.Job.create({
    ownerId: cls.ownerId,
    classId,
    status: "completed",
    pageIdsJson: "[]",
    total: 0,
  });
  assert.equal(
    (await request(`/jobs/${job.id}`, undefined, cookieB)).response.status,
    404,
  );
});
test("review preserves discrepancy; newer OCR keeps old decision and requests review", async () => {
  const cell = await db.ScoreCell.findById(cellId).lean();
  const revision = await db.OcrRevision.create({
    cellId,
    pageId,
    assetId,
    rawText: "2,75",
    value: "2.75",
    confidence: 0.98,
    bboxJson: "{}",
  });
  revisionId = revision.id;
  const response = await request(`/cells/${cellId}/reviews`, {
    revisionId,
    confirmedValue: "2,750",
    finalGrade: cell.expectedValue,
    note: "Xác nhận khác Excel.",
  });
  assert.equal(response.response.status, 200, response.data.error);
  const getCell = async () =>
    (await request(`/classes/${classId}`)).data.students
      .flatMap((s: any) => s.cells)
      .find((c: any) => c.id === cellId);
  const reviewed = await getCell();
  assert.equal(reviewed.status, "mismatched");
  assert.equal(reviewed.review.confirmedValue, "2.75");
  assert.equal(reviewed.expectedValue, cell.expectedValue);
  await db.OcrRevision.create({
    cellId,
    pageId,
    assetId,
    rawText: "1",
    value: "1",
    confidence: 1,
    bboxJson: "{}",
  });
  const rerun = await getCell();
  assert.equal(rerun.stale, true);
  assert.equal(rerun.status, "review");
  assert.equal(rerun.finalGrade, cell.expectedValue);
  assert.equal(
    (
      await request(`/cells/${cellId}/reviews`, {
        revisionId,
        confirmedValue: "1",
        finalGrade: "1",
      })
    ).response.status,
    409,
  );
  assert.equal(
    (await request(`/cells/${cellId}/history`)).data.reviews.length,
    1,
  );
});
test("API keys are private and export contains comparison and history", async () => {
  const saved = await request(
    "/settings",
    { threshold: 0.95, geminiKey: "test-not-real-api-key" },
    cookieA,
    "PATCH",
  );
  assert.equal(saved.response.status, 200);
  assert.equal(saved.data.hasGeminiKey, true);
  assert.ok(!JSON.stringify(saved.data).includes("test-not-real"));
  assert.equal(
    (await request("/auth/me", undefined, cookieB)).data.hasGeminiKey,
    false,
  );
  const response = await fetch(base + `/api/classes/${classId}/export`, {
    headers: { cookie: cookieA },
  });
  assert.equal(response.status, 200);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(await response.arrayBuffer()) as any);
  assert.equal(book.worksheets.length, 2);
  assert.equal(book.worksheets[0].name, "Bảng điểm");
  assert.equal(book.worksheets[1].name, "Hướng dẫn");
  assert.equal(book.worksheets[0].rowCount, 48);
  assert.equal(book.worksheets[0].getCell("D2").text, "BẢNG ĐIỂM HỌC KỲ");
  assert.equal(book.worksheets[0].getCell("A6").text, "STT");
  assert.equal(book.worksheets[0].getCell("E6").text, "ĐĐGtx");
  assert.equal(book.worksheets[0].getCell("E8").value, 1);
  assert.equal(book.worksheets[0].getCell("I8").value, 5);
  assert.equal(book.worksheets[0].getCell("J6").text, "ĐĐGgk");
  assert.equal(book.worksheets[0].getCell("K6").text, "ĐĐGck");
  assert.equal(
    (await request(`/classes/${classId}/export`, undefined, cookieB)).response
      .status,
    404,
  );
});
test("image-only upload can attach to an existing class", async () => {
  const cls = (await request("/classes", { name: "Số hóa không Excel" })).data;
  const form = new FormData();
  form.append(
    "files",
    new Blob([readFileSync("data/BANGDIEM/form_1.1.jpg")], {
      type: "image/jpeg",
    }),
    "attachment.jpg",
  );
  const uploaded = await fetch(base + "/api/imports", {
    method: "POST",
    headers: { cookie: cookieA },
    body: form,
  });
  const draft = await uploaded.json();
  assert.equal(uploaded.status, 200, draft.error);
  const committed = await request(`/imports/${draft.id}/commit`, {
    sheets: draft.sheets,
    images: draft.images,
    targetClassId: cls.id,
  });
  assert.equal(committed.response.status, 200, committed.data.error);
  assert.deepEqual(committed.data.classIds, [cls.id]);
  const detail = (await request(`/classes/${cls.id}`)).data;
  assert.equal(detail.pages.length, 1);
  assert.equal(detail.workbookId, null);
});
test("interrupted queue resumes after the last committed page", async () => {
  const cls = await db.Class.findById(classId).lean();
  const count = await db.OcrRevision.countDocuments({ pageId });
  const job = await db.Job.create({
    ownerId: cls.ownerId,
    classId,
    status: "running",
    pageIdsJson: JSON.stringify([pageId, "missing-page"]),
    total: 2,
    completed: 1,
  });
  await module.recoverQueue();
  let current;
  for (let i = 0; i < 100; i++) {
    current = await db.Job.findById(job.id).lean();
    if (["completed", "partial", "failed"].includes(current.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(current.status, "partial");
  assert.equal(current.completed, 2);
  assert.equal(await db.OcrRevision.countDocuments({ pageId }), count);
});

test("runs one named PNG per selected photo with Excel and resumes a partial run", async () => {
  const previousFolder = path.join(reportResults, "v1");
  mkdirSync(previousFolder, { recursive: true });
  const previousReport = path.join(previousFolder, "form_1.1.png");
  writeFileSync(previousReport, "previous report");
  assert.equal(
    (await request("/ocr-reports/sources", undefined, "")).response.status,
    401,
  );
  const catalog = await request("/ocr-reports/sources");
  assert.equal(catalog.response.status, 200);
  const cases = [
    ["BANGDIEM", "form_1.1.jpg", "HỌC PHẦN 1"],
    ["BANGDIEM", "form_1.2.jpg", "HỌC PHẦN 1"],
    ["DIEMMOI", "ảnh scan 1.jpg", "1"],
    ["Ảnh test THPT", "ảnh test scan 6.jpg", "Bảng điểm 6"],
  ];
  const selections = cases.map(([group, filename, sheetName]) => {
    const source = catalog.data.find((entry: any) => entry.group === group);
    const image = source.images.find(
      (entry: any) => entry.name.normalize("NFC") === filename,
    );
    const workbook = source.workbooks.find(
      (entry: any) => entry.id === image.suggestedWorkbookId,
    );
    assert.equal(image.suggestedSheet, sheetName);
    assert.ok(workbook.sheets.includes(sheetName));
    if (group !== "DIEMMOI") assert.match(workbook.name, /đã check/);
    return { imageId: image.id, workbookId: workbook.id, sheetName };
  });
  const stale = [{ ...selections[0], sheetName: "Không tồn tại" }];
  assert.equal(
    (await request("/ocr-reports/runs", stale)).response.status,
    400,
  );
  const duplicate = [selections[0], selections[0]];
  assert.equal(
    (await request("/ocr-reports/runs", duplicate)).response.status,
    400,
  );
  assert.deepEqual(readdirSync(reportResults), ["v1"]);
  const started = await request("/ocr-reports/runs", selections);
  assert.equal(started.response.status, 202, started.data.error);
  assert.equal(started.data.version, 2);
  const route = "/ocr-reports/runs/" + started.data.id;
  assert.equal((await request(route, undefined, cookieB)).response.status, 404);

  async function finished(url: string) {
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      const run = (await request(url)).data;
      if (["completed", "partial", "failed"].includes(run.status)) return run;
      await wait(750);
    }
    assert.fail("Timed out waiting for the OCR report queue");
  }

  const result = await finished(route);
  assert.equal(result.status, "completed", JSON.stringify(result.items));
  assert.equal(result.version, 2);
  assert.equal(readFileSync(previousReport, "utf8"), "previous report");
  assert.equal(
    new Set(result.items.map((item: any) => item.assetId)).size,
    cases.length,
  );
  const outputFolder = path.join("storage", "test-samples", "ocr-reports");
  mkdirSync(outputFolder, { recursive: true });
  for (const [i, [, filename]] of cases.entries()) {
    const item = result.items[i];
    const expectedName = path.parse(filename).name + ".png";
    assert.equal(item.outputName, expectedName);
    assert.ok(
      !item.warnings.some((warning: string) =>
        warning.startsWith("Chưa xác định"),
      ),
      item.imageName,
    );
    const url = base + "/api/files/" + item.assetId + "?download=true";
    assert.equal(
      (await fetch(url, { headers: { cookie: cookieB } })).status,
      404,
    );
    const image = await fetch(url, { headers: { cookie: cookieA } });
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/png");
    const disposition = image.headers.get("content-disposition")!;
    assert.ok(
      disposition.includes(expectedName) ||
      disposition.includes(encodeURIComponent(expectedName)),
    );
    const bytes = Buffer.from(await image.arrayBuffer());
    assert.equal(bytes.subarray(1, 4).toString(), "PNG");
    assert.ok(bytes.readUInt32BE(16) > 1350 && bytes.readUInt32BE(20) > 600);
    assert.deepEqual(
      readFileSync(path.join(reportResults, "v2", expectedName)),
      bytes,
    );
    writeFileSync(path.join(outputFolder, expectedName), bytes);
  }

  const stored = await db.OcrReportRun.findById(result.id).lean();
  const [completed] = JSON.parse(stored.itemsJson);
  const interrupted = await db.OcrReportRun.create({
    ownerId: stored.ownerId,
    status: "running",
    threshold: stored.threshold,
    itemsJson: JSON.stringify([
      completed,
      {
        ...completed,
        imageName: "missing-report-source.jpg",
        status: "running",
        assetId: undefined,
      },
    ]),
  });
  await module.recoverReportQueue();
  const resumed = await finished("/ocr-reports/runs/" + interrupted.id);
  assert.equal(resumed.status, "partial");
  assert.equal(resumed.items[0].assetId, completed.assetId);
  assert.equal(resumed.items[1].status, "failed");
  assert.equal(resumed.items[1].assetId, undefined);
});

test("inline edit, student delete, and class finalize auto-send emails for < 5 scores", async () => {
  const sentMails: any[] = [];
  module.setSmtpTransporterFactory(() => ({
    verify: async () => true,
    sendMail: async (msg: any) => {
      sentMails.push(msg);
      return { messageId: `auto-${sentMails.length}` };
    },
    close: () => {},
  }));
  try {
    await request("/settings", {
      smtpEmail: "auto.teacher@gmail.com",
      smtpAppPassword: "abcd efgh ijkl mnop",
      smtpAutoSend: true,
    }, cookieA, "PATCH");

    const created = await request("/classes", {
      name: "Lớp 3/6",
      columns: [
        { key: "s1", label: "TX 1" },
        { key: "s2", label: "TX 2" },
      ],
    });
    assert.equal(created.response.status, 201);
    const cid = created.data.id;

    const s1 = await request(`/classes/${cid}/students`, {
      externalId: "SV001",
      name: "Học sinh Một",
    });
    const s2 = await request(`/classes/${cid}/students`, {
      externalId: "SV002",
      name: "Học sinh Hai",
    });
    assert.equal(s1.response.status, 201);
    assert.equal(s2.response.status, 201);

    await request(`/classes/${cid}/students/${s1.data.id}/contact`, {
      email: "sv001@gmail.com",
      phone: "0905123456",
    }, cookieA, "PATCH");

    const detail1 = (await request(`/classes/${cid}`)).data;
    const stu1 = detail1.students.find((s: any) => s.externalId === "SV001");
    await request(`/classes/${cid}/cells/${stu1.cells[0].id}`, { value: "3.5" }, cookieA, "PATCH");
    await request(`/classes/${cid}/cells/${stu1.cells[1].id}`, { value: "8.0" }, cookieA, "PATCH");

    // Delete s2 and verify only SV001 remains
    assert.equal(
      (await request(`/classes/${cid}/students/${s2.data.id}`, undefined, cookieA, "DELETE")).response.status,
      200,
    );
    assert.equal((await request(`/classes/${cid}`)).data.students.length, 1);

    // Finalize class -> auto-send triggers for SV001 (< 5 in TX 1)
    const fin = await request(`/classes/${cid}/finalize`, {});
    assert.equal(fin.response.status, 200, JSON.stringify(fin.data));
    assert.ok(fin.data.finalizedAt);
    assert.equal(fin.data.lowScoreCount, 1);
    assert.equal(fin.data.emailSummary.triggered, true);
    assert.equal(fin.data.emailSummary.sentCount, 1);
    assert.equal(sentMails.length, 1);
    assert.equal(sentMails[0].to, "sv001@gmail.com");
    assert.doesNotMatch(sentMails[0].text, /lớp Lớp/);
    assert.equal(sentMails[0].attachments.length, 1);

    // Editing a cell after finalize marks dirtySinceFinalize = true
    await request(`/classes/${cid}/cells/${stu1.cells[1].id}`, { value: "9.0" }, cookieA, "PATCH");
    const afterEdit = (await request(`/classes/${cid}`)).data;
    assert.equal(afterEdit.dirtySinceFinalize, true);
  } finally {
    module.setSmtpTransporterFactory(null);
  }
});

test("view rotation persistence, yellow cell quick confirm, and row/column suggestions", async () => {
  const { data: created } = await request("/classes", {
    name: "Lớp test gợi ý và xoay",
    columns: [{ key: "c1", label: "Điểm GK" }],
  });
  const cid = created.id;
  const s1 = (
    await request(`/classes/${cid}/students`, {
      externalId: "SV101",
      name: "Nguyễn Văn Một",
    })
  ).data;
  const clsBefore = (await request(`/classes/${cid}`)).data;
  const cellId = clsBefore.students[0].cells[0].id;
  await request(`/classes/${cid}/cells/${cellId}`, { value: "8" }, cookieA, "PATCH");

  // Create page + observation + low-confidence OCR revision to put cell into yellow 'review' status
  const page = await db.Page.create({
    classId: cid,
    label: "Trang 1",
    ordinal: 1,
  });
  const asset = await db.Asset.create({
    ownerId: clsBefore.ownerId,
    originalName: "sheet.png",
    relativePath: "files/test/sheet.png",
    mime: "image/png",
    hash: "testhash1",
  });
  await db.PageVariant.create({
    pageId: page.id,
    assetId: asset.id,
    primary: true,
  });
  await db.OcrRevision.create({
    cellId,
    pageId: page.id,
    assetId: asset.id,
    rawText: "8",
    value: "8",
    confidence: 0.45,
    bboxJson: JSON.stringify(null),
  });
  const obs = await db.Observation.create({
    pageId: page.id,
    payloadJson: JSON.stringify({
      rowIndex: 2,
      externalId: "SV102",
      identifierConfidence: 0.88,
      reason: "Không tìm thấy mã trong lớp",
      cells: [{ columnKey: "c1", rawText: "7.5", value: "7.5", confidence: 0.85 }],
    }),
  });

  // View rotation persists separately from OCR layout
  const rotRes = await request(
    `/pages/${page.id}`,
    { viewRotation: 270 },
    cookieA,
    "PATCH",
  );
  assert.equal(rotRes.response.status, 200);
  const clsMid = (await request(`/classes/${cid}`)).data;
  assert.equal(clsMid.pages[0].viewRotation, 270);
  assert.equal(clsMid.pages[0].layout, null);
  assert.equal(clsMid.students[0].cells[0].status, "review");
  assert.equal(clsMid.suggestions.rows.length, 1);
  assert.equal(clsMid.suggestions.rows[0].externalId, "SV102");

  // Yellow cell quick confirm turns it green ('matched') keeping expected score 8
  const confRes = await request(
    `/classes/${cid}/cells/${cellId}`,
    { confirm: true },
    cookieA,
    "PATCH",
  );
  assert.equal(confRes.response.status, 200);
  assert.equal(confRes.data.value, "8");

  // Accept suggested row SV102 & suggested column
  const accRow = await request(`/classes/${cid}/suggestions/rows/${obs.id}/accept`, {});
  assert.equal(accRow.response.status, 201);
  const accCol = await request(`/classes/${cid}/suggestions/columns`, {
    label: "Điểm CK",
  });
  assert.equal(accCol.response.status, 201);

  const clsAfter = (await request(`/classes/${cid}`)).data;
  assert.equal(clsAfter.columns.length, 2);
  assert.equal(clsAfter.students.length, 2);
  assert.equal(clsAfter.students[0].cells[0].status, "matched");
  assert.equal(clsAfter.students[1].externalId, "SV102");
  assert.equal(clsAfter.students[1].cells[0].expectedValue, "7.5");
  assert.equal(clsAfter.suggestions.rows.length, 0);
  assert.ok(s1.id);
});

test("admin and teacher share one workspace; Excel template creates a class without IDs", async () => {
  const cookies: Record<string, string> = {};
  const ids: Record<string, string> = {};
  for (const name of ["wsadmin", "wsteacher"]) {
    const r = await request(
      "/auth/register",
      { email: `${name}@scorehub.test`, username: name, password: "1234" },
      "",
    );
    assert.equal(r.response.status, 201);
    cookies[name] = r.response.headers.get("set-cookie")!.split(";")[0];
    ids[name] = r.data.id;
  }
  await db.User.updateOne(
    { _id: ids.wsadmin },
    { $set: { role: "admin", workspaceId: ids.wsadmin } },
  );
  await db.User.updateOne(
    { _id: ids.wsteacher },
    { $set: { role: "teacher", workspaceId: ids.wsadmin } },
  );

  assert.equal((await request("/classes", { name: "Forbidden" }, cookies.wsteacher)).response.status, 403);
  const tpl = await fetch(base + "/api/templates/class-excel", {
    headers: { cookie: cookies.wsadmin },
  });
  assert.equal(tpl.status, 200);
  const buffer = Buffer.from(await tpl.arrayBuffer());

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const table = workbook.worksheets[0];
  const badWb = new ExcelJS.Workbook(); await badWb.xlsx.load(buffer); badWb.worksheets[0].spliceColumns(1, 2); const badForm = new FormData(); badForm.append("files", new Blob([await badWb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "Thieu_Cot.xlsx"); assert.equal((await fetch(base + "/api/imports", { method: "POST", headers: { cookie: cookies.wsadmin }, body: badForm })).status, 400);
  table.getCell("O1").value = "Practice";
  table.getCell("O2").value = 8;
  const modified = await workbook.xlsx.writeBuffer();
  const form = new FormData();
  form.append(
    "files",
    new Blob([modified], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
    "Lop_10A1.xlsx",
  );
  const up = await fetch(base + "/api/imports", {
    method: "POST",
    headers: { cookie: cookies.wsadmin },
    body: form,
  });
  const draft = await up.json();
  assert.equal(up.status, 200);
  assert.equal(draft.sheets.length, 1);
  const sheet = draft.sheets[0];
  assert.equal(sheet.rows.length, 5);
  assert.equal((await request(`/imports/${draft.id}/commit`, { sheets: [], images: [] }, cookies.wsteacher)).response.status, 403);
  assert.deepEqual(
    sheet.columns.map((c: any) => c.label),
    ["ĐĐGtx 1", "ĐĐGtx 2", "ĐĐGtx 3", "ĐĐGtx 4", "ĐĐGgk", "ĐĐGck", "ĐTB mhk", "Practice"],
  );
  const commit = await request(
    `/imports/${draft.id}/commit`,
    {
      sheets: [
        { id: sheet.id, selected: true, className: "Lớp 10A1", columns: sheet.columns },
      ],
      images: [],
    },
    cookies.wsadmin,
  );
  assert.equal(commit.response.status, 200);
  const newId = commit.data.classIds[0];

  // Teacher sees and edits the same class; admin sees the edit.
  const listT = await request("/classes", undefined, cookies.wsteacher);
  assert.ok(listT.data.some((c: any) => c.id === newId));
  const detailT = (await request(`/classes/${newId}`, undefined, cookies.wsteacher)).data;
  const generated = detailT.students.find((s: any) => s.name === "Trương Tuấn Anh");
  assert.equal(generated.externalId, "4826216610");
  const blank = detailT.students
    .find((s: any) => s.externalId === "4861115272")
    .cells.find((c: any) => c.expectedValue === null);
  assert.ok(blank);
  const edit = await request(
    `/classes/${newId}/cells/${blank.id}`,
    { value: "6" },
    cookies.wsteacher,
    "PATCH",
  );
  assert.equal(edit.response.status, 200);
  const detailA = (await request(`/classes/${newId}`, undefined, cookies.wsadmin)).data;
  const edited = detailA.students
    .flatMap((s: any) => s.cells)
    .find((c: any) => c.id === blank.id);
  assert.equal(edited.expectedValue, "6");
  // Users outside the workspace stay isolated.
  assert.equal(
    (await request(`/classes/${newId}`, undefined, cookieB)).response.status,
    404,
  );
});

test("photo jobs create one roster, fill blank cells once and compare without overwriting", async () => {
  const original = module.worker.request;
  let grade = "0";
  const read = (raw: string) => ({ raw, confidence: 0.99, blank: false, polygon: [[0, 0], [1, 0], [1, 1], [0, 1]] });
  module.worker.request = async () => ({
    columns: [{ role: "studentId", label: "Mã HS" }, { role: "studentName", label: "Họ tên" }, { role: "score:number:1", label: "Điểm 1" }],
    rows: [[read("HS001"), read("Nguyễn An"), read(grade)]],
  });
  const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/5n8AAAAASUVORK5CYII=", "base64");
  const upload = async (purpose: string, classId = "", requestId = crypto.randomUUID(), cookie = cookieA) => {
    const data = new FormData();
    for (const [k, v] of Object.entries({ purpose, classId, requestId, name: "Photo test" })) data.set(k, v);
    data.append("files", new Blob([image]), "page.png");
    if (purpose === "structure") data.append("files", new Blob([image]), "page2.png");
    const response = await fetch(base + "/api/photo-jobs", { method: "POST", headers: { cookie }, body: data });
    return { status: response.status, body: await response.json() };
  };
  const finish = async (jobId: string) => {
    for (let i = 0; i < 150; i++) {
      const j = await db.Job.findById(jobId).lean();
      if (!["queued", "running"].includes(j.status)) { assert.equal(j.status, "completed", j.error); return; }
      await wait(50);
    }
    assert.fail("Photo job timeout");
  };
  try {
    assert.equal((await upload("structure", "", crypto.randomUUID(), cookieB)).status, 403);
    const key = crypto.randomUUID(), created = await upload("structure", "", key);
    assert.equal(created.status, 202, JSON.stringify(created.body));
    const id = created.body.classId;
    await finish(created.body.jobId);
    assert.equal((await upload("structure", "", key)).body.classId, id);
    const detail = async () => (await request("/classes/" + id)).data;
    const cls = await detail();
    assert.equal(cls.pages.length, 2);
    assert.equal(cls.students.length, 1);
    assert.equal(cls.students[0].cells[0].expectedValue, null);
    for (const [purpose, value, pending] of [["entry", "0", true], ["entry", "8", true], ["compare", "8", true], ["compare", "0", false]] as const) {
      grade = value;
      const job = await upload(purpose, id); assert.equal(job.status, 202);
      await finish(job.body.jobId);
      const cell = (await detail()).students[0].cells[0];
      assert.equal(cell.expectedValue, "0");
      assert.equal(cell.pendingVerification, pending);
    }

    // Test cancel-all ("Hủy tất cả") on a class with existing + blank scores after wrong photo upload
    const wbCancel = new ExcelJS.Workbook();
    const wsCancel = wbCancel.addWorksheet("LopTestCancel");
    wsCancel.addRow(["STT", "Mã học sinh", "Họ và tên", "ĐĐGtx 1", "ĐĐGtx 2"]);
    wsCancel.addRow([1, "HS101", "Nguyễn Văn A", 6, null]);
    const cForm = new FormData();
    cForm.append("files", new Blob([await wbCancel.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "CancelTest.xlsx");
    const cUp = await fetch(base + "/api/imports", { method: "POST", headers: { cookie: cookieA }, body: cForm });
    assert.equal(cUp.status, 200);
    const cDraft = await cUp.json();
    const cCommit = await request(`/imports/${cDraft.id}/commit`, {
      sheets: [{ id: cDraft.sheets[0].id, selected: true, className: "Lớp test hủy", columns: cDraft.sheets[0].columns }],
      images: [],
    }, cookieA);
    assert.equal(cCommit.response.status, 200);
    const cancelClassId = cCommit.data.classIds[0];

    module.worker.request = async () => ({
      columns: [
        { role: "studentId", label: "Mã học sinh" },
        { role: "studentName", label: "Họ và tên" },
        { role: "score:tx:1", label: "ĐĐGtx 1" },
        { role: "score:tx:2", label: "ĐĐGtx 2" },
      ],
      rows: [[read("HS101"), read("Tên Khác Sai"), read("10"), read("9")]],
    });
    const wrongJob = await upload("entry", cancelClassId);
    assert.equal(wrongJob.status, 202);
    await finish(wrongJob.body.jobId);

    const beforeCancel = (await request("/classes/" + cancelClassId)).data;
    assert.equal(beforeCancel.pages.length, 1);
    const stBefore = beforeCancel.students[0];
    assert.equal(stBefore.ocrMeta?.name?.status, "mismatched");
    const c1Before = stBefore.cells.find((c: any) => c.expectedValue === "6");
    const c2Before = stBefore.cells.find((c: any) => c.expectedValue === "9");
    assert.equal(c1Before.status, "mismatched");
    assert.equal(c2Before.pendingVerification, true);
    assert.equal(c2Before.ocrFilledBlank, true);

    const cancelRes = await request(`/classes/${cancelClassId}/cells/cancel-all`, {}, cookieA, "POST");
    assert.equal(cancelRes.response.status, 200);
    assert.equal(cancelRes.data.ok, true);

    const afterCancel = (await request("/classes/" + cancelClassId)).data;
    assert.equal(afterCancel.pages.length, 0);
    const stAfter = afterCancel.students[0];
    assert.equal(stAfter.ocrMeta, null);
    const c1After = stAfter.cells.find((c: any) => c.id === c1Before.id);
    const c2After = stAfter.cells.find((c: any) => c.id === c2Before.id);
    assert.equal(c1After.expectedValue, "6");
    assert.equal(c1After.revision, null);
    assert.equal(c1After.pendingVerification, false);
    assert.equal(c2After.expectedValue, null);
    assert.equal(c2After.revision, null);
    assert.equal(c2After.pendingVerification, false);
  } finally { module.worker.request = original; }
});

test("Google SMTP settings, per-student Excel report, low-score email send and resend", async () => {
  const sentMails: any[] = [];
  module.setSmtpTransporterFactory(() => ({
    verify: async () => true,
    sendMail: async (msg: any) => {
      sentMails.push(msg);
      return { messageId: `mock-${sentMails.length}` };
    },
    close: () => { },
  }));
  try {
    // 1. Save SMTP credentials and ensure App Password is never leaked
    const saved = await request("/settings", {
      smtpEmail: "teacher.test@gmail.com",
      smtpAppPassword: "abcd efgh ijkl mnop",
      smtpSenderName: "Cô Phương",
    }, cookieA, "PATCH");
    assert.equal(saved.response.status, 200, JSON.stringify(saved.data));
    assert.equal(saved.data.hasSmtpConfig, true);
    assert.equal(saved.data.smtpEmail, "teacher.test@gmail.com");
    assert.equal("smtpAppPassword" in saved.data, false);

    // 2. Test SMTP connection endpoint
    const smtpTest = await request("/settings/smtp-test", {}, cookieA, "POST");
    assert.equal(smtpTest.response.status, 200, JSON.stringify(smtpTest.data));
    assert.equal(smtpTest.data.ok, true);
    assert.equal(sentMails.length, 1);

    // 3. Create a class with < 5 score students and contact email
    const created = await request("/classes", {
      name: "Lớp 6/5 Email Test",
      subject: "Toán",
      columns: [
        { key: "gk", label: "ĐĐGgk" },
        { key: "ck", label: "ĐĐGck" },
      ],
    });
    assert.equal(created.response.status, 201, JSON.stringify(created.data));
    const clsId = created.data.id;
    const s1Created = (
      await request(`/classes/${clsId}/students`, {
        externalId: "HS9001",
        name: "Trần Minh Khoa",
        homeroom: "6/5",
      })
    ).data;
    const s2Created = (
      await request(`/classes/${clsId}/students`, {
        externalId: "HS9002",
        name: "Lê Bảo Ngọc",
        homeroom: "6/5",
      })
    ).data;
    await request(
      `/classes/${clsId}/students/${s1Created.id}/contact`,
      { email: "khoa.parent@gmail.com", phone: "0905111222" },
      cookieA,
      "PATCH",
    );
    const cls = (await request(`/classes/${clsId}`)).data;
    const s1 = cls.students.find((s: any) => s.externalId === "HS9001");
    const s2 = cls.students.find((s: any) => s.externalId === "HS9002");
    await request(
      `/classes/${clsId}/cells/${s1.cells[0].id}`,
      { value: "3.5" },
      cookieA,
      "PATCH",
    );
    await request(
      `/classes/${clsId}/cells/${s2.cells[0].id}`,
      { value: "4.0" },
      cookieA,
      "PATCH",
    );

    // 4. Download individual student Excel report
    const xlsxRes = await fetch(`${base}/api/classes/${clsId}/students/${s1.id}/report.xlsx`, {
      headers: { cookie: cookieA },
    });
    assert.equal(xlsxRes.status, 200);
    const xlsxBytes = Buffer.from(await xlsxRes.arrayBuffer());
    assert.equal(xlsxBytes.subarray(0, 2).toString(), "PK");

    // 5. Send low-score emails (1 with email, 1 missing email)
    const send1 = await request(`/classes/${clsId}/send-low-score-emails`, {
      studentIds: [s1.id, s2.id],
      columnKey: "gk",
      attachExcel: true,
    });
    assert.equal(send1.response.status, 200, JSON.stringify(send1.data));
    assert.equal(send1.data.sentCount, 1);
    assert.equal(send1.data.skippedCount, 1);
    assert.equal(sentMails.length, 2);
    assert.equal(sentMails[1].to, "khoa.parent@gmail.com");
    assert.equal(sentMails[1].attachments.length, 1);
    assert.match(sentMails[1].attachments[0].filename, /Bang_diem_HS9001/);

    // 6. Resend to the same student -> attemptCount increments to 2
    const send2 = await request(`/classes/${clsId}/send-low-score-emails`, {
      studentIds: [s1.id],
      columnKey: "gk",
      attachExcel: true,
    });
    assert.equal(send2.response.status, 200);
    assert.equal(send2.data.sentCount, 1);
    assert.equal(send2.data.results[0].attemptCount, 2);

    // 7. Verify email logs endpoint
    const logs = await request(`/classes/${clsId}/email-logs`);
    assert.equal(logs.response.status, 200);
    assert.equal(logs.data.attemptsByStudent[s1.id], 2);
    assert.equal(logs.data.latestByStudent[s1.id].status, "sent");
  } finally {
    module.setSmtpTransporterFactory(null);
  }
});

test("official workbook import, STT+ID-only roster, default Email column, blank template, and Đ/CĐ grades", async () => {
  // 1. Template endpoint returns 12-column blank-score workbook with only STT & Mã học sinh required
  const tplRes = await fetch(`${base}/api/templates/class-excel`, {
    headers: { cookie: cookieA },
  });
  assert.equal(tplRes.status, 200);
  const tplWb = new ExcelJS.Workbook();
  await tplWb.xlsx.load(Buffer.from(await tplRes.arrayBuffer()));
  const tplWs = tplWb.getWorksheet("Bang_Diem_Mau")!;
  const hdrs: string[] = [];
  for (let c = 1; c <= 12; c++) {
    const v = tplWs.getRow(1).getCell(c).value as any;
    hdrs.push(v?.richText ? v.richText.map((x: any) => x.text).join("") : String(v ?? ""));
  }
  assert.match(hdrs[0], /STT\s*\*/);
  assert.match(hdrs[1], /Mã học sinh\s*\*/);
  assert.equal(hdrs[4], "Email");
  assert.equal(hdrs[5], "ĐĐGtx 1");
  assert.equal(hdrs[11], "ĐTB mhk");
  assert.equal(tplWs.getRow(2).getCell(6).value, null, "sample scores must be blank");

  // 2. Upload minimal Excel with ONLY STT and Mã học sinh (no Ngày sinh, no score columns)
  const minWb = new ExcelJS.Workbook();
  const minWs = minWb.addWorksheet("Lop_Toi_Gian");
  minWs.addRow(["STT", "Mã học sinh"]);
  minWs.addRow([1, "4861000001"]);
  minWs.addRow([2, "4861000002"]);
  const minBuf = Buffer.from(await minWb.xlsx.writeBuffer());
  const fd = new FormData();
  fd.append("files", new Blob([minBuf]), "minimal.xlsx");
  const impRes = await fetch(`${base}/api/imports`, {
    method: "POST",
    headers: { cookie: cookieA },
    body: fd,
  });
  const impData = (await impRes.json()) as any;
  assert.equal(impRes.status, 200, JSON.stringify(impData));
  assert.equal(impData.sheets.length, 1);
  assert.equal(impData.sheets[0].rows.length, 2);
  assert.ok(impData.sheets[0].excelColumns.some((c: any) => c.label === "Email"));

  // 3. Qualitative letter grades (Đ / CĐ) accepted on cell PATCH
  const clsRes = await request("/classes", {
    name: "Lớp 8/4 - HĐTN Test",
    subject: "HĐTN",
    columns: [{ key: "tx1", label: "ĐĐGtx 1" }],
  });
  assert.equal(clsRes.response.status, 201);
  await request(`/classes/${clsRes.data.id}/students`, {
    externalId: "4843711771",
    name: "Nguyễn Phúc An",
  });
  const clsDetail = (await request(`/classes/${clsRes.data.id}`)).data;
  const targetCellId = clsDetail.students[0].cells[0].id;
  const patchD = await request(
    `/classes/${clsRes.data.id}/cells/${targetCellId}`,
    { value: "đ" },
    cookieA,
    "PATCH",
  );
  assert.equal(patchD.response.status, 200);
  const afterD = (await request(`/classes/${clsRes.data.id}`)).data;
  assert.equal(afterD.students[0].cells[0].expectedValue, "Đ");
  const patchCD = await request(
    `/classes/${clsRes.data.id}/cells/${targetCellId}`,
    { value: "CĐ" },
    cookieA,
    "PATCH",
  );
  assert.equal(patchCD.response.status, 200);
});
