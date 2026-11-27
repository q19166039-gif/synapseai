import { timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { authCookieOptions, csrfCookieName } from "@/lib/auth-cookies";
import { AuthError } from "./errors";
import { generateCsrfToken } from "./tokens";

export const CSRF_FIELD = "csrfToken";
export const CSRF_COOKIE_MAX_AGE = 12 * 60 * 60;
export const CSRF_TOKEN_PATTERN = /^[a-f0-9]{64}$/;

export function isValidCsrfToken(value: string): boolean {
  return CSRF_TOKEN_PATTERN.test(value);
}

export async function getCsrfToken(): Promise<string> {
  const store = await cookies();
  return store.get(csrfCookieName())?.value ?? "";
}

export async function rotateCsrfToken(): Promise<string> {
  const token = generateCsrfToken();
  const store = await cookies();
  store.set(csrfCookieName(), token, { ...authCookieOptions(CSRF_COOKIE_MAX_AGE) });
  return token;
}

export async function clearCsrfCookie(): Promise<void> {
  const store = await cookies();
  store.set(csrfCookieName(), "", { ...authCookieOptions(0) });
}

/**
 * CSRF 防护：双提交 Cookie（HttpOnly）+ 表单隐藏字段，任意状态修改都必须携带。
 * 同时校验 Origin / Sec-Fetch-Site，避免跨站表单直接命中 Server Action。
 */
export async function assertCsrf(formData: FormData): Promise<void> {
  const store = await cookies();
  const cookieToken = store.get(csrfCookieName())?.value ?? "";
  const submitted = String(formData.get(CSRF_FIELD) ?? "");
  if (!isValidCsrfToken(cookieToken) || !isValidCsrfToken(submitted)) {
    throw new AuthError("CSRF_FAILED", "请求校验失败", 403);
  }
  const a = Buffer.from(cookieToken, "hex");
  const b = Buffer.from(submitted, "hex");
  if (a.length !== b.length || a.length !== 32 || !timingSafeEqual(a, b)) {
    throw new AuthError("CSRF_FAILED", "请求校验失败", 403);
  }
  await assertSameOrigin();
}

function resolveOrigin(raw: string | undefined | null, env: NodeJS.ProcessEnv): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    if (env.NODE_ENV === "production" && env.SYNAPSE_TEST_MODE !== "1" && url.protocol !== "https:") {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

/** 生产必须显式配置 APP_ORIGIN；测试/开发才允许按请求 Host 推导。 */
export function expectedOrigin(
  getHeader: (name: string) => string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const configured = resolveOrigin(env.APP_ORIGIN, env);
  if (configured) return configured;

  if (env.NODE_ENV === "production" && env.SYNAPSE_TEST_MODE !== "1") {
    throw new AuthError("BAD_ORIGIN", "请求来源无效", 403);
  }
  const proto = getHeader("x-forwarded-proto") ?? "http";
  const host = getHeader("x-forwarded-host") ?? getHeader("host") ?? "";
  if (!host || !/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) {
    throw new AuthError("BAD_ORIGIN", "请求来源无效", 403);
  }
  const origin = resolveOrigin(`${proto}://${host}`, env);
  if (!origin) throw new AuthError("BAD_ORIGIN", "请求来源无效", 403);
  return origin;
}

export async function assertSameOrigin(): Promise<void> {
  const h = await headers();
  const origin = h.get("origin");
  const site = h.get("sec-fetch-site");

  if (!origin) {
    // 状态修改一律要求完整 Origin；缺失时不依赖可伪造的 Fetch Metadata 放行。
    throw new AuthError("BAD_ORIGIN", "请求来源无效", 403);
  }
  if (site && site !== "same-origin" && site !== "none") {
    throw new AuthError("BAD_ORIGIN", "请求来源无效", 403);
  }

  let actual: string;
  try {
    actual = new URL(origin).origin;
  } catch {
    throw new AuthError("BAD_ORIGIN", "请求来源无效", 403);
  }

  const expected = expectedOrigin((name) => h.get(name));
  if (actual !== expected) throw new AuthError("BAD_ORIGIN", "请求来源无效", 403);

  // Caddy 必须把 X-Forwarded-Host/Proto 覆盖成公网可信值；若存在但与 Origin 不一致，拒绝。
  const forwardedHost = h.get("x-forwarded-host");
  if (forwardedHost && forwardedHost !== new URL(expected).host) {
    throw new AuthError("BAD_ORIGIN", "请求来源无效", 403);
  }
  const forwardedProto = h.get("x-forwarded-proto");
  if (forwardedProto && `${forwardedProto}:` !== new URL(expected).protocol) {
    throw new AuthError("BAD_ORIGIN", "请求来源无效", 403);
  }
}
