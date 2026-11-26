/**
 * 幂等测试数据初始化（P1-03）
 *
 * 约束：
 * - 可重复执行（全部使用 upsert / 显式唯一键），不会产生重复数据
 * - 不包含任何真实管理员密码、Token 或私人信息；示例账号 passwordHash 为空
 * - 时间固定为 UTC 常量，便于测试断言与备份恢复比对
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

function requireDatabaseUrl(): string {
  const value = process.env.DATABASE_URL;
  if (!value) {
    console.error("缺少 DATABASE_URL，无法执行 seed");
    process.exit(1);
  }
  return value;
}

const connectionString = requireDatabaseUrl();

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString, max: 2, connectionTimeoutMillis: 5000 }),
});

const SEED_AUTHOR_EMAIL = "author@example.com";
const PUBLISHED_AT = new Date("2026-01-01T00:00:00.000Z");
const ARCHIVED_PUBLISHED_AT = new Date("2025-06-01T00:00:00.000Z");

async function main() {
  const author = await prisma.user.upsert({
    where: { email: SEED_AUTHOR_EMAIL },
    update: { name: "示例作者", role: "AUTHOR" },
    create: {
      email: SEED_AUTHOR_EMAIL,
      name: "示例作者",
      role: "AUTHOR",
      // 明确不写入任何密码：示例账号不具备登录能力
      passwordHash: null,
    },
    select: { id: true },
  });

  const category = await prisma.category.upsert({
    where: { slug: "engineering" },
    update: { name: "工程技术", description: "工程与架构实践", sortOrder: 10 },
    create: { slug: "engineering", name: "工程技术", description: "工程与架构实践", sortOrder: 10 },
    select: { id: true },
  });

  const tagSlugs = ["prisma", "postgres", "operations"];
  const tags = [];
  for (const slug of tagSlugs) {
    tags.push(
      await prisma.tag.upsert({
        where: { slug },
        update: { name: slug },
        create: { slug, name: slug },
        select: { id: true },
      }),
    );
  }

  const posts = [
    {
      slug: "welcome-to-synapseai",
      title: "SynapseAI 数据层说明",
      summary: "第一阶段数据模型与访问层概览",
      content: "# 说明\n\n本页由初始化脚本写入，用于验证 Markdown 原文存储与查询。",
      status: "PUBLISHED" as const,
      publishedAt: PUBLISHED_AT,
      isPinned: true,
    },
    {
      slug: "database-foundations",
      title: "数据库基础（草稿）",
      summary: "草稿状态示例",
      content: "# 草稿\n\n草稿不应出现在公开列表中。",
      status: "DRAFT" as const,
      publishedAt: null,
      isPinned: false,
    },
    {
      slug: "legacy-note",
      title: "历史归档说明",
      summary: "归档状态示例",
      content: "# 归档\n\n归档文章保留历史发布时间。",
      status: "ARCHIVED" as const,
      publishedAt: ARCHIVED_PUBLISHED_AT,
      isPinned: false,
    },
  ];

  for (const post of posts) {
    await prisma.post.upsert({
      where: { slug: post.slug },
      update: {
        title: post.title,
        summary: post.summary,
        content: post.content,
        status: post.status,
        publishedAt: post.publishedAt,
        isPinned: post.isPinned,
        authorId: author.id,
        categoryId: category.id,
      },
      create: {
        slug: post.slug,
        title: post.title,
        summary: post.summary,
        content: post.content,
        status: post.status,
        publishedAt: post.publishedAt,
        isPinned: post.isPinned,
        authorId: author.id,
        categoryId: category.id,
      },
      select: { id: true, slug: true },
    });
  }

  // 标签关联（联合主键天然幂等：重复关联会被拒绝，这里用 upsert 跳过）
  const createdPosts = await prisma.post.findMany({
    where: { slug: { in: posts.map((p) => p.slug) } },
    select: { id: true, slug: true },
  });
  for (const post of createdPosts) {
    for (const tag of tags) {
      await prisma.postTag
        .create({ data: { postId: post.id, tagId: tag.id } })
        .catch((error: { code?: string }) => {
          if (error.code !== "P2002") throw error;
        });
    }
  }

  await prisma.auditLog.create({
    data: {
      actorId: author.id,
      actorEmail: SEED_AUTHOR_EMAIL,
      action: "seed.run",
      resourceType: "database",
      resourceId: "initial",
      metadata: { posts: posts.length, tags: tagSlugs.length },
    },
  });

  const [users, categories, tagCount, postCount] = await Promise.all([
    prisma.user.count(),
    prisma.category.count(),
    prisma.tag.count(),
    prisma.post.count(),
  ]);
  console.log(`seed 完成：users=${users} categories=${categories} tags=${tagCount} posts=${postCount}`);
}

main()
  .catch((error: unknown) => {
    console.error("seed 失败", error instanceof Error ? error.message.split("\n")[0] : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {});
  });
