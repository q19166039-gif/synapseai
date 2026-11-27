import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { Client } from "pg";

const ADMIN_EMAIL = "admin@e2e.local";
const ADMIN_PASSWORD = "Admin-Test-2026x";
const CHANGED_PASSWORD = "Admin-Changed-2026y";
const DB_URL = process.env.DATABASE_URL;
const SESSION_COOKIE = process.env.SYNAPSE_TEST_MODE === "1" ? "synapseai_test_session" : "__Host-synapseai_session";
const CSRF_COOKIE = process.env.SYNAPSE_TEST_MODE === "1" ? "synapseai_test_csrf" : "__Host-synapseai_csrf";

test.describe.configure({ mode: "serial" });

let db: Client;

test.beforeAll(async () => {
  if (!DB_URL) throw new Error("E2E 需要 DATABASE_URL");
  db = new Client({ connectionString: DB_URL });
  await db.connect();
  await db.query("delete from login_attempts");
  await db.query("update users set status='ACTIVE' where email=$1", [ADMIN_EMAIL]);
});

test.afterAll(async () => {
  await db?.end().catch(() => {});
});

async function login(page: Page, email = ADMIN_EMAIL, password = ADMIN_PASSWORD) {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
}

async function clearRateLimit(email: string) {
  await db.query("delete from login_attempts");
  await db.query("update users set status='ACTIVE' where email=$1", [email]);
}

test("未登录访问后台跳转登录页，直接调用后台 API 返回 401", async ({ page, request }) => {
  const res = await page.goto("/admin");
  expect(res?.status()).toBe(200);
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin/);
  const api = await request.get("/api/admin/session");
  expect(api.status()).toBe(401);
  await expect(page.getByRole("heading", { name: "管理员登录" })).toBeVisible();
  await page.screenshot({ path: "docs/p1-04/screenshots/login.png", fullPage: true });
});

test("伪造会话 Cookie 被拒绝", async ({ browser }) => {
  const ctx = await browser.newContext();
  await ctx.addCookies([
    {
      name: SESSION_COOKIE,
      value: "forged-token-not-in-database",
      url: "http://127.0.0.1:3000",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const page = await ctx.newPage();
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/login/);
  const api = await page.request.get("/api/admin/session");
  expect(api.status()).toBe(401);
  await ctx.close();
});

test("正确密码登录成功并渲染真实后台", async ({ page }) => {
  await clearRateLimit(ADMIN_EMAIL);
  await page.goto("/login");
  const before = (await page.context().cookies()).find((c) => c.name === CSRF_COOKIE)?.value;
  await login(page);
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading", { name: /你好/ })).toBeVisible();
  await expect(page.getByText("安全状态")).toBeVisible();
  await expect(page.getByText("全部文章").first()).toBeVisible();
  await expect(page.getByRole("link", { name: /新建文章/ })).toBeVisible();
  const after = (await page.context().cookies()).find((c) => c.name === CSRF_COOKIE)?.value;
  expect(after).toBeTruthy();
  expect(after).not.toBe(before);
  await page.screenshot({ path: "docs/p1-04/screenshots/admin-dashboard-desktop.png", fullPage: true });
});

test("移动端与深色主题布局", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await clearRateLimit(ADMIN_EMAIL);
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);
  await expect(page).toHaveURL(/\/admin$/);
  await page.getByText("菜单", { exact: true }).click();
  await expect(page.getByRole("button", { name: /切换到深色主题/ }).first()).toBeVisible();
  await page.getByRole("button", { name: /切换到深色主题/ }).first().click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.screenshot({ path: "docs/p1-04/screenshots/admin-dashboard-mobile-dark.png", fullPage: true });
  await ctx.close();
});

test("错误密码与不存在账户返回统一错误", async ({ page }) => {
  await clearRateLimit(ADMIN_EMAIL);
  await login(page, ADMIN_EMAIL, "wrong-password-123");
  await expect(page.locator('p[role="alert"]')).toHaveText("邮箱或密码错误");

  await login(page, "nobody@e2e.local", "whatever-12345");
  await expect(page.locator('p[role="alert"]')).toHaveText("邮箱或密码错误");
});

test("登录失败 5 次后限流", async ({ page }) => {
  const email = "rate-limit@e2e.local";
  await clearRateLimit(email);
  for (let i = 0; i < 5; i += 1) {
    await login(page, email, "wrong-password-123");
    await expect(page.locator('p[role="alert"]')).toHaveText("邮箱或密码错误");
  }
  await login(page, email, "wrong-password-123");
  await expect(page.locator('p[role="alert"]')).toHaveText("登录尝试过于频繁，请稍后再试");
});

test("恶意 next 参数不会跳出站外，且只允许规范化 /admin 子路径", async ({ page }) => {
  // 应用有 40 次/分钟的进程内全局登录预算。本文件与前序后台用例在 CI 60 秒内
  // 会累计到上限，并因串行重试放大；等待一个完整窗口后再留出调度余量，避免
  // 边界秒差让首个登录仍落入上一窗口。
  test.setTimeout(180_000);
  await page.waitForTimeout(90_000);
  const cases = [
    "https://evil.example/steal",
    "/admin/../login",
    "/%2fadmin",
    "//evil.example/path",
    "/administrator/evil",
  ];
  for (const next of cases) {
    await page.context().clearCookies();
    await clearRateLimit(ADMIN_EMAIL);
    await page.goto(`/login?next=${encodeURIComponent(next)}`);
    await page.getByLabel("邮箱").fill(ADMIN_EMAIL);
    await page.getByLabel("密码").fill(ADMIN_PASSWORD);
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await expect(page).toHaveURL(/\/admin$/, { timeout: 15_000 });
  }
});

test("CSRF 字段被篡改或畸形 Unicode 时拒绝登录", async ({ page }) => {
  await clearRateLimit(ADMIN_EMAIL);
  await page.goto("/login");
  await page.locator('input[name="csrfToken"]').evaluate((el) => {
    (el as HTMLInputElement).value = "tampered-token";
  });
  await page.getByLabel("邮箱").fill(ADMIN_EMAIL);
  await page.getByLabel("密码").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.locator('p[role="alert"]')).toHaveText("请求校验失败，请刷新页面后重试");

  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator('input[name="csrfToken"]').evaluate((el) => {
    (el as HTMLInputElement).value = "😀\u2028" + "a".repeat(60);
  });
  await page.getByLabel("邮箱").fill(ADMIN_EMAIL);
  await page.getByLabel("密码").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.locator('p[role="alert"]')).toHaveText("请求校验失败，请刷新页面后重试");
});

test("登录后可读取自身信息，且 API 不返回敏感字段", async ({ page }) => {
  await clearRateLimit(ADMIN_EMAIL);
  await login(page);
  await expect(page).toHaveURL(/\/admin$/);
  const res = await page.request.get("/api/admin/session");
  expect(res.status()).toBe(200);
  const body = (await res.json()) as Record<string, unknown>;
  expect(body).toHaveProperty("user.email", ADMIN_EMAIL);
  const text = JSON.stringify(body).toLowerCase();
  expect(text).not.toContain("passwordhash");
  expect(text).not.toContain("sessiontoken");
  expect(text).not.toContain("password_hash");
});

test("退出登录后旧会话失效", async ({ page, browser }) => {
  await clearRateLimit(ADMIN_EMAIL);
  await login(page);
  await expect(page).toHaveURL(/\/admin$/);
  const cookie = (await page.context().cookies()).find((c) => c.name === SESSION_COOKIE);
  expect(cookie).toBeTruthy();

  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(page).toHaveURL(/\/login/);

  const ctx = await browser.newContext();
  await ctx.addCookies([cookie!]);
  const replay = await ctx.newPage();
  const res = await replay.goto("/admin");
  expect(res?.status()).toBe(200);
  await expect(replay).toHaveURL(/\/login/);
  await ctx.close();
});

test("禁用账户后旧会话立即失效", async ({ page }) => {
  await clearRateLimit(ADMIN_EMAIL);
  await login(page);
  await expect(page).toHaveURL(/\/admin$/);
  await db.query("update users set status='SUSPENDED' where email=$1", [ADMIN_EMAIL]);
  const res = await page.goto("/admin");
  expect(res?.status()).toBe(200);
  await expect(page).toHaveURL(/\/login/);
  await db.query("update users set status='ACTIVE' where email=$1", [ADMIN_EMAIL]);
});

test("修改密码后其他设备会话失效，当前会话保持", async ({ page, browser }) => {
  await clearRateLimit(ADMIN_EMAIL);
  const other: BrowserContext = await browser.newContext();
  const otherPage = await other.newPage();
  await login(page);
  await expect(page).toHaveURL(/\/admin$/);
  await login(otherPage);
  await expect(otherPage).toHaveURL(/\/admin$/);

  await page.goto("/admin/account");
  await page.getByLabel("当前密码").fill(ADMIN_PASSWORD);
  await page.getByLabel("新密码", { exact: true }).fill(CHANGED_PASSWORD);
  await page.getByLabel("确认新密码").fill(CHANGED_PASSWORD);
  await page.getByRole("button", { name: /修改密码/ }).click();
  await expect(page.getByText("密码已修改，其他设备的会话已全部撤销。")).toBeVisible();

  await otherPage.goto("/admin");
  await expect(otherPage).toHaveURL(/\/login/);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin$/);
  await other.close();
});
