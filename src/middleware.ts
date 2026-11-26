import { NextResponse, type NextRequest } from "next/server";

/**
 * 动态页面缓存策略
 *
 * Next.js 对页面默认下发 `s-maxage=31536000`（一年）的共享缓存头，
 * 对“将来会出现登录态/管理后台”的站点不可接受：一旦 Cloudflare 或中间层缓存了
 * 带认证信息的页面，会导致越权展示。这里对所有非静态 HTML 响应统一下发
 * `no-store`，静态资源（/_next/static 等）不经过该中间件，不受影响。
 *
 * 后续若需要为公开文章列表启用 CDN 缓存，应在对应路由用
 * `export const revalidate` / `headers()` 显式声明，而不是放开全局默认。
 */
export function middleware(_request: NextRequest) {
  const response = NextResponse.next();
  response.headers.set("Cache-Control", "no-store, max-age=0, must-revalidate");
  return response;
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|robots.txt).*)"],
};
