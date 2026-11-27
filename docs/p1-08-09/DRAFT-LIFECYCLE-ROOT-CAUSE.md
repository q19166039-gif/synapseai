# P1-08/09 草稿生命周期、存储状态、导航状态与清理规则根因分析

- 时间：2026-11-27（北京时间）
- 代码审查对象：`3eba3b6e26a90be2df08fce92a5f1e440e0c6458`
- 基线：`d1bf13d86112efda44d1bda1d5faa577f35679d3`
- PR：`#14`（Draft，不合并、不部署）
- 触发条件：第九轮独立审查仍发现两条 P1 导航丢稿路径。按用户要求，停止继续叠加导航补丁，先定位根因并决定是否简化实现。

## 1. 第九轮阻断事实

### B1：双存储失败后取消后退，URL 与 history tree/index 分叉

复现路径：

1. 从文章列表进入编辑器。
2. 同时让 `sessionStorage.setItem` 与 `window.name` 写入失败。
3. 输入正文，触发后退并取消。
4. 当前实现用**已经到达的目标历史条目**的 `history.state`，把 URL 改回编辑器 URL。

结果：

- React 编辑器实例仍在，内存正文仍在。
- 当前浏览器历史位置仍是列表条目，但其 URL 被改成了编辑器 URL。
- 该条目携带的 Next.js 路由树仍是列表树。
- 再前进、后退时，URL、Next 内部树和 React 文档三者可能不一致。

### B2：无 Navigation API 且草稿已持久化时，取消后退仍会离开

复现路径：

1. 删除/禁用 `window.navigation`。
2. 从列表进入编辑器，输入并成功写入本地草稿。
3. 后退并取消。

结果：

- 历史遍历已经到达列表 URL。
- 守卫拿不到编辑器历史索引，走 `reload()` 分支。
- 刷新的是列表，而非编辑器；`restoring` 又让 `beforeunload` 跳过确认。

这不是第 6 项豁免场景。浏览器没有被强制终止，用户也明确选择了取消。

## 2. 根因

### RC-1：`popstate` 发生在历史遍历提交之后，拦截不等于撤销

浏览器后退/前进时，当前历史条目、URL 和 `history.state` 已先切换，然后才派发 `popstate`。捕获阶段监听只能：

- 阻止 Next.js 的普通阶段监听处理该事件；
- 阻止 React Router 在本次事件中卸载编辑器。

它不能把浏览器历史指针退回原条目，也不能撤销已经发生的 URL/state 切换。把“拦截 popstate”当作“取消导航”，从机制上就是不成立的。

### RC-2：改写目标条目 URL 会制造 URL/tree/index 三方分叉

取消时执行：

```ts
window.history.replaceState(window.history.state, "", guard.url);
```

只改了当前（目标）条目的 URL，没有改它的 Next tree，也没有恢复历史位置。于是出现：

- URL：编辑器；
- `history.state.__PRIVATE_NEXTJS_INTERNALS_TREE`：列表；
- 浏览器 index：目标条目，而不是编辑器条目；
- React 文档：仍在编辑器。

后续任何一次前进/后退都会让 Next 用错误的 tree 处理当前 URL。连续取消会反复污染条目，最终确认离开时的落点也不可靠。

### RC-3：恢复逻辑依赖 Navigation API 索引，缺少时只能刷新目标页

`editorHistoryIndex` 来自 `window.navigation.currentEntry.index`。没有 Navigation API 时：

- 不知道编辑器原索引；
- 不知道本次是后退还是前进；
- 无法计算 `history.go(offset)`；
- 现有兜底是 `reload()`，但此时 URL 已经是目标页，不是编辑器。

因此“取消”变成“刷新目标页并离开”。这不是补一个方向判断能稳定解决的问题，而是恢复机制本身缺少可靠坐标。

### RC-4：持久化状态是异步布尔值，不是正文修订状态

`draftPersisted` 由写入 effect 的结果回填，导航守卫拿到的是某一时刻的布尔值：

- 它不绑定 `revisionRef`，不能证明“当前这版正文已落盘”；
- 连续“写入成功→继续输入→写入失败”会留下状态传播窗口；
- 守卫因此需要维护“持久化/未持久化”两套恢复分支，进一步放大 RC-1～RC-3。

### RC-5：草稿有多个写入者与多个清理者，靠 ref 做局部互斥

当前同时存在：

- 用户输入后的普通草稿写入；
- 自动保存；
- 手动保存；
- 首次保存后的 ID 迁移；
- 冲突草稿迁移；
- 保存成功后的 `removeDraft`；
- 冲突源稿保护与 `new` 延迟清理。

保护规则依赖 `conflictProtectedRef`、`conflictSourceKeyRef`、`pendingNewCleanupRef`、`savingRef`、`navigationLocked` 等共享可变状态。第九轮审查未发现跨文章误删，但这套结构使每次新增边界都要再加一个 ref/分支，是前八轮反复出现新边界的结构性原因。

### RC-6：Next 路由状态与编辑器生命周期没有单一事实源

编辑器的“已离开/未离开”同时由以下来源推断：

- 浏览器 URL；
- `history.state` 中的 Next tree；
- `window.navigation.currentEntry.index`；
- React 组件是否仍挂载；
- 模块级 `restoring`、`editorHistoryIndex`；
- 编辑器自己的 `dirty`、`savedRevision`。

没有单一状态机，也没有在取消时原子恢复 URL + tree + index 的能力。继续加判断只会增加组合，不会消除分叉。

## 3. 为什么前八轮补丁没有收敛

| 轮次 | 新增边界 | 补丁方式 |
| --- | --- | --- |
| 1 | 站内链接、首次保存跳转 | 点击/提交确认、延迟 replace |
| 2 | 浏览器后退/前进 | popstate 守卫 |
| 3 | 导航锁只锁 textarea、取消后方向错误 | fieldset disabled、按索引回跳 |
| 4 | 版本冲突丢旧稿、空分类被当缺省 | 冲突快照、空串修正 |
| 5 | 第二次冲突覆盖、sessionStorage 写失败 | 多冲突数组、存储兜底 |
| 6 | 旧副本压新副本、reload 豁免失效 | 时间取新、恢复目标确认 |
| 7 | 迁移失败删源稿、同毫秒 tie | 源稿保护、写返回值 |
| 8 | 无 API 双失败 assign、Next 先处理 popstate | 捕获阶段拦截、双失败不卸载 |
| 9 | 改写目标条目导致 tree/index 分叉；无 API 取消仍离开 | 仍试图在 popstate 内恢复历史 |

共同模式：所有补丁都在“遍历已提交之后”恢复，缺少可原子回滚的历史坐标。每补一个分支，就多一个状态组合。

## 4. 建议的简化实现（待批准后执行）

### 方案 A：取消时新建一个“编辑器条目”，不再改写目标条目

核心改动：

1. 编辑器挂载后捕获当前 `history.state`，作为 `editorHistoryState`。
2. `popstate` 捕获阶段先 `confirm`。
3. 用户确认离开：直接放行，让 Next 处理本次 popstate，编辑器正常卸载。
4. 用户取消：`stopImmediatePropagation()`，然后执行：

```ts
window.history.pushState(editorHistoryState, "", guard.url);
```

5. 删除 `editorHistoryIndex`、`restoring`、无 Navigation API 的 `reload()` 分支，以及“持久化/未持久化”两套导航恢复分支。

为什么能同时解决 B1/B2：

- 浏览器当前文档仍是编辑器 React 实例，内存正文保留；
- 新条目 URL 是编辑器 URL；
- 新条目 state 是编辑器挂载时捕获的 Next 编辑器树；
- 原目标列表条目仍留在后方，历史顺序自然恢复为“列表 → 新编辑器条目”；
- 不依赖 Navigation API 索引，也不 reload，因此无 API 时不会刷新列表；
- `pushState` 会截断原前进栈，被污染的旧编辑器条目不会再次进入；
- Next 没有处理本次 popstate，内部仍认为当前是编辑器，与新条目的 URL/tree 一致。

代价与边界：

- 每次取消会新增一个历史条目；这是用户主动取消产生的有限增长，前进栈被截断，不会指数增长。
- 双存储失败且用户最终确认离开，仍会丢失内存正文；这属于用户明确确认的离开，不属于第 6 项强制终止豁免。
- 仍需保留 `beforeunload` 处理关闭标签页；确认离开后可设置一次性 `allowUnload`，避免二次提示（P2）。

### 方案 B：彻底移除 popstate 守卫，依赖同步草稿 + 返回恢复

- 输入时同步写草稿，返回编辑器时自动恢复。
- 存储失败只显示不可忽略警告，不拦截历史。
- 优点是导航完全交给浏览器/Next，不再有 tree/index 分叉。
- 缺点是“取消后退保持当前正文”的产品行为消失；双存储失败时后退会直接离开。与当前验收口径冲突，暂不推荐。

### 方案 C：完整草稿状态机 + 路由级草稿服务

把正文修订、存储状态、冲突、清理所有权收敛为单一状态机，由路由层统一管理。正确但改动面大，不适合在冻结其他功能阶段实施。

**建议采用方案 A**：改动集中在一个守卫和编辑器挂载捕获，删除的代码多于新增代码，能同时消除两个 P1，并把导航恢复从“索引推算 + reload”简化为“一次 pushState”。

## 5. 方案 A 的验收测试（批准后补）

1. **无 Navigation API，双存储失败**：后退取消后 URL 仍为编辑器、React 挂载标记不变、正文不变；再次后退取消仍成立；最终确认离开落到列表。
2. **有 Navigation API，双存储失败**：同一路径，且 `history.state` 的 Next tree 与编辑器 URL 一致。
3. **草稿已持久化**：后退取消不 reload、挂载标记不变；返回后草稿仍可恢复。
4. **连续后退/前进/取消/再导航**：每次取消只确认一次；最终确认离开只离开一次；无残留 `restoring` 状态。
5. **复制正文**：双存储失败提示可见，点击“复制正文”后剪贴板内容等于当前正文；继续输入后“已复制”状态复位。
6. **最终离开**：确认后不再触发第二次 `beforeunload` 提示。

## 6. 清理规则整改建议（非阻断，暂不实施）

- 将草稿键的读写删收敛到一个模块，禁止调用方直接拼 key。
- 每次保存携带 `postId + revision + operationId`，清理只允许删除该操作拥有的 key。
- 冲突源稿、`new` 草稿、真实 ID 草稿各自有明确 owner，禁止“保存成功顺带删 new”这类跨 owner 规则。
- 对冲突数组增加数量/字节上限，超出时保留最新并提示复制。
- 这些属于结构收敛，不是当前两项 P1 的前置条件；在冻结期不扩大改动。

## 7. 结论

- 两条 P1 的根因不是“少一个 if”，而是**在历史遍历已提交后试图原地恢复**，且恢复坐标依赖可缺失的 Navigation API。
- 继续叠加 popstate 分支不会收敛。
- 推荐方案 A：取消时 `pushState` 新建编辑器条目，删除索引回跳与 reload 分支。
- 在用户批准方案 A 前，不修改代码、不合并、不部署生产；PR #14 保持 Draft。
