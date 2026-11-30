import { expect, test, type Page } from "@playwright/test";

/** QA Layer 6 — Workstation E2E smoke (Phase 1 shell + Phase 2 engine wiring). */

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  return errors;
}

async function login(page: Page, username = "teller1", password = "123456") {
  await page.goto("/");
  await page.locator('input[type="text"]').first().fill(username);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page.locator("aside nav")).toBeVisible({ timeout: 20_000 });
}

test("E2E-01 login page renders without runtime errors", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/");
  await expect(page.getByText("Đăng nhập Trạm Core Banking")).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

test("E2E-02 wrong password shows an error and stays on login", async ({ page }) => {
  await page.goto("/");
  await page.locator('input[type="text"]').first().fill("teller1");
  await page.locator('input[type="password"]').fill("sai-mat-khau");
  await page.locator('button[type="submit"]').click();
  await expect(page.getByText(/không chính xác/i)).toBeVisible();
});

test("E2E-03 teller logs in and sees workstation + business date", async ({ page }) => {
  const errors = trackErrors(page);
  await login(page);
  await expect(page.getByText(/Ngày GD:|COB:/).first()).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

test("E2E-04 Ctrl+K opens Fastpath and typing a code opens the screen", async ({ page }) => {
  await login(page);
  await page.keyboard.press("Control+k");
  const input = page.getByPlaceholder(/Fastpath/);
  await expect(input).toBeVisible();
  await input.fill("GL-VIEW");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/GL-VIEW/).first()).toBeVisible();
});

test("E2E-05 every sidebar module opens without runtime errors (no dead menu)", async ({ page }) => {
  const errors = trackErrors(page);
  await login(page);
  const codes = [
    "DASH",
    "LAB-HUB",
    "QUEUE",
    "LC-ISS",
    "LC-OPS",
    "COL-OPS",
    "TTR-IN",
    "TT-DEP",
    "CR-OPS",
    "CIF-ENQ",
    "ACC-ENQ",
    "STMT",
    "GL-VIEW",
  ];
  const problems: string[] = [];
  for (const code of codes) {
    const btn = page.locator("aside nav").getByRole("button", { name: new RegExp(code) }).first();
    if ((await btn.count()) === 0) {
      problems.push(`${code}: menu item missing`);
      continue;
    }
    await btn.click();
    await page.waitForTimeout(300);
    const body = await page.locator("main").first().innerText();
    if (/coming soon|chưa triển khai|404|not found/i.test(body)) {
      problems.push(`${code}: placeholder/404 content`);
    }
  }
  expect([...problems, ...errors], [...problems, ...errors].join("\n")).toEqual([]);
});

test("E2E-08 statement filter for an untouched account must not leak other accounts' GL rows", async ({
  page,
}) => {
  await login(page);
  // Create a 50M VND deposit (within KSV L2 500M limit) on a VND CASA account via TT-DEP
  await page.locator("aside nav").getByRole("button", { name: /TT-DEP/ }).first().click();
  const amtInput = page.locator('form input[type="number"], form input[inputmode="decimal"], form input').first();
  await amtInput.fill("50000000");
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByText("KSV Lớp 2 (PENDING_L2)")).toBeVisible({ timeout: 10_000 });

  // Switch to KSV L2 and authorize so ON_BALANCE VND GL entries (1011 / 4211) are posted
  await page.getByLabel("Chuyển vai trò thực hành 3 cấp").selectOption("ksv1");
  await page.locator("aside nav").getByRole("button", { name: /QUEUE/ }).first().click();
  const approveResp = page.waitForResponse(
    (r) => r.url().includes("/api/transactions/") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: /Phê duyệt & Ghi sổ GL|Authorize & Post GL/i }).first().click();
  expect((await approveResp).status()).toBe(200);

  // Open STMT and select a USD account that has 0 transactions of its own
  await page.locator("aside nav").getByRole("button", { name: /STMT/ }).first().click();
  const stmtPanel = page.locator("main > div:last-child > div:not(.hidden)");
  const accSelect = stmtPanel.locator("select").first();
  await expect(accSelect).toBeVisible();
  const usdVal = await accSelect.locator("option", { hasText: "USD" }).first().getAttribute("value");
  expect(usdVal).toBeTruthy();
  await accSelect.selectOption(usdVal!);
  await page.waitForTimeout(300);

  const mainText = await stmtPanel.innerText();
  // Untouched USD account statement must NOT fall back to displaying VND cash-deposit GL rows (1011)
  expect(mainText, "Untouched USD account statement leaked VND GL entries (1011)").not.toContain(
    "1011",
  );
});

test("E2E-06 quick role switch (training) changes the active role to KSV", async ({ page }) => {
  await login(page);
  const sel = page.getByLabel("Chuyển vai trò thực hành 3 cấp");
  await expect(sel).toBeVisible();
  await sel.selectOption("ksv1");
  await expect(sel).toHaveValue("ksv1", { timeout: 10_000 });
});

test("E2E-07 logout returns to login screen", async ({ page }) => {
  await login(page);
  await page.locator('button[title="Đăng xuất"], button[title="Logout"]').click();
  await expect(page.getByText("Đăng nhập Trạm Core Banking")).toBeVisible();
});

test("E2E-09 LAB-HUB loads scenarios, activates Active Scenario Bar, and switches tabs cleanly", async ({
  page,
}) => {
  const errors = trackErrors(page);
  await login(page);
  await page.locator("aside nav").getByRole("button", { name: /LAB-HUB/ }).first().click();
  await expect(page.getByText("SC-TTR-001")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("SC-LC-001")).toBeVisible();
  // Start first scenario and verify Active Scenario Context Bar appears
  await page.getByRole("button", { name: /Bắt đầu thực hành|Mở màn hình làm bài|Start Scenario/i }).first().click();
  await expect(
    page.getByRole("button", { name: /Nộp bài \/ Chấm điểm|Về LAB-HUB nộp bài|Submit \/ Grade/i }),
  ).toBeVisible({
    timeout: 10_000,
  });
  expect(errors).toEqual([]);
});

test("E2E-10 QUEUE opens A4 Accounting Voucher print modal with 3-tier signature block", async ({
  page,
}) => {
  const errors = trackErrors(page);
  await login(page);
  await page.locator("aside nav").getByRole("button", { name: /QUEUE/ }).first().click();
  await expect(page.getByRole("button", { name: /In Phiếu Hạch toán|Print Voucher/i })).toBeVisible({
    timeout: 10_000,
  });
  await page.getByRole("button", { name: /In Phiếu Hạch toán|Print Voucher/i }).click();
  await expect(page.getByText("PHIẾU HẠCH TOÁN KẾ TOÁN")).toBeVisible();
  await expect(page.getByText("Giám đốc Chi nhánh (L3)")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});

test("E2E-11 CIF-ENQ Retail modal hides SWIFT/English fields and supports eKYC demo CCCD autofill + save", async ({
  page,
}) => {
  const errors = trackErrors(page);
  await login(page);
  await page.locator("aside nav").getByRole("button", { name: /CIF-ENQ/ }).first().click();
  await page.getByRole("button", { name: /Mở CIF mới|New CIF/i }).click();

  // Retail mode is default: SWIFT/English/shortName fields must NOT be visible
  await expect(page.getByText("Tên viết tắt (không dấu, max 35)")).toHaveCount(0);
  await expect(page.getByText("Tên tiếng Anh (SWIFT :50:)")).toHaveCount(0);
  await expect(page.getByText("Địa chỉ tiếng Anh (SWIFT)")).toHaveCount(0);

  // Required Retail fields + eKYC CCCD upload zone must be visible
  await expect(page.getByText("Ngày tháng năm sinh *")).toBeVisible();
  await expect(page.getByText("Email", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Thử CCCD mẫu/i })).toBeVisible();

  // Click Demo CCCD autofill and submit to verify end-to-end Retail CIF creation
  await page.getByRole("button", { name: /Thử CCCD mẫu/i }).click();
  await expect(page.getByText(/Đã nạp dữ liệu CCCD mẫu/i)).toBeVisible();
  await page.getByRole("button", { name: /Lưu & Kích hoạt CIF/i }).click();
  await expect(page.getByText(/Đã mở hồ sơ CIF 1\d{6} \(RETAIL\)/)).toBeVisible({ timeout: 10_000 });
  expect(errors).toEqual([]);
});
