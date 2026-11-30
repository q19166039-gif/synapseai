/**
 * P2-05～P2-06 个人学习闭环集成测试。
 * 真实 PostgreSQL：答题快照、幂等、版本冲突、错题、进度、导入器与回滚。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const RAW_URL = process.env.DATABASE_URL ?? "";
if (!RAW_URL) throw new Error("必须设置 DATABASE_URL");
if (!new URL(RAW_URL).pathname.toLowerCase().includes("test")) throw new Error("集成测试只允许连接 test 库");
if (process.env.INTEGRATION_TEST_DB !== "1") throw new Error("必须显式声明 INTEGRATION_TEST_DB=1");

const { getPrisma, disconnectPrisma } = await import("@/server/db/client");
const {
  createCourse,
  saveSection,
  createLesson,
  saveLesson,
  transitionCourse,
} = await import("@/server/courses/service");
const {
  createExercise,
  transitionExercise,
  addLessonExercise,
  updateExercise,
  judgeExercise,
} = await import("@/server/exercises/service");
const { submitAuthenticatedAttempt, listWrongAnswers, getAttemptStats } = await import("@/server/learning/attempts");
const {
  recordLessonView,
  completeLesson,
  getLessonProgressState,
  getCourseLessonProgressMap,
  getLessonCourseProgress,
  getPersonalDashboard,
} = await import("@/server/learning/progress");
const { importCourse, loadCourseManifest } = await import("@/server/content-import/course");

const prisma = getPrisma();
const suffix = `p2learn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const actor = { id: "", email: `${suffix}-admin@example.com` };
const dummyCsrf = "a".repeat(64);
const learners: string[] = [];
const courseIds: string[] = [];
const exerciseIds: string[] = [];
let courseId = "";
let courseSlug = "";
let sectionId = "";
let lessonId = "";
let lessonSlug = "";
let singleId = "";
let trueId = "";
let versionExerciseId = "";
let versionExerciseVersion = 0;
let singleVersion = 0;
let singleWrongChoice = "";
let singleRightChoice = "";

async function newLearner(label: string): Promise<string> {
  const user = await prisma.user.create({
    data: { email: `${suffix}-${label}@example.com`, name: label, role: "READER" },
    select: { id: true },
  });
  learners.push(user.id);
  return user.id;
}

async function createAndPublishExercise(input: Parameters<typeof createExercise>[0]) {
  const created = await createExercise(input, actor);
  exerciseIds.push(created.id);
  const published = await transitionExercise(
    { id: created.id, expectedVersion: created.version, operation: "publish" },
    actor,
  );
  await addLessonExercise({ courseId, lessonId, exerciseId: created.id }, actor);
  return published;
}

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email: actor.email, name: "学习闭环管理员", role: "ADMIN" },
    select: { id: true },
  });
  actor.id = user.id;

  const course = await createCourse(
    {
      title: `学习闭环 ${suffix}`,
      slug: `course-${suffix}`,
      summary: "个人学习闭环集成测试",
      description: "P2-05～P2-06",
      difficulty: "BEGINNER",
      sortOrder: 0,
    },
    actor,
  );
  courseId = course.id;
  courseSlug = course.slug;
  courseIds.push(course.id);

  const section = await saveSection({ courseId, title: "测试分组", summary: "分组" }, actor);
  sectionId = section.id;
  const lesson = await createLesson(
    {
      courseId,
      sectionId,
      title: "测试章节",
      slug: `lesson-${suffix}`,
      summary: "章节",
      estimatedMinutes: 10,
    },
    actor,
  );
  lessonId = lesson.id;
  lessonSlug = lesson.slug;
  await saveLesson(
    {
      id: lesson.id,
      courseId,
      sectionId,
      expectedVersion: lesson.version,
      title: lesson.title,
      slug: lesson.slug,
      summary: lesson.summary ?? "",
      content: "# 学习闭环\n\n这是测试正文。",
      learningObjectives: "- 目标",
      estimatedMinutes: 10,
      operation: "publish",
      csrfToken: dummyCsrf,
    },
    actor,
  );

  const single = await createAndPublishExercise({
    type: "SINGLE_CHOICE",
    prompt: "原始版本：正确选项是 A",
    explanation: "原始解析：A 正确。",
    choices: [
      { content: "选项 A", isCorrect: true },
      { content: "选项 B", isCorrect: false },
    ],
    fillAnswers: [],
  });
  singleId = single.id;
  singleVersion = single.version;
  const choices = await prisma.exerciseChoice.findMany({
    where: { exerciseId: singleId },
    orderBy: { sortOrder: "asc" },
    select: { id: true, content: true },
  });
  singleRightChoice = choices[0]!.id;
  singleWrongChoice = choices[1]!.id;

  const versioned = await createAndPublishExercise({
    type: "SINGLE_CHOICE",
    prompt: "版本基线：正确选项是 A",
    explanation: "版本基线解析：A 正确。",
    choices: [
      { content: "版本 A", isCorrect: true },
      { content: "版本 B", isCorrect: false },
    ],
    fillAnswers: [],
  });
  versionExerciseId = versioned.id;
  versionExerciseVersion = versioned.version;

  const trueFalse = await createAndPublishExercise({
    type: "TRUE_FALSE",
    prompt: "学习闭环判断题",
    explanation: "判断题解析",
    choices: [],
    answerBoolean: true,
    fillAnswers: [],
  });
  trueId = trueFalse.id;

  await createAndPublishExercise({
    type: "MULTIPLE_CHOICE",
    prompt: "多选测试题",
    explanation: "多选解析",
    choices: [
      { content: "多选 A", isCorrect: true },
      { content: "多选 B", isCorrect: true },
      { content: "多选 C", isCorrect: false },
    ],
    fillAnswers: [],
  });
  await createAndPublishExercise({
    type: "FILL_BLANK",
    prompt: "填空测试题",
    explanation: "填空解析",
    choices: [],
    fillAnswers: ["答案一", "answer-one"],
  });

  const courseRecord = await prisma.course.findUniqueOrThrow({ where: { id: courseId }, select: { version: true } });
  await transitionCourse({ id: courseId, expectedVersion: courseRecord.version, operation: "publish" }, actor);
});

afterAll(async () => {
  if (exerciseIds.length) {
    await prisma.learningProgress.deleteMany({ where: { userId: { in: learners } } });
    await prisma.wrongAnswer.deleteMany({ where: { userId: { in: learners } } });
    await prisma.exerciseAttempt.deleteMany({ where: { userId: { in: learners } } });
  }
  if (courseIds.length) {
    await prisma.lessonExercise.deleteMany({ where: { courseId: { in: courseIds } } });
    if (exerciseIds.length) {
      await prisma.exerciseChoice.deleteMany({ where: { exerciseId: { in: exerciseIds } } });
      await prisma.exercise.deleteMany({ where: { id: { in: exerciseIds } } });
    }
    await prisma.lesson.deleteMany({ where: { courseId: { in: courseIds } } });
    await prisma.courseSection.deleteMany({ where: { courseId: { in: courseIds } } });
    await prisma.course.deleteMany({ where: { id: { in: courseIds } } });
  }
  if (learners.length) await prisma.user.deleteMany({ where: { id: { in: learners } } });
  if (actor.id) await prisma.auditLog.deleteMany({ where: { actorId: actor.id } });
  if (actor.id) await prisma.user.deleteMany({ where: { id: actor.id } });
  await disconnectPrisma();
});

describe("匿名与登录答题隔离", () => {
  it("匿名即时判题不写答题记录", async () => {
    const before = await prisma.exerciseAttempt.count();
    const judged = await judgeExercise(singleId, {
      courseSlug,
      lessonSlug,
      expectedVersion: singleVersion,
      choiceId: singleRightChoice,
    });
    expect(judged.correct).toBe(true);
    expect(await prisma.exerciseAttempt.count()).toBe(before);
  });

  it("登录答题保存不可变快照、幂等键与错题", async () => {
    const learner = await newLearner("learner-a");

    const wrong = await submitAuthenticatedAttempt(learner, {
      exerciseId: singleId,
      courseSlug,
      lessonSlug,
      expectedVersion: singleVersion,
      idempotencyKey: randomUUID(),
      choiceId: singleWrongChoice,
    });
    expect(wrong.correct).toBe(false);
    const attempt = await prisma.exerciseAttempt.findUniqueOrThrow({
      where: { id: wrong.attemptId },
      select: { promptSnapshot: true, submittedAnswer: true, correctAnswerSnapshot: true, correct: true },
    });
    expect(attempt.promptSnapshot).toContain("原始版本");
    expect(attempt.correct).toBe(false);
    expect(JSON.stringify(attempt.correctAnswerSnapshot)).toContain("选项 A");

    const wrongRow = await prisma.wrongAnswer.findFirstOrThrow({ where: { userId: learner, exerciseId: singleId } });
    expect(wrongRow.status).toBe("PENDING");
    expect(wrongRow.wrongCount).toBe(1);

    const correct = await submitAuthenticatedAttempt(learner, {
      exerciseId: singleId,
      courseSlug,
      lessonSlug,
      expectedVersion: singleVersion,
      idempotencyKey: randomUUID(),
      choiceId: singleRightChoice,
    });
    expect(correct.correct).toBe(true);
    const corrected = await prisma.wrongAnswer.findUniqueOrThrow({ where: { id: wrongRow.id } });
    expect(corrected.status).toBe("CORRECTED");
    expect(corrected.wrongCount).toBe(1);
    // 答对不覆盖 lastAttemptId；错题本仍展示当次错误答案。
    expect(corrected.lastAttemptId).toBe(wrong.attemptId);
    const wrongList = await listWrongAnswers({ userId: learner });
    expect(wrongList).toHaveLength(1);
    expect(wrongList[0]?.lastAttempt?.submittedAnswer).toMatchObject({ kind: "single" });

    const stats = await getAttemptStats(learner);
    expect(stats.firstAttemptCount).toBe(1);
    expect(stats.firstCorrectCount).toBe(0);
    expect(stats.repeatAttemptCount).toBe(1);
    expect(stats.repeatCorrectCount).toBe(1);
    expect(stats.firstAccuracy).toBe(0);
    expect(stats.repeatAccuracy).toBe(1);
  });

  it("相同幂等键重试返回同一记录；不同答案复用幂等键被拒绝", async () => {
    const learner = await newLearner("learner-idem");
    const key = randomUUID();
    const input = {
      exerciseId: singleId,
      courseSlug,
      lessonSlug,
      expectedVersion: singleVersion,
      idempotencyKey: key,
      choiceId: singleWrongChoice,
    };
    const first = await submitAuthenticatedAttempt(learner, input);
    const replay = await submitAuthenticatedAttempt(learner, input);
    expect(replay.replayed).toBe(true);
    expect(replay.attemptId).toBe(first.attemptId);
    expect(await prisma.exerciseAttempt.count({ where: { userId: learner } })).toBe(1);
    await expect(
      submitAuthenticatedAttempt(learner, { ...input, choiceId: singleRightChoice }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });

  it("并发重复提交只产生一条记录", async () => {
    const learner = await newLearner("learner-concurrent");
    const key = randomUUID();
    const input = {
      exerciseId: trueId,
      courseSlug,
      lessonSlug,
      expectedVersion: 2,
      idempotencyKey: key,
      boolean: true,
    };
    const results = await Promise.all([
      submitAuthenticatedAttempt(learner, input),
      submitAuthenticatedAttempt(learner, input),
      submitAuthenticatedAttempt(learner, input),
    ]);
    expect(new Set(results.map((result) => result.attemptId)).size).toBe(1);
    expect(await prisma.exerciseAttempt.count({ where: { userId: learner } })).toBe(1);
  });

  it("并发相同幂等键的错误提交只产生一条记录并只累计一次错误", async () => {
    const learner = await newLearner("learner-idem-wrong");
    const key = randomUUID();
    const input = {
      exerciseId: singleId,
      courseSlug,
      lessonSlug,
      expectedVersion: singleVersion,
      idempotencyKey: key,
      choiceId: singleWrongChoice,
    };
    const results = await Promise.all([
      submitAuthenticatedAttempt(learner, input),
      submitAuthenticatedAttempt(learner, input),
      submitAuthenticatedAttempt(learner, input),
    ]);
    expect(new Set(results.map((result) => result.attemptId)).size).toBe(1);
    expect(await prisma.exerciseAttempt.count({ where: { userId: learner } })).toBe(1);
    const wrong = await prisma.wrongAnswer.findFirstOrThrow({ where: { userId: learner, exerciseId: singleId } });
    expect(wrong.wrongCount).toBe(1);
    expect(wrong.lastAttemptId).toBe(results[0]!.attemptId);
  });

  it("两个不同幂等键的错误提交串行累计，lastAttempt 指向最后一次错误", async () => {
    const learner = await newLearner("learner-concurrent-wrong");
    const base = {
      exerciseId: singleId,
      courseSlug,
      lessonSlug,
      expectedVersion: singleVersion,
      choiceId: singleWrongChoice,
    };
    const results = await Promise.all([
      submitAuthenticatedAttempt(learner, { ...base, idempotencyKey: randomUUID() }),
      submitAuthenticatedAttempt(learner, { ...base, idempotencyKey: randomUUID() }),
    ]);
    const attempts = await prisma.exerciseAttempt.findMany({
      where: { userId: learner },
      orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
      select: { id: true, submittedAt: true, correct: true },
    });
    expect(attempts).toHaveLength(2);
    const wrong = await prisma.wrongAnswer.findFirstOrThrow({ where: { userId: learner, exerciseId: singleId } });
    expect(wrong.status).toBe("PENDING");
    expect(wrong.wrongCount).toBe(2);
    expect(results.map((result) => result.attemptId)).toContain(wrong.lastAttemptId);
    expect(wrong.lastAttemptAt.getTime()).toBe(attempts[0]!.submittedAt.getTime());
  });

  it("正确与错误答案并发提交后，错题状态与最新答题结果一致", async () => {
    const learner = await newLearner("learner-concurrent-mixed");
    const base = {
      exerciseId: singleId,
      courseSlug,
      lessonSlug,
      expectedVersion: singleVersion,
    };
    const [wrong, correct] = await Promise.all([
      submitAuthenticatedAttempt(learner, { ...base, idempotencyKey: randomUUID(), choiceId: singleWrongChoice }),
      submitAuthenticatedAttempt(learner, { ...base, idempotencyKey: randomUUID(), choiceId: singleRightChoice }),
    ]);
    const attempts = await prisma.exerciseAttempt.findMany({
      where: { userId: learner },
      orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
      select: { id: true, submittedAt: true, correct: true },
    });
    const wrongRow = await prisma.wrongAnswer.findFirstOrThrow({ where: { userId: learner, exerciseId: singleId } });
    expect(wrongRow.wrongCount).toBe(1);
    expect(wrongRow.lastAttemptId).toBe(wrong.attemptId);
    expect(wrongRow.lastAttemptAt.getTime()).toBe(attempts[0]!.submittedAt.getTime());
    // 两条记录时间相同时，数据库串行顺序无法仅凭时间排序；至少要求状态与已存结果自洽。
    if (attempts[0]!.submittedAt.getTime() > attempts[1]!.submittedAt.getTime()) {
      expect(wrongRow.status).toBe(attempts[0]!.correct ? "CORRECTED" : "PENDING");
    }
    expect(correct.correct).toBe(true);
    if (wrongRow.status === "CORRECTED") expect(wrongRow.correctedAt).not.toBeNull();
  });

  it("跨用户学习数据隔离", async () => {
    const a = await newLearner("cross-a");
    const b = await newLearner("cross-b");
    await submitAuthenticatedAttempt(a, {
      exerciseId: singleId,
      courseSlug,
      lessonSlug,
      expectedVersion: singleVersion,
      idempotencyKey: randomUUID(),
      choiceId: singleWrongChoice,
    });
    expect(await prisma.exerciseAttempt.count({ where: { userId: b } })).toBe(0);
    expect(await listWrongAnswers({ userId: b })).toHaveLength(0);
    expect((await getAttemptStats(b)).totalAttempts).toBe(0);
  });
});

describe("题目版本、历史快照与归档", () => {
  it("改题后旧快照不变；旧题面版本提交冲突；新提交按新答案判定", async () => {
    const learner = await newLearner("learner-version");
    const beforeChoices = await prisma.exerciseChoice.findMany({
      where: { exerciseId: versionExerciseId },
      orderBy: { sortOrder: "asc" },
      select: { id: true },
    });
    const oldWrongChoice = beforeChoices[1]!.id;
    const old = await submitAuthenticatedAttempt(learner, {
      exerciseId: versionExerciseId,
      courseSlug,
      lessonSlug,
      expectedVersion: versionExerciseVersion,
      idempotencyKey: randomUUID(),
      choiceId: oldWrongChoice,
    });
    const oldRow = await prisma.exerciseAttempt.findUniqueOrThrow({ where: { id: old.attemptId } });
    expect(JSON.stringify(oldRow.correctAnswerSnapshot)).toContain("版本 A");

    const updated = await updateExercise(
      {
        id: versionExerciseId,
        expectedVersion: versionExerciseVersion,
        mode: "save",
        type: "SINGLE_CHOICE",
        prompt: "新版题面：正确选项改为 B",
        explanation: "新版解析：B 正确。",
        choices: [
          { content: "版本 A", isCorrect: false },
          { content: "版本 B", isCorrect: true },
        ],
        fillAnswers: [],
      },
      actor,
    );
    expect(updated.version).toBe(versionExerciseVersion + 1);
    const afterChoices = await prisma.exerciseChoice.findMany({
      where: { exerciseId: versionExerciseId },
      orderBy: { sortOrder: "asc" },
      select: { id: true },
    });

    const historical = await prisma.exerciseAttempt.findUniqueOrThrow({ where: { id: old.attemptId } });
    expect(historical.promptSnapshot).toContain("版本基线");
    expect(JSON.stringify(historical.correctAnswerSnapshot)).toContain("版本 A");
    expect(historical.correct).toBe(false);

    await expect(
      submitAuthenticatedAttempt(learner, {
        exerciseId: versionExerciseId,
        courseSlug,
        lessonSlug,
        expectedVersion: versionExerciseVersion,
        idempotencyKey: randomUUID(),
        choiceId: afterChoices[0]!.id,
      }),
    ).rejects.toMatchObject({ code: "VERSION_CONFLICT", currentVersion: versionExerciseVersion + 1 });

    const newAttempt = await submitAuthenticatedAttempt(learner, {
      exerciseId: versionExerciseId,
      courseSlug,
      lessonSlug,
      expectedVersion: versionExerciseVersion + 1,
      idempotencyKey: randomUUID(),
      choiceId: afterChoices[0]!.id,
    });
    expect(newAttempt.correct).toBe(false);
    const newRow = await prisma.exerciseAttempt.findUniqueOrThrow({ where: { id: newAttempt.attemptId } });
    expect(JSON.stringify(newRow.correctAnswerSnapshot)).toContain("版本 B");
    versionExerciseVersion += 1;
  });

  it("归档题目禁止继续提交，但历史记录与错题保留", async () => {
    const learner = await newLearner("learner-archive");
    const wrong = await submitAuthenticatedAttempt(learner, {
      exerciseId: trueId,
      courseSlug,
      lessonSlug,
      expectedVersion: 2,
      idempotencyKey: randomUUID(),
      boolean: false,
    });
    expect(wrong.correct).toBe(false);
    const archived = await transitionExercise({ id: trueId, expectedVersion: 2, operation: "archive" }, actor);
    expect(archived.status).toBe("ARCHIVED");
    await expect(
      submitAuthenticatedAttempt(learner, {
        exerciseId: trueId,
        courseSlug,
        lessonSlug,
        expectedVersion: archived.version,
        idempotencyKey: randomUUID(),
        boolean: true,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await prisma.exerciseAttempt.count({ where: { userId: learner } })).toBe(1);
    expect(await prisma.wrongAnswer.count({ where: { userId: learner } })).toBe(1);
  });
});

describe("学习进度", () => {
  it("阅读只记录学习中，显式完成才写入 COMPLETED，重复阅读不回退", async () => {
    const learner = await newLearner("learner-progress");
    const viewed = await recordLessonView(learner, courseSlug, lessonSlug);
    expect(viewed?.status).toBe("IN_PROGRESS");
    expect(await getLessonProgressState(learner, lessonId)).toMatchObject({ status: "IN_PROGRESS" });

    const completed = await completeLesson(learner, courseSlug, lessonSlug);
    expect(completed?.status).toBe("COMPLETED");
    const completedAt = completed?.completedAt;
    await recordLessonView(learner, courseSlug, lessonSlug);
    expect(await getLessonProgressState(learner, lessonId)).toMatchObject({ status: "COMPLETED" });

    const again = await completeLesson(learner, courseSlug, lessonSlug);
    expect(again?.completedAt?.getTime()).toBe(completedAt?.getTime());
  });

  it("并发完成章节只保留第一次 completedAt", async () => {
    const learner = await newLearner("learner-concurrent-complete");
    const results = await Promise.all(
      Array.from({ length: 6 }, () => completeLesson(learner, courseSlug, lessonSlug)),
    );
    expect(results.every((result) => result?.status === "COMPLETED")).toBe(true);
    const times = new Set(results.map((result) => result?.completedAt.getTime()));
    expect(times.size).toBe(1);
    const stored = await prisma.learningProgress.findUniqueOrThrow({
      where: { userId_lessonId: { userId: learner, lessonId } },
      select: { completedAt: true },
    });
    expect(stored.completedAt?.getTime()).toBe(Array.from(times)[0]);

    await new Promise((resolve) => setTimeout(resolve, 25));
    const later = await completeLesson(learner, courseSlug, lessonSlug);
    expect(later?.completedAt.getTime()).toBe(Array.from(times)[0]);
  });

  it("新增已发布章节后完成比例重算，历史完成记录保留", async () => {
    const learner = await newLearner("learner-course-progress");
    await completeLesson(learner, courseSlug, lessonSlug);
    const before = await getLessonCourseProgress(learner, courseId);
    expect(before).toMatchObject({ completedLessons: 1, totalLessons: 1, progress: 1 });

    const newLesson = await createLesson(
      {
        courseId,
        sectionId,
        title: "后加章节",
        slug: `added-${suffix}`,
        summary: "",
        estimatedMinutes: 5,
      },
      actor,
    );
    await saveLesson(
      {
        id: newLesson.id,
        courseId,
        sectionId,
        expectedVersion: newLesson.version,
        title: newLesson.title,
        slug: newLesson.slug,
        summary: "",
        content: "# 后加章节",
        learningObjectives: "- 后加目标",
        estimatedMinutes: 5,
        operation: "publish",
        csrfToken: dummyCsrf,
      },
      actor,
    );
    const after = await getLessonCourseProgress(learner, courseId);
    expect(after.completedLessons).toBe(1);
    expect(after.totalLessons).toBe(2);
    expect(after.progress).toBe(0.5);
    const map = await getCourseLessonProgressMap(learner, courseId, [lessonId, newLesson.id]);
    expect(map.get(lessonId)?.status).toBe("COMPLETED");
    expect(map.has(newLesson.id)).toBe(false);
  });

  it("个人中心区分首次/重复正确率，并返回继续学习与待复习数量", async () => {
    const learner = await newLearner("learner-dashboard");
    await recordLessonView(learner, courseSlug, lessonSlug);
    await submitAuthenticatedAttempt(learner, {
      exerciseId: singleId,
      courseSlug,
      lessonSlug,
      expectedVersion: singleVersion,
      idempotencyKey: randomUUID(),
      choiceId: singleRightChoice,
    });
    const dashboard = await getPersonalDashboard(learner);
    expect(dashboard.continueLearning?.lessonSlug).toBe(lessonSlug);
    expect(dashboard.stats.firstAttemptCount).toBe(1);
    expect(dashboard.stats.repeatAttemptCount).toBe(0);
    expect(dashboard.stats.pendingWrongAnswers).toBe(0);
    expect(dashboard.recentAttempts).toHaveLength(1);
    expect(dashboard.recentCourses[0]?.completedLessons).toBe(0);
  });
});

describe("错题历史归属约束", () => {
  it("数据库拒绝跨用户、跨章节、跨习题的 lastAttempt 关联", async () => {
    const a = await newLearner("ownership-a");
    const b = await newLearner("ownership-b");
    const c = await newLearner("ownership-c");
    const d = await newLearner("ownership-d");
    const attempt = await submitAuthenticatedAttempt(a, {
      exerciseId: singleId,
      courseSlug,
      lessonSlug,
      expectedVersion: singleVersion,
      idempotencyKey: randomUUID(),
      choiceId: singleWrongChoice,
    });
    const versioned = await prisma.exercise.findUniqueOrThrow({
      where: { id: versionExerciseId },
      select: { version: true, choices: { where: { isCorrect: true }, select: { id: true } } },
    });
    const crossExercise = await submitAuthenticatedAttempt(c, {
      exerciseId: versionExerciseId,
      courseSlug,
      lessonSlug,
      expectedVersion: versioned.version,
      idempotencyKey: randomUUID(),
      choiceId: versioned.choices[0]!.id,
    });
    const singleCorrect = await submitAuthenticatedAttempt(d, {
      exerciseId: singleId,
      courseSlug,
      lessonSlug,
      expectedVersion: singleVersion,
      idempotencyKey: randomUUID(),
      choiceId: singleRightChoice,
    });
    const now = new Date();
    const base = {
      courseId,
      wrongCount: 1,
      status: "PENDING" as const,
      firstWrongAt: now,
      lastWrongAt: now,
      lastAttemptAt: now,
    };

    // 跨用户：b 的错题聚合不能引用 a 的答题记录。
    await expect(
      prisma.wrongAnswer.create({
        data: { ...base, userId: b, lessonId, exerciseId: singleId, lastAttemptId: attempt.attemptId },
      }),
    ).rejects.toMatchObject({ code: "P2003" });

    // 跨习题：c 在另一道单选题上的答题记录不能作为本题错题的 lastAttempt。
    await expect(
      prisma.wrongAnswer.create({
        data: { ...base, userId: c, lessonId, exerciseId: singleId, lastAttemptId: crossExercise.attemptId },
      }),
    ).rejects.toMatchObject({ code: "P2003" });

    const otherLesson = await createLesson(
      {
        courseId,
        sectionId,
        title: "归属校验章节",
        slug: `ownership-${suffix}`,
        summary: "",
        estimatedMinutes: 5,
      },
      actor,
    );
    await saveLesson(
      {
        id: otherLesson.id,
        courseId,
        sectionId,
        expectedVersion: otherLesson.version,
        title: otherLesson.title,
        slug: otherLesson.slug,
        summary: "",
        content: "# 归属校验",
        learningObjectives: "- 目标",
        estimatedMinutes: 5,
        operation: "publish",
        csrfToken: dummyCsrf,
      },
      actor,
    );

    // 跨章节：d 在章节 1 的答题记录不能作为章节 2 错题的 lastAttempt。
    await expect(
      prisma.wrongAnswer.create({
        data: { ...base, userId: d, lessonId: otherLesson.id, exerciseId: singleId, lastAttemptId: singleCorrect.attemptId },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
  });
});

describe("课程导入器", () => {
  const sampleManifest = path.resolve("tests/fixtures/course-import/sample-v1/course.json");
  let tempDir = "";
  const importedCourseIds: string[] = [];
  let importedExerciseIds: string[] = [];

  beforeAll(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), "course-import-integration-"));
  });

  afterAll(async () => {
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
    if (importedCourseIds.length) {
      importedExerciseIds = (
        await prisma.lessonExercise.findMany({
          where: { courseId: { in: importedCourseIds } },
          select: { exerciseId: true },
        })
      ).map((row) => row.exerciseId);
      await prisma.lessonExercise.deleteMany({ where: { courseId: { in: importedCourseIds } } });
      await prisma.lesson.deleteMany({ where: { courseId: { in: importedCourseIds } } });
      await prisma.courseSection.deleteMany({ where: { courseId: { in: importedCourseIds } } });
      if (importedExerciseIds.length) {
        await prisma.exerciseChoice.deleteMany({ where: { exerciseId: { in: importedExerciseIds } } });
        await prisma.exercise.deleteMany({ where: { id: { in: importedExerciseIds } } });
      }
      await prisma.course.deleteMany({ where: { id: { in: importedCourseIds } } });
    }
  });

  it("dry-run 校验通过但零写入", async () => {
    const before = await prisma.course.count();
    const result = await importCourse({ manifestPath: sampleManifest, dryRun: true });
    expect(result.status).toBe("would-import");
    expect(await prisma.course.count()).toBe(before);
    expect(await prisma.lesson.count({ where: { slug: "sample-reading" } })).toBe(0);
  });

  it("正式导入创建草稿课程，重复执行零写入", async () => {
    const prepared = await loadCourseManifest({ manifestPath: sampleManifest });
    importedCourseIds.push(prepared.id);
    const result = await importCourse({ manifestPath: sampleManifest, dryRun: false });
    expect(result.status).toBe("imported");
    const course = await prisma.course.findUniqueOrThrow({ where: { id: prepared.id } });
    expect(course.status).toBe("DRAFT");
    expect(course.slug).toBe("sample-learning-loop");
    expect(await prisma.lesson.count({ where: { courseId: prepared.id } })).toBe(3);
    expect(await prisma.exercise.count()).toBeGreaterThanOrEqual(4);
    const lessons = await prisma.lesson.findMany({ where: { courseId: prepared.id }, select: { status: true } });
    expect(lessons.every((lesson) => lesson.status === "DRAFT")).toBe(true);

    const countBefore = await prisma.lesson.count({ where: { courseId: prepared.id } });
    const duplicate = await importCourse({ manifestPath: sampleManifest, dryRun: false });
    expect(duplicate.status).toBe("duplicate");
    expect(await prisma.lesson.count({ where: { courseId: prepared.id } })).toBe(countBefore);
  });

  async function copySamplePackage(label: string) {
    const dir = path.join(tempDir, label);
    await cp(path.dirname(sampleManifest), dir, { recursive: true });
    return { dir, manifest: path.join(dir, "course.json") };
  }

  it("Markdown 正文变化会被识别为 content-changed，且不覆盖数据库", async () => {
    const copied = await copySamplePackage("body-change");
    const bodyFile = path.join(copied.dir, "lessons", "02-choice.md");
    const before = await loadCourseManifest({ manifestPath: sampleManifest });
    const originalContent = await prisma.lesson.findUniqueOrThrow({
      where: { id: before.sections[1]!.lessons[0]!.id },
      select: { content: true },
    });
    await writeFile(bodyFile, `${await readFile(bodyFile, "utf8")}\n\n后台不可见的新增段落。`);

    const changed = await importCourse({ manifestPath: copied.manifest, dryRun: false });
    expect(changed.status).toBe("content-changed");
    expect(changed.packageHash).not.toBe(before.packageHash);
    const stored = await prisma.lesson.findUniqueOrThrow({
      where: { id: before.sections[1]!.lessons[0]!.id },
      select: { content: true },
    });
    expect(stored.content).toBe(originalContent.content);
    expect(await prisma.course.count({ where: { slug: "sample-learning-loop" } })).toBe(1);
  });

  it("题目答案变化会被识别为 content-changed，且不覆盖数据库", async () => {
    const copied = await copySamplePackage("answer-change");
    const manifest = JSON.parse(await readFile(copied.manifest, "utf8"));
    const exercise = manifest.course.sections
      .flatMap((section: { lessons: Array<{ exercises: Array<{ type: string; choices: Array<{ isCorrect: boolean }> }> }> }) => section.lessons)
      .flatMap((lesson: { exercises: Array<{ type: string; choices: Array<{ isCorrect: boolean }> }> }) => lesson.exercises)
      .find((item: { type: string; choices: Array<{ isCorrect: boolean }> }) => item.type === "SINGLE_CHOICE");
    expect(exercise).toBeTruthy();
    exercise.choices[0].isCorrect = true;
    exercise.choices[1].isCorrect = false;
    await writeFile(copied.manifest, JSON.stringify(manifest));

    const prepared = await loadCourseManifest({ manifestPath: copied.manifest });
    const storedExercise = prepared.sections
      .flatMap((section) => section.lessons)
      .flatMap((lesson) => lesson.exercises)
      .find((item) => item.type === "SINGLE_CHOICE")!;
    const original = await prisma.exercise.findUniqueOrThrow({
      where: { id: storedExercise.id },
      select: { answerData: true },
    });
    const changed = await importCourse({ manifestPath: copied.manifest, dryRun: false });
    expect(changed.status).toBe("content-changed");
    expect(await prisma.exercise.findUniqueOrThrow({ where: { id: storedExercise.id }, select: { answerData: true } }))
      .toEqual({ answerData: original.answerData });
  });

  it("数据库结构被增删时报告 INCONSISTENT，而不是内容变化", async () => {
    const prepared = await loadCourseManifest({ manifestPath: sampleManifest });
    const link = await prisma.lessonExercise.findFirstOrThrow({ where: { courseId: prepared.id } });
    await prisma.lessonExercise.delete({ where: { id: link.id } });
    try {
      await expect(importCourse({ manifestPath: sampleManifest, dryRun: false }))
        .rejects.toMatchObject({ code: "INCONSISTENT" });
    } finally {
      await prisma.lessonExercise.create({
        data: {
          id: link.id,
          courseId: link.courseId,
          lessonId: link.lessonId,
          exerciseId: link.exerciseId,
          sortOrder: link.sortOrder,
        },
      });
    }
  });

  it("相同 slug 被其他 contentId 占用时拒绝且不覆盖", async () => {
    const manifest = JSON.parse(await (await import("node:fs/promises")).readFile(sampleManifest, "utf8"));
    manifest.course.contentId = "sample:course:other";
    const file = path.join(tempDir, "conflict.json");
    await writeFile(file, JSON.stringify(manifest));
    await expect(importCourse({ manifestPath: file, contentRoot: path.dirname(sampleManifest), dryRun: false }))
      .rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("导入中途失败整体回滚，不留半成品", async () => {
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION p2_import_fail_exercise() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'forced exercise insert failure';
      END $$ LANGUAGE plpgsql;
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER p2_import_fail_exercise_trigger
      BEFORE INSERT ON exercises
      FOR EACH ROW EXECUTE FUNCTION p2_import_fail_exercise();
    `);
    const manifest = JSON.parse(await (await import("node:fs/promises")).readFile(sampleManifest, "utf8"));
    manifest.course.contentId = "sample:course:rollback";
    manifest.course.slug = "sample-learning-rollback";
    const file = path.join(tempDir, "rollback.json");
    await writeFile(file, JSON.stringify(manifest));
    try {
      await expect(importCourse({ manifestPath: file, contentRoot: path.dirname(sampleManifest), dryRun: false }))
        .rejects.toMatchObject({ code: "ROLLED_BACK" });
      expect(await prisma.course.count({ where: { slug: "sample-learning-rollback" } })).toBe(0);
      expect(await prisma.courseSection.count({ where: { course: { slug: "sample-learning-rollback" } } })).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS p2_import_fail_exercise_trigger ON exercises");
      await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS p2_import_fail_exercise()");
    }
  });
});
