# 部署说明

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

## 目录职责（大阪服务器）

| 路径 | 职责 |
|---|---|
| `/home/ubuntu/synapseai` | Git 仓库镜像（只读拉取，不在此构建） |
| `/opt/synapseai` | 部署清单根目录：`compose.prod.yaml`、`Caddyfile`、`.env`（600） |
| `/opt/synapseai/scripts` | `lib.sh` / `deploy.sh` / `rollback.sh` / `backup.sh` / `restore.sh` |
| `/opt/synapseai/state` | `release.json`（current/previous）与 `deploy-history.log`（600） |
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

1. 镜像引用必须是本仓库的 `@sha256:…` 或 `:<40 位 commit SHA>`；`latest`、`main` 等一律拒绝
2. 拉取后读取镜像标签 `org.opencontainers.image.source` 与 `org.opencontainers.image.revision`，确认镜像确实由目标 commit 构建
3. 通过 GitHub API 校验该 commit 在 `main` 上存在 `conclusion=success` 的 `pipeline` 运行（同 commit、同一次运行，不复用其他 commit 的结果）
4. 部署锁 `/var/lock/synapseai-deploy.lock`（`flock`）防并发
5. 迁移前强制 `scripts/backup.sh`；迁移以一次性镜像执行，与应用启动分离
6. 部署后等待 `healthz`，再在容器内探测 `readyz`（真实 `SELECT 1`），最后校验容器实际镜像 ID 与目标一致
7. 原子写入 `state/release.json`（current / previous）并追加 `deploy-history.log`

## 回滚流程

```bash
./scripts/rollback.sh --migrate-image ghcr.io/q19166039-gif/synapseai@sha256:<上一版本 migrate digest>
```

- 省略镜像引用时回滚到 `state/release.json` 的 `previous`
- 回滚前用**目标版本**的迁移镜像执行 `prisma migrate status`；若数据库已应用到比目标更新的迁移（结构不兼容），直接拒绝回滚
- 回滚只切换运行镜像：不执行 `migrate reset`、不 `pg_restore`、不删除数据卷
- 回滚后同样要求 healthz + readyz + 运行镜像 digest 校验，不接受“旧容器 HTTP 200 即成功”

## CI → 镜像发布门禁（R01）

`.github/workflows/pipeline.yml` 是唯一流水线：

- `quality` / `e2e` / `secret-scan` / `audit` / `caddy-validate` / `compose-validate` 全部为必需检查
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

`synapseai-tunnel.service`（systemd，开机自启、失败自动重启）：
`cloudflared tunnel run --token-file /etc/cloudflared/tunnel-token`（root:root 600）。

## 禁止

- 服务器本地执行 Next.js 生产构建
- 使用 `latest` 部署（compose.prod.yaml 在设计上已不可能）
- 同时让两台机器连接同一隧道
- 在正式库上做恢复演练（演练必须使用独立测试库）
