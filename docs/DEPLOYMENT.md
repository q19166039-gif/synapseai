# 部署说明

P1-04 认证上线的凭据轮换、迁移检查、管理员初始化与验收清单见
[`docs/P1-04-PRODUCTION-RUNBOOK.md`](P1-04-PRODUCTION-RUNBOOK.md)。

## 编排文件分工（R03）

| 文件 | 用途 | 是否允许本地 build | 镜像标签 |
|---|---|---|---|
| `compose.yaml` | 本地/开发 | 允许 | `IMAGE_TAG:-latest`（仅本机） |
| `compose.prod.yaml` | 生产（大阪） | **禁止** | 必须 `APP_IMAGE`，digest 或 40 位 commit SHA |

生产编排要点：

- `app` 只有 `image: ${APP_IMAGE:?...}`，没有 `build:`；缺少 `APP_IMAGE` 时 compose 直接报错，不会拉 `latest`
- `postgres` / `caddy` 锁定版本 + digest（`postgres:17-alpine@sha256:f9cf3e1f…`、`caddy:2.10-alpine@sha256:4c6e91c6…`）
- 全部服务 `security_opt: no-new-privileges`，配置 `pids_limit`，caddy 额外 `cap_drop: ALL`
- `migrator` 是 `profiles: ["tools"]` 的一次性任务，`up` 不会启动它

### 认证与代理信任必需配置（P1-04R A02/A06/A11）

生产 `.env`（600）必须包含以下非默认项，否则 compose 直接拒绝渲染：

| 变量 | 要求 |
|---|---|
| `APP_ORIGIN` | 完整公网 Origin，如 `https://blog.synapseai.dpdns.org`；不接受路径或查询，生产必须 https |
| `SYNAPSE_PROXY_SECRET` | 至少 32 字节随机值（`openssl rand -hex 32`），Caddy 与 app 使用同一值 |
| `COOKIE_SECURE` | 生产固定 `1`；`deploy.sh` 拒绝 `0` |
| `TRUST_PROXY_HEADERS` | 生产固定 `1`，只与 `SYNAPSE_PROXY_SECRET` 同时生效 |
| `MIGRATION_DATABASE_URL` | 迁移账户连接串；运行 CLI 与 `migrate` 必须显式提供，不回退 `DATABASE_URL` |

信任链固定为：Cloudflare → 本机 `cloudflared` → Caddy（仅回环 `127.0.0.1:8000`）→ app。
Caddy 覆盖 `X-Forwarded-Proto=https`、`X-Forwarded-Host` 并注入共享密钥；应用只有收到匹配密钥时才读取 `CF-Connecting-IP`，客户端自行提交的 XFF/CF 头一律忽略。生产环境不得设置 `SYNAPSE_TEST_MODE=1`，`deploy.sh` 会拒绝。

## 目录职责（大阪服务器）

| 路径 | 职责 |
|---|---|
| `/home/ubuntu/synapseai` | Git 仓库镜像（只读拉取，不在此构建） |
| `/opt/synapseai` | 部署清单根目录：`compose.prod.yaml`、`Caddyfile`、`.env`（600） |
| `/opt/synapseai/scripts` | `lib.sh` / `deploy.sh` / `rollback.sh` / `backup.sh` / `restore.sh` |
| `/opt/synapseai/state` | `release.json`（current/previous）、`deploy-state.json`（状态机）、`images.env`（当前镜像引用，600）、`deploy-history.log`（600） |
| `/opt/synapseai/backups` | 备份产物 |
| `/opt/synapseai/data` | postgres、caddy 持久化数据 |

## 部署流程

```bash
# 1) 从发布记录里取 commit SHA 与 digest（pipeline 的 Publish job summary）
# 2) 在 /opt/synapseai 执行（服务端会校验 CI 状态与镜像来源）
./scripts/deploy.sh ghcr.io/q19166039-gif/synapseai@sha256:<digest> \
    --migrate-image ghcr.io/q19166039-gif/synapseai@sha256:<migrate-digest>
```

`deploy.sh` 的硬性检查（任一不满足即退出，不允许“先上线再说”）：

1. **应用镜像与迁移镜像分别校验引用形态**：应用镜像禁止带 `-migrate` 标签；迁移镜像必须是 `-migrate` 或独立 digest（R10）
2. **生产必须提供 `--manifest release-manifest.json`**，清单必须同时包含 `appDigest` / `migrateDigest` / `commit` 三个字段，缺一即拒绝；生产部署与回滚都必须使用完整 digest 引用，禁止标签（R20）
3. 出现清单时交叉校验三个字段的实际取值（全 64 位 sha256、40 位 commit，且与拉取到的镜像一一对应）（R10/R20）
4. 拉取后读取镜像标签 `org.opencontainers.image.source` 与 `org.opencontainers.image.revision`，确认镜像确实由目标 commit 构建，且应用与迁移镜像 commit 相同
5. 通过 GitHub API 校验该 commit 在 `main` 上存在 `conclusion=success` 的 `pipeline` 运行（同 commit、同一次运行）
6. 部署锁 `/var/lock/synapseai-deploy.lock`（`flock`）防并发
7. `APP_IMAGE` / `MIGRATE_IMAGE` 在**整个事务内**固定并通过**当前进程环境变量**传给 compose；`state/images.env` 只在验收通过后才更新，dry-run / 失败都不写（R19）
8. 生产必须显式配置 `MIGRATION_DATABASE_URL`（迁移账户），**禁止回退到应用账户连接串**（R11）
9. 迁移前强制 `scripts/backup.sh`；**生产环境 `--skip-backup` 直接拒绝**（R14）。备份排在「起库 + 首次角色初始化」之后、迁移之前（首次部署时 `pg_dump` 需要 postgres 容器已就绪）
10. 角色初始化：`compose up -d postgres` → 等 `pg_isready` → `db-bootstrap-roles.sh`（建角色/库级权限）→ `migrate deploy` → 再次 `db-bootstrap-roles.sh` 补逐表授权（脚本幂等；首次无表时逐表授权由 `to_regclass` 跳过）
11. 迁移前执行 `migrate status` 一致性检查：数据库若已应用本地不存在的更新迁移，拒绝部署（防止把旧 commit 部署到已升级的库）
12. 迁移以一次性镜像执行（`prisma migrate deploy` 直连 Node CLI，不运行时下载 pnpm），与应用启动分离
13. 状态机 `PENDING → MIGRATING → STARTING → VERIFYING → SUCCESS/FAILED`，每次转换写入 `state/deploy-state.json` 与历史；失败条目记录 **target（目标 ref/digest/commit）**、**running（失败瞬间实际运行的镜像）**、**migration（applied/pending/error/unknown）** 与失败阶段（R14/R19）
14. 部署后等待 `healthz`，再在容器内探测 `readyz`（真实查询 + **业务表/schema 就绪**），最后校验容器实际镜像 ID 与目标一致
15. 迁移已成功但应用启动/验证失败时，**不盲目回退数据库**，状态置 `FAILED` 等人工判断（R14）

### dry-run 与失败恢复（R19）

- `deploy.sh --dry-run` / `rollback.sh --dry-run` / `recover.sh --dry-run`：只做校验与计划打印，**不写 `deploy-state.json`、`images.env`、`release.json`，不改动运行容器**；CI 演练用文件哈希对比回归。
- 部署失败后：`release.json` 与 `images.env` 仍指向**上一次验收通过**的版本；状态文件记录目标版本、实际运行版本与迁移状态，便于判断是"库已升级、应用未切换"还是"完全没动"。
- 宿主机重启 / 服务重建后需要重新拉起应用时，**不要直接 `docker compose up -d`**，用统一入口：
  ```bash
  ./scripts/recover.sh --dry-run   # 先看 schema 是否与 images.env 里的旧应用兼容
  ./scripts/recover.sh             # 兼容才启动，否则拒绝并提示前向修复
  ```
  该脚本会用 `images.env` 记录的迁移镜像跑 `migrate status`，数据库已领先于旧应用时直接拒绝启动。

## 回滚流程

```bash
./scripts/rollback.sh --migrate-image ghcr.io/q19166039-gif/synapseai@sha256:<上一版本 migrate digest>
```

- 省略镜像引用时回滚到 `state/release.json` 的 `previous`（应用镜像与迁移镜像成对取用）
- 回滚与部署使用**同一套镜像门禁**：引用形态校验、digest 校验、CI 状态校验、部署锁
- 回滚前用**目标版本**的迁移镜像执行 `prisma migrate status`；若数据库已应用到比目标更新的迁移（结构不兼容），直接拒绝回滚
- 回滚只切换运行镜像：不执行 `migrate reset`、不 `pg_restore`、不删除数据卷；**不允许“顺便回退数据库”**
- 回滚后同样要求 healthz + readyz + 运行镜像 digest 校验，并把回滚目标写入 `state/release.json`（current）与 `images.env`
- 失败时状态机记录 `FAILED` 与失败阶段（`verifying-schema` / `starting` / `verifying`）

## CI → 镜像发布门禁（R01）

`.github/workflows/pipeline.yml` 是唯一流水线：

- `quality` / `e2e` / `secret-scan` / `audit` / `caddy-validate` / `compose-validate` / `integration` / `db-roles` / `deploy-drill` / `restore-drill` / `arm64-runtime` 全部为必需检查
- `audit` 采用 fail-closed 门禁：报告缺失/空/非法 JSON、扫描工具异常退出、未处置的生产 high/critical、过期或通配符豁免 → 一律失败
- `compose-validate` 的 ShellCheck 是强制门禁（无 `|| true`），并断言“缺少 `MIGRATION_DATABASE_URL` 时 compose 必须渲染失败”
- `db-roles` 使用新建库 + 真实迁移账户：migrator 执行 `migrate deploy`，app 用真实 Prisma CRUD，验证表所有权、审计表只追加、迁移表无权限、无 DDL、重复迁移幂等
- `deploy-drill` 在隔离环境（临时 PostgreSQL + 本地镜像）实跑 `deploy.sh` / `rollback.sh`：首次部署、重复部署幂等、错误镜像引用拒绝、迁移失败拒绝上线且不破坏运行版本
- `arm64-runtime` 在真实 `linux/arm64` 容器内运行 `prisma/arm64-check.mjs`（pg 驱动层）**与** `prisma/arm64-prisma-check.ts`（构建期打包的 Prisma 业务层：建文章+标签、公开查询、草稿隔离、唯一约束、事务提交/回滚、分类删除保护、发布状态机）
- `publish` 通过 `needs` 依赖上述全部 job，只在 `push` 到 `main` 或手动运行且勾选发布时执行；检查失败时 `publish` 必然被跳过
- 只有 `publish` job 拥有 `packages: write`
- 发布记录写入 job summary 并上传 `release-manifest.json`：commit SHA、app digest、本次 CI 运行地址

## 分支保护现状（替代门禁）

私有免费仓库不支持 GitHub 分支保护规则（API 返回 403 / 计划不支持）。替代方案：

1. workflow `needs` 链保证“检查不通过 → 不发镜像”
2. `deploy.sh` 部署前再校验一次该 commit 的 CI 状态（不依赖仓库设置，可离线审计）
3. 默认分支已设为 `main`，后续 PR/CI/镜像构建均基于 `main`

## 端口规则

- Caddy：`127.0.0.1:8000`（Cloudflare 隧道回源）
- app：仅容器内 `3000`，不发布宿主机
- postgres：不发布宿主机端口

## 隧道

由 `cloudflared.service`（systemd，开机自启、失败自动重启）托管，unit 模板见
`deploy/systemd/cloudflared.service`，安装与回退步骤见 `deploy/systemd/README.md`。

- 二进制：`/usr/local/bin/cloudflared`（2026.11.2）
- Token：`/etc/cloudflared/tunnel-token`（root:root 600，只由 `--token-file` 读取）
- 回源：Caddy `127.0.0.1:8000`
- 同一时间只允许一个连接器进程；切换托管方式前必须先停旧进程

## 禁止

- 服务器本地执行 Next.js 生产构建
- 使用 `latest` 部署（compose.prod.yaml 在设计上已不可能）
- 同时让两台机器连接同一隧道
- 在正式库上做恢复演练（演练必须使用独立测试库）
