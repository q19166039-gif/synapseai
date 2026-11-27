# 配置边界与一致性

## 单一事实来源

| 配置 | 仓库位置 | 生产位置 | 说明 |
|---|---|---|---|
| Caddy 回源 | `Caddyfile` | `/opt/synapseai/Caddyfile` | 仓库版本为准；部署时复制/挂载 |
| 应用编排 | `compose.prod.yaml` | `/opt/synapseai/compose.prod.yaml` | 镜像 digest 由 `state/images.env` 注入 |
| 环境变量 | `.env`（不入库） | `/opt/synapseai/.env` | 仅服务器持有，600 |
| 发布状态 | `state/`（不入库） | `/opt/synapseai/state/` | `release.json`、`deploy-state.json`、`images.env`、`manifests/` |
| 备份 | `backups/`（不入库） | `/opt/synapseai/backups/` | 600/700 权限 |
| 部署锁 | `state/deploy.lock`（CI） | `/var/lock/synapseai-deploy.lock` | 仅普通文件，禁止符号链接 |
| 系统定时器 | `deploy/systemd/` | `/etc/systemd/system/` | 备份与监控 |

## 公网与内部访问边界

Caddy 监听容器 `:8000`，Cloudflare Tunnel 回源到宿主机回环 `127.0.0.1:8000`。

| 路径 | 公网 Host `blog.synapseai.dpdns.org` | 内部回环 Host |
|---|---|---|
| `/api/healthz` 及子路径 | 404 | 代理到 app，200 |
| `/api/readyz` 及子路径 | 404 | 404 |
| `/healthz` 及子路径 | 404 | 代理到 app（由 app 决定） |
| `/readyz` 及子路径 | 404 | 代理到 app（由 app 决定） |
| `/`、`/posts`、`/rss.xml` 等 | 正常代理 | 正常代理 |

要点：

- `/api/readyz` 在任何 Host 下都由 Caddy 直接 404，只有容器内应用可直连。
- 公网 Host 的四个健康路径及多级子路径在 Caddy 层阻断，不依赖 Next.js 默认 404。
- Caddy 只信任 `private_ranges` 与 `127.0.0.1/32` 的 `X-Forwarded-*`；公网伪造头不会影响客户端 IP。
- `scripts/caddy-runtime-test.sh` 用真实 Caddy 容器验证以上行为，CI `caddy-validate` job 会执行。

## 生产现状与仓库差异

P1-08～P1-09 验收时：

- 生产 Caddyfile SHA256 `90eb437227f81489ff39187771c1497242fc92e30bdc00c0a5d436482503fa60`。
- 仓库旧 Caddyfile SHA256 `eb7af4ad0607d40ce4698345291e1d43bb322a2426525e90722646bc8182ef40`。
- 生产额外块只阻断公网 `/api/healthz` 及其子路径；仓库新版本扩展到四个路径并保留全 Host `/api/readyz` 阻断。
- 两边 `compose.prod.yaml` 一致，SHA256 均为 `5977ef00a45878c3510ac9b94bd58f2f6d2bade415b964f0862871345a9b333d`。

因此本批次部署前必须把仓库 `Caddyfile` 作为目标版本，部署后再做一次生产只读核对；不允许继续保留“生产多一条、仓库少一条”的漂移。

## 变更规则

1. 先改仓库，再走 PR/CI，禁止直接在生产编辑 Caddyfile、compose 或 `.env`。
2. 任何 Host/路径边界变更都必须同时更新 `scripts/caddy-runtime-test.sh` 的断言。
3. 生产配置与仓库哈希不一致时，部署脚本不自动“修补”；先人工核对差异并记录。
4. 备份归档必须包含 `.env`、Caddyfile、compose、release/state/images/history 与 `state/manifests`。
5. 禁止把 `.env`、token、数据库口令、管理员密码写入仓库、PR 描述或日志。
