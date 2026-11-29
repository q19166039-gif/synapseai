/**
 * 数据库权限分离验证（R08 / R09）
 *
 * 以**应用账户**（synapseai_app）通过真实 Prisma Client 跑业务 CRUD，并验证
 * 越权操作全部被数据库拒绝：
 *   - 业务表 CRUD 可用、事务可用（含习题、选项、章节关联）
 *   - audit_logs 可追加、不可 UPDATE / DELETE / TRUNCATE
 *   - _prisma_migrations 不可读、不可写
 *   - 无 DDL 权限（CREATE TABLE 被拒）
 *
 * 需要 DATABASE_URL 指向应用账户；迁移账户的 DDL/迁移验证由 CI job 用 psql 完成。
 */
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("FAIL 未设置 DATABASE_URL（应用账户连接串）");
  process.exit(1);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString, max: 2, connectionTimeoutMillis: 5000 }),
});

const suffix = `rolescheck-${Date.now()}`;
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
async function expectDenied(name: string, fn: () => Promise<unknown>) {
  try {
    await fn();
    bad(name, "操作竟然成功，权限未被收敛");
  } catch (error) {
    const message = String((error as Error)?.message ?? error);
    if (/permission denied|must be owner|拒绝/.test(message)) ok(name, "permission denied");
    else bad(name, `非预期错误：${message.slice(0, 120)}`);
  }
}

async function main() {
  const user = await prisma.user.create({
    data: { email: `${suffix}@example.com`, name: "权限校验", role: "AUTHOR" },
    select: { id: true },
  });
  await prisma.user.update({ where: { id: user.id }, data: { name: "权限校验2" } });
  const post = await prisma.post.create({
    data: { slug: `${suffix}-post`, title: "权限校验", content: "body", authorId: user.id, status: "DRAFT" },
    select: { id: true },
  });
  const tag = await prisma.tag.create({ data: { slug: `${suffix}-tag`, name: "tag" }, select: { id: true } });
  await prisma.postTag.create({ data: { postId: post.id, tagId: tag.id } });
  const course = await prisma.course.create({
    data: {
      slug: `${suffix}-course`,
      title: "权限校验课程",
      summary: "role check",
      description: "role check",
    },
    select: { id: true },
  });
  const section = await prisma.courseSection.create({
    data: { courseId: course.id, title: "权限校验分组", sortOrder: 0 },
    select: { id: true },
  });
  const lesson = await prisma.lesson.create({
    data: {
      courseId: course.id,
      sectionId: section.id,
      slug: `${suffix}-lesson`,
      title: "权限校验章节",
      content: "body",
      sortOrder: 0,
    },
    select: { id: true },
  });
  const otherCourse = await prisma.course.create({
    data: {
      slug: `${suffix}-course-other`,
      title: "权限校验课程二",
      summary: "role check",
      description: "role check",
    },
    select: { id: true },
  });
  const otherSection = await prisma.courseSection.create({
    data: { courseId: otherCourse.id, title: "权限校验分组二", sortOrder: 0 },
    select: { id: true },
  });
  const exercise = await prisma.exercise.create({
    data: {
      type: "SINGLE_CHOICE",
      prompt: "权限校验单题",
      explanation: "role check",
      status: "DRAFT",
      version: 1,
      choices: {
        create: [
          { content: "A", isCorrect: true, sortOrder: 0 },
          { content: "B", isCorrect: false, sortOrder: 1 },
        ],
      },
    },
    select: { id: true },
  });
  await prisma.exercise.update({ where: { id: exercise.id }, data: { prompt: "权限校验单题（更新）" } });
  await prisma.exerciseChoice.updateMany({ where: { exerciseId: exercise.id }, data: { isCorrect: false } });
  const link = await prisma.lessonExercise.create({
    data: { courseId: course.id, lessonId: lesson.id, exerciseId: exercise.id, sortOrder: 0 },
    select: { id: true },
  });
  const counted = await prisma.post.count({ where: { authorId: user.id } });
  ok("业务表 CRUD（用户/文章/标签/关联/课程/分组/章节/习题/选项）", `posts=${counted} lessons=${lesson.id ? 1 : 0} links=${link.id ? 1 : 0}`);

  // 0005：学习进度/答题记录/错题权限
  const progress = await prisma.learningProgress.create({
    data: { userId: user.id, courseId: course.id, lessonId: lesson.id, lastViewedAt: new Date() },
    select: { id: true },
  });
  await prisma.learningProgress.update({
    where: { id: progress.id },
    data: { status: "COMPLETED", completedAt: new Date() },
  });
  const attempt = await prisma.exerciseAttempt.create({
    data: {
      userId: user.id,
      courseId: course.id,
      lessonId: lesson.id,
      exerciseId: exercise.id,
      exerciseVersion: 1,
      promptSnapshot: "权限校验快照",
      choicesSnapshot: [],
      submittedAnswer: { kind: "single", choice: { id: "A", content: "A", sortOrder: 0 } },
      correctAnswerSnapshot: { kind: "single", choice: { id: "A", content: "A", sortOrder: 0 } },
      correct: false,
      explanationSnapshot: "权限校验解析",
      idempotencyKey: `roles-check-${suffix}`,
      requestHash: "a".repeat(64),
      submittedAt: new Date(),
    },
    select: { id: true },
  });
  const wrong = await prisma.wrongAnswer.create({
    data: {
      userId: user.id,
      courseId: course.id,
      lessonId: lesson.id,
      exerciseId: exercise.id,
      wrongCount: 1,
      status: "PENDING",
      firstWrongAt: new Date(),
      lastWrongAt: new Date(),
      lastAttemptAt: new Date(),
      lastAttemptId: attempt.id,
    },
    select: { id: true },
  });
  await prisma.wrongAnswer.update({ where: { id: wrong.id }, data: { status: "CORRECTED", correctedAt: new Date() } });
  ok("学习进度/答题/错题可插入与更新（attempt 只允许 INSERT/SELECT）");

  await expectDenied("答题记录不可 UPDATE（历史快照不可变）", () =>
    prisma.exerciseAttempt.update({ where: { id: attempt.id }, data: { correct: true } }),
  );
  await expectDenied("答题记录不可 DELETE", () => prisma.exerciseAttempt.deleteMany({ where: { id: attempt.id } }));
  await expectDenied("学习进度不可 DELETE", () => prisma.learningProgress.deleteMany({ where: { id: progress.id } }));
  await expectDenied("错题记录不可 DELETE", () => prisma.wrongAnswer.deleteMany({ where: { id: wrong.id } }));

  // C01：应用账户直接尝试跨课程关联，必须由复合外键拒绝，不能依赖服务层。
  try {
    await prisma.lesson.create({
      data: {
        courseId: course.id,
        sectionId: otherSection.id,
        slug: `${suffix}-cross-course-lesson`,
        title: "跨课程章节（应被拒绝）",
        content: "body",
        sortOrder: 99,
      },
    });
    bad("跨课程章节关联被数据库拒绝", "写入竟然成功");
  } catch (error) {
    const message = String((error as Error)?.message ?? error);
    if (/P2003|foreign key|外键/.test(message)) ok("跨课程章节关联被数据库拒绝", "foreign key P2003");
    else bad("跨课程章节关联被数据库拒绝", `非预期错误：${message.slice(0, 160)}`);
  }

  // P2-04：应用账户直接尝试把习题关联到“课程 ID + 别课程章节 ID”，必须由复合外键拒绝。
  try {
    await prisma.lessonExercise.create({
      data: { courseId: otherCourse.id, lessonId: lesson.id, exerciseId: exercise.id, sortOrder: 99 },
    });
    bad("跨课程习题关联被数据库拒绝", "写入竟然成功");
  } catch (error) {
    const message = String((error as Error)?.message ?? error);
    if (/P2003|foreign key|外键/.test(message)) ok("跨课程习题关联被数据库拒绝", "foreign key P2003");
    else bad("跨课程习题关联被数据库拒绝", `非预期错误：${message.slice(0, 160)}`);
  }

  await prisma.$transaction(async (tx) => {
    await tx.post.update({ where: { id: post.id }, data: { title: "事务内更新" } });
  });
  ok("业务表事务可用");

  await prisma.auditLog.create({
    data: { actorId: user.id, action: "roles.check", resourceType: "post", resourceId: post.id },
    select: { id: true },
  });
  ok("审计表可追加");

  await expectDenied("审计表不可 UPDATE", () =>
    prisma.auditLog.updateMany({ where: { actorId: user.id }, data: { action: "tampered" } }),
  );
  await expectDenied("审计表不可 DELETE", () => prisma.auditLog.deleteMany({ where: { actorId: user.id } }));
  await expectDenied("审计表不可 TRUNCATE", () => prisma.$executeRawUnsafe("TRUNCATE TABLE audit_logs"));
  await expectDenied("迁移记录不可读", () => prisma.$queryRawUnsafe("SELECT count(*) FROM _prisma_migrations"));
  await expectDenied("无 DDL 权限", () => prisma.$executeRawUnsafe("CREATE TABLE should_not_exist(id int)"));

  await prisma.postTag.deleteMany({ where: { postId: post.id } });
  await prisma.post.delete({ where: { id: post.id } });
  await prisma.tag.delete({ where: { id: tag.id } });
  // 学习数据由用户删除的数据库级联清理；应用账户本身没有 DELETE 权限。
  await prisma.user.delete({ where: { id: user.id } });
  await prisma.lessonExercise.deleteMany({ where: { exerciseId: exercise.id } });
  await prisma.exerciseChoice.deleteMany({ where: { exerciseId: exercise.id } });
  await prisma.exercise.delete({ where: { id: exercise.id } });
  await prisma.lesson.delete({ where: { id: lesson.id } });
  await prisma.courseSection.delete({ where: { id: section.id } });
  await prisma.courseSection.delete({ where: { id: otherSection.id } });
  await prisma.course.delete({ where: { id: course.id } });
  await prisma.course.delete({ where: { id: otherCourse.id } });
  ok("清理检查数据（学习记录经用户级联清理）");
}

async function run() {
  try {
    await main();
  } catch (error) {
    bad("检查流程异常", error);
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
  console.log(`通过 ${passed} 项，失败 ${failures.length} 项`);
  if (failures.length > 0) process.exit(1);
}

void run();
