# ChatGPT 一次性独立审查说明

> 用途：把本文件与 PR 链接一起交给 ChatGPT，做合并前的独立代码审查。不要合并、部署生产，直到审查结论为“通过”。

## 审查对象

- 仓库：`q19166039-gif/synapseai`
- 分支：`feat/p1-08-09-admin-content`
- 基线：`origin/main@d1bf13d86112efda44d1bda1d5faa577f35679d3`
- 交付内容：P1-08 Markdown 编辑器/实时预览；P1-09 文章草稿、编辑、发布、归档/恢复；分类、标签、置顶、操作日志；后台 UI 设计规范；测试、截图、验收报告
- 约束：不得合并、不得部署生产；发现阻断问题必须列出文件/行为/复现方式。

## 可直接粘贴给 ChatGPT 的提示词

```text
你是 SynapseAI 2.0 的独立代码审查员。请只基于我提供的 PR、验收报告、截图和仓库代码做一次性审查，不要假设未展示的行为已经实现。

审查目标：
1. P1-08：Markdown 编辑器、实时预览、服务端安全渲染、分屏/全屏/移动端预览是否真实可用。
2. P1-09：文章草稿、编辑、发布、归档、恢复；分类、标签、置顶；操作日志是否形成闭环。
3. 安全：后台写操作是否全部服务端鉴权 + CSRF；预览 API 是否校验管理员、CSRF、Origin；Markdown/Mermaid 是否清洗；错误是否泄漏 SQL/敏感信息。
4. 数据一致性：乐观锁、slug 发布后锁定、归档保留 publishedAt、分类标签删除保护、审计只追加、自动保存不写审计。
5. 公开边界：草稿/归档不得进入公开列表、搜索、RSS、sitemap；发布/归档/恢复后公开页状态正确。
6. 工程质量：是否有大型单文件、静态假数据、为测试弱化安全、测试是否真实覆盖关键路径；数据库时区处理是否正确。
7. UI：是否遵守 docs/UI-DESIGN-SYSTEM.md；桌面/移动端/深色主题是否有明显回归。

请输出：
- 结论：通过 / 有条件通过 / 阻断
- 阻断项（如有）：文件、行为、复现步骤、风险
- 非阻断建议（按优先级）
- 对测试证据的复核意见
- 明确声明：是否允许合并；是否允许部署生产

不要因为截图好看就判定功能通过；以代码、测试和可复现行为为准。
```

## 审查重点文件

- 服务端动作：`src/server/content/admin-actions.ts`
- 数据查询：`src/server/db/admin-content.ts`
- 输入校验：`src/server/content/admin-schemas.ts`
- 预览 API：`src/app/api/admin/markdown/preview/route.ts`
- 编辑器：`src/components/admin/post-editor.tsx`
- 预览与 Mermaid：`src/components/admin/markdown-preview.tsx`
- 列表/分类/标签/审计：`src/app/admin/posts/page.tsx`、`src/app/admin/categories/page.tsx`、`src/app/admin/tags/page.tsx`、`src/app/admin/audit/page.tsx`
- 设计规范：`docs/UI-DESIGN-SYSTEM.md`
- 测试：`e2e/admin-content.spec.ts`、`tests/integration/admin-content.test.ts`、`tests/unit/admin-content.test.ts`
- 验收报告：`docs/p1-08-09/ACCEPTANCE-REPORT.md`

## 已知本地环境差异（不是产品豁免）

- 本地完整集成测试 57/59：`readyz` 错误密码因本机 PostgreSQL trust 认证返回 200；长查询因本地持久验收文章命中 1 条。
- 上述两项以 PR 的干净 PostgreSQL + 密码认证 CI 结果为准；CI 未通过前不得合并。
