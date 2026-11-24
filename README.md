# SynapseAI 2.0

个人技术知识库：技术文章、系列课程、交互测验与项目文档。

## 当前状态

**第一阶段（基础架构）**：Next.js App Router 骨架、Docker Compose 三服务（caddy / app / postgres）、GitHub Actions CI 与 ARM64 镜像发布、Cloudflare Tunnel 接入。文章、认证、课程与测验业务尚未实现。

## 技术栈

- Next.js 15（App Router）+ TypeScript strict
- Tailwind CSS v4 + shadcn/ui 风格组件
- PostgreSQL 17 + Prisma ORM（当前仅占位 schema，无业务表）
- pnpm（版本由 `packageManager` 字段锁定）
- Vitest（单元测试）+ Playwright（端到端）
- Docker Compose + Caddy（HTTP 回源，公网 HTTPS 由 Cloudflare 提供）
- GitHub Actions → GHCR（linux/arm64）

## 本地开发

```bash
pnpm install
pnpm dev        # http://127.0.0.1:3000
pnpm lint && pnpm typecheck && pnpm test
pnpm exec playwright install --with-deps chromium && pnpm build && pnpm test:e2e
```

## 目录

```
src/app          路由与页面（App Router）
src/components   UI 组件（含 shadcn/ui 风格基础件）
src/lib          纯函数与工具
tests/unit       Vitest 单元测试
e2e              Playwright 端到端测试
docs             工程文档（架构/数据库/开发/部署/安全/备份/验收）
scripts          运维脚本（备份/恢复/回滚）
```

## 部署（服务器侧）

```bash
# 服务器只拉取镜像与代码，不执行本地生产构建
cd /opt/synapseai/compose && docker compose pull && docker compose up -d
```

详见 `docs/DEPLOYMENT.md`。

## 维护

工程与内容维护：豆包
