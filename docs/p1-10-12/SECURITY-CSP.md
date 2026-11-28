# 安全头与 CSP

## 策略

`src/lib/csp.ts` 生成每请求策略，生产 HTTPS 默认输出：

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
- `upgrade-insecure-requests` 只在 HTTPS 站点输出：`APP_ORIGIN=https://...` 或请求协议为 HTTPS；本地 HTTP / CI 演练不输出。原因是 WebKit 在 HTTP 下会把 `_next/static` 升级为 `https://127.0.0.1:3100`，导致 JS 全部加载失败；这是真实浏览器兼容性问题，不是靠 Report-Only 能发现的。

## nonce 注入

`src/middleware.ts` 为每个 HTML 请求生成独立 nonce：

- 请求头带 `Content-Security-Policy`，让 Next.js 读取并给框架脚本、样式、RSC 负载注入 nonce。
- 响应头按 `CSP_MODE` 输出：
  - 默认 / 未设置：`Content-Security-Policy`（enforce）
  - `CSP_MODE=report-only`：`Content-Security-Policy-Report-Only`
- `rss.xml`、`sitemap.xml` 排除，不设 HTML CSP，也不设 `no-store`。
- 根布局读取 `x-nonce` 传给 `next-themes`；文章 JSON-LD `<script>` 也带 nonce。

## 正式策略验证（2026-11-28）

本地生产构建 + 真实浏览器 enforce 矩阵：

| 浏览器 | 用例 | 结果 |
|---|---|---|
| Chromium 1255 | 首页/登录页/文章 JSON-LD + RSS/robots/icon | 3/3 通过 |
| Firefox 1572 | 同上 | 3/3 通过 |
| WebKit 2388 | 同上 | 3/3 通过 |

合计 **9/9 通过**，`securitypolicyviolation` 为零；主题切换在 WebKit 下水合后完成。证据：`/tmp/p110-csp-matrix.log`。

`playwright.csp.config.ts` 只跑 `e2e/security-csp.spec.ts`，默认断言正式 `content-security-policy` 头；CI e2e job 安装 Firefox/WebKit 后执行 `pnpm test:e2e:csp`。Report-Only 不再是正式策略的通过证据。

## 已覆盖

- 首页、登录页、公开文章 JSON-LD、RSS、robots、icon。
- 主题切换（深浅色）与 `html` class 轮询。
- 非 HTTPS 不发送 `upgrade-insecure-requests` 的单元测试。
- 文章页 Mermaid、KaTeX、代码复制等既有 E2E 在 enforce 下通过。

## 未覆盖 / 剩余风险

- 没有配置 `report-uri` / `report-to` 收集端点，Report-Only 只在浏览器控制台可见。
- 没有在真实生产域名与 Cloudflare 代理链上验证 CSP；部署后需补一轮浏览器检查。
- CI 中的 Firefox/WebKit 安装步骤已写入 workflow，但 GitHub Actions 计费阻塞期间未实际执行。
- `style-src 'unsafe-inline'` 仍是已知放宽项，后续可改为 nonce/hash，但需要处理 React 与 Mermaid 内联样式。
- 第三方图片允许 `https:`；若未来接入外部图床，需要单独收紧 `img-src`。
