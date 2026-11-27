# P1-08/09 独立审查记录

- 审查对象：PR `#14`，`feat/p1-08-09-admin-content`
- 产品代码提交：`53ee6343bf5017b3347b9e4b07411918ac26cfa9`
- 测试稳定性提交：`56542d1dd4c51e54deed03a7c54dffe473f0353d`
- 基线：`d1bf13d86112efda44d1bda1d5faa577f35679d3`
- 状态：PR Draft；**未合并、未部署生产**
- 最终结论：**第十轮限定范围独立审查通过；等待最终 ChatGPT 网页独立审查**

## 1. 载体说明

`chatgpt.com` 网页入口在当前环境被 Cloudflare 阻断，且没有 OpenAI API key。因此审查改用本机 `codex` CLI：

```text
codex exec --sandbox read-only --ephemeral -m gpt-6.1-sol
```

模型为 OpenAI `gpt-6.1-sol`，与 ChatGPT 同源，但载体不同。本文件与验收报告均明确写“Codex CLI 只读审查”，不把它冒充为 `chatgpt.com` 网页版审查。

审查员只读仓库、基线 diff、提交历史、测试代码与日志；未修改、未提交、未合并、未部署。

## 2. 十轮结果

| 轮次 | SHA | 结论 | 新增阻断 |
| --- | --- | --- | --- |
| 1 | `650e71b` | 阻断 | 站内导航无确认；首次保存 replace 不等新输入 |
| 2 | `2096b98` | 阻断 | 浏览器后退/前进绕过；replace 异步窗口 |
| 3 | `fbc13e4` | 阻断 | 锁只覆盖 textarea；取消后 forward 方向错误 |
| 4 | `a293400` | 阻断 | 冲突旧稿静默忽略；空分类当缺省 |
| 5 | `689189c` | 阻断 | 第二次冲突覆盖；sessionStorage 失败依赖 reload |
| 6 | `3540ffa` | 阻断 | 旧副本压新副本；冲突去重字段不全；恢复标志失效 |
| 7 | `f8b38e4` | 阻断 | 迁移失败删源稿；同毫秒 tie；保存无条件清理 |
| 8 | `3dd5dbc` | 阻断 | 无 API 双失败 assign；Next 先处理 popstate；删 `new` |
| 9 | `3eba3b6` | 阻断 | 目标条目改写导致 URL/tree/index 分叉；无 API 取消仍刷新离开 |
| 10-a | `5f8de11` | 阻断 | 离开授权残留，站内确认后 1.5 秒内无关刷新跳过 `beforeunload` |
| 10-b | `53ee634` | **通过** | 授权 P2 已消除；限定范围未发现新增 P1/P2 |

第九轮确认问题不是“少一个 if”，而是在历史遍历已提交后原地恢复的结构性缺陷。用户批准方案 A 后，第十轮改为“使用编辑器挂载时捕获的完整 state 新建历史条目”，而不是改写目标条目。

## 3. 第十轮整改与复审

### 3.1 方案 A

- 编辑器有效挂载后捕获与编辑器 URL 对应的完整 `history.state` 和 URL。
- 取消 popstate 时阻断 Next 处理，使用该 state 执行 `pushState` 新建条目，保留当前编辑器实例。
- 删除 `editorHistoryIndex`、Navigation API 强制依赖、`restoring`、reload/assign 恢复分支。
- 不使用目标页面的 `history.state`，不构造 Next 私有路由树。
- `pushState` 失败只告警，不静默刷新或卸载。
- 首次保存 `new`→真实 ID 后随 pathname 更新守卫 URL/state。
- 持久化状态绑定 revision；正文修改使旧“已复制”失效。
- 离开授权只用于真正继续的原生表单提交；站内链接与 popstate 不设置授权；Server Action 被 `preventDefault` 后撤销；编辑器卸载清理。

### 3.2 10-a 阻断

`5f8de11` 上审查发现：离开授权为全局布尔值，站内链接确认后授权未在同一次导航消费；1.5 秒内后续无关刷新/关闭会跳过 `beforeunload`，可能丢失正文。判定 P2 阻断。

### 3.3 10-b 通过

`53ee634` 上复审通过：

- 只有表单提交确认设置授权；站内链接及 popstate 不设置授权。
- React Server Action 在冒泡阶段 `preventDefault` 后，document 冒泡监听立即撤销授权。
- 原生提交保留一次消费能力；编辑器卸载清理。
- 取消导航使用捕获的完整编辑器 state 与 URL；Next 15.5.29 patched `pushState` 对 `__NA` 直接调用原生方法，不派发 `ACTION_RESTORE`；未发现 URL/tree/index 分叉。
- revision 成功状态与当前 revision 分开判断；首次 dirty 渲染不误报失败；冲突迁移失败保留源稿，导航锁定时跳过普通写入。
- 冲突测试仍覆盖真实数据库版本差异与迁移路径。

## 4. 非阻断问题

- 新增“确认离开后、目标路由未完成前刷新”用例未断言 route 拦截确实命中，也未量测 1.5 秒旧授权窗口；证据可加强。
- `window.__editorMarker` 不能直接证明 React 编辑器未重挂载；`data-pathname`、完整 history state 与正文为补充。
- Server Action 撤销授权、原生表单避免重复提示、非 Next state 分支缺独立浏览器专项。
- 浏览器验收仅 Chromium；Firefox/WebKit 为建议项。
- 预览 E2E 未逐项覆盖错误 Origin/缺失 Origin。
- 冲突数组无数量/字节上限，无三方合并。
- 移动端元数据未折叠，工具栏 28px 低于 40px 触控目标。
- `post-editor.tsx` 约 939 行，属于大型单文件。
- `fieldset` 内链接/分隔条仍可能被 Tab 聚焦。
- 后台文案提到 RSS，但仓库当前没有 RSS 实现。
- 集成测试尚未逐项覆盖乐观锁冲突、slug 拒绝、关联删除拒绝、publishedAt 保持、自动保存审计数量不变。
- 认证 E2E 等待登录预算窗口 61 秒，仅影响测试时长。

## 5. 测试与 CI 复核

- 产品构建：`53ee634` production build 成功；`56542d1` 与它的唯一差异是 `e2e/auth.spec.ts`。
- 单元：92/92。
- 后台专项：19/19（`admin-content` 12 + `admin-navigation` 7）。
- 完整本地 E2E：45/45，2.2m，真实 Chromium + 真实 PostgreSQL。
- 新增浏览器覆盖：有/无 Navigation API、双存储失败、连续后退取消、前进取消、取消后继续保存、取消后点击其他导航、最终确认离开、首次保存 new→ID、干净导航、保存后继续输入且持久化失败、正文复制、`pushState` 抛错、确认离开后刷新。
- CI `53ee634` run `46033024040`：Playwright E2E 因既有认证用例触及 40 次/分钟进程内登录预算失败；其余 11 Job success。`56542d1` 只修正测试等待，最终 HEAD CI 结果以验收报告第 3.4 节为准。
- CI 通过不等于审查通过；两者是独立门禁。

## 6. 门禁结论

- **是否允许合并：否（等待最终 ChatGPT 网页审查与最终 HEAD CI）。**
- **是否允许部署生产：否。**
- PR #14 保持 Draft；生产未触碰。
