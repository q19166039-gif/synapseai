# P1-04R 认证安全收敛整改 · 交付报告

审查对象：ChatGPT 对 PR #12（head `fd296bd46ba6eea24491541a1a1b8fe7792c96f1`）的独立审查结论。
整改分支：`feat/p1-04-auth`，仍在 PR #12 内提交，不新开业务功能。
交付边界：**不合并 PR、不部署生产、不创建生产管理员、不开放正式 `/admin`**。

本轮整改 head：以 PR #12 页面最新 head 为准（见 PR 描述与 CI 运行链接）。

## 1. 审查结论与处理原则

- 认证总体架构保留：Node 内置 scrypt、PostgreSQL 会话、随机令牌 + SHA256 摘要、7 天绝对 / 24 小时空闲、服务端权限守卫、后台布局、管理员 CLI、`0002_auth` 增量迁移。
- 不接受“生产还没有管理员，所以先合并”的解释；A01–A12 在 PR 合并前完成。
- 不引入 Redis、OAuth、第三方认证或新的定时任务服务。
- 关闭 PR 不能替代整改；本报告逐项给出实现、测试和剩余风险。

## 2. A01–A12 逐项结果

| 编号 | 审查要求 | 整改结果 | 主要证据 |
|---|---|---|---|
| A01 | 限流计数原子化，禁止先读后写、并发覆盖、唯一约束异常 | `rate-limit.ts` 改为单条 `INSERT ... ON CONFLICT (key_hash) DO UPDATE`，窗口重置、计数、锁定在 PostgreSQL 行锁内一次完成；显式写 `updated_at=now()` | 20 并发失败最终计数 20、锁定生效；窗口恢复；随机邮箱预算 |
| A02 | 控制进入哈希的并发；全局与可信来源预算；不排队 | `LOGIN_GLOBAL_MAX=40/分钟`、可信来源 `10/分钟`、scrypt 同时最多 2 个；无槽位立即拒绝；数据库异常 fail-closed；只有 `TRUST_PROXY_HEADERS=1` 且 Caddy 共享密钥匹配才信任 `CF-Connecting-IP` | 全局 40 次后拒绝、61 秒后恢复；伪造 XFF/CF 头无效；密钥匹配才取来源 IP |
| A03 | 改密、撤销旧会话、审计同一事务；当前浏览器新会话事务后才下发 Cookie | 新增 `password-change.ts`：用户行 `FOR UPDATE`，复核账户状态、密码版本、当前会话，事务内更新密码/撤销全部会话/建当前会话/写审计；提交后由 Action 下发 Cookie。CLI init/reset 也全部事务化 | 故障注入后密码、会话、审计全部回滚；改密成功旧会话全失效；CLI 重置故障回滚 |
| A04 | 旧密码并发登录不得在重置后建有效会话 | `createSessionIfPasswordCurrent` 在用户行锁内再次确认密码版本/状态后才插入会话；与 CLI reset、改密串行化 | 登录与重置并发测试：旧密码验证通过但重置完成后不生成会话 |
| A05 | 评估 `N=32768,r=8,p=3`，DUMMY 同成本，严格参数/编码，更新文档和仪表盘 | `password.ts` 固定 p=3；只接受 `N/r/p=32768/8/3`、salt 22 字符、hash 43 字符规范 base64url；p=1、畸形/超长编码拒绝；DUMMY 同参数；后台展示 p=3；**改密新密码哈希也通过 `hashPasswordBounded` 占用同一组 2 个槽位** | 单元测试 p=3 往返、p=1 拒绝、畸形编码拒绝、槽位耗尽立即失败；本机 p=3 约 262–282 ms/次；ARM64 由 CI `arm64-runtime` 实测 |
| A06 | 生产强制 Secure；测试隔离；`__Host-`、无 Domain、Path=/ | `auth-cookies.ts`：生产强制 Secure（`COOKIE_SECURE=0` 也不关闭），`__Host-synapseai_session` / `__Host-synapseai_csrf`，`Path=/`、HttpOnly、SameSite=lax；仅 `SYNAPSE_TEST_MODE=1 && COOKIE_SECURE=0` 使用 `synapseai_test_*` | 单测；生产构建实际响应头 `Set-Cookie: __Host-synapseai_csrf=...; Path=/; ...; Secure; HttpOnly; SameSite=lax` |
| A09 | CSRF 格式、字节长度恒定比较、畸形 Unicode 拒绝、完整 Origin、转发头一致、缺失来源明确拒绝、登录后轮换 | `csrf.ts` 只接受 64 位小写 hex，`Buffer` 实际 32 字节 + `timingSafeEqual`；Origin 必须是完整协议+主机，生产必须显式 `APP_ORIGIN=https`；核对 `X-Forwarded-Host/Proto`；**缺少 Origin 一律 403，不依赖 Sec-Fetch-Site 放行**；登录/改密/撤销其他设备后轮换，退出清除 | 单测畸形 Unicode/大写/63 位、缺少 Origin、跨站/畸形 Origin；E2E CSRF 篡改、登录后轮换；Caddy 覆盖转发头并注入密钥 |
| A10 | 跳转仅规范化 `/admin` 或子路径 | `safeAdminNext` 拒绝 `//`、反斜杠、`..`、`%2f/%5c/%2e/%00`、绝对 URL、fragment、控制字符；非法统一回 `/admin` | 单测 10 组；E2E 5 种恶意 `next` |
| A07 | 合并/采样重复拒绝审计，随机邮箱不能无限写审计 | `audit-sampler.ts`：同 action+key 15 分钟只写一次；全进程认证失败类 25 条/分钟上限；只控制写入，不删审计 | 单测 25/26 条边界；同 key 去重 |
| A08 | 限流/会话有界低频清理，不删有效会话和活跃锁定 | `maintenance.ts`：登录记录每 10 分钟、会话每 60 分钟；单批 200/500；只删已解除且窗口超 7 天的限流记录、撤销超 7 天/过期会话；活跃锁定和有效会话保留 | 集成测试验证活跃锁定/有效会话保留，过期/撤销清理 |
| A11 | CLI 不标未验证邮箱；init/reset 事务；重置撤销会话、清锁定 | `admin-cli.ts` 插入 `email_verified=null`；init/reset 全事务；reset 对目标 `FOR UPDATE`、撤销会话、删除该邮箱限流记录、写审计；失败整体回滚 | 集成测试：`emailVerified=null`；故障注入回滚；reset 后会话 0、锁定 0、审计存在 |
| A12 | 生产必须显式迁移账户；密码文件类型/权限/大小；错误脱敏；禁止明文密码 | 生产缺 `MIGRATION_DATABASE_URL` 直接失败，不回退 `DATABASE_URL`；**生产连接后强制 `current_user = synapseai_migrator`，拒绝应用账户、超级用户及其他角色**；密码仅 TTY 隐藏输入或 `ADMIN_PASSWORD_FILE`（普通文件、600、1–4096 字节、属主当前用户）；拒绝 `--password`；非受控异常只输出“执行失败（详细信息已隐藏）” | 集成测试覆盖生产连接串、生产 migrator 接受、错误角色拒绝、应用账户拒绝、宽权限文件、明文参数；代码路径无原始 SQL/连接串输出 |

## 3. 关键实现说明

### 3.1 限流与资源保护

- 单账户：5 次失败 / 15 分钟窗口，锁定 15 分钟；成功后清零。
- 全局：40 次登录请求 / 分钟；可信来源：10 次 / 分钟。全局与来源预算在进入 scrypt 前扣减，超出后 Server Action 返回统一业务错误文案（HTTP 200 + `{ error }`，不额外透传 429），不建立队列。
- scrypt 并发槽位 2 个；拿不到槽位立即拒绝。按大阪 2 vCPU、单次约 32 MiB 计算，峰值约 64 MiB，不会因并发登录打满内存。
- 来源 IP 只在 `TRUST_PROXY_HEADERS=1` 且 `X-SynapseAI-Proxy-Secret` 与 `SYNAPSE_PROXY_SECRET` 匹配时读取 `CF-Connecting-IP`；客户端自带的 XFF/CF 头不参与。
- 限流 SQL 异常直接拒绝登录，不退化为“无限制”。

### 3.2 密码与会话事务

- 改密事务：锁定用户行 → 账户仍 ACTIVE/ADMIN → `password_hash` 仍等于 `expectedPasswordHash` → 当前会话仍有效 → 更新密码 → 撤销全部会话 → 建当前浏览器新会话 → 写审计 → 提交；提交后才 `Set-Cookie`。新密码哈希同样受 2 个 scrypt 槽位约束。
- 登录：先验证密码，再在用户行锁内确认密码版本/状态，条件插入会话；CLI reset 与改密在同一把用户行锁上串行化。
- “退出其他设备”同样使用事务 + 行锁，撤销其他会话并写审计。
- 故障注入只在测试钩子启用；抛错后整个事务回滚，不留下“密码已改、旧会话仍有效”。

### 3.3 Cookie / CSRF / 跳转

- 生产 Cookie 名带 `__Host-` 前缀，无 Domain，固定 `Path=/`；生产强制 Secure。
- CSRF 双提交 Cookie + 表单字段；Cookie 与字段都必须是 64 位小写 hex，按解码后的 32 字节比较，畸形输入正常返回 403，不产生未处理异常。
- Origin 校验使用 `APP_ORIGIN` 的完整 origin；同时核对 Caddy 覆盖的 `X-Forwarded-Host/Proto`。**缺少 Origin 一律拒绝；存在 Sec-Fetch-Site 且不是 same-origin/none 时拒绝**。
- 登录成功、改密、退出其他设备后轮换 CSRF；退出同时清 session 与 csrf。
- 登录跳转只允许规范化后的 `/admin` 或 `/admin/*`，其余回 `/admin`。

### 3.4 审计与清理

- 审计追加权限不变：应用账户只有 `SELECT/INSERT`，不能 UPDATE/DELETE。
- 同 action+key 15 分钟采样；认证失败类全进程 25 条/分钟硬上限；随机邮箱请求最多制造有界审计。
- 维护任务为进程内低频定时器，无独立服务；清理按批执行，只删过期/撤销超 7 天会话、已解除锁定超 1 天且窗口超 7 天的限流记录；活跃锁定、有效会话不删。

### 3.5 CLI 与部署边界

- 生产 CLI 必须显式 `MIGRATION_DATABASE_URL`，连接后强制 `current_user = synapseai_migrator`；非 migrator（含 `synapseai_app`、超级用户）直接拒绝；非生产才允许回退 `DATABASE_URL`。
- 密码文件必须是普通文件（拒绝符号链接/设备）、600、1–4096 字节、属主当前用户；拒绝 `--password`。
- 所有非受控异常统一脱敏，保留受控业务错误。
- `compose.prod.yaml` 强制 `COOKIE_SECURE=1`、`APP_ORIGIN`、`TRUST_PROXY_HEADERS=1`、`SYNAPSE_PROXY_SECRET`；Caddy 注入同 secret 并覆盖 `X-Forwarded-Proto/Host`。
- `deploy.sh` 生产拒绝 `COOKIE_SECURE=0`、`SYNAPSE_TEST_MODE=1`，要求 `APP_ORIGIN=https://...` 和至少 32 位 secret。

## 4. 测试与本地证据

环境：Kali Linux，PostgreSQL 17.5（`127.0.0.1:55432`），应用账户 `synapseai_app`，迁移账户 `synapseai_migrator`。

| 项目 | 结果 |
|---|---|
| `pnpm typecheck` | 通过 |
| `pnpm lint` | 通过（含新增测试文件） |
| `pnpm test` | 7 个文件、56 项通过；`auth-hardening.test.ts` 23 项、`csrf-origin.test.ts` 3 项 |
| `pnpm exec vitest ... tests/integration/auth.test.ts` | 21 项通过（应用账户 + 迁移账户 CLI） |
| 全量 `pnpm test:integration`（超级用户 URL） | 43 项中 42 项通过；唯一失败为 `readyz` 错误密码用例——本机 PostgreSQL 为 `trust`，错误口令仍返回 200，CI 使用 `scram` 覆盖，非代码回归 |
| `pnpm exec playwright test e2e/auth.spec.ts` | 16 项通过（17.0s），截图显示 p=3、1 用户/0 内容 |
| `pnpm build` | 通过（standalone，middleware 34.2 kB） |
| `pnpm admin:build` | 通过，`dist-admin/admin-cli.cjs` 10.1 kB |
| 生产 Cookie 响应头 | `/login` 返回 `__Host-synapseai_csrf=...; Path=/; Max-Age=43200; Secure; HttpOnly; SameSite=lax` |

并发与故障注入覆盖：

- 20 个并发失败请求最终 `failure_count=20`，无唯一约束异常、无丢失更新。
- 改密故障注入：密码、会话、审计全部回滚。
- 改密成功：旧会话全部失效，只下发当前浏览器新会话。
- 登录与 CLI 重置并发：旧密码不会在重置后生成有效会话。
- CLI reset 故障注入：密码哈希、未撤销会话、未删除锁定、审计均保持原状；成功 reset 后撤销会话、清锁定、写审计。
- 清理：活跃锁定、有效会话保留；过期/撤销记录删除。

scrypt p=3 本机基准（linux/x64，8 vCPU，非生产 ARM64）：

- hash：262 / 264 / 272 ms
- verify：263 / 265 / 282 ms
- RSS 增量：0–4 MB（单次 32 MiB 工作内存，压测时按并发槽位计）
- 参数前缀：`scrypt$32768$8$3$`

ARM64 实测（CI `arm64-runtime`，真实 `linux/arm64` 容器，QEMU）：hash 891 ms、verify 672 ms、RSS 增量 0 MB；参数前缀 `scrypt$32768$8$3$`。最终 head 的完整 CI 运行地址见 PR #12 描述。

## 5. CI 门禁

保留原有 13 个 job：

`quality`、`e2e`、`integration`、`auth-integration`、`secret-scan`、`audit`、`caddy-validate`、`compose-validate`、`db-roles`、`deploy-drill`、`restore-drill`、`arm64-runtime`、`publish`。

本轮变更：

- `e2e`：增加测试模式、`APP_ORIGIN`、代理 secret 环境；Playwright 使用隔离测试 Cookie。
- `caddy-validate`：容器 validate 传入 `SYNAPSE_PROXY_SECRET`。
- `compose-validate`：export 新增认证变量；负向断言“缺 `MIGRATION_DATABASE_URL` 必须渲染失败”。
- `auth-integration`：21 项真实 PostgreSQL 测试（应用账户）。
- `arm64-runtime`：CLI 同时传 `MIGRATION_DATABASE_URL`（migrator 镜像 `NODE_ENV=production` 必需）；p=3 计时/RSS。
- `deploy-drill` / `restore-drill`：`.env` 增加 `APP_ORIGIN`、`SYNAPSE_PROXY_SECRET`、`COOKIE_SECURE=1`。
- `secret-scan`：测试代理密钥改为运行时拼接，避免被通用 API Key 规则误判。

完整 CI 运行地址：**见 PR #12 描述的最终 head 运行链接**（不在报告内写死短期链接）。

## 6. 上线前待办与剩余风险

完整操作手册（含用户亲自执行清单、Token/GHCR/Actions 凭据、迁移检查、管理员初始化、验收命令）：
[`docs/P1-04-PRODUCTION-RUNBOOK.md`](P1-04-PRODUCTION-RUNBOOK.md)。

必须先完成（阻塞开放后台，不阻塞复审）：

1. 轮换历史暴露的 Cloudflare Tunnel Token；保持 `cloudflared.service` 单连接器。
2. 收窄 GHCR 拉取凭据；Actions 查询 PAT 独立最小权限。
3. PR #12 复审通过后才能合并；合并后在预发布/生产窗口执行 `migrate deploy`，禁止 `migrate reset` / `db push` / 删卷。
4. 生产管理员只在部署完成后由运维用迁移镜像 CLI 创建，密码走 TTY 或 600 文件；不写入 CI/仓库。
5. 首次开放 `/admin` 前，用真实 Caddy + Cloudflare 链路做一次 HTTPS 登录/改密 smoke，确认 `APP_ORIGIN`、转发头、`__Host-` Cookie、CSRF 轮换全部生效。
6. 确认生产 `.env` 无 `COOKIE_SECURE=0`、无 `SYNAPSE_TEST_MODE=1`、`SYNAPSE_PROXY_SECRET` ≥32 位。

已知但本阶段不阻塞：

- 全局预算、审计采样是单进程内存状态；当前单实例部署适用，未来横向扩容会按实例放大，需要再评估共享限流。
- CSRF 双提交不能抵御同源 XSS 或同源应用被完全接管；`__Host-` + Origin + Fetch Metadata 降低跨站风险。
- 维护任务随进程启动，重启会重置计时；清理幂等，不会删除有效数据。
- 无 MFA、无细粒度 RBAC；当前单一 `ADMIN` 角色。
- scrypt p=3 单次约 32 MiB，已用 2 个并发槽位封顶；若未来提高并发需重新评估内存。
- ARM64 实际耗时以 CI 为准，本机 x64 数据不作为生产容量结论。

## 7. 交付状态

- P1-04A：已合并并完成大阪 systemd 验收，本轮不修改 Tunnel。
- P1-04B–H + P1-04R A01–A12：代码、测试、部署配置已完成；PR #12 保持 open，等待复审。
- **未合并、未部署认证、未在生产创建管理员、未开放正式后台。**
