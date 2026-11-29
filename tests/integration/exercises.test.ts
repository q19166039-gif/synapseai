/**
 * P2-03～P2-04 习题与公开学习中心集成测试。
 *
 * 使用真实 PostgreSQL，覆盖：
 * 公开课程/章节隔离、草稿/归档隐藏、习题生命周期、发布校验、
 * 版本锁、自动保存隔离、章节关联/排序/复用、答案隔离与匿名判题。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ExerciseStatus, ExerciseType } from "@/generated/prisma/enums";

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
  getPublicCourseBySlug,
  getPublicLessonBySlug,
} = await import("@/server/courses/service");
const { listPublicCourses, getPublicLessonPage, listPublicCourseSitemap } = await import("@/server/learning/service");
const {
  createExercise,
  updateExercise,
  transitionExercise,
  addLessonExercise,
  removeLessonExercise,
  moveLessonExercise,
  listPublicExercisesForLesson,
  judgeExercise,
  getAdminExerciseDetail,
} = await import("@/server/exercises/service");

const prisma = getPrisma();
const suffix = `p2ex-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const actor = { id: "", email: `${suffix}@example.com` };
const dummyCsrf = "a".repeat(64);
const courseIds: string[] = [];
const exerciseIds: string[] = [];
let courseId = "";
let sectionId = "";
let lessonId = "";
let lessonSlug = "";

async function newExercise(overrides: Partial<Parameters<typeof createExercise>[0]> = {}) {
  const exercise = await createExercise(
    {
      type: ExerciseType.SINGLE_CHOICE,
      prompt: "以下哪一项是测试正确答案？",
      explanation: "解析：A 是正确选项。",
      choices: [
        { content: "选项 A", isCorrect: true },
        { content: "选项 B", isCorrect: false },
      ],
      fillAnswers: [],
      ...overrides,
    },
    actor,
  );
  exerciseIds.push(exercise.id);
  return exercise;
}

async function newLinkLesson(label: string) {
  const section = await saveSection({ courseId, title: `并发分组 ${label}`, summary: "" }, actor);
  return createLesson(
    {
      courseId,
      sectionId: section.id,
      title: `并发章节 ${label}`,
      slug: `${suffix}-${label}`,
      summary: "",
      estimatedMinutes: 10,
    },
    actor,
  );
}

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email: actor.email, name: "习题测试管理员", role: "ADMIN" },
    select: { id: true },
  });
  actor.id = user.id;

  const course = await createCourse(
    {
      title: `公开学习中心测试 ${suffix}`,
      slug: `${suffix}-course`,
      summary: "公开课程摘要",
      description: "公开课程介绍",
      difficulty: "BEGINNER",
      sortOrder: 0,
    },
    actor,
  );
  courseId = course.id;
  courseIds.push(course.id);

  const section = await saveSection({ courseId, title: "第一章", summary: "章节分组" }, actor);
  sectionId = section.id;

  const lesson = await createLesson(
    {
      courseId,
      sectionId,
      title: "公开章节",
      slug: `${suffix}-lesson`,
      summary: "公开章节摘要",
      estimatedMinutes: 20,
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
      content: "# 公开正文\n\n这是公开章节。",
      learningObjectives: "- 目标一\n- 目标二",
      estimatedMinutes: 20,
      operation: "publish",
      csrfToken: dummyCsrf,
    },
    actor,
  );
});

afterAll(async () => {
  if (exerciseIds.length) {
    await prisma.lessonExercise.deleteMany({ where: { exerciseId: { in: exerciseIds } } });
    await prisma.exerciseChoice.deleteMany({ where: { exerciseId: { in: exerciseIds } } });
    await prisma.exercise.deleteMany({ where: { id: { in: exerciseIds } } });
  }
  if (courseIds.length) {
    await prisma.lesson.deleteMany({ where: { courseId: { in: courseIds } } });
    await prisma.courseSection.deleteMany({ where: { courseId: { in: courseIds } } });
    await prisma.course.deleteMany({ where: { id: { in: courseIds } } });
  }
  if (actor.id) await prisma.auditLog.deleteMany({ where: { actorId: actor.id } });
  if (actor.id) await prisma.user.delete({ where: { id: actor.id } });
  await disconnectPrisma();
});

describe("公开课程与章节隔离", () => {
  it("草稿课程不进入公开学习中心，URL 直接访问返回空", async () => {
    expect(await getPublicCourseBySlug(`${suffix}-course`)).toBeNull();
    expect(await getPublicLessonBySlug(`${suffix}-course`, lessonSlug)).toBeNull();
    expect((await listPublicCourses()).some((course) => course.id === courseId)).toBe(false);
  });

  it("发布课程后公开目录只包含已发布章节，并计算真实数量和时长", async () => {
    const current = await prisma.course.findUniqueOrThrow({ where: { id: courseId } });
    await transitionCourse({ id: courseId, expectedVersion: current.version, operation: "publish" }, actor);
    const course = await getPublicCourseBySlug(`${suffix}-course`);
    expect(course).not.toBeNull();
    expect(course?.lessonCount).toBe(1);
    expect(course?.estimatedMinutes).toBe(20);
    expect(course?.sections).toHaveLength(1);
    expect(course?.sections[0]?.lessons[0]?.title).toBe("公开章节");
    const page = await getPublicLessonPage(`${suffix}-course`, lessonSlug);
    expect(page?.previous).toBeNull();
    expect(page?.lesson.content).toContain("# 公开正文");
  });

  it("草稿章节不会出现在公开目录，直接 URL 返回空", async () => {
    const draft = await createLesson(
      { courseId, sectionId, title: "草稿章节", slug: `${suffix}-draft-lesson`, summary: "", estimatedMinutes: 10 },
      actor,
    );
    const course = await getPublicCourseBySlug(`${suffix}-course`);
    expect(course?.sections[0]?.lessons.map((lesson) => lesson.slug)).not.toContain(draft.slug);
    expect(await getPublicLessonBySlug(`${suffix}-course`, draft.slug)).toBeNull();

    const sitemap = await listPublicCourseSitemap();
    expect(sitemap.some((item) => item.courseSlug === `${suffix}-course` && item.lessonSlug === lessonSlug)).toBe(true);
    expect(sitemap.some((item) => item.lessonSlug === `${suffix}-draft-lesson`)).toBe(false);
  });
});

describe("习题生命周期与发布校验", () => {
  it("草稿习题可创建，未关联/未发布时公开列表为空", async () => {
    const draft = await newExercise();
    expect(draft.status).toBe(ExerciseStatus.DRAFT);
    expect(await listPublicExercisesForLesson(`${suffix}-course`, lessonSlug)).toHaveLength(0);
    const detail = await getAdminExerciseDetail(draft.id);
    expect(detail?.choices).toHaveLength(2);
    expect(detail?.version).toBe(1);
  });

  it("单选题发布要求恰好一个正确选项", async () => {
    const invalid = await newExercise({
      choices: [
        { content: "A", isCorrect: true },
        { content: "B", isCorrect: true },
      ],
    });
    await expect(transitionExercise({ id: invalid.id, expectedVersion: 1, operation: "publish" }, actor)).rejects.toMatchObject({
      code: "VALIDATION",
    });

    const valid = await newExercise();
    const published = await transitionExercise({ id: valid.id, expectedVersion: 1, operation: "publish" }, actor);
    expect(published.status).toBe(ExerciseStatus.PUBLISHED);
  });

  it("多选题发布要求至少两个正确选项，并允许显式保存后重新发布", async () => {
    const multi = await newExercise({
      type: ExerciseType.MULTIPLE_CHOICE,
      choices: [
        { content: "A", isCorrect: true },
        { content: "B", isCorrect: false },
        { content: "C", isCorrect: false },
      ],
    });
    await expect(transitionExercise({ id: multi.id, expectedVersion: 1, operation: "publish" }, actor)).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await updateExercise(
      {
        id: multi.id,
        type: ExerciseType.MULTIPLE_CHOICE,
        prompt: "多选题",
        explanation: "",
        choices: [
          { content: "A", isCorrect: true },
          { content: "B", isCorrect: true },
          { content: "C", isCorrect: false },
        ],
        fillAnswers: [],
        expectedVersion: 1,
        mode: "save",
      },
      actor,
    );
    const published = await transitionExercise({ id: multi.id, expectedVersion: 2, operation: "publish" }, actor);
    expect(published.status).toBe(ExerciseStatus.PUBLISHED);
  });

  it("判断题要求合法布尔答案；填空题至少一个规范化答案", async () => {
    const tf = await newExercise({
      type: ExerciseType.TRUE_FALSE,
      answerBoolean: true,
      choices: [],
    });
    await transitionExercise({ id: tf.id, expectedVersion: 1, operation: "publish" }, actor);

    const fill = await newExercise({
      type: ExerciseType.FILL_BLANK,
      fillAnswers: [" API ", "api"],
      choices: [],
    });
    await transitionExercise({ id: fill.id, expectedVersion: 1, operation: "publish" }, actor);
    const detail = await getAdminExerciseDetail(fill.id);
    expect((detail?.answerData as { answers?: string[] } | null)?.answers).toEqual(["api"]);
  });

  it("版本锁冲突、已发布自动保存拒绝、归档恢复状态机", async () => {
    const exercise = await newExercise();
    await expect(
      updateExercise(
        {
          id: exercise.id,
          type: ExerciseType.SINGLE_CHOICE,
          prompt: "冲突",
          explanation: "",
          choices: [
            { content: "A", isCorrect: true },
            { content: "B", isCorrect: false },
          ],
          fillAnswers: [],
          expectedVersion: 99,
          mode: "save",
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await transitionExercise({ id: exercise.id, expectedVersion: 1, operation: "publish" }, actor);
    await expect(
      updateExercise(
        {
          id: exercise.id,
          type: ExerciseType.SINGLE_CHOICE,
          prompt: "自动保存",
          explanation: "",
          choices: [
            { content: "A", isCorrect: true },
            { content: "B", isCorrect: false },
          ],
          fillAnswers: [],
          expectedVersion: 2,
          mode: "autosave",
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: "STATUS" });

    await transitionExercise({ id: exercise.id, expectedVersion: 2, operation: "archive" }, actor);
    await expect(transitionExercise({ id: exercise.id, expectedVersion: 3, operation: "publish" }, actor)).rejects.toMatchObject({
      code: "STATUS",
    });
    const restored = await transitionExercise({ id: exercise.id, expectedVersion: 3, operation: "restore" }, actor);
    expect(restored.status).toBe(ExerciseStatus.DRAFT);
  });
});

describe("习题选项 ID 稳定与归属", () => {
  it("修改选项文字、正确答案与顺序时，未删除选项保留原 UUID", async () => {
    const exercise = await newExercise({
      choices: [
        { content: "选项 A", isCorrect: true },
        { content: "选项 B", isCorrect: false },
        { content: "选项 C", isCorrect: false },
      ],
    });
    const before = await getAdminExerciseDetail(exercise.id);
    const originalIds = before!.choices.map((choice) => choice.id);

    await updateExercise(
      {
        id: exercise.id,
        type: ExerciseType.SINGLE_CHOICE,
        prompt: "选项 ID 稳定测试",
        explanation: "修改文字、正确答案和顺序。",
        choices: [
          { id: originalIds[2], content: "选项 C 已改", isCorrect: false },
          { id: originalIds[1], content: "选项 B 已改", isCorrect: true },
          { id: originalIds[0], content: "选项 A 已改", isCorrect: false },
        ],
        fillAnswers: [],
        expectedVersion: 1,
        mode: "save",
      },
      actor,
    );

    const after = await getAdminExerciseDetail(exercise.id);
    expect(after!.version).toBe(2);
    expect(after!.choices.map((choice) => choice.id)).toEqual([originalIds[2], originalIds[1], originalIds[0]]);
    expect(after!.choices.map((choice) => choice.content)).toEqual(["选项 C 已改", "选项 B 已改", "选项 A 已改"]);
    expect(after!.choices.map((choice) => choice.isCorrect)).toEqual([false, true, false]);
    expect(new Set(after!.choices.map((choice) => choice.sortOrder))).toEqual(new Set([0, 1, 2]));
  });

  it("删除与新增只影响对应选项：删除项消失，新增项获得新 UUID", async () => {
    const exercise = await newExercise({
      choices: [
        { content: "保留项 B", isCorrect: true },
        { content: "删除项 A", isCorrect: false },
        { content: "删除项 C", isCorrect: false },
      ],
    });
    const before = await getAdminExerciseDetail(exercise.id);
    const kept = before!.choices.find((choice) => choice.content === "保留项 B")!;
    const removedIds = before!.choices.filter((choice) => choice.id !== kept.id).map((choice) => choice.id);

    await updateExercise(
      {
        id: exercise.id,
        type: ExerciseType.SINGLE_CHOICE,
        prompt: "删除与新增测试",
        explanation: "",
        choices: [
          { id: kept.id, content: "保留项 B 已改", isCorrect: false },
          { content: "新增项 D", isCorrect: true },
        ],
        fillAnswers: [],
        expectedVersion: 1,
        mode: "save",
      },
      actor,
    );

    const after = await getAdminExerciseDetail(exercise.id);
    expect(after!.choices).toHaveLength(2);
    expect(after!.choices[0]!.id).toBe(kept.id);
    expect(after!.choices[0]!.content).toBe("保留项 B 已改");
    expect(after!.choices[1]!.id).not.toBe(kept.id);
    expect(after!.choices[1]!.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(after!.choices[1]!.content).toBe("新增项 D");
    expect(after!.choices.some((choice) => removedIds.includes(choice.id))).toBe(false);
    expect(new Set(after!.choices.map((choice) => choice.sortOrder))).toEqual(new Set([0, 1]));
  });

  it("拒绝跨题选项 ID，并回滚题干与选项修改", async () => {
    const target = await newExercise({ prompt: "目标题目" });
    const other = await newExercise({ prompt: "另一道题目" });
    const targetBefore = await getAdminExerciseDetail(target.id);
    const otherDetail = await getAdminExerciseDetail(other.id);
    const targetIds = targetBefore!.choices.map((choice) => choice.id);

    await expect(
      updateExercise(
        {
          id: target.id,
          type: ExerciseType.SINGLE_CHOICE,
          prompt: "不应写入的题干",
          explanation: "",
          choices: [
            { id: targetIds[0], content: "目标选项", isCorrect: true },
            { id: otherDetail!.choices[0]!.id, content: "跨题选项", isCorrect: false },
          ],
          fillAnswers: [],
          expectedVersion: 1,
          mode: "save",
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    const targetAfter = await getAdminExerciseDetail(target.id);
    expect(targetAfter!.version).toBe(1);
    expect(targetAfter!.prompt).toBe("目标题目");
    expect(targetAfter!.choices.map((choice) => choice.id)).toEqual(targetIds);
  });
});

describe("章节关联与公开答案隔离", () => {
  it("关联后公开题面不包含答案/解析字段，判题只返回本次结果", async () => {
    const exercise = await newExercise();
    await addLessonExercise({ courseId, lessonId, exerciseId: exercise.id }, actor);
    await transitionExercise({ id: exercise.id, expectedVersion: 1, operation: "publish" }, actor);

    const publicList = await listPublicExercisesForLesson(`${suffix}-course`, lessonSlug);
    expect(publicList).toHaveLength(1);
    expect(Object.keys(publicList[0]!)).not.toContain("answerData");
    expect(Object.keys(publicList[0]!)).not.toContain("explanation");
    expect(Object.keys(publicList[0]!.choices[0]!)).not.toContain("isCorrect");

    const correct = await judgeExercise(exercise.id, {
      courseSlug: `${suffix}-course`,
      lessonSlug,
      choiceId: publicList[0]!.choices[0]!.id,
    });
    expect(correct.correct).toBe(true);
    expect(Object.keys(correct)).toEqual(["correct", "explanationHtml", "exerciseId", "version", "submittedAt"]);

    const wrong = await judgeExercise(exercise.id, {
      courseSlug: `${suffix}-course`,
      lessonSlug,
      choiceId: publicList[0]!.choices[1]!.id,
    });
    expect(wrong.correct).toBe(false);

    await expect(
      judgeExercise(exercise.id, { courseSlug: `${suffix}-course`, lessonSlug, choiceId: "00000000-0000-4000-8000-000000000000" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("已发布习题显式更新会影响公开题面，但版本递增且保留选项 UUID", async () => {
    const exercise = await newExercise();
    await addLessonExercise({ courseId, lessonId, exerciseId: exercise.id }, actor);
    await transitionExercise({ id: exercise.id, expectedVersion: 1, operation: "publish" }, actor);
    const before = await getAdminExerciseDetail(exercise.id);
    const originalIds = before!.choices.map((choice) => choice.id);
    await updateExercise(
      {
        id: exercise.id,
        type: ExerciseType.SINGLE_CHOICE,
        prompt: "更新后的题干",
        explanation: "更新后的解析",
        choices: [
          { id: originalIds[0], content: "A2", isCorrect: true },
          { id: originalIds[1], content: "B2", isCorrect: false },
        ],
        fillAnswers: [],
        expectedVersion: 2,
        mode: "save",
      },
      actor,
    );
    const after = await getAdminExerciseDetail(exercise.id);
    expect(after!.version).toBe(3);
    expect(after!.choices.map((choice) => choice.id)).toEqual(originalIds);
    const list = await listPublicExercisesForLesson(`${suffix}-course`, lessonSlug);
    expect(list.find((item) => item.id === exercise.id)?.prompt).toBe("更新后的题干");
    expect(list.find((item) => item.id === exercise.id)?.version).toBe(3);
  });

  it("跨课程章节关联被服务层拒绝；同一习题可在多个章节复用，移除关联不删题", async () => {
    const exercise = await newExercise();
    const otherCourse = await createCourse(
      { title: "其他课程", slug: `${suffix}-other`, summary: "", description: "", difficulty: "BEGINNER", sortOrder: 1 },
      actor,
    );
    courseIds.push(otherCourse.id);
    const otherSection = await saveSection({ courseId: otherCourse.id, title: "其他分组", summary: "" }, actor);
    const otherLesson = await createLesson(
      { courseId: otherCourse.id, sectionId: otherSection.id, title: "其他章节", slug: `${suffix}-other-lesson`, summary: "", estimatedMinutes: 10 },
      actor,
    );
    await expect(
      addLessonExercise({ courseId: otherCourse.id, lessonId, exerciseId: exercise.id }, actor),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const link1 = await addLessonExercise({ courseId, lessonId, exerciseId: exercise.id }, actor);
    const link2 = await addLessonExercise({ courseId: otherCourse.id, lessonId: otherLesson.id, exerciseId: exercise.id }, actor);
    await removeLessonExercise(link1.id, actor);
    expect(await prisma.exercise.count({ where: { id: exercise.id } })).toBe(1);
    expect(await prisma.lessonExercise.count({ where: { exerciseId: exercise.id } })).toBe(1);
    await removeLessonExercise(link2.id, actor);
  });

  it("章节内习题排序可上移/下移，且不影响其他章节", async () => {
    const first = await newExercise({ prompt: "排序一" });
    const second = await newExercise({ prompt: "排序二" });
    const link1 = await addLessonExercise({ courseId, lessonId, exerciseId: first.id }, actor);
    const link2 = await addLessonExercise({ courseId, lessonId, exerciseId: second.id }, actor);
    await moveLessonExercise({ id: link2.id, direction: "up" }, actor);
    const order = await prisma.lessonExercise.findMany({
      where: { lessonId },
      orderBy: { sortOrder: "asc" },
      select: { exerciseId: true },
    });
    const ids = order.map((row) => row.exerciseId).filter((id) => id === first.id || id === second.id);
    expect(ids[0]).toBe(second.id);
    await removeLessonExercise(link1.id, actor);
    await removeLessonExercise(link2.id, actor);
  });
});

describe("章节关联并发控制", () => {
  it("两个并发新增不同习题：都成功且排序唯一", async () => {
    const lesson = await newLinkLesson("add-distinct");
    const first = await newExercise({ prompt: "并发新增一" });
    const second = await newExercise({ prompt: "并发新增二" });

    const results = await Promise.allSettled([
      addLessonExercise({ courseId, lessonId: lesson.id, exerciseId: first.id }, actor),
      addLessonExercise({ courseId, lessonId: lesson.id, exerciseId: second.id }, actor),
    ]);
    expect(results.every((result) => result.status === "fulfilled")).toBe(true);

    const rows = await prisma.lessonExercise.findMany({
      where: { lessonId: lesson.id },
      orderBy: { sortOrder: "asc" },
      select: { exerciseId: true, sortOrder: true },
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.sortOrder)).toEqual([0, 1]);
    expect(new Set(rows.map((row) => row.exerciseId))).toEqual(new Set([first.id, second.id]));
  });

  it("两个并发新增同一习题：一个成功，另一个返回业务冲突而不是数据库异常", async () => {
    const lesson = await newLinkLesson("add-same");
    const exercise = await newExercise({ prompt: "并发新增同一题" });

    const results = await Promise.allSettled([
      addLessonExercise({ courseId, lessonId: lesson.id, exerciseId: exercise.id }, actor),
      addLessonExercise({ courseId, lessonId: lesson.id, exerciseId: exercise.id }, actor),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected?.status).toBe("rejected");
    if (rejected?.status === "rejected") expect(rejected.reason).toMatchObject({ code: "CONFLICT" });
    expect(await prisma.lessonExercise.count({ where: { lessonId: lesson.id } })).toBe(1);
  });

  it("两个并发排序：都成功，最终仍是完整且无重复的连续顺序", async () => {
    const lesson = await newLinkLesson("move-concurrent");
    const first = await newExercise({ prompt: "并发排序一" });
    const second = await newExercise({ prompt: "并发排序二" });
    const third = await newExercise({ prompt: "并发排序三" });
    const link1 = await addLessonExercise({ courseId, lessonId: lesson.id, exerciseId: first.id }, actor);
    const link2 = await addLessonExercise({ courseId, lessonId: lesson.id, exerciseId: second.id }, actor);
    const link3 = await addLessonExercise({ courseId, lessonId: lesson.id, exerciseId: third.id }, actor);

    const results = await Promise.allSettled([
      moveLessonExercise({ id: link2.id, direction: "up" }, actor),
      moveLessonExercise({ id: link3.id, direction: "up" }, actor),
    ]);
    expect(results.every((result) => result.status === "fulfilled")).toBe(true);

    const rows = await prisma.lessonExercise.findMany({
      where: { lessonId: lesson.id },
      orderBy: { sortOrder: "asc" },
      select: { id: true, sortOrder: true },
    });
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.sortOrder)).toEqual([0, 1, 2]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(3);
    expect(rows.map((row) => row.id).sort()).toEqual([link1.id, link2.id, link3.id].sort());
  });

  it("新增与排序交错：不重复、不丢失，新增项进入末尾", async () => {
    const lesson = await newLinkLesson("add-move-interleave");
    const first = await newExercise({ prompt: "交错一" });
    const second = await newExercise({ prompt: "交错二" });
    const third = await newExercise({ prompt: "交错三" });
    await addLessonExercise({ courseId, lessonId: lesson.id, exerciseId: first.id }, actor);
    const link2 = await addLessonExercise({ courseId, lessonId: lesson.id, exerciseId: second.id }, actor);

    const results = await Promise.allSettled([
      addLessonExercise({ courseId, lessonId: lesson.id, exerciseId: third.id }, actor),
      moveLessonExercise({ id: link2.id, direction: "up" }, actor),
    ]);
    expect(results.every((result) => result.status === "fulfilled")).toBe(true);

    const rows = await prisma.lessonExercise.findMany({
      where: { lessonId: lesson.id },
      orderBy: { sortOrder: "asc" },
      select: { exerciseId: true, sortOrder: true },
    });
    expect(rows.map((row) => row.sortOrder)).toEqual([0, 1, 2]);
    expect(rows.map((row) => row.exerciseId)).toEqual([second.id, first.id, third.id]);
  });
});

describe("非法输入与数据库约束", () => {
  it("发布习题的服务层拒绝无效数据", async () => {
    const empty = await newExercise({
      choices: [
        { content: "", isCorrect: true },
        { content: "", isCorrect: false },
      ],
    });
    await expect(transitionExercise({ id: empty.id, expectedVersion: 1, operation: "publish" }, actor)).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });

  it("数据库拒绝跨课程复合外键与重复章节排序", async () => {
    const exercise = await newExercise();
    const otherCourse = await createCourse(
      { title: "复合外键课程", slug: `${suffix}-fk`, summary: "", description: "", difficulty: "BEGINNER", sortOrder: 2 },
      actor,
    );
    courseIds.push(otherCourse.id);
    await expect(
      prisma.lessonExercise.create({
        data: { courseId: otherCourse.id, lessonId, exerciseId: exercise.id, sortOrder: 100 },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      prisma.exerciseChoice.create({
        data: { exerciseId: exercise.id, content: "重复排序", isCorrect: false, sortOrder: 0 },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});

describe("归档课程与章节的公开隔离", () => {
  it("归档章节立即 404；归档课程后课程与所有章节同时 404", async () => {
    const archivedCourse = await createCourse(
      { title: "归档测试课程", slug: `${suffix}-archive`, summary: "", description: "", difficulty: "BEGINNER", sortOrder: 3 },
      actor,
    );
    courseIds.push(archivedCourse.id);
    const archivedSection = await saveSection({ courseId: archivedCourse.id, title: "归档分组", summary: "" }, actor);
    const l1 = await createLesson(
      { courseId: archivedCourse.id, sectionId: archivedSection.id, title: "保留章节", slug: `${suffix}-archive-keep`, summary: "", estimatedMinutes: 10 },
      actor,
    );
    const l2 = await createLesson(
      { courseId: archivedCourse.id, sectionId: archivedSection.id, title: "归档章节", slug: `${suffix}-archive-hide`, summary: "", estimatedMinutes: 10 },
      actor,
    );
    for (const lesson of [l1, l2]) {
      await saveLesson(
        {
          id: lesson.id,
          courseId: archivedCourse.id,
          sectionId: archivedSection.id,
          expectedVersion: lesson.version,
          title: lesson.title,
          slug: lesson.slug,
          summary: "",
          content: "正文",
          learningObjectives: "",
          estimatedMinutes: 10,
          operation: "publish",
          csrfToken: dummyCsrf,
        },
        actor,
      );
    }
    const currentCourse = await prisma.course.findUniqueOrThrow({ where: { id: archivedCourse.id } });
    await transitionCourse({ id: archivedCourse.id, expectedVersion: currentCourse.version, operation: "publish" }, actor);

    const currentLesson = await prisma.lesson.findUniqueOrThrow({ where: { id: l2.id } });
    await saveLesson(
      {
        id: l2.id,
        courseId: archivedCourse.id,
        sectionId: archivedSection.id,
        expectedVersion: currentLesson.version,
        title: l2.title,
        slug: l2.slug,
        summary: "",
        content: "正文",
        learningObjectives: "",
        estimatedMinutes: 10,
        operation: "archive",
        csrfToken: dummyCsrf,
      },
      actor,
    );
    expect(await getPublicLessonBySlug(`${suffix}-archive`, `${suffix}-archive-hide`)).toBeNull();
    expect(await getPublicLessonBySlug(`${suffix}-archive`, `${suffix}-archive-keep`)).not.toBeNull();

    const courseWithOneLesson = await prisma.course.findUniqueOrThrow({ where: { id: archivedCourse.id } });
    await transitionCourse({ id: archivedCourse.id, expectedVersion: courseWithOneLesson.version, operation: "archive" }, actor);
    expect(await getPublicCourseBySlug(`${suffix}-archive`)).toBeNull();
    expect(await getPublicLessonBySlug(`${suffix}-archive`, `${suffix}-archive-keep`)).toBeNull();
    expect((await listPublicCourses()).some((course) => course.id === archivedCourse.id)).toBe(false);
  });
});
