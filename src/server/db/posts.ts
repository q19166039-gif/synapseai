import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "./client";
import { PostStatus } from "@/generated/prisma/enums";
import type { CreatePostInput, ListPostsQuery } from "@/lib/validation";

/**
 * 文章数据访问（P1-03 + R16/R17 整改）
 *
 * 约束：
 * - 公开查询与后台查询彻底分离：不存在一个 includeDrafts 布尔开关被请求参数直接控制
 * - 公开查询的字段白名单不包含作者 email、作者角色、内部状态之外的任何身份字段
 * - 所有查询参数来自 zod 校验后的强类型输入，Prisma 以参数化方式生成 SQL
 * - 排序带唯一字段兜底（id），保证分页边界稳定
 * - count 与 findMany 在同一事务、同一隔离级别（RepeatableRead）内读取
 * - 多表写操作在同一事务内完成
 */

/** 公开列表字段（无作者身份字段） */
const PUBLIC_LIST_SELECT = {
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

/** 公开详情字段：作者只暴露展示名 */
const PUBLIC_DETAIL_SELECT = {
  ...PUBLIC_LIST_SELECT,
  content: true,
  author: { select: { name: true } },
  tags: { select: { tag: { select: { slug: true, name: true } } } },
} as const;

/** 后台详情字段：允许内部字段，仅后台调用 */
const ADMIN_DETAIL_SELECT = {
  ...PUBLIC_LIST_SELECT,
  content: true,
  author: { select: { id: true, name: true, email: true, role: true } },
  tags: { select: { tag: { select: { slug: true, name: true } } } },
} as const;

export class PostTransitionError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "PostTransitionError";
    this.code = code;
  }
}

export interface PostPage {
  items: PublicPostListItem[];
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
}

export interface PublicPostListItem {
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

  // 计数与取页放在同一事务、同一隔离级别内，保证分页元数据与当页数据来自同一快照
  const [total, items] = await prisma.$transaction(
    [
      prisma.post.count({ where }),
      prisma.post.findMany({
        where,
        select: PUBLIC_LIST_SELECT,
        // id 作为最终排序键：publishedAt/createdAt 相同也能稳定分页
        orderBy: [{ isPinned: "desc" }, { publishedAt: "desc" }, { createdAt: "desc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );

  return {
    items: items as PublicPostListItem[],
    page,
    pageSize,
    total,
    pageCount: total === 0 ? 0 : Math.ceil(total / pageSize),
  };
}

/** 公开详情：草稿 / 归档 / 未到发布时间的文章一律视为不存在 */
export async function getPublicPostBySlug(slug: string) {
  const prisma = getPrisma();
  return prisma.post.findFirst({
    where: {
      slug,
      status: PostStatus.PUBLISHED,
      publishedAt: { lte: new Date() },
    },
    select: PUBLIC_DETAIL_SELECT,
  });
}

/** 后台详情：可读取草稿与归档，仅允许后台调用方使用 */
export async function getAdminPostBySlug(slug: string) {
  const prisma = getPrisma();
  return prisma.post.findUnique({
    where: { slug },
    select: ADMIN_DETAIL_SELECT,
  });
}

/**
 * 创建文章（含标签关联），单事务提交。
 * - PUBLISHED 必须有 publishedAt（数据库 CHECK 同样会拒绝）
 * - 标签关联通过批量写入，重复标签由联合主键拒绝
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

/**
 * 发布文章，状态机：
 *   DRAFT     → PUBLISHED：写入当前时间
 *   ARCHIVED  → PUBLISHED：保留原 publishedAt（重新发布不改变首发时间）
 *   PUBLISHED → PUBLISHED：幂等，不重置 publishedAt
 * 其他状态（SUSPENDED 等未来状态）→ 拒绝
 */
export async function publishPost(id: string) {
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const post = await tx.post.findUnique({
      where: { id },
      select: { id: true, slug: true, status: true, publishedAt: true },
    });
    if (!post) throw new PostTransitionError("NOT_FOUND", "文章不存在");

    if (post.status === PostStatus.PUBLISHED) {
      return post;
    }

    if (post.status !== PostStatus.DRAFT && post.status !== PostStatus.ARCHIVED) {
      throw new PostTransitionError("INVALID_TRANSITION", `不允许从 ${post.status} 发布`);
    }

    const publishedAt = post.status === PostStatus.ARCHIVED ? post.publishedAt ?? new Date() : new Date();

    return tx.post.update({
      where: { id },
      data: { status: PostStatus.PUBLISHED, publishedAt },
      select: { id: true, slug: true, status: true, publishedAt: true },
    });
  });
}

/**
 * 归档文章：只允许 PUBLISHED → ARCHIVED，保留 publishedAt 供历史查询。
 * 草稿不能直接归档（没有发布历史），避免出现"归档但从未发布"的异常状态。
 */
export async function archivePost(id: string) {
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const post = await tx.post.findUnique({
      where: { id },
      select: { id: true, slug: true, status: true, publishedAt: true },
    });
    if (!post) throw new PostTransitionError("NOT_FOUND", "文章不存在");
    if (post.status === PostStatus.ARCHIVED) return post;
    if (post.status !== PostStatus.PUBLISHED) {
      throw new PostTransitionError("INVALID_TRANSITION", `不允许从 ${post.status} 归档`);
    }
    return tx.post.update({
      where: { id },
      data: { status: PostStatus.ARCHIVED },
      select: { id: true, slug: true, status: true, publishedAt: true },
    });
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


export interface PublicCategory {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  sortOrder: number;
  count: number;
}

export interface PublicTag {
  id: string;
  slug: string;
  name: string;
  count: number;
}

export interface SearchPostItem extends PublicPostListItem {
  excerpt: string;
  rank: number;
}

export interface SearchPage {
  items: SearchPostItem[];
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
}

export interface SearchInput {
  query: string;
  page: number;
  pageSize: number;
}

/** 搜索参数上限与事务预算；与公开搜索 schema 保持一致，直接调用方也会被钳制。 */
export const SEARCH_MAX_QUERY_CHARS = 80;
export const SEARCH_MAX_PAGE = 10_000;
export const SEARCH_MAX_PAGE_SIZE = 20;
export const SEARCH_TRANSACTION_TIMEOUT_MS = 10_000;
export const SEARCH_TRANSACTION_MAX_WAIT_MS = 2_000;

function publicPostWhere(now: Date) {
  return {
    status: PostStatus.PUBLISHED,
    publishedAt: { lte: now },
  } as const;
}

/**
 * 公开分类：只返回至少有一篇“已发布且已到发布时间”文章的分类。
 * 计数与列表在同一事务快照中读取；草稿/归档永远不会参与公开计数。
 */
export async function listPublicCategories(now = new Date()): Promise<PublicCategory[]> {
  const prisma = getPrisma();
  const [categories, counts] = await prisma.$transaction(
    [
      prisma.category.findMany({
        select: { id: true, slug: true, name: true, description: true, sortOrder: true },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      }),
      prisma.post.groupBy({
        by: ["categoryId"],
        where: { ...publicPostWhere(now), categoryId: { not: null } },
        _count: { _all: true },
        orderBy: { categoryId: "asc" },
      }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );

  const countMap = new Map(counts.map((row) => [row.categoryId, row._count && typeof row._count === "object" ? (row._count._all ?? 0) : 0]));
  return categories
    .map((category) => ({ ...category, count: countMap.get(category.id) ?? 0 }))
    .filter((category) => category.count > 0);
}

export async function getPublicCategoryBySlug(slug: string, now = new Date()): Promise<PublicCategory | null> {
  const prisma = getPrisma();
  const category = await prisma.category.findUnique({
    where: { slug },
    select: { id: true, slug: true, name: true, description: true, sortOrder: true },
  });
  if (!category) return null;
  const count = await prisma.post.count({
    where: { ...publicPostWhere(now), categoryId: category.id },
  });
  return count > 0 ? { ...category, count } : null;
}

/** 公开标签：只返回至少有一篇公开文章的标签，计数不含草稿/归档。 */
export async function listPublicTags(now = new Date()): Promise<PublicTag[]> {
  const prisma = getPrisma();
  const [tags, counts] = await prisma.$transaction(
    [
      prisma.tag.findMany({ select: { id: true, slug: true, name: true }, orderBy: [{ name: "asc" }] }),
      prisma.postTag.groupBy({
        by: ["tagId"],
        where: { post: publicPostWhere(now) },
        _count: { _all: true },
        orderBy: { tagId: "asc" },
      }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  const countMap = new Map(counts.map((row) => [row.tagId, row._count && typeof row._count === "object" ? (row._count._all ?? 0) : 0]));
  return tags
    .map((tag) => ({ ...tag, count: countMap.get(tag.id) ?? 0 }))
    .filter((tag) => tag.count > 0);
}

export async function getPublicTagBySlug(slug: string, now = new Date()): Promise<PublicTag | null> {
  const prisma = getPrisma();
  const tag = await prisma.tag.findUnique({
    where: { slug },
    select: { id: true, slug: true, name: true },
  });
  if (!tag) return null;
  const count = await prisma.postTag.count({ where: { tagId: tag.id, post: publicPostWhere(now) } });
  return count > 0 ? { ...tag, count } : null;
}

/**
 * 中文搜索：PostgreSQL 子串匹配，不引入独立搜索服务。
 * 使用参数化 SQL（Prisma.sql），关键词只作为参数，不拼接；排序权重：
 * 标题 > 分类/标签 > 摘要 > 正文。分页在数据库侧完成，避免把全量结果读进内存。
 */
export async function searchPublishedPosts(input: SearchInput): Promise<SearchPage> {
  const prisma = getPrisma();
  const query = input.query.trim().slice(0, SEARCH_MAX_QUERY_CHARS);
  const page = Math.min(Math.max(1, Math.trunc(input.page)), SEARCH_MAX_PAGE);
  const pageSize = Math.min(Math.max(1, Math.trunc(input.pageSize)), SEARCH_MAX_PAGE_SIZE);
  if (!query) {
    return { items: [], page, pageSize, total: 0, pageCount: 0 };
  }

  const offset = (page - 1) * pageSize;
  // 结果页与总数必须在同一个 RepeatableRead 快照内读取，否则并发发布/归档时
  // 分页元数据与当前页数据可能来自不同时间点。SQL 仍全部参数化。
  const [rows, countRows] = await prisma.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<SearchPostItem[]>(Prisma.sql`
    WITH public_posts AS (
      SELECT
        p.id,
        p.slug,
        p.title,
        p.summary,
        p.content,
        p.status::text AS status,
        p.is_pinned,
        p.published_at,
        p.created_at,
        p.updated_at,
        p.cover_image,
        c.slug AS category_slug,
        c.name AS category_name,
        CASE
          WHEN strpos(lower(p.title), lower(${query})) > 0 THEN 400
          WHEN EXISTS (
            SELECT 1 FROM post_tags pt
            JOIN tags t ON t.id = pt.tag_id
            WHERE pt.post_id = p.id
              AND (strpos(lower(t.name), lower(${query})) > 0 OR strpos(lower(t.slug), lower(${query})) > 0)
          ) THEN 300
          WHEN strpos(lower(coalesce(c.name, '')), lower(${query})) > 0
            OR strpos(lower(coalesce(c.slug, '')), lower(${query})) > 0 THEN 300
          WHEN strpos(lower(coalesce(p.summary, '')), lower(${query})) > 0 THEN 200
          WHEN strpos(lower(p.content), lower(${query})) > 0 THEN 100
          ELSE 0
        END AS rank
      FROM posts p
      LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.status = 'PUBLISHED'
        AND p.published_at <= now()
    )
    SELECT
      id, slug, title, summary, status, is_pinned, published_at, created_at, updated_at,
      cover_image, category_slug, category_name,
      CASE
        WHEN strpos(lower(content), lower(${query})) > 0 THEN
          left(content, 600)
        ELSE coalesce(summary, '')
      END AS excerpt,
      rank
    FROM public_posts
    WHERE rank > 0
    ORDER BY rank DESC, is_pinned DESC, published_at DESC, created_at DESC, id ASC
    LIMIT ${pageSize} OFFSET ${offset}
  `) as unknown as Array<Record<string, unknown>>;

      const countRows = await tx.$queryRaw<Array<{ total: number }>>(Prisma.sql`
    WITH public_posts AS (
      SELECT p.id, p.title, p.summary, p.content, c.slug AS category_slug, c.name AS category_name
      FROM posts p
      LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.status = 'PUBLISHED'
        AND p.published_at <= now()
    )
    SELECT count(*)::int AS total
    FROM public_posts p
    WHERE strpos(lower(p.title), lower(${query})) > 0
      OR strpos(lower(coalesce(p.summary, '')), lower(${query})) > 0
      OR strpos(lower(p.content), lower(${query})) > 0
      OR strpos(lower(coalesce(p.category_name, '')), lower(${query})) > 0
      OR strpos(lower(coalesce(p.category_slug, '')), lower(${query})) > 0
      OR EXISTS (
        SELECT 1 FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
        WHERE pt.post_id = p.id
          AND (strpos(lower(t.name), lower(${query})) > 0 OR strpos(lower(t.slug), lower(${query})) > 0)
      )
  `);

      return [rows, countRows] as const;
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: SEARCH_TRANSACTION_TIMEOUT_MS,
      maxWait: SEARCH_TRANSACTION_MAX_WAIT_MS,
    },
  );

  const total = countRows[0]?.total ?? 0;
  const items = rows.map((row) => {
    const categorySlug = row.category_slug as string | null;
    const categoryName = row.category_name as string | null;
    return {
      id: row.id as string,
      slug: row.slug as string,
      title: row.title as string,
      summary: (row.summary as string | null) ?? null,
      status: row.status as string,
      isPinned: row.is_pinned as boolean,
      publishedAt: (row.published_at as Date | null) ?? null,
      createdAt: row.created_at as Date,
      updatedAt: row.updated_at as Date,
      coverImage: (row.cover_image as string | null) ?? null,
      category: categorySlug && categoryName ? { slug: categorySlug, name: categoryName } : null,
      excerpt: String(row.excerpt ?? "").replace(/[#*_>`~[\]()!|-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 240),
      rank: Number(row.rank ?? 0),
    } satisfies SearchPostItem;
  });

  return {
    items,
    page,
    pageSize,
    total,
    pageCount: total === 0 ? 0 : Math.ceil(total / pageSize),
  };
}

/** sitemap 用：只取公开文章 slug 与更新时间，不分页读正文。 */
export async function listPublicSitemapPosts(now = new Date()) {
  const prisma = getPrisma();
  return prisma.post.findMany({
    where: publicPostWhere(now),
    select: { slug: true, updatedAt: true, publishedAt: true },
    orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
  });
}

/** RSS 用：只返回已发布且已到发布时间的最新文章，不读取草稿/归档。 */
export async function listPublicFeedPosts(now = new Date(), take = 40) {
  const prisma = getPrisma();
  return prisma.post.findMany({
    where: publicPostWhere(now),
    select: {
      title: true,
      slug: true,
      summary: true,
      publishedAt: true,
      updatedAt: true,
      category: { select: { name: true } },
    },
    orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
    take: Math.min(Math.max(1, take), 100),
  });
}
