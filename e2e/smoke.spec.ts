import { expect, test } from "@playwright/test";

test("首页可访问并渲染标题", async ({ page }) => {
  const res = await page.goto("/");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("SynapseAI 2.0");
});

test("健康检查返回 ok 且不暴露敏感信息", async ({ request }) => {
  const res = await request.get("/api/healthz");
  expect(res.status()).toBe(200);
  const body = (await res.json()) as Record<string, unknown>;
  expect(body.status).toBe("ok");
  const text = JSON.stringify(body).toLowerCase();
  expect(text).not.toContain("password");
  expect(text).not.toContain("database_url");
});

test("未知路径返回 404 页面", async ({ page }) => {
  const res = await page.goto("/no-such-page");
  expect(res?.status()).toBe(404);
  await expect(page.getByText("页面不存在")).toBeVisible();
});

test("主题切换按钮存在并可切换", async ({ page }) => {
  await page.goto("/");
  const toggle = page.getByRole("button", { name: /切换/ });
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.locator("html")).toHaveClass(/dark/);
});
