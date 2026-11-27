/**
 * P1-05～P1-07 公开搜索/列表性能评估（仅隔离测试库）
 *
 * 用法：
 *   DATABASE_URL='postgresql://.../synapseai_test' pnpm exec tsx scripts/benchmark-public-search.ts
 *
 * 行为：
 * - 强制数据库名含 "test"，拒绝生产库
 * - 依次写入 1,000 / 10,000 篇公开文章（独立分类、标签、作者），
 *   运行 searchPublishedPosts / listPublishedPosts / 详情 / 分类 / 标签查询
 * - 每组 1 次预热 + 5 次计时，报告中位数、P95、最大值
 * - 每组结束后清理本次写入的数据，不污染 E2E 固定样本
 */
import { writeFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import {
  getPublicCategoryBySlug,
  getPublicPostBySlug,
  getPublicTagBySlug,
  listPublishedPosts,
  listPublicTags,
  searchPublishedPosts,
} from "../src/server/db/posts";

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("缺少 DATABASE_URL");
  process.exit(1);
}

const databaseName = new URL(DATABASE_URL).pathname.replace(/^\//, "");
if (!databaseName.includes("test")) {
  console.error(`拒绝执行：数据库名 "${databaseName}" 不含 test，性能评估只能写隔离测试库`);
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL }) });
const SUFFIX = `perf${Date.now()}`;
const TOKEN = `性能基准${SUFFIX}`;
const PREFIX = `perf-${SUFFIX}-`;
const CATEGORY_SLUG = `perf-category-${SUFFIX}`;
const TAG_SLUG = `perf-tag-${SUFFIX}`;
const RUNS = 5;

interface Stats {
  label: string;
  valid: boolean;
  total: number | null;
  samplesMs: number[];
  medianMs: number;
  p95Ms: number;
  maxMs: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index]!;
}

async function measure(label: string, fn: () => Promise<{ total: number | null; valid: boolean }>): Promise<Stats> {
  await fn(); // 预热，排除连接/计划缓存首次开销
  const samples: number[] = [];
  let total: number | null = null;
  let valid = true;
  for (let i = 0; i < RUNS; i += 1) {
    const start = performance.now();
    const result = await fn();
    samples.push(performance.now() - start);
    total = result.total;
    valid = valid && result.valid;
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const stats: Stats = {
    label,
    valid,
    total,
    samplesMs: samples.map((v) => Number(v.toFixed(2))),
    medianMs: Number(percentile(sorted, 50).toFixed(2)),
    p95Ms: Number(percentile(sorted, 95).toFixed(2)),
    maxMs: Number(sorted[sorted.length - 1]!.toFixed(2)),
  };
  console.log(
    `${label}: median=${stats.medianMs}ms p95=${stats.p95Ms}ms max=${stats.maxMs}ms total=${total ?? "-"} valid=${valid}`,
  );
  return stats;
}

async function cleanup(): Promise<void> {
  await prisma.$executeRaw`delete from post_tags where post_id in (select id from posts where slug like ${`${PREFIX}%`})`;
  await prisma.$executeRaw`delete from posts where slug like ${`${PREFIX}%`}`;
  await prisma.$executeRaw`delete from categories where slug = ${CATEGORY_SLUG}`;
  await prisma.$executeRaw`delete from tags where slug = ${TAG_SLUG}`;
  await prisma.$executeRaw`delete from users where email = ${`${SUFFIX}@example.test`}`;
}

async function seed(n: number): Promise<void> {
  const [author] = await prisma.$queryRaw<{ id: string }[]>`
    insert into users (id, email, name, role, status, created_at, updated_at)
    values (gen_random_uuid(), ${`${SUFFIX}@example.test`}, '性能评估作者', 'AUTHOR', 'ACTIVE', now(), now())
    returning id
  `;
  const [category] = await prisma.$queryRaw<{ id: string }[]>`
    insert into categories (id, slug, name, description, sort_order, created_at, updated_at)
    values (gen_random_uuid(), ${CATEGORY_SLUG}, '性能评估分类', '仅用于隔离测试库压测', 999, now(), now())
    returning id
  `;
  const [tag] = await prisma.$queryRaw<{ id: string }[]>`
    insert into tags (id, slug, name, created_at, updated_at)
    values (gen_random_uuid(), ${TAG_SLUG}, '性能评估标签', now(), now())
    returning id
  `;
  if (!author || !category || !tag) throw new Error("性能样本基础数据创建失败");

  await prisma.$executeRaw`
    insert into posts
      (id, slug, title, summary, content, status, category_id, author_id, is_pinned, published_at, created_at, updated_at)
    select
      gen_random_uuid(),
      ${PREFIX} || g,
      ${TOKEN} || ' 第 ' || g || ' 篇',
      '用于公开搜索性能评估的隔离样本，包含中文检索词。',
      repeat('这是一段用于性能评估的正文，包含中文检索词与常规段落。', 20),
      'PUBLISHED',
      ${category.id}::uuid,
      ${author.id}::uuid,
      false,
      now() - interval '100 days' - (g || ' seconds')::interval,
      now() - interval '100 days' - (g || ' seconds')::interval,
      now() - interval '100 days' - (g || ' seconds')::interval
    from generate_series(1, ${n}::int) g
  `;

  await prisma.$executeRaw`
    insert into post_tags (post_id, tag_id)
    select p.id, ${tag.id}::uuid
    from posts p
    where p.slug like ${`${PREFIX}%`}
  `;

  await prisma.$executeRawUnsafe("analyze posts");
  await prisma.$executeRawUnsafe("analyze post_tags");
  await prisma.$executeRawUnsafe("analyze categories");
  await prisma.$executeRawUnsafe("analyze tags");
  console.log(`已写入 ${n} 篇公开样本（分类 ${CATEGORY_SLUG}），已更新统计信息`);
}

async function runBatch(n: number) {
  await cleanup();
  await seed(n);

  const stats: Stats[] = [];
  stats.push(
    await measure("search 第1页（标题命中，10条/页）", async () => {
      const result = await searchPublishedPosts({ query: TOKEN, page: 1, pageSize: 10 });
      return { total: result.total, valid: result.items.length === 10 && result.total === n };
    }),
  );
  stats.push(
    await measure("search 第50页（深分页，10条/页）", async () => {
      const page = Math.min(50, Math.floor(n / 10));
      const result = await searchPublishedPosts({ query: TOKEN, page, pageSize: 10 });
      return { total: result.total, valid: result.items.length === 10 && result.total === n };
    }),
  );
  stats.push(
    await measure("list 第1页（公开文章列表，10条/页）", async () => {
      const result = await listPublishedPosts({ page: 1, pageSize: 10 });
      return { total: result.total, valid: result.items.length === 10 };
    }),
  );
  stats.push(
    await measure("detail 公开文章详情", async () => {
      const result = await getPublicPostBySlug(`${PREFIX}1`);
      return { total: null, valid: Boolean(result) && result?.slug === `${PREFIX}1` };
    }),
  );
  stats.push(
    await measure("category 公开分类详情", async () => {
      const result = await getPublicCategoryBySlug(CATEGORY_SLUG);
      return { total: result?.count ?? null, valid: result?.count === n };
    }),
  );
  stats.push(
    await measure("tag 公开标签详情", async () => {
      const result = await getPublicTagBySlug(TAG_SLUG);
      return { total: result?.count ?? null, valid: result?.count === n };
    }),
  );
  stats.push(
    await measure("tags 公开标签列表", async () => {
      const result = await listPublicTags();
      const match = result.find((item) => item.slug === TAG_SLUG);
      return { total: match?.count ?? null, valid: match?.count === n };
    }),
  );

  return { posts: n, database: databaseName, stats };
}

async function main() {
  const startedAt = new Date().toISOString();
  const results = [];
  try {
    results.push(await runBatch(1000));
    results.push(await runBatch(10000));
  } finally {
    await cleanup();
    await prisma.$disconnect();
  }
  const report = {
    startedAt,
    finishedAt: new Date().toISOString(),
    runsPerQuery: RUNS,
    note: "仅隔离测试库；每组数据独立写入并在结束后清理。耗时包含 Prisma 查询与数据库执行。",
    results,
  };
  writeFileSync("docs/p1-05-07/perf-search.json", `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

main().catch(async (error) => {
  console.error(error);
  await cleanup().catch(() => undefined);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
