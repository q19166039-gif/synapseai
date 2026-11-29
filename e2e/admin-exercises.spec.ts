import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { loginAsAdmin } from "./helpers/admin-auth";

test.describe.configure({ mode: "serial" });
test.setTimeout(180_000);

const SHOT_DIR = "docs/p2-03-04/screenshots";
const COURSE_TITLE = "软件架构设计入门（学习中心样本）";
const LESSON_TITLE = "第一节：公开课程阅读";
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
const PROMPT = `## E2E 管理题 ${suffix}\n\n以下哪项是后台习题的唯一入口？`;
const UPDATED_PROMPT = `## E2E 管理题 ${suffix}（已显式更新）\n\n已发布题目修改必须显式保存。`;
let exerciseId = "";

test.beforeAll(() => {
  mkdirSync(SHOT_DIR, { recursive: true });
});

async function login(page: Page) {
  await loginAsAdmin(page);
}

test("后台习题列表、新建、预览、关联、发布与公开读取", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await login(page);

  await page.goto("/admin/exercises");
  await expect(page.getByRole("heading", { name: "习题管理" })).toBeVisible();
  await expect(page.getByRole("link", { name: "新建习题" })).toBeVisible();
  await expect(page.getByText("全部习题")).toBeVisible();
  await expect(page.getByText("E2E 管理题", { exact: false })).toHaveCount(0);
  await expect(page.getByText("以下哪一项是公开课程的主数据来源", { exact: false }).first()).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/admin-exercises-list-light.png`, fullPage: true });

  await page.goto("/admin/exercises/new");
  await expect(page.getByRole("heading", { name: "新建习题" })).toBeVisible();
  await page.locator('textarea[name="prompt"]').fill(PROMPT);
  await page.locator('textarea[name="explanation"]').fill("后台维护题干、选项、正确答案与解析；公开页面只拿题面。");
  await page.getByLabel("选项 A").fill("后台习题管理");
  await page.getByLabel("选项 B").fill("公开页面预置 JSON");
  await page.locator('input[type="radio"][name="correct-choice-new-1"]').check();
  await page.getByRole("button", { name: "创建草稿" }).click();

  await expect(page).toHaveURL(/\/admin\/exercises\/[0-9a-f-]{36}/, { timeout: 30_000 });
  exerciseId = page.url().match(/\/admin\/exercises\/([0-9a-f-]{36})/)![1]!;
  await expect(page.getByRole("status")).toContainText("习题草稿已创建");
  await expect(page.getByText("草稿", { exact: true }).first()).toBeVisible();
  await expect(page.locator('select[name="type"]')).toHaveValue("SINGLE_CHOICE");
  const createdChoices = JSON.parse(await page.locator('input[name="choicesJson"]').inputValue()) as Array<{ id?: string }>;
  expect(createdChoices).toHaveLength(2);
  expect(createdChoices.every((choice) => /^[0-9a-f-]{36}$/.test(choice.id ?? ""))).toBe(true);
  await page.screenshot({ path: `${SHOT_DIR}/admin-exercise-editor-light.png`, fullPage: true });

  await page.goto(`/admin/exercises/${exerciseId}/preview`);
  await expect(page.getByText("后台习题管理", { exact: false })).toBeVisible();
  await expect(page.getByText("正确", { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/admin-exercise-preview-light.png`, fullPage: true });

  await page.goto(`/admin/exercises/${exerciseId}`);
  const form = page.locator("form").filter({ hasText: COURSE_TITLE }).first();
  await expect(form).toBeVisible();
  const optionValue = await form.locator("option").filter({ hasText: LESSON_TITLE }).getAttribute("value");
  expect(optionValue).toBeTruthy();
  await form.locator('select[name="lessonId"]').selectOption(optionValue!);
  await form.getByRole("button", { name: "关联" }).click();
  await expect(page.getByRole("status")).toContainText("习题已关联到指定章节", { timeout: 30_000 });
  await expect(page.getByText(LESSON_TITLE, { exact: false }).first()).toBeVisible();

  page.on("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "发布习题" }).click();
  await expect(page.getByRole("status")).toContainText("习题已发布", { timeout: 30_000 });
  await expect(page.getByText("已发布", { exact: true }).first()).toBeVisible();

  await page.goto("/learn/e2e-learn-course/e2e-learn-lesson-one");
  await expect(page.locator("#exercises article")).toHaveCount(5);
  await expect(page.getByText(`E2E 管理题 ${suffix}`, { exact: false })).toBeVisible();
  const html = await page.content();
  expect(html).not.toContain("后台维护题干");
  expect(html).not.toContain("isCorrect");
});

test("已发布习题显式更新、列表筛选、归档与公开隐藏", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await login(page);
  await page.goto(`/admin/exercises/${exerciseId}`);
  await expect(page.getByText("已发布题目禁止自动保存", { exact: false })).toBeVisible();
  await expect(page.locator('select[name="type"]')).toBeDisabled();

  await page.locator('textarea[name="prompt"]').fill(UPDATED_PROMPT);
  const beforeSave = JSON.parse(await page.locator('input[name="choicesJson"]').inputValue()) as Array<{ id?: string }>;
  await page.getByRole("button", { name: "显式保存" }).click();
  await expect(page.getByRole("status")).toContainText("习题内容已显式保存", { timeout: 30_000 });
  await expect(page.getByText(/v[2-9]/).first()).toBeVisible();
  const afterSave = JSON.parse(await page.locator('input[name="choicesJson"]').inputValue()) as Array<{ id?: string }>;
  expect(afterSave.map((choice) => choice.id)).toEqual(beforeSave.map((choice) => choice.id));

  await page.goto("/admin/exercises");
  await page.getByLabel("搜索习题题干").fill(UPDATED_PROMPT.slice(0, 18));
  await page.getByLabel("按习题状态筛选").selectOption("PUBLISHED");
  await page.getByLabel("按题型筛选").selectOption("SINGLE_CHOICE");
  await page.getByRole("button", { name: "筛选" }).click();
  await expect(page.getByText(`E2E 管理题 ${suffix}`, { exact: false }).first()).toBeVisible();
  await expect(page.getByText("1 道习题", { exact: false })).toBeVisible();

  await page.goto(`/learn/e2e-learn-course/e2e-learn-lesson-one`);
  await expect(page.getByText(`E2E 管理题 ${suffix}（已显式更新）`, { exact: false })).toBeVisible();

  await page.goto(`/admin/exercises/${exerciseId}`);
  page.on("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "归档习题" }).click();
  await expect(page.getByRole("status")).toContainText("习题已归档", { timeout: 30_000 });
  await expect(page.getByText("已归档", { exact: true }).first()).toBeVisible();

  await page.goto("/learn/e2e-learn-course/e2e-learn-lesson-one");
  await expect(page.locator("#exercises article")).toHaveCount(4);
  await expect(page.getByText(`E2E 管理题 ${suffix}`, { exact: false })).toHaveCount(0);

  await page.goto(`/admin/exercises/${exerciseId}`);
  await page.getByRole("button", { name: "切换到深色主题" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.screenshot({ path: `${SHOT_DIR}/admin-exercise-detail-dark.png`, fullPage: true });

  await page.getByRole("button", { name: "切换到浅色主题" }).click();
  const response = await page.request.post(`/api/exercises/${exerciseId}/check`, {
    headers: { origin: new URL(page.url()).origin },
    data: {
      courseSlug: "e2e-learn-course",
      lessonSlug: "e2e-learn-lesson-one",
      choiceId: "00000000-0000-4000-8000-000000000501",
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
    },
  });
  expect(response.status()).toBe(404);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/exercises");
  await expect(page.getByRole("heading", { name: "习题管理" })).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/admin-exercises-mobile.png`, fullPage: true });
});
