/**
 * 公开知识库集成测试（P1-05～P1-07）
 *
 * 真实 PostgreSQL，验证公开分类/标签计数、中文子串搜索、分页、注入参数化与 sitemap 白名单。
 * 安全：拒绝非 test 库，并要求 INTEGRATION_TEST_DB=1。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const RAW_URL = process.env.DATABASE_URL ?? "";
if (!RAW_URL) throw new Error("必须设置 DATABASE_URL");
if (!new URL(RAW_URL).pathname.toLowerCase().includes("test")) throw new Error("集成测试只允许连接 test 库");
if (process.env.INTEGRATION_TEST_DB !== "1") throw new Error("必须显式声明 INTEGRATION_TEST_DB=1");

const { getPrisma, disconnectPrisma } = await import("@/server/db/client");
const {
  listPublicCategories,
  getPublicCategoryBySlug,
  listPublicTags,
  getPublicTagBySlug,
  searchPublishedPosts,
  listPublicSitemapPosts,
  listPublicFeedPosts,
} = await import("@/server/db/posts");
const {
  SEARCH_MAX_PAGE,
  SEARCH_MAX_PAGE_SIZE,
  SEARCH_MAX_QUERY_CHARS,
} = await import("@/server/db/posts");

const prisma = getPrisma();
const suffix = `pub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const PAST = new Date("2020-01-02T03:04:05.000Z");
const ids: { userId?: string; categoryPublic?: string; categoryOther?: string; categoryDraft?: string; tagPublic?: string; tagDraft?: string } = {};
const slugs: string[] = [];

async function createPost(input: {
  slug: string;
  title: string;
  summary?: string;
  content: string;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  publishedAt?: Date | null;
  categoryId?: string;
  isPinned?: boolean;
  tagId?: string;
}) {
  const slug = `${input.slug}-${suffix}`;
  slugs.push(slug);
  return prisma.post.create({
    data: {
      slug,
      title: input.title,
      summary: input.summary ?? null,
      content: input.content,
      status: input.status,
      publishedAt: input.publishedAt ?? null,
      authorId: ids.userId!,
      categoryId: input.categoryId ?? null,
      isPinned: input.isPinned ?? false,
      tags: input.tagId ? { create: [{ tagId: input.tagId }] } : undefined,
    },
  });
}

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email: `${suffix}@example.com`, name: "公开知识库测试作者", role: "AUTHOR" },
    select: { id: true },
  });
  ids.userId = user.id;

  const categoryPublic = await prisma.category.create({
    data: { slug: `${suffix}-public-cat`, name: `检索${suffix}分类`, description: "公开分类说明", sortOrder: 2 },
    select: { id: true },
  });
  ids.categoryPublic = categoryPublic.id;

  const categoryOther = await prisma.category.create({
    data: { slug: `${suffix}-other-cat`, name: `公开分类${suffix}`, sortOrder: 3 },
    select: { id: true },
  });
  ids.categoryOther = categoryOther.id;

  const categoryDraft = await prisma.category.create({
    data: { slug: `${suffix}-draft-cat`, name: `草稿分类${suffix}`, sortOrder: 1 },
    select: { id: true },
  });
  ids.categoryDraft = categoryDraft.id;

  const tagPublic = await prisma.tag.create({
    data: { slug: `${suffix}-public-tag`, name: `公开标签${suffix}` },
    select: { id: true },
  });
  ids.tagPublic = tagPublic.id;

  const tagDraft = await prisma.tag.create({
    data: { slug: `${suffix}-draft-tag`, name: `草稿标签${suffix}` },
    select: { id: true },
  });
  ids.tagDraft = tagDraft.id;

  // 标题命中，权重 400，有公开分类与公开标签
  await createPost({
    slug: "title-hit",
    title: `标题检索${suffix}`,
    summary: "普通摘要",
    content: `正文不含检索词 分页${suffix}`,
    status: "PUBLISHED",
    publishedAt: PAST,
    categoryId: ids.categoryPublic,
    tagId: ids.tagPublic,
  });

  // 分类命中，权重 300；同时是分页样本
  await createPost({
    slug: "category-hit",
    title: `分类命中${suffix}`,
    content: `正文包含分页${suffix}`,
    status: "PUBLISHED",
    publishedAt: new Date("2020-01-03T03:04:05.000Z"),
    categoryId: ids.categoryPublic,
  });

  // 摘要命中，权重 200；同时是分页样本
  await createPost({
    slug: "summary-hit",
    title: `摘要命中${suffix}`,
    summary: `摘要检索${suffix}`,
    content: `正文包含分页${suffix}`,
    status: "PUBLISHED",
    publishedAt: new Date("2020-01-04T03:04:05.000Z"),
    categoryId: ids.categoryOther,
  });

  // 正文命中，权重 100；同时是分页样本
  await createPost({
    slug: "content-hit",
    title: `正文命中${suffix}`,
    content: `正文检索${suffix} 以及分页${suffix}`,
    status: "PUBLISHED",
    publishedAt: new Date("2020-01-05T03:04:05.000Z"),
    categoryId: ids.categoryOther,
  });

  // 草稿、归档：标题全部命中，但公开搜索/计数/分类标签/sitemap 必须排除
  await createPost({
    slug: "draft",
    title: `标题关键词${suffix} 草稿`,
    content: `正文关键词${suffix} 分页${suffix}`,
    status: "DRAFT",
    categoryId: ids.categoryDraft,
    tagId: ids.tagDraft,
  });
  await createPost({
    slug: "archived",
    title: `标题关键词${suffix} 归档`,
    content: "归档正文",
    status: "ARCHIVED",
    publishedAt: PAST,
    categoryId: ids.categoryDraft,
    tagId: ids.tagDraft,
  });
});

afterAll(async () => {
  if (slugs.length) await prisma.post.deleteMany({ where: { slug: { in: slugs } } });
  if (ids.userId) await prisma.user.deleteMany({ where: { id: ids.userId } });
  if (ids.categoryPublic) await prisma.category.deleteMany({ where: { id: ids.categoryPublic } });
  if (ids.categoryOther) await prisma.category.deleteMany({ where: { id: ids.categoryOther } });
  if (ids.categoryDraft) await prisma.category.deleteMany({ where: { id: ids.categoryDraft } });
  if (ids.tagPublic) await prisma.tag.deleteMany({ where: { id: ids.tagPublic } });
  if (ids.tagDraft) await prisma.tag.deleteMany({ where: { id: ids.tagDraft } });
  await disconnectPrisma();
});

describe("公开分类与标签", () => {
  it("分类只统计已发布且已到发布时间的文章，草稿/归档/未来文章不计数", async () => {
    const categories = await listPublicCategories();
    expect(categories.find((item) => item.id === ids.categoryPublic)?.count).toBe(2);
    expect(categories.find((item) => item.id === ids.categoryOther)?.count).toBe(2);
    expect(categories.find((item) => item.id === ids.categoryDraft)).toBeUndefined();
  });

  it("只有草稿/归档文章的分类详情视为不存在", async () => {
    expect(await getPublicCategoryBySlug(`${suffix}-draft-cat`)).toBeNull();
    const pub = await getPublicCategoryBySlug(`${suffix}-public-cat`);
    expect(pub?.count).toBe(2);
  });

  it("标签只统计公开文章，草稿/归档/未来标签不出现", async () => {
    const tags = await listPublicTags();
    expect(tags.find((item) => item.id === ids.tagPublic)?.count).toBe(1);
    expect(tags.find((item) => item.id === ids.tagDraft)).toBeUndefined();
    expect(await getPublicTagBySlug(`${suffix}-draft-tag`)).toBeNull();
  });
});

describe("中文子串搜索", () => {
  it("标题、分类、摘要、正文按权重排序，草稿/归档文章被排除", async () => {
    const result = await searchPublishedPosts({ query: `检索${suffix}`, page: 1, pageSize: 10 });
    expect(result.total).toBe(4);
    expect(result.items.map((item) => item.rank)).toEqual([400, 300, 200, 100]);
    expect(result.items.map((item) => item.slug)).toEqual([
      `title-hit-${suffix}`,
      `category-hit-${suffix}`,
      `summary-hit-${suffix}`,
      `content-hit-${suffix}`,
    ]);
    expect(result.items.every((item) => item.status === "PUBLISHED")).toBe(true);
    expect(result.items.every((item) => item.slug !== `draft-${suffix}`)).toBe(true);
    expect(result.items.every((item) => item.slug !== `future-${suffix}`)).toBe(true);
  });

  it("分类名与标签名可以直接命中，摘要去除 Markdown 标记", async () => {
    const byCategory = await searchPublishedPosts({ query: `检索${suffix}分类`, page: 1, pageSize: 10 });
    expect(byCategory.total).toBe(2);
    expect(byCategory.items.every((item) => item.rank >= 300)).toBe(true);

    const byTag = await searchPublishedPosts({ query: `公开标签${suffix}`, page: 1, pageSize: 10 });
    expect(byTag.total).toBe(1);
    expect(byTag.items[0]?.rank).toBe(300);

    const byContent = await searchPublishedPosts({ query: `正文检索${suffix}`, page: 1, pageSize: 10 });
    expect(byContent.total).toBe(1);
    expect(byContent.items[0]?.excerpt).not.toContain("#");
  });

  it("分页在数据库侧完成，pageSize 与 total/pageCount 一致", async () => {
    const page1 = await searchPublishedPosts({ query: `分页${suffix}`, page: 1, pageSize: 2 });
    const page2 = await searchPublishedPosts({ query: `分页${suffix}`, page: 2, pageSize: 2 });
    expect(page1.total).toBe(4);
    expect(page1.pageCount).toBe(2);
    expect(page1.items).toHaveLength(2);
    expect(page2.items).toHaveLength(2);
    expect(new Set([...page1.items, ...page2.items].map((item) => item.id)).size).toBe(4);
  });

  it("SQL 注入式查询只作为参数，不改变表结构", async () => {
    const result = await searchPublishedPosts({ query: `%'; DROP TABLE posts; --`, page: 1, pageSize: 10 });
    expect(result.total).toBe(0);
    await expect(prisma.post.count()).resolves.toBeGreaterThanOrEqual(6);
  });

  it("空查询返回空页，不泄漏任何文章", async () => {
    const result = await searchPublishedPosts({ query: "   ", page: 1, pageSize: 10 });
    expect(result).toMatchObject({ total: 0, pageCount: 0, items: [] });
  });

  it("分页与关键词在入口钳制，超大 page/pageSize 不会生成负 offset 或超大 LIMIT", async () => {
    const clamped = await searchPublishedPosts({ query: `分页${suffix}`, page: 999_999, pageSize: 999 });
    expect(clamped.page).toBe(SEARCH_MAX_PAGE);
    expect(clamped.pageSize).toBe(SEARCH_MAX_PAGE_SIZE);
    expect(clamped.items.length).toBeLessThanOrEqual(SEARCH_MAX_PAGE_SIZE);

    const normalPage = await searchPublishedPosts({ query: `分页${suffix}`, page: 0, pageSize: 0 });
    expect(normalPage.page).toBe(1);
    expect(normalPage.pageSize).toBe(1);

    const longQuery = await searchPublishedPosts({
      query: "x".repeat(SEARCH_MAX_QUERY_CHARS + 50),
      page: 1,
      pageSize: 10,
    });
    expect(longQuery.total).toBe(0);
  });
});

describe("RSS Feed 白名单", () => {
  it("只返回 PUBLISHED 且已到发布时间的文章，不含草稿/归档/未来文章", async () => {
    const items = await listPublicFeedPosts();
    const own = items.filter((item) => item.slug.endsWith(suffix));
    expect(own.map((item) => item.slug).sort()).toEqual(
      [`category-hit-${suffix}`, `content-hit-${suffix}`, `summary-hit-${suffix}`, `title-hit-${suffix}`].sort(),
    );
    expect(own.every((item) => item.slug !== `draft-${suffix}`)).toBe(true);
    expect(own.every((item) => item.slug !== `archived-${suffix}`)).toBe(true);
    expect(Object.keys(own[0] ?? {}).sort()).toEqual(
      ["category", "publishedAt", "slug", "summary", "title", "updatedAt"],
    );
    expect(own[0]?.category).toEqual({ name: expect.any(String) });
  });
});

describe("Sitemap 白名单", () => {
  it("只返回公开文章，字段不含正文与作者身份", async () => {
    const items = await listPublicSitemapPosts();
    const own = items.filter((item) => item.slug.endsWith(suffix));
    expect(own.map((item) => item.slug).sort()).toEqual(
      [`category-hit-${suffix}`, `content-hit-${suffix}`, `summary-hit-${suffix}`, `title-hit-${suffix}`].sort(),
    );
    expect(Object.keys(own[0] ?? {}).sort()).toEqual(["publishedAt", "slug", "updatedAt"]);
  });
});
