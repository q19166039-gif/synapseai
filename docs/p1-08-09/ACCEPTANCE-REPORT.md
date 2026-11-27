# SynapseAI 2.0 · P1-08～P1-09 验收报告

- 报告时间：2026-11-27（北京时间）
- PR：`#14` <https://github.com/q19166039-gif/synapseai/pull/14>（**Draft，未合并、未部署**）
- 分支：`feat/p1-08-09-admin-content`
- 代码验收提交：`3eba3b6e26a90be2df08fce92a5f1e440e0c6458`
- 基线：`origin/main@d1bf13d86112efda44d1bda1d5faa577f35679d3`（PR #13 合并后的生产基线）
- 范围：P1-08 Markdown 编辑器与实时预览；P1-09 文章草稿、编辑、发布、归档、恢复；分类、标签、置顶、操作日志；后台 UI 设计规范
- 结论：**功能与数据、安全、UI 验收通过；导航草稿边界被独立审查阻断，不具备合并条件。生产未改动。**

## 1. 结论摘要

| 维度 | 结论 | 依据 |
| --- | --- | --- |
| P1-08/09 功能闭环 | 通过 | 真实 PostgreSQL 的 E2E、集成与 CI |
| 安全边界 | 通过 | 管理员会话 + CSRF + Origin；Markdown 服务端清洗；CI 安全门禁 |
| 数据一致性 | 通过 | 乐观锁、slug 锁定、归档语义、分类/标签关联删除保护、审计事务 |
| UI 与响应式 | 通过 | 12 张 CI 实拍截图；桌面/移动/深色/全屏 |
| 草稿生命周期 | **阻断** | 第九轮独立审查 2 项 P1，见第 4 节 |
| 合并 / 生产部署 | **不允许** | PR 保持 Draft；未合并、未部署 |

## 2. 交付范围

### 2.1 后台壳层与设计规范

- `docs/UI-DESIGN-SYSTEM.md` 固化主题 token、后台语义 token、列表/编辑器/表单/移动端/无障碍/安全约定。
- 后台 248px 侧栏、移动折叠菜单、激活态、管理员信息、账户设置与退出。
- 后台内容区 `max-w-[1500px]`；公开站点头尾只保留在 `(public)` 布局。

### 2.2 文章管理

- `/admin/posts`：真实统计、标题/slug 搜索、状态/分类筛选、分页、桌面表格/移动卡片、置顶与状态展示。
- `/admin/posts/new`、`/admin/posts/[id]`：标题、slug、摘要、分类、标签、置顶；保存/自动保存/发布/归档/恢复。
- `/admin/categories`、`/admin/tags`：创建、行内编辑、删除；有文章关联时拒绝删除。
- `/admin/audit`：动作/管理员/资源 ID 检索，元数据截断。
- `/admin`：真实统计、最近更新、分类/标签数量、最近审计。

### 2.3 编辑器与预览

- 手动/自动保存；30%–70% 拖动分屏、全屏、移动端编辑/预览切换、底部操作栏。
- `Ctrl/⌘+S` 保存、`Ctrl/⌘+Enter` 发布、`Esc` 退出全屏。
- 服务端安全预览；`MarkdownPreview` 展示清洗 HTML；Mermaid 客户端二次清洗并在主题切换后重渲染。
- 草稿本地存储信封、`seq`、`window.name` 兜底、冲突快照、源稿保护与新建草稿延迟清理。

### 2.4 服务端与数据安全

- 后台写操作统一 `requireAdminAction` + `assertCsrf`；Origin 同源校验。
- 分类/标签存在性校验；更新使用 `expectedUpdatedAt` 乐观锁与带 `updatedAt` 条件的 `updateMany`。
- 发布后 slug 锁定；归档保留 `publishedAt`；恢复保留或补写发布时间。
- 自动保存不写审计；业务写入与审计在同一事务。
- 预览 API：管理员 + CSRF + Origin；UTF-8 字节上限 200000；`Cache-Control: no-store`。
- Prisma 连接固定 `timezone=UTC`，消除本地数据库 8 小时偏移。

## 3. 测试与 CI 证据

### 3.1 本地验证（代码提交 `3eba3b6`）

| 检查 | 结果 | 说明 |
| --- | --- | --- |
| `pnpm lint` | 通过 | 当前工作区 |
| `pnpm typecheck` | 通过 | 当前工作区 |
| `pnpm build` | 通过 | Next.js production build |
| `pnpm test` | **92 passed / 92** | 10 个测试文件，日志 `/tmp/p108-unit-final2.log` |
| 后台专项 E2E | **12 passed / 12** | 29.7s；含新增双存储失败用例，日志 `/tmp/p108-e2e-fix13.log` |
| 完整本地 E2E | **38 passed / 38** | 59.7s；Chromium，真实 PostgreSQL，日志 `/tmp/p108-e2e-full3.log` |

用户原话为“11 条专项 E2E”。实际数量为 **12 条**：在原有 11 条基础上新增“双存储失败时取消后退保留内存正文并提示复制”。完整 E2E 相应从 37 条增至 38 条。报告按实际数量记录，不把 12 条写成 11 条。

### 3.2 GitHub Actions（代码提交 `3eba3b6`）

- Run：<https://github.com/q19166039-gif/synapseai/actions/runs/46019531579>
- 结果：**completed / success**
- Job：13 个，12 个 success，`Publish ARM64 Image` skipped（PR 不发布镜像），整体 success。
- 关键 Job：Lint / Typecheck / Unit / Build、PostgreSQL 集成测试、认证集成测试、Playwright E2E、Secret Scan、Dependency Audit、ARM64 真实容器验证、备份恢复演练均 success。
- CI 截图 artifact：`p1-08-09-screenshots`，id `15207328345`，12 张 PNG，已下载核对数量与文件名。

### 3.3 截图

`docs/p1-08-09/screenshots/` 下 12 张截图均由真实应用和真实 PostgreSQL 数据生成：

- 文章管理：桌面浅色、移动端。
- 编辑器：桌面浅色、预览、深色、全屏、移动端编辑、移动端预览。
- 其他：仪表盘、分类、标签、审计。

CI 同批 artifact 与本目录文件对应；桌面 1440×1100，移动 390×844（列表长图 390×2294）。

## 4. 独立审查结论

### 4.1 载体与边界

审查由本机 `codex` CLI（OpenAI 模型 `gpt-6.1-sol`）以 `--sandbox read-only --ephemeral` 执行，不是 `chatgpt.com` 网页版。两者模型同源，但载体不同；报告不把“Codex CLI 审查”冒充“ChatGPT 网页审查”。

审查对象为代码提交 `3eba3b6` 的实际仓库、基线 diff、测试代码与日志。审查员全程只读，未修改、合并或部署。

### 4.2 九轮结论

| 轮次 | 审查 SHA | 结论 | 主要阻断 |
| --- | --- | --- | --- |
| 1 | `650e71b` | 阻断 | 站内导航无确认；首次保存 replace 不等请求期间新输入 |
| 2 | `2096b98` | 阻断 | 浏览器后退/前进绕过；replace 异步窗口仍丢稿 |
| 3 | `fbc13e4` | 阻断 | 跳转锁只锁 textarea；取消后 forward 方向错误 |
| 4 | `a293400` | 阻断 | 冲突旧稿被忽略；空分类被当缺省 |
| 5 | `689189c` | 阻断 | 第二次冲突覆盖；sessionStorage 失败时取消后退依赖 reload |
| 6 | `3540ffa` | 阻断 | 旧副本压新副本；冲突去重字段不全；恢复标志失效 |
| 7 | `f8b38e4` | 阻断 | 迁移失败仍删源稿；同毫秒 tie；保存无条件删草稿 |
| 8 | `3dd5dbc` | 阻断 | 无 API 双失败 assign；Next 先处理 popstate；保存已有文章删 `new` |
| 9 | `3eba3b6` | **阻断** | 改写目标历史条目造成 URL/tree/index 分叉；无 Navigation API 取消后退仍刷新列表离开 |

第九轮完整结论见 `docs/p1-08-09/INDEPENDENT-REVIEW-ROUND9.md`。

### 4.3 第九轮两项 P1

1. **双存储失败取消后退后，URL 与 Next tree/index 分叉。**
   历史遍历先提交，捕获阶段 `stopImmediatePropagation()` 只能阻止 Next 处理，不能撤销遍历。随后用目标条目的 `history.state` 把 URL 改成编辑器，导致“编辑器 URL + 列表 tree + 列表 index”，React 编辑器仍在内存。连续前进/后退会继续错配。

2. **无 Navigation API 且草稿已持久化时，取消后退仍离开。**
   守卫拿不到编辑器索引，走 `reload()`；此时 URL 已是列表，刷新的是列表，不是编辑器。`restoring` 又让 `beforeunload` 跳过确认。这不属于“双持久化失败 + 浏览器强杀”的豁免场景。

### 4.4 根因与简化方案

根因分析与建议已提交到 `docs/p1-08-09/DRAFT-LIFECYCLE-ROOT-CAUSE.md`。核心结论：

- 根因不是缺少某个判断，而是**在历史遍历已提交之后原地恢复**，且恢复坐标依赖可缺失的 Navigation API。
- 继续叠加 popstate 分支不会收敛。
- 推荐方案 A：编辑器挂载时捕获 `history.state`；取消时 `pushState(editorState, "", editorUrl)`，新建一致的历史条目；删除索引回跳、`restoring` 与 reload 分支。
- 方案 A 待用户批准后再实施；本轮不继续修改导航代码。

## 5. 已知剩余问题

### 5.1 阻断（合并前必须解决）

- 第九轮 B1/B2 两项导航历史一致性问题。
- 方案 A 实施后必须补无 Navigation API、连续取消、tree/index/挂载次数、最终确认离开等浏览器测试。

### 5.2 非阻断

- 站内确认成功后没有记录“已授权离开”，整页导航时 `beforeunload` 可能二次提示（P2）。
- `draftPersisted` 未绑定正文 revision，连续“成功写入→继续输入→失败”存在状态窗口（P2）。
- 双存储失败提示在首次 dirty 渲染、实际写入完成前可能短暂出现；复制后继续输入，“已复制”未复位（P3）。
- 预览 E2E 只覆盖缺失 CSRF/匿名会话，未覆盖错误 Origin/缺失 Origin（P2）。
- 冲突数组无数量/字节上限，无自动三方合并（P2）。
- 移动端元数据未折叠；工具栏 28px 按钮低于 40px 触控目标（P2/P3）。
- `post-editor.tsx` 约 935 行，属于大型单文件（P2）。
- `fieldset` 内链接/分隔条仍可能被 Tab 聚焦（P3）。
- 后台文案提到 RSS，但仓库当前没有 RSS 实现（P3，属文案修正，冻结期未改）。
- 集成测试尚未逐项覆盖乐观锁冲突、发布后 slug 拒绝、关联删除拒绝、publishedAt 保持、自动保存审计数量不变（P2）。

## 6. 合并与部署门禁

- PR #14 保持 **Draft**。
- **未合并到 main，未部署大阪生产，未触碰生产数据库。**
- 未经第九轮阻断整改、复审通过及最终 CI 全绿，不允许合并或部署。
- 用户已明确冻结其他功能与 UI 优化；本轮只处理草稿丢失路径，并按要求先提交根因分析。
