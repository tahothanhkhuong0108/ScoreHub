import { test, expect } from "@playwright/test";
test("selects a source, previews and downloads a named OCR report", async ({
  page,
}) => {
  const registration = await page.request.post("/api/auth/register", {
    data: {
      email: "reports-browser@scorehub.test",
      username: "reports-browser",
      password: "browser-report-password",
    },
  });
  expect(registration.ok()).toBe(true);
  await page.goto("/");
  await page.getByRole("link", { name: "Đối chiếu OCR", exact: true }).click();
  await page.getByLabel("Bộ dữ liệu").selectOption("DIEMMOI");
  await page
    .getByRole("checkbox", { name: "ảnh scan 5.jpg", exact: true })
    .check();
  await expect(
    page.getByRole("combobox", { name: "Sheet", exact: true }),
  ).toHaveValue("5");
  await page.getByRole("button", { name: "Chạy nhận dạng OCR" }).click();
  await expect(
    page.getByRole("heading", { name: "Kết quả đối chiếu" }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByText("AI/results/v1", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Báo cáo đối chiếu của ảnh scan 5.jpg" }),
  ).toBeVisible({ timeout: 60000 });
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "Tải PNG ảnh scan 5.png" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename().normalize("NFC")).toBe("ảnh scan 5.png");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test("register, import real sources, OCR, review, export and mobile settings", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /Điểm số rõ ràng/ }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/landing-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await page
    .getByRole("button", { name: "Xem đối chiếu Nguyễn Minh Anh" })
    .click();
  await expect(page.locator(".lp-evidence-result")).toContainText(
    "Điểm đọc từ ảnh trùng",
  );
  await page.locator(".lp-faq-list summary").first().click();
  await expect(page.locator(".lp-faq-list details").first()).toHaveAttribute(
    "open",
    "",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: "test-results/landing-mobile.png",
    fullPage: true,
    animations: "disabled",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Mở điều hướng" }).click();
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Cách sử dụng" })
    .click();
  await expect(
    page.getByRole("button", { name: "Mở điều hướng" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.getByRole("link", { name: "Đăng nhập", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Chào mừng trở lại" }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/login-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await page
    .getByRole("button", { name: "Tạo tài khoản", exact: true })
    .click();
  await page.getByLabel("Email", { exact: true }).fill("browser@scorehub.test");
  await page
    .getByLabel("Tên đăng nhập", { exact: true })
    .fill("browsertest");
  await page
    .getByLabel("Mật khẩu", { exact: true })
    .fill("browser-test-password");
  await page
    .getByRole("button", { name: "Tạo tài khoản", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: /Xin chào/ })).toBeVisible();
  await page.getByRole("button", { name: "Đăng xuất", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: /Điểm số rõ ràng/ }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Đăng nhập", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill("browser@scorehub.test");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("incorrect-password");
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Email hoặc mật khẩu chưa đúng",
  );
  await page
    .getByLabel("Mật khẩu", { exact: true })
    .fill("browser-test-password");
  await page.getByRole("button", { name: "Hiện mật khẩu" }).click();
  await expect(page.getByLabel("Mật khẩu", { exact: true })).toHaveAttribute(
    "type",
    "text",
  );
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Xin chào/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: /Xin chào/ })).toBeVisible();
  await page.goto("/login");
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: /Xin chào/ })).toBeVisible();
  await page
    .locator("main.main-content")
    .getByRole("link", { name: "Nhập bảng điểm", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Nhập dữ liệu có sẵn", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Nhập vào tài khoản" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: /Ghép ảnh & phiên bản/ }).click();
  await expect(page.locator(".image-mapping-row")).toHaveCount(41);
  await page.screenshot({
    path: "test-results/import-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Nhập vào tài khoản" }).click();
  await expect(page).toHaveURL(/\/classes$/);
  await expect(page.locator(".class-card")).toHaveCount(21);
  const classes = await (await page.request.get("/api/classes")).json();
  const cls = classes.find(
    (c: any) => c.description === "DIEMMOI" && c.sheetName === "1",
  );
  await page.goto(`/classes/${cls.id}`);
  await page
    .getByRole("button", { name: "Nhận dạng bảng điểm", exact: true })
    .click();
  await expect(
    page.getByText("Đã đọc xong. Mở bảng điểm để kiểm duyệt.", { exact: true }),
  ).toBeVisible({ timeout: 60000 });
  const detail = await (
    await page.request.get(`/api/classes/${cls.id}`)
  ).json();
  expect(
    detail.students.flatMap((s: any) => s.cells).filter((c: any) => c.revision)
      .length,
  ).toBeGreaterThan(30);
  await page.locator(".grade-cell").first().click();
  await expect(page.locator(".review-panel")).toBeVisible();
  await page.getByPlaceholder("Ví dụ: 7,50").fill("2,75");
  await page
    .getByLabel("Nguồn điểm chốt", { exact: true })
    .selectOption("excel");
  await page
    .locator(".review-actions")
    .getByRole("button", { name: "Lưu", exact: true })
    .click();
  await expect(
    page.getByText("Đã lưu kiểm duyệt và điểm chốt.", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".review-status .badge")).toHaveText("Không khớp");
  await expect(page.locator(".reviewed-label")).toHaveText("Đã kiểm duyệt");
  await page.screenshot({
    path: "test-results/review-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Lịch sử", exact: true }).click();
  await expect(page.locator(".history-entry")).toHaveCount(2);
  await page.getByRole("button", { name: "Đóng kiểm duyệt" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Xuất Excel", exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
  await page.getByRole("button", { name: /Tài liệu gốc/ }).click();
  await page
    .getByRole("button", { name: "Căn chỉnh bảng", exact: true })
    .first()
    .click();
  await expect(page.locator(".calibration-image svg")).toBeVisible();
  await page.getByLabel("Số hàng tiêu đề bỏ qua", { exact: true }).fill("1");
  await page
    .getByRole("button", { name: "Lưu căn chỉnh", exact: true })
    .click();
  await expect(
    page.getByText("Đã lưu lưới bảng. Chạy lại trang để áp dụng.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Xin chào/ })).toBeVisible();
  await page.screenshot({
    path: "test-results/overview-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: "test-results/overview-mobile.png",
    fullPage: true,
    animations: "disabled",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Mở menu" }).click();
  await page.getByRole("link", { name: "Cài đặt", exact: true }).click();
  await page
    .getByRole("button", { name: "Nhận dạng & kiểm duyệt", exact: true })
    .click();
  await expect(
    page.getByText("PP-OCRv5 Mobile", { exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
