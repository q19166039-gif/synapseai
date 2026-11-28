import { expect, test } from "@playwright/test";

type Violation = { directive: string; blockedURI: string; sourceFile?: string };

const EXPECTED_MODE = process.env.EXPECT_CSP_MODE === "report-only" ? "report-only" : "enforce";
const CSP_HEADER = EXPECTED_MODE === "report-only" ? "content-security-policy-report-only" : "content-security-policy";

async function installViolationCollector(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    const target = window as unknown as { __cspViolations: Violation[] };
    target.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      target.__cspViolations.push({
        directive: event.effectiveDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
      });
    });
  });
}

async function assertNoViolations(page: import("@playwright/test").Page) {
  const violations = await page.evaluate(() => (window as unknown as { __cspViolations: Violation[] }).__cspViolations ?? []);
  expect(violations, JSON.stringify(violations)).toEqual([]);
}

test("CSP 头存在、nonce 注入脚本，首页无违规且主题切换正常", async ({ page }) => {
  await installViolationCollector(page);
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  const policy = response?.headers()[CSP_HEADER] ?? "";
  expect(policy).toContain("script-src 'self' 'nonce-");
  expect(policy).toContain("'strict-dynamic'");
  expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  expect(await page.locator("script[nonce]").count()).toBeGreaterThan(5);
  await expect(page.getByRole("heading", { name: "SynapseAI 2.0" })).toBeVisible();
  await assertNoViolations(page);

  // WebKit 的 hydration 比 Chromium 慢；等待客户端 listener 就绪再点击，避免点击落在水合前。
  await page.waitForTimeout(1_000);
  const toggle = page.getByRole("button", { name: /切换到深色主题/ }).first();
  await toggle.click();
  await expect.poll(async () => page.locator("html").getAttribute("class"), { timeout: 10_000 }).toMatch(/dark/);
  await assertNoViolations(page);
  await page.getByRole("button", { name: /切换到浅色主题/ }).first().click();
  await expect.poll(async () => page.locator("html").getAttribute("class"), { timeout: 10_000 }).not.toMatch(/dark/);
  await assertNoViolations(page);
});

test("登录页与后台 CSP 无违规", async ({ page }) => {
  await installViolationCollector(page);
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "管理员登录" })).toBeVisible();
  await assertNoViolations(page);
});

test("公开文章 JSON-LD 带 nonce，RSS 与安全头可用", async ({ page, request }) => {
  await installViolationCollector(page);
  const list = await request.get("/posts");
  expect(list.status()).toBe(200);
  const html = await list.text();
  const match = html.match(/href="\/posts\/([^"/]+)"/);
  test.skip(!match, "当前测试库没有公开文章");
  const slug = match![1];
  const raw = await request.get(`/posts/${slug}`);
  expect(raw.status()).toBe(200);
  const rawHtml = await raw.text();
  expect(rawHtml).toMatch(/<script nonce="[^"]+" type="application\/ld\+json">/);

  const response = await page.goto(`/posts/${slug}`);
  expect(response?.status()).toBe(200);
  const inline = page.locator('script[type="application/ld+json"]');
  await expect(inline).toHaveCount(1);
  await assertNoViolations(page);

  const feed = await request.get("/rss.xml");
  expect(feed.status()).toBe(200);
  expect(feed.headers()["content-type"]).toContain("application/rss+xml");
  const body = await feed.text();
  expect(body).toContain('<rss version="2.0"');
  expect(body).not.toContain("DRAFT");
  expect(body).not.toContain("ARCHIVED");

  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toContain("Sitemap: https://blog.synapseai.dpdns.org/sitemap.xml");
  const icon = await request.get("/icon.svg");
  expect(icon.status()).toBe(200);
  expect(icon.headers()["content-type"]).toContain("image/svg+xml");
});
