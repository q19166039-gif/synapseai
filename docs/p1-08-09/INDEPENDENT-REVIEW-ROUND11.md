# P1-08/09 第十一轮定向独立审查

- 审查对象：PR `#14`，`feat/p1-08-09-admin-content`
- 审查基线：`d60958782c3b851e14c6d59ca8c35a4f5901fe58`
- 审查 HEAD：`786a88d92cbf81f896243138f30bb7867c1337ae`
- 修复提交：`281d9c2a99e6a947cdc2abe079105ca949a614d0`、`786a88d92cbf81f896243138f30bb7867c1337ae`
- 测试稳定性：`d7ffdc6846131e94b67aba3f76132d0681b4d6fb`
- 载体：本机 `codex` CLI，OpenAI 模型 `gpt-6.1-sol`，`--sandbox read-only --ephemeral`
- 结论：**新增 P1: 0；新增 P2: 0；允许定向复审通过。PR 保持 Draft，不合并、不部署。**

## 1. 背景

ChatGPT 通过 GitHub 连接器读取实际 HEAD `d609587`，确认第十轮方案 A 两项旧 P1 已消除，但发现新增 P1：已发布文章（`PUBLISHED`）在编辑器修改后，自动保存会直接更新公开文章记录。

用户要求：

- 仅 DRAFT 启用服务端自动保存；
- PUBLISHED 修改只保留本地草稿、实时预览和未保存提示；
- 只有主动“更新发布”或明确手动保存才更新公开内容，界面说明发布效果；
- `savePostAction` 必须独立强制执行，不能依赖前端；
- 禁止 archive/restore/publish 绕过合法状态转换；
- 保留乐观锁、管理员、CSRF、审计事务、发布时间语义；
- 新增真实浏览器 + PostgreSQL 回归，完整 CI；
- 不新增版本历史表、不做完整工作副本系统、不改导航守卫、不扩大 UI 范围。

## 2. 实现核查

| 核查项 | 结论 |
| --- | --- |
| 服务端独立禁止已发布 autosave | 非 DRAFT 的 autosave 在正文、元数据、标签关联写入前拒绝；返回 `VALIDATION`，不依赖前端 |
| 状态转换 | `publish` 拒绝 ARCHIVED；`archive` 仅 PUBLISHED；`restore` 仅 ARCHIVED；未发现绕过 |
| 身份、CSRF、同源 | 仍在事务前执行，未放宽 |
| 乐观锁 | 事务内 `updatedAt` 比较 + `updateMany where updatedAt` 双重校验保留 |
| 审计与发布时间 | 内容、标签、手动审计同一事务；`publishedAt` 语义保留 |
| 编辑器自动保存 | effect 仅 `status === DRAFT` 且已有文章 ID 时启动 |
| 已发布本地保护 | 本地快照、恢复、dirty 提示、离开保护、预览路径未按状态关闭 |
| 手动更新发布 | 已发布主按钮“更新发布”与 Ctrl/⌘ + S 仍调用 `save` 更新公开内容 |
| UI 语义 | 已发布明确提示不会自动保存；隐藏重复“保存更改”；归档 Ctrl/⌘ + Enter 改为 restore，提示为“恢复发布” |
| 范围控制 | 未新增表、未改导航守卫、未引入完整工作副本系统 |

## 3. 回归核查

`e2e/admin-content.spec.ts` 新增真实 Chromium + 真实 PostgreSQL 用例：

1. 草稿修改后捕获真实 autosave Server Action，数据库确认自动保存生效；
2. 发布后修改标题/正文，等待 2600ms 超过 1600ms 自动保存周期，数据库标题/正文/`updatedAt` 与公开页面均不变；
3. 离开保护取消后保留正文；确认离开、重新进入恢复本地草稿；
4. 携带真实 `Next-Action` 与请求体，直接重放已发布文章 autosave；payload 修改标题、正文、摘要、分类、置顶、标签，断言返回明确拒绝，数据库完整字段、`updatedAt` 与 `post_tags` 均不变；
5. 点击“更新发布”后数据库与公开页面变为新标题/新正文。

补充覆盖：已有档案文章归档/恢复流程仍通过；后台专项 20/20、完整 E2E 46/46。

## 4. 审查过程

### 4.1 `d7ffdc6` 第一次定向复审

结论：新增 P1/P2 均为 0。技术债：

- 直接重放只改变标题/正文，未提交不同摘要、分类、置顶、标签，也未比较关联表；
- 归档文章快捷键文案仍为“发布”，实际发送 `publish` 会被新增服务端检查拒绝。

### 4.2 `786a88d` 最终增量复审

已修正：

- 归档 Ctrl/⌘ + Enter 调用 `restore`，提示同步为“恢复发布”；
- 直接重放 payload 增加摘要、分类、置顶、标签，并比较完整字段、`updatedAt` 与 `post_tags`。

结论：**新增 P1: 0；新增 P2: 0；允许本轮定向复审通过。**

验证边界：审查为静态只读代码与测试逻辑复核，执行了 `git diff --check`，不冒充 E2E 运行证据；运行通过以本地 46/46 与 CI run `46051201930` 为准。

## 5. 验证证据

- 本地：lint、typecheck、build 通过；单元 92/92；后台专项 20/20；完整 E2E 46/46（2.8m，Chromium + 真实 PostgreSQL）。
- CI：最终 `786a88d` run [46051201930](https://github.com/q19166039-gif/synapseai/actions/runs/46051201930) success，13 Job 中 12 success，`Publish ARM64 Image` skipped。
- 中间 `281d9c2` run `46044981828` 因既有认证用例 61 秒等待仍落入全局登录预算窗口失败；`d7ffdc6` 改为 90 秒后 run `46046839573` success。
- 原始审查日志：`/tmp/p108-codex-review-p1.md`、`/tmp/p108-codex-review-p1-final.md`。

## 6. 非阻断技术债

- 浏览器覆盖仍仅 Chromium；Firefox/WebKit 未实施。
- 乐观锁仍基于 `updatedAt` 而非独立整数版本。
- 冲突草稿数组仍无数量/字节上限。
- `post-editor.tsx` 仍为大型单文件。
- 已发布实时预览与快捷键本身没有新增独立浏览器断言，依赖既有编辑/预览路径与静态核查。
- 认证 E2E 为绕开进程内全局登录预算，等待 90 秒，仅影响测试时长。
- 最终 ChatGPT 网页独立审查尚未执行；本文件不把 Codex CLI 审查冒充网页审查。

## 7. 门禁

- PR #14 保持 **Draft**。
- **未合并到 main，未部署生产，未触碰生产数据库。**
- 等待最终 ChatGPT 对实际 GitHub HEAD 的独立审查与最终批准。
