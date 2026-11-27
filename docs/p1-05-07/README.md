# P1-05～P1-07 知识库核心功能：施工与验收证据

- 分支：`feat/p1-05-07-knowledge-base`
- 基线：`360ae75d85f0a61e58c57c8ce53424eed253fd35`（P1-04 生产基线）
- 范围：公开知识库、Markdown 安全渲染、分类/标签/中文搜索、SEO 与 HSTS、E2E 与截图
- 状态：本地施工与验证完成；**PR 尚未合并、生产尚未部署**，等待 ChatGPT 一次性独立审查

## 交付内容

### 公开站点

- 首页、文章列表、文章详情、分类列表/详情、标签列表/详情、搜索页
- 路由组 `src/app/(public)/*`；文章不存在时 `notFound()`，文章级 `not-found.tsx`
- 桌面文章页三栏：分类栏 + 正文（最大 860px）+ 目录；移动端分类 chips 与 `<details>` 目录
- 文章详情输出 `BlogPosting` JSON-LD

### Markdown 渲染

- unified / remark / rehype 单一管线：GFM 表格、任务列表、脚注、KaTeX、Shiki 双主题
- Mermaid 在服务端转为 `div[data-mermaid]`，客户端按需动态加载；源码保留换行
- 自定义 HAST 清洗器；`allowDangerousHtml: false`；危险 HTML、脚本、`javascript:` 链接、事件处理器均被过滤
- 标题 h2/h3 锚点与目录由同一 AST 生成

### 分类 / 标签 / 中文搜索

- `listPublicCategories`、`getPublicCategoryBySlug`、`listPublicTags`、`getPublicTagBySlug`
- `searchPublishedPosts`：`Prisma.sql` 参数化 SQL，`strpos(lower(...), lower(query))` 中文子串匹配
- 权重：标题 400 > 分类/标签 300 > 摘要 200 > 正文 100；数据库侧 `LIMIT/OFFSET`
- 公开计数只统计 `PUBLISHED` 且 `publishedAt <= now()`；草稿、归档、未来发布时间排除
- 搜索限流：可信来源 30 次/分钟，全局 120 次/分钟

### SEO / 安全头

- `src/app/robots.ts`、`src/app/sitemap.ts`；robots 拒绝 `/admin`、`/login`、`/api`
- 删除 P1-03 遗留静态 `public/robots.txt`，避免覆盖 metadata 路由
- `Strict-Transport-Security: max-age=86400`，未加 `includeSubDomains` / `preload`

## 本地验证结果

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 类型检查 | `corepack pnpm typecheck` | 通过 |
| Lint | `corepack pnpm lint` | 通过 |
| 单元测试 | `corepack pnpm test` | 8 文件 / 65 用例通过 |
| 生产构建 | `corepack pnpm build` | 通过 |
| 集成测试 | `corepack pnpm test:integration` | 3 文件 / 52 用例通过 |
| Playwright 全量 | `corepack pnpm exec playwright test` | 22 用例通过（auth 12 + knowledge 6 + smoke 4） |
| 生产依赖审计 | `corepack pnpm audit --prod` | 0 漏洞；KaTeX 传递依赖统一到 0.19.1，修复 GHSA-238p-pmpm-9mq7 |
| ARM64 容器 | 见下节 | 通过 |

集成测试使用的隔离库为 `/home/new/tmp/pg-auth`（端口 55432，库名 `synapseai_test`）。该库 `pg_hba.conf` 已改为 `scram-sha-256`，备份为 `pg_hba.conf.bak-p1-05-07`；生产库未触碰。

本地集成测试以迁移账户连接，因此 `auth.test.ts` 中两处“应用账户最小权限/拒绝”断言被跳过；CI 的 `auth-integration` 任务使用应用账户覆盖。

## 搜索性能评估

方法：隔离测试库中分别写入 1,000 / 10,000 篇公开文章，每项 1 次预热 + 5 次计时，先执行 `ANALYZE`，结束后清理。计时包含 Prisma 查询与数据库执行。原始数据见 `docs/p1-05-07/perf-search.json`。

| 查询 | 1,000 篇中位数 | 10,000 篇中位数 | 10,000 篇 P95 |
| --- | ---: | ---: | ---: |
| 搜索第 1 页（10 条/页） | 22.96 ms | 161.81 ms | 208.73 ms |
| 搜索第 50 页（深分页） | 19.76 ms | 153.07 ms | 154.49 ms |
| 公开文章列表第 1 页 | 6.65 ms | 23.81 ms | 24.17 ms |
| 文章详情 | 3.44 ms | 2.79 ms | 3.84 ms |
| 分类详情 | 2.62 ms | 9.86 ms | 10.40 ms |
| 标签详情 | 3.85 ms | 24.46 ms | 24.96 ms |
| 标签列表 | 5.64 ms | 31.23 ms | 31.75 ms |

结论：当前实现不引入独立搜索服务，10,000 篇时标题全量扫描约 162 ms 中位、209 ms P95，列表/分类/标签在可接受范围。若后续内容规模继续增长，再评估 `pg_trgm` 索引或独立搜索服务，不在本批次擅自引入。

## ARM64 运行验证

- 镜像：`synapseai:p1057-arm64`，`Architecture=arm64`，镜像 ID `sha256:33e936225d514692ef4ff949e3117b60e902fd1c6a07777e7aec23b255831d17`
- 容器内 `uname -m`：`aarch64`
- 基础镜像：`node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a`（与 Dockerfile 一致）
- 本机为 x86_64，使用 QEMU binfmt 运行 `linux/arm64` 镜像；CI `arm64-runtime` 在原生 ARM64 runner 上重建并执行 readyz/Prisma/迁移验证
- 在 ARM64 应用容器内请求 `/posts/e2e-knowledge-showcase`：
  - HTTP 200；`Strict-Transport-Security: max-age=86400`
  - `class="katex"`、`shiki`、`data-mermaid`、`BlogPosting` 均存在
  - Mermaid `data-mermaid` 源码保留换行
  - 无 `script>alert`、无 `onerror=`、无 `javascript:`；只有 Next.js 正常 `<script src>`
  - `/robots.txt` 返回完整 `Disallow: /admin`、`/login`、`/api`
  - 中文搜索返回 `1 篇公开文章`
- 截图：`docs/p1-05-07/screenshots/arm64-article.png`

## 截图

| 文件 | 内容 |
| --- | --- |
| `home-desktop.png` | 首页、最新文章、分类/标签入口 |
| `article-desktop.png` | 桌面文章三栏、Markdown、目录 |
| `article-code.png` | SQL 代码块与“已复制” |
| `article-katex.png` | KaTeX 公式 |
| `article-mermaid.png` | Mermaid SVG |
| `search-results.png` | 中文搜索 1 篇结果 |
| `category-page.png` | 工程实践分类页 |
| `article-mobile-dark.png` | 390×844 移动端深色文章页（Mermaid 已渲染） |
| `arm64-article.png` | ARM64 应用容器实际渲染 |

截图由 `e2e/knowledge.spec.ts` 生成；ARM64 截图在容器运行后单独生成。

## 数据与迁移

- 本批次**没有新增 migration**，未修改 `0001_init` / `0002_auth`
- 仅新增公开查询函数、索引使用现有 `posts(status, published_at)` 等；无 schema 变更
- E2E 数据由 `prisma/seed-e2e.ts` 写入，脚本只允许数据库名含 `test`
- 未写生产测试文章，未修改 Cloudflare Tunnel / sing-box

## 待审查事项

1. PR CI 是否全绿（quality、integration、auth-integration、e2e、secret-scan、audit、caddy/compose、ARM64）
2. `/robots.txt` 静态文件删除是否随 PR 正确生效
3. 本地 `standalone` 产物路径受 `/home/new/package-lock.json` 影响；Docker 构建上下文内未复现，CI 构建需确认 `server.js` 位于根目录
4. HSTS 仅代码加入，生产未部署；部署需在审查通过后另行执行
5. CI e2e 使用应用账户，需确认 `db:seed:e2e` 的 DML 授权足够

**审查通过前不得合并 PR，也不得部署生产。**
