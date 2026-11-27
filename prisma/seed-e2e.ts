/**
 * E2E 专用公开知识库数据（P1-05～P1-07）
 *
 * 只允许写入名称含 test 的隔离库；不写生产库、不包含真实管理员密码。
 * 覆盖：Markdown/GFM/表格/任务列表/脚注/提示块/代码/KaTeX/Mermaid、分类、标签、中文搜索、草稿与归档排除。
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("缺少 DATABASE_URL");
  process.exit(1);
}
if (!new URL(connectionString).pathname.toLowerCase().includes("test")) {
  console.error("拒绝执行：E2E seed 只允许写入 test 库");
  process.exit(1);
}

// 与运行时连接保持一致，固定数据库会话为 UTC；driver adapter 会把
// timestamptz 的当地时间规范化为 +00:00，非 UTC 会话会造成读写偏移。
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString, options: "-c timezone=UTC", max: 2 }),
});
const AUTHOR_EMAIL = "author@e2e.local";
const PUBLISHED_AT = new Date("2026-11-20T00:00:00.000Z");
const SECOND_PUBLISHED_AT = new Date("2026-11-18T00:00:00.000Z");
const ARCHIVED_AT = new Date("2025-12-01T00:00:00.000Z");

const showcaseContent = [
  "## Markdown 基线",
  "",
  "这是一段 **中文** 与 `inline code`，用于验证排版、字重和行高。",
  "",
  "> [!NOTE]",
  "> 这是一个 GitHub 风格提示块，用于验证 callout 渲染。",
  "",
  "### 代码与表格",
  "",
  "```sql",
  "SELECT id, title FROM posts WHERE status = 'PUBLISHED' ORDER BY published_at DESC;",
  "```",
  "",
  "| 能力 | 状态 |",
  "| --- | --- |",
  "| GFM 表格 | 可用 |",
  "| 中文检索 | 可用 |",
  "",
  "- [x] 任务列表已完成",
  "- [ ] 任务列表待办",
  "",
  "### 公式",
  "",
  "$E = mc^2$",
  "",
  "$$",
  "\\int_0^1 x^2 dx = \\frac{1}{3}",
  "$$",
  "",
  "### 流程图",
  "",
  "```mermaid",
  "graph TD",
  "  A[Markdown] --> B[安全清洗]",
  "  B --> C[Shiki 高亮]",
  "  C --> D[KaTeX 与 Mermaid]",
  "```",
  "",
  "### 安全测试",
  "",
  "<script>window.__xss = true</script>",
  "",
  "[危险链接](javascript:alert(1))",
  "",
  "<img src=x onerror=alert(1)>",
  "",
  "引用脚注[^1]。",
  "",
  "[^1]: 这是一个脚注示例。",
].join("\n");

const searchContent = [
  "## 中文搜索样本",
  "",
  "本文用于验证中文子串匹配：数据库索引、查询计划与全文检索。",
  "",
  "### 索引",
  "",
  "在标题、摘要、正文、分类名与标签名中匹配同一关键词，并按权重排序。",
].join("\n");

const navigationContent = [
  "## 导航样本",
  "",
  "本页用于验证客户端路由切换后 Markdown 增强器的生命周期。",
  "",
  "### 目录与公式",
  "",
  "目录项应当随文章切换而重建：$a^2 + b^2 = c^2$。",
  "",
  "### 流程图",
  "",
  "```mermaid",
  "graph LR",
  "  A[文章 A] --> B[客户端路由]",
  "  B --> C[文章 B]",
  "```",
  "",
  "### 复制按钮",
  "",
  "```ts",
  "const navigation = \"client\";",
  "```",
].join("\n");

const hostileMermaidContent = [
  "## 恶意 Mermaid 样本",
  "",
  "正常图表中的标签与 click 链接不得注入事件处理器或脚本。",
  "",
  "```mermaid",
  "graph TD",
  '  A["<img src=x onerror=window.__mermaidXss=1>"] --> B[安全节点]',
  '  click A "javascript:window.__mermaidXss=2"',
  "```",
  "",
  "```mermaid",
  "%%{init: {'securityLevel': 'loose'}}%%",
  "graph TD",
  "  A --> B",
  "```",
].join("\n");

const mermaidTypesContent = [
  "## 图表类型兼容",
  "",
  "安全清洗不能只保留流程图，还要覆盖时序图、状态图、ER 图与类图。",
  "",
  "```mermaid",
  "sequenceDiagram",
  "  participant A as 文章",
  "  participant B as 渲染器",
  "  A->>B: 请求 Markdown",
  "  B-->>A: 安全 HTML",
  "```",
  "",
  "```mermaid",
  "stateDiagram-v2",
  "  [*] --> Draft",
  "  Draft --> Published: 审核通过",
  "  Published --> [*]",
  "```",
  "",
  "```mermaid",
  "erDiagram",
  "  POST ||--o{ TAG : 命中",
  "  POST {",
  "    string title",
  "  }",
  "```",
  "",
  "```mermaid",
  "classDiagram",
  "  class Article {",
  "    +String title",
  "    +publish()",
  "  }",
  "```",
].join("\n");

const oversizedContent = ["## 超限正文", "", "x".repeat(200_100)].join("\n");

async function upsertPost(input: {
  slug: string;
  title: string;
  summary: string;
  content: string;
  status: "PUBLISHED" | "DRAFT" | "ARCHIVED";
  publishedAt: Date | null;
  categoryId: string;
  isPinned?: boolean;
}) {
  return prisma.post.upsert({
    where: { slug: input.slug },
    update: {
      title: input.title,
      summary: input.summary,
      content: input.content,
      status: input.status,
      publishedAt: input.publishedAt,
      isPinned: input.isPinned ?? false,
      authorId: (await prisma.user.findUniqueOrThrow({ where: { email: AUTHOR_EMAIL }, select: { id: true } })).id,
      categoryId: input.categoryId,
    },
    create: {
      slug: input.slug,
      title: input.title,
      summary: input.summary,
      content: input.content,
      status: input.status,
      publishedAt: input.publishedAt,
      isPinned: input.isPinned ?? false,
      authorId: (await prisma.user.findUniqueOrThrow({ where: { email: AUTHOR_EMAIL }, select: { id: true } })).id,
      categoryId: input.categoryId,
    },
    select: { id: true, slug: true },
  });
}

async function main() {
  const author = await prisma.user.upsert({
    where: { email: AUTHOR_EMAIL },
    update: { name: "E2E 示例作者", role: "AUTHOR" },
    create: { email: AUTHOR_EMAIL, name: "E2E 示例作者", role: "AUTHOR", passwordHash: null },
    select: { id: true },
  });

  const engineering = await prisma.category.upsert({
    where: { slug: "e2e-engineering" },
    update: { name: "工程实践", description: "Markdown、渲染与工程实现", sortOrder: 20 },
    create: { slug: "e2e-engineering", name: "工程实践", description: "Markdown、渲染与工程实现", sortOrder: 20 },
    select: { id: true },
  });
  const notes = await prisma.category.upsert({
    where: { slug: "e2e-notes" },
    update: { name: "学习笔记", description: "搜索与数据库笔记", sortOrder: 30 },
    create: { slug: "e2e-notes", name: "学习笔记", description: "搜索与数据库笔记", sortOrder: 30 },
    select: { id: true },
  });

  const tagNames: Array<[string, string]> = [
    ["e2e-markdown", "Markdown"],
    ["e2e-search", "搜索"],
    ["e2e-observability", "可观测性"],
  ];
  const tags: Record<string, string> = {};
  for (const [slug, name] of tagNames) {
    const tag = await prisma.tag.upsert({
      where: { slug },
      update: { name },
      create: { slug, name },
      select: { id: true },
    });
    tags[slug] = tag.id;
  }

  const showcase = await upsertPost({
    slug: "e2e-knowledge-showcase",
    title: "知识库渲染验收：Markdown、公式与流程图",
    summary: "P1-05～P1-07 公开阅读与安全渲染的端到端验收样本。",
    content: showcaseContent,
    status: "PUBLISHED",
    publishedAt: PUBLISHED_AT,
    categoryId: engineering.id,
    isPinned: true,
  });

  const searchSample = await upsertPost({
    slug: "e2e-search-sample",
    title: "中文搜索样本：数据库索引与查询",
    summary: "用于验证中文子串搜索、分类与标签命中。",
    content: searchContent,
    status: "PUBLISHED",
    publishedAt: SECOND_PUBLISHED_AT,
    categoryId: notes.id,
  });

  await upsertPost({
    slug: "e2e-knowledge-navigation",
    title: "导航样本：Markdown、公式与复制",
    summary: "用于验证客户端路由 A→B、后退、主题切换与 Mermaid 重渲染。",
    content: navigationContent,
    status: "PUBLISHED",
    publishedAt: new Date("2026-11-17T00:00:00.000Z"),
    categoryId: engineering.id,
  });

  await upsertPost({
    slug: "e2e-mermaid-hostile",
    title: "恶意 Mermaid：标签、click 与 init 指令",
    summary: "用于验证真实浏览器中 Mermaid SVG 的清洗与 init 指令拒绝。",
    content: hostileMermaidContent,
    status: "PUBLISHED",
    publishedAt: new Date("2026-11-16T00:00:00.000Z"),
    categoryId: engineering.id,
  });

  await upsertPost({
    slug: "e2e-mermaid-types",
    title: "Mermaid 类型兼容：时序、状态、ER 与类图",
    summary: "用于验证安全边界不会清空非流程图类型的中文标签。",
    content: mermaidTypesContent,
    status: "PUBLISHED",
    publishedAt: new Date("2026-11-15T00:00:00.000Z"),
    categoryId: engineering.id,
  });

  await upsertPost({
    slug: "e2e-content-too-large",
    title: "超限正文：资源保护提示",
    summary: "用于验证正文超过 200 KB 时页面给出明确提示而不是通用服务器错误。",
    content: oversizedContent,
    status: "PUBLISHED",
    publishedAt: new Date("2026-11-14T00:00:00.000Z"),
    categoryId: engineering.id,
  });

  await upsertPost({
    slug: "e2e-knowledge-draft",
    title: "草稿：不应出现在公开站点",
    summary: "草稿样本",
    content: "## 草稿\n\n草稿内容不应出现在公开列表、搜索和 sitemap。",
    status: "DRAFT",
    publishedAt: null,
    categoryId: engineering.id,
  });

  await upsertPost({
    slug: "e2e-knowledge-archived",
    title: "归档：不应出现在公开站点",
    summary: "归档样本",
    content: "## 归档\n\n归档内容不应出现在公开列表、搜索和 sitemap。",
    status: "ARCHIVED",
    publishedAt: ARCHIVED_AT,
    categoryId: notes.id,
  });

  await prisma.postTag.deleteMany({ where: { postId: { in: [showcase.id, searchSample.id] } } });
  await prisma.postTag.createMany({
    data: [
      { postId: showcase.id, tagId: tags["e2e-markdown"]! },
      { postId: showcase.id, tagId: tags["e2e-search"]! },
      { postId: searchSample.id, tagId: tags["e2e-search"]! },
    ],
  });

  const [users, categories, tagCount, postCount] = await Promise.all([
    prisma.user.count(),
    prisma.category.count(),
    prisma.tag.count(),
    prisma.post.count(),
  ]);
  console.log(
    `e2e seed 完成：author=${author.id} users=${users} categories=${categories} tags=${tagCount} posts=${postCount}`,
  );
}

main()
  .catch((error: unknown) => {
    console.error("e2e seed 失败", error instanceof Error ? error.message.split("\n")[0] : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {});
  });
