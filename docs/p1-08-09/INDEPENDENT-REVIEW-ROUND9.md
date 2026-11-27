# 第九轮独立审查结论

- 时间：2026-11-27（北京时间）
- 审查对象：`3eba3b6e26a90be2df08fce92a5f1e440e0c6458`
- 基线：`d1bf13d86112efda44d1bda1d5faa577f35679d3`
- 载体：本机 `codex` CLI，OpenAI 模型 `gpt-6.1-sol`，`--sandbox read-only --ephemeral`
- 说明：这是 Codex CLI 的只读审查，不是 `chatgpt.com` 网页版审查。以下为审查员最终输出原文，文件路径为审查员本机路径。
- 结论：**阻断，不允许合并，不允许部署生产。**

63,483
结论：**阻断**

当前 HEAD 为 `3eba3b6e26a90be2df08fce92a5f1e440e0c6458`，工作区干净。本轮独立检查了基线 diff、提交历史、当前实现、测试及指定日志，未采用前八轮结论。全程只读。

**阻断项**

1. **P1：双存储失败后取消导航，URL 与 history tree/index 分叉。**

   - 文件：[navigation-guard.tsx:54](/home/new/projects/synapseai/src/components/admin/navigation-guard.tsx:54)。
   - 行为：后退已经切换到目标历史条目，捕获监听阻止 Next 处理后，代码用**目标条目的 `history.state`**，将其 URL 改成编辑器 URL。编辑器 React 实例还在，但目标条目的 Next tree 和历史位置没有恢复。
   - 最小复现：列表 A → 编辑器 B → 双存储写入失败 → 输入正文 → 后退并取消 → 检查 `history.state.__PRIVATE_NEXTJS_INTERNALS_TREE`、Navigation API index → 前进并确认。
   - 结果推演：第一次取消后，A 条目成为“B 的 URL＋A 的 tree”，实际索引仍为 A；前进到原 B 条目时，确认离开却可能仍停留在 B。再次遍历被改写条目，Next 接收的 URL 与 tree 也不一致。
   - 证据：本地安装的 Next 在 `app-router.js:324–327` 遇到 `__NA` 会直接执行原生 `replaceState`，不会同步内部路由；`351–352` 的遍历处理直接使用历史条目的 tree。
   - 风险：连续导航方向、目标和编辑器生命周期失去一致性；一次取消保住正文不足以满足完整导航要求。
   - 整改要求：取消必须恢复正确的编辑器历史条目及其状态，保留内存实例；补充连续 back/forward/cancel/最终离开的 tree、index、挂载次数断言。

2. **P1：没有 Navigation API 且草稿已持久化时，取消导航仍离开编辑器。**

   - 文件：[navigation-guard.tsx:61](/home/new/projects/synapseai/src/components/admin/navigation-guard.tsx:61)。
   - 行为：无法取得 index 时，直接设置 `restoring = true` 并 `reload()`；此时地址已经是后退／前进目标地址。
   - 最小复现：禁用 `window.navigation` → 列表进入新建编辑器 → 输入并成功写入本地草稿 → 后退 → 取消。
   - 结果：刷新的是列表，而非编辑器；`beforeunload` 又因 `restoring` 跳过确认。
   - 验证：对当前源码执行内存中的隔离处理器测试，实际记录为 `stop → reload:http://test/admin/posts`。
   - 风险：明确选择取消仍发生离开。即使草稿可恢复，也违反本轮导航要求。
   - 整改要求：提供无 Navigation API 的正确取消恢复路径，并加入对应浏览器测试。

**非阻断问题**

- **P2：确认离开“恰好一次”没有完整保证。** [post-editor.tsx:435](/home/new/projects/synapseai/src/components/admin/post-editor.tsx:435) 的链接／表单确认成功后，没有记录已授权离开；若随后发生整页导航，[311 行](/home/new/projects/synapseai/src/components/admin/post-editor.tsx:311) 的 `beforeunload` 仍可能再次提示。同文档 Next 导航通常没有第二次提示。
- **P2：持久化状态没有绑定正文修订。** `draftPersisted` 保留上次写入结果，正文变更、写入 effect、守卫更新之间存在状态传播窗口；不能将其严格解释成“当前正文已持久化”。建议关联 revision，并对连续成功→失败写入期间的导航增加验证。
- **P3：提示与复制状态不够精确。** `draftPersisted` 初始为 false，首次 dirty render 可在实际写入前短暂显示失败提示；复制后继续输入，`unsavedCopied` 未重置，仍显示“已复制”。

**六项重点逐项结论**

| 重点 | 本轮结论与证据 |
|---|---|
| 1. URL、Next 状态、React 生命周期一致 | **不通过。** 当前 Next 使用普通阶段的 window `popstate` 监听，捕获阶段 `stopImmediatePropagation()` 能阻止它处理本次事件；但不能撤销已完成的历史遍历。无持久化分支保住 React 内存，却保留目标 tree/index；无 API 的持久化分支刷新错误地址。有 API且持久化时，返回原索引后 reload 的正常路径能够重新建立一致状态。 |
| 2. 连续导航及最终确认离开 | **不通过。** 上述历史条目改写导致连续导航错配。当前代码不存在 `pendingRef`、`weakGuard`、`reloadOnCancel` 或 `pagehide` 处理，不能沿用旧版分析。`restoring` 仅靠整页加载重置；恢复分支遇到路径不符会直接 return，未提供结束恢复的路径。最终确认离开也未全面保证只提示一次。 |
| 3. 双存储失败保留内存、提示与复制 | **单次取消基本成立，完整行为不通过。** 首屏 dirty=false 不显示提示；输入后 effect 写入失败才维持 false 并显示红色提示。无持久化取消分支没有 reload/assign，捕获拦截保留实例。复制按钮调用 Clipboard API，失败提供手工复制提示；专项测试只验证按钮可见，没有点击验证剪贴板。导航一致性仍受阻断项 1 影响。 |
| 4. 冲突迁移失败保护 | **核心保护成立。** [361–366 行](/home/new/projects/synapseai/src/components/admin/post-editor.tsx:361) 将 merged 放入可见、可复制数组，记录源 key，写入失败不删除源。`conflictProtectedRef` 阻止普通草稿写入和保存清理；丢弃仅删除当前 conflict key 与记录的源 key，没有遍历删除其他文章或 `new`。 |
| 5. 保存、恢复、冲突与守卫协调 | **保存主流程成立，整体未通过。** `savingRef` 防止并发提交；revision 防止响应期间新输入被标记为已保存；首次保存有新输入时延迟跳转，并用 `pendingNewCleanupRef` 延迟清理 `new`。已有文章正常保存只清理自身 key。冲突阻止自动保存，导航锁禁用编辑区。但这些机制不能修复导航守卫的 tree/index 分叉，持久化布尔值也缺少 revision 约束。 |
| 6. 强制终止豁免 | **本轮未将其扩大使用。** 不要求双重失败后浏览器进程被强杀仍恢复。两个阻断项都发生于浏览器正常运行、用户取消导航期间，完全不属于豁免。 |

保存清理方面，当前 `264–269` 行只在请求 revision 仍为最新且未保护冲突源时清理；新建首次保存清理真实 ID 与 `new`，响应期间有新输入则延后，已有文章不会无条件删除 `new`。未发现当前实现存在跨文章批量误删。

原有安全边界检查未发现本轮削弱：保存和分类／标签操作仍要求 `requireAdminAction` 与 CSRF；CSRF 继续校验 Origin；更新使用版本比较及带 `updatedAt` 条件的 `updateMany`；发布／归档文章禁止修改 slug；业务写入与审计在事务内，自动保存按设计不单独记审计；预览要求管理员、CSRF，并经现有 Markdown 清洗链处理。这是代码审查结论，不代替完整安全测试验收。

**测试与 CI 证据复核**

- 指定日志确认：专项 **12 passed（29.7s）**，完整 **38 passed（59.7s）**。
- 两份日志未记录构建 SHA，不能仅凭日志证明运行产物就是当前 HEAD。
- 现有 E2E 仅配置 Chromium；没有无 Navigation API、连续多次取消、history tree/index 一致性、复制实际成功等断言。双失败测试的 window marker 只能证明文档未刷新，不能证明 Next 状态一致。
- 对当前守卫源码执行的隔离测试，确认了“无 API 刷新目标地址”和“编辑器 URL 保留列表 tree”两条路径；这不是浏览器 E2E。
- lint、typecheck、production build、单元 92/92 本轮未重跑，保留为用户提供的通过信息。
- 查询当前 SHA 的 `gh pr view`、`gh run list --commit` 均因 GitHub API 连接失败；网页工具回退也失败。**当前 HEAD CI 未核实，不引用旧 SHA 状态。**

**是否允许合并：否。** 修复两项阻断，补齐导航状态测试，并核实当前 SHA 全部必需 CI 后再复审。

**是否允许部署生产：否。**
