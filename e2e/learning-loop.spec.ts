import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

const LEARNER_EMAIL = "learner@e2e.local";
const LEARNER_PASSWORD = "Learner-Test-2026x";
const COURSE = "e2e-learn-course";
const LESSON = `/learn/${COURSE}/e2e-learn-lesson-one`;
const SINGLE_PROMPT = "以下哪一项是公开课程的主数据来源";
const SHOT_DIR = "docs/p2-05-06/screenshots";

let db: Client;
let resetDb: Client;
let learnerId = "";
let sessionCookies: Awaited<ReturnType<Page["context"]>>["cookies"] extends never ? never : Array<{ name: string; value: string; domain: string; path: string; expires: number; httpOnly: boolean; secure: boolean; sameSite: "Strict" | "Lax" | "None" }> = [];

test.beforeAll(async () => {
  mkdirSync(SHOT_DIR, { recursive: true });
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("E2E 需要 DATABASE_URL");
  db = new Client({ connectionString: url });
  await db.connect();

  // 清理测试夹具需要绕过应用账户的不可变/不可删权限；应用账户本身仍按 roles.sql 受限。
  const resetUrl = process.env.ADMIN_DATABASE_URL ?? url;
  resetDb = new Client({ connectionString: resetUrl });
  await resetDb.connect();
  await resetDb.query("delete from login_attempts");
  await resetDb.query("update users set status='ACTIVE' where email=$1", [LEARNER_EMAIL]);
  const row = await resetDb.query<{ id: string }>("select id from users where email=$1", [LEARNER_EMAIL]);
  learnerId = row.rows[0]!.id;
  await resetDb.query("delete from wrong_answers where user_id=$1", [learnerId]);
  await resetDb.query("delete from exercise_attempts where user_id=$1", [learnerId]);
  await resetDb.query("delete from learning_progress where user_id=$1", [learnerId]);
});

test.afterAll(async () => {
  await resetDb?.end().catch(() => {});
  await db?.end().catch(() => {});
});

function exercise(page: Page, text: string) {
  return page.locator("#exercises article").filter({ hasText: text }).first();
}

async function login(page: Page) {
  await page.goto("/login?next=%2Flearn%2Fme");
  await page.getByLabel("邮箱").fill(LEARNER_EMAIL);
  await page.getByLabel("密码").fill(LEARNER_PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
}

test("匿名答题即时反馈但不写长期记录", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  const before = await db.query<{ count: string }>("select count(*) from exercise_attempts");
  await page.goto(LESSON);
  const single = exercise(page, SINGLE_PROMPT);
  await single.locator("label").filter({ hasText: "前端打包的 JSON" }).click();
  await single.getByRole("button", { name: "提交答案" }).click();
  await expect(single.getByText("这次没有答对")).toBeVisible({ timeout: 30_000 });
  await expect(single.getByText("匿名作答不保存；登录后可积累错题与首次正确率。")).toBeVisible();
  const after = await db.query<{ count: string }>("select count(*) from exercise_attempts");
  expect(Number(after.rows[0]!.count)).toBe(Number(before.rows[0]!.count));
});

test("登录学习：阅读留存、答题写入快照、显式完成章节", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await login(page);
  await expect(page).toHaveURL(/\/learn\/me$/);
  await expect(page.getByRole("heading", { name: "我的学习" })).toBeVisible();
  sessionCookies = await page.context().cookies();

  const tracker = page.waitForResponse(
    (response) => response.url().endsWith("/api/learning/lesson-view") && response.request().method() === "POST",
  );
  await page.goto(LESSON);
  expect((await tracker).status()).toBe(200);
  await expect(page.getByText("已登录。学习记录只属于当前账户")).toBeVisible();
  await expect(page.getByText("课程已完成 0/2")).toBeVisible();

  const single = exercise(page, SINGLE_PROMPT);
  await single.locator("label").filter({ hasText: "前端打包的 JSON" }).click();
  await single.getByRole("button", { name: "提交答案" }).click();
  await expect(single.getByText("这次没有答对")).toBeVisible({ timeout: 30_000 });
  await expect(single.getByText("已保存到个人学习记录。")).toBeVisible();
  await expect(page.getByRole("link", { name: "错题本" })).toBeVisible();

  const attempt = await db.query<{ id: string; correct: boolean; prompt_snapshot: string; user_id: string }>(
    "select id, correct, prompt_snapshot, user_id from exercise_attempts where user_id=$1",
    [learnerId],
  );
  expect(attempt.rows).toHaveLength(1);
  expect(attempt.rows[0]!.correct).toBe(false);
  expect(attempt.rows[0]!.prompt_snapshot).toContain("公开课程的主数据来源");
  const progress = await db.query<{ status: string }>(
    "select status from learning_progress where user_id=$1 and lesson_id='00000000-0000-4000-8000-000000000301'",
    [learnerId],
  );
  expect(progress.rows[0]?.status).toBe("IN_PROGRESS");

  await page.screenshot({ path: `${SHOT_DIR}/lesson-answer-saved-light.png`, fullPage: true });

  await page.getByRole("button", { name: "标记本章完成" }).click();
  await expect(page.getByText("已完成", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("已标记完成。完成状态只会由这个按钮写入")).toBeVisible();
  const completed = await db.query<{ status: string }>(
    "select status from learning_progress where user_id=$1 and lesson_id='00000000-0000-4000-8000-000000000301'",
    [learnerId],
  );
  expect(completed.rows[0]?.status).toBe("COMPLETED");
  await page.screenshot({ path: `${SHOT_DIR}/lesson-completed-light.png`, fullPage: true });
});

test("个人学习中心区分首次正确率，并提供继续学习入口", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.context().addCookies(sessionCookies);
  await page.goto("/learn/me");
  await expect(page.getByRole("heading", { name: "我的学习" })).toBeVisible();
  await expect(page.getByRole("link", { name: "继续学习" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "正确率（首次与重复练习分开统计）" })).toBeVisible();
  await expect(page.getByText(/首次答题正确率/).first()).toBeVisible();
  await expect(page.getByText(/重复练习正确率/).first()).toBeVisible();
  await expect(page.getByText("待复习错题")).toBeVisible();
  await expect(page.getByRole("region", { name: "已学习课程" })).toContainText(/1\/2 节已完成/);
  const response = await page.goto("/learn/me");
  expect(response?.headers()["cache-control"]).toContain("no-store");
  await page.screenshot({ path: `${SHOT_DIR}/learn-me-light.png`, fullPage: true });
});

test("错题本保留当次错误快照，答对后标记已订正且不删除历史", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.context().addCookies(sessionCookies);
  await page.goto("/learn/me/wrong-answers");
  await expect(page.getByRole("heading", { name: "错题本" })).toBeVisible();
  await expect(page.getByText("待复习", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("当次错误答案")).toBeVisible();
  await expect(page.getByText("当次标准答案")).toBeVisible();
  await expect(page.getByText("累计答错 1 次")).toBeVisible();
  await expect(page.getByText(SINGLE_PROMPT)).toBeVisible();
  const headers = await page.request.get("/learn/me/wrong-answers");
  expect(headers.headers()["cache-control"]).toContain("no-store");
  await page.screenshot({ path: `${SHOT_DIR}/wrong-answers-pending-light.png`, fullPage: true });

  await page.goto(LESSON);
  const single = exercise(page, SINGLE_PROMPT);
  await single.locator("label").filter({ hasText: "后台课程结构" }).click();
  await single.getByRole("button", { name: "提交答案" }).click();
  await expect(single.getByText("回答正确")).toBeVisible({ timeout: 30_000 });
  await expect(single.getByText("已保存到个人学习记录。")).toBeVisible();

  const wrong = await db.query<{ status: string; wrong_count: number; last_attempt_id: string }>(
    "select status, wrong_count, last_attempt_id from wrong_answers where user_id=$1",
    [learnerId],
  );
  expect(wrong.rows[0]?.status).toBe("CORRECTED");
  expect(wrong.rows[0]?.wrong_count).toBe(1);
  const wrongAttempts = await db.query<{ count: string }>(
    "select count(*) from exercise_attempts where user_id=$1 and correct=false",
    [learnerId],
  );
  expect(Number(wrongAttempts.rows[0]!.count)).toBe(1);

  await page.goto("/learn/me/wrong-answers");
  await expect(page.getByText("已订正", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("累计答错 1 次")).toBeVisible();
  await expect(page.getByText("当次错误答案")).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/wrong-answers-corrected-light.png`, fullPage: true });
});
