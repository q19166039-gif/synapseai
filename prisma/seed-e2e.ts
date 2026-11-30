/**
 * E2E 专用公开知识库数据（P1-05～P1-07）
 *
 * 只允许写入名称含 test 的隔离库；不写生产库、不包含真实管理员密码。
 * 覆盖：Markdown/GFM/表格/任务列表/脚注/提示块/代码/KaTeX/Mermaid、分类、标签、中文搜索、草稿与归档排除。
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Prisma } from "../src/generated/prisma/client";
import { hashPassword } from "../src/server/auth/password";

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
const LEARNER_EMAIL = "learner@e2e.local";
const LEARNER_PASSWORD = "Learner-Test-2026x";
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


const E2E_LEARN_COURSE_ID = "00000000-0000-4000-8000-000000000101";
const E2E_LEARN_DRAFT_COURSE_ID = "00000000-0000-4000-8000-000000000102";
const E2E_LEARN_ARCHIVED_COURSE_ID = "00000000-0000-4000-8000-000000000103";
const E2E_LEARN_SECTION_ID = "00000000-0000-4000-8000-000000000201";
const E2E_LEARN_DRAFT_SECTION_ID = "00000000-0000-4000-8000-000000000202";
const E2E_LEARN_ARCHIVED_SECTION_ID = "00000000-0000-4000-8000-000000000203";

const E2E_LEARN_LESSON_ONE_ID = "00000000-0000-4000-8000-000000000301";
const E2E_LEARN_LESSON_TWO_ID = "00000000-0000-4000-8000-000000000302";
const E2E_LEARN_LESSON_DRAFT_ID = "00000000-0000-4000-8000-000000000303";
const E2E_LEARN_LESSON_ARCHIVED_ID = "00000000-0000-4000-8000-000000000304";

const E2E_EXERCISE_SINGLE_ID = "00000000-0000-4000-8000-000000000401";
const E2E_EXERCISE_MULTI_ID = "00000000-0000-4000-8000-000000000402";
const E2E_EXERCISE_TRUE_FALSE_ID = "00000000-0000-4000-8000-000000000403";
const E2E_EXERCISE_FILL_ID = "00000000-0000-4000-8000-000000000404";
const E2E_EXERCISE_DRAFT_ID = "00000000-0000-4000-8000-000000000405";
const E2E_EXERCISE_ARCHIVED_ID = "00000000-0000-4000-8000-000000000406";

const learnContent = [
  "## 公开阅读样本",
  "",
  "这是一段用于学习中心验收的正文，支持 **Markdown**、`inline code`、KaTeX 与 Mermaid。",
  "",
  "行内公式 $a^2 + b^2 = c^2$。",
  "",
  "$$",
  "\\int_0^1 x^2 dx = \\frac{1}{3}",
  "$$",
  "",
  "```ts",
  "const lesson = \"public\";",
  "```",
  "",
  "```mermaid",
  "graph TD",
  "  A[公开课程] --> B[章节阅读]",
  "  B --> C[匿名练习]",
  "```",
  "",
  "<script>window.__learnXss = true</script>",
  "",
  "> [!NOTE]",
  "> 草稿和归档内容不会进入公开目录。",
].join("\n");

async function seedLearning() {
  const course = await prisma.course.upsert({
    where: { slug: "e2e-learn-course" },
    update: {
      title: "软件架构设计入门（学习中心样本）",
      summary: "从 API、状态机到数据库，建立可阅读、可练习的公开课程。",
      description: "公开学习中心 E2E 样本：课程目录、章节阅读、公式、Mermaid 与四类习题。",
      difficulty: "BEGINNER",
      status: "PUBLISHED",
      sortOrder: 10,
      publishedAt: PUBLISHED_AT,
    },
    create: {
      id: E2E_LEARN_COURSE_ID,
      slug: "e2e-learn-course",
      title: "软件架构设计入门（学习中心样本）",
      summary: "从 API、状态机到数据库，建立可阅读、可练习的公开课程。",
      description: "公开学习中心 E2E 样本：课程目录、章节阅读、公式、Mermaid 与四类习题。",
      difficulty: "BEGINNER",
      status: "PUBLISHED",
      sortOrder: 10,
      publishedAt: PUBLISHED_AT,
    },
    select: { id: true },
  });
  const section = await prisma.courseSection.upsert({
    where: { id: E2E_LEARN_SECTION_ID },
    update: { courseId: course.id, title: "模块一 · 公开阅读", summary: "课程目录与阅读样本", sortOrder: 0 },
    create: { id: E2E_LEARN_SECTION_ID, courseId: course.id, title: "模块一 · 公开阅读", summary: "课程目录与阅读样本", sortOrder: 0 },
    select: { id: true },
  });
  const lessonOne = await prisma.lesson.upsert({
    where: { courseId_slug: { courseId: course.id, slug: "e2e-learn-lesson-one" } },
    update: {
      sectionId: section.id,
      title: "第一节：公开课程阅读",
      summary: "带公式、流程图、代码与章节练习的公开章节。",
      content: learnContent,
      learningObjectives: "- 理解公开阅读边界\n- 读懂公式与流程图\n- 完成四类练习",
      estimatedMinutes: 18,
      status: "PUBLISHED",
      publishedAt: PUBLISHED_AT,
      sortOrder: 0,
    },
    create: {
      id: E2E_LEARN_LESSON_ONE_ID,
      courseId: course.id,
      sectionId: section.id,
      slug: "e2e-learn-lesson-one",
      title: "第一节：公开课程阅读",
      summary: "带公式、流程图、代码与章节练习的公开章节。",
      content: learnContent,
      learningObjectives: "- 理解公开阅读边界\n- 读懂公式与流程图\n- 完成四类练习",
      estimatedMinutes: 18,
      status: "PUBLISHED",
      publishedAt: PUBLISHED_AT,
      sortOrder: 0,
    },
    select: { id: true },
  });
  const lessonTwo = await prisma.lesson.upsert({
    where: { courseId_slug: { courseId: course.id, slug: "e2e-learn-lesson-two" } },
    update: {
      sectionId: section.id,
      title: "第二节：前后章节导航",
      summary: "用于验证上一节/下一节与课程目录。",
      content: "## 导航样本\n\n这是第二节，用于验证前后章节导航。",
      learningObjectives: "- 验证章节导航",
      estimatedMinutes: 8,
      status: "PUBLISHED",
      publishedAt: SECOND_PUBLISHED_AT,
      sortOrder: 1,
    },
    create: {
      id: E2E_LEARN_LESSON_TWO_ID,
      courseId: course.id,
      sectionId: section.id,
      slug: "e2e-learn-lesson-two",
      title: "第二节：前后章节导航",
      summary: "用于验证上一节/下一节与课程目录。",
      content: "## 导航样本\n\n这是第二节，用于验证前后章节导航。",
      learningObjectives: "- 验证章节导航",
      estimatedMinutes: 8,
      status: "PUBLISHED",
      publishedAt: SECOND_PUBLISHED_AT,
      sortOrder: 1,
    },
    select: { id: true },
  });
  await prisma.lesson.upsert({
    where: { courseId_slug: { courseId: course.id, slug: "e2e-learn-lesson-draft" } },
    update: { sectionId: section.id, title: "草稿章节", summary: "不应公开", content: "草稿正文", status: "DRAFT", publishedAt: null, sortOrder: 2 },
    create: { id: E2E_LEARN_LESSON_DRAFT_ID, courseId: course.id, sectionId: section.id, slug: "e2e-learn-lesson-draft", title: "草稿章节", summary: "不应公开", content: "草稿正文", status: "DRAFT", sortOrder: 2 },
  });
  await prisma.lesson.upsert({
    where: { courseId_slug: { courseId: course.id, slug: "e2e-learn-lesson-archived" } },
    update: { sectionId: section.id, title: "归档章节", summary: "不应公开", content: "归档正文", status: "ARCHIVED", publishedAt: ARCHIVED_AT, sortOrder: 3 },
    create: { id: E2E_LEARN_LESSON_ARCHIVED_ID, courseId: course.id, sectionId: section.id, slug: "e2e-learn-lesson-archived", title: "归档章节", summary: "不应公开", content: "归档正文", status: "ARCHIVED", publishedAt: ARCHIVED_AT, sortOrder: 3 },
  });

  // 独立草稿课程/归档课程：即使章节为 PUBLISHED，公开也要被课程状态拦住。
  const draftCourse = await prisma.course.upsert({
    where: { slug: "e2e-learn-draft-course" },
    update: { title: "草稿课程：不应公开", summary: "草稿课程", description: "草稿课程", difficulty: "BEGINNER", status: "DRAFT", sortOrder: 11, publishedAt: null },
    create: { id: E2E_LEARN_DRAFT_COURSE_ID, slug: "e2e-learn-draft-course", title: "草稿课程：不应公开", summary: "草稿课程", description: "草稿课程", difficulty: "BEGINNER", status: "DRAFT", sortOrder: 11 },
    select: { id: true },
  });
  const draftSection = await prisma.courseSection.upsert({
    where: { id: E2E_LEARN_DRAFT_SECTION_ID },
    update: { courseId: draftCourse.id, title: "草稿分组", summary: "不应公开", sortOrder: 0 },
    create: { id: E2E_LEARN_DRAFT_SECTION_ID, courseId: draftCourse.id, title: "草稿分组", summary: "不应公开", sortOrder: 0 },
    select: { id: true },
  });
  await prisma.lesson.upsert({
    where: { courseId_slug: { courseId: draftCourse.id, slug: "e2e-learn-draft-course-lesson" } },
    update: { sectionId: draftSection.id, title: "已发布章节（父课程草稿）", summary: "父课程草稿", content: "不应公开的正文", status: "PUBLISHED", publishedAt: PUBLISHED_AT, sortOrder: 0 },
    create: { courseId: draftCourse.id, sectionId: draftSection.id, slug: "e2e-learn-draft-course-lesson", title: "已发布章节（父课程草稿）", summary: "父课程草稿", content: "不应公开的正文", status: "PUBLISHED", publishedAt: PUBLISHED_AT, sortOrder: 0 },
  });

  const archivedCourse = await prisma.course.upsert({
    where: { slug: "e2e-learn-archived-course" },
    update: { title: "归档课程：不应公开", summary: "归档课程", description: "归档课程", difficulty: "BEGINNER", status: "ARCHIVED", sortOrder: 12, publishedAt: ARCHIVED_AT },
    create: { id: E2E_LEARN_ARCHIVED_COURSE_ID, slug: "e2e-learn-archived-course", title: "归档课程：不应公开", summary: "归档课程", description: "归档课程", difficulty: "BEGINNER", status: "ARCHIVED", sortOrder: 12, publishedAt: ARCHIVED_AT },
    select: { id: true },
  });
  const archivedSection = await prisma.courseSection.upsert({
    where: { id: E2E_LEARN_ARCHIVED_SECTION_ID },
    update: { courseId: archivedCourse.id, title: "归档分组", summary: "不应公开", sortOrder: 0 },
    create: { id: E2E_LEARN_ARCHIVED_SECTION_ID, courseId: archivedCourse.id, title: "归档分组", summary: "不应公开", sortOrder: 0 },
    select: { id: true },
  });
  await prisma.lesson.upsert({
    where: { courseId_slug: { courseId: archivedCourse.id, slug: "e2e-learn-archived-course-lesson" } },
    update: { sectionId: archivedSection.id, title: "已发布章节（父课程归档）", summary: "父课程归档", content: "不应公开的正文", status: "PUBLISHED", publishedAt: PUBLISHED_AT, sortOrder: 0 },
    create: { courseId: archivedCourse.id, sectionId: archivedSection.id, slug: "e2e-learn-archived-course-lesson", title: "已发布章节（父课程归档）", summary: "父课程归档", content: "不应公开的正文", status: "PUBLISHED", publishedAt: PUBLISHED_AT, sortOrder: 0 },
  });

  async function seedExercise(input: {
    id: string;
    type: "SINGLE_CHOICE" | "MULTIPLE_CHOICE" | "TRUE_FALSE" | "FILL_BLANK";
    prompt: string;
    explanation: string;
    status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
    choices?: Array<{ content: string; isCorrect: boolean }>;
    answerData?: Prisma.InputJsonValue;
    sortOrder: number;
  }) {
    const exercise = await prisma.exercise.upsert({
      where: { id: input.id },
      update: {
        type: input.type,
        prompt: input.prompt,
        explanation: input.explanation,
        answerData: input.answerData ?? Prisma.DbNull,
        status: input.status,
        publishedAt: input.status === "PUBLISHED" ? PUBLISHED_AT : null,
        version: 1,
      },
      create: {
        id: input.id,
        type: input.type,
        prompt: input.prompt,
        explanation: input.explanation,
        answerData: input.answerData ?? Prisma.DbNull,
        status: input.status,
        publishedAt: input.status === "PUBLISHED" ? PUBLISHED_AT : null,
        version: 1,
      },
    });
    await prisma.exerciseChoice.deleteMany({ where: { exerciseId: exercise.id } });
    if (input.choices?.length) {
      await prisma.exerciseChoice.createMany({
        data: input.choices.map((choice, index) => ({ exerciseId: exercise.id, content: choice.content, isCorrect: choice.isCorrect, sortOrder: index })),
      });
    }
    await prisma.lessonExercise.upsert({
      where: { lessonId_exerciseId: { lessonId: lessonOne.id, exerciseId: exercise.id } },
      update: { courseId: course.id, sortOrder: input.sortOrder },
      create: { courseId: course.id, lessonId: lessonOne.id, exerciseId: exercise.id, sortOrder: input.sortOrder },
    });
    return exercise;
  }

  await seedExercise({
    id: E2E_EXERCISE_SINGLE_ID,
    type: "SINGLE_CHOICE",
    prompt: '以下哪一项是公开课程的主数据来源？<img src=x onerror="window.__exerciseXss=true">',
    explanation: "课程结构由后台课程表提供，公开页面不保存冗余目录 JSON。",
    status: "PUBLISHED",
    choices: [
      { content: "后台课程结构", isCorrect: true },
      { content: "前端打包的 JSON", isCorrect: false },
      { content: "浏览器 localStorage", isCorrect: false },
    ],
    sortOrder: 0,
  });
  await seedExercise({
    id: E2E_EXERCISE_MULTI_ID,
    type: "MULTIPLE_CHOICE",
    prompt: "以下哪些字段不应出现在公开题面接口？",
    explanation: "正确答案、解析与评分秘密字段只在后台/判题事务读取。",
    status: "PUBLISHED",
    choices: [
      { content: "正确答案", isCorrect: true },
      { content: "隐藏解析", isCorrect: true },
      { content: "题干", isCorrect: false },
      { content: "选项文本", isCorrect: false },
    ],
    sortOrder: 1,
  });
  await seedExercise({
    id: E2E_EXERCISE_TRUE_FALSE_ID,
    type: "TRUE_FALSE",
    prompt: "匿名访客也可以阅读已发布课程并练习。",
    explanation: "公开课程不要求登录；本轮只提供即时反馈，不保存历史成绩。",
    status: "PUBLISHED",
    answerData: { kind: "boolean", value: true },
    sortOrder: 2,
  });
  await seedExercise({
    id: E2E_EXERCISE_FILL_ID,
    type: "FILL_BLANK",
    prompt: "填空题：公开判题必须通过受限的____校验请求产生。",
    explanation: "答案在服务端事务中读取，浏览器不会预加载完整答案。",
    status: "PUBLISHED",
    answerData: { kind: "fill", answers: ["服务端", "server"] },
    sortOrder: 3,
  });
  await seedExercise({
    id: E2E_EXERCISE_DRAFT_ID,
    type: "SINGLE_CHOICE",
    prompt: "草稿题目：不应出现在公开页面",
    explanation: "草稿",
    status: "DRAFT",
    choices: [
      { content: "草稿 A", isCorrect: true },
      { content: "草稿 B", isCorrect: false },
    ],
    sortOrder: 4,
  });
  await seedExercise({
    id: E2E_EXERCISE_ARCHIVED_ID,
    type: "SINGLE_CHOICE",
    prompt: "归档题目：不应出现在公开页面",
    explanation: "归档",
    status: "ARCHIVED",
    choices: [
      { content: "归档 A", isCorrect: true },
      { content: "归档 B", isCorrect: false },
    ],
    sortOrder: 5,
  });

  console.log(`e2e learning seed: course=${course.id} lessons=${lessonOne.id},${lessonTwo.id} exercises=6`);
}

async function main() {
  const author = await prisma.user.upsert({
    where: { email: AUTHOR_EMAIL },
    update: { name: "E2E 示例作者", role: "AUTHOR" },
    create: { email: AUTHOR_EMAIL, name: "E2E 示例作者", role: "AUTHOR", passwordHash: null },
    select: { id: true },
  });

  await prisma.user.upsert({
    where: { email: LEARNER_EMAIL },
    update: { name: "E2E 学习者", role: "READER", status: "ACTIVE", passwordHash: await hashPassword(LEARNER_PASSWORD) },
    create: { email: LEARNER_EMAIL, name: "E2E 学习者", role: "READER", status: "ACTIVE", passwordHash: await hashPassword(LEARNER_PASSWORD) },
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

  await seedLearning();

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
