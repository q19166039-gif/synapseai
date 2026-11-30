import { randomUUID } from "node:crypto";
import { CourseStatus, LearningProgressStatus } from "@/generated/prisma/enums";
import { getPrisma } from "@/server/db/client";
import { getAttemptStats, listUserAttemptsForDashboard } from "./attempts";

export interface LessonProgressState {
  status: "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED";
  completedAt: Date | null;
}

export interface CourseProgressSummary {
  courseId: string;
  courseSlug: string;
  courseTitle: string;
  completedLessons: number;
  totalLessons: number;
  progress: number;
  lastViewedAt: Date;
}

export interface DashboardData {
  continueLearning: {
    courseSlug: string;
    courseTitle: string;
    lessonSlug: string;
    lessonTitle: string;
    status: "IN_PROGRESS" | "COMPLETED";
    lastViewedAt: Date | null;
  } | null;
  recentCourses: CourseProgressSummary[];
  recentLessons: Array<{
    courseSlug: string;
    courseTitle: string;
    lessonSlug: string;
    lessonTitle: string;
    status: LearningProgressStatus;
    lastViewedAt: Date;
  }>;
  stats: Awaited<ReturnType<typeof getAttemptStats>> & {
    pendingWrongAnswers: number;
    correctedWrongAnswers: number;
  };
  recentAttempts: Awaited<ReturnType<typeof listUserAttemptsForDashboard>>;
}

async function resolvePublishedLesson(courseSlug: string, lessonSlug: string) {
  return getPrisma().lesson.findFirst({
    where: {
      slug: lessonSlug,
      status: CourseStatus.PUBLISHED,
      course: { slug: courseSlug, status: CourseStatus.PUBLISHED },
    },
    select: {
      id: true,
      courseId: true,
      slug: true,
      title: true,
      course: { select: { slug: true, title: true } },
    },
  });
}

/** 只记录“正在学习”与最近阅读时间；绝不把阅读行为自动当作完成。 */
export async function recordLessonView(
  userId: string,
  courseSlug: string,
  lessonSlug: string,
): Promise<{ status: LearningProgressStatus } | null> {
  const lesson = await resolvePublishedLesson(courseSlug, lessonSlug);
  if (!lesson) return null;
  const now = new Date();
  const progress = await getPrisma().learningProgress.upsert({
    where: { userId_lessonId: { userId, lessonId: lesson.id } },
    create: {
      userId,
      courseId: lesson.courseId,
      lessonId: lesson.id,
      status: LearningProgressStatus.IN_PROGRESS,
      startedAt: now,
      lastViewedAt: now,
    },
    update: { lastViewedAt: now },
    select: { status: true },
  });
  return progress;
}

/** 显式完成章节；重复完成保留第一次完成时间。 */
export async function completeLesson(
  userId: string,
  courseSlug: string,
  lessonSlug: string,
): Promise<{ status: LearningProgressStatus; completedAt: Date } | null> {
  const lesson = await resolvePublishedLesson(courseSlug, lessonSlug);
  if (!lesson) return null;
  const now = new Date();
  // completed_at 使用数据库原子 COALESCE：并发完成时只有第一次写入生效，
  // 后续请求只更新 last_viewed_at，不会覆盖已经确定的首次完成时间。
  const rows = await getPrisma().$queryRaw<Array<{ status: LearningProgressStatus; completedAt: Date }>>`
    INSERT INTO learning_progress
      (id, user_id, course_id, lesson_id, status, started_at, last_viewed_at, completed_at, created_at, updated_at)
    VALUES
      (${randomUUID()}::uuid, ${userId}::uuid, ${lesson.courseId}::uuid, ${lesson.id}::uuid,
       'COMPLETED'::"LearningProgressStatus", ${now}, ${now}, ${now}, ${now}, ${now})
    ON CONFLICT (user_id, lesson_id) DO UPDATE SET
      status = 'COMPLETED'::"LearningProgressStatus",
      last_viewed_at = EXCLUDED.last_viewed_at,
      completed_at = COALESCE(learning_progress.completed_at, EXCLUDED.completed_at),
      updated_at = EXCLUDED.updated_at
    RETURNING status, completed_at AS "completedAt"
  `;
  const progress = rows[0];
  if (!progress) throw new Error("完成章节写入失败");
  return { status: progress.status, completedAt: progress.completedAt };
}

export async function getLessonProgressState(
  userId: string,
  lessonId: string,
): Promise<LessonProgressState> {
  const progress = await getPrisma().learningProgress.findUnique({
    where: { userId_lessonId: { userId, lessonId } },
    select: { status: true, completedAt: true },
  });
  return progress
    ? { status: progress.status, completedAt: progress.completedAt }
    : { status: "NOT_STARTED", completedAt: null };
}

export async function getLessonCourseProgress(
  userId: string,
  courseId: string,
): Promise<{ completedLessons: number; totalLessons: number; progress: number }> {
  const [totalLessons, completedLessons] = await Promise.all([
    getPrisma().lesson.count({ where: { courseId, status: CourseStatus.PUBLISHED } }),
    getPrisma().learningProgress.count({
      where: {
        userId,
        courseId,
        status: LearningProgressStatus.COMPLETED,
        lesson: { status: CourseStatus.PUBLISHED },
      },
    }),
  ]);
  return {
    completedLessons,
    totalLessons,
    progress: totalLessons === 0 ? 0 : completedLessons / totalLessons,
  };
}

async function listPublishedCourseLessonBasis() {
  const courses = await getPrisma().course.findMany({
    where: {
      status: CourseStatus.PUBLISHED,
      sections: { some: { lessons: { some: { status: CourseStatus.PUBLISHED } } } },
    },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      slug: true,
      title: true,
      sections: {
        where: { lessons: { some: { status: CourseStatus.PUBLISHED } } },
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: {
          lessons: {
            where: { status: CourseStatus.PUBLISHED },
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: { id: true, slug: true, title: true },
          },
        },
      },
    },
  });
  return courses.map((course) => {
    const lessons = course.sections.flatMap((section) => section.lessons);
    return { course, lessons };
  });
}

export async function getPersonalDashboard(userId: string): Promise<DashboardData> {
  const [basis, progressRows, stats, pendingWrongAnswers, correctedWrongAnswers, recentAttempts] =
    await Promise.all([
      listPublishedCourseLessonBasis(),
      getPrisma().learningProgress.findMany({
        where: {
          userId,
          lesson: {
            status: CourseStatus.PUBLISHED,
            course: { status: CourseStatus.PUBLISHED },
          },
        },
        orderBy: [{ lastViewedAt: "desc" }, { id: "desc" }],
        select: {
          status: true,
          lastViewedAt: true,
          completedAt: true,
          lesson: {
            select: {
              id: true,
              slug: true,
              title: true,
              course: { select: { id: true, slug: true, title: true } },
            },
          },
        },
      }),
      getAttemptStats(userId),
      getPrisma().wrongAnswer.count({ where: { userId, status: "PENDING" } }),
      getPrisma().wrongAnswer.count({ where: { userId, status: "CORRECTED" } }),
      listUserAttemptsForDashboard(userId),
    ]);

  const byCourse = new Map<string, CourseProgressSummary>();
  for (const item of basis) {
    byCourse.set(item.course.id, {
      courseId: item.course.id,
      courseSlug: item.course.slug,
      courseTitle: item.course.title,
      completedLessons: 0,
      totalLessons: item.lessons.length,
      progress: 0,
      lastViewedAt: new Date(0),
    });
  }

  const completedByCourse = new Map<string, number>();
  for (const row of progressRows) {
    if (row.status === LearningProgressStatus.COMPLETED) {
      completedByCourse.set(row.lesson.course.id, (completedByCourse.get(row.lesson.course.id) ?? 0) + 1);
    }
    const summary = byCourse.get(row.lesson.course.id);
    if (summary) {
      summary.lastViewedAt = row.lastViewedAt > summary.lastViewedAt ? row.lastViewedAt : summary.lastViewedAt;
    }
  }

  for (const [courseId, summary] of byCourse) {
    summary.completedLessons = completedByCourse.get(courseId) ?? 0;
    summary.progress = summary.totalLessons === 0 ? 0 : summary.completedLessons / summary.totalLessons;
  }

  const latestProgress = progressRows[0];
  const firstLesson = basis.find((item) => item.lessons.length > 0);
  const continueLearning = latestProgress
    ? {
        courseSlug: latestProgress.lesson.course.slug,
        courseTitle: latestProgress.lesson.course.title,
        lessonSlug: latestProgress.lesson.slug,
        lessonTitle: latestProgress.lesson.title,
        status: latestProgress.status,
        lastViewedAt: latestProgress.lastViewedAt,
      }
    : firstLesson
      ? {
          courseSlug: firstLesson.course.slug,
          courseTitle: firstLesson.course.title,
          lessonSlug: firstLesson.lessons[0]!.slug,
          lessonTitle: firstLesson.lessons[0]!.title,
          status: LearningProgressStatus.IN_PROGRESS,
          lastViewedAt: null,
        }
      : null;

  const touchedCourseIds = new Set(progressRows.map((row) => row.lesson.course.id));
  const recentCourses = Array.from(touchedCourseIds)
    .map((id) => byCourse.get(id))
    .filter((item): item is CourseProgressSummary => Boolean(item))
    .sort((a, b) => b.lastViewedAt.getTime() - a.lastViewedAt.getTime());

  return {
    continueLearning,
    recentCourses,
    recentLessons: progressRows.slice(0, 6).map((row) => ({
      courseSlug: row.lesson.course.slug,
      courseTitle: row.lesson.course.title,
      lessonSlug: row.lesson.slug,
      lessonTitle: row.lesson.title,
      status: row.status,
      lastViewedAt: row.lastViewedAt,
    })),
    stats: {
      ...stats,
      pendingWrongAnswers,
      correctedWrongAnswers,
    },
    recentAttempts,
  };
}

export async function getPublishedCourseLessonCounts() {
  const rows = await getPrisma().course.findMany({
    where: { status: CourseStatus.PUBLISHED },
    select: {
      id: true,
      sections: {
        select: { lessons: { where: { status: CourseStatus.PUBLISHED }, select: { id: true } } },
      },
    },
  });
  const map = new Map<string, number>();
  for (const course of rows) {
    map.set(course.id, course.sections.reduce((sum, section) => sum + section.lessons.length, 0));
  }
  return map;
}

export async function getCourseLessonProgressMap(
  userId: string,
  courseId: string,
  lessonIds: string[],
): Promise<Map<string, { status: LearningProgressStatus; lastViewedAt: Date; completedAt: Date | null }>> {
  if (lessonIds.length === 0) return new Map();
  const rows = await getPrisma().learningProgress.findMany({
    where: { userId, courseId, lessonId: { in: lessonIds } },
    select: { lessonId: true, status: true, lastViewedAt: true, completedAt: true },
  });
  return new Map(rows.map((row) => [row.lessonId, { status: row.status, lastViewedAt: row.lastViewedAt, completedAt: row.completedAt }]));
}
