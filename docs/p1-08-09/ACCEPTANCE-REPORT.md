# SynapseAI 2.0 · P1-08～P1-09 验收报告

- 报告时间：2026-11-28（北京时间）
- PR：`#14` <https://github.com/q19166039-gif/synapseai/pull/14>（**Draft，未合并、未部署**）
- 分支：`feat/p1-08-09-admin-content`
- 最终代码与测试 HEAD：`786a88d92cbf81f896243138f30bb7867c1337ae`
- 已发布自动保存修复：`281d9c2a99e6a947cdc2abe079105ca949a614d0`
- 测试稳定性提交：`d7ffdc6846131e94b67aba3f76132d0681b4d6fb`（仅 `e2e/auth.spec.ts`）
- 第十轮产品代码验收：`53ee6343bf5017b3347b9e4b07411918ac26cfa9`
- 基线：`origin/main@d1bf13d86112efda44d1bda1d5faa577f35679d3`（PR #13 合并后的生产基线）
- 范围：P1-08 Markdown 编辑器与实时预览；P1-09 文章草稿、编辑、发布、归档、恢复；分类、标签、置顶、操作日志；后台 UI 设计规范
- 结论：**功能与数据、安全、UI、草稿生命周期验收通过；第十轮与第十一轮定向审查通过。PR 保持 Draft，等待最终 ChatGPT 独立审查；未合并、未部署，生产未改动。**

## 1. 结论摘要

| 维度 | 结论 | 依据 |
| --- | --- | --- |
| P1-08/09 功能闭环 | 通过 | 真实 PostgreSQL 的 E2E、集成与 CI |
| 安全边界 | 通过 | 管理员会话 + CSRF + Origin；Markdown 服务端清洗；CI 安全门禁 |
| 数据一致性 | 通过 | 乐观锁、slug 锁定、归档语义、分类/标签关联删除保护、审计事务 |
| UI 与响应式 | 通过 | 12 张 CI 实拍截图；桌面/移动/深色/全屏 |
| 草稿生命周期 | 通过 | 方案 A 取消导航历史重建；7 条导航专项 + 13 条后台回归；完整 E2E 46/46 |
| 已发布内容保护 | 通过 | 仅 DRAFT 服务端自动保存；PUBLISHED autosave 服务端独立拒绝；真实浏览器 + PostgreSQL 回归 |
| 合并 / 生产部署 | **等待最终审查** | PR 保持 Draft；未合并、未部署 |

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

### 3.1 第十轮本地验证（历史记录；最终数据见 4.5）

| 检查 | 结果 | 说明 |
| --- | --- | --- |
| `pnpm lint` | 通过 | 最终 HEAD |
| `pnpm typecheck` | 通过 | 最终 HEAD |
| `pnpm build` | 通过 | 产品代码 `53ee634`，production build；`56542d1` 仅改测试文件 |
| `pnpm test` | **92 passed / 92** | 10 个测试文件，日志 `/tmp/p108-unit-round10c.log` |
| 后台专项 E2E | **19 passed / 19** | `admin-content` 12 + `admin-navigation` 7；42.7s；日志 `/tmp/p108-e2e-admin-round10c.log` |
| 认证 E2E | **12 passed / 12** | 1.4m；日志 `/tmp/p108-e2e-auth-round10b.log` |
| 完整本地 E2E | **45 passed / 45** | 2.2m；Chromium，真实 PostgreSQL；日志 `/tmp/p108-e2e-full-round10d.log` |
| 完整 E2E 构建 SHA | `53ee6343bf50…` | 测试在 `56542d1` 运行；该提交与 `53ee634` 的唯一差异是 `e2e/auth.spec.ts` |

测试数量按实际记录：后台专项由 12 条增至 19 条（新增方案 A 专项 7 条）；完整 E2E 由 38 条增至 45 条。测试在真实 production build、真实 PostgreSQL、真实 Chromium 中运行，未使用 history API 单元模拟代替浏览器验收。

### 3.2 GitHub Actions

- **产品代码 `53ee634`**：run [46033024040](https://github.com/q19166039-gif/synapseai/actions/runs/46033024040)，`Playwright E2E` 1 个 Job failure，其余 11 个 Job success，`Publish ARM64 Image` skipped。失败用例为既有 `auth.spec.ts` 的“恶意 next 参数”用例：CI 在 60 秒内累计登录请求触及应用进程内 40 次/分钟全局预算，串行重试进一步放大。不是导航或草稿代码失败。
- **测试稳定性 `56542d1`**：该提交只让上述用例等待一个登录预算窗口并放宽单次跳转等待，不修改产品代码；run [46035167457](https://github.com/q19166039-gif/synapseai/actions/runs/46035167457) 状态见第 3.4 节。
- 旧 head `5f8de11`：run [46031187284](https://github.com/q19166039-gif/synapseai/actions/runs/46031187284) success；但第十轮审查在该 SHA 发现离开授权残留 P2，未作为最终证据。
- CI 截图 artifact：`p1-08-09-screenshots`（`4cb14d8` 批次 id `15210306694`，12 张）。方案 A 不改变 UI，未重拍截图。

### 3.3 截图

`docs/p1-08-09/screenshots/` 下 12 张截图均由真实应用和真实 PostgreSQL 数据生成：

- 文章管理：桌面浅色、移动端。
- 编辑器：桌面浅色、预览、深色、全屏、移动端编辑、移动端预览。
- 其他：仪表盘、分类、标签、审计。

CI 同批 artifact 与本目录文件对应；桌面 1440×1100，移动 390×844（列表长图 390×2294）。

### 3.4 最终 HEAD CI

- 代码提交：`56542d1dd4c51e54deed03a7c54dffe473f0353d`
- Run：<https://github.com/q19166039-gif/synapseai/actions/runs/46035167457>
- 结果：**success**；13 个 Job：12 success，`Publish ARM64 Image` skipped；耗时约 7 分 47 秒。
- `Playwright E2E（真实 PostgreSQL + 管理员登录）` 与 `Lint / Typecheck / Unit / Build` 均 success。

## 4. 独立审查结论

### 4.1 载体与边界

审查由本机 `codex` CLI（OpenAI 模型 `gpt-6.1-sol`）以 `--sandbox read-only --ephemeral` 执行，不是 `chatgpt.com` 网页版。两者模型同源，但载体不同；报告不把“Codex CLI 审查”冒充“ChatGPT 网页审查”。

审查对象为仓库实际代码、基线 diff、测试代码与日志。审查员全程只读，未修改、合并或部署。

### 4.2 十轮结果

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
| 9 | `3eba3b6` | 阻断 | 改写目标历史条目造成 URL/tree/index 分叉；无 Navigation API 取消后退仍刷新列表离开 |
| 10-a | `5f8de11` | 阻断 | 离开授权为全局布尔值，站内确认后 1.5 秒内无关刷新会跳过 `beforeunload`（P2） |
| 10-b | `53ee634` | **通过** | 上一项 P2 已消除；未发现本轮新增 P1/P2 |
| 11 | `786a88d` | **定向通过** | ChatGPT 新 P1：PUBLISHED autosave 会更新公开内容；已修复，新增 P1/P2 为 0 |

第十轮 10-a 原文见 `/tmp/p108-codex-rereview10.md`；10-b 原文见 `/tmp/p108-codex-rereview10b.md`，最终结论摘要归档于 `docs/p1-08-09/INDEPENDENT-REVIEW-ROUND10.md`。

### 4.3 方案 A 落地结果

- `navigation-guard.tsx`：取消 popstate 时在捕获阶段阻断 Next，使用编辑器有效挂载时捕获的完整 `history.state` 和 URL 执行 `pushState` 新建历史条目；不再改写目标条目，不再构造 Next 路由树，不再依赖 Navigation API 索引。
- 已删除 `editorHistoryIndex`、`restoring`、reload/assign 恢复分支及按持久化成功与否选择恢复方式的逻辑。
- Next 15.5.29 的 patched `pushState` 对 `__NA` state 直接调用原生方法，不派发 `ACTION_RESTORE`；正常取消路径的 URL、路由树与编辑器实例保持一致。
- `pushState` 抛错或 state 非 Next 时只告警，保留编辑器与内存正文，不静默刷新或卸载。
- 首次保存 `new`→真实文章 ID 后，`usePathname` 变化会同步刷新守卫 URL/state。
- 持久化状态绑定 revision；旧 revision 成功不掩盖当前 revision 失败；正文修改后“已复制”复位。
- 离开授权只用于真正继续的原生表单提交；站内链接与 popstate 确认不设置授权，Server Action 被 `preventDefault` 后立即撤销授权，编辑器卸载时清理。新增浏览器用例验证“确认站内离开、目标路由未完成前刷新仍触发原生保护”。

### 4.4 第十轮验收覆盖

- 无 Navigation API + 双存储失败 + 连续两次后退取消：URL、`data-pathname`、完整 history state、正文、复制内容、最终确认离开。
- 首次保存 `new`→真实 ID：守卫 URL/state 更新，取消后继续保存。
- 前进取消、取消后点击其他后台导航、最终确认离开。
- 干净编辑器正常导航不确认。
- 保存成功后继续输入且持久化失败：revision 警告、复制内容、修改后提示复位。
- `pushState` 抛错：编辑器与正文保留、显式告警、不刷新离开。
- 确认站内离开后目标路由未完成前刷新：原生 `beforeunload` 仍出现，取消刷新后正文仍在。
- 版本冲突改为“确认离开→回列表→重新打开文章”，仍覆盖真实服务器版本差异与草稿迁移。

### 4.5 第十一轮定向整改：已发布文章自动保存越权

ChatGPT 通过 GitHub 连接器读取 `d609587` 后，确认第十轮方案 A 两项旧 P1 已消除，但新增 P1：**已发布文章自动保存会直接更新公开内容**。

#### 修复

- `savePostAction` 在事务内读取当前状态后，若 `current.status === PUBLISHED` 或为任何非 DRAFT 状态且 `operation === autosave`，在正文、元数据、标签关联写入前直接拒绝；返回 `VALIDATION`，不依赖前端禁用。
- 编辑器自动保存 effect 仅 `status === DRAFT` 时启动；PUBLISHED/ARCHIVED 修改只写本地草稿。
- 已发布文章新增明确提示：“不会自动保存；修改只保留在本地草稿；点击更新发布（或 Ctrl/⌘ + S）后公开页面立即更新”。
- 已发布状态隐藏重复的“保存更改”按钮；主按钮仍为“更新发布”，`Ctrl/⌘ + S` 对已发布明确等同更新发布。
- `publish` 对 ARCHIVED 直接拒绝，必须先 `restore`；`archive` 仅 PUBLISHED、`restore` 仅 ARCHIVED。归档状态 `Ctrl/⌘ + Enter` 改为 `restore`，提示为“恢复发布”，避免新增状态检查后快捷键失效。
- 乐观锁、管理员身份、CSRF、同源、审计事务、slug 锁定与 `publishedAt` 语义均保留。

#### 回归

新增 `e2e/admin-content.spec.ts` 真实 Chromium + 真实 PostgreSQL 用例，覆盖：

1. 草稿 autosave 正常写入数据库；
2. 发布后修改标题/正文，等待 2600ms 超过 1600ms 自动保存周期，数据库标题/正文/`updatedAt` 与公开页面均不变；
3. 离开保护取消后保留正文；确认离开、重新打开后恢复本地草稿；
4. 捕获真实 autosave Server Action 的 `Next-Action` 与请求体，改 id/status/版本后直接重放到已发布文章；携带不同标题、正文、摘要、分类、置顶、标签，断言返回明确拒绝，数据库完整字段、`updatedAt` 与 `post_tags` 均不变；
5. 点击“更新发布”后数据库与公开页面变为新标题/新正文。

#### 验证结果（最终 HEAD `786a88d`）

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| `pnpm lint` / `pnpm typecheck` | 通过 | 最终 HEAD |
| production build | 通过 | `/tmp/p108-build-p1fix2.log` |
| 单元测试 | **92/92** | `/tmp/p108-unit-p1fix.log` |
| 后台专项 | **20/20** | `admin-content` 13 + `admin-navigation` 7 |
| 完整本地 E2E | **46/46** | 2.8m；Chromium + 真实 PostgreSQL；`/tmp/p108-e2e-full-p1fix3.log` |
| GitHub Actions | **success，12/12 必需 Job，ARM64 skipped** | run [46051201930](https://github.com/q19166039-gif/synapseai/actions/runs/46051201930) |

中间提交 `281d9c2` 的 CI run `46044981828` 在既有认证用例“恶意 next 参数”失败：61 秒等待在 CI 边界仍落入上一全局登录预算窗口，非产品修复失败。`d7ffdc6` 仅把等待改为 90 秒、超时上限 180 秒，随后 run `46046839573` 全绿；最终 `786a88d` run `46051201930` 再次全绿。

#### 定向复审

- 载体为本机 `codex` CLI（`gpt-6.1-sol`，`--sandbox read-only --ephemeral`），只读，未修改、合并或部署。
- 第一轮在 `d7ffdc6` 结论：新增 P1/P2 均无；列两项技术债：直接重放未覆盖完整元数据/标签、归档快捷键仍指向 publish。
- 最终在 `786a88d` 复核增量：归档快捷键改 restore、提示同步；重放覆盖摘要/分类/置顶/标签与 `post_tags`；结论 **新增 P1: 0，新增 P2: 0，允许定向复审通过**。
- 审查原文：`/tmp/p108-codex-review-p1.md`、`/tmp/p108-codex-review-p1-final.md`；归档见 `docs/p1-08-09/INDEPENDENT-REVIEW-ROUND11.md`。
- 审查不冒充“运行 E2E 通过”；运行证据以本地日志和 CI run `46051201930` 为准。

## 5. 已知剩余问题

### 5.1 阻断

- 无。第十轮 10-b 在限定范围通过；第十一轮在 `786a88d` 针对已发布自动保存及影响范围定向复审通过（新增 P1/P2 均为 0）。

### 5.2 非阻断

- `window.__editorMarker` 不能直接证明 React 编辑器未重挂载；现有 `data-pathname`、完整 history state 和正文提供补充证据。
- 授权的 Server Action 撤销、原生表单避免重复提示、非 Next state 分支主要依据源码与内存控制流审查；缺独立浏览器专项。
- 浏览器验收仅 Chromium；Firefox/WebKit 为建议项，未实施。
- 预览 E2E 未逐项覆盖错误 Origin/缺失 Origin（P2）。
- 冲突数组无数量/字节上限，无自动三方合并（P2）。
- 移动端元数据未折叠；工具栏 28px 按钮低于 40px 触控目标（P2/P3）。
- `post-editor.tsx` 约 939 行，仍属大型单文件（P2）。
- `fieldset` 内链接/分隔条仍可能被 Tab 聚焦（P3）。
- 后台文案提到 RSS，但仓库当前没有 RSS 实现（P3，冻结期未改）。
- 集成测试尚未逐项覆盖乐观锁冲突、发布后 slug 拒绝、关联删除拒绝、publishedAt 保持、自动保存审计数量不变（P2）。
- 认证 E2E 为绕开进程内 40 次/分钟登录预算，等待 61 秒；仅影响测试时长，不改变产品限流。
- 最终 ChatGPT 网页独立审查尚未执行；当前可用载体仍为本机 Codex CLI。

## 6. 合并与部署门禁

- PR #14 保持 **Draft**。
- **未合并到 main，未部署大阪生产，未触碰生产数据库。**
- 第十轮限定范围独立审查已通过；仍需最终 ChatGPT 对 GitHub 实际代码做最终独立审查，并等待最终 HEAD CI 全绿。
- 未经最终批准，不合并、不部署。
