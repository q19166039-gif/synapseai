# 安全说明

## 已落地

- 安全响应头：`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy`、`Cross-Origin-Opener-Policy`。
- CSP（P1-10～P1-12）：每个 HTML 请求生成 nonce，生产 `script-src 'self' 'nonce-…' 'strict-dynamic'`，不含 `unsafe-inline`/`unsafe-eval`；默认 enforce，可用 `CSP_MODE=report-only` 分阶段观察。`style-src` 因 React/Mermaid 内联样式保留 `unsafe-inline`，详见 `docs/p1-10-12/SECURITY-CSP.md`。
- 认证（P1-04 起）：单管理员、scrypt 密码哈希、`__Host-` Secure/HttpOnly/SameSite Cookie、CSRF、同源校验、登录限流与锁定、会话撤销。
- 后台写操作：文章/分类/标签/审计事务化；`audit_logs` 只追加；发布 slug 锁定；乐观锁防覆盖。
- 关闭 `X-Powered-By`；`/api/*` 与所有动态页面 `Cache-Control: no-store`（`src/middleware.ts`），避免中间层缓存带登录态的页面。
- 容器：非 root 用户运行、`no-new-privileges`、`pids_limit`、无 privileged、无 host 网络、不挂载宿主机敏感目录。
  - 例外说明：caddy 使用官方镜像（二进制带 file capability），在 `cap_drop: ALL` / `no-new-privileges` 下 execve 直接 EPERM，已改为 `cap_drop: ALL` + `cap_add: NET_BIND_SERVICE`，且只发布回环 8000（非特权端口）。
- 就绪检查（R04）：
  - `/api/healthz` 只做进程存活，不查依赖。
  - `/api/readyz` 执行真实 `SELECT 1` **并校验业务 schema 就绪**（7 张业务表 + `_prisma_migrations` 是否存在），任一缺失返回 503，防止“库能连但表不存在”被判为部署成功。
  - 查询超时由驱动 + 数据库双侧生效（`statement_timeout` / `query_timeout` 5000ms），不是仅用 `Promise.race` 放弃等待。
  - 响应仅含 `status`、`latencyMs`、`database.ok/schemaReady`，不返回连接串 / SQL / 堆栈。
  - Caddy 公网入口对 `/api/readyz` 直接 404；Caddy 只信任私有网段与回环的 `X-Forwarded-*`。
- 日志：Caddy 使用 `console` 编码器，仅记录方法/URI/状态/耗时/客户端 IP，**不记录请求头**，因此不会落盘 Cookie 或 Authorization。若将来改为 `json` 并开启 `request>headers`，必须先加 `filter` 删除 `Cookie` / `Authorization` / `X-Api-Key`。
- 依赖漏洞门禁（R06 / R13 / R20 fail-closed）：报告缺失、空文件、非法 JSON、JSON `null` / 数组 / `advisories` 为 `null` 等非法结构、扫描工具非 0/1 退出 → 一律失败；状态文件必须同时含有效的 `PROD_EXIT` 与 `ALL_EXIT`（缺一、重复或含非法行都失败）；生产依赖 critical/high 未处置即失败；**未知严重等级（字段缺失或不在已知枚举内）直接失败，不得当作“非高危”跳过**；豁免必须精确到模块 + **具体 advisory ID 或 URL**、`reason` ≥10 字、`expires` 未过期，**禁止整包豁免**（会顺带放过该包未来新增漏洞）。`pnpm audit` 的 exit 1（有发现）与网络/registry 故障（其他非零码）分开处理。
- FAQ：`pnpm audit --prod --json` 与全部依赖分别收集退出码写入状态文件，由 `scripts/audit-gate.mjs` 统一判定，避免“报告生成失败仍被判通过”。
- ShellCheck 是强制门禁（`-S warning -x`，不再用 `|| true` 掩盖），部署链路脚本必须无 warning 才允许发布镜像。
- 供应链：所有第三方 Actions 固定到完整 commit SHA；gitleaks 二进制下载后按固定 SHA256 校验（`9991e0b2…`）。
- 敏感文件：`.env` / token 600，仓库 `.gitignore` 覆盖 `.env*`、`src/generated/`、`state/`、`backups/`。

## 凭据与权限现状

- GHCR 拉取：计划只使用具备 `read:packages` 的最小权限 classic PAT；不使用 Deploy Key 作为 GHCR 凭据。
- 部署脚本读取 GitHub token：`GH_TOKEN` 环境变量或 `~/.config/synapseai/gh-token`（600），只需仓库读权限。
- 数据库账户分离（P1-03 / R08 起）：
  - 应用账户只按表授权 DML；`audit_logs` 仅 `SELECT/INSERT`（不可 UPDATE/DELETE/TRUNCATE），`_prisma_migrations` 无任何权限，无 DDL
  - 取消 `ALTER DEFAULT PRIVILEGES`：新增表不会自动获得应用权限
  - 迁移账户仅用于一次性 `migrator` 容器；应用容器只注入应用账户连接串
  - 就绪检查与 Prisma 错误信息都不回显连接串
- 口令传递：`db-bootstrap-roles.sh` 通过 600 临时 SQL + stdin 传入口令，不出现在进程参数、日志或 shell trace；部署演练要求状态文件 600。
- `ubuntu` 用户暂时保留 docker 组权限（等价 root），本轮不做 rootless Docker 迁移。

## 第二阶段待办

- 课程/测验权限模型、公众注册/评论/协作的滥用防护。
- CSP 上报端点、`style-src` 去 `unsafe-inline`。
- 附件/对象存储的病毒扫描、类型/大小限制与签名 URL。
- 异地加密备份与外部告警的凭据、保留与轮换方案（先报告后开通）。
- rootless Docker / 迁移账户生命周期与定期凭据轮换。

## 已知风险

- 私有免费仓库不支持分支保护规则，改用 CI `needs` 链 + `deploy.sh` 部署前校验作为替代门禁（见 `docs/DEPLOYMENT.md`）。
- `ubuntu` 加入 `docker` 组等价 root 权限。缓解：仅授权运维账户、避免多人共用。
- 免费实例（Oracle Always Free）无常规工单支持；不得用于扫描、压测、挖矿等用途。
