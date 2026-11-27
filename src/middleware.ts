import { NextResponse, type NextRequest } from "next/server";
import { authCookieOptions, csrfCookieName } from "@/lib/auth-cookies";

const CSRF_COOKIE_MAX_AGE = 12 * 60 * 60;

function newCsrfToken(): string {
  // Edge Runtime 提供 Web Crypto；两次 UUID 拼接得到 64 位十六进制
  return (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
}

/**
 * 1) 为每个 HTML 请求确保存在 CSRF Cookie（缺失时生成并通过响应下发）
 * 2) 动态页面统一下发 no-store，避免 CDN/中间层缓存登录态页面
 * 静态资源（/_next/static 等）不经过该中间件。
 */
export function middleware(request: NextRequest) {
  const cookieName = csrfCookieName();
  const existing = request.cookies.get(cookieName)?.value;
  // 缺失或畸形（例如被篡改/旧格式）时重新生成，避免登录页一直携带无效令牌。
  const valid = existing !== undefined && /^[a-f0-9]{64}$/.test(existing);
  let response: NextResponse;
  if (!valid) {
    const token = newCsrfToken();
    request.cookies.set(cookieName, token);
    response = NextResponse.next({ request });
    response.cookies.set(cookieName, token, { ...authCookieOptions(CSRF_COOKIE_MAX_AGE) });
  } else {
    response = NextResponse.next();
  }
  response.headers.set("Cache-Control", "no-store, max-age=0, must-revalidate");
  return response;
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|robots.txt).*)"],
};
