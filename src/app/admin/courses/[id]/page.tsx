import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Clock,
  FileText,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  TriangleAlert,
} from "lucide-react";
import { AdminPageHeader } from "@/components/admin/content-ui";
import {
  COURSE_DIFFICULTY_LABELS,
  CourseDifficultyBadge,
  CourseResultBanner,
  CourseStatusBadge,
} from "@/components/admin/course-ui";
import { Button } from "@/components/ui/button";
import { CourseStatus } from "@/generated/prisma/enums";
import { formatAdminDate, formatAdminDateTime } from "@/lib/admin-format";
import { uuidSchema } from "@/lib/validation";
import { getCsrfToken } from "@/server/auth/csrf";
import { requireAdminPage } from "@/server/auth/guard";
import {
  createLessonAction,
  moveLessonAction,
  moveSectionAction,
  saveSectionAction,
  transitionCourseAction,
  updateCourseAction,
} from "@/server/courses/actions";
import { getAdminCourseDetail, getCoursePublishReadiness } from "@/server/courses/service";
import { COURSE_DIFFICULTY_VALUES } from "@/server/courses/schemas";

export const dynamic = "force-dynamic";

const iconButtonClass = "inline-flex h-8 items-center justify-center gap-1 rounded-md border border-[color:var(--border)] px-2 text-[11px] text-[color:var(--muted)] hover:border-[color:var(--accent)] hover:text-[color:var(--accent)] disabled:cursor-not-allowed disabled:opacity-45";

export default async function AdminCourseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  await requireAdminPage(`/admin/courses/${id}`);
  if (!uuidSchema.safeParse(id).success) notFound();

  const [course, readiness, csrfToken, rawParams] = await Promise.all([
    getAdminCourseDetail(id),
    getCoursePublishReadiness(id),
    getCsrfToken(),
    searchParams,
  ]);
  if (!course) notFound();
  const result = typeof rawParams.result === "string" ? rawParams.result : undefined;

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Learning / Structure"
        title={course.title}
        description={course.summary ?? "管理课程基本信息、分组与章节结构；章节内容在独立编辑器中维护。"}
        actions={
          <>
            <Link href="/admin/courses">
              <Button variant="outline" size="sm">
                <ArrowLeft className="h-4 w-4" aria-hidden />
                返回列表
              </Button>
            </Link>
            <span className="inline-flex h-9 items-center rounded-lg border border-[color:var(--border)] px-3 text-[11px] text-[color:var(--muted)]">
              v{course.version}
            </span>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <CourseStatusBadge status={course.status} />
        <CourseDifficultyBadge difficulty={course.difficulty} />
        <span className="font-mono text-[11px] text-[color:var(--muted)]">/courses/{course.slug}</span>
        {course.publishedAt ? (
          <span className="text-[11px] text-[color:var(--muted)]">首发 {formatAdminDateTime(course.publishedAt)}</span>
        ) : null}
        {course.status === CourseStatus.PUBLISHED ? (
          <span className="ml-auto text-[11px] text-[color:var(--muted)]">公开链接已锁定；归档后公开查询会同时隐藏全课程。</span>
        ) : null}
      </div>

      <CourseResultBanner result={result} />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-5">
          <section className="admin-card p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">课程基本信息</h2>
                <p className="mt-0.5 text-[11px] text-[color:var(--muted)]">正式保存使用乐观锁；版本冲突时不会覆盖他人修改。</p>
              </div>
              <span className="text-[10px] text-[color:var(--muted)]">更新 {formatAdminDate(course.updatedAt)}</span>
            </div>
            <form action={updateCourseAction} className="space-y-4">
              <input type="hidden" name="csrfToken" value={csrfToken} />
              <input type="hidden" name="id" value={course.id} />
              <input type="hidden" name="expectedVersion" value={course.version} />
              <div className="grid gap-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
                <div>
                  <label htmlFor="edit-course-title" className="admin-label">课程标题</label>
                  <input id="edit-course-title" name="title" required maxLength={200} defaultValue={course.title} className="admin-input text-lg font-semibold" />
                </div>
                <div>
                  <label htmlFor="edit-course-slug" className="admin-label">Slug</label>
                  <input
                    id="edit-course-slug"
                    name="slug"
                    required
                    maxLength={160}
                    defaultValue={course.slug}
                    readOnly={course.status === CourseStatus.PUBLISHED}
                    className="admin-input font-mono text-xs"
                  />
                  <p className="admin-hint">{course.status === CourseStatus.PUBLISHED ? "已发布课程不可修改 slug。" : "全站唯一；只允许小写字母、数字和单个连字符。"}</p>
                </div>
              </div>
              <div>
                <label htmlFor="edit-course-summary" className="admin-label">课程摘要</label>
                <textarea id="edit-course-summary" name="summary" maxLength={500} rows={2} defaultValue={course.summary ?? ""} className="admin-textarea min-h-[72px]" />
              </div>
              <div>
                <label htmlFor="edit-course-description" className="admin-label">课程描述</label>
                <textarea id="edit-course-description" name="description" maxLength={20000} rows={6} defaultValue={course.description} className="admin-textarea min-h-[140px]" />
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label htmlFor="edit-course-difficulty" className="admin-label">难度</label>
                  <select id="edit-course-difficulty" name="difficulty" defaultValue={course.difficulty} className="admin-select">
                    {COURSE_DIFFICULTY_VALUES.map((value) => (
                      <option key={value} value={value}>{COURSE_DIFFICULTY_LABELS[value] ?? value}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="edit-course-sort-order" className="admin-label">课程排序</label>
                  <input id="edit-course-sort-order" name="sortOrder" type="number" min={0} max={2147483647} defaultValue={course.sortOrder} className="admin-input" />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 border-t border-[color:var(--border)] pt-4">
                <Button type="submit" size="sm" variant="outline">保存课程信息</Button>
                <span className="text-[10px] text-[color:var(--muted)]">保存后版本号递增，页面会刷新为最新状态。</span>
              </div>
            </form>
          </section>

          <section className="admin-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[color:var(--border)] px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold">课程结构</h2>
                <p className="mt-0.5 text-[11px] text-[color:var(--muted)]">先分组、后章节。结构顺序变更在事务内交换位置，不会产生重复排序。</p>
              </div>
              <div className="flex items-center gap-2 text-[10px] text-[color:var(--muted)]">
                <span>{course.sectionCount} 个分组</span>
                <span>·</span>
                <span>{course.lessonCount} 个章节</span>
              </div>
            </div>

            <div className="divide-y divide-[color:var(--border)]">
              {course.sections.map((section, sectionIndex) => (
                <section key={section.id} className="p-4">
                  <div className="flex flex-wrap items-start gap-2">
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[color:var(--surface-subtle)] text-xs font-semibold tabular-nums">
                      {sectionIndex + 1}
                    </span>
                    <form action={saveSectionAction} className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto]">
                      <input type="hidden" name="csrfToken" value={csrfToken} />
                      <input type="hidden" name="courseId" value={course.id} />
                      <input type="hidden" name="id" value={section.id} />
                      <input type="hidden" name="expectedVersion" value={section.version} />
                      <input name="title" required maxLength={200} defaultValue={section.title} aria-label="分组标题" className="admin-input h-9 text-xs font-medium" />
                      <input name="summary" maxLength={500} defaultValue={section.summary ?? ""} aria-label="分组摘要" placeholder="分组摘要（可选）" className="admin-input h-9 text-xs" />
                      <Button type="submit" variant="outline" size="sm" className="h-9">保存分组</Button>
                    </form>
                    <div className="flex items-center gap-1">
                      <form action={moveSectionAction}>
                        <input type="hidden" name="csrfToken" value={csrfToken} />
                        <input type="hidden" name="courseId" value={course.id} />
                        <input type="hidden" name="id" value={section.id} />
                        <input type="hidden" name="direction" value="up" />
                        <button type="submit" className={iconButtonClass} disabled={sectionIndex === 0} aria-label={`上移分组 ${section.title}`}>
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </form>
                      <form action={moveSectionAction}>
                        <input type="hidden" name="csrfToken" value={csrfToken} />
                        <input type="hidden" name="courseId" value={course.id} />
                        <input type="hidden" name="id" value={section.id} />
                        <input type="hidden" name="direction" value="down" />
                        <button type="submit" className={iconButtonClass} disabled={sectionIndex === course.sections.length - 1} aria-label={`下移分组 ${section.title}`}>
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </form>
                    </div>
                  </div>

                  <div className="mt-3 overflow-hidden rounded-lg border border-[color:var(--border)]">
                    {section.lessons.length === 0 ? (
                      <p className="px-3 py-4 text-center text-[11px] text-[color:var(--muted)]">这个分组还没有章节。</p>
                    ) : (
                      <div className="divide-y divide-[color:var(--border)]">
                        {section.lessons.map((lesson, lessonIndex) => (
                          <div key={lesson.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                            <span className="w-6 text-right text-[10px] tabular-nums text-[color:var(--muted)]">{lessonIndex + 1}</span>
                            <div className="min-w-0 flex-1">
                              <Link href={`/admin/courses/${course.id}/lessons/${lesson.id}`} className="line-clamp-1 text-xs font-medium hover:text-[color:var(--accent)]">
                                {lesson.title}
                              </Link>
                              <p className="mt-0.5 truncate font-mono text-[10px] text-[color:var(--muted)]">/{lesson.slug} · {lesson.estimatedMinutes} 分钟</p>
                            </div>
                            <CourseStatusBadge status={lesson.status} />
                            <div className="flex items-center gap-1">
                              <form action={moveLessonAction}>
                                <input type="hidden" name="csrfToken" value={csrfToken} />
                                <input type="hidden" name="courseId" value={course.id} />
                                <input type="hidden" name="sectionId" value={section.id} />
                                <input type="hidden" name="id" value={lesson.id} />
                                <input type="hidden" name="direction" value="up" />
                                <button type="submit" className={iconButtonClass} disabled={lessonIndex === 0} aria-label={`上移章节 ${lesson.title}`}>
                                  <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                                </button>
                              </form>
                              <form action={moveLessonAction}>
                                <input type="hidden" name="csrfToken" value={csrfToken} />
                                <input type="hidden" name="courseId" value={course.id} />
                                <input type="hidden" name="sectionId" value={section.id} />
                                <input type="hidden" name="id" value={lesson.id} />
                                <input type="hidden" name="direction" value="down" />
                                <button type="submit" className={iconButtonClass} disabled={lessonIndex === section.lessons.length - 1} aria-label={`下移章节 ${lesson.title}`}>
                                  <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                                </button>
                              </form>
                              <Link href={`/admin/courses/${course.id}/lessons/${lesson.id}`} className={iconButtonClass} aria-label={`编辑章节 ${lesson.title}`}>
                                <Pencil className="h-3.5 w-3.5" aria-hidden />
                              </Link>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <details className="mt-3">
                    <summary className="cursor-pointer text-[11px] font-medium text-sky-700 hover:underline dark:text-sky-300">
                      <Plus className="mr-1 inline h-3.5 w-3.5" aria-hidden />
                      在此分组新增章节
                    </summary>
                    <form action={createLessonAction} className="mt-2 grid gap-2 rounded-lg border border-[color:var(--border)] bg-[color:var(--surface-subtle)] p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_90px_auto]">
                      <input type="hidden" name="csrfToken" value={csrfToken} />
                      <input type="hidden" name="courseId" value={course.id} />
                      <input type="hidden" name="sectionId" value={section.id} />
                      <input name="title" required maxLength={200} placeholder="章节标题" aria-label="新章节标题" className="admin-input h-9 text-xs" />
                      <input name="slug" required maxLength={160} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" placeholder="chapter-slug" aria-label="新章节 slug" className="admin-input h-9 font-mono text-xs" />
                      <input name="estimatedMinutes" type="number" min={1} max={600} defaultValue={15} aria-label="预计学习分钟" className="admin-input h-9 text-xs" />
                      <Button type="submit" variant="outline" size="sm" className="h-9">创建草稿</Button>
                    </form>
                  </details>
                </section>
              ))}
            </div>

            <div className="border-t border-[color:var(--border)] bg-[color:var(--surface-subtle)] p-4">
              <form action={saveSectionAction} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto]">
                <input type="hidden" name="csrfToken" value={csrfToken} />
                <input type="hidden" name="courseId" value={course.id} />
                <input name="title" required maxLength={200} placeholder="新分组标题，例如：模块一 · 基础" aria-label="新分组标题" className="admin-input h-9 text-xs" />
                <input name="summary" maxLength={500} placeholder="分组摘要（可选）" aria-label="新分组摘要" className="admin-input h-9 text-xs" />
                <Button type="submit" size="sm" className="h-9">
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  新增分组
                </Button>
              </form>
            </div>
          </section>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-5 xl:self-start">
          <section className="admin-card p-4">
            <h2 className="text-sm font-semibold">发布前检查</h2>
            <div className="mt-3 space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[color:var(--muted)]">课程分组</span>
                <span className="font-medium tabular-nums">{readiness.sectionCount}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[color:var(--muted)]">已发布章节</span>
                <span className="font-medium tabular-nums">{readiness.publishedLessonCount} / {readiness.totalLessonCount}</span>
              </div>
              <div className={`flex items-start gap-2 rounded-md border p-2 ${readiness.ready ? "border-emerald-300/70 bg-emerald-50 text-emerald-800 dark:border-emerald-700/60 dark:bg-emerald-950/30 dark:text-emerald-200" : "border-amber-300/70 bg-amber-50 text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200"}`}>
                {readiness.ready ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5" aria-hidden /> : <TriangleAlert className="mt-0.5 h-3.5 w-3.5" aria-hidden />}
                <span className="leading-5">{readiness.ready ? "满足发布条件：至少一个分组，且至少一个章节已发布。" : "尚不满足发布条件：至少需要一个分组和一个已发布章节。"}</span>
              </div>
            </div>

            <div className="mt-4 space-y-2 border-t border-[color:var(--border)] pt-3">
              {course.status === CourseStatus.DRAFT ? (
                <form action={transitionCourseAction}>
                  <input type="hidden" name="csrfToken" value={csrfToken} />
                  <input type="hidden" name="id" value={course.id} />
                  <input type="hidden" name="expectedVersion" value={course.version} />
                  <input type="hidden" name="operation" value="publish" />
                  <Button type="submit" size="sm" className="w-full" disabled={!readiness.ready}>
                    <Send className="h-3.5 w-3.5" aria-hidden />
                    发布课程
                  </Button>
                </form>
              ) : null}
              {course.status === CourseStatus.PUBLISHED ? (
                <form action={transitionCourseAction}>
                  <input type="hidden" name="csrfToken" value={csrfToken} />
                  <input type="hidden" name="id" value={course.id} />
                  <input type="hidden" name="expectedVersion" value={course.version} />
                  <input type="hidden" name="operation" value="archive" />
                  <Button type="submit" variant="outline" size="sm" className="w-full">
                    <Archive className="h-3.5 w-3.5" aria-hidden />
                    归档课程
                  </Button>
                </form>
              ) : null}
              {course.status === CourseStatus.ARCHIVED ? (
                <>
                  <form action={transitionCourseAction}>
                    <input type="hidden" name="csrfToken" value={csrfToken} />
                    <input type="hidden" name="id" value={course.id} />
                    <input type="hidden" name="expectedVersion" value={course.version} />
                    <input type="hidden" name="operation" value="restore" />
                    <Button type="submit" variant="outline" size="sm" className="w-full">
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                      恢复为草稿
                    </Button>
                  </form>
                  <form action={transitionCourseAction}>
                    <input type="hidden" name="csrfToken" value={csrfToken} />
                    <input type="hidden" name="id" value={course.id} />
                    <input type="hidden" name="expectedVersion" value={course.version} />
                    <input type="hidden" name="operation" value="publish" />
                    <Button type="submit" size="sm" className="w-full" disabled={!readiness.ready}>
                      <Send className="h-3.5 w-3.5" aria-hidden />
                      重新发布
                    </Button>
                  </form>
                </>
              ) : null}
            </div>
          </section>

          <section className="admin-card p-4 text-[11px] leading-5 text-[color:var(--muted)]">
            <h2 className="mb-2 text-sm font-semibold text-[color:var(--foreground)]">课程状态机</h2>
            <p>草稿 → 已发布：校验分组与已发布章节。</p>
            <p>已发布 → 已归档：全课程公开查询立即隐藏。</p>
            <p>已归档 → 草稿 / 已发布：恢复或重新发布。</p>
            <p className="mt-2 text-[10px]">归档不会改变章节自身状态；恢复为草稿后，原本已发布章节仍保持发布，但课程未发布前不会公开。</p>
          </section>

          <section className="admin-card p-4">
            <h2 className="text-sm font-semibold">结构概览</h2>
            <div className="mt-3 flex items-center gap-2 text-[11px] text-[color:var(--muted)]">
              <BookOpen className="h-3.5 w-3.5" aria-hidden />
              <span>{course.sectionCount} 个分组</span>
            </div>
            <div className="mt-2 flex items-center gap-2 text-[11px] text-[color:var(--muted)]">
              <FileText className="h-3.5 w-3.5" aria-hidden />
              <span>{course.lessonCount} 个章节 · {course.publishedLessonCount} 个已发布</span>
            </div>
            <div className="mt-2 flex items-center gap-2 text-[11px] text-[color:var(--muted)]">
              <Clock className="h-3.5 w-3.5" aria-hidden />
              <span>更新于 {formatAdminDate(course.updatedAt)}</span>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
