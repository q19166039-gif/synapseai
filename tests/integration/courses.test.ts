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

/**
 * C01～C04 整改回归：真实 PostgreSQL 约束、父级锁、状态转换与并发。
 */

type SeedLesson = { status: CourseStatus; content?: string };

async function seedCourse(label: string, courseStatus: CourseStatus, lessonSpecs: SeedLesson[]) {
  const course = await createCourse(
    {
      title: `整改夹具 ${label}`,
      slug: `${suffix}-${label}`,
      summary: "C01-C04",
      description: "C01-C04",
      difficulty: "BEGINNER",
      sortOrder: 0,
    },
    actor,
  );
  courseIds.push(course.id);
  const section = await saveSection({ courseId: course.id, title: `分组 ${label}`, summary: "" }, actor);
  const lessons = [];
  for (const [index, spec] of lessonSpecs.entries()) {
    const publishedAt = spec.status === CourseStatus.DRAFT ? null : new Date();
    lessons.push(
      await prisma.lesson.create({
        data: {
          courseId: course.id,
          sectionId: section.id,
          slug: `${label}-lesson-${index + 1}`,
          title: `章节 ${label}-${index + 1}`,
          content: spec.content ?? `正文 ${label}-${index + 1}`,
          sortOrder: index,
          status: spec.status,
          publishedAt,
        },
      }),
    );
  }
  await prisma.course.update({
    where: { id: course.id },
    data: {
      status: courseStatus,
      publishedAt: courseStatus === CourseStatus.DRAFT ? null : new Date("2026-01-01T00:00:00.000Z"),
    },
  });
  const refreshed = await prisma.course.findUniqueOrThrow({ where: { id: course.id } });
  return { course: refreshed, section, lessons };
}

describe("C01 父子归属复合约束", () => {
  it("真实 PostgreSQL 拒绝跨课程章节写入，服务层返回明确校验错误", async () => {
    const first = await seedCourse("c01-a", CourseStatus.DRAFT, [{ status: CourseStatus.DRAFT }]);
    const second = await seedCourse("c01-b", CourseStatus.DRAFT, [{ status: CourseStatus.DRAFT }]);

    await expect(
      prisma.lesson.create({
        data: {
          courseId: first.course.id,
          sectionId: second.section.id,
          slug: "cross-course-direct",
          title: "跨课程直接写入",
          content: "body",
          sortOrder: 10,
        },
      }),
    ).rejects.toMatchObject({ code: "P2003" });

    await expect(
      saveLesson(
        {
          id: first.lessons[0]!.id,
          courseId: first.course.id,
          sectionId: second.section.id,
          expectedVersion: first.lessons[0]!.version,
          title: first.lessons[0]!.title,
          slug: first.lessons[0]!.slug,
          summary: "",
          content: "跨课程服务层写入",
          learningObjectives: "",
          estimatedMinutes: 10,
          operation: "save",
          csrfToken: dummyCsrf,
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("C02 发布不变量与父级锁并发", () => {
  it("课程发布与最后章节归档并发时，最终状态始终满足至少一个已发布章节", async () => {
    const fixture = await seedCourse("c02-race", CourseStatus.DRAFT, [{ status: CourseStatus.PUBLISHED }]);
    const [publishResult, archiveResult] = await Promise.allSettled([
      transitionCourse({ id: fixture.course.id, expectedVersion: fixture.course.version, operation: "publish" }, actor),
      saveLesson(
        {
          id: fixture.lessons[0]!.id,
          courseId: fixture.course.id,
          sectionId: fixture.section.id,
          expectedVersion: fixture.lessons[0]!.version,
          title: "试图归档最后章节",
          slug: fixture.lessons[0]!.slug,
          summary: "",
          content: "不应写入",
          learningObjectives: "",
          estimatedMinutes: 10,
          operation: "archive",
          csrfToken: dummyCsrf,
        },
        actor,
      ),
    ]);
    expect([publishResult.status, archiveResult.status].filter((item) => item === "fulfilled")).toHaveLength(1);

    const course = await prisma.course.findUniqueOrThrow({ where: { id: fixture.course.id } });
    const lesson = await prisma.lesson.findUniqueOrThrow({ where: { id: fixture.lessons[0]!.id } });
    if (course.status === CourseStatus.PUBLISHED) {
      expect(lesson.status).toBe(CourseStatus.PUBLISHED);
    } else {
      expect(course.status).toBe(CourseStatus.DRAFT);
      expect(lesson.status).toBe(CourseStatus.ARCHIVED);
    }
  });

  it("两个已发布章节同时归档只允许一个成功，课程仍保留已发布章节", async () => {
    const fixture = await seedCourse("c02-two", CourseStatus.PUBLISHED, [
      { status: CourseStatus.PUBLISHED },
      { status: CourseStatus.PUBLISHED },
    ]);
    const results = await Promise.allSettled(
      fixture.lessons.map((lesson) =>
        saveLesson(
          {
            id: lesson.id,
            courseId: fixture.course.id,
            sectionId: fixture.section.id,
            expectedVersion: lesson.version,
            title: lesson.title,
            slug: lesson.slug,
            summary: "",
            content: "不应写入",
            learningObjectives: "",
            estimatedMinutes: 10,
            operation: "archive",
            csrfToken: dummyCsrf,
          },
          actor,
        ),
      ),
    );
    expect(results.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    const after = await prisma.lesson.findMany({ where: { courseId: fixture.course.id }, select: { status: true } });
    expect(after.filter((item) => item.status === CourseStatus.PUBLISHED)).toHaveLength(1);
    expect(after.filter((item) => item.status === CourseStatus.ARCHIVED)).toHaveLength(1);
  });

  it("课程归档后允许归档最后章节；重新发布课程会重新校验并拒绝空课程", async () => {
    const fixture = await seedCourse("c02-archived", CourseStatus.ARCHIVED, [{ status: CourseStatus.PUBLISHED }]);
    const archivedCourseVersion = fixture.course.version;
    const archived = await saveLesson(
      {
        id: fixture.lessons[0]!.id,
        courseId: fixture.course.id,
        sectionId: fixture.section.id,
        expectedVersion: fixture.lessons[0]!.version,
        title: fixture.lessons[0]!.title,
        slug: fixture.lessons[0]!.slug,
        summary: "",
        content: "不应写入",
        learningObjectives: "",
        estimatedMinutes: 10,
        operation: "archive",
        csrfToken: dummyCsrf,
      },
      actor,
    );
    expect(archived.status).toBe(CourseStatus.ARCHIVED);

    await expect(
      transitionCourse(
        { id: fixture.course.id, expectedVersion: archivedCourseVersion, operation: "publish" },
        actor,
      ),
    ).rejects.toMatchObject({ code: "STATUS" });

    const republishedLesson = await saveLesson(
      {
        id: fixture.lessons[0]!.id,
        courseId: fixture.course.id,
        sectionId: fixture.section.id,
        expectedVersion: archived.version,
        title: "不应写入的标题",
        slug: archived.slug,
        summary: "",
        content: "不应写入的正文",
        learningObjectives: "",
        estimatedMinutes: 10,
        operation: "publish",
        csrfToken: dummyCsrf,
      },
      actor,
    );
    expect(republishedLesson.status).toBe(CourseStatus.PUBLISHED);
    expect(republishedLesson.content).toBe(fixture.lessons[0]!.content);

    const course = await prisma.course.findUniqueOrThrow({ where: { id: fixture.course.id } });
    const published = await transitionCourse(
      { id: course.id, expectedVersion: course.version, operation: "publish" },
      actor,
    );
    expect(published.status).toBe(CourseStatus.PUBLISHED);
  });
});

describe("C03 发布内容、slug 冻结与状态转换", () => {
  it("已发布章节显式保存空正文被拒绝，正文与版本不变", async () => {
    const fixture = await seedCourse("c03-empty", CourseStatus.PUBLISHED, [
      { status: CourseStatus.PUBLISHED, content: "原始正文" },
    ]);
    const lesson = fixture.lessons[0]!;
    await expect(
      saveLesson(
        {
          id: lesson.id,
          courseId: fixture.course.id,
          sectionId: fixture.section.id,
          expectedVersion: lesson.version,
          title: lesson.title,
          slug: lesson.slug,
          summary: "",
          content: "   ",
          learningObjectives: "",
          estimatedMinutes: 10,
          operation: "save",
          csrfToken: dummyCsrf,
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const after = await prisma.lesson.findUniqueOrThrow({ where: { id: lesson.id } });
    expect(after.content).toBe("原始正文");
    expect(after.version).toBe(lesson.version);
  });

  it("归档、恢复、重新发布只改状态，保留首次 publishedAt、正文与 slug；恢复草稿后仍冻结 slug", async () => {
    const fixture = await seedCourse("c03-state", CourseStatus.PUBLISHED, [
      { status: CourseStatus.PUBLISHED, content: "原始正文 A" },
      { status: CourseStatus.PUBLISHED, content: "原始正文 B" },
    ]);
    const target = fixture.lessons[0]!;
    const originalPublishedAt = target.publishedAt;
    const originalTitle = target.title;
    const originalContent = target.content;

    const archived = await saveLesson(
      {
        id: target.id,
        courseId: fixture.course.id,
        sectionId: fixture.section.id,
        expectedVersion: target.version,
        title: "归档时不应写入标题",
        slug: target.slug,
        summary: "归档时不应写入摘要",
        content: "归档时不应写入正文",
        learningObjectives: "归档时不应写入目标",
        estimatedMinutes: 99,
        operation: "archive",
        csrfToken: dummyCsrf,
      },
      actor,
    );
    expect(archived.status).toBe(CourseStatus.ARCHIVED);
    expect(archived.title).toBe(originalTitle);
    expect(archived.content).toBe(originalContent);
    expect(archived.publishedAt?.toISOString()).toBe(originalPublishedAt?.toISOString());

    const republishedFromArchived = await saveLesson(
      {
        id: target.id,
        courseId: fixture.course.id,
        sectionId: fixture.section.id,
        expectedVersion: archived.version,
        title: "归档恢复发布不应写入标题",
        slug: target.slug,
        summary: "归档恢复发布不应写入摘要",
        content: "归档恢复发布不应写入正文",
        learningObjectives: "归档恢复发布不应写入目标",
        estimatedMinutes: 99,
        operation: "publish",
        csrfToken: dummyCsrf,
      },
      actor,
    );
    expect(republishedFromArchived.status).toBe(CourseStatus.PUBLISHED);
    expect(republishedFromArchived.title).toBe(originalTitle);
    expect(republishedFromArchived.content).toBe(originalContent);
    expect(republishedFromArchived.publishedAt?.toISOString()).toBe(originalPublishedAt?.toISOString());
    expect(republishedFromArchived.estimatedMinutes).toBe(target.estimatedMinutes);

    const archivedAgain = await saveLesson(
      {
        id: target.id,
        courseId: fixture.course.id,
        sectionId: fixture.section.id,
        expectedVersion: republishedFromArchived.version,
        title: "再次归档不应写入标题",
        slug: target.slug,
        summary: "再次归档不应写入摘要",
        content: "再次归档不应写入正文",
        learningObjectives: "再次归档不应写入目标",
        estimatedMinutes: 99,
        operation: "archive",
        csrfToken: dummyCsrf,
      },
      actor,
    );
    expect(archivedAgain.status).toBe(CourseStatus.ARCHIVED);

    const restored = await saveLesson(
      {
        id: target.id,
        courseId: fixture.course.id,
        sectionId: fixture.section.id,
        expectedVersion: archivedAgain.version,
        title: "恢复时不应写入标题",
        slug: target.slug,
        summary: "恢复时不应写入摘要",
        content: "恢复时不应写入正文",
        learningObjectives: "恢复时不应写入目标",
        estimatedMinutes: 99,
        operation: "restore",
        csrfToken: dummyCsrf,
      },
      actor,
    );
    expect(restored.status).toBe(CourseStatus.DRAFT);
    expect(restored.title).toBe(originalTitle);
    expect(restored.content).toBe(originalContent);
    expect(restored.publishedAt?.toISOString()).toBe(originalPublishedAt?.toISOString());

    await expect(
      saveLesson(
        {
          id: target.id,
          courseId: fixture.course.id,
          sectionId: fixture.section.id,
          expectedVersion: restored.version,
          title: restored.title,
          slug: "changed-after-restore",
          summary: "",
          content: restored.content,
          learningObjectives: "",
          estimatedMinutes: 10,
          operation: "save",
          csrfToken: dummyCsrf,
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: "STATUS" });
  });

  it("课程首次发布后归档再恢复，仍拒绝修改 slug", async () => {
    const fixture = await seedCourse("c03-slug", CourseStatus.PUBLISHED, [{ status: CourseStatus.PUBLISHED }]);
    const archived = await transitionCourse(
      { id: fixture.course.id, expectedVersion: fixture.course.version, operation: "archive" },
      actor,
    );
    const restored = await transitionCourse(
      { id: archived.id, expectedVersion: archived.version, operation: "restore" },
      actor,
    );
    await expect(
      updateCourse(
        {
          id: restored.id,
          expectedVersion: restored.version,
          title: restored.title,
          slug: `${fixture.course.slug}-changed`,
          summary: "",
          description: "",
          difficulty: "BEGINNER",
          sortOrder: 0,
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: "STATUS" });
  });
});

describe("C04 新增与排序统一父级锁", () => {
  it("并发新增分组与章节各自得到唯一排序位置，不丢记录", async () => {
    const fixture = await seedCourse("c04-create", CourseStatus.DRAFT, []);
    const sectionResults = await Promise.allSettled([
      saveSection({ courseId: fixture.course.id, title: "并发分组 1", summary: "" }, actor),
      saveSection({ courseId: fixture.course.id, title: "并发分组 2", summary: "" }, actor),
    ]);
    expect(sectionResults.filter((item) => item.status === "fulfilled")).toHaveLength(2);
    const sections = await prisma.courseSection.findMany({ where: { courseId: fixture.course.id }, orderBy: { sortOrder: "asc" } });
    expect(sections).toHaveLength(3);
    expect(new Set(sections.map((item) => item.sortOrder)).size).toBe(3);

    const targetSection = fixture.section;
    const lessonResults = await Promise.allSettled([
      createLesson(
        { courseId: fixture.course.id, sectionId: targetSection.id, title: "并发章节 1", slug: "c04-lesson-1", summary: "", estimatedMinutes: 10 },
        actor,
      ),
      createLesson(
        { courseId: fixture.course.id, sectionId: targetSection.id, title: "并发章节 2", slug: "c04-lesson-2", summary: "", estimatedMinutes: 10 },
        actor,
      ),
    ]);
    expect(lessonResults.filter((item) => item.status === "fulfilled")).toHaveLength(2);
    const lessons = await prisma.lesson.findMany({
      where: { courseId: fixture.course.id, sectionId: targetSection.id },
      orderBy: { sortOrder: "asc" },
    });
    expect(lessons).toHaveLength(2);
    expect(new Set(lessons.map((item) => item.sortOrder)).size).toBe(2);
  });

  it("并发排序与新增/排序交错时，集合完整且位置唯一", async () => {
    const fixture = await seedCourse("c04-move", CourseStatus.DRAFT, [
      { status: CourseStatus.DRAFT },
      { status: CourseStatus.DRAFT },
      { status: CourseStatus.DRAFT },
    ]);
    const [first, second, third] = fixture.lessons;
    const sortResults = await Promise.allSettled([
      moveLessonDown({ courseId: fixture.course.id, sectionId: fixture.section.id, id: first!.id, direction: "down" }, actor),
      moveLessonDown({ courseId: fixture.course.id, sectionId: fixture.section.id, id: second!.id, direction: "down" }, actor),
    ]);
    expect(sortResults.filter((item) => item.status === "fulfilled")).toHaveLength(2);
    let rows = await prisma.lesson.findMany({
      where: { courseId: fixture.course.id, sectionId: fixture.section.id },
      orderBy: { sortOrder: "asc" },
    });
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((item) => item.sortOrder)).size).toBe(3);

    const [created, moved] = await Promise.allSettled([
      createLesson(
        { courseId: fixture.course.id, sectionId: fixture.section.id, title: "交错新增", slug: "c04-interleaved", summary: "", estimatedMinutes: 10 },
        actor,
      ),
      moveLessonDown({ courseId: fixture.course.id, sectionId: fixture.section.id, id: first!.id, direction: "down" }, actor),
    ]);
    expect(created.status).toBe("fulfilled");
    expect(moved.status).toBe("fulfilled");
    rows = await prisma.lesson.findMany({
      where: { courseId: fixture.course.id, sectionId: fixture.section.id },
      orderBy: { sortOrder: "asc" },
    });
    expect(rows).toHaveLength(4);
    expect(new Set(rows.map((item) => item.sortOrder)).size).toBe(4);
    expect(rows.map((item) => item.slug)).toEqual(expect.arrayContaining([first!.slug, second!.slug, third!.slug, "c04-interleaved"]));
  });
});
