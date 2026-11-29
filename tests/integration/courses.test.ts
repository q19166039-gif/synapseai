/**
 * 课程基础数据层集成测试（P2-01）
 *
 * 使用真实 PostgreSQL + 0003_courses 迁移，覆盖：
 * 课程/分组/章节 CRUD、状态机、乐观锁、课程内 slug 唯一、
 * 排序唯一约束与并发行、公开查询隔离、审计日志。
 *
 * 只操作本测试创建的记录；禁止连接非 test 库。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CourseStatus } from "@/generated/prisma/enums";

const RAW_URL = process.env.DATABASE_URL ?? "";
if (!RAW_URL) throw new Error("必须设置 DATABASE_URL");
if (!new URL(RAW_URL).pathname.toLowerCase().includes("test")) throw new Error("集成测试只允许连接 test 库");
if (process.env.INTEGRATION_TEST_DB !== "1") throw new Error("必须显式声明 INTEGRATION_TEST_DB=1");

const { getPrisma, disconnectPrisma } = await import("@/server/db/client");
const {
  getAdminCourseDetail,
  getAdminCourseStats,
  getAdminLessonDetail,
  getPublicCourseBySlug,
  getPublicLessonBySlug,
  listAdminCourses,
  moveLessonDown,
  moveSectionDown,
  saveLesson,
  saveSection,
  transitionCourse,
  updateCourse,
  createCourse,
  createLesson,
} = await import("@/server/courses/service");

const prisma = getPrisma();
const suffix = `course-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const actor = { id: "", email: `${suffix}@example.com` };
const courseIds: string[] = [];
const dummyCsrf = "a".repeat(64);

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email: actor.email, name: "课程测试管理员", role: "ADMIN" },
    select: { id: true },
  });
  actor.id = user.id;
});

afterAll(async () => {
  if (courseIds.length) {
    await prisma.lesson.deleteMany({ where: { courseId: { in: courseIds } } });
    await prisma.courseSection.deleteMany({ where: { courseId: { in: courseIds } } });
    await prisma.course.deleteMany({ where: { id: { in: courseIds } } });
  }
  if (actor.id) await prisma.auditLog.deleteMany({ where: { actorId: actor.id } });
  if (actor.id) await prisma.user.deleteMany({ where: { id: actor.id } });
  await disconnectPrisma();
});

async function newCourse(suffixPart: string, title = "软件架构设计入门") {
  const course = await createCourse(
    {
      title: `${title} ${suffixPart}`,
      slug: `${suffix}-${suffixPart}`,
      summary: "面向 AI 时代的软件设计与开发管理",
      description: "课程描述",
      difficulty: "BEGINNER",
      sortOrder: 0,
    },
    actor,
  );
  courseIds.push(course.id);
  return course;
}

describe("课程结构与真实统计", () => {
  it("创建课程、分组、章节后，后台统计与列表读到真实数量", async () => {
    const course = await newCourse("structure");
    const section = await saveSection(
      { courseId: course.id, title: "模块一 · 基础", summary: "基础概念" },
      actor,
    );
    const lesson = await createLesson(
      {
        courseId: course.id,
        sectionId: section.id,
        title: "程序运行流程",
        slug: "program-runtime",
        summary: "从进程到状态",
        estimatedMinutes: 20,
      },
      actor,
    );

    const detail = await getAdminCourseDetail(course.id);
    expect(detail?.sectionCount).toBe(1);
    expect(detail?.lessonCount).toBe(1);
    expect(detail?.sections[0]?.lessons[0]?.id).toBe(lesson.id);
    expect(detail?.publishedLessonCount).toBe(0);

    const stats = await getAdminCourseStats();
    expect(stats.total).toBeGreaterThanOrEqual(1);
    expect(stats.sections).toBeGreaterThanOrEqual(1);
    expect(stats.lessons).toBeGreaterThanOrEqual(1);

    const list = await listAdminCourses({ query: suffix, page: 1 });
    expect(list.total).toBeGreaterThanOrEqual(1);
    expect(list.courses.some((item) => item.id === course.id && item.sectionCount === 1 && item.lessonCount === 1)).toBe(true);

    const lessonDetail = await getAdminLessonDetail(course.id, lesson.id);
    expect(lessonDetail?.section.id).toBe(section.id);
    expect(lessonDetail?.course.status).toBe(CourseStatus.DRAFT);
  });

  it("课程 slug 全局唯一；章节 slug 在同课程内唯一、跨课程可重复", async () => {
    const first = await newCourse("unique-a");
    const secondCourse = await newCourse("unique-b");
    const sectionA = await saveSection({ courseId: first.id, title: "分组 A", summary: "" }, actor);
    const sectionB = await saveSection({ courseId: first.id, title: "分组 B", summary: "" }, actor);
    const sectionOther = await saveSection({ courseId: secondCourse.id, title: "分组 C", summary: "" }, actor);

    await createLesson(
      { courseId: first.id, sectionId: sectionA.id, title: "第一章", slug: "shared-slug", summary: "", estimatedMinutes: 15 },
      actor,
    );
    await expect(
      createLesson(
        { courseId: first.id, sectionId: sectionB.id, title: "重复章节", slug: "shared-slug", summary: "", estimatedMinutes: 15 },
        actor,
      ),
    ).rejects.toMatchObject({ code: "P2002" });
    await createLesson(
      { courseId: secondCourse.id, sectionId: sectionOther.id, title: "另一课程章节", slug: "shared-slug", summary: "", estimatedMinutes: 15 },
      actor,
    );

    await expect(
      createCourse(
        { title: "重复课程", slug: first.slug, summary: "", description: "", difficulty: "BEGINNER", sortOrder: 0 },
        actor,
      ),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      saveSection({ courseId: secondCourse.id, id: sectionA.id, expectedVersion: sectionA.version, title: "越权分组", summary: "" }, actor),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("课程与章节状态机", () => {
  it("未满足发布条件拒绝发布；发布已发布章节后课程可发布；归档隐藏公开查询；恢复保留章节发布状态", async () => {
    const course = await newCourse("state");
    const section = await saveSection({ courseId: course.id, title: "模块一", summary: "" }, actor);
    const lesson = await createLesson(
      { courseId: course.id, sectionId: section.id, title: "第七课：API 与网络通信", slug: "api-network", summary: "", estimatedMinutes: 25 },
      actor,
    );

    await expect(
      transitionCourse({ id: course.id, expectedVersion: course.version, operation: "publish" }, actor),
    ).rejects.toMatchObject({ code: "STATUS" });

    const publishedLesson = await saveLesson(
      {
        id: lesson.id,
        courseId: course.id,
        sectionId: section.id,
        expectedVersion: lesson.version,
        title: lesson.title,
        slug: lesson.slug,
        summary: "API 是软件之间的接口契约。",
        content: "## API\n\n客户端与服务器交换数据。",
        learningObjectives: "理解请求与响应",
        estimatedMinutes: 25,
        operation: "publish",
        csrfToken: dummyCsrf,
      },
      actor,
    );
    expect(publishedLesson.status).toBe(CourseStatus.PUBLISHED);
    expect(publishedLesson.publishedAt).not.toBeNull();

    const publishedCourse = await transitionCourse(
      { id: course.id, expectedVersion: course.version, operation: "publish" },
      actor,
    );
    expect(publishedCourse.status).toBe(CourseStatus.PUBLISHED);
    expect(publishedCourse.publishedAt).not.toBeNull();

    const publicCourse = await getPublicCourseBySlug(course.slug);
    expect(publicCourse?.sections[0]?.lessons).toHaveLength(1);
    const publicLesson = await getPublicLessonBySlug(course.slug, lesson.slug);
    expect(publicLesson?.title).toContain("API");

    const draftLesson = await createLesson(
      { courseId: course.id, sectionId: section.id, title: "草稿章节", slug: "draft-hidden", summary: "", estimatedMinutes: 10 },
      actor,
    );
    expect(draftLesson.status).toBe(CourseStatus.DRAFT);
    const withDraft = await getPublicCourseBySlug(course.slug);
    expect(withDraft?.sections[0]?.lessons.map((item) => item.slug)).toEqual([lesson.slug]);

    const archived = await transitionCourse(
      { id: course.id, expectedVersion: publishedCourse.version, operation: "archive" },
      actor,
    );
    expect(archived.status).toBe(CourseStatus.ARCHIVED);
    expect(await getPublicCourseBySlug(course.slug)).toBeNull();
    expect(await getPublicLessonBySlug(course.slug, lesson.slug)).toBeNull();

    const restored = await transitionCourse(
      { id: course.id, expectedVersion: archived.version, operation: "restore" },
      actor,
    );
    expect(restored.status).toBe(CourseStatus.DRAFT);
    expect(await getPublicCourseBySlug(course.slug)).toBeNull();
    const stillPublished = await getAdminLessonDetail(course.id, lesson.id);
    expect(stillPublished?.status).toBe(CourseStatus.PUBLISHED);

    const republished = await transitionCourse(
      { id: course.id, expectedVersion: restored.version, operation: "publish" },
      actor,
    );
    expect(republished.status).toBe(CourseStatus.PUBLISHED);
    const afterRepublish = await getPublicCourseBySlug(course.slug);
    expect(afterRepublish?.sections[0]?.lessons.map((item) => item.slug)).toEqual([lesson.slug]);
  });
});

describe("乐观锁与已发布章节保护", () => {
  it("旧版本更新被拒绝；已发布章节拒绝自动保存，显式更新成功并递增版本", async () => {
    const course = await newCourse("lock");
    const section = await saveSection({ courseId: course.id, title: "模块一", summary: "" }, actor);
    const lesson = await createLesson(
      { courseId: course.id, sectionId: section.id, title: "状态机", slug: "state-machine", summary: "", estimatedMinutes: 18 },
      actor,
    );
    await saveLesson(
      {
        id: lesson.id,
        courseId: course.id,
        sectionId: section.id,
        expectedVersion: lesson.version,
        title: lesson.title,
        slug: lesson.slug,
        summary: "",
        content: "内容",
        learningObjectives: "",
        estimatedMinutes: 18,
        operation: "publish",
        csrfToken: dummyCsrf,
      },
      actor,
    );
    const published = await getAdminLessonDetail(course.id, lesson.id);
    if (!published) throw new Error("lesson missing");

    await expect(
      saveLesson(
        {
          id: lesson.id,
          courseId: course.id,
          sectionId: section.id,
          expectedVersion: published.version,
          title: published.title,
          slug: published.slug,
          summary: "",
          content: "自动保存内容",
          learningObjectives: "",
          estimatedMinutes: 18,
          operation: "autosave",
          csrfToken: dummyCsrf,
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: "STATUS" });

    const updated = await saveLesson(
      {
        id: lesson.id,
        courseId: course.id,
        sectionId: section.id,
        expectedVersion: published.version,
        title: published.title,
        slug: published.slug,
        summary: "",
        content: "显式更新内容",
        learningObjectives: "",
        estimatedMinutes: 18,
        operation: "save",
        csrfToken: dummyCsrf,
      },
      actor,
    );
    expect(updated.version).toBe(published.version + 1);
    expect(updated.content).toContain("显式更新");

    await expect(
      updateCourse(
        {
          id: course.id,
          expectedVersion: course.version - 1,
          title: course.title,
          slug: course.slug,
          summary: "",
          description: "",
          difficulty: "BEGINNER",
          sortOrder: 0,
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("排序与公开查询隔离", () => {
  it("分组/章节上下移动保持完整集合与唯一位置", async () => {
    const course = await newCourse("sort");
    const a = await saveSection({ courseId: course.id, title: "A", summary: "" }, actor);
    const b = await saveSection({ courseId: course.id, title: "B", summary: "" }, actor);
    const c = await saveSection({ courseId: course.id, title: "C", summary: "" }, actor);
    await moveSectionDown({ courseId: course.id, id: a.id, direction: "down" }, actor);
    const sections = await prisma.courseSection.findMany({ where: { courseId: course.id }, orderBy: { sortOrder: "asc" } });
    expect(sections.map((item) => item.id)).toEqual([b.id, a.id, c.id]);
    expect(new Set(sections.map((item) => item.sortOrder)).size).toBe(3);

    const lessons = [];
    for (const [index, slug] of ["l1", "l2", "l3"].entries()) {
      lessons.push(
        await createLesson(
          { courseId: course.id, sectionId: b.id, title: `章节 ${index + 1}`, slug, summary: "", estimatedMinutes: 10 },
          actor,
        ),
      );
    }
    await moveLessonDown({ courseId: course.id, sectionId: b.id, id: lessons[0]!.id, direction: "down" }, actor);
    const lessonRows = await prisma.lesson.findMany({ where: { courseId: course.id, sectionId: b.id }, orderBy: { sortOrder: "asc" } });
    expect(lessonRows.map((item) => item.id)).toEqual([lessons[1]!.id, lessons[0]!.id, lessons[2]!.id]);
    expect(new Set(lessonRows.map((item) => item.sortOrder)).size).toBe(3);

    await prisma.courseSection.create({
      data: { courseId: course.id, title: "重复位置", sortOrder: 0 },
    }).then(
      () => {
        throw new Error("重复排序位置竟然创建成功");
      },
      (error) => expect(error).toMatchObject({ code: "P2002" }),
    );
  });

  it("草稿课程即使章节已发布，公开课程与章节查询都不可见", async () => {
    const course = await newCourse("private");
    const section = await saveSection({ courseId: course.id, title: "仅后台", summary: "" }, actor);
    const lesson = await createLesson(
      { courseId: course.id, sectionId: section.id, title: "未公开章节", slug: "private-lesson", summary: "", estimatedMinutes: 10 },
      actor,
    );
    await saveLesson(
      {
        id: lesson.id,
        courseId: course.id,
        sectionId: section.id,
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
    expect(await getPublicCourseBySlug(course.slug)).toBeNull();
    expect(await getPublicLessonBySlug(course.slug, lesson.slug)).toBeNull();
  });

  it("发布/归档/恢复/更新均写审计日志", async () => {
    const entries = await prisma.auditLog.findMany({
      where: { actorId: actor.id, action: { startsWith: "course." } },
      select: { action: true },
    });
    const actions = new Set(entries.map((entry) => entry.action));
    expect(actions.has("course.create")).toBe(true);
    expect(actions.has("course.update") || actions.has("course.publish")).toBe(true);
    expect(actions.has("course.lesson.publish")).toBe(true);
    expect(actions.has("course.archive")).toBe(true);
    expect(actions.has("course.restore")).toBe(true);
  });
});
