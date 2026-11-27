# SynapseAI 2.0 · P1-08～P1-09 验收报告

- 报告时间：2026-11-27（北京时间）
- 分支：`feat/p1-08-09-admin-content`
- 基线：`origin/main@d1bf13d86112efda44d1bda1d5faa577f35679d3`（PR #13 合并后的生产基线）
- 范围：P1-08 Markdown 编辑器/实时预览；P1-09 文章草稿、编辑、发布、归档与恢复；补齐分类、标签、置顶、操作日志
- 结论：**本地功能、数据、安全与 UI 验收通过；等待 PR 完整 CI 与 ChatGPT 独立审查，未合并、未部署生产。**

## 1. 验收结论

| 验收项 | 结果 | 证据 |
| --- | --- | --- |
| 新建文章、保存草稿、URL 切换到真实文章 | 通过 | E2E 断言 + 真实数据库 |
| 停止输入后自动保存，且不写审计 | 通过 | E2E 直接查询 `posts.content`；审计截图仅出现创建草稿/发布 |
| Markdown 服务端安全预览、同源/CSRF/管理员校验 | 通过 | E2E 预览 API 安全用例 |
| 发布、公开页可见、归档 404、恢复 200 | 通过 | E2E 状态流转用例 |
| 分类/标签创建、行内编辑、删除保护 | 通过 | E2E + 页面截图 + 集成测试 |
| 置顶、状态、分类筛选、搜索、分页 | 通过 | 集成测试 + 文章管理截图 |
| 操作日志检索与脱敏展示 | 通过 | 集成测试 + 审计截图 |
| 桌面宽布局、移动卡片/编辑预览切换、深色主题 | 通过 | 12 张实际运行截图 |
| Mermaid 在全屏/主题切换后仍可渲染 | 通过 | 新增 E2E 断言 + 最终截图 |
| 时间戳时区一致性 | 通过 | 运行时/种子固定 `timezone=UTC`，新增集成断言 |

生产状态：**未改动**。本批没有新增数据库迁移，没有合并 PR，没有部署大阪生产。

## 2. 实现范围

### 2.1 后台壳层与设计规范

- 新增 `docs/UI-DESIGN-SYSTEM.md`：记录现有主题 token、后台语义 token、列表/编辑器/表单/移动端/无障碍/安全与复用约定。
- 扩展 `src/app/globals.css`：新增 `--surface-subtle`、`--success`、`--warning`、`--danger` 与 Tailwind 映射；新增 `.admin-card`、`.admin-input`、`.admin-select`、`.admin-textarea`、`.admin-table`、`.admin-chip`、`.admin-split`、`.admin-editor-textarea`、`.admin-preview-body`、`.admin-search`、`.admin-inline-input`。
- 后台侧栏改为客户端组件：激活态、桌面 248px 侧栏、移动折叠菜单、主题切换、管理员信息、账户设置、退出。
- `SiteHeader` / `SiteFooter` 从根布局移入 `(public)` 布局，后台和登录页不再渲染公开站点头尾。
- 后台内容区 `max-w-[1500px]`，网格 `248px + 内容区`。

### 2.2 文章后台

- `/admin/posts`：统计、标题/slug 搜索、状态/分类筛选、分页（每页 10 条）、桌面表格/移动卡片、置顶/状态/编辑。
- `/admin/posts/new`、`/admin/posts/[id]`：标题、slug、摘要、分类、标签、置顶；保存/自动保存/发布/归档/恢复状态机。
- `/admin/categories`、`/admin/tags`：创建、行内编辑、删除；有关联文章时拒绝删除。
- `/admin/audit`：按动作/管理员/资源 ID 搜索，元数据截断展示。
- `/admin` 仪表盘：真实统计、最近更新、分类/标签数量、最近审计事件。

### 2.3 编辑器与预览

- `PostEditor`：手动/自动保存、30%–70% 可拖动分屏、全屏覆盖层、移动端“编辑/预览”切换、底部固定操作栏。
- 快捷键：`Ctrl/⌘+S` 保存、`Ctrl/⌘+Enter` 发布、`Esc` 退出全屏。
- `MarkdownPreview`：展示服务端清洗后的 HTML；Mermaid 在客户端用现有 `sanitizeMermaidSvg` 二次清洗后插入；主题切换重渲染。
- 修复了全屏/主题切换时 React 重放服务端 HTML 导致 Mermaid 回到“正在加载流程图…”的问题：每次渲染重新查询当前节点，并监听预览子树中未完成的画布。

### 2.4 服务端与数据安全

- 写操作统一走 `requireAdminAction` + `assertCsrf`；校验分类/标签存在性。
- 更新使用 `expectedUpdatedAt` 乐观锁和 `updateMany where { id, updatedAt }`，防止并发覆盖。
- 发布后 slug 锁定；归档保留 `publishedAt`；恢复保留或补写发布时间。
- 自动保存不写审计；分类/标签删除有关联文章时拒绝。
- 稳定错误码 `VALIDATION/AUTH/CSRF/NOT_FOUND/CONFLICT/SLUG_CONFLICT/TAXONOMY/DB`，不回显 SQL。
- 预览 API `POST /api/admin/markdown/preview`：管理员会话 + `x-csrf-token` + Origin；`Content-Length` 预检和 UTF-8 字节上限（200000 字节），`Cache-Control: no-store`。
- **时区修复**：Prisma driver adapter 会将 timestamptz 的当地时间规范化为 `+00:00`，数据库会话必须固定 UTC。运行时和 E2E seed 均使用 `options: "-c timezone=UTC"`，避免非 UTC 数据库服务器出现 8 小时读写偏移。

## 3. 实际运行环境

- 代码：`/home/new/projects/synapseai`
- 本地数据库：PostgreSQL 17，`127.0.0.1:5433`，库 `synapseai_test`；数据目录 `/home/new/.cache/synapseai-pg`。
- 本地应用：`http://127.0.0.1:3100`，`corepack pnpm exec next start -p 3100`。
- 测试管理员：`admin@e2e.local`（仅测试库）；作者：`author@e2e.local`。
- 验收文章：`p1-08-acceptance`，标题“P1-08 验收：Markdown 编辑与实时预览”，状态 `PUBLISHED`，分类“工程实践”，标签“Markdown/可观测性”，置顶。
- 测试库最终数据：9 篇文章（7 发布、1 草稿、1 归档），2 个用户；操作审计 3 条：1 次登录、创建草稿、发布。

## 4. 测试结果

| 测试 | 结果 | 说明 |
| --- | --- | --- |
| `pnpm lint` | 通过 | 最新工作区 |
| `pnpm typecheck` | 通过 | 最新工作区 |
| `pnpm build` | 通过 | 构建包含后台 6 个页面与预览 API |
| `pnpm test` | **92 passed / 92** | 10 个单元测试文件 |
| `admin-content` 集成测试 | **6 passed / 6** | 真实 PostgreSQL；含 UTC 会话断言 |
| `admin-content` E2E | **4 passed / 4** | 包含 Mermaid 全屏/主题重渲染断言 |
| 完整集成测试（本地） | 57 passed / 2 failed | 2 项为本机环境差异，见下 |

本地完整集成测试的 2 项失败，均不是产品代码缺陷：

1. **`readyz` 错误密码仍返回 200**：本地 PostgreSQL 使用 trust 认证，错误密码也能建立连接；CI 使用密码认证，预期返回 503。
2. **长查询返回 1 条**：测试假设干净库；本地测试库已有验收文章，正文含字母 `x`，被超长查询命中。CI 在干净库执行，预期返回 0。

这两项在 PR 的完整 CI（干净 PostgreSQL + 密码认证）中复核；在 CI 结果出来前，不把“57/59”当作产品通过率。

## 5. 截图证据

所有截图均为本地真实应用、真实 PostgreSQL 数据；桌面 1440×1100，移动 390×844（文章列表为 390×2294 的长图）。

### 5.1 文章管理与仪表盘

![文章管理桌面](screenshots/posts-desktop-light.png)

![文章管理移动端](screenshots/posts-mobile-light.png)

![仪表盘](screenshots/dashboard-desktop.png)

### 5.2 Markdown 编辑器与预览

![编辑器浅色分屏](screenshots/editor-desktop-light.png)

![编辑器预览中的 Mermaid](screenshots/editor-desktop-preview.png)

![编辑器深色](screenshots/editor-desktop-dark.png)

![编辑器全屏](screenshots/editor-fullscreen-light.png)

![移动端编辑](screenshots/editor-mobile-light.png)

![移动端预览](screenshots/editor-mobile-preview.png)

### 5.3 分类、标签与审计

![分类管理](screenshots/categories-desktop.png)

![标签管理](screenshots/tags-desktop.png)

![操作审计](screenshots/audit-desktop.png)

## 6. 提交与审查门禁

- 代码、设计规范、截图与报告统一提交到 `feat/p1-08-09-admin-content`，由单个 PR 交付。
- PR 必须跑完整 CI（quality / E2E / secret scan / dependency audit / Caddy validate / 镜像构建等）。
- 由 ChatGPT 做一次性独立审查，重点检查：服务端鉴权与 CSRF 覆盖、乐观锁与并发、slug 锁定与归档语义、草稿/归档是否泄漏到公开入口、预览清洗与 Mermaid 二次清洗、测试是否真实覆盖、是否有大型单文件或静态假数据。
- **未经独立审查通过，不合并、不部署生产。**
- 独立审查清单与可直接粘贴的审查提示词见 `docs/p1-08-09/CHATGPT-REVIEW.md`。
