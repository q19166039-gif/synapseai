import { Prisma } from "@/generated/prisma/client";
import { CourseStatus } from "@/generated/prisma/enums";
import { getPrisma } from "@/server/db/client";
import type {
  CourseCreateInput,
  CourseTransitionInput,
  CourseUpdateInput,
  LessonCreateInput,
  LessonMoveInput,
  LessonSaveInput,
  SectionInput,
  SectionMoveInput,
} from "./schemas";

export const ADMIN_COURSE_PAGE_SIZE = 10;
const MAX_SORT_ORDER = 2_147_483_647;

type Actor = { id: string; email: string };

export type CourseErrorCode = "VALIDATION" | "NOT_FOUND" | "CONFLICT" | "STATUS" | "SLUG_CONFLICT";

export class CourseError extends Error {
  readonly code: CourseErrorCode;
  readonly field?: string;

  constructor(code: CourseErrorCode, message: string, field?: string) {
    super(message);
    this.name = "CourseError";
    this.code = code;
    this.field = field;
  }
}

export interface AdminCourseListItem {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  difficulty: string;
  status: CourseStatus;
  sortOrder: number;
  version: number;
  updatedAt: Date;
  publishedAt: Date | null;
  sectionCount: number;
  lessonCount: number;
}

export interface AdminCourseStats {
  total: number;
  published: number;
  draft: number;
  archived: number;
  sections: number;
  lessons: number;
}

export interface AdminCourseDetail {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  description: string;
  difficulty: string;
  status: CourseStatus;
  sortOrder: number;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
  sectionCount: number;
  lessonCount: number;
  publishedLessonCount: number;
  sections: Array<{
    id: string;
    title: string;
    summary: string | null;
    sortOrder: number;
    version: number;
    updatedAt: Date;
    lessons: Array<{
      id: string;
      slug: string;
      title: string;
      summary: string | null;
      status: CourseStatus;
      sortOrder: number;
      version: number;
      estimatedMinutes: number;
      updatedAt: Date;
      publishedAt: Date | null;
    }>;
  }>;
}

export interface AdminLessonDetail {
  id: string;
  courseId: string;
  sectionId: string;
  slug: string;
  title: string;
  summary: string | null;
  content: string;
  learningObjectives: string | null;
  estimatedMinutes: number;
  sortOrder: number;
  status: CourseStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
  course: { id: string; slug: string; title: string; status: CourseStatus };
  section: { id: string; title: string; sortOrder: number };
}

export interface PublicCourseDetail {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  description: string;
  difficulty: string;
  publishedAt: Date | null;
  updatedAt: Date;
  sectionCount: number;
  lessonCount: number;
  estimatedMinutes: number;
  sections: Array<{
    id: string;
    title: string;
    summary: string | null;
    sortOrder: number;
    lessons: Array<{
      id: string;
      slug: string;
      title: string;
      summary: string | null;
      estimatedMinutes: number;
      sortOrder: number;
      publishedAt: Date | null;
    }>;
  }>;
}

async function audit(
  tx: Prisma.TransactionClient,
  action: string,
  type: string,
  id: string,
  actor: Actor,
  metadata: Prisma.InputJsonValue,
) {
  await tx.auditLog.create({
    data: {
      action,
      actorId: actor.id,
      actorEmail: actor.email,
      resourceType: type,
      resourceId: id,
      metadata,
    },
  });
}

async function requireCourse(tx: Prisma.TransactionClient, courseId: string) {
  const course = await tx.course.findUnique({ where: { id: courseId } });
  if (!course) throw new CourseError("NOT_FOUND", "课程不存在或已被删除");
  return course;
}

async function requireSection(tx: Prisma.TransactionClient, courseId: string, sectionId: string) {
  const section = await tx.courseSection.findFirst({ where: { id: sectionId, courseId } });
  if (!section) throw new CourseError("NOT_FOUND", "课程分组不存在，或不属于该课程");
  return section;
}

function nextSortOrder(max: number | null | undefined, label: string): number {
  if (max === null || max === undefined) return 0;
  if (max >= MAX_SORT_ORDER) throw new CourseError("VALIDATION", `${label}排序位置已达上限`);
  return max + 1;
}

/**
 * 课程级父锁。所有课程/分组/章节写事务必须先取得该锁，
 * 再按“课程 → 分组 → 章节”固定顺序获取下级锁，避免交叉死锁。
 */
async function lockCourse(tx: Prisma.TransactionClient, courseId: string): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM courses WHERE id = ${courseId}::uuid FOR UPDATE
  `;
  if (!rows[0]) throw new CourseError("NOT_FOUND", "课程不存在或已被删除");
}

/** 分组级锁；调用前必须已持有所属课程锁。 */
async function lockSection(tx: Prisma.TransactionClient, courseId: string, sectionId: string): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM course_sections
    WHERE id = ${sectionId}::uuid AND course_id = ${courseId}::uuid
    FOR UPDATE
  `;
  if (!rows[0]) throw new CourseError("NOT_FOUND", "课程分组不存在，或不属于该课程");
}

type LessonCreateFields = LessonCreateInput & { content?: string; learningObjectives?: string };

/**
 * createLesson 与 saveLesson 新建分支共用同一排序分配与审计逻辑；
 * 调用方负责先取得课程锁和分组锁。
 */
async function createLessonRecord(tx: Prisma.TransactionClient, input: LessonCreateFields, actor: Actor) {
  const last = await tx.lesson.findFirst({
    where: { sectionId: input.sectionId },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });
  const lesson = await tx.lesson.create({
    data: {
      courseId: input.courseId,
      sectionId: input.sectionId,
      slug: input.slug,
      title: input.title,
      summary: input.summary || null,
      content: input.content ?? "",
      learningObjectives: input.learningObjectives || null,
      estimatedMinutes: input.estimatedMinutes,
      sortOrder: nextSortOrder(last?.sortOrder, "章节"),
      status: CourseStatus.DRAFT,
    },
  });
  await audit(tx, "course.lesson.create", "lesson", lesson.id, actor, {
    courseId: input.courseId,
    sectionId: input.sectionId,
    slug: lesson.slug,
  });
  return lesson;
}

export async function getAdminCourseStats(): Promise<AdminCourseStats> {
  const prisma = getPrisma();
  const [total, published, draft, archived, sections, lessons] = await Promise.all([
    prisma.course.count(),
    prisma.course.count({ where: { status: CourseStatus.PUBLISHED } }),
    prisma.course.count({ where: { status: CourseStatus.DRAFT } }),
    prisma.course.count({ where: { status: CourseStatus.ARCHIVED } }),
    prisma.courseSection.count(),
    prisma.lesson.count(),
  ]);
  return { total, published, draft, archived, sections, lessons };
}

export async function listAdminCourses(input: {
  query?: string;
  status?: CourseStatus;
  page: number;
}): Promise<{
  courses: AdminCourseListItem[];
  total: number;
  page: number;
  pageCount: number;
}> {
  const prisma = getPrisma();
  const where: Prisma.CourseWhereInput = {};
  if (input.query) {
    where.OR = [
      { title: { contains: input.query, mode: "insensitive" } },
      { slug: { contains: input.query, mode: "insensitive" } },
      { summary: { contains: input.query, mode: "insensitive" } },
    ];
  }
  if (input.status) where.status = input.status;

  const [total, rows] = await prisma.$transaction([
    prisma.course.count({ where }),
    prisma.course.findMany({
      where,
      orderBy: [{ sortOrder: "asc" }, { updatedAt: "desc" }, { id: "asc" }],
      skip: (input.page - 1) * ADMIN_COURSE_PAGE_SIZE,
      take: ADMIN_COURSE_PAGE_SIZE,
      select: {
        id: true,
        slug: true,
        title: true,
        summary: true,
        difficulty: true,
        status: true,
        sortOrder: true,
        version: true,
        updatedAt: true,
        publishedAt: true,
        _count: { select: { sections: true, lessons: true } },
      },
    }),
  ]);

  return {
    courses: rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      summary: row.summary,
      difficulty: row.difficulty,
      status: row.status,
      sortOrder: row.sortOrder,
      version: row.version,
      updatedAt: row.updatedAt,
      publishedAt: row.publishedAt,
      sectionCount: row._count.sections,
      lessonCount: row._count.lessons,
    })),
    total,
    page: input.page,
    pageCount: Math.max(1, Math.ceil(total / ADMIN_COURSE_PAGE_SIZE)),
  };
}

export async function getAdminCourseDetail(id: string): Promise<AdminCourseDetail | null> {
  const course = await getPrisma().course.findUnique({
    where: { id },
    select: {
      id: true,
      slug: true,
      title: true,
      summary: true,
      description: true,
      difficulty: true,
      status: true,
      sortOrder: true,
      version: true,
      createdAt: true,
      updatedAt: true,
      publishedAt: true,
      sections: {
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: {
          id: true,
          title: true,
          summary: true,
          sortOrder: true,
          version: true,
          updatedAt: true,
          lessons: {
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: {
              id: true,
              slug: true,
              title: true,
              summary: true,
              status: true,
              sortOrder: true,
              version: true,
              estimatedMinutes: true,
              updatedAt: true,
              publishedAt: true,
            },
          },
        },
      },
      _count: { select: { sections: true, lessons: true } },
    },
  });
  if (!course) return null;
  const publishedLessonCount = course.sections.reduce(
    (count, section) => count + section.lessons.filter((lesson) => lesson.status === CourseStatus.PUBLISHED).length,
    0,
  );
  return {
    ...course,
    sectionCount: course._count.sections,
    lessonCount: course._count.lessons,
    publishedLessonCount,
  };
}

export async function getAdminLessonDetail(courseId: string, lessonId: string): Promise<AdminLessonDetail | null> {
  const lesson = await getPrisma().lesson.findFirst({
    where: { id: lessonId, courseId },
    select: {
      id: true,
      courseId: true,
      sectionId: true,
      slug: true,
      title: true,
      summary: true,
      content: true,
      learningObjectives: true,
      estimatedMinutes: true,
      sortOrder: true,
      status: true,
      version: true,
      createdAt: true,
      updatedAt: true,
      publishedAt: true,
      course: { select: { id: true, slug: true, title: true, status: true } },
      section: { select: { id: true, title: true, sortOrder: true, courseId: true } },
    },
  });
  if (!lesson || lesson.section.courseId !== courseId) return null;
  return {
    ...lesson,
    section: { id: lesson.section.id, title: lesson.section.title, sortOrder: lesson.section.sortOrder },
  };
}

export async function createCourse(input: CourseCreateInput, actor: Actor) {
  return getPrisma().$transaction(async (tx) => {
    const course = await tx.course.create({
      data: {
        slug: input.slug,
        title: input.title,
        summary: input.summary || null,
        description: input.description,
        difficulty: input.difficulty,
        sortOrder: input.sortOrder,
        status: CourseStatus.DRAFT,
      },
    });
    await audit(tx, "course.create", "course", course.id, actor, {
      slug: course.slug,
      title: course.title,
    });
    return course;
  });
}

export async function updateCourse(input: CourseUpdateInput, actor: Actor) {
  return getPrisma().$transaction(async (tx) => {
    await lockCourse(tx, input.id);
    const course = await requireCourse(tx, input.id);
    if (course.version !== input.expectedVersion) {
      throw new CourseError("CONFLICT", "课程已被其他操作更新，请刷新后重试");
    }
    if (course.publishedAt !== null && course.slug !== input.slug) {
      throw new CourseError("STATUS", "已发布课程不能修改 slug，避免公开链接失效", "slug");
    }
    const now = new Date();
    const updated = await tx.course.updateMany({
      where: { id: input.id, version: input.expectedVersion },
      data: {
        slug: input.slug,
        title: input.title,
        summary: input.summary || null,
        description: input.description,
        difficulty: input.difficulty,
        sortOrder: input.sortOrder,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (updated.count !== 1) throw new CourseError("CONFLICT", "课程已被其他操作更新，请刷新后重试");
    await audit(tx, "course.update", "course", input.id, actor, {
      slug: input.slug,
      title: input.title,
      version: course.version + 1,
    });
    const result = await tx.course.findUnique({ where: { id: input.id } });
    if (!result) throw new CourseError("NOT_FOUND", "课程不存在");
    return result;
  });
}

export async function transitionCourse(input: CourseTransitionInput, actor: Actor) {
  return getPrisma().$transaction(async (tx) => {
    await lockCourse(tx, input.id);
    const course = await requireCourse(tx, input.id);
    if (course.version !== input.expectedVersion) {
      throw new CourseError("CONFLICT", "课程已被其他操作更新，请刷新后重试");
    }
    if (input.operation === "publish") {
      if (course.status === CourseStatus.PUBLISHED) return course;
      if (course.status !== CourseStatus.DRAFT && course.status !== CourseStatus.ARCHIVED) {
        throw new CourseError("STATUS", "当前课程状态不能发布");
      }
      const [sectionCount, publishedLessonCount] = await Promise.all([
        tx.courseSection.count({ where: { courseId: course.id } }),
        tx.lesson.count({ where: { courseId: course.id, status: CourseStatus.PUBLISHED } }),
      ]);
      if (sectionCount === 0) throw new CourseError("STATUS", "至少需要一个课程分组才能发布");
      if (publishedLessonCount === 0) throw new CourseError("STATUS", "至少需要一个已发布章节才能发布课程");
      const updated = await tx.course.updateMany({
        where: { id: course.id, version: input.expectedVersion },
        data: {
          status: CourseStatus.PUBLISHED,
          publishedAt: course.publishedAt ?? new Date(),
          version: { increment: 1 },
          updatedAt: new Date(),
        },
      });
      if (updated.count !== 1) throw new CourseError("CONFLICT", "课程已被其他操作更新，请刷新后重试");
      await audit(tx, "course.publish", "course", course.id, actor, { slug: course.slug });
    } else if (input.operation === "archive") {
      if (course.status === CourseStatus.ARCHIVED) return course;
      if (course.status !== CourseStatus.PUBLISHED) throw new CourseError("STATUS", "只有已发布课程可以归档");
      const updated = await tx.course.updateMany({
        where: { id: course.id, version: input.expectedVersion },
        data: { status: CourseStatus.ARCHIVED, version: { increment: 1 }, updatedAt: new Date() },
      });
      if (updated.count !== 1) throw new CourseError("CONFLICT", "课程已被其他操作更新，请刷新后重试");
      await audit(tx, "course.archive", "course", course.id, actor, { slug: course.slug });
    } else {
      if (course.status === CourseStatus.DRAFT) return course;
      if (course.status !== CourseStatus.ARCHIVED) throw new CourseError("STATUS", "只有已归档课程可以恢复为草稿");
      const updated = await tx.course.updateMany({
        where: { id: course.id, version: input.expectedVersion },
        data: { status: CourseStatus.DRAFT, version: { increment: 1 }, updatedAt: new Date() },
      });
      if (updated.count !== 1) throw new CourseError("CONFLICT", "课程已被其他操作更新，请刷新后重试");
      await audit(tx, "course.restore", "course", course.id, actor, { slug: course.slug });
    }
    const result = await tx.course.findUnique({ where: { id: course.id } });
    if (!result) throw new CourseError("NOT_FOUND", "课程不存在");
    return result;
  });
}

export async function saveSection(input: SectionInput, actor: Actor) {
  return getPrisma().$transaction(async (tx) => {
    await lockCourse(tx, input.courseId);
    if (!input.id) {
      const last = await tx.courseSection.findFirst({
        where: { courseId: input.courseId },
        orderBy: { sortOrder: "desc" },
        select: { sortOrder: true },
      });
      const section = await tx.courseSection.create({
        data: {
          courseId: input.courseId,
          title: input.title,
          summary: input.summary || null,
          sortOrder: nextSortOrder(last?.sortOrder, "分组"),
        },
      });
      await audit(tx, "course.section.create", "course_section", section.id, actor, {
        courseId: input.courseId,
        title: section.title,
      });
      return section;
    }
    const section = await requireSection(tx, input.courseId, input.id);
    if (!input.expectedVersion || section.version !== input.expectedVersion) {
      throw new CourseError("CONFLICT", "分组已被其他操作更新，请刷新后重试");
    }
    const updated = await tx.courseSection.updateMany({
      where: { id: input.id, courseId: input.courseId, version: input.expectedVersion },
      data: {
        title: input.title,
        summary: input.summary || null,
        version: { increment: 1 },
        updatedAt: new Date(),
      },
    });
    if (updated.count !== 1) throw new CourseError("CONFLICT", "分组已被其他操作更新，请刷新后重试");
    await audit(tx, "course.section.update", "course_section", input.id, actor, { courseId: input.courseId });
    const result = await tx.courseSection.findUnique({ where: { id: input.id } });
    if (!result) throw new CourseError("NOT_FOUND", "分组不存在");
    return result;
  });
}

async function moveSection(input: SectionMoveInput, actor: Actor) {
  return getPrisma().$transaction(async (tx) => {
    await lockCourse(tx, input.courseId);
    const rows = await tx.$queryRaw<Array<{ id: string; sort_order: number }>>`
      SELECT id, sort_order FROM course_sections
      WHERE course_id = ${input.courseId}::uuid
      ORDER BY sort_order ASC, id ASC
      FOR UPDATE
    `;
    const currentIndex = rows.findIndex((row) => row.id === input.id);
    if (currentIndex < 0) throw new CourseError("NOT_FOUND", "分组不存在");
    const targetIndex = currentIndex + (input.direction === "up" ? -1 : 1);
    const current = rows[currentIndex];
    const target = rows[targetIndex];
    if (!current || !target) return;
    const maxSort = rows[rows.length - 1]?.sort_order;
    const tempSort = nextSortOrder(maxSort, "分组");
    const now = new Date();
    await tx.courseSection.update({
      where: { id: current.id },
      data: { sortOrder: tempSort, updatedAt: now },
    });
    await tx.courseSection.update({
      where: { id: target.id },
      data: { sortOrder: current.sort_order, version: { increment: 1 }, updatedAt: now },
    });
    await tx.courseSection.update({
      where: { id: current.id },
      data: { sortOrder: target.sort_order, version: { increment: 1 }, updatedAt: now },
    });
    await audit(tx, "course.section.move", "course_section", current.id, actor, {
      courseId: input.courseId,
      direction: input.direction,
    });
  });
}

export async function moveSectionUp(input: SectionMoveInput, actor: Actor) {
  return moveSection({ ...input, direction: "up" }, actor);
}

export async function moveSectionDown(input: SectionMoveInput, actor: Actor) {
  return moveSection({ ...input, direction: "down" }, actor);
}

export async function createLesson(input: LessonCreateInput, actor: Actor) {
  return getPrisma().$transaction(async (tx) => {
    await lockCourse(tx, input.courseId);
    await lockSection(tx, input.courseId, input.sectionId);
    return createLessonRecord(tx, input, actor);
  });
}

export async function saveLesson(input: LessonSaveInput, actor: Actor) {
  return getPrisma().$transaction(async (tx) => {
    // 统一父级锁：课程 → 分组；课程发布/归档与章节状态操作共用同一把锁。
    await lockCourse(tx, input.courseId);
    await lockSection(tx, input.courseId, input.sectionId);
    const course = await requireCourse(tx, input.courseId);
    const now = new Date();

    if (!input.id) {
      if (input.operation === "publish") throw new CourseError("STATUS", "新章节请先保存为草稿，再执行发布");
      if (input.operation === "archive" || input.operation === "restore") {
        throw new CourseError("STATUS", "新章节不能执行归档或恢复");
      }
      return createLessonRecord(tx, input, actor);
    }

    const lesson = await tx.lesson.findFirst({ where: { id: input.id, courseId: input.courseId } });
    if (!lesson) throw new CourseError("NOT_FOUND", "章节不存在，或不属于该课程");
    if (lesson.sectionId !== input.sectionId) throw new CourseError("VALIDATION", "章节所属分组不匹配", "sectionId");
    if (!input.expectedVersion) throw new CourseError("VALIDATION", "缺少章节版本号", "expectedVersion");
    if (lesson.version !== input.expectedVersion) {
      throw new CourseError("CONFLICT", "章节已被其他操作更新，请刷新或复制本地修改后重试");
    }
    // 首次发布后以 publishedAt 作为持久化事实冻结 slug，归档/恢复/重新发布都不能绕过。
    if (lesson.publishedAt !== null && input.slug !== lesson.slug) {
      throw new CourseError("STATUS", "已发布章节不能修改 slug，避免公开链接失效", "slug");
    }

    let status = lesson.status;
    let publishedAt = lesson.publishedAt;
    let action = "course.lesson.save";
    let writeContent = false;
    let writeStatus = false;

    if (input.operation === "autosave") {
      if (lesson.status !== CourseStatus.DRAFT) {
        throw new CourseError("STATUS", "只有草稿章节允许自动保存；已发布章节请显式更新");
      }
      action = "";
      writeContent = true;
    } else if (input.operation === "publish") {
      if (lesson.status === CourseStatus.PUBLISHED) return lesson;
      if (lesson.status !== CourseStatus.DRAFT && lesson.status !== CourseStatus.ARCHIVED) {
        throw new CourseError("STATUS", "当前章节状态不能发布");
      }
      // 首次发布草稿允许同时保存当前正文；归档章节恢复发布只改状态，不写入正文/元数据。
      writeContent = lesson.status === CourseStatus.DRAFT;
      status = CourseStatus.PUBLISHED;
      publishedAt = lesson.publishedAt ?? now;
      action = "course.lesson.publish";
      writeStatus = true;
    } else if (input.operation === "archive") {
      if (lesson.status !== CourseStatus.PUBLISHED) throw new CourseError("STATUS", "只有已发布章节可以归档");
      if (course.status === CourseStatus.PUBLISHED) {
        const otherPublished = await tx.lesson.count({
          where: { courseId: course.id, status: CourseStatus.PUBLISHED, id: { not: lesson.id } },
        });
        if (otherPublished === 0) {
          throw new CourseError("CONFLICT", "已发布课程至少需要保留一个已发布章节；请先归档课程，或先发布其他章节");
        }
      }
      status = CourseStatus.ARCHIVED;
      action = "course.lesson.archive";
      writeStatus = true;
    } else if (input.operation === "restore") {
      if (lesson.status !== CourseStatus.ARCHIVED) throw new CourseError("STATUS", "只有已归档章节可以恢复为草稿");
      status = CourseStatus.DRAFT;
      action = "course.lesson.restore";
      writeStatus = true;
    } else {
      if (lesson.status === CourseStatus.ARCHIVED) {
        throw new CourseError("STATUS", "归档章节请先恢复为草稿再编辑");
      }
      writeContent = true;
    }

    // 任何最终为 PUBLISHED 的写入都必须满足发布条件；显式更新已发布章节也不能清空正文。
    if (status === CourseStatus.PUBLISHED) {
      const title = writeContent ? input.title : lesson.title;
      const content = writeContent ? input.content : lesson.content;
      if (!title.trim() || !content.trim()) {
        throw new CourseError("VALIDATION", "已发布章节必须保留非空标题和正文");
      }
    }

    const data: Prisma.LessonUpdateManyMutationInput = {
      version: { increment: 1 },
      updatedAt: now,
    };
    if (writeContent) {
      data.slug = input.slug;
      data.title = input.title;
      data.summary = input.summary || null;
      data.content = input.content;
      data.learningObjectives = input.learningObjectives || null;
      data.estimatedMinutes = input.estimatedMinutes;
    }
    if (writeStatus) {
      data.status = status;
      if (status === CourseStatus.PUBLISHED) data.publishedAt = publishedAt;
    }

    const updated = await tx.lesson.updateMany({
      where: {
        id: input.id,
        courseId: input.courseId,
        sectionId: input.sectionId,
        version: input.expectedVersion,
      },
      data,
    });
    if (updated.count !== 1) throw new CourseError("CONFLICT", "章节已被其他操作更新，请刷新后重试");
    if (action) {
      await audit(tx, action, "lesson", input.id, actor, {
        courseId: input.courseId,
        sectionId: input.sectionId,
        operation: input.operation,
        version: lesson.version + 1,
      });
    }
    const result = await tx.lesson.findUnique({ where: { id: input.id } });
    if (!result) throw new CourseError("NOT_FOUND", "章节不存在");
    return result;
  });
}

async function moveLesson(input: LessonMoveInput, actor: Actor) {
  return getPrisma().$transaction(async (tx) => {
    await lockCourse(tx, input.courseId);
    await lockSection(tx, input.courseId, input.sectionId);
    const rows = await tx.$queryRaw<Array<{ id: string; sort_order: number }>>`
      SELECT id, sort_order FROM lessons
      WHERE section_id = ${input.sectionId}::uuid AND course_id = ${input.courseId}::uuid
      ORDER BY sort_order ASC, id ASC
      FOR UPDATE
    `;
    const currentIndex = rows.findIndex((row) => row.id === input.id);
    if (currentIndex < 0) throw new CourseError("NOT_FOUND", "章节不存在");
    const targetIndex = currentIndex + (input.direction === "up" ? -1 : 1);
    const current = rows[currentIndex];
    const target = rows[targetIndex];
    if (!current || !target) return;
    const maxSort = rows[rows.length - 1]?.sort_order;
    const tempSort = nextSortOrder(maxSort, "章节");
    const now = new Date();
    await tx.lesson.update({
      where: { id: current.id },
      data: { sortOrder: tempSort, updatedAt: now },
    });
    await tx.lesson.update({
      where: { id: target.id },
      data: { sortOrder: current.sort_order, version: { increment: 1 }, updatedAt: now },
    });
    await tx.lesson.update({
      where: { id: current.id },
      data: { sortOrder: target.sort_order, version: { increment: 1 }, updatedAt: now },
    });
    await audit(tx, "course.lesson.move", "lesson", current.id, actor, {
      courseId: input.courseId,
      sectionId: input.sectionId,
      direction: input.direction,
    });
  });
}

export async function moveLessonUp(input: LessonMoveInput, actor: Actor) {
  return moveLesson({ ...input, direction: "up" }, actor);
}

export async function moveLessonDown(input: LessonMoveInput, actor: Actor) {
  return moveLesson({ ...input, direction: "down" }, actor);
}

/**
 * 公开课程查询：课程和章节状态双重过滤。
 * 不返回草稿/归档章节、管理员、审计或后台统计。
 */
export async function getPublicCourseBySlug(slug: string): Promise<PublicCourseDetail | null> {
  const course = await getPrisma().course.findFirst({
    where: { slug, status: CourseStatus.PUBLISHED },
    select: {
      id: true,
      slug: true,
      title: true,
      summary: true,
      description: true,
      difficulty: true,
      publishedAt: true,
      updatedAt: true,
      sections: {
        // 只返回至少有一个已发布章节的分组；否则会通过分组标题/摘要泄漏草稿结构。
        where: { lessons: { some: { status: CourseStatus.PUBLISHED } } },
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: {
          id: true,
          title: true,
          summary: true,
          sortOrder: true,
          lessons: {
            where: { status: CourseStatus.PUBLISHED },
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: {
              id: true,
              slug: true,
              title: true,
              summary: true,
              estimatedMinutes: true,
              sortOrder: true,
              publishedAt: true,
            },
          },
        },
      },
    },
  });
  if (!course) return null;
  const sections = course.sections;
  const lessonCount = sections.reduce((sum, section) => sum + section.lessons.length, 0);
  const estimatedMinutes = sections.reduce(
    (sum, section) => sum + section.lessons.reduce((lessonSum, lesson) => lessonSum + lesson.estimatedMinutes, 0),
    0,
  );
  return {
    ...course,
    sections,
    sectionCount: sections.length,
    lessonCount,
    estimatedMinutes,
  };
}

/**
 * 公开章节查询：必须同时命中“课程已发布 + 章节已发布”，
 * 不能通过 lesson id/slug 绕过上级课程状态。
 */
export async function getPublicLessonBySlug(courseSlug: string, lessonSlug: string) {
  return getPrisma().lesson.findFirst({
    where: {
      slug: lessonSlug,
      status: CourseStatus.PUBLISHED,
      course: { slug: courseSlug, status: CourseStatus.PUBLISHED },
    },
    select: {
      id: true,
      slug: true,
      title: true,
      summary: true,
      content: true,
      learningObjectives: true,
      estimatedMinutes: true,
      publishedAt: true,
      course: { select: { slug: true, title: true } },
      section: { select: { title: true, sortOrder: true } },
    },
  });
}

/**
 * 发布前检查，供后台详情页展示真实可发布状态。
 */
export async function getCoursePublishReadiness(courseId: string) {
  const [sectionCount, publishedLessonCount, totalLessonCount] = await Promise.all([
    getPrisma().courseSection.count({ where: { courseId } }),
    getPrisma().lesson.count({ where: { courseId, status: CourseStatus.PUBLISHED } }),
    getPrisma().lesson.count({ where: { courseId } }),
  ]);
  return {
    sectionCount,
    publishedLessonCount,
    totalLessonCount,
    ready: sectionCount > 0 && publishedLessonCount > 0,
  };
}
