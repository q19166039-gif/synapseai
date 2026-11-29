import { CourseStatus } from "@/generated/prisma/enums";
import { getPrisma } from "@/server/db/client";
import { getPublicCourseBySlug, getPublicLessonBySlug, type PublicCourseDetail } from "@/server/courses/service";

export interface PublicCourseSummary {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  difficulty: string;
  publishedAt: Date | null;
  updatedAt: Date;
  sectionCount: number;
  lessonCount: number;
  estimatedMinutes: number;
  lessons: Array<{ slug: string; title: string; updatedAt: Date }>;
}

/**
 * 公开学习中心列表：只返回已发布课程，且只统计已发布章节。
 * 没有任何已发布章节的课程不进入公开目录，避免空壳或草稿结构泄漏。
 */
export async function listPublicCourses(): Promise<PublicCourseSummary[]> {
  const courses = await getPrisma().course.findMany({
    where: {
      status: CourseStatus.PUBLISHED,
      sections: { some: { lessons: { some: { status: CourseStatus.PUBLISHED } } } },
    },
    orderBy: [{ sortOrder: "asc" }, { publishedAt: "desc" }, { id: "asc" }],
    select: {
      id: true,
      slug: true,
      title: true,
      summary: true,
      difficulty: true,
      publishedAt: true,
      updatedAt: true,
      sections: {
        where: { lessons: { some: { status: CourseStatus.PUBLISHED } } },
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: {
          id: true,
          lessons: {
            where: { status: CourseStatus.PUBLISHED },
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: { slug: true, title: true, estimatedMinutes: true, updatedAt: true },
          },
        },
      },
    },
  });

  return courses.map((course) => {
    const lessons = course.sections.flatMap((section) => section.lessons);
    return {
      id: course.id,
      slug: course.slug,
      title: course.title,
      summary: course.summary,
      difficulty: course.difficulty,
      publishedAt: course.publishedAt,
      updatedAt: course.updatedAt,
      sectionCount: course.sections.length,
      lessonCount: lessons.length,
      estimatedMinutes: lessons.reduce((sum, lesson) => sum + lesson.estimatedMinutes, 0),
      lessons: lessons.map((lesson) => ({ slug: lesson.slug, title: lesson.title, updatedAt: lesson.updatedAt })),
    };
  });
}

export interface PublicLessonPage {
  course: PublicCourseDetail;
  lesson: NonNullable<Awaited<ReturnType<typeof getPublicLessonBySlug>>>;
  previous: { slug: string; title: string } | null;
  next: { slug: string; title: string } | null;
}

/**
 * 章节阅读所需的全部公开数据。课程目录与当前正文分别查询，
 * 当前章节必须出现在公开目录中；否则仍返回 404。
 */
export async function getPublicLessonPage(courseSlug: string, lessonSlug: string): Promise<PublicLessonPage | null> {
  const [course, lesson] = await Promise.all([
    getPublicCourseBySlug(courseSlug),
    getPublicLessonBySlug(courseSlug, lessonSlug),
  ]);
  if (!course || !lesson) return null;
  const flat = course.sections.flatMap((section) => section.lessons);
  const index = flat.findIndex((item) => item.slug === lessonSlug);
  if (index < 0) return null;
  return {
    course,
    lesson,
    previous: index > 0 ? { slug: flat[index - 1]!.slug, title: flat[index - 1]!.title } : null,
    next: index < flat.length - 1 ? { slug: flat[index + 1]!.slug, title: flat[index + 1]!.title } : null,
  };
}

/** 供 sitemap 使用；只包含公开课程与公开章节。 */
export async function listPublicCourseSitemap(): Promise<Array<{ courseSlug: string; lessonSlug: string; updatedAt: Date }>> {
  const courses = await listPublicCourses();
  return courses.flatMap((course) =>
    course.lessons.map((lesson) => ({ courseSlug: course.slug, lessonSlug: lesson.slug, updatedAt: lesson.updatedAt })),
  );
}
