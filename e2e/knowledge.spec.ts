import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";

test.describe.configure({ mode: "serial" });
test.setTimeout(90_000);

const SHOT_DIR = "docs/p1-05-07/screenshots";
const SHOWCASE = "/posts/e2e-knowledge-showcase";

test.beforeAll(() => {
  mkdirSync(SHOT_DIR, { recursive: true });
});

test("首页展示公开文章、分类与标签入口", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const res = await page.goto("/");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("SynapseAI 2.0");
  await expect(page.getByRole("heading", { name: "最新文章" })).toBeVisible();
  await expect(page.getByText("知识库渲染验收：Markdown、公式与流程图").first()).toBeVisible();
  await expect(page.getByRole("link", { name: /工程实践/ }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /#Markdown/ }).first()).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/home-desktop.png`, fullPage: true });
});

test("文章详情渲染 Markdown、目录、代码复制、KaTeX 与 Mermaid，并过滤恶意 HTML", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);

  const res = await page.goto(SHOWCASE);
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("知识库渲染验收");

  const article = page.locator(".article-body");
  await expect(article).toContainText("Markdown 基线");
  await expect(article).toContainText("任务列表已完成");
  await expect(article.locator("table")).toBeVisible();
  await expect(article.locator(".callout.callout-note")).toContainText("GitHub 风格提示块");
  await expect(article.locator(".katex").first()).toBeVisible();

  // 恶意 Markdown：原始 script、事件处理器与 javascript: 链接都不得进入最终 DOM。
  await expect(article.locator("script")).toHaveCount(0);
  await expect(article.locator("img[onerror]")).toHaveCount(0);
  await expect(article.locator('a[href^="javascript:"]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as { __xss?: boolean }).__xss)).toBeUndefined();

  // 目录：桌面右侧栏存在，且标题锚点可点击。
  const toc = page.getByRole("navigation", { name: "文章目录" });
  await expect(toc).toBeVisible();
  await expect(toc.getByRole("link", { name: "公式" })).toBeVisible();
  await page.locator(".heading-anchor").first().click();
  await expect(page).toHaveURL(/#/);

  // 代码复制按钮给出可见反馈。
  const copy = article.locator(".code-copy").first();
  await expect(copy).toHaveText("复制");
  await copy.click();
  await expect(copy).toHaveText("已复制");

  // Mermaid 在客户端按需加载并渲染成 SVG。
  const mermaid = article.locator(".mermaid-block");
  await expect(mermaid).toBeVisible();
  await expect(mermaid.locator("svg")).toBeVisible({ timeout: 30_000 });
  await expect(mermaid.locator(".mermaid-canvas")).toHaveAttribute("aria-busy", "false");

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOT_DIR}/article-desktop.png`, fullPage: true });
  await article.locator(".code-block").first().screenshot({ path: `${SHOT_DIR}/article-code.png` });
  await article.locator(".katex").first().screenshot({ path: `${SHOT_DIR}/article-katex.png` });
  await mermaid.screenshot({ path: `${SHOT_DIR}/article-mermaid.png` });
});

test("中文搜索返回公开文章，并排除草稿与归档", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await page.getByLabel("搜索文章").fill("中文搜索");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page).toHaveURL(/\/search\?q=/);
  await expect(page.getByText("找到 1 篇公开文章")).toBeVisible();
  await expect(page.getByText("中文搜索样本：数据库索引与查询").first()).toBeVisible();
  await expect(page.getByText("草稿：不应出现在公开站点")).toHaveCount(0);
  await page.screenshot({ path: `${SHOT_DIR}/search-results.png`, fullPage: true });

  const noResult = await page.goto("/search?q=不存在的检索词xyz");
  expect(noResult?.status()).toBe(200);
  await expect(page.getByText("没有找到“不存在的检索词xyz”")).toBeVisible();

  for (const slug of ["e2e-knowledge-draft", "e2e-knowledge-archived"]) {
    const hidden = await page.goto(`/posts/${slug}`);
    expect(hidden?.status()).toBe(404);
    await expect(page.getByText(/文章不存在|页面不存在/).first()).toBeVisible();
  }
});

test("分类与标签页只展示公开内容", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/categories/e2e-engineering");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("工程实践");
  await expect(page.getByText("知识库渲染验收：Markdown、公式与流程图").first()).toBeVisible();
  await expect(page.getByText("草稿：不应出现在公开站点")).toHaveCount(0);
  await page.screenshot({ path: `${SHOT_DIR}/category-page.png`, fullPage: true });

  await page.goto("/tags/e2e-search");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("搜索");
  await expect(page.getByText("中文搜索样本：数据库索引与查询").first()).toBeVisible();
  await expect(page.getByText("知识库渲染验收：Markdown、公式与流程图").first()).toBeVisible();
});

test("移动端深色主题下文章可读", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  const res = await page.goto(SHOWCASE);
  expect(res?.status()).toBe(200);
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const tocSummary = page.getByText("文章目录").first();
  await expect(tocSummary).toBeVisible();
  await expect(page.locator(".mermaid-canvas svg")).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: `${SHOT_DIR}/article-mobile-dark.png`, fullPage: true });
});

test("SEO 与安全头：robots、sitemap、HSTS", async ({ page, request }) => {
  const home = await page.goto("/");
  expect(home?.headers()["strict-transport-security"]).toBe("max-age=86400");
  expect(home?.headers()["x-content-type-options"]).toBe("nosniff");
  expect(home?.headers()["x-frame-options"]).toBe("DENY");

  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  const robotsText = await robots.text();
  expect(robotsText).toContain("Disallow: /admin");
  expect(robotsText).toContain("Disallow: /login");
  expect(robotsText).toContain("Sitemap: https://blog.synapseai.dpdns.org/sitemap.xml");

  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.status()).toBe(200);
  const sitemapText = await sitemap.text();
  expect(sitemapText).toContain("/posts/e2e-knowledge-showcase");
  expect(sitemapText).toContain("/posts/e2e-search-sample");
  expect(sitemapText).not.toContain("/posts/e2e-knowledge-draft");
  expect(sitemapText).not.toContain("/posts/e2e-knowledge-archived");
});

test("K05 客户端路由 A→分类→B、后退恢复、主题切换与复制按钮", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => {
    (window as { __routeEvents?: string[] }).__routeEvents = [];
    document.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest("a");
      if (anchor) (window as { __routeEvents?: string[] }).__routeEvents?.push(anchor.getAttribute("href") ?? "");
    });
  });

  await page.goto(SHOWCASE);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("知识库渲染验收");
  await expect(page.locator(".article-body .mermaid-canvas")).toHaveAttribute("aria-busy", "false", {
    timeout: 30_000,
  });
  await expect(page.locator(".article-body .mermaid-canvas svg")).toBeVisible();

  // 通过 Next Link 离开文章 A，再进入文章 B；两次都是客户端路由，不整页刷新。
  await page.getByRole("link", { name: /工程实践/ }).first().click();
  await expect(page).toHaveURL(/\/categories\/e2e-engineering$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("工程实践");
  await page.getByRole("link", { name: "导航样本：Markdown、公式与复制" }).click();
  await expect(page).toHaveURL(/\/posts\/e2e-knowledge-navigation$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("导航样本");
  await expect(page.locator(".article-body .mermaid-canvas")).toHaveAttribute("aria-busy", "false", {
    timeout: 30_000,
  });
  await expect(page.locator(".article-body .mermaid-canvas svg")).toBeVisible();
  await expect(page.locator(".article-body .katex").first()).toBeVisible();

  // B 上的复制按钮只绑定当前文章的节点，不能残留 A 的旧监听。
  const copyB = page.locator(".article-body .code-copy").first();
  await copyB.click();
  await expect(copyB).toHaveText("已复制");

  // 浏览器后退：B→分类→A，A 的 Mermaid 与复制按钮必须重新可用。
  await page.goBack();
  await expect(page).toHaveURL(/\/categories\/e2e-engineering$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/posts\/e2e-knowledge-showcase$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("知识库渲染验收");
  await expect(page.locator(".article-body .mermaid-canvas")).toHaveAttribute("aria-busy", "false", {
    timeout: 30_000,
  });
  await expect(page.locator(".article-body .mermaid-canvas svg")).toBeVisible();
  const copyA = page.locator(".article-body .code-copy").first();
  await copyA.click();
  await expect(copyA).toHaveText("已复制");

  // 前进回到 B，确认旧 A 的异步结果没有污染 B。
  await page.goForward();
  await expect(page).toHaveURL(/\/categories\/e2e-engineering$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/posts\/e2e-knowledge-navigation$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("导航样本");
  await expect(page.locator(".article-body .mermaid-canvas svg")).toBeVisible({ timeout: 30_000 });

  // 主题切换触发 Mermaid 重渲染，但不丢失图或产生重复节点。
  const html = page.locator("html");
  if (!(await html.evaluate((node) => node.classList.contains("dark")))) {
    await page.getByRole("button", { name: "切换到深色主题" }).click();
  }
  await expect(html).toHaveClass(/dark/);
  await expect(page.locator(".article-body .mermaid-canvas")).toHaveAttribute("aria-busy", "false", {
    timeout: 30_000,
  });
  await expect(page.locator(".article-body .mermaid-canvas svg")).toHaveCount(1);

  // 标题锚点复制保留 history.state，不得用 null 覆盖 Next.js 路由状态。
  const historyStateBefore = await page.evaluate(() => history.state);
  await page.locator(".heading-anchor").first().click();
  await expect(page).toHaveURL(/#/);
  const historyStateAfter = await page.evaluate(() => history.state);
  expect(historyStateAfter).toEqual(historyStateBefore);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("导航样本");
  await expect(page.locator(".article-body .mermaid-canvas svg")).toBeVisible({ timeout: 30_000 });
});

test("K02 恶意 Mermaid 在真实浏览器完成后仍无脚本/事件/外部链接", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const res = await page.goto("/posts/e2e-mermaid-hostile");
  expect(res?.status()).toBe(200);
  const article = page.locator(".article-body");

  const renderable = article.locator(".mermaid-block[data-mermaid]");
  await expect(renderable).toHaveCount(1);
  await expect(renderable.locator(".mermaid-canvas")).toHaveAttribute("aria-busy", "false", {
    timeout: 30_000,
  });
  await expect(article.locator(".mermaid-error")).toHaveCount(1);
  await expect(article.locator(".mermaid-error")).toContainText("已拒绝渲染");
  await expect(article.locator(".mermaid-error")).not.toHaveAttribute("data-mermaid", /.+/);

  expect(await page.evaluate(() => (window as { __mermaidXss?: number }).__mermaidXss)).toBeUndefined();
  await expect(renderable.locator("script, img[onerror], [onclick]")).toHaveCount(0);
  await expect(renderable.locator('a[href^="javascript:"], a[href^="data:"]')).toHaveCount(0);
  await expect(renderable.locator("[onerror], [onclick], [onload]")).toHaveCount(0);
 });

test("K02 时序/状态/ER/类图在深浅色下均保留标签且无外来结构", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });

  async function assertTypes() {
    const canvases = page.locator(".article-body .mermaid-canvas");
    await expect(canvases).toHaveCount(4);
    await page.waitForFunction(
      () =>
        document.querySelectorAll(".article-body .mermaid-canvas svg").length === 4 &&
        [...document.querySelectorAll(".article-body .mermaid-canvas")].every((el) => el.getAttribute("aria-busy") === "false"),
      null,
      { timeout: 30_000 },
    );
    const stats = await canvases.evaluateAll((nodes) =>
      nodes.map((node) => {
        const svg = node.querySelector("svg");
        return {
          text: svg?.querySelectorAll("text").length ?? 0,
          foreign: svg?.querySelectorAll("foreignObject").length ?? 0,
          script: svg?.querySelectorAll("script, foreignObject, iframe").length ?? 0,
        };
      }),
    );
    expect(stats).toHaveLength(4);
    for (const item of stats) {
      expect(item.text).toBeGreaterThan(0);
      expect(item.foreign).toBe(0);
      expect(item.script).toBe(0);
    }
  }

  const res = await page.goto("/posts/e2e-mermaid-types");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Mermaid 类型兼容");
  await assertTypes();
  await expect(page.locator(".article-body")).toContainText("请求 Markdown");
  await expect(page.locator(".article-body")).toContainText("审核通过");

  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await assertTypes();
});

test("K03-B 超限正文显示明确安全提示，不返回通用服务器错误", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const res = await page.goto("/posts/e2e-content-too-large");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("超限正文");

  const alert = page.locator('[role="alert"][data-render-error="CONTENT_TOO_LARGE"]');
  await expect(alert).toContainText("正文暂时无法渲染");
  await expect(alert).toContainText("200 KB");
  await expect(alert).toHaveAttribute("data-render-error", "CONTENT_TOO_LARGE");
  await expect(page.locator(".article-body")).toHaveCount(0);
});
