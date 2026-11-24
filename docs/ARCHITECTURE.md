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

## 模块边界（准��，第一阶段仅落地骨架）

| 域 | 职责 |
|---|---|
| `app/` | 页面与路由，只做编排与渲染 |
| `components/` | 展示组件，不含复杂业务逻辑 |
| `lib/` | 纯函数、工具、校验 |
| `services/` | 业务服务（后续阶段） |
| `server/db/` | Prisma 数据访问（后续阶段） |

规则：UI 不承担复杂业务逻辑；所有外部输入服务端校验；禁止单文件巨型应用。

## 运行形态

- 应用：`node server.js`（Next standalone），监听 `0.0.0.0:3000`
- 健康检查：`GET /api/healthz`（存活），`GET /api/readyz`（依赖可达性，含 DB TCP 探测）
- 镜像：`ghcr.io/q19166039-gif/synapseai:<commit-sha>`，架构 `linux/arm64`
