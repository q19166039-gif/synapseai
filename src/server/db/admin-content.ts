import { Prisma } from "@/generated/prisma/client";
import { PostStatus } from "@/generated/prisma/enums";
import { getPrisma } from "@/server/db/client";

export const ADMIN_POST_PAGE_SIZE = 10;
export const ADMIN_AUDIT_PAGE_SIZE = 20;

export interface AdminPostListItem {
  id: string;
  slug: string;
  title: string;
  status: PostStatus;
  isPinned: boolean;
  updatedAt: Date;
  publishedAt: Date | null;
  categoryName: string | null;
  categorySlug: string | null;
  tagNames: string[];
  authorEmail: string;
}

export interface AdminPostDetail {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  content: string;
  status: PostStatus;
  categoryId: string | null;
  tagIds: string[];
  isPinned: boolean;
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
}

export interface AdminPostStats {
  total: number;
  published: number;
  draft: number;
  archived: number;
}

export interface AdminPostListInput {
  query?: string;
  status?: PostStatus;
  categorySlug?: string;
  page: number;
}

export interface AdminPostListResult {
  posts: AdminPostListItem[];
  total: number;
  page: number;
  pageCount: number;
}

export interface TaxonomiesResult {
  categories: Array<{ id: string; name: string; slug: string; description: string | null; sortOrder: number; postCount: number }>;
  tags: Array<{ id: string; name: string; slug: string; postCount: number }>;
}

export async function getAdminPostStats(): Promise<AdminPostStats> {
  const groups = await getPrisma().post.groupBy({
    by: ["status"],
    _count: { _all: true },
  });
  const counts = new Map(groups.map((group) => [group.status, group._count._all]));
  const published = counts.get(PostStatus.PUBLISHED) ?? 0;
  const draft = counts.get(PostStatus.DRAFT) ?? 0;
  const archived = counts.get(PostStatus.ARCHIVED) ?? 0;
  return { total: published + draft + archived, published, draft, archived };
}

export async function listAdminPosts(input: AdminPostListInput): Promise<AdminPostListResult> {
  const prisma = getPrisma();
  const where: Prisma.PostWhereInput = {};

  if (input.query) {
    where.OR = [
      { title: { contains: input.query, mode: "insensitive" } },
      { slug: { contains: input.query, mode: "insensitive" } },
    ];
  }
  if (input.status) where.status = input.status;
  if (input.categorySlug) where.category = { slug: input.categorySlug };

  const [total, rows] = await prisma.$transaction([
    prisma.post.count({ where }),
    prisma.post.findMany({
      where,
      orderBy: [{ isPinned: "desc" }, { updatedAt: "desc" }],
      skip: (input.page - 1) * ADMIN_POST_PAGE_SIZE,
      take: ADMIN_POST_PAGE_SIZE,
      select: {
        id: true,
        slug: true,
        title: true,
        status: true,
        isPinned: true,
        updatedAt: true,
        publishedAt: true,
        author: { select: { email: true } },
        category: { select: { name: true, slug: true } },
        tags: { select: { tag: { select: { name: true } } } },
      },
    }),
  ]);

  return {
    posts: rows.map((post) => ({
      id: post.id,
      slug: post.slug,
      title: post.title,
      status: post.status,
      isPinned: post.isPinned,
      updatedAt: post.updatedAt,
      publishedAt: post.publishedAt,
      categoryName: post.category?.name ?? null,
      categorySlug: post.category?.slug ?? null,
      tagNames: post.tags.map((entry) => entry.tag.name),
      authorEmail: post.author.email,
    })),
    total,
    page: input.page,
    pageCount: Math.max(1, Math.ceil(total / ADMIN_POST_PAGE_SIZE)),
  };
}

export async function getAdminPostDetail(id: string): Promise<AdminPostDetail | null> {
  const post = await getPrisma().post.findUnique({
    where: { id },
    select: {
      id: true,
      slug: true,
      title: true,
      summary: true,
      content: true,
      status: true,
      categoryId: true,
      isPinned: true,
      createdAt: true,
      updatedAt: true,
      publishedAt: true,
      tags: { select: { tagId: true } },
    },
  });
  if (!post) return null;
  return {
    id: post.id,
    slug: post.slug,
    title: post.title,
    summary: post.summary,
    content: post.content,
    status: post.status,
    categoryId: post.categoryId,
    tagIds: post.tags.map((entry) => entry.tagId),
    isPinned: post.isPinned,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
    publishedAt: post.publishedAt,
  };
}

export async function listAdminTaxonomies(): Promise<TaxonomiesResult> {
  const prisma = getPrisma();
  const [categories, tags, categoryCounts, tagCounts] = await Promise.all([
    prisma.category.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    prisma.tag.findMany({ orderBy: { name: "asc" } }),
    prisma.post.groupBy({ by: ["categoryId"], orderBy: { categoryId: "asc" }, _count: { _all: true } }),
    prisma.postTag.groupBy({ by: ["tagId"], orderBy: { tagId: "asc" }, _count: { _all: true } }),
  ]);

  const categoryCountMap = new Map(
    categoryCounts.filter((entry) => entry.categoryId).map((entry) => [entry.categoryId as string, entry._count._all]),
  );
  const tagCountMap = new Map(tagCounts.map((entry) => [entry.tagId, entry._count._all]));

  return {
    categories: categories.map((category) => ({
      id: category.id,
      name: category.name,
      slug: category.slug,
      description: category.description,
      sortOrder: category.sortOrder,
      postCount: categoryCountMap.get(category.id) ?? 0,
    })),
    tags: tags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      slug: tag.slug,
      postCount: tagCountMap.get(tag.id) ?? 0,
    })),
  };
}

export interface AdminAuditListInput {
  query?: string;
  page: number;
}

export interface AdminAuditListResult {
  entries: Array<{
    id: string;
    action: string;
    actorEmail: string | null;
    resourceType: string;
    resourceId: string | null;
    metadata: Prisma.JsonValue | null;
    createdAt: Date;
  }>;
  total: number;
  page: number;
  pageCount: number;
}

export async function listAdminAudit(input: AdminAuditListInput): Promise<AdminAuditListResult> {
  const prisma = getPrisma();
  const where: Prisma.AuditLogWhereInput = {};
  if (input.query) {
    where.OR = [
      { action: { contains: input.query, mode: "insensitive" } },
      { actorEmail: { contains: input.query, mode: "insensitive" } },
      { resourceId: { contains: input.query, mode: "insensitive" } },
    ];
  }
  const [total, entries] = await prisma.$transaction([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (input.page - 1) * ADMIN_AUDIT_PAGE_SIZE,
      take: ADMIN_AUDIT_PAGE_SIZE,
      select: {
        id: true,
        action: true,
        actorEmail: true,
        resourceType: true,
        resourceId: true,
        metadata: true,
        createdAt: true,
      },
    }),
  ]);
  return { entries, total, page: input.page, pageCount: Math.max(1, Math.ceil(total / ADMIN_AUDIT_PAGE_SIZE)) };
}
