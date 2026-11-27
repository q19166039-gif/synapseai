/**
 * ARM64 容器内 Prisma 业务层验证（R15）
 *
 * 与 prisma/arm64-check.mjs（pg 驱动连通性/约束检查）互补：
 *   本脚本走完整的 Prisma Client + 业务访问层，验证 Prisma 7 的 Rust-free 客户端
 *   在 linux/arm64 上真实可用（不是用 pg 驱动"替代"）。
 *
 * 打包方式：镜像构建阶段用 esbuild 在 BUILDPLATFORM 上打成纯 JS（esbuild 只是构建期
 * 工具，不会进入运行镜像），容器内用 node 直接执行，不依赖 tsx/平台相关二进制。
 *
 * 覆盖：
 *   - 创建文章 + 标签关联（事务）
 *   - 公开列表只返回已发布文章、分页排序稳定
 *   - 草稿隔离（公开详情不可见）
 *   - 唯一约束（重复 slug）
 *   - 多表事务提交 / 事务回滚
 *   - 分类删除保护（RESTRICT）
 *   - 发布状态机：重复发布不重置 publishedAt、归档后重新发布保留首发时间
 *   - 公开详情不返回作者 email / role
 */
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  createPost,
  listPublishedPosts,
  getPublicPostBySlug,
  getAdminPostBySlug,
  publishPost,
  archivePost,
} from "../src/server/db/posts";
import { validate, createPostInputSchema, listPostsQuerySchema } from "../src/lib/validation";
import { hashPassword, verifyPassword } from "../src/server/auth/password";
import {
  createSessionRecord,
  resolveSessionRecord,
  revokeSessionByToken,
} from "../src/server/auth/session-store";
import { generateSessionToken } from "../src/server/auth/tokens";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("FAIL 未设置 DATABASE_URL");
  process.exit(1);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString,
    max: 3,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
  }),
});

const suffix = `arm64prisma-${Date.now()}`;
const failures: string[] = [];
let passed = 0;

function ok(name: string, detail = "") {
  passed += 1;
  console.log(`PASS ${name}${detail ? ` :: ${detail}` : ""}`);
}
function bad(name: string, error: unknown) {
  failures.push(name);
  console.log(`FAIL ${name} :: ${error instanceof Error ? error.message : String(error)}`);
}

async function main() {
  const user = await prisma.user.create({
    data: { email: `${suffix}@example.com`, name: "arm64 作者", role: "AUTHOR" },
    select: { id: true },
  });
  const category = await prisma.category.create({
    data: { slug: `${suffix}-cat`, name: "arm64 分类" },
    select: { id: true },
  });
  const tag = await prisma.tag.create({ data: { slug: `${suffix}-tag`, name: "arm64 标签" }, select: { id: true } });
  ok("基础数据准备");

  // 1) 创建文章 + 标签关联（业务访问层，事务内）
  const input = validate(createPostInputSchema, {
    slug: `${suffix}-post`,
    title: "arm64 文章",
    content: "正文",
    status: "DRAFT",
    categoryId: category.id,
    tagIds: [tag.id],
  });
  if (!input.ok) throw new Error("输入校验失败");
  const created = await createPost(input.data, user.id);
  const tags = await prisma.postTag.findMany({ where: { postId: created.id }, select: { tagId: true } });
  if (tags.length === 1) ok("创建文章及标签关联", `postId=${created.id}`);
  else bad("创建文章及标签关联", `标签数=${tags.length}`);

  // 2) 草稿隔离：公开列表 / 公开详情都看不到
  const query = validate(listPostsQuerySchema, { page: 1, pageSize: 10 });
  if (!query.ok) throw new Error("查询校验失败");
  const draftList = await listPublishedPosts(query.data);
  const draftDetail = await getPublicPostBySlug(`${suffix}-post`);
  if (draftList.items.every((item) => item.slug !== `${suffix}-post`) && draftDetail === null) {
    ok("草稿隔离（列表与详情均不可见）");
  } else {
    bad("草稿隔离", "草稿出现在公开查询结果中");
  }

  // 3) 发布 + 重复发布不重置 publishedAt
  const firstPublish = await publishPost(created.id);
  const secondPublish = await publishPost(created.id);
  if (
    firstPublish.publishedAt !== null &&
    secondPublish.publishedAt?.getTime() === firstPublish.publishedAt?.getTime()
  ) {
    ok("重复发布不重置 publishedAt", firstPublish.publishedAt.toISOString());
  } else {
    bad("重复发布不重置 publishedAt", "publishedAt 被改写");
  }

  // 4) 公开列表可见 + 公开详情字段收敛（无 email / role）
  const publishedList = await listPublishedPosts(query.data);
  const detail = await getPublicPostBySlug(`${suffix}-post`);
  if (publishedList.items.some((item) => item.slug === `${suffix}-post`)) ok("公开列表可查询已发布文章");
  else bad("公开列表可查询已发布文章", "未找到已发布文章");

  if (detail?.author && !("email" in detail.author) && !("role" in detail.author)) {
    ok("公开详情不返回作者 email/role", `author=${detail.author.name}`);
  } else {
    bad("公开详情不返回作者 email/role", "存在多余身份字段");
  }

  // 5) 后台详情可见草稿（与公开查询彻底分离）
  const adminView = await getAdminPostBySlug(`${suffix}-post`);
  if (adminView?.author.email === `${suffix}@example.com`) ok("后台详情可读内部字段");
  else bad("后台详情可读内部字段", "后台查询失败");

  // 6) 归档后重新发布保留首发时间
  const archived = await archivePost(created.id);
  const republished = await publishPost(created.id);
  if (
    archived.status === "ARCHIVED" &&
    republished.status === "PUBLISHED" &&
    republished.publishedAt?.getTime() === firstPublish.publishedAt?.getTime()
  ) {
    ok("归档后重新发布保留首发时间");
  } else {
    bad("归档后重新发布保留首发时间", "发布时间策略不符");
  }

  // 7) 唯一约束（重复 slug）
  try {
    await createPost({ ...input.data, tagIds: [] }, user.id);
    bad("重复 slug 被拒绝", "插入成功");
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2002") ok("重复 slug 被拒绝", code);
    else bad("重复 slug 被拒绝", `错误码 ${code ?? error}`);
  }

  // 8) 多表事务提交
  const commitPostId = await prisma.$transaction(async (tx) => {
    const post = await tx.post.create({
      data: {
        slug: `${suffix}-tx`,
        title: "事务提交",
        content: "body",
        status: "DRAFT",
        authorId: user.id,
        categoryId: category.id,
      },
      select: { id: true },
    });
    await tx.postTag.create({ data: { postId: post.id, tagId: tag.id } });
    await tx.auditLog.create({
      data: { actorId: user.id, action: "post.create", resourceType: "post", resourceId: post.id },
    });
    return post.id;
  });
  const txTags = await prisma.postTag.count({ where: { postId: commitPostId } });
  if (txTags === 1) ok("多表事务提交", `postTags=${txTags}`);
  else bad("多表事务提交", `postTags=${txTags}`);

  // 9) 事务回滚
  const rollbackSlug = `${suffix}-rb`;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.post.create({
        data: { slug: rollbackSlug, title: "回滚", content: "body", authorId: user.id, status: "DRAFT" },
      });
      throw new Error("intentional rollback");
    });
  } catch {
    // 预期
  }
  const rolled = await prisma.post.count({ where: { slug: rollbackSlug } });
  if (rolled === 0) ok("事务回滚无残留");
  else bad("事务回滚无残留", `残留 ${rolled}`);

  // 10) 分类删除保护（被文章引用）
  try {
    await prisma.category.delete({ where: { id: category.id } });
    bad("分类删除保护", "删除成功");
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2003") ok("分类删除保护", code);
    else bad("分类删除保护", `错误码 ${code ?? error}`);
  }

  // 11) 密码哈希与会话验证（P1-04R：ARM64 真实容器测量 p=3 实际耗时）
  try {
    const rssBefore = process.memoryUsage().rss;
    const started = performance.now();
    const stored = await hashPassword("Arm64-Pass-2026a");
    const hashedAt = performance.now();
    const correct = await verifyPassword("Arm64-Pass-2026a", stored);
    const verifiedAt = performance.now();
    const wrong = await verifyPassword("wrong-password", stored);
    const rssAfter = process.memoryUsage().rss;
    const hashMs = Math.round(hashedAt - started);
    const verifyMs = Math.round(verifiedAt - hashedAt);
    const rssDeltaMb = Math.round((rssAfter - rssBefore) / 1024 / 1024);
    if (correct && !wrong && stored.startsWith("scrypt$32768$8$3$")) {
      ok("ARM64 scrypt p=3 密码哈希与校验", `hash=${hashMs}ms verify=${verifyMs}ms rssΔ=${rssDeltaMb}MB`);
    } else {
      bad("ARM64 scrypt p=3 密码哈希与校验", `correct=${correct} wrong=${wrong} prefix=${stored.slice(0, 24)}`);
    }

    const token = generateSessionToken();
    await createSessionRecord(user.id, token);
    const record = await resolveSessionRecord(token);
    if (record?.user.id === user.id) ok("ARM64 会话创建与解析");
    else bad("ARM64 会话创建与解析", "会话未解析出用户");
    await revokeSessionByToken(token);
    const revoked = await resolveSessionRecord(token);
    if (revoked === null) ok("ARM64 会话撤销后拒绝");
    else bad("ARM64 会话撤销后拒绝", "撤销后仍可用");
  } catch (error) {
    bad("ARM64 认证检查异常", error);
  }

  // 清理
  await prisma.session.deleteMany({ where: { userId: user.id } });
  await prisma.postTag.deleteMany({ where: { post: { authorId: user.id } } });
  await prisma.post.deleteMany({ where: { authorId: user.id } });
  await prisma.auditLog.deleteMany({ where: { actorId: user.id } });
  await prisma.user.delete({ where: { id: user.id } });
  await prisma.category.delete({ where: { id: category.id } });
  await prisma.tag.delete({ where: { id: tag.id } });
  ok("清理检查数据");
}

async function run() {
  try {
    await main();
  } catch (error) {
    bad("检查流程异常", error);
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
  console.log(`平台：${process.platform}/${process.arch}，通过 ${passed} 项，失败 ${failures.length} 项`);
  if (failures.length > 0) process.exit(1);
}

// 不使用顶层 await：镜像内以 CommonJS 打包执行（esbuild 无法把含动态 require 的
// Prisma runtime 安全转成 ESM）
void run();
