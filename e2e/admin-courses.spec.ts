import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { loginAsAdmin } from "./helpers/admin-auth";

test.describe.configure({ mode: "serial" });
test.setTimeout(180_000);

const SHOT_DIR = "docs/p2-01-02/screenshots";
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
const COURSE_SLUG = `p2-course-${suffix}`;
const LESSON_SLUG = `api-communication-${suffix}`;
const COURSE_TITLE = "软件架构设计入门（P2 验收）";
const LESSON_TITLE = "第七课：API 与网络通信";
let courseId = "";
let lessonId = "";

test.beforeAll(() => {
  mkdirSync(SHOT_DIR, { recursive: true });
});

async function login(page: Page) {
  await loginAsAdmin(page);
}

async function dbClient(): Promise<Client> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("E2E 需要 DATABASE_URL");
  const client = new Client({ connectionString });
  await client.connect();
  return client;
}

test("后台课程创建、分组、章节编辑与发布", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await login(page);

  await page.goto("/admin/courses");
  await expect(page.getByRole("heading", { name: "课程管理" })).toBeVisible();
  await expect(page.getByRole("link", { name: "新建课程" })).toBeVisible();

  await page.goto("/admin/courses/new");
  await page.fill("#course-title", COURSE_TITLE);
  await page.fill("#course-slug", COURSE_SLUG);
  await page.fill("#course-summary", "面向 AI 时代的软件设计与开发管理。");
  await page.fill("#course-description", "从程序运行流程、状态机和模块接口出发，逐步理解 API、数据库与系统架构。");
  await page.selectOption("#course-difficulty", "BEGINNER");
  await page.getByRole("button", { name: "创建课程草稿" }).click();

  await expect(page).toHaveURL(/\/admin\/courses\/[0-9a-f-]{36}/, { timeout: 30_000 });
  courseId = page.url().match(/\/admin\/courses\/([0-9a-f-]{36})/)![1]!;
  await expect(page.getByRole("heading", { name: COURSE_TITLE })).toBeVisible();
  await expect(page.getByText("草稿", { exact: true }).first()).toBeVisible();

  await page.fill('[aria-label="新分组标题"]', "模块一 · 基础");
  await page.fill('[aria-label="新分组摘要"]', "课程的第一组基础章节。");
  await page.getByRole("button", { name: "新增分组" }).click();
  await expect(page.getByLabel("分组标题")).toHaveValue("模块一 · 基础", { timeout: 30_000 });
  await expect(page.getByText(/1 个分组/).first()).toBeVisible();

  const section = page
    .locator('input[aria-label="分组标题"]')
    .first()
    .locator("xpath=ancestor::section[1]");
  await section.locator("details summary").click();
  await section.getByLabel("新章节标题").fill(LESSON_TITLE);
  await section.getByLabel("新章节 slug").fill(LESSON_SLUG);
  await section.getByRole("button", { name: "创建草稿" }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/courses/${courseId}/lessons/[0-9a-f-]{36}`), { timeout: 30_000 });
  lessonId = page.url().match(/\/lessons\/([0-9a-f-]{36})/)![1]!;
  expect(lessonId).toMatch(/^[0-9a-f-]{36}$/);

  await expect(page.getByRole("heading", { name: LESSON_TITLE })).toBeVisible();
  await page.fill("#lesson-summary", "理解不同软件之间如何交换数据，以及接口在系统架构中的作用。");
  await page.fill("#lesson-objectives", "理解 API 的职责\n区分请求与响应\n知道接口在系统架构中的位置");
  await page.fill("#lesson-minutes", "25");
  const content = [
    "## 学习目标",
    "",
    "理解不同软件之间如何交换数据，以及接口在系统架构中的作用。",
    "",
    "- 客户端发起请求",
    "- 服务器返回响应",
    "",
    "```text",
    "客户端 --请求--> 服务器",
    "客户端 <--响应-- 服务器",
    "```",
    "",
    "> API 定义了系统之间的交互方式，而不是提升 CPU 性能。",
  ].join("\n");
  await page.fill('textarea[aria-label="Markdown 源码"]', content);
  await expect(page.locator(".article-body h2")).toContainText("学习目标", { timeout: 30_000 });

  await page.getByRole("button", { name: "保存草稿" }).click();
  await expect(page.getByText(/已保存 \d{2}:\d{2}/)).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${SHOT_DIR}/lesson-editor-desktop-light.png`, fullPage: true });

  await page.getByRole("button", { name: "发布章节" }).click();
  await expect(page.getByRole("button", { name: "保存更新" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("已发布", { exact: true }).first()).toBeVisible();
  await page.goto(`/admin/courses/${courseId}/lessons/${lessonId}`);
  await expect(page.getByRole("button", { name: "保存更新" })).toBeVisible();
  await expect(page.locator(".article-body h2")).toContainText("学习目标", { timeout: 30_000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${SHOT_DIR}/lesson-editor-published-light.png`, fullPage: true });

  await page.goto(`/admin/courses/${courseId}`);
  await expect(page.getByText(LESSON_TITLE).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "发布课程" })).toBeEnabled();
  await page.getByRole("button", { name: "发布课程" }).click();
  await expect(page.getByRole("button", { name: "归档课程" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("已发布", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("已发布章节").first()).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/course-structure-desktop-light.png`, fullPage: true });

  await page.goto("/admin/courses");
  await expect(page.getByRole("heading", { name: "课程管理" })).toBeVisible();
  await expect(page.getByText(COURSE_TITLE).first()).toBeVisible();
  await expect(page.locator("table tbody tr").first()).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/courses-list-desktop-light.png`, fullPage: true });

  const db = await dbClient();
  try {
    const course = await db.query<{ status: string; version: number }>(
      'select status, version from courses where slug=$1',
      [COURSE_SLUG],
    );
    expect(course.rows[0]?.status).toBe("PUBLISHED");
    const lesson = await db.query<{ status: string; content: string }>(
      'select status, content from lessons where course_id=$1 and slug=$2',
      [courseId, LESSON_SLUG],
    );
    expect(lesson.rows[0]?.status).toBe("PUBLISHED");
    expect(lesson.rows[0]?.content).toContain("API 定义了系统之间的交互方式");
  } finally {
    await db.end().catch(() => {});
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/admin/courses/${courseId}`);
  await page.screenshot({ path: `${SHOT_DIR}/course-structure-mobile-light.png`, fullPage: false });

  await page.goto(`/admin/courses/${courseId}/lessons/${lessonId}`);
  await page.getByRole("tab", { name: "预览" }).click();
  await expect(page.getByRole("tab", { name: "预览" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".article-body h2")).toContainText("学习目标");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${SHOT_DIR}/lesson-editor-mobile-preview.png`, fullPage: true });
});

test("已发布章节禁止自动保存，显式更新与归档恢复", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await login(page);

  await page.goto(`/admin/courses/${courseId}`);
  await expect(page.getByRole("heading", { name: COURSE_TITLE })).toBeVisible();
  await page.getByRole("link", { name: LESSON_TITLE }).first().click();
  await expect(page.getByRole("button", { name: "保存更新" })).toBeVisible();
  await expect(page.getByText(/已发布章节不会自动保存/)).toBeVisible();

  const db = await dbClient();
  try {
    const before = await db.query<{ content: string; version: number }>(
      'select content, version from lessons where course_id=$1 and slug=$2',
      [courseId, LESSON_SLUG],
    );
    const beforeContent = before.rows[0]!.content;
    const beforeVersion = before.rows[0]!.version;

    const leaked = `${beforeContent}\n\n自动保存不应写入 ${suffix}`;
    await page.fill('textarea[aria-label="Markdown 源码"]', leaked);
    await expect(page.getByText("有未保存更改").first()).toBeVisible();
    await page.waitForTimeout(2_600);

    const afterWait = await db.query<{ content: string; version: number }>(
      'select content, version from lessons where course_id=$1 and slug=$2',
      [courseId, LESSON_SLUG],
    );
    expect(afterWait.rows[0]?.content).toBe(beforeContent);
    expect(afterWait.rows[0]?.version).toBe(beforeVersion);

    const updated = `${beforeContent}\n\n显式更新标记 ${suffix}`;
    await page.fill('textarea[aria-label="Markdown 源码"]', updated);
    await page.getByRole("button", { name: "保存更新" }).click();
    await expect(page.getByText(/已保存 \d{2}:\d{2}/)).toBeVisible({ timeout: 30_000 });
    const afterSave = await db.query<{ content: string; version: number }>(
      'select content, version from lessons where course_id=$1 and slug=$2',
      [courseId, LESSON_SLUG],
    );
    expect(afterSave.rows[0]?.content).toContain(`显式更新标记 ${suffix}`);
    expect(afterSave.rows[0]?.version).toBe(beforeVersion + 1);
  } finally {
    await db.end().catch(() => {});
  }

  // C02：PUBLISHED 课程不能直接归档最后一个已发布章节，必须先归档课程。
  await page.getByRole("button", { name: "归档章节" }).click();
  await expect(page.getByText(/至少需要保留一个已发布章节/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "保存更新" })).toBeVisible();

  await page.goto(`/admin/courses/${courseId}`);
  await page.getByRole("button", { name: "归档课程" }).click();
  await expect(page.getByRole("button", { name: "恢复为草稿" }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("已归档", { exact: true }).first()).toBeVisible();

  // 课程归档后允许归档最后章节；随后直接 ARCHIVED → PUBLISHED。
  await page.goto(`/admin/courses/${courseId}/lessons/${lessonId}`);
  await page.getByRole("button", { name: "归档章节" }).click();
  await expect(page.getByRole("button", { name: "恢复为草稿" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "恢复并发布" })).toBeVisible();
  await expect(page.getByText(/归档章节只读/)).toBeVisible();
  await expect(page.locator("#lesson-title")).toBeDisabled();

  await page.getByRole("button", { name: "恢复并发布" }).click();
  await expect(page.getByRole("button", { name: "保存更新" })).toBeVisible({ timeout: 30_000 });

  await page.goto(`/admin/courses/${courseId}`);
  await page.getByRole("button", { name: "恢复为草稿" }).first().click();
  await expect(page.getByRole("button", { name: "发布课程" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "发布课程" }).click();
  await expect(page.getByRole("button", { name: "归档课程" })).toBeVisible({ timeout: 30_000 });
});
