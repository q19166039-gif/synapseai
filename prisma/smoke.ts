/**
 * ARM64 容器内冒烟脚本（P1-03 / R02）
 *
 * 必须在真实目标架构（linux/arm64）容器内执行，覆盖：
 *   1. Prisma Client 初始化（Rust-free client + PrismaPg adapter）
 *   2. 数据库认证（错误凭据必须失败）
 *   3. SELECT 1
 *   4. 真实业务表读写（users / categories / posts / tags / post_tags）
 *   5. 多表事务提交与回滚
 *   6. 唯一约束 / 外键约束 / 业务 CHECK 约束拒绝非法写入
 *
 * 运行：DATABASE_URL=... pnpm db:smoke
 * 输出：逐步 PASS/FAIL，末尾汇总；任一失败退出码 1
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

function requireDatabaseUrl(): string {
  const value = process.env.DATABASE_URL;
  if (!value) {
    console.error("FAIL: 缺少 DATABASE_URL");
    process.exit(1);
  }
  return value;
}

const connectionString = requireDatabaseUrl();

const suffix = `smoke-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = `${suffix}@example.com`;
const categorySlug = `smoke-cat-${suffix}`;
const tagSlug = `smoke-tag-${suffix}`;
const postSlug = `smoke-post-${suffix}`;

let failures = 0;
function pass(step: string, detail = "") {
  console.log(`PASS: ${step}${detail ? ` (${detail})` : ""}`);
}
function fail(step: string, error: unknown) {
  failures += 1;
  const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
  console.error(`FAIL: ${step} -> ${message}`);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString, max: 2, connectionTimeoutMillis: 5000 }),
});

async function expectReject(step: string, fn: () => Promise<unknown>, expectedCode?: string) {
  try {
    await fn();
    fail(step, new Error("预期被拒绝，但写入成功"));
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (expectedCode && code !== expectedCode) {
      fail(`${step}（错误码 ${code ?? "无"}，预期 ${expectedCode}）`, error);
      return;
    }
    pass(step, code ? `code=${code}` : "");
  }
}

async function main() {
  console.log(`平台: ${process.platform}/${process.arch}`);

  try {
    await prisma.$queryRaw`SELECT 1`;
    pass("Prisma Client 初始化 + SELECT 1");
  } catch (error) {
    fail("Prisma Client 初始化 + SELECT 1", error);
    throw error;
  }

  // 错误凭据必须失败（不打印连接串）
  try {
    const badUrl = new URL(connectionString);
    badUrl.password = "definitely-wrong-password";
    const badClient = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: badUrl.toString(),
        max: 1,
        connectionTimeoutMillis: 5000,
      }),
    });
    await badClient.$queryRaw`SELECT 1`;
    fail("错误密码认证应失败", new Error("错误凭据竟然连接成功"));
    await badClient.$disconnect().catch(() => {});
  } catch {
    pass("错误密码认证被拒绝");
  }

  // 业务写入（事务内）
  let created: { userId: string; postId: string; categoryId: string; tagId: string } | null = null;
  try {
    created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { email, name: "Smoke Author", role: "AUTHOR" },
        select: { id: true },
      });
      const category = await tx.category.create({
        data: { slug: categorySlug, name: "Smoke Category" },
        select: { id: true },
      });
      const tag = await tx.tag.create({
        data: { slug: tagSlug, name: "Smoke Tag" },
        select: { id: true },
      });
      const post = await tx.post.create({
        data: {
          slug: postSlug,
          title: "Smoke Post",
          content: "# smoke\n\nbody",
          status: "PUBLISHED",
          publishedAt: new Date(),
          authorId: user.id,
          categoryId: category.id,
        },
        select: { id: true },
      });
      await tx.postTag.create({ data: { postId: post.id, tagId: tag.id } });
      return { userId: user.id, postId: post.id, categoryId: category.id, tagId: tag.id };
    });
    pass("多表事务提交（users/categories/tags/posts/post_tags）");
  } catch (error) {
    fail("多表事务提交", error);
  }

  if (created) {
    // 业务表查询（含关联）
    try {
      const post = await prisma.post.findUnique({
        where: { slug: postSlug },
        select: {
          id: true,
          status: true,
          author: { select: { email: true } },
          category: { select: { slug: true } },
          tags: { select: { tag: { select: { slug: true } } } },
        },
      });
      if (!post || post.author.email !== email || post.tags.length !== 1) {
        fail("业务表关联查询结果不一致", new Error(JSON.stringify(post)));
      } else {
        pass("业务表关联查询");
      }
    } catch (error) {
      fail("业务表关联查询", error);
    }

    // 事务回滚：抛错后必须无残留
    const rollbackSlug = `smoke-rollback-${suffix}`;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.post.create({
          data: {
            slug: rollbackSlug,
            title: "Rollback Me",
            content: "should not persist",
            status: "DRAFT",
            authorId: created!.userId,
          },
        });
        throw new Error("intentional rollback");
      });
      fail("事务回滚", new Error("事务未抛出预期错误"));
    } catch {
      const leftover = await prisma.post.count({ where: { slug: rollbackSlug } });
      if (leftover === 0) pass("事务异常回滚（无残留记录）");
      else fail("事务异常回滚", new Error(`残留 ${leftover} 条记录`));
    }

    // 唯一约束
    await expectReject(
      "重复 slug 被拒绝",
      () =>
        prisma.post.create({
          data: { slug: postSlug, title: "dup", content: "dup", status: "DRAFT", authorId: created!.userId },
        }),
      "P2002",
    );
    await expectReject(
      "重复文章-标签关联被拒绝",
      () => prisma.postTag.create({ data: { postId: created!.postId, tagId: created!.tagId } }),
      "P2002",
    );

    // 外键约束
    await expectReject(
      "无效作者外键被拒绝",
      () =>
        prisma.post.create({
          data: {
            slug: `smoke-fk-${suffix}`,
            title: "fk",
            content: "fk",
            status: "DRAFT",
            authorId: "00000000-0000-0000-0000-000000000000",
          },
        }),
      "P2003",
    );

    // 业务 CHECK 约束：PUBLISHED 缺 publishedAt
    await expectReject(
      "PUBLISHED 缺少 publishedAt 被数据库拒绝",
      () =>
        prisma.post.create({
          data: {
            slug: `smoke-check-${suffix}`,
            title: "check",
            content: "check",
            status: "PUBLISHED",
            authorId: created!.userId,
          },
        }),
    );

    // 分类删除保护：分类被引用时 RESTRICT
    await expectReject(
      "分类被文章引用时删除被拒绝",
      () => prisma.category.delete({ where: { id: created!.categoryId } }),
      "P2003",
    );

    // 数据持久化：重新查询
    const persisted = await prisma.post.count({ where: { slug: postSlug } });
    if (persisted === 1) pass("数据持久化（重新查询命中）");
    else fail("数据持久化", new Error(`命中 ${persisted} 条`));

    // 清理本次冒烟数据（只删自己创建的记录）
    await prisma.postTag.deleteMany({ where: { postId: created.postId } });
    await prisma.post.deleteMany({ where: { authorId: created.userId } });
    await prisma.category.deleteMany({ where: { slug: categorySlug } });
    await prisma.tag.deleteMany({ where: { slug: tagSlug } });
    await prisma.user.deleteMany({ where: { email } });
    pass("冒烟数据清理");
  }

  await prisma.$disconnect();
  if (failures > 0) {
    console.error(`\n冒烟失败：${failures} 项未通过`);
    process.exit(1);
  }
  console.log("\n冒烟全部通过");
}

main().catch(async (error) => {
  console.error("FAIL: 冒烟脚本异常终止");
  console.error(error instanceof Error ? error.message.split("\n")[0] : String(error));
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
