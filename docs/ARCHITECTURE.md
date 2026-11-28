# 架构说明

## 分层

```
Cloudflare（公网 HTTPS / 隧道）
        │  tunnel → 127.0.0.1:8000
        ▼
Caddy（容器 caddy，仅 HTTP 回源，auto_https off）
        │  http://app:3000
        ▼
Next.js（容器 app，standalone 输出，非 root，未发布宿主机端口）
        │  postgres:5432（容器网络内）
        ▼
PostgreSQL 17（容器 postgres，数据卷 pgdata，未发布宿主机端口）
```

## 模块边界

| 域 | 职责 |
|---|---|
| `app/` | 页面、路由、Server Actions/Route Handlers，只做编排与渲染 |
| `components/` | 展示组件与交互控件，不含复杂业务逻辑 |
| `lib/` | 纯函数：CSP、RSS、Markdown、SEO、校验 |
| `server/` | 认证、会话、限流、审计、数据库访问 |
| `server/db/` | Prisma 查询与公开可见性过滤 |
| `prisma/` | schema、迁移、seed、ARM64 检查 |
| `scripts/` | 部署、回滚、备份、恢复、监控、Caddy 测试 |

规则：UI 不承担复杂业务逻辑；所有外部输入服务端校验；后台写操作必须会话 + CSRF + 同源；公开读取只查 PUBLISHED 且已到发布时间。

## 运行形态

- 应用：`node server.js`（Next standalone），监听 `0.0.0.0:3000`
- 健康检查：`GET /api/healthz`（存活），`GET /api/readyz`（真实查询 + schema 就绪，仅容器内直连）
- 公网：Cloudflare Tunnel → Caddy `:8000` → app:3000
- 镜像：`ghcr.io/q19166039-gif/synapseai:<commit-sha>`，架构 `linux/arm64`
- 发布审计：CI artifact `release-manifest-<commit>` + `state/manifests/`，详见 `docs/p1-10-12/RELEASE-AUDIT.md`
