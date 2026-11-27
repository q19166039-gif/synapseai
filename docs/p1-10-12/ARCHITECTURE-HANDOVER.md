# 架构与交接

## 运行链路

```
浏览器
  │ HTTPS
  ▼
Cloudflare（TLS / WAF / Tunnel）
  │ tunnel → 127.0.0.1:8000
  ▼
Caddy（容器 caddy，auto_https off）
  │ http://app:3000
  ▼
Next.js 15（standalone，非 root，未发布宿主机端口）
  │ postgres:5432
  ▼
PostgreSQL 17（容器 postgres，数据卷 pgdata）
```

- 公网 HTTPS 由 Cloudflare 终止；Caddy 只做回源、健康检查、安全头和日志。
- 应用容器只注入 `DATABASE_URL`（`synapseai_app`），迁移容器单独用 `MIGRATION_DATABASE_URL`（`synapseai_migrator`）。
- `cloudflared` 由 systemd 托管，不在 compose 内。

## 代码边界

| 目录 | 职责 |
|---|---|
| `src/app` | 路由、页面、Server Actions/Route Handlers 编排 |
| `src/components` | 展示组件与交互控件 |
| `src/lib` | 纯函数：CSP、RSS、Markdown、校验、SEO |
| `src/server` | 认证、会话、限流、审计、数据库访问 |
| `src/server/db` | Prisma 查询与可见性过滤 |
| `prisma` | schema、迁移、seed、ARM64 检查 |
| `scripts` | 部署、回滚、备份、恢复、监控、Caddy 测试 |
| `e2e` | Playwright 真实浏览器回归 |
| `tests` | 单元与真实 PostgreSQL 集成 |

规则：外部输入服务端校验；后台写操作必须会话 + CSRF + 同源；公开读取只查 PUBLISHED 且已到发布时间。

## 数据模型

核心表：

- `users`：管理员/作者，`role`、`status`、`password_hash`
- `sessions`：会话哈希、`last_used_at`、撤销状态
- `posts`：标题、slug、摘要、正文、状态、发布时间、作者、分类
- `categories` / `tags` / `post_tags`
- `audit_logs`：只追加，应用账户无 UPDATE/DELETE
- `login_attempts`：登录限流与锁定

应用账户权限：

- 业务表 DML
- `audit_logs` 仅 `SELECT/INSERT`
- `_prisma_migrations` 无权限
- 无 DDL

## 认证与内容流

1. 登录：密码 scrypt 校验 → 创建会话 → `__Host-` Cookie（Secure、HttpOnly、SameSite）。
2. 后台写：校验会话、CSRF、同源 Origin；事务内写文章/关联/审计。
3. 发布：正文非空、slug 锁定；`publishedAt` 到点后公开可见。
4. 公开读取：列表/搜索/分类/标签/sitemap/RSS 统一过滤 PUBLISHED + 已到发布时间。
5. 归档：公开入口立即消失；恢复保留原 `publishedAt`。

## 发布与运维

| 动作 | 入口 |
|---|---|
| PR CI | `.github/workflows/pipeline.yml`：lint/typecheck/unit/integration/build/e2e/caddy/audit/arm64 |
| 镜像 | GHCR `ghcr.io/q19166039-gif/synapseai`，linux/arm64 |
| 清单 | CI artifact `release-manifest-<commit>` |
| 部署 | `scripts/deploy.sh`：锁 → 清单/CI artifact 校验 → 备份 → 迁移 → 切换 → 健康检查 → 发布清单 |
| 回滚 | `scripts/rollback.sh`：只切镜像，不做数据库回滚 |
| 备份 | `scripts/backup.sh`：predeploy/daily/weekly |
| 恢复 | `scripts/restore.sh`：校验 + 生产库保护 |
| 演练 | `scripts/db-restore-drill.sh` |
| 监控 | `scripts/monitor.sh` + systemd timer |

## 凭据边界

| 凭据 | 位置 | 规则 |
|---|---|---|
| 管理员密码 | `/opt/synapseai/secrets/admin-pass` | 600，只读挂载，禁止回显 |
| GitHub token | `/opt/synapseai/github.env` 的 `GITHUB_TOKEN` | 600，脚本映射为 `GH_TOKEN`，禁止回显 |
| 数据库口令 | `/opt/synapseai/.env` | 600，不进仓库/日志 |
| SSH key | 本机 `~/.ssh/ssh-key-2026-08-03.key` | 不复制到仓库 |
| GHCR 凭据 | 服务器 docker login | 最小 `read:packages` |

## 交接检查

- [ ] 能说清 Cloudflare → Caddy → app → postgres 的每一跳。
- [ ] 知道生产目录 `/opt/synapseai` 与状态文件位置。
- [ ] 能独立执行 `deploy.sh`、`rollback.sh`、`backup.sh`、`restore.sh`。
- [ ] 知道恢复生产库必须显式 `RESTORE_ALLOW_PRODUCTION=1`。
- [ ] 知道备份保留 7 daily + 4 weekly，异地加密尚未开通。
- [ ] 知道监控 10 项检查与 `state/monitor-status.json`。
- [ ] 知道 CSP 默认 enforce，可切 Report-Only，生产尚未验证。
- [ ] 知道本批次 PR 未合并、未部署，生产仍是 P1-08/09 版本。
- [ ] 不把任何凭据写入文章、PR、截图或日志。
