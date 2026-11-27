# P1-08/09 独立审查记录

- 审查对象：PR `#14`，`feat/p1-08-09-admin-content`，代码提交 `3eba3b6e26a90be2df08fce92a5f1e440e0c6458`
- 基线：`d1bf13d86112efda44d1bda1d5faa577f35679d3`
- 状态：PR Draft；**不允许合并、不允许部署生产**
- 最终结论：**阻断**

## 1. 载体说明

`chatgpt.com` 网页入口在当前环境被 Cloudflare 阻断，且没有 OpenAI API key。因此审查改用本机 `codex` CLI：

```text
codex exec --sandbox read-only --ephemeral -m gpt-6.1-sol
```

模型为 OpenAI `gpt-6.1-sol`，与 ChatGPT 同源，但载体不同。本文件与验收报告均明确写“Codex CLI 只读审查”，不把它冒充为 `chatgpt.com` 网页版审查。

审查员只读仓库、基线 diff、提交历史、测试代码与日志；未修改、未提交、未合并、未部署。第九轮原文归档在 `docs/p1-08-09/INDEPENDENT-REVIEW-ROUND9.md`。

## 2. 九轮结果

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
| 9 | `3eba3b6` | **阻断** | 目标条目改写导致 URL/tree/index 分叉；无 API 取消仍刷新离开 |

每轮修复都解决上一轮具体问题，但同时暴露新的草稿生命周期边界。第九轮确认这不是“少一个 if”，而是在历史遍历已提交后原地恢复的结构性问题。

## 3. 第九轮两项 P1

### P1-1：URL 与 Next tree/index 分叉

- 文件：`src/components/admin/navigation-guard.tsx`
- 行为：后退已切到列表条目后，捕获监听用目标条目的 `history.state` 把 URL 改成编辑器 URL。
- 结果：React 编辑器仍在内存，但当前历史位置仍是列表条目，携带的 Next tree 也是列表 tree；URL 却是编辑器。
- 影响：连续前进/后退、再次取消、最终确认离开都可能落错页或卸载错 tree。
- 整改：不能用目标条目 `replaceState` 伪装回编辑器；需要新建一致的编辑器历史条目，或采用等价的原子恢复。

### P1-2：无 Navigation API 时取消后退仍离开

- 文件：`src/components/admin/navigation-guard.tsx`
- 行为：拿不到编辑器历史索引，走 `reload()`；此时 URL 已是列表。
- 结果：刷新列表，编辑器被卸载；`restoring` 让 `beforeunload` 跳过确认。
- 影响：用户明确取消，仍发生离开。不属于“双持久化失败 + 浏览器进程被强杀”的豁免。
- 整改：删除依赖索引的 reload 分支；无 API 环境必须有可验证的取消路径。

## 4. 非阻断问题

- 站内确认成功后未记录“已授权离开”，整页导航可能二次 `beforeunload`。
- `draftPersisted` 未绑定正文 revision；成功→继续输入→失败存在状态窗口。
- 双存储失败提示在首次写入完成前可能短暂出现；“已复制”未随继续输入复位。
- 预览 E2E 未逐项覆盖错误 Origin/缺失 Origin。
- 冲突数组无数量/字节上限，无三方合并。
- 移动端元数据未折叠，工具栏 28px 低于 40px 触控目标。
- `post-editor.tsx` 约 935 行，属于大型单文件。
- `fieldset` 内链接/分隔条仍可能被 Tab 聚焦。
- 集成测试尚未逐项覆盖乐观锁冲突、slug 拒绝、关联删除拒绝、publishedAt 保持、自动保存审计数量不变。

## 5. 测试与 CI 复核

审查员确认：

- 专项日志 `12 passed (29.7s)`。
- 完整日志 `38 passed (59.7s)`。
- 现有 E2E 只配置 Chromium；没有无 Navigation API、连续多次取消、Next tree/index、复制实际成功等断言。
- 双失败用例的 `window.__editorMarker` 只能证明文档未刷新，不能证明 Next 状态一致。
- 审查员执行审查时 GitHub API 连接失败，未能自行核实 CI；其后由主流程独立查询确认代码提交 `3eba3b6` 的 run [46019531579](https://github.com/q19166039-gif/synapseai/actions/runs/46019531579) 为 success（13 jobs：12 success，1 skipped）。
- CI 通过不等于审查通过；两者是独立门禁。

## 6. 门禁结论

- **是否允许合并：否。**
- **是否允许部署生产：否。**
- 先按 `docs/p1-08-09/DRAFT-LIFECYCLE-ROOT-CAUSE.md` 批准简化方案，再整改、补测、复审并重跑最终 CI。
- PR #14 保持 Draft；生产未触碰。
