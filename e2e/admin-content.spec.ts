import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

const SHOT_DIR = "docs/p1-08-09/screenshots";
const ADMIN_EMAIL = "admin@e2e.local";
const ADMIN_PASSWORD = "Admin-Test-2026x";
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
const SLUG = `e2e-admin-content-${suffix}`;

test.beforeAll(() => {
  mkdirSync(SHOT_DIR, { recursive: true });
});

async function expectMermaidRendered(page: Page) {
  // 全屏/切换主题会触发 React 重放服务端 HTML，Mermaid 必须能重新渲染；
  // 该断言防止“正在加载流程图…”再次成为最终截图状态。
  await page.waitForFunction(() => {
    const bodies = Array.from(document.querySelectorAll(".article-body"));
    return (
      bodies.length > 0 &&
      bodies.some((body) => !!body.querySelector("svg")) &&
      bodies.every((body) => !body.textContent?.includes("正在加载流程图"))
    );
  }, { timeout: 45_000 });
}

async function login(page: Page) {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel("邮箱").fill(ADMIN_EMAIL);
  await page.getByLabel("密码").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

test("文章管理、Markdown 编辑、自动保存、发布、归档与恢复", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await login(page);
  await expect(page.getByRole("heading", { name: /你好/ })).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/dashboard-desktop.png`, fullPage: true });

  await page.goto("/admin/posts");
  await expect(page.getByRole("heading", { name: "文章管理" })).toBeVisible();
  await expect(page.locator("table tbody tr").first()).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/posts-desktop-light.png`, fullPage: true });

  await page.goto("/admin/posts/new");
  await page.fill("#post-title", "P1-08 验收：Markdown 编辑与实时预览");
  await page.fill("#post-slug", SLUG);
  await page.fill("#post-summary", "真实数据库中的 P1-08/P1-09 验收文章。");
  await page.selectOption("#post-category", { label: "工程实践" });
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  const firstContent = [
    "## 验收范围",
    "",
    "- 草稿保存",
    "- 自动保存",
    "- 实时预览",
    "- 发布、归档与恢复",
    "",
    "```mermaid",
    "flowchart LR",
    "  A[草稿] --> B[发布]",
    "```",
    "",
    "```ts",
    "const safe = true;",
    "```",
  ].join("\n");
  await page.fill('textarea[aria-label="Markdown 源码"]', firstContent);
  await expect(page.locator(".article-body h2")).toContainText("验收范围", { timeout: 30_000 });

  let leaveMessage = "";
  page.once("dialog", async (dialog) => {
    leaveMessage = dialog.message();
    await dialog.dismiss();
  });
  await page.getByRole("link", { name: "管理标签", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/posts\/new$/);
  expect(leaveMessage).toContain("未保存");
  await expect(page.locator('textarea[aria-label="Markdown 源码"]')).toHaveValue(firstContent);

  await page.getByRole("button", { name: "保存草稿" }).first().click();
  await expect(page).toHaveURL(/\/admin\/posts\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.getByText(/已保存 \d{2}:\d{2}/)).toBeVisible();

  const autosaveContent = `${firstContent}\n\n自动保存标记 ${suffix}`;
  await page.fill('textarea[aria-label="Markdown 源码"]', autosaveContent);
  await expect(page.getByText("有未保存更改")).toBeVisible();

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("E2E 需要 DATABASE_URL");
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  try {
    let persisted = false;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const result = await db.query<{ content: string }>("select content from posts where slug=$1", [SLUG]);
      if (result.rows[0]?.content.includes(`自动保存标记 ${suffix}`)) {
        persisted = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect(persisted).toBe(true);
  } finally {
    await db.end().catch(() => {});
  }

  await page.getByRole("button", { name: "发布文章" }).first().click();
  await expect(page.getByText("已发布", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "更新发布" })).toBeVisible();

  const publicResponse = await page.request.get(`/posts/${SLUG}`);
  expect(publicResponse.status()).toBe(200);
  const publicHtml = await publicResponse.text();
  expect(publicHtml).toContain(`P1-08 验收`);

  await page.screenshot({ path: `${SHOT_DIR}/editor-desktop-light.png`, fullPage: true });

  await page.getByRole("button", { name: "全屏编辑" }).click();
  await expect(page.locator(".fixed.inset-0").first()).toBeVisible();
  await expectMermaidRendered(page);
  await page.screenshot({ path: `${SHOT_DIR}/editor-fullscreen-light.png`, fullPage: false });
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: /切换到深色主题/ }).first().click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expectMermaidRendered(page);
  await page.screenshot({ path: `${SHOT_DIR}/editor-desktop-dark.png`, fullPage: true });

  await page.getByRole("button", { name: /切换到浅色主题/ }).first().click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "预览" }).click();
  await expect(page.getByRole("tab", { name: "预览" })).toHaveAttribute("aria-selected", "true");
  await expectMermaidRendered(page);
  await page.screenshot({ path: `${SHOT_DIR}/editor-mobile-light.png`, fullPage: false });
  await page.locator(".article-body").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOT_DIR}/editor-mobile-preview.png`, fullPage: false });
  await page.setViewportSize({ width: 1440, height: 960 });

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "归档" }).first().click();
  await expect(page.getByText("已归档", { exact: true }).first()).toBeVisible();
  expect((await page.request.get(`/posts/${SLUG}`)).status()).toBe(404);

  await page.getByRole("button", { name: "恢复发布" }).first().click();
  await expect(page.getByText("已发布", { exact: true }).first()).toBeVisible();
  expect((await page.request.get(`/posts/${SLUG}`)).status()).toBe(200);

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "归档" }).first().click();
  await expect(page.getByText("已归档", { exact: true }).first()).toBeVisible();

  await page.goto("/admin/audit");
  await expect(page.getByRole("heading", { name: "操作审计" })).toBeVisible();
  await expect(page.getByText("content.post.archive").first()).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/audit-desktop.png`, fullPage: true });
});

test("已发布文章修改不会自动写入公开内容，手动更新才发布", async ({ page }) => {
  test.setTimeout(150_000);
  await login(page);
  const stamp = Date.now().toString();
  const slug = `published-autosave-${stamp}`;
  const publicFirst = `公开正文第一版 ${stamp}`;
  const draftMarker = `草稿自动保存标记 ${stamp}`;
  const leaked = `不应自动公开的修改 ${stamp}`;
  const updatedTitle = `已发布修改标题 ${stamp}`;

  await page.goto("/admin/posts/new");
  await page.fill("#post-title", `已发布自动保存保护 ${stamp}`);
  await page.fill("#post-slug", slug);
  await page.fill('textarea[aria-label="Markdown 源码"]', publicFirst);
  await page.getByRole("button", { name: "保存草稿" }).first().click();
  await expect(page).toHaveURL(/\/admin\/posts\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const editorUrl = page.url();
  const postId = editorUrl.split("/").pop()!;

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("E2E 需要 DATABASE_URL");
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  try {
    // 先取得真实 autosave Server Action 的 action id 与请求体，供后面直接重放。
    const automaticRequest = page.waitForRequest(
      (request) => request.method() === "POST" && Boolean(request.headers()["next-action"]),
      { timeout: 30_000 },
    );
    await page.fill('textarea[aria-label="Markdown 源码"]', `${publicFirst}\n\n${draftMarker}`);
    const captured = await automaticRequest;
    const actionId = captured.headers()["next-action"];
    const capturedPayload = JSON.parse(captured.postData() || "[]")[0] as Record<string, unknown>;
    if (!actionId || !capturedPayload) throw new Error("未能捕获 autosave Server Action");

    let draftSaved = false;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const result = await db.query<{ content: string }>("select content from posts where id=$1", [postId]);
      if (result.rows[0]?.content.includes(draftMarker)) {
        draftSaved = true;
        break;
      }
      await page.waitForTimeout(250);
    }
    expect(draftSaved, "草稿自动保存应正常写入数据库").toBe(true);

    await page.getByRole("button", { name: "发布文章" }).first().click();
    await expect(page.getByText("已发布", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("published-autosave-notice")).toContainText("不会自动保存");
    await expect(page.getByRole("button", { name: "保存更改" })).toHaveCount(0);

    const before = await db.query<{ title: string; content: string; status: string; updatedAt: Date }>(
      'select title, content, status, updated_at as "updatedAt" from posts where id=$1',
      [postId],
    );
    expect(before.rows[0]?.status).toBe("PUBLISHED");
    const originalContent = before.rows[0]!.content;
    const originalTitle = before.rows[0]!.title;
    const publicBefore = await page.request.get(`/posts/${slug}`);
    expect(publicBefore.status()).toBe(200);
    expect(await publicBefore.text()).toContain(publicFirst);

    await page.fill("#post-title", updatedTitle);
    await page.fill('textarea[aria-label="Markdown 源码"]', leaked);
    await expect(page.getByText("有未保存更改")).toBeVisible();
    await page.waitForTimeout(2_600); // 超过 1600ms 自动保存周期

    const afterWait = await db.query<{ title: string; content: string; updatedAt: Date }>(
      'select title, content, updated_at as "updatedAt" from posts where id=$1',
      [postId],
    );
    expect(afterWait.rows[0]?.content).toBe(originalContent);
    expect(afterWait.rows[0]?.title).toBe(originalTitle);
    expect(afterWait.rows[0]?.updatedAt.getTime()).toBe(before.rows[0]!.updatedAt.getTime());
    const publicUnchanged = await page.request.get(`/posts/${slug}`);
    expect(publicUnchanged.status()).toBe(200);
    expect(await publicUnchanged.text()).not.toContain(leaked);

    // 离开保护：取消后留在编辑器，确认后进入列表；重新打开应恢复本地草稿。
    const cancelDialog = page.waitForEvent("dialog");
    await page.evaluate(() => window.history.back());
    const leaveDialog = await cancelDialog;
    await leaveDialog.dismiss();
    await expect(page).toHaveURL(editorUrl);
    await expect(page.locator('textarea[aria-label="Markdown 源码"]')).toHaveValue(leaked);

    // 已发布文章仍受离开保护；确认离开后重新进入应恢复本地草稿。
    const acceptDialog = page.waitForEvent("dialog");
    const navigateToList = page.goto("/admin/posts");
    await (await acceptDialog).accept();
    await navigateToList;
    await expect(page).toHaveURL(/\/admin\/posts$/, { timeout: 30_000 });
    await page.locator(`a[href="/admin/posts/${postId}"]`).first().click();
    await expect(page).toHaveURL(editorUrl);
    await expect(page.getByText(/已恢复上次未保存的草稿/)).toBeVisible();
    await expect(page.locator('textarea[aria-label="Markdown 源码"]')).toHaveValue(leaked);
    await expect(page.getByTestId("published-autosave-notice")).toBeVisible();

    // 直接重放 autosave Server Action，服务端必须独立拒绝，不依赖前端禁用。
    const fresh = await db.query<{
      title: string;
      content: string;
      summary: string | null;
      categoryId: string | null;
      isPinned: boolean;
      status: string;
      updatedAt: Date;
      tagIds: string[];
    }>(
      `select p.title, p.content, p.summary, p.category_id as "categoryId", p.is_pinned as "isPinned",
              p.status, p.updated_at as "updatedAt",
              coalesce(array_agg(pt.tag_id::text order by pt.tag_id) filter (where pt.tag_id is not null), '{}') as "tagIds"
         from posts p left join post_tags pt on pt.post_id = p.id
        where p.id=$1 group by p.id`,
      [postId],
    );
    const snapshot = fresh.rows[0]!;
    const taxonomy = await db.query<{ categoryId: string | null; tagId: string | null }>(
      'select (select id from categories order by id limit 1) as "categoryId", (select id from tags order by id limit 1) as "tagId"',
    );
    const response = await page.request.post(editorUrl, {
      headers: {
        "next-action": actionId,
        "content-type": "text/plain;charset=UTF-8",
        accept: "text/x-component",
        origin: new URL(editorUrl).origin,
        "sec-fetch-site": "same-origin",
        referer: editorUrl,
      },
      data: JSON.stringify([
        {
          ...capturedPayload,
          id: postId,
          title: "越权自动保存标题",
          slug,
          summary: "越权自动保存摘要",
          content: "越权自动保存正文，不得写入公开记录",
          categoryId: taxonomy.rows[0]?.categoryId ?? null,
          tagIds: taxonomy.rows[0]?.tagId ? [taxonomy.rows[0].tagId] : [],
          isPinned: !snapshot.isPinned,
          operation: "autosave",
          expectedUpdatedAt: snapshot.updatedAt.toISOString(),
        },
      ]),
    });
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain("已发布文章不支持自动保存");
    const afterAction = await db.query<{
      title: string;
      content: string;
      summary: string | null;
      categoryId: string | null;
      isPinned: boolean;
      status: string;
      updatedAt: Date;
      tagIds: string[];
    }>(
      `select p.title, p.content, p.summary, p.category_id as "categoryId", p.is_pinned as "isPinned",
              p.status, p.updated_at as "updatedAt",
              coalesce(array_agg(pt.tag_id::text order by pt.tag_id) filter (where pt.tag_id is not null), '{}') as "tagIds"
         from posts p left join post_tags pt on pt.post_id = p.id
        where p.id=$1 group by p.id`,
      [postId],
    );
    const after = afterAction.rows[0]!;
    expect(after.title).toBe(snapshot.title);
    expect(after.content).toBe(snapshot.content);
    expect(after.summary).toBe(snapshot.summary);
    expect(after.categoryId).toBe(snapshot.categoryId);
    expect(after.isPinned).toBe(snapshot.isPinned);
    expect(after.status).toBe(snapshot.status);
    expect(after.updatedAt.getTime()).toBe(snapshot.updatedAt.getTime());
    expect(after.tagIds).toEqual(snapshot.tagIds);
    const publicAfterAction = await page.request.get(`/posts/${slug}`);
    expect(await publicAfterAction.text()).not.toContain("越权自动保存正文");

    // 只有明确“更新发布”才更新公开内容。
    await page.getByRole("button", { name: "更新发布" }).first().click();
    await expect(page.getByText(/已保存 \d{2}:\d{2}/)).toBeVisible({ timeout: 30_000 });
    const published = await db.query<{ title: string; content: string }>(
      "select title, content from posts where id=$1",
      [postId],
    );
    expect(published.rows[0]?.content).toBe(leaked);
    expect(published.rows[0]?.title).toBe(updatedTitle);
    await expect
      .poll(async () => (await page.request.get(`/posts/${slug}`)).text(), { timeout: 30_000 })
      .toContain(leaked);
  } finally {
    await db.end().catch(() => {});
  }
});

test("首次保存期间的新输入不会因跳转丢失", async ({ page }) => {
  await login(page);
  await page.goto("/admin/posts/new");
  const stamp = Date.now().toString();
  await page.fill("#post-title", `首次保存竞态 ${stamp}`);
  await page.fill("#post-slug", `first-save-${stamp}`);
  await page.fill('textarea[aria-label="Markdown 源码"]', "第一段：保存请求已发出。");

  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/admin/posts/new", async (route) => {
    const request = route.request();
    if (request.method() === "POST" && request.headers()["next-action"]) {
      await gate;
    }
    await route.continue();
  });

  const requestSeen = page.waitForRequest(
    (request) => request.method() === "POST" && request.url().includes("/admin/posts/new"),
  );
  await page.getByRole("button", { name: "保存草稿" }).first().click();
  await requestSeen;
  await page.fill('textarea[aria-label="Markdown 源码"]', "第一段：保存请求已发出。\n\n第二段：请求返回前继续输入。");
  release();

  await expect(page).toHaveURL(/\/admin\/posts\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.locator('textarea[aria-label="Markdown 源码"]')).toHaveValue(/第二段：请求返回前继续输入/);
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("E2E 需要 DATABASE_URL");
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  try {
    const result = await db.query<{ content: string }>("select content from posts where slug=$1", [`first-save-${stamp}`]);
    expect(result.rows[0]?.content).toContain("第二段：请求返回前继续输入");
  } finally {
    await db.end().catch(() => {});
  }
  await page.unroute("**/admin/posts/new");
});

test("浏览器后退会确认且取消后保留未保存正文", async ({ page }) => {
  await login(page);
  await page.goto("/admin/posts");
  await page.getByRole("link", { name: "新建文章" }).click();
  await expect(page).toHaveURL(/\/admin\/posts\/new$/);
  await page.fill("#post-title", `后退保护 ${suffix}`);
  const body = "后退保护：这段正文不能因为浏览器后退而丢失。";
  await page.fill('textarea[aria-label="Markdown 源码"]', body);
  await expect(page.getByText("有未保存更改")).toBeVisible();

  let message = "";
  page.once("dialog", async (dialog) => {
    message = dialog.message();
    await dialog.dismiss();
  });
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(/\/admin\/posts\/new$/, { timeout: 10_000 });
  expect(message).toContain("未保存");
  await expect(page.locator('textarea[aria-label="Markdown 源码"]')).toHaveValue(body);
});

test("首次保存后的详情导航期间编辑被锁定", async ({ page }) => {
  await login(page);
  await page.goto("/admin/posts/new");
  const stamp = Date.now().toString();
  await page.fill("#post-title", `导航锁 ${stamp}`);
  await page.fill("#post-slug", `nav-lock-${stamp}`);
  await page.fill('textarea[aria-label="Markdown 源码"]', "保存成功后等待详情页。");

  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/admin\/posts\/[0-9a-f-]{36}(?:\?.*)?$/, async (route) => {
    const request = route.request();
    if (request.method() === "GET" && request.headers()["rsc"] === "1") {
      await gate;
    }
    await route.continue();
  });

  await page.getByRole("button", { name: "保存草稿" }).first().click();
  await expect(page.getByText("正在打开文章…")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('textarea[aria-label="Markdown 源码"]')).toBeDisabled();
  await expect(page.locator("#post-title")).toBeDisabled();
  await expect(page.locator("#post-summary")).toBeDisabled();
  release();
  await expect(page).toHaveURL(/\/admin\/posts\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await page.unroute(/\/admin\/posts\/[0-9a-f-]{36}(?:\?.*)?$/);
});

test("版本冲突时保留旧草稿并提供人工合并入口", async ({ page }) => {
  await login(page);
  await page.goto("/admin/posts");
  const firstLink = page.locator('table tbody tr a[href^="/admin/posts/"]').first();
  await expect(firstLink).toBeVisible();
  await firstLink.click();
  await expect(page).toHaveURL(/\/admin\/posts\/[0-9a-f-]{36}$/);
  const postId = page.url().split("/").pop() ?? "";
  const textarea = page.locator('textarea[aria-label="Markdown 源码"]');
  const originalContent = await textarea.inputValue();
  const draftKey = `synapse-admin-draft:${postId}`;
  await textarea.fill("冲突草稿：这是旧版本未保存正文。");
  await expect(page.getByText("有未保存更改")).toBeVisible();
  await page.waitForFunction((key) => window.sessionStorage.getItem(key), draftKey);

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("E2E 需要 DATABASE_URL");
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  try {
    await db.query("update posts set content=$1, updated_at=now() where id=$2", ["服务器新版本正文", postId]);
    // 方案 A 取消后退不再 reload 编辑器；离开后重新打开文章才会读取服务器新版本。
    page.once("dialog", (dialog) => dialog.accept());
    await page.evaluate(() => window.history.back());
    await expect(page).toHaveURL(/\/admin\/posts$/, { timeout: 10_000 });
    await page.locator(`a[href="/admin/posts/${postId}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`/admin/posts/${postId}$`), { timeout: 10_000 });
    await expect(page.getByText(/检测到 .*基于旧版本的未保存草稿/)).toBeVisible();
    await expect(textarea).toHaveValue("服务器新版本正文");
    await page.getByText(/查看冲突草稿 1/).click();
    await expect(page.getByText("冲突草稿：这是旧版本未保存正文。")).toBeVisible();
    await expect(page.getByRole("button", { name: /复制草稿 1/ })).toBeVisible();
  } finally {
    await db.query("update posts set content=$1, updated_at=now() where id=$2", [originalContent, postId]).catch(() => {});
    await db.end().catch(() => {});
  }
});


test("连续两次版本冲突不会覆盖上一份未处理草稿", async ({ page }) => {
  await login(page);
  await page.goto("/admin/posts");
  const firstLink = page.locator('table tbody tr a[href^="/admin/posts/"]').first();
  await expect(firstLink).toBeVisible();
  await firstLink.click();
  await expect(page).toHaveURL(/\/admin\/posts\/[0-9a-f-]{36}$/);
  const postId = page.url().split("/").pop() ?? "";
  const textarea = page.locator('textarea[aria-label="Markdown 源码"]');
  const originalContent = await textarea.inputValue();
  const draftKey = `synapse-admin-draft:${postId}`;
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("E2E 需要 DATABASE_URL");
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  try {
    await textarea.fill("第一份冲突草稿：不能被第二次冲突覆盖。");
    await page.waitForFunction((key) => window.sessionStorage.getItem(key), draftKey);
    await db.query("update posts set content=$1, updated_at=now() where id=$2", ["服务器版本二", postId]);
    page.once("dialog", (dialog) => dialog.accept());
    await page.evaluate(() => window.history.back());
    await expect(page).toHaveURL(/\/admin\/posts$/, { timeout: 10_000 });
    await page.locator(`a[href="/admin/posts/${postId}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`/admin/posts/${postId}$`), { timeout: 10_000 });
    await expect(page.getByText(/检测到 .*基于旧版本的未保存草稿/)).toBeVisible();

    await textarea.fill("第二份冲突草稿：服务器又更新了一次。");
    await page.waitForFunction((key) => window.sessionStorage.getItem(key), draftKey);
    await db.query("update posts set content=$1, updated_at=now() where id=$2", ["服务器版本三", postId]);
    page.once("dialog", (dialog) => dialog.accept());
    await page.evaluate(() => window.history.back());
    await expect(page).toHaveURL(/\/admin\/posts$/, { timeout: 10_000 });
    await page.locator(`a[href="/admin/posts/${postId}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`/admin/posts/${postId}$`), { timeout: 10_000 });
    await expect(page.getByText(/检测到 2 份基于旧版本的未保存草稿/)).toBeVisible();
    await page.getByText(/查看冲突草稿 1/).click();
    await expect(page.getByText("第一份冲突草稿：不能被第二次冲突覆盖。")).toBeVisible();
    await page.getByText(/查看冲突草稿 2/).click();
    await expect(page.getByText("第二份冲突草稿：服务器又更新了一次。")).toBeVisible();
  } finally {
    await db.query("update posts set content=$1, updated_at=now() where id=$2", [originalContent, postId]).catch(() => {});
    await db.end().catch(() => {});
  }
});

test("sessionStorage 不可用时取消后退仍保留草稿", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Storage.prototype, "setItem", {
      configurable: true,
      value() {
        throw new DOMException("QuotaExceededError", "QuotaExceededError");
      },
    });
  });
  await login(page);
  await page.goto("/admin/posts");
  const firstLink = page.locator('table tbody tr a[href^="/admin/posts/"]').first();
  await expect(firstLink).toBeVisible();
  await firstLink.click();
  await expect(page).toHaveURL(/\/admin\/posts\/[0-9a-f-]{36}$/);
  const postId = page.url().split("/").pop() ?? "";
  const textarea = page.locator('textarea[aria-label="Markdown 源码"]');
  const originalContent = await textarea.inputValue();
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("E2E 需要 DATABASE_URL");
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  try {
    await textarea.fill("存储失败兜底草稿：window.name 必须保住我。");
    await page.waitForFunction(() => window.name.includes("存储失败兜底草稿"), undefined, { timeout: 10_000 });
    await db.query("update posts set content=$1, updated_at=now() where id=$2", ["服务器版本四", postId]);
    page.once("dialog", (dialog) => dialog.accept());
    await page.evaluate(() => window.history.back());
    await expect(page).toHaveURL(/\/admin\/posts$/, { timeout: 10_000 });
    await page.locator(`a[href="/admin/posts/${postId}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`/admin/posts/${postId}$`), { timeout: 10_000 });
    await expect(page.getByText(/检测到 .*基于旧版本的未保存草稿/)).toBeVisible();
    await page.getByText(/查看冲突草稿 1/).click();
    await expect(page.getByText("存储失败兜底草稿：window.name 必须保住我。")).toBeVisible();
  } finally {
    await db.query("update posts set content=$1, updated_at=now() where id=$2", [originalContent, postId]).catch(() => {});
    await db.end().catch(() => {});
  }
});



test("双存储失败时取消后退保留内存正文并提示复制", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Storage.prototype, "setItem", {
      configurable: true,
      value() {
        throw new DOMException("QuotaExceededError", "QuotaExceededError");
      },
    });
    try {
      Object.defineProperty(window, "name", {
        configurable: true,
        get() {
          return "";
        },
        set() {
          throw new DOMException("SecurityError", "SecurityError");
        },
      });
    } catch {
      // ignore
    }
  });
  await login(page);
  await page.goto("/admin/posts");
  const firstLink = page.locator('table tbody tr a[href^="/admin/posts/"]').first();
  await expect(firstLink).toBeVisible();
  await firstLink.click();
  await expect(page).toHaveURL(/\/admin\/posts\/[0-9a-f-]{36}$/);
  const postId = page.url().split("/").pop() ?? "";
  const textarea = page.locator('textarea[aria-label="Markdown 源码"]');
  const unique = "双存储失败草稿：取消后退必须保留在内存。";
  await textarea.fill(unique);
  await page.evaluate(() => {
    (window as unknown as { __editorMarker?: number }).__editorMarker = Math.random();
  });
  await expect(page.getByText(/本地草稿无法写入/)).toBeVisible();
  await expect(page.getByRole("button", { name: "复制正文" })).toBeVisible();

  page.once("dialog", (dialog) => dialog.dismiss());
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${postId}$`), { timeout: 10_000 });
  await expect(textarea).toHaveValue(unique);
  const marker = await page.evaluate(() => (window as unknown as { __editorMarker?: number }).__editorMarker);
  expect(marker).toBeGreaterThan(0);
});

test("取消前进也会回到编辑器并保留正文", async ({ page }) => {
  await login(page);
  await page.goto("/admin/posts");
  const firstLink = page.locator('table tbody tr a[href^="/admin/posts/"]').first();
  await expect(firstLink).toBeVisible();
  await firstLink.click();
  await expect(page).toHaveURL(/\/admin\/posts\/[0-9a-f-]{36}$/);
  const postId = page.url().split("/").pop() ?? "";

  await page.getByRole("link", { name: "标签管理" }).click();
  await expect(page).toHaveURL(/\/admin\/tags$/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${postId}$`));

  const textarea = page.locator('textarea[aria-label="Markdown 源码"]');
  const unique = "取消前进草稿：必须回到编辑器而不是继续前进。";
  await textarea.fill(unique);
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.evaluate(() => window.history.forward());
  await expect(page).toHaveURL(new RegExp(`/admin/posts/${postId}$`), { timeout: 10_000 });
  await expect(textarea).toHaveValue(unique);
});

test("Markdown 预览接口要求管理员会话、CSRF 与同源，并清洗恶意 HTML", async ({ page, browser }) => {
  await login(page);
  await page.goto("/admin/posts/new");
  const baseURL = test.info().project.use.baseURL ?? "http://127.0.0.1:3000";
  const csrf = await page.locator('input[name="csrfToken"]').first().inputValue();
  const payload = { content: "## 安全预览\n\n<script>window.__xss=1</script><img src=x onerror=alert(1)>" };

  const noToken = await page.request.post("/api/admin/markdown/preview", {
    data: payload,
    headers: { origin: baseURL },
  });
  expect(noToken.status()).toBe(403);

  const anonymous = await browser.newContext();
  const anonymousPage = await anonymous.newPage();
  const noSession = await anonymousPage.request.post("/api/admin/markdown/preview", {
    data: payload,
    headers: { origin: baseURL, "x-csrf-token": csrf },
  });
  expect(noSession.status()).toBe(401);
  await anonymous.close();

  const valid = await page.request.post("/api/admin/markdown/preview", {
    data: payload,
    headers: { origin: baseURL, "x-csrf-token": csrf },
  });
  expect(valid.status()).toBe(200);
  const body = (await valid.json()) as { html: string };
  expect(body.html).toContain("安全预览");
  expect(body.html).not.toContain("<script");
  expect(body.html).not.toContain("onerror");
});

test("分类与标签后台创建、保存和删除", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await login(page);

  await page.goto("/admin/categories");
  await page.fill("#new-category-name", `E2E 分类 ${suffix}`);
  await page.fill("#new-category-slug", `e2e-category-${suffix}`);
  await page.fill("#new-category-description", "P1-08/P1-09 分类验收");
  await page.getByRole("button", { name: "创建分类" }).click();
  await expect(page.getByText("已保存。")).toBeVisible();
  const categoryRow = page.getByTestId("taxonomy-row").filter({ hasText: `E2E 分类 ${suffix}` });
  await expect(categoryRow).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/categories-desktop.png`, fullPage: true });
  page.once("dialog", (dialog) => dialog.accept());
  await categoryRow.getByRole("button", { name: "删除" }).click();
  await expect(page.getByText("已删除。")).toBeVisible();

  await page.goto("/admin/tags");
  await page.fill("#new-tag-name", `E2E 标签 ${suffix}`);
  await page.fill("#new-tag-slug", `e2e-tag-${suffix}`);
  await page.getByRole("button", { name: "创建标签" }).click();
  await expect(page.getByText("已保存。")).toBeVisible();
  const tagRow = page.getByTestId("taxonomy-row").filter({ hasText: `E2E 标签 ${suffix}` });
  await expect(tagRow).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/tags-desktop.png`, fullPage: true });
  page.once("dialog", (dialog) => dialog.accept());
  await tagRow.getByRole("button", { name: "删除" }).click();
  await expect(page.getByText("已删除。")).toBeVisible();
});

test("文章列表与编辑器移动端独立布局", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await login(page);
  await page.goto("/admin/posts");
  await expect(page.locator("details summary")).toContainText("菜单");
  await expect(page.locator("table").first()).toBeHidden();
  await page.screenshot({ path: `${SHOT_DIR}/posts-mobile-light.png`, fullPage: true });
  await ctx.close();
});
