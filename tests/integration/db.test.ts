/**
 * 数据库集成测试（P1-03）
 *
 * 使用真实 PostgreSQL，不使用 Mock。覆盖：
 * 迁移成功、Prisma 查询、主键/唯一约束、外键约束、重复 slug、重复文章-标签关联、
 * 状态约束、多表事务提交、事务异常回滚、分类删除保护、数据持久化、分页、
 * 错误凭据下 readyz 返回 503。
 *
 * 安全：拒绝连接数据库名不含 test 的库，避免误连正式库。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const RAW_URL = process.env.DATABASE_URL ?? "";

function assertTestDatabase(url: string) {
  expect(url, "必须设置 DATABASE_URL").toBeTruthy();
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\//, "");
  expect(dbName.toLowerCase()).toContain("test");
  expect(process.env.INTEGRATION_TEST_DB, "必须显式声明 INTEGRATION_TEST_DB=1").toBe("1");
}

assertTestDatabase(RAW_URL);

const { getPrisma, disconnectPrisma } = await import("@/server/db/client");
const {
  createPost,
  listPublishedPosts,
  getPublicPostBySlug,
  getAdminPostBySlug,
  publishPost,
  archivePost,
} = await import("@/server/db/posts");
const { validate, createPostInputSchema, listPostsQuerySchema } = await import("@/lib/validation");

const suffix = `it-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const ids: { userId?: string; categoryId?: string; tagId?: string } = {};

const prisma = getPrisma();

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email: `${suffix}@example.com`, name: "集成测试作者", role: "AUTHOR" },
    select: { id: true },
  });
  ids.userId = user.id;

  const category = await prisma.category.create({
    data: { slug: `${suffix}-cat`, name: "集成测试分类" },
    select: { id: true },
  });
  ids.categoryId = category.id;

  const tag = await prisma.tag.create({
    data: { slug: `${suffix}-tag`, name: "集成测试标签" },
    select: { id: true },
  });
  ids.tagId = tag.id;
});

afterAll(async () => {
  // 只清理本测试创建的数据（按前缀与自有 id）
  if (ids.userId) {
    await prisma.postTag.deleteMany({ where: { post: { authorId: ids.userId } } });
    await prisma.post.deleteMany({ where: { authorId: ids.userId } });
    await prisma.auditLog.deleteMany({ where: { actorId: ids.userId } });
    await prisma.user.deleteMany({ where: { id: ids.userId } });
  }
  if (ids.categoryId) await prisma.category.deleteMany({ where: { id: ids.categoryId } });
  if (ids.tagId) await prisma.tag.deleteMany({ where: { id: ids.tagId } });
  await disconnectPrisma();
});

describe("迁移与连接", () => {
  it("迁移已应用（_prisma_migrations 有已完成的 0001_init）", async () => {
    const rows = await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null }>>`
      SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY started_at ASC
    `;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]?.migration_name).toContain("0001_init");
    expect(rows[0]?.finished_at).not.toBeNull();
  });

  it("Prisma Client 可以查询（SELECT 1）", async () => {
    const rows = await prisma.$queryRaw<Array<{ one: number }>>`SELECT 1 AS one`;
    expect(rows[0]?.one).toBe(1);
  });

  it("十六张业务表都存在", async () => {
    const rows = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    `;
    const names = rows.map((row) => row.table_name);
    for (const table of [
      "users",
      "sessions",
      "posts",
      "categories",
      "tags",
      "post_tags",
      "audit_logs",
      "courses",
      "course_sections",
      "lessons",
      "exercises",
      "exercise_choices",
      "lesson_exercises",
      "learning_progress",
      "exercise_attempts",
      "wrong_answers",
    ]) {
      expect(names).toContain(table);
    }
  });
});

describe("约束", () => {
  it("用户 email 唯一（主键/唯一约束生效）", async () => {
    await expect(
      prisma.user.create({ data: { email: `${suffix}@example.com` } }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("重复 slug 被拒绝", async () => {
    const input = validate(createPostInputSchema, {
      slug: `${suffix}-dup`,
      title: "重复 slug",
      content: "body",
    });
    expect(input.ok).toBe(true);
    if (!input.ok) return;

    await createPost({ ...input.data }, ids.userId!);
    await expect(createPost({ ...input.data }, ids.userId!)).rejects.toMatchObject({ code: "P2002" });
  });

  it("重复文章-标签关联被拒绝（联合主键）", async () => {
    const post = await prisma.post.findFirstOrThrow({
      where: { authorId: ids.userId!, slug: `${suffix}-dup` },
      select: { id: true },
    });
    await prisma.postTag.create({ data: { postId: post.id, tagId: ids.tagId! } });
    await expect(
      prisma.postTag.create({ data: { postId: post.id, tagId: ids.tagId! } }),
    ).rejects.toMatchObject({ code: "P2002" });
    await prisma.postTag.deleteMany({ where: { postId: post.id } });
  });

  it("无效作者外键被拒绝", async () => {
    await expect(
      prisma.post.create({
        data: {
          slug: `${suffix}-fk`,
          title: "外键测试",
          content: "body",
          authorId: "00000000-0000-0000-0000-000000000000",
        },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
  });

  it("PUBLISHED 缺少 publishedAt 被数据库 CHECK 拒绝", async () => {
    await expect(
      prisma.post.create({
        data: { slug: `${suffix}-check`, title: "状态约束", content: "body", status: "PUBLISHED", authorId: ids.userId! },
      }),
    ).rejects.toThrow();
  });

  it("slug 格式非法被数据库 CHECK 拒绝", async () => {
    await expect(
      prisma.post.create({
        data: { slug: `Bad Slug ${suffix}`, title: "格式", content: "body", authorId: ids.userId! },
      }),
    ).rejects.toThrow();
  });

  it("分类被文章引用时删除被拒绝（RESTRICT 保护）", async () => {
    // 先建立真实引用，否则删除分类不会触发外键保护
    await prisma.post.create({
      data: {
        slug: `${suffix}-restrict`,
        title: "引用分类的文章",
        content: "body",
        status: "DRAFT",
        authorId: ids.userId!,
        categoryId: ids.categoryId!,
      },
    });
    expect(await prisma.post.count({ where: { categoryId: ids.categoryId! } })).toBeGreaterThan(0);
    await expect(prisma.category.delete({ where: { id: ids.categoryId! } })).rejects.toMatchObject({
      code: "P2003",
    });
  });
});

describe("事务", () => {
  it("多表事务提交", async () => {
    const result = await prisma.$transaction(async (tx) => {
      const post = await tx.post.create({
        data: {
          slug: `${suffix}-tx-commit`,
          title: "事务提交",
          content: "body",
          status: "DRAFT",
          authorId: ids.userId!,
          categoryId: ids.categoryId!,
        },
        select: { id: true },
      });
      await tx.postTag.create({ data: { postId: post.id, tagId: ids.tagId! } });
      await tx.auditLog.create({
        data: { actorId: ids.userId, action: "post.create", resourceType: "post", resourceId: post.id },
      });
      return post.id;
    });
    expect(result).toBeTruthy();
    const count = await prisma.postTag.count({ where: { postId: result } });
    expect(count).toBe(1);
  });

  it("事务异常回滚（无残留）", async () => {
    const slug = `${suffix}-tx-rollback`;
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.post.create({
          data: { slug, title: "回滚", content: "body", authorId: ids.userId!, status: "DRAFT" },
        });
        throw new Error("intentional rollback");
      }),
    ).rejects.toThrow("intentional rollback");
    expect(await prisma.post.count({ where: { slug } })).toBe(0);
  });
});

describe("查询与分页", () => {
  it("公开列表只返回已发布文章，并按置顶/发布时间排序", async () => {
    // 造 25 篇已发布文章（少于 pageSize 上限 100）
    const base = Date.now();
    for (let i = 0; i < 25; i += 1) {
      await prisma.post.create({
        data: {
          slug: `${suffix}-page-${i}`,
          title: `分页文章 ${i}`,
          content: "body",
          status: "PUBLISHED",
          publishedAt: new Date(base - i * 60_000),
          authorId: ids.userId!,
          isPinned: i === 24,
        },
      });
    }

    const query = validate(listPostsQuerySchema, { page: 1, pageSize: 10 });
    expect(query.ok).toBe(true);
    if (!query.ok) return;

    const first = await listPublishedPosts(query.data);
    expect(first.items.length).toBe(10);
    expect(first.pageCount).toBeGreaterThanOrEqual(3);
    expect(first.items[0]?.isPinned).toBe(true);

    const third = await listPublishedPosts({ ...query.data, page: 3 });
    expect(third.items.length).toBeGreaterThan(0);
    expect(third.items.every((item) => item.status === "PUBLISHED")).toBe(true);
  });

  it("数据持久化：新建连接可读到已提交数据", async () => {
    const { PrismaClient } = await import("@/generated/prisma/client");
    const { PrismaPg } = await import("@prisma/adapter-pg");
    const fresh = new PrismaClient({ adapter: new PrismaPg({ connectionString: RAW_URL }) });
    try {
      const count = await fresh.post.count({ where: { authorId: ids.userId! } });
      expect(count).toBeGreaterThan(0);
    } finally {
      await fresh.$disconnect();
    }
  });

  it("未发布的草稿不会出现在公开列表", async () => {
    const rows = await listPublishedPosts({ page: 1, pageSize: 20 });
    const draftSlugs = rows.items.filter((item) => item.slug.startsWith(`${suffix}-`));
    expect(draftSlugs.every((item) => item.status === "PUBLISHED")).toBe(true);
  });
});

describe("访问层：公开与后台分离 / 发布状态机（R16/R17）", () => {
  const pubSlug = `${suffix}-pub`;
  let pubId = "";

  it("公开详情不返回作者 email / role 等内部身份字段", async () => {
    const created = await prisma.post.create({
      data: {
        slug: pubSlug,
        title: "公开详情",
        content: "body",
        status: "PUBLISHED",
        publishedAt: new Date(),
        authorId: ids.userId!,
      },
      select: { id: true },
    });
    pubId = created.id;

    const detail = await getPublicPostBySlug(pubSlug);
    expect(detail).not.toBeNull();
    expect(detail?.author.name).toBe("集成测试作者");
    const authorKeys = Object.keys(detail?.author ?? {});
    expect(authorKeys).not.toContain("email");
    expect(authorKeys).not.toContain("role");
    expect(JSON.stringify(detail)).not.toContain(`${suffix}@example.com`);
  });

  it("公开查询看不到草稿，后台查询可以看到（includeDrafts 开关已移除）", async () => {
    const draftSlug = `${suffix}-draft-sep`;
    const draftInput = validate(createPostInputSchema, {
      slug: draftSlug,
      title: "草稿隔离",
      content: "body",
      status: "DRAFT",
    });
    expect(draftInput.ok).toBe(true);
    if (!draftInput.ok) return;
    await createPost(draftInput.data, ids.userId!);
    expect(await getPublicPostBySlug(draftSlug)).toBeNull();
    const admin = await getAdminPostBySlug(draftSlug);
    expect(admin?.status).toBe("DRAFT");
    expect(admin?.author.email).toBe(`${suffix}@example.com`);
  });

  it("重复发布幂等，不重置 publishedAt", async () => {
    const first = await publishPost(pubId);
    const second = await publishPost(pubId);
    expect(first.status).toBe("PUBLISHED");
    expect(second.publishedAt?.getTime()).toBe(first.publishedAt?.getTime());
  });

  it("归档后重新发布保留首发时间", async () => {
    const before = await prisma.post.findUniqueOrThrow({ where: { id: pubId }, select: { publishedAt: true } });
    const archived = await archivePost(pubId);
    expect(archived.status).toBe("ARCHIVED");
    const republished = await publishPost(pubId);
    expect(republished.status).toBe("PUBLISHED");
    expect(republished.publishedAt?.getTime()).toBe(before.publishedAt?.getTime());
  });

  it("DRAFT 直接归档被拒绝（状态转换规则显式）", async () => {
    const draftSlug = `${suffix}-draft-archive`;
    const draftInput = validate(createPostInputSchema, {
      slug: draftSlug,
      title: "草稿归档",
      content: "body",
      status: "DRAFT",
    });
    expect(draftInput.ok).toBe(true);
    if (!draftInput.ok) return;
    const draft = await createPost(draftInput.data, ids.userId!);
    await expect(archivePost(draft.id)).rejects.toMatchObject({ name: "PostTransitionError" });
  });

  it("分页排序含唯一兜底字段（同时间戳不丢不重）", async () => {
    const sameTime = new Date();
    await prisma.post.deleteMany({ where: { authorId: ids.userId!, slug: { startsWith: `${suffix}-same-` } } });
    for (let i = 0; i < 6; i += 1) {
      await prisma.post.create({
        data: {
          slug: `${suffix}-same-${i}`,
          title: `同时间 ${i}`,
          content: "body",
          status: "PUBLISHED",
          publishedAt: sameTime,
          authorId: ids.userId!,
        },
      });
    }
    const page1 = await listPublishedPosts({ page: 1, pageSize: 5 } as { page: number; pageSize: number });
    const page2 = await listPublishedPosts({ page: 2, pageSize: 5 } as { page: number; pageSize: number });
    const seen = new Set<string>();
    for (const item of [...page1.items, ...page2.items]) {
      expect(seen.has(item.id)).toBe(false);
      seen.add(item.id);
    }
  });
});

describe("就绪检查", () => {
  it("错误凭据下 /api/readyz 返回 503 且不泄露细节", async () => {
    const badUrl = new URL(RAW_URL);
    badUrl.password = "definitely-wrong-password";

    const original = process.env.DATABASE_URL;
    process.env.DATABASE_URL = badUrl.toString();
    // 清掉已缓存的 client，强制按错误凭据重新初始化
    delete (globalThis as { __synapseaiPrisma?: unknown }).__synapseaiPrisma;
    vi.resetModules();

    try {
      const { GET } = await import("@/app/api/readyz/route");
      const res = await GET();
      const body = (await res.json()) as { status: string };
      expect(res.status).toBe(503);
      expect(body.status).toBe("degraded");
      expect(JSON.stringify(body)).not.toContain("postgresql://");
    } finally {
      process.env.DATABASE_URL = original;
      delete (globalThis as { __synapseaiPrisma?: unknown }).__synapseaiPrisma;
      vi.resetModules();
    }
  });
});
