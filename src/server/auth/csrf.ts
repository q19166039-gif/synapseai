import { cookies, headers } from "next/headers";
import { AuthError } from "./errors";
import { safeEqualString } from "./tokens";

export const CSRF_COOKIE = "synapseai_csrf";
export const CSRF_FIELD = "csrfToken";

export async function getCsrfToken(): Promise<string> {
  const store = await cookies();
  return store.get(CSRF_COOKIE)?.value ?? "";
}

/**
 * CSRF 防护：双提交 Cookie（HttpOnly）+ 表单隐藏字段，任意状态修改都必须携带。
 * 同时校验 Origin / Sec-Fetch-Site，避免跨站表单直接命中 Server Action。
 */
export async function assertCsrf(formData: FormData): Promise<void> {
  const store = await cookies();
  const cookieToken = store.get(CSRF_COOKIE)?.value ?? "";
  const submitted = String(formData.get(CSRF_FIELD) ?? "");
  if (!safeEqualString(cookieToken, submitted)) {
    throw new AuthError("CSRF_FAILED", "请求校验失败", 403);
  }
  await assertSameOrigin();
}

async function assertSameOrigin(): Promise<void> {
  const h = await headers();
  const origin = h.get("origin");
  const host = h.get("host");
  if (origin) {
    try {
      if (new URL(origin).host !== host) throw new AuthError("BAD_ORIGIN", "请求来源无效", 403);
    } catch {
      throw new AuthError("BAD_ORIGIN", "请求来源无效", 403);
    }
    return;
  }
  const site = h.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    throw new AuthError("BAD_ORIGIN", "请求来源无效", 403);
  }
}
