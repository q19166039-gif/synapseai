import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/content-ui";
import { CourseResultBanner, CourseStatusBadge } from "@/components/admin/course-ui";
import { LessonEditor } from "@/components/admin/lesson-editor";
import { Button } from "@/components/ui/button";
import { formatAdminDateTime } from "@/lib/admin-format";
import { uuidSchema } from "@/lib/validation";
import { getCsrfToken } from "@/server/auth/csrf";
import { requireAdminPage } from "@/server/auth/guard";
import { getAdminLessonDetail } from "@/server/courses/service";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string; lessonId: string }> }) {
  const { id, lessonId } = await params;
  if (!uuidSchema.safeParse(id).success || !uuidSchema.safeParse(lessonId).success) return { title: "章节编辑" };
  const lesson = await getAdminLessonDetail(id, lessonId);
  return { title: lesson ? `${lesson.title} · 章节编辑` : "章节编辑" };
}

export default async function AdminLessonPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; lessonId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id, lessonId } = await params;
  await requireAdminPage(`/admin/courses/${id}/lessons/${lessonId}`);
  if (!uuidSchema.safeParse(id).success || !uuidSchema.safeParse(lessonId).success) notFound();

  const [lesson, csrfToken, rawParams] = await Promise.all([
    getAdminLessonDetail(id, lessonId),
    getCsrfToken(),
    searchParams,
  ]);
  if (!lesson) notFound();
  const result = typeof rawParams.result === "string" ? rawParams.result : undefined;

  return (
    <div className="space-y-4">
      <AdminPageHeader
        eyebrow="Learning / Lesson"
        title={lesson.title}
        description={`${lesson.course.title} / ${lesson.section.title}`}
        actions={
          <>
            <Link href={`/admin/courses/${id}`}>
              <Button variant="outline" size="sm">
                <ArrowLeft className="h-4 w-4" aria-hidden />
                返回课程结构
              </Button>
            </Link>
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <CourseStatusBadge status={lesson.status} />
        <span className="text-[11px] text-[color:var(--muted)]">版本 v{lesson.version}</span>
        <span className="text-[11px] text-[color:var(--muted)]">更新于 {formatAdminDateTime(lesson.updatedAt)}</span>
        {lesson.publishedAt ? <span className="text-[11px] text-[color:var(--muted)]">首发 {formatAdminDateTime(lesson.publishedAt)}</span> : null}
      </div>
      <CourseResultBanner result={result} />
      <LessonEditor
        lesson={{
          id: lesson.id,
          courseId: lesson.courseId,
          sectionId: lesson.sectionId,
          slug: lesson.slug,
          title: lesson.title,
          summary: lesson.summary,
          content: lesson.content,
          learningObjectives: lesson.learningObjectives,
          estimatedMinutes: lesson.estimatedMinutes,
          status: lesson.status,
          version: lesson.version,
          updatedAt: lesson.updatedAt.toISOString(),
          publishedAt: lesson.publishedAt ? lesson.publishedAt.toISOString() : null,
          course: lesson.course,
          section: lesson.section,
        }}
        csrfToken={csrfToken}
      />
    </div>
  );
}
