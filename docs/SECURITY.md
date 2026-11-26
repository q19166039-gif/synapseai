# 安全说明

## 已落地

- 安全响应头：`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy`、`Cross-Origin-Opener-Policy`。
- 关闭 `X-Powered-By`；`/api/*` 与所有动态页面 `Cache-Control: no-store`（`src/middleware.ts`），避免中间层缓存带登录态的页面。
- 容器：非 root 用户运行、`no-new-privileges`、`pids_limit`、caddy `cap_drop: ALL`、无 privileged、无 host 网络、不挂载宿主机敏感目录。
- 就绪检查（R04）：
  - `/api/healthz` 只做进程存活，不查依赖。
  - `/api/readyz` 执行真实 `SELECT 1`（带 3s 超时），失败返回 503。
  - 响应仅含 `status` 与 `latencyMs`，不返回连接串 / SQL / 堆栈。
  - Caddy 公网入口对 `/api/readyz` 直接 404；Caddy 只信任私有网段与回环的 `X-Forwarded-*`。
- 日志：Caddy 使用 `console` 编码器，仅记录方法/URI/状态/耗时/客户端 IP，**不记录请求头**，因此不会落盘 Cookie 或 Authorization。若将来改为 `json` 并开启 `request>headers`，必须先加 `filter` 删除 `Cookie` / `Authorization` / `X-Api-Key`。
- 依赖漏洞门禁（R06）：生产依赖 critical/high 未处置即 CI 失败；豁免必须写入 `security/audit-allowlist.json`（含 `reason` ≥10 字与 `expires`，过期自动失效）。开发依赖风险单独统计、不阻塞。
- 供应链：所有第三方 Actions 固定到完整 commit SHA；gitleaks 二进制下载后按固定 SHA256 校验（`9991e0b2…`）。
- 敏感文件：`.env` / token 600，仓库 `.gitignore` 覆盖 `.env*`、`src/generated/`、`state/`、`backups/`。

## 凭据与权限现状

- GHCR 拉取：计划只使用具备 `read:packages` 的最小权限 classic PAT；不使用 Deploy Key 作为 GHCR 凭据。
- 部署脚本读取 GitHub token：`GH_TOKEN` 环境变量或 `~/.config/synapseai/gh-token`（600），只需仓库读权限。
- 数据库账户分离（P1-03 起）：迁移账户具备 DDL 权限，应用运行账户仅业务表读写；应用容器不注入迁移账户连接串。
- `ubuntu` 用户暂时保留 docker 组权限（等价 root），本轮不做 rootless Docker 迁移。

## 待办（后续阶段）

- 认证：Argon2id/bcrypt、服务端权限校验、HttpOnly+Secure+SameSite Cookie、CSRF、登录频率限制（P1-04，未开始）。
- Markdown/Mermaid 不可信输入防护（XSS、危险链接）。
- 旧站备份口令迁移到独立持久化环境；Cloudflare Tunnel Token 轮换。

## 已知风险

- 私有免费仓库不支持分支保护规则，改用 CI `needs` 链 + `deploy.sh` 部署前校验作为替代门禁（见 `docs/DEPLOYMENT.md`）。
- `ubuntu` 加入 `docker` 组等价 root 权限。缓解：仅授权运维账户、避免多人共用。
- 免费实例（Oracle Always Free）无常规工单支持；不得用于扫描、压测、挖矿等用途。
