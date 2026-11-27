import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect, type Cookie, type Page } from "@playwright/test";

const ADMIN_EMAIL = "admin@e2e.local";
const ADMIN_PASSWORD = "Admin-Test-2026x";
const STATE_PATH = "e2e/.auth/admin.json";

type StoredState = { cookies: Cookie[] };
let cachedCookies: Cookie[] | null = null;

function loadCookies(): Cookie[] | null {
  if (cachedCookies) return cachedCookies;
  if (!existsSync(STATE_PATH)) return null;
  try {
    const state = JSON.parse(readFileSync(STATE_PATH, "utf8")) as StoredState;
    if (!Array.isArray(state.cookies) || state.cookies.length === 0) return null;
    cachedCookies = state.cookies;
    return cachedCookies;
  } catch {
    return null;
  }
}

function saveCookies(cookies: Cookie[]): void {
  cachedCookies = cookies;
  mkdirSync(dirname(STATE_PATH), { recursive: true });
  writeFileSync(STATE_PATH, JSON.stringify({ cookies, origins: [] }, null, 2), "utf8");
}

async function performUiLogin(page: Page): Promise<void> {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel("邮箱").fill(ADMIN_EMAIL);
  await page.getByLabel("密码").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
  saveCookies(await page.context().cookies());
}

/**
 * 后台 E2E 复用同一份管理员会话，避免每个用例都消耗一次全局登录预算。
 * 第一次调用真实 UI 登录并把 Cookie 写入 e2e/.auth/admin.json（已 gitignore），
 * 后续用例直接注入 Cookie；若会话已失效则自动重新登录一次。
 */
export async function loginAsAdmin(page: Page): Promise<void> {
  const cookies = loadCookies();
  if (cookies) {
    await page.context().addCookies(cookies);
    const response = await page.goto("/admin");
    expect(response?.status()).toBe(200);
    if (!/\/login/.test(page.url())) {
      await expect(page).toHaveURL(/\/admin$/);
      return;
    }
    // 会话被撤销（例如修改密码测试之后），清理缓存并做一次真实登录。
    await page.context().clearCookies();
    cachedCookies = null;
  }
  await performUiLogin(page);
}
