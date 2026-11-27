# SynapseAI 2.0

个人技术知识库：公开技术文章、分类标签与检索；后台提供单管理员写作、发布与审计。

## 当前状态

**第一阶段（基础架构与内容闭环）已完成（待 P1-10～P1-12 独立审查）**：

- 公开站点：首页、文章列表与详情、分类、标签、中文检索、RSS、sitemap、404 与深浅色主题。
- 内容渲染：Markdown 服务端清洗、代码高亮、KaTeX、Mermaid 安全渲染。
- 后台：单管理员登录、密码重置、文章草稿/发布/归档/恢复、分类标签管理、操作日志。
- 基础设施：Docker Compose 三服务、Caddy 回源、Cloudflare Tunnel、GitHub Actions + GHCR ARM64、CSP、备份恢复与轻量监控脚本。
- 课程、测验、公众注册、评论、附件、向量库与 AI 发布 API 不属于第一阶段，尚未实现。

## 技术栈

- Next.js 15（App Router）+ TypeScript strict
- Tailwind CSS v4 + shadcn/ui 风格组件
- PostgreSQL 17 + Prisma ORM（用户、文章、分类、标签、会话、审计等业务表）
- pnpm（版本由 `packageManager` 字段锁定）
- Vitest（单元与真实 PostgreSQL 集成测试）+ Playwright（端到端）
- Docker Compose + Caddy（HTTP 回源，公网 HTTPS 由 Cloudflare 提供）
- GitHub Actions → GHCR（linux/arm64）
- CSP nonce + strict-dynamic、RSS 2.0、systemd 备份/监控定时器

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

## 文档

- 架构：`docs/ARCHITECTURE.md`
- 部署：`docs/DEPLOYMENT.md`
- 安全：`docs/SECURITY.md`
- 备份恢复：`docs/BACKUP_RESTORE.md`
- 第一阶段收尾：`docs/p1-10-12/README.md`
- 使用指南：`docs/p1-10-12/USAGE-GUIDE.md`
- 架构交接：`docs/p1-10-12/ARCHITECTURE-HANDOVER.md`

## 维护

工程与内容维护：豆包
