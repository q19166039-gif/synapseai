# 部署说明

## 目录职责（大阪服务器）

| 路径 | 职责 |
|---|---|
| `/home/ubuntu/synapseai` | Git 仓库镜像（只读拉取，不在此构建） |
| `/opt/synapseai` | 部署清单根目录：`compose.yaml`、`Caddyfile`、`.env`（600）、`scripts/`（备份/恢复/回滚）、`data/`（postgres、caddy 持久化）、`backups/`、`logs/` |
| `/opt/synapseai/data` | 持久化数据（postgres 卷、caddy 数据） |
| `/opt/synapseai/backups` | 备份产物 |
| `/opt/synapseai/scripts` | 备份/恢复/回滚脚本 |
| `/opt/synapseai/logs` | 运行日志 |

## 部署流程（镜像路线）

1. PR 合并 `main` → CI 构建 `linux/arm64` 镜像并推送 GHCR。
2. 记录 commit SHA 与镜像 digest。
3. 服务器 `docker compose pull` + `up -d`（`IMAGE_TAG` 用 SHA）。
4. `curl -s 127.0.0.1:8000/api/healthz` 验证。
5. 失败则回滚至上一可用 SHA。

## 端口规则

- Caddy：`127.0.0.1:8000`（与 Cloudflare 隧道回源一致）
- app：仅容器内 `3000`，不发布宿主机
- postgres：不发布宿主机端口

## 隧道

`synapseai-tunnel.service`（systemd，开机自启、失败自动重启）：
`cloudflared tunnel run --token-file /etc/cloudflared/tunnel-token`（文件 root:root 600）。日志级别 info。

## 禁止

- 服务器本地执行 Next.js 生产构建。
- 使用 `latest` 部署。
- 同时让两台机器连接同一隧道。
