export type CspMode = "report-only" | "enforce";

export function cspHeaderName(mode: CspMode): string {
  return mode === "report-only" ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy";
}

/**
 * 按请求生成 nonce 策略。生产不加入 unsafe-inline / unsafe-eval；
 * style-src 保留 unsafe-inline 是因为 React 分栏与 Mermaid SVG 会写内联样式，
 * 但脚本侧仍由 nonce + strict-dynamic 约束，不能借此放行任意内联脚本。
 */
export function buildContentSecurityPolicy(
  nonce: string,
  options: { dev?: boolean; https?: boolean } = {},
): string {
  const scriptSources = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'"];
  const connectSources = ["'self'"];
  if (options.dev) {
    // Next.js 开发模式使用 eval 热更新；只在非生产构建加入。
    scriptSources.push("'unsafe-eval'");
    connectSources.push("ws:", "wss:");
  }

  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    `script-src ${scriptSources.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src ${connectSources.join(" ")}`,
    "media-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
  ];
  // 仅 HTTPS 站点启用升级；本地 HTTP 的 WebKit 会把 _next 静态资源升级成 https 而全部失败，
  // 这是真实浏览器差异，不能用 Report-Only 或 Chromium 单浏览器结果掩盖。
  if (options.https !== false) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

export function resolveCspMode(value: string | undefined): CspMode {
  return value === "report-only" ? "report-only" : "enforce";
}
