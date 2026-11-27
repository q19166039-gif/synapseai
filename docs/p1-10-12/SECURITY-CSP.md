# 安全头与 CSP

## 策略

`src/lib/csp.ts` 生成每请求策略：

```
default-src 'self'
base-uri 'self'
object-src 'none'
frame-ancestors 'none'
form-action 'self'
script-src 'self' 'nonce-<random>' 'strict-dynamic'
style-src 'self' 'unsafe-inline'
img-src 'self' data: blob: https:
font-src 'self' data:
connect-src 'self'
media-src 'self'
worker-src 'self' blob:
manifest-src 'self'
upgrade-insecure-requests
```

要点：

- 生产脚本侧没有 `unsafe-inline` / `unsafe-eval`。
- `style-src 'unsafe-inline'` 仅用于 React 分栏和 Mermaid SVG 的内联样式；脚本仍受 nonce + `strict-dynamic` 约束。
- 开发模式才加入 `unsafe-eval`、`ws:`、`wss:`，生产构建不会。
- `object-src 'none'`、`frame-ancestors 'none'`、`form-action 'self'` 防止插件、点击劫持与表单外发。

## nonce 注入

`src/middleware.ts` 为每个 HTML 请求生成独立 nonce：

- 请求头带 `Content-Security-Policy`，让 Next.js 读取并给框架脚本、样式、RSC 负载注入 nonce。
- 响应头按 `CSP_MODE` 输出：
  - 默认 / 未设置：`Content-Security-Policy`（enforce）
  - `CSP_MODE=report-only`：`Content-Security-Policy-Report-Only`
- `rss.xml`、`sitemap.xml` 排除，不设 HTML CSP，也不设 `no-store`。
- 根布局读取 `x-nonce` 传给 `next-themes`；文章 JSON-LD `<script>` 也带 nonce。

## 分阶段启用

1. **Report-Only**：`CSP_MODE=report-only`，浏览器只报告不阻断。
2. 观察无违规后切 **enforce**：移除环境变量或设为 `enforce`。
3. 本批次默认 enforce；生产首次部署建议先以 Report-Only 观察一个发布窗口，再切 enforce。

## 已验证

本地生产构建 + Chromium：

- enforce：3 个 CSP/RSS 用例全部通过，`securitypolicyviolation` 为零。
- report-only：同样 3 个用例通过，零违规。
- 覆盖：首页、主题切换、登录页、公开文章 JSON-LD、RSS、robots、icon。
- 文章页 Mermaid、KaTeX、代码复制等既有 E2E 在 enforce 下也通过。

未覆盖：

- 没有配置 `report-uri` / `report-to` 收集端点，Report-Only 只在浏览器控制台可见。
- 没有在真实生产域名与 Cloudflare 代理链上验证 CSP；部署后需补一轮浏览器检查。
- `style-src 'unsafe-inline'` 仍是已知放宽项，后续可改为 nonce/hash，但需要处理 React 与 Mermaid 内联样式。
- 第三方图片允许 `https:`；若未来接入外部图床，需要单独收紧 `img-src`。
