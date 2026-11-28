import { NextResponse, type NextRequest } from "next/server";
import { authCookieOptions, csrfCookieName } from "@/lib/auth-cookies";
import { buildContentSecurityPolicy, cspHeaderName, resolveCspMode } from "@/lib/csp";

const CSRF_COOKIE_MAX_AGE = 12 * 60 * 60;

function newCsrfToken(): string {
  // Edge Runtime 提供 Web Crypto；两次 UUID 拼接得到 64 位十六进制
  return (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
}

/**
 * 1) 为每个 HTML 请求确保存在 CSRF Cookie（缺失时生成并通过响应下发）
 * 2) 每次 HTML 请求生成独立 CSP nonce；请求头同时携带策略，Next.js 会据此给
 *    框架脚本注入 nonce，响应头按 CSP_MODE 决定 Report-Only 或正式执行
 * 3) 动态页面统一下发 no-store，避免 CDN/中间层缓存登录态页面
 * 静态资源（/_next/static 等）与 RSS/sitemap/robots 不经过该中间件。
 */
export function middleware(request: NextRequest) {
  const cookieName = csrfCookieName();
  const existing = request.cookies.get(cookieName)?.value;
  // 缺失或畸形（例如被篡改/旧格式）时重新生成，避免登录页一直携带无效令牌。
  const valid = existing !== undefined && /^[a-f0-9]{64}$/.test(existing);
  const token = valid ? existing : newCsrfToken();
  if (!valid) request.cookies.set(cookieName, token);

  const nonce = btoa(crypto.randomUUID());
  const appOrigin = process.env.APP_ORIGIN ?? "";
  const policy = buildContentSecurityPolicy(nonce, {
    dev: process.env.NODE_ENV !== "production",
    https: appOrigin ? appOrigin.startsWith("https://") : request.nextUrl.protocol === "https:",
  });
  const mode = resolveCspMode(process.env.CSP_MODE);

  // Next.js 从请求头读取 nonce 并注入到自身脚本；浏览器只会看到响应头。
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  if (!valid) {
    response.cookies.set(cookieName, token, { ...authCookieOptions(CSRF_COOKIE_MAX_AGE) });
  }
  response.headers.set(cspHeaderName(mode), policy);
  response.headers.set("Cache-Control", "no-store, max-age=0, must-revalidate");
  return response;
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|rss.xml).*)"],
};
