/**
 * 后台内容数据层集成测试（P1-08/P1-09）
 *
 * 使用真实 PostgreSQL，覆盖后台统计、标题搜索、状态/分类筛选、分页、
 * 详情标签加载、分类标签文章计数与审计检索。只操作本测试创建的记录。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const RAW_URL = process.env.DATABASE_URL ?? "";
if (!RAW_URL) throw new Error("必须设置 DATABASE_URL");
if (!new URL(RAW_URL).pathname.toLowerCase().includes("test")) throw new Error("集成测试只允许连接 test 库");
if (process.env.INTEGRATION_TEST_DB !== "1") throw new Error("必须显式声明 INTEGRATION_TEST_DB=1");

const { getPrisma, disconnectPrisma } = await import("@/server/db/client");
const {
  getAdminPostStats,
  listAdminPosts,
  getAdminPostDetail,
  listAdminTaxonomies,
  listAdminAudit,
} = await import("@/server/db/admin-content");

const prisma = getPrisma();
const suffix = `admin-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const ids: { userId?: string; categoryId?: string; tagId?: string } = {};
const postIds: string[] = [];
const auditIds: string[] = [];
let statsBefore: Awaited<ReturnType<typeof getAdminPostStats>>;

describe("数据库时区", () => {
  it("应用连接会话固定为 UTC，避免 timestamptz 读写偏移", async () => {
    const rows = await prisma.$queryRaw<Array<{ timezone: string }>>`select current_setting('TimeZone') as timezone`;
    expect(rows[0]?.timezone).toBe("UTC");
  });
});

beforeAll(async () => {
  statsBefore = await getAdminPostStats();
  const user = await prisma.user.create({
    data: { email: `${suffix}@example.com`, name: "后台内容测试作者", role: "ADMIN" },
    select: { id: true },
  });
  ids.userId = user.id;

  const category = await prisma.category.create({
    data: { slug: `${suffix}-cat`, name: `后台测试分类 ${suffix}`, sortOrder: 7 },
    select: { id: true },
  });
  ids.categoryId = category.id;

  const tag = await prisma.tag.create({
    data: { slug: `${suffix}-tag`, name: `后台测试标签 ${suffix}` },
    select: { id: true },
  });
  ids.tagId = tag.id;

  for (let index = 0; index < 10; index += 1) {
    const post = await prisma.post.create({
      data: {
        slug: `${suffix}-draft-${index}`,
        title: `${suffix} 草稿文章 ${index}`,
        summary: "后台草稿",
        content: `## 草稿 ${index}\n\n后台内容测试。`,
        status: "DRAFT",
        authorId: ids.userId,
        categoryId: ids.categoryId,
        isPinned: index === 0,
      },
      select: { id: true },
    });
    postIds.push(post.id);
  }

  const published = await prisma.post.create({
    data: {
      slug: `${suffix}-published`,
      title: `${suffix} 已发布文章`,
      summary: "后台发布",
      content: "## 已发布\n\n后台内容测试。",
      status: "PUBLISHED",
      publishedAt: new Date("2020-01-02T03:04:05.000Z"),
      authorId: ids.userId,
      categoryId: ids.categoryId,
      tags: { create: [{ tagId: ids.tagId! }] },
    },
    select: { id: true },
  });
  postIds.push(published.id);

  const archived = await prisma.post.create({
    data: {
      slug: `${suffix}-archived`,
      title: `${suffix} 已归档文章`,
      summary: "后台归档",
      content: "## 已归档\n\n后台内容测试。",
      status: "ARCHIVED",
      publishedAt: new Date("2020-01-01T03:04:05.000Z"),
      authorId: ids.userId,
      categoryId: ids.categoryId,
    },
    select: { id: true },
  });
  postIds.push(archived.id);

  for (const action of ["content.post.publish", "content.post.archive"]) {
    const audit = await prisma.auditLog.create({
      data: {
        action,
        actorId: ids.userId,
        actorEmail: `${suffix}@example.com`,
        resourceType: "post",
        resourceId: published.id,
        metadata: { suffix },
      },
      select: { id: true },
    });
    auditIds.push(audit.id);
  }
});

afterAll(async () => {
  if (auditIds.length) await prisma.auditLog.deleteMany({ where: { id: { in: auditIds } } });
  if (postIds.length) await prisma.post.deleteMany({ where: { id: { in: postIds } } });
  if (ids.userId) await prisma.auditLog.deleteMany({ where: { actorId: ids.userId } });
  if (ids.userId) await prisma.user.deleteMany({ where: { id: ids.userId } });
  if (ids.categoryId) await prisma.category.deleteMany({ where: { id: ids.categoryId } });
  if (ids.tagId) await prisma.tag.deleteMany({ where: { id: ids.tagId } });
  await disconnectPrisma();
});

describe("后台文章统计与列表", () => {
  it("统计值按真实数据库增量变化", async () => {
    const after = await getAdminPostStats();
    expect(after.total - statsBefore.total).toBe(12);
    expect(after.draft - statsBefore.draft).toBe(10);
    expect(after.published - statsBefore.published).toBe(1);
    expect(after.archived - statsBefore.archived).toBe(1);
  });

  it("标题/slug 搜索、状态筛选与分类筛选都返回真实数据", async () => {
    const all = await listAdminPosts({ query: suffix, page: 1 });
    expect(all.total).toBe(12);
    expect(all.pageCount).toBe(2);
    expect(all.posts).toHaveLength(10);

    const second = await listAdminPosts({ query: suffix, page: 2 });
    expect(second.posts).toHaveLength(2);

    const published = await listAdminPosts({ query: suffix, status: "PUBLISHED", page: 1 });
    expect(published.total).toBe(1);
    expect(published.posts[0]?.title).toContain("已发布");

    const byCategory = await listAdminPosts({ query: suffix, categorySlug: `${suffix}-cat`, page: 1 });
    expect(byCategory.total).toBe(12);

    const unknownCategory = await listAdminPosts({ query: suffix, categorySlug: `${suffix}-missing`, page: 1 });
    expect(unknownCategory.total).toBe(0);
  });

  it("详情返回正文、分类与标签，草稿也能在后台读取", async () => {
    const detail = await getAdminPostDetail(postIds[0]!);
    expect(detail?.title).toContain("草稿文章");
    expect(detail?.content).toContain("后台内容测试");
    expect(detail?.categoryId).toBe(ids.categoryId);
    expect(detail?.status).toBe("DRAFT");
  });
});

describe("分类标签计数与操作审计", () => {
  it("分类、标签计数包含草稿与归档，不错误过滤", async () => {
    const taxonomies = await listAdminTaxonomies();
    expect(taxonomies.categories.find((item) => item.id === ids.categoryId)?.postCount).toBe(12);
    expect(taxonomies.tags.find((item) => item.id === ids.tagId)?.postCount).toBe(1);
  });

  it("审计检索按动作、管理员或资源 ID 命中，并分页", async () => {
    const result = await listAdminAudit({ query: suffix, page: 1 });
    expect(result.total).toBeGreaterThanOrEqual(2);
    expect(result.entries.some((entry) => entry.action === "content.post.publish")).toBe(true);

    const byAction = await listAdminAudit({ query: "content.post.archive", page: 1 });
    expect(byAction.total).toBeGreaterThanOrEqual(1);
  });
});
