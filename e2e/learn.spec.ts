import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

const SHOT_DIR = "docs/p2-03-04/screenshots";
const COURSE = "/learn/e2e-learn-course";
const LESSON = `${COURSE}/e2e-learn-lesson-one`;
const SINGLE_PROMPT = "以下哪一项是公开课程的主数据来源";
const MULTI_PROMPT = "以下哪些字段不应出现在公开题面接口";
const TRUE_FALSE_PROMPT = "匿名访客也可以阅读已发布课程并练习";
const FILL_PROMPT = "公开判题必须通过受限的";
const DRAFT_EXERCISE_ID = "00000000-0000-4000-8000-000000000405";

test.beforeAll(() => {
  mkdirSync(SHOT_DIR, { recursive: true });
});

async function expect404(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status()).toBe(404);
  await expect(page.locator("body")).toContainText(/页面不存在|404|not found/i);
}

function exercise(page: Page, text: string) {
  return page.locator("#exercises article").filter({ hasText: text }).first();
}

async function submit(page: Page, text: string) {
  await exercise(page, text).getByRole("button", { name: "提交答案" }).click();
}

test("公开学习中心只展示已发布课程并保持目录一致", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/learn");
  await expect(page.getByRole("heading", { name: "公开学习中心" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "软件架构设计入门（学习中心样本）" })).toBeVisible();
  const card = page.locator("article").filter({ hasText: "软件架构设计入门（学习中心样本）" }).first();
  await expect(card.getByText("1 个分组")).toBeVisible();
  await expect(card.getByText("2 节")).toBeVisible();
  await expect(card.getByText("26 分钟")).toBeVisible();
  await expect(page.getByText("草稿课程：不应公开")).toHaveCount(0);
  await expect(page.getByText("归档课程：不应公开")).toHaveCount(0);

  const home = await page.content();
  expect(home).not.toContain("草稿章节");
  expect(home).not.toContain("归档章节");
  expect(home).not.toContain("不应公开的正文");

  await page.screenshot({ path: `${SHOT_DIR}/learn-center-light.png`, fullPage: true });

  await page.getByRole("link", { name: "软件架构设计入门（学习中心样本）" }).click();
  await expect(page).toHaveURL(new RegExp(`${COURSE}$`));
  await expect(page.getByRole("heading", { name: "软件架构设计入门（学习中心样本）" })).toBeVisible();
  await expect(page.getByText("从第一节开始")).toBeVisible();
  await expect(page.getByRole("link", { name: /第一节：公开课程阅读/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /第二节：前后章节导航/ })).toBeVisible();
  await expect(page.getByText("草稿章节")).toHaveCount(0);
  await expect(page.getByText("归档章节")).toHaveCount(0);
  await page.screenshot({ path: `${SHOT_DIR}/learn-course-light.png`, fullPage: true });

  await expect404(page, "/learn/e2e-learn-draft-course");
  await expect404(page, "/learn/e2e-learn-archived-course");
  await expect404(page, `${COURSE}/e2e-learn-lesson-draft`);
  await expect404(page, `${COURSE}/e2e-learn-lesson-archived`);
});

test("章节阅读、公式、Mermaid、代码、导航与移动端布局", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(LESSON);
  await expect(page.getByRole("heading", { name: "第一节：公开课程阅读" })).toBeVisible();
  await expect(page.getByText("学习目标", { exact: true })).toBeVisible();
  await expect(page.getByText("约 18 分钟")).toBeVisible();
  await expect(page.getByText("4 道章节练习")).toBeVisible();
  await expect(page.locator(".article-body .katex").first()).toBeVisible();
  await expect(page.locator(".article-body .mermaid-canvas svg").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".article-body pre code").first()).toBeVisible();
  await expect(page.locator(".article-body script")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__learnXss)).toBeUndefined();

  await expect(page.getByRole("navigation", { name: "章节导航" }).getByText("下一节")).toBeVisible();
  await expect(page.getByRole("link", { name: /第二节：前后章节导航/ }).last()).toBeVisible();
  await page.getByRole("navigation", { name: "章节导航" }).getByRole("link", { name: /第二节：前后章节导航/ }).click();
  await expect(page).toHaveURL(new RegExp(`${COURSE}/e2e-learn-lesson-two$`));
  await expect(page.getByRole("navigation", { name: "章节导航" }).getByText("上一节")).toBeVisible();
  await page.getByRole("navigation", { name: "章节导航" }).getByRole("link", { name: /第一节：公开课程阅读/ }).click();
  await expect(page).toHaveURL(new RegExp(`${LESSON}$`));

  await expect(page.getByText("草稿题：不应出现在公开页面")).toHaveCount(0);
  await expect(page.getByText("归档题目：不应出现在公开页面")).toHaveCount(0);
  await expect(page.locator("#exercises article")).toHaveCount(4);
  expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__exerciseXss)).toBeUndefined();

  const html = await page.content();
  expect(html).not.toContain("answerData");
  expect(html).not.toContain("isCorrect");
  expect(html).not.toContain("explanationHtml");
  expect(html).not.toContain("课程结构由后台课程表提供");
  await page.screenshot({ path: `${SHOT_DIR}/learn-lesson-light.png`, fullPage: true });

  await page.getByRole("button", { name: "切换到深色主题" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.locator(".article-body .mermaid-canvas svg").first()).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: `${SHOT_DIR}/learn-lesson-dark.png`, fullPage: true });

  // 移动端折叠课程目录与单栏正文
  await page.getByRole("button", { name: "切换到浅色主题" }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText("课程目录：软件架构设计入门（学习中心样本）").first()).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/learn-lesson-mobile.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 960 });
});

test("四类习题支持匿名即时判题、重答与键盘操作", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(LESSON);

  const single = exercise(page, SINGLE_PROMPT);
  await single.getByText("后台课程结构").click();
  await submit(page, SINGLE_PROMPT);
  await expect(single.getByText("回答正确")).toBeVisible({ timeout: 30_000 });
  await expect(single.getByText("课程结构由后台课程表提供")).toBeVisible();
  await expect(single.getByRole("button", { name: "重新作答" })).toBeVisible();
  await single.getByRole("button", { name: "重新作答" }).click();
  await expect(single.getByText("回答正确")).toHaveCount(0);

  await single.getByText("前端打包的 JSON").click();
  await submit(page, SINGLE_PROMPT);
  await expect(single.getByText("这次没有答对")).toBeVisible({ timeout: 30_000 });
  await single.getByRole("button", { name: "重新作答" }).click();

  const multi = exercise(page, MULTI_PROMPT);
  await multi.locator("label").filter({ hasText: "正确答案" }).click();
  await multi.locator("label").filter({ hasText: "隐藏解析" }).click();
  await submit(page, MULTI_PROMPT);
  await expect(multi.getByText("回答正确")).toBeVisible({ timeout: 30_000 });
  await expect(multi.getByText("正确答案、解析与评分秘密字段只在后台/判题事务读取")).toBeVisible();

  const judge = exercise(page, TRUE_FALSE_PROMPT);
  await judge.locator("label").filter({ hasText: "正确" }).click();
  await submit(page, TRUE_FALSE_PROMPT);
  await expect(judge.getByText("回答正确")).toBeVisible({ timeout: 30_000 });

  const fill = exercise(page, FILL_PROMPT);
  await fill.getByPlaceholder("输入答案后提交").fill("  SERVER  ");
  await submit(page, FILL_PROMPT);
  await expect(fill.getByText("回答正确")).toBeVisible({ timeout: 30_000 });

  // 键盘：聚焦单选后使用空格选择并提交
  const keyboardSingle = exercise(page, SINGLE_PROMPT);
  await keyboardSingle.locator('input[type="radio"]').first().focus();
  await page.keyboard.press("Space");
  await expect(keyboardSingle.locator('input[type="radio"]').first()).toBeChecked();
  await keyboardSingle.getByRole("button", { name: "提交答案" }).focus();
  await page.keyboard.press("Enter");
  await expect(keyboardSingle.getByText("回答正确")).toBeVisible({ timeout: 30_000 });

  await page.evaluate(() => {
    const section = document.getElementById("exercises");
    if (section) window.scrollTo(0, section.offsetTop - 72);
  });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${SHOT_DIR}/learn-exercises-light.png`, fullPage: false });
});

test("判题接口隔离答案、拒绝非法输入并限制滥用", async ({ page }) => {
  await page.goto(LESSON);
  const origin = new URL(page.url()).origin;

  const publishPayload = await page.evaluate(async () => {
    const article = Array.from(document.querySelectorAll("#exercises article")).find((item) =>
      item.textContent?.includes("以下哪一项是公开课程的主数据来源"),
    );
    const choice = article?.querySelector<HTMLInputElement>('input[type="radio"]');
    if (!choice) throw new Error("missing single-choice option");
    const response = await fetch(`/api/exercises/${choice.name.replace(/^exercise-/, "")}/check`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ courseSlug: "e2e-learn-course", lessonSlug: "e2e-learn-lesson-one", choiceId: choice.value }),
    });
    return { status: response.status, body: await response.json() };
  });
  expect(publishPayload.status).toBe(200);
  expect(publishPayload.body).toMatchObject({ ok: true, correct: true, version: expect.any(Number), submittedAt: expect.any(String) });
  expect(Object.keys(publishPayload.body).sort()).toEqual([
    "authenticated",
    "correct",
    "explanationHtml",
    "ok",
    "persisted",
    "replayed",
    "submittedAt",
    "version",
  ]);
  expect(publishPayload.body).toMatchObject({ authenticated: false, persisted: false, replayed: false });
  expect(JSON.stringify(publishPayload.body)).not.toContain("isCorrect");
  expect(JSON.stringify(publishPayload.body)).not.toContain("answerData");


  const draft = await page.request.post(`/api/exercises/${DRAFT_EXERCISE_ID}/check`, {
    headers: { origin },
    data: { courseSlug: "e2e-learn-course", lessonSlug: "e2e-learn-lesson-one", choiceId: "00000000-0000-4000-8000-000000000501" },
  });
  expect(draft.status()).toBe(404);

  const malformed = await page.request.post("/api/exercises/00000000-0000-4000-8000-000000000401/check", {
    headers: { origin, "content-type": "application/json" },
    data: "{not-json",
  });
  expect(malformed.status()).toBe(400);

  const tooLarge = await page.request.post("/api/exercises/00000000-0000-4000-8000-000000000401/check", {
    headers: { origin, "content-type": "application/json" },
    data: JSON.stringify({ courseSlug: "x".repeat(3000), lessonSlug: "y", choiceId: "z" }),
  });
  expect(tooLarge.status()).toBe(413);

  // 每道题独立 20 次/分钟；空题号也会先消费单题预算。
  const limited = await page.evaluate(async () => {
    const statuses: number[] = [];
    const retryAfter: string[] = [];
    const id = "00000000-0000-4000-8000-000000000999";
    for (let i = 0; i < 21; i += 1) {
      const response = await fetch(`/api/exercises/${id}/check`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ courseSlug: "e2e-learn-course", lessonSlug: "e2e-learn-lesson-one", choiceId: "00000000-0000-4000-8000-000000000501" }),
      });
      statuses.push(response.status);
      retryAfter.push(response.headers.get("retry-after") ?? "");
      if (response.status === 429) break;
    }
    return { statuses, retryAfter };
  });
  expect(limited.statuses.at(-1)).toBe(429);
  expect(limited.retryAfter.at(-1)).toBe("60");
});

test("sitemap 与公开目录一致且不泄漏草稿/归档", async ({ page }) => {
  const response = await page.request.get("/sitemap.xml");
  expect(response.status()).toBe(200);
  const xml = await response.text();
  expect(xml).toContain("/learn/e2e-learn-course");
  expect(xml).toContain("/learn/e2e-learn-course/e2e-learn-lesson-one");
  expect(xml).toContain("/learn/e2e-learn-course/e2e-learn-lesson-two");
  expect(xml).not.toContain("e2e-learn-lesson-draft");
  expect(xml).not.toContain("e2e-learn-lesson-archived");
  expect(xml).not.toContain("e2e-learn-draft-course");
  expect(xml).not.toContain("e2e-learn-archived-course");
});
