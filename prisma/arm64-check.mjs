/**
 * ARM64 容器内数据库运行检查（P1-03）
 *
 * 为什么不复用 prisma/smoke.ts：
 *   smoke.ts 需要 tsx/esbuild 转译，而 esbuild 是平台相关的原生二进制。镜像在
 *   BUILDPLATFORM(amd64) 安装依赖，ARM64 容器内只有 @esbuild/linux-x64，
 *   直接运行会报 "You installed esbuild for another platform"。这正是 R02 关注
 *   的原生依赖问题，因此 ARM64 侧的检查改用纯 JS 的 pg 驱动执行 SQL，避免引入
 *   任何平台相关二进制；Prisma Client 的完整行为仍由 amd64 集成测试覆盖。
 *
 * 检查项：连接、SELECT 1、十四张核心表、多表事务提交、事务回滚、唯一约束、外键约束、
 * 习题与章节复合外键（跨课程关联必须被拒绝）。
 * 任一失败以非 0 退出，供 CI 判定。
 */
import pg from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("FAIL 未设置 DATABASE_URL");
  process.exit(1);
}

const failures = [];
let passed = 0;

function pass(name, detail = "") {
  passed += 1;
  console.log(`PASS ${name}${detail ? ` :: ${detail}` : ""}`);
}

function fail(name, error) {
  failures.push(name);
  console.log(`FAIL ${name} :: ${error instanceof Error ? error.message : String(error)}`);
}

async function expectReject(name, sql, params = []) {
  try {
    await client.query(sql, params);
    fail(name, "预期被拒绝，但执行成功");
  } catch (error) {
    pass(name, error.code ?? "rejected");
  }
}

const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });

const LEARNING_IDS = {
  courseA: "00000000-0000-4000-8000-0000000a0001",
  courseB: "00000000-0000-4000-8000-0000000a0002",
  sectionA: "00000000-0000-4000-8000-0000000b0001",
  sectionB: "00000000-0000-4000-8000-0000000b0002",
  lessonA: "00000000-0000-4000-8000-0000000c0001",
  lessonB: "00000000-0000-4000-8000-0000000c0002",
  exerciseA: "00000000-0000-4000-8000-0000000d0001",
  exerciseB: "00000000-0000-4000-8000-0000000d0002",
};

async function cleanupLearningCheck() {
  await client.query("DELETE FROM lesson_exercises WHERE course_id = ANY($1::uuid[])", [
    [LEARNING_IDS.courseA, LEARNING_IDS.courseB],
  ]);
  await client.query("DELETE FROM exercises WHERE id = ANY($1::uuid[])", [
    [LEARNING_IDS.exerciseA, LEARNING_IDS.exerciseB],
  ]);
  await client.query("DELETE FROM lessons WHERE course_id = ANY($1::uuid[])", [
    [LEARNING_IDS.courseA, LEARNING_IDS.courseB],
  ]);
  await client.query("DELETE FROM course_sections WHERE course_id = ANY($1::uuid[])", [
    [LEARNING_IDS.courseA, LEARNING_IDS.courseB],
  ]);
  await client.query("DELETE FROM courses WHERE id = ANY($1::uuid[])", [
    [LEARNING_IDS.courseA, LEARNING_IDS.courseB],
  ]);
}

const publishedContent = [
  "## ARM64 安全渲染样本",
  "",
  "<script>alert('arm64-xss')</script>",
  "",
  "<img src=x onerror=\"window.__arm64Xss=1\">",
  "",
  "```mermaid",
  "graph TD",
  "  A[开始] --> B[结束]",
  "```",
  "",
  "$$E=mc^2$$",
  "",
  "```ts",
  "const answer: number = 42;",
  "```",
].join("\n");

try {
  await client.connect();
  pass("数据库连接");

  // 允许重复执行：清理上一次运行残留（包括未完成的发布样本）。
  await client.query("DELETE FROM posts WHERE slug LIKE 'arm64-check-%'");
  await client.query("DELETE FROM categories WHERE slug = 'arm64-check-cat'");
  await client.query("DELETE FROM tags WHERE slug = 'arm64-check-tag'");
  await client.query("DELETE FROM users WHERE email = 'arm64-check@example.com'");
  await cleanupLearningCheck();

  const one = await client.query("SELECT 1 AS one");
  pass("SELECT 1", `one=${one.rows[0].one}`);

  const tables = await client.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
  );
  const names = tables.rows.map((row) => row.table_name);
  const expected = [
    "users",
    "sessions",
    "posts",
    "categories",
    "tags",
    "post_tags",
    "audit_logs",
    "login_attempts",
    "courses",
    "course_sections",
    "lessons",
    "exercises",
    "exercise_choices",
    "lesson_exercises",
  ];
  const missing = expected.filter((table) => !names.includes(table));
  if (missing.length === 0) {
    pass("十四张核心表", expected.join(","));
  } else {
    fail("十四张核心表", `缺少 ${missing.join(",")}`);
  }

  // 多表事务提交
  await client.query("BEGIN");
  const user = await client.query(
    `INSERT INTO users (id, email, name, role, status, created_at, updated_at)
     VALUES (gen_random_uuid(), 'arm64-check@example.com', 'arm64 检查', 'AUTHOR', 'ACTIVE', now(), now())
     RETURNING id`,
  );
  const category = await client.query(
    `INSERT INTO categories (id, slug, name, sort_order, created_at, updated_at)
     VALUES (gen_random_uuid(), 'arm64-check-cat', 'arm64 分类', 0, now(), now())
     RETURNING id`,
  );
  const tag = await client.query(
    `INSERT INTO tags (id, slug, name, created_at, updated_at)
     VALUES (gen_random_uuid(), 'arm64-check-tag', 'arm64 标签', now(), now())
     RETURNING id`,
  );
  const post = await client.query(
    `INSERT INTO posts (id, slug, title, content, status, author_id, category_id, created_at, updated_at)
     VALUES (gen_random_uuid(), 'arm64-check-post', 'arm64 文章', 'body', 'DRAFT', $1, $2, now(), now())
     RETURNING id`,
    [user.rows[0].id, category.rows[0].id],
  );
  await client.query("INSERT INTO post_tags (post_id, tag_id) VALUES ($1, $2)", [
    post.rows[0].id,
    tag.rows[0].id,
  ]);
  await client.query("COMMIT");
  const committed = await client.query("SELECT count(*)::int AS n FROM post_tags WHERE post_id = $1", [
    post.rows[0].id,
  ]);
  if (committed.rows[0].n === 1) {
    pass("多表事务提交", "post_tags=1");
  } else {
    fail("多表事务提交", `post_tags=${committed.rows[0].n}`);
  }

  // 保留一篇 PUBLISHED 样本，供同一 job 的应用容器请求完整 Markdown 页面。
  const published = await client.query(
    `INSERT INTO posts (id, slug, title, summary, content, status, author_id, category_id, published_at, created_at, updated_at)
     VALUES (gen_random_uuid(), 'arm64-check-published', 'ARM64 完整 Markdown 样本',
             '公式、代码高亮、Mermaid 与危险 HTML 的 ARM64 真实页面验证。', $1,
             'PUBLISHED', $2, $3, (now() AT TIME ZONE 'UTC'), now(), now())
     RETURNING id`,
    [publishedContent, user.rows[0].id, category.rows[0].id],
  );
  pass("发布样本写入", `id=${published.rows[0].id}`);

  // 课程、章节、习题与复合外键：ARM64 容器内验证 0004 新表可写，跨课程关联必须被数据库拒绝。
  await client.query(
    `INSERT INTO courses (id, slug, title, description, difficulty, status, sort_order, version, created_at, updated_at)
     VALUES ($1, 'arm64-check-course-a', 'ARM64 课程 A', '', 'BEGINNER', 'DRAFT', 0, 1, now(), now())`,
    [LEARNING_IDS.courseA],
  );
  await client.query(
    `INSERT INTO courses (id, slug, title, description, difficulty, status, sort_order, version, created_at, updated_at)
     VALUES ($1, 'arm64-check-course-b', 'ARM64 课程 B', '', 'BEGINNER', 'DRAFT', 1, 1, now(), now())`,
    [LEARNING_IDS.courseB],
  );
  await client.query(
    `INSERT INTO course_sections (id, course_id, title, sort_order, version, created_at, updated_at)
     VALUES ($1, $2, 'ARM64 分组 A', 0, 1, now(), now()),
            ($3, $4, 'ARM64 分组 B', 0, 1, now(), now())`,
    [LEARNING_IDS.sectionA, LEARNING_IDS.courseA, LEARNING_IDS.sectionB, LEARNING_IDS.courseB],
  );
  await client.query(
    `INSERT INTO lessons (id, course_id, section_id, slug, title, content, estimated_minutes, sort_order, status, version, created_at, updated_at)
     VALUES ($1, $2, $3, 'arm64-check-lesson-a', 'ARM64 章节 A', '', 1, 0, 'DRAFT', 1, now(), now()),
            ($4, $5, $6, 'arm64-check-lesson-b', 'ARM64 章节 B', '', 1, 0, 'DRAFT', 1, now(), now())`,
    [
      LEARNING_IDS.lessonA,
      LEARNING_IDS.courseA,
      LEARNING_IDS.sectionA,
      LEARNING_IDS.lessonB,
      LEARNING_IDS.courseB,
      LEARNING_IDS.sectionB,
    ],
  );
  await client.query(
    `INSERT INTO exercises (id, type, prompt, explanation, status, version, created_at, updated_at)
     VALUES ($1, 'SINGLE_CHOICE', 'ARM64 习题 A', '', 'DRAFT', 1, now(), now()),
            ($2, 'TRUE_FALSE', 'ARM64 习题 B', '', 'DRAFT', 1, now(), now())`,
    [LEARNING_IDS.exerciseA, LEARNING_IDS.exerciseB],
  );
  await client.query(
    `INSERT INTO exercise_choices (id, exercise_id, content, is_correct, sort_order)
     VALUES (gen_random_uuid(), $1, '正确选项', true, 0),
            (gen_random_uuid(), $1, '干扰选项', false, 1)`,
    [LEARNING_IDS.exerciseA],
  );
  await client.query(
    `INSERT INTO lesson_exercises (id, course_id, lesson_id, exercise_id, sort_order, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3, 0, now(), now())`,
    [LEARNING_IDS.courseA, LEARNING_IDS.lessonA, LEARNING_IDS.exerciseA],
  );
  const linked = await client.query("SELECT count(*)::int AS n FROM lesson_exercises WHERE exercise_id = $1", [
    LEARNING_IDS.exerciseA,
  ]);
  if (linked.rows[0].n === 1) {
    pass("课程章节习题关联写入", "lesson_exercises=1");
  } else {
    fail("课程章节习题关联写入", `lesson_exercises=${linked.rows[0].n}`);
  }
  await expectReject(
    "习题跨课程关联被复合外键拒绝",
    `INSERT INTO lesson_exercises (id, course_id, lesson_id, exercise_id, sort_order, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3, 1, now(), now())`,
    [LEARNING_IDS.courseB, LEARNING_IDS.lessonA, LEARNING_IDS.exerciseB],
  );

  // 事务回滚
  await client.query("BEGIN");
  await client.query(
    `INSERT INTO posts (id, slug, title, content, status, author_id, created_at, updated_at)
     VALUES (gen_random_uuid(), 'arm64-check-rollback', '回滚', 'body', 'DRAFT', $1, now(), now())`,
    [user.rows[0].id],
  );
  await client.query("ROLLBACK");
  const rolled = await client.query("SELECT count(*)::int AS n FROM posts WHERE slug = 'arm64-check-rollback'");
  if (rolled.rows[0].n === 0) {
    pass("事务异常回滚", "无残留");
  } else {
    fail("事务异常回滚", `残留 ${rolled.rows[0].n} 行`);
  }

  // 唯一约束：重复 slug
  await expectReject(
    "重复 slug 被拒绝",
    `INSERT INTO posts (id, slug, title, content, status, author_id, created_at, updated_at)
     VALUES (gen_random_uuid(), 'arm64-check-post', '重复', 'body', 'DRAFT', $1, now(), now())`,
    [user.rows[0].id],
  );

  // 唯一约束：重复 email
  await expectReject(
    "重复 email 被拒绝",
    `INSERT INTO users (id, email, role, status, created_at, updated_at)
     VALUES (gen_random_uuid(), 'arm64-check@example.com', 'READER', 'ACTIVE', now(), now())`,
  );

  // 外键约束：无效作者
  await expectReject(
    "无效作者外键被拒绝",
    `INSERT INTO posts (id, slug, title, content, status, author_id, created_at, updated_at)
     VALUES (gen_random_uuid(), 'arm64-check-fk', '外键', 'body', 'DRAFT',
             '00000000-0000-0000-0000-000000000000', now(), now())`,
  );

  // 业务约束：PUBLISHED 必须有 published_at
  await expectReject(
    "PUBLISHED 缺少 published_at 被拒绝",
    `INSERT INTO posts (id, slug, title, content, status, author_id, created_at, updated_at)
     VALUES (gen_random_uuid(), 'arm64-check-pub', '发布', 'body', 'PUBLISHED', $1, now(), now())`,
    [user.rows[0].id],
  );

  // 清理临时检查数据；PUBLISHED 样本保留给应用容器请求，CI 在页面验证后统一清理。
  await client.query("DELETE FROM post_tags WHERE post_id = $1", [post.rows[0].id]);
  await client.query("DELETE FROM posts WHERE author_id = $1 AND slug <> 'arm64-check-published'", [
    user.rows[0].id,
  ]);
  await cleanupLearningCheck();
  pass("清理检查数据", "保留 arm64-check-published");
} catch (error) {
  fail("检查流程异常", error);
} finally {
  await client.end().catch(() => {});
}

console.log(`平台：${process.platform}/${process.arch}，通过 ${passed} 项，失败 ${failures.length} 项`);
if (failures.length > 0) {
  process.exit(1);
}
