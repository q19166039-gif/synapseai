# 安全说明

## 已落地（第一阶段）

- 安全响应头：`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy`、`Cross-Origin-Opener-Policy`。
- 关闭 `X-Powered-By`；API 响应 `Cache-Control: no-store`。
- 容器：非 root 用户运行、`no-new-privileges`、无 privileged、无 host 网络、不挂载宿主机敏感目录。
- 敏感文件：`.env` / token 600，仓库 `.gitignore` 全覆盖；CI 含密钥泄露扫描。
- 健康检查接口只返回状态与服务名，不暴露依赖细节。

## 待办（后续阶段）

- 认证：Argon2id/bcrypt、服务端权限校验、HttpOnly+Secure+SameSite Cookie、CSRF、登录频率限制。
- Markdown/Mermaid 不可信输入防护（XSS、危险链接）。
- 旧站已披露的后台密码与 Cloudflare Tunnel Token 轮换。

## 已知风险

- `ubuntu` 用户加入 `docker` 组等价于 root 权限（可挂载宿主目录/提权）。缓解：仅授权运维账户、避免多人共用、必要时改用 rootless Docker 或 podman。
- 免费实例（Oracle Always Free）无常规工单支持；不得用于扫描、压测、挖矿等用途。
