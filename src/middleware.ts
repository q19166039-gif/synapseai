import { NextResponse, type NextRequest } from "next/server";

/** CSRF 双提交 Cookie：HttpOnly，登录页/后台表单从服务端读取后写入隐藏字段 */
const CSRF_COOKIE = "synapseai_csrf";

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
  const existing = request.cookies.get(CSRF_COOKIE)?.value;
  let response: NextResponse;
  if (!existing) {
    const token = newCsrfToken();
    request.cookies.set(CSRF_COOKIE, token);
    response = NextResponse.next({ request });
    response.cookies.set(CSRF_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "0",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 12,
    });
  } else {
    response = NextResponse.next();
  }
  response.headers.set("Cache-Control", "no-store, max-age=0, must-revalidate");
  return response;
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|robots.txt).*)"],
};
