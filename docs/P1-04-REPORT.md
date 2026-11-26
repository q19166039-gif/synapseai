# P1-04 身份认证与后台管理框架 · 交付报告

生产基线：`80f375d25b4bb772ea380ab4afad0a233a5d464e`（P1-03 验收通过）。
认证分支：`feat/p1-04-auth`。认证业务代码未合并、未部署，等待 ChatGPT 独立审查。

## 1. P1-04A：Tunnel 持久化托管

- PR #11 已合并：`6447caf0538d91e51a6c433f73c695942361f5e7`。
- systemd unit：`deploy/systemd/cloudflared.service`；安装与回退手册：`deploy/systemd/README.md`。
- 使用现有 `/usr/local/bin/cloudflared` 与 `/etc/cloudflared/tunnel-token`（root:root 600），Token 只通过 `--token-file` 读取。
- 大阪实际操作时发现历史遗留的 `synapseai-tunnel.service` 仍为 `active/enabled`，会与 `cloudflared.service` 同时拉起连接器。已执行 `disable --now`，保留 unit 文件但不再启用。
- 验收结果：
  - `systemctl is-active cloudflared` = `active`
  - `systemctl is-enabled cloudflared` = `enabled`
  - `Restart=always`
  - 目标连接器进程数 = `1`（`pgrep -fc` 统计）
  - 公网 `https://blog.synapseai.dpdns.org/` = HTTP 200，正文 12282 字节，标题 `SynapseAI 2.0`
  - sing-box PID `1252538` 前后不变；`*:2086` 仍由该 PID 监听
  - Caddy 回源仍为 `127.0.0.1:8000`
- 未重启宿主机，未修改 DNS、Tunnel ID、回源或 sing-box。

## 2. 认证架构

### 密码

- 使用 Node 内置 `scrypt`（RFC 7914），参数 `N=32768, r=8, p=1, dkLen=32, salt=16B`，单次约 32 MiB 内存。
- 存储格式 `scrypt$N$r$p$salt$hash`，盐与哈希均为 base64url。
- 选型理由：Argon2id 需要为 `linux/arm64` 提供原生二进制或构建工具链，与现有“Rust-free / 平台无关镜像”约束冲突；scrypt 由 Node 标准库提供，ARM64 与 amd64 行为一致，参数满足 OWASP 对 scrypt 的推荐下限。
- 密码策略：12–128 位，必须同时包含字母与数字。不存在账户时也执行一次同成本哈希，降低时间侧信道枚举。
- 校验只接受本项目参数范围，拒绝构造的超大 `N/r/p`，避免拖垮进程。

### 会话

- 32 字节 CSPRNG 令牌（base64url）；数据库只存 `sha256(token)`，原始令牌只在 HttpOnly Cookie。
- 绝对有效期 7 天，空闲有效期 24 小时；`last_used_at` 刷新最小间隔 5 分钟，避免每请求写库。
- 登录成功总是签发新令牌；若旧 Cookie 存在先撤销旧会话，防会话固定。
- 修改密码、重置密码、禁用账户撤销全部会话；退出登录撤销当前会话。
- 权限判定实时读取用户 `status` 与 `role`，禁用账户的旧会话立即失效。
- 会话解析任何数据库异常由 `resolveSessionSafely` 捕获并返回 `null`，fail-closed。

### CSRF / 限流 / 跳转

- 双提交 Cookie：`synapseai_csrf`（HttpOnly）+ 表单隐藏字段；`timingSafeEqual` 比较。
- 校验 `Origin` / `Sec-Fetch-Site`，拒绝跨站状态修改。
- 登录限流按 `sha256(lower(email))` 计数：5 次失败 / 15 分钟窗口，锁定 15 分钟；不依赖可伪造的 IP 头。成功登录清零。
- 登录跳转只允许 `/admin` 及其子路径，拒绝协议相对与站外 URL。

### 权限边界

- 页面：`requireAdminPage`（未登录 307 到登录页，非 ADMIN 404，不泄露后台存在性）。
- Route Handler：`requireAdminApi`（401/403）。
- Server Action：`requireAdminAction`（401/403）。
- `middleware.ts` 只做早期重定向与安全头，不作为唯一防线；每个页面、API、Action 各自服务端校验。
- `/api/admin/session` 只返回 `id/email/name/role`，不返回密码哈希或会话记录。

### 审计

复用 `audit_logs`，记录：`admin.init`、`admin.password_reset`、`auth.login`、`auth.login_failed`、`auth.login_blocked`、`auth.logout`、`auth.password_changed`、`auth.sessions_revoked`、`auth.forbidden`。
登录失败只记录第 1 次与触发锁定的一次，避免日志膨胀；不写密码、令牌、Cookie、连接串。
应用账户对 `audit_logs` 只有 `SELECT, INSERT`。

## 3. 数据库变更

新增最小迁移 `prisma/migrations/0002_auth/migration.sql`，未修改 `0001_init`：

- `sessions.last_used_at timestamptz(3) not null default now()`：现有 `sessions` 只有绝对过期，无法实现 24 小时空闲超时。
- 新表 `login_attempts`：`key_hash` 唯一、`failure_count`、`window_start`、`blocked_until`、`updated_at`；`key_hash` 只存邮箱摘要，不存明文邮箱。
- 索引：`login_attempts(blocked_until)`；沿用 `sessions(user_id)`、`sessions(expires)`。
- `scripts/postgres/roles.sql` 的业务表数组加入 `login_attempts`；应用账户仅获 DML，`audit_logs` 仍仅 `SELECT/INSERT`，`_prisma_migrations` 无权限。

## 4. 管理员 CLI

`scripts/admin-cli.ts`，构建为 `dist-admin/admin-cli.cjs`，已打入迁移镜像 `migrator`（`Dockerfile` 新增 `admin-bundler` 阶段）。

- 命令：`init` / `reset`，必须 `--email`。
- 密码只允许 TTY 隐藏输入或 `ADMIN_PASSWORD_FILE`（强制 600）；显式拒绝 `--password`。
- 拒绝 `synapseai_app` 账户执行；优先 `MIGRATION_DATABASE_URL`。
- `init` 幂等，重复执行返回非 0 且不覆盖已有密码。
- `reset` 撤销该用户全部会话并写审计。
- 镜像构建、CI、应用启动均不会自动创建管理员。

## 5. 后台界面

- `/login`：桌面/移动端、深浅色、错误提示、CSRF 隐藏字段。
- `/admin`：统一布局、侧边栏、真实数据库统计、安全状态、最近审计事件。
- `/admin/account`：当前管理员信息、修改密码、退出其他设备。
- 侧边栏预留文章、课程、分类标签、媒体资源、审计日志、系统设置，统一标记“待开发”，未展示虚假数据。
- 截图：
  - `docs/p1-04/screenshots/login.png`
  - `docs/p1-04/screenshots/admin-dashboard-desktop.png`
  - `docs/p1-04/screenshots/admin-dashboard-mobile-dark.png`

## 6. 测试与 CI

### 本地结果（Kali，真实 PostgreSQL 17.5，应用账户 `synapseai_app`）

- `pnpm lint`：通过
- `pnpm typecheck`：通过
- `pnpm test`：30 项通过（新增认证 fail-closed 单元测试）
- `pnpm build`：通过，生成 standalone 产物
- `pnpm test:integration`（仅认证套件，应用账户 + 迁移账户 CLI）：16 项通过
- 既有集成套件 + 认证套件共 38 项，37 项通过；`readyz` 错误密码用例在本机因 PostgreSQL `trust` 认证无法验证错误口令而返回 200，CI 使用 `scram` 可正常覆盖，非代码回归
- Playwright `e2e/auth.spec.ts`：12 项通过

### E2E 覆盖

正确/错误/不存在账户登录、伪造会话 Cookie、未登录后台与 API、登录限流、CSRF 篡改、恶意 `next`、API 不泄露敏感字段、退出后旧会话失效、禁用账户旧会话失效、改密后其他设备失效、移动端深色主题。

### 认证集成测试覆盖

0002 迁移、scrypt 往返/随机盐/畸形哈希、会话只存摘要、绝对过期、空闲超时并撤销、撤销、禁用账户、限流窗口/锁定/清零、审计脱敏、应用账户权限矩阵、CLI init 幂等/reset 撤销/拒绝明文密码。

### CI 门禁

- `quality`：新增 `pnpm admin:build`、CLI 无参数入口断言、Dockerfile `admin-bundler` 复制断言、standalone `server.js` 断言。
- `e2e`：真实 PostgreSQL service + 角色初始化 + 0001/0002 迁移 + CLI 初始化管理员 + Playwright；上传截图与失败报告。
- `auth-integration`：独立 PostgreSQL、`synapseai_migrator` 迁移、`synapseai_app` 运行测试，验证最小权限与 CLI。
- `arm64-runtime`：新增 ARM64 容器内 scrypt 哈希/校验、会话创建/解析/撤销；新增迁移镜像内管理员 CLI 执行；`arm64-check.mjs` 业务表清单加入 `login_attempts`。
- `publish.needs` 加入 `auth-integration`，任一检查失败不发布。
- 既有 secret-scan、audit、Caddy、compose、db-roles、deploy-drill、restore-drill 全部保留。

## 7. 剩余风险与上线方案

正式开放后台前必须完成（阻塞上线，不阻塞代码审查）：

1. 轮换历史暴露的 Cloudflare Tunnel Token。
2. 收窄 GHCR 拉取凭据，Actions 查询凭据保持独立并最小权限。
3. 认证 PR 通过 ChatGPT 独立审查后再合并。
4. 生产迁移只跑 `migrate deploy`，禁止 `migrate reset` / `db push` / 删卷；上线窗口先备份。
5. 生产管理员只在部署完成后由运维通过迁移镜像 CLI 创建，不写入 CI/仓库。
6. 首次开放 `/admin` 前确认 `COOKIE_SECURE` 未被置 0、HTTPS 正常、Caddy 安全头生效。

已识别但本阶段不阻塞的风险：

- 会话清理没有定时任务，过期/撤销记录会保留；不影响授权正确性，后续加清理任务。
- 限流按账户标识，不按 IP；可被分布式尝试多个邮箱，但无法绕过单账户锁定。未引入 Redis，符合本阶段约束。
- 无 MFA、无细粒度 RBAC；当前只有单一 `ADMIN` 角色。
- scrypt 单次约 32 MiB，登录并发高时需关注内存；已有 5 次/15 分钟限流。
- 管理后台无独立审计查看页，审计只在仪表盘展示最近事件；侧边栏标记待开发。

## 8. 交付状态

- P1-04A：已合并、已在大阪完成 systemd 托管与验收。
- P1-04B–H：代码、测试、CI、截图已完成；认证 PR #12 已提交（https://github.com/q19166039-gif/synapseai/pull/12），等待 ChatGPT 独立审查。
- 提交审查的代码 head：`2abd9b07399fb63358e899723ac92e969f34e965`；GitHub Actions 全部 13 个检查 job 通过，`Publish ARM64 Image` 按非 main 规则跳过。
- 未合并、未部署、未在生产创建管理员、未开放新后台。
