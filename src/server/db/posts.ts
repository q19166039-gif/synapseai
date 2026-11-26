import { getPrisma } from "./client";
import { PostStatus } from "@/generated/prisma/enums";
import type { CreatePostInput, ListPostsQuery } from "@/lib/validation";

/**
 * 文章数据访问（P1-03）
 *
 * 约束：
 * - 只允许服务端调用（不在页面组件里拼 SQL / 调 Prisma）
 * - 所有查询参数都来自 zod 校验后的强类型输入，Prisma 以参数化方式生成 SQL
 * - 分页显式限制 pageSize 上限，避免全表扫描
 * - 多表写操作放在同一个事务内
 */

const POST_LIST_SELECT = {
  id: true,
  slug: true,
  title: true,
  summary: true,
  status: true,
  isPinned: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  coverImage: true,
  category: { select: { slug: true, name: true } },
} as const;

export interface PostPage {
  items: Array<{
    id: string;
    slug: string;
    title: string;
    summary: string | null;
    status: string;
    isPinned: boolean;
    publishedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    coverImage: string | null;
    category: { slug: string; name: string } | null;
  }>;
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
}

/** 公开文章列表（只返回已发布且发布时间已到的文章） */
export async function listPublishedPosts(query: ListPostsQuery): Promise<PostPage> {
  const prisma = getPrisma();
  const { page, pageSize, categorySlug, tagSlug } = query;

  const where = {
    status: PostStatus.PUBLISHED,
    publishedAt: { lte: new Date() },
    ...(categorySlug ? { category: { slug: categorySlug } } : {}),
    ...(tagSlug ? { tags: { some: { tag: { slug: tagSlug } } } } : {}),
  };

  // 计数与取页放在同一事务内，保证分页元数据与当页数据一致
  const [total, items] = await prisma.$transaction([
    prisma.post.count({ where }),
    prisma.post.findMany({
      where,
      select: POST_LIST_SELECT,
      orderBy: [{ isPinned: "desc" }, { publishedAt: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return {
    items: items as PostPage["items"],
    page,
    pageSize,
    total,
    pageCount: total === 0 ? 0 : Math.ceil(total / pageSize),
  };
}

/** 按 slug 读取文章；草稿默认不返回 */
export async function getPostBySlug(slug: string, options: { includeDrafts?: boolean } = {}) {
  const prisma = getPrisma();
  return prisma.post.findFirst({
    where: {
      slug,
      ...(options.includeDrafts ? {} : { status: PostStatus.PUBLISHED, publishedAt: { lte: new Date() } }),
    },
    select: {
      ...POST_LIST_SELECT,
      content: true,
      author: { select: { id: true, name: true, email: true, role: true } },
      tags: { select: { tag: { select: { slug: true, name: true } } } },
    },
  });
}

/**
 * 创建文章（含标签关联），单事务提交。
 * - PUBLISHED 必须有 publishedAt（数据库 CHECK 同样会拒绝）
 * - 标签关联通过嵌套写入，重复标签由联合主键拒绝
 */
export async function createPost(input: CreatePostInput, authorId: string) {
  const prisma = getPrisma();
  const publishedAt = input.status === PostStatus.PUBLISHED ? new Date() : null;

  return prisma.$transaction(async (tx) => {
    const post = await tx.post.create({
      data: {
        slug: input.slug,
        title: input.title,
        summary: input.summary ?? null,
        content: input.content,
        status: input.status,
        categoryId: input.categoryId ?? null,
        authorId,
        coverImage: input.coverImage ?? null,
        isPinned: input.isPinned,
        publishedAt,
      },
      select: { id: true, slug: true, status: true, publishedAt: true },
    });

    if (input.tagIds.length > 0) {
      await tx.postTag.createMany({
        data: input.tagIds.map((tagId) => ({ postId: post.id, tagId })),
      });
    }

    return post;
  });
}

/** 发布文章：只有 DRAFT/ARCHIVED → PUBLISHED 时补写 publishedAt，slug 不动 */
export async function publishPost(id: string) {
  const prisma = getPrisma();
  return prisma.post.update({
    where: { id },
    data: { status: PostStatus.PUBLISHED, publishedAt: new Date() },
    select: { id: true, slug: true, status: true, publishedAt: true },
  });
}

/** 归档文章：保留 publishedAt 供历史查询，status 变为 ARCHIVED */
export async function archivePost(id: string) {
  const prisma = getPrisma();
  return prisma.post.update({
    where: { id },
    data: { status: PostStatus.ARCHIVED },
    select: { id: true, slug: true, status: true, publishedAt: true },
  });
}

/** 分类/标签树（后台与前台共用，只读） */
export async function listCategories() {
  const prisma = getPrisma();
  return prisma.category.findMany({
    select: { id: true, slug: true, name: true, description: true, sortOrder: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
}
