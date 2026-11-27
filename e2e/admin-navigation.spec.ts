import { expect, test, type Page } from "@playwright/test";

const ADMIN_EMAIL = "admin@e2e.local";
const ADMIN_PASSWORD = "Admin-Test-2026x";
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

async function login(page: Page) {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel("邮箱").fill(ADMIN_EMAIL);
  await page.getByLabel("密码").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

async function openFirstPost(page: Page) {
  await page.goto("/admin/posts");
  const firstLink = page.locator('table tbody tr a[href^="/admin/posts/"]').first();
  await expect(firstLink).toBeVisible();
  await firstLink.click();
  await expect(page).toHaveURL(/\/admin\/posts\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop() ?? "";
}

async function historySnapshot(page: Page) {
  return page.evaluate(() =>
    JSON.parse(
      JSON.stringify({
        href: window.location.href,
        state: window.history.state,
      }),
    ) as { href: string; state: Record<string, unknown> | null },
  );
}

test("方案 A：无 Navigation API、双存储失败连续取消，保留实例与历史树，复制正文", async ({ page, context }) => {
  const baseURL = test.info().project.use.baseURL ?? "http://127.0.0.1:3000";
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
  await page.addInitScript(() => {
    Object.defineProperty(window, "navigation", {
      configurable: true,
      get() {
        return undefined;
      },
    });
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
  const postId = await openFirstPost(page);
  const editorPath = `/admin/posts/${postId}`;
  const textarea = page.locator('textarea[aria-label="Markdown 源码"]');
  const unique = `方案 A 连续取消 ${suffix}：正文只能在内存里。`;
  const before = await historySnapshot(page);

  await page.evaluate(() => {
    (window as unknown as { __editorMarker?: number }).__editorMarker = Math.random();
  });
  await textarea.fill(unique);
  await expect(page.getByText(/本地草稿无法写入/)).toBeVisible();
  await expect(page.getByTestId("post-editor")).toHaveAttribute("data-pathname", editorPath);

  const copyButton = page.getByRole("button", { name: "复制正文" });
  await expect(copyButton).toBeVisible();
  await copyButton.click();
  await expect(page.getByRole("button", { name: "已复制" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(unique);

  await textarea.fill(`${unique}\n\n复制后继续输入，旧提示必须失效。`);
  await expect(page.getByRole("button", { name: "复制正文" })).toBeVisible();

  let dialogCount = 0;
  let acceptNext = false;
  page.on("dialog", async (dialog) => {
    dialogCount += 1;
    if (acceptNext) {
      acceptNext = false;
      await dialog.accept();
    } else {
      await dialog.dismiss();
    }
  });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.evaluate(() => window.history.back());
    await expect(page).toHaveURL(new RegExp(`${editorPath}$`), { timeout: 10_000 });
    await expect(page.getByTestId("post-editor")).toHaveAttribute("data-pathname", editorPath);
    await expect(textarea).toHaveValue(/旧提示必须失效/);
    const marker = await page.evaluate(() => (window as unknown as { __editorMarker?: number }).__editorMarker);
    expect(marker).toBeGreaterThan(0);
  }

  const after = await historySnapshot(page);
  expect(after.href).toBe(before.href);
  expect(after.state).toEqual(before.state);
  expect(dialogCount).toBe(2);

  acceptNext = true;
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(/\/admin\/posts$/, { timeout: 10_000 });
  await expect(page.getByRole("heading", { name: "文章管理" })).toBeVisible();
  expect(dialogCount).toBe(3);
});

test("首次保存 new 到真实 ID 后，守卫使用新 URL/state，取消后可继续保存", async ({ page }) => {
  await login(page);
  await page.goto("/admin/posts/new");
  const stamp = Date.now().toString();
  const textarea = page.locator('textarea[aria-label="Markdown 源码"]');
  await page.fill("#post-title", `方案 A 首次保存 ${stamp}`);
  await page.fill("#post-slug", `plan-a-save-${stamp}`);
  await textarea.fill("首次保存：new 路由切换到真实文章 ID。");
  await page.getByRole("button", { name: "保存草稿" }).first().click();
  await expect(page).toHaveURL(/\/admin\/posts\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const postId = page.url().split("/").pop() ?? "";
  const editorPath = `/admin/posts/${postId}`;
  await expect(page.getByTestId("post-editor")).toHaveAttribute("data-pathname", editorPath);
  const saved = await historySnapshot(page);

  await textarea.fill("首次保存后继续输入：后退取消必须停留在真实 ID。");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(new RegExp(`${editorPath}$`), { timeout: 10_000 });
  await expect(page.getByTestId("post-editor")).toHaveAttribute("data-pathname", editorPath);
  const cancelled = await historySnapshot(page);
  expect(cancelled.state).toEqual(saved.state);
  await expect(textarea).toHaveValue(/真实 ID/);

  await textarea.fill("首次保存后取消，再保存这一段。");
  await page.getByRole("button", { name: "保存草稿" }).first().click();
  await expect(page.getByText(/已保存 \d{2}:\d{2}/)).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(new RegExp(`${editorPath}$`));
});

test("前进导航取消后回到编辑器；随后站内导航确认只提示一次", async ({ page }) => {
  await login(page);
  const postId = await openFirstPost(page);
  const editorPath = `/admin/posts/${postId}`;

  await page.getByRole("link", { name: "标签管理" }).click();
  await expect(page).toHaveURL(/\/admin\/tags$/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${editorPath}$`));
  await expect(page.getByTestId("post-editor")).toHaveAttribute("data-pathname", editorPath);

  const textarea = page.locator('textarea[aria-label="Markdown 源码"]');
  await textarea.fill("前进取消：必须回到编辑器并保留正文。");
  await page.evaluate(() => {
    (window as unknown as { __editorMarker?: number }).__editorMarker = Math.random();
  });

  let dialogCount = 0;
  let acceptNext = false;
  page.on("dialog", async (dialog) => {
    dialogCount += 1;
    if (acceptNext) {
      acceptNext = false;
      await dialog.accept();
    } else {
      await dialog.dismiss();
    }
  });

  await page.evaluate(() => window.history.forward());
  await expect(page).toHaveURL(new RegExp(`${editorPath}$`), { timeout: 10_000 });
  await expect(page.getByTestId("post-editor")).toHaveAttribute("data-pathname", editorPath);
  await expect(textarea).toHaveValue(/前进取消/);
  const marker = await page.evaluate(() => (window as unknown as { __editorMarker?: number }).__editorMarker);
  expect(marker).toBeGreaterThan(0);
  expect(dialogCount).toBe(1);

  acceptNext = true;
  await page.getByRole("link", { name: "标签管理" }).click();
  await expect(page).toHaveURL(/\/admin\/tags$/);
  expect(dialogCount).toBe(2);
});

test("干净编辑器后退不触发确认", async ({ page }) => {
  await login(page);
  await openFirstPost(page);
  let dialogCount = 0;
  page.on("dialog", async (dialog) => {
    dialogCount += 1;
    await dialog.dismiss();
  });
  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/posts$/);
  expect(dialogCount).toBe(0);
});

test("保存成功后继续输入且持久化失败，警告与复制按 revision 生效", async ({ page, context }) => {
  const baseURL = test.info().project.use.baseURL ?? "http://127.0.0.1:3000";
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
  await login(page);
  await page.goto("/admin/posts/new");
  const stamp = Date.now().toString();
  const textarea = page.locator('textarea[aria-label="Markdown 源码"]');
  await page.fill("#post-title", `方案 A revision ${stamp}`);
  await page.fill("#post-slug", `plan-a-revision-${stamp}`);
  await textarea.fill("第一次保存成功。");
  await page.getByRole("button", { name: "保存草稿" }).first().click();
  await expect(page.getByText(/已保存 \d{2}:\d{2}/)).toBeVisible({ timeout: 30_000 });

  await page.evaluate(() => {
    Object.defineProperty(Storage.prototype, "setItem", {
      configurable: true,
      value() {
        throw new DOMException("QuotaExceededError", "QuotaExceededError");
      },
    });
    Object.defineProperty(window, "name", {
      configurable: true,
      get() {
        return "";
      },
      set() {
        throw new DOMException("SecurityError", "SecurityError");
      },
    });
  });

  const failed = `保存成功后的新 revision ${suffix}：旧已保存状态不能证明我落盘。`;
  await textarea.fill(failed);
  await expect(page.getByText(/本地草稿无法写入/)).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "复制正文" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(failed);

  await textarea.fill(`${failed}\n\n再次修改后必须重新提示复制。`);
  await expect(page.getByRole("button", { name: "复制正文" })).toBeVisible();
});

test("pushState 失败时保留编辑器实例并显式告警，不刷新离开", async ({ page }) => {
  await login(page);
  const postId = await openFirstPost(page);
  const editorPath = `/admin/posts/${postId}`;
  await page.evaluate(() => {
    (window as unknown as { __editorMarker?: number }).__editorMarker = Math.random();
    window.history.pushState = () => {
      throw new DOMException("pushState blocked", "SecurityError");
    };
  });
  const textarea = page.locator('textarea[aria-label="Markdown 源码"]');
  await textarea.fill("pushState 失败：编辑器不能卸载。");

  let confirmCount = 0;
  let alertMessage = "";
  page.on("dialog", async (dialog) => {
    if (dialog.type() === "confirm") {
      confirmCount += 1;
      await dialog.dismiss();
    } else {
      alertMessage = dialog.message();
      await dialog.accept();
    }
  });

  await page.evaluate(() => window.history.back());
  await expect.poll(() => alertMessage).toContain("无法恢复编辑器历史位置");
  await expect(textarea).toHaveValue(/pushState 失败/);
  const marker = await page.evaluate(() => (window as unknown as { __editorMarker?: number }).__editorMarker);
  expect(marker).toBeGreaterThan(0);
  expect(confirmCount).toBe(1);
  await expect(page.getByTestId("post-editor")).toHaveAttribute("data-pathname", editorPath);
});

test("确认站内离开后，未完成跳转前的刷新仍触发原生保护", async ({ page }) => {
  await login(page);
  const postId = await openFirstPost(page);
  const textarea = page.locator('textarea[aria-label="Markdown 源码"]');
  const unique = `确认离开后刷新仍须保护 ${suffix}`;
  await textarea.fill(unique);

  let confirmCount = 0;
  let beforeUnloadCount = 0;
  page.on("dialog", async (dialog) => {
    if (dialog.type() === "confirm") {
      confirmCount += 1;
      await dialog.accept();
    } else if (dialog.type() === "beforeunload") {
      beforeUnloadCount += 1;
      await dialog.dismiss();
    } else {
      await dialog.dismiss();
    }
  });

  // 延迟目标路由响应，让编辑器仍挂载；随后触发无关刷新。
  await page.route("**/admin/tags**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 8_000));
    await route.continue();
  });
  await page.getByRole("link", { name: "标签管理" }).click();
  await expect.poll(() => confirmCount, { timeout: 10_000 }).toBe(1);
  await page.waitForTimeout(100);
  await page.evaluate(() => window.location.reload()).catch(() => undefined);

  await expect.poll(() => beforeUnloadCount, { timeout: 10_000 }).toBe(1);
  await expect(textarea).toHaveValue(unique);
  await expect(page.getByTestId("post-editor")).toBeAttached();
  expect(postId).toMatch(/[0-9a-f-]{36}/);
});
