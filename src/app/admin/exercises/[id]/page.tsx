import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowDown, ArrowLeft, ArrowUp, Eye, Link2, Trash2 } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/content-ui";
import { ConfirmSubmitButton } from "@/components/admin/confirm-submit-button";
import { ExerciseEditor } from "@/components/admin/exercise-editor";
import { ExerciseResultBanner, ExerciseStatusBadge, ExerciseTypeBadge } from "@/components/admin/exercise-ui";
import { Button } from "@/components/ui/button";
import { getCsrfToken } from "@/server/auth/csrf";
import { requireAdminPage } from "@/server/auth/guard";
import { getAdminExerciseDetail, listAdminLessonOptions } from "@/server/exercises/service";
import {
  addLessonExerciseAction,
  moveLessonExerciseAction,
  removeLessonExerciseAction,
  transitionExerciseAction,
} from "@/server/exercises/actions";
import { EXERCISE_STATUS_LABELS } from "@/lib/exercise-labels";
import { formatAdminDateTime } from "@/lib/admin-format";
import { COURSE_STATUS_META } from "@/components/admin/course-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "习题详情" };

function one(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function answerSummary(detail: NonNullable<Awaited<ReturnType<typeof getAdminExerciseDetail>>>): string {
  if (detail.type === "TRUE_FALSE") {
    const data = detail.answerData as { kind?: string; value?: unknown } | null;
    return data?.kind === "boolean" && typeof data.value === "boolean" ? (data.value ? "正确" : "错误") : "未配置";
  }
  if (detail.type === "FILL_BLANK") {
    const data = detail.answerData as { kind?: string; answers?: unknown } | null;
    return data?.kind === "fill" && Array.isArray(data.answers) ? data.answers.join(" / ") : "未配置";
  }
  const correct = detail.choices.filter((choice) => choice.isCorrect).length;
  return `${correct} 个正确选项 / ${detail.choices.length} 个选项`;
}

export default async function ExerciseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) notFound();
  await requireAdminPage(`/admin/exercises/${id}`);
  const [detail, options, csrfToken] = await Promise.all([
    getAdminExerciseDetail(id),
    listAdminLessonOptions(),
    getCsrfToken(),
  ]);
  if (!detail) notFound();
  const raw = await searchParams;

  return (
    <div className="space-y-5">
      <Link href="/admin/exercises" className="inline-flex items-center gap-1.5 text-xs text-[color:var(--muted)] hover:text-[color:var(--accent)]">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> 返回习题列表
      </Link>
      <AdminPageHeader
        eyebrow="Exercise detail"
        title="习题详情"
        description={`独立习题 ID：${detail.id}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExerciseTypeBadge type={detail.type} />
            <ExerciseStatusBadge status={detail.status} />
            <span className="rounded-md border border-[color:var(--border)] px-2 py-0.5 font-mono text-[10px] text-[color:var(--muted)]">v{detail.version}</span>
            <Link href={`/admin/exercises/${detail.id}/preview`}>
              <Button variant="outline" size="sm"><Eye className="h-4 w-4" aria-hidden />预览</Button>
            </Link>
          </div>
        }
      />

      <ExerciseResultBanner result={one(raw.result)} />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
        <section className="admin-card p-4 sm:p-5">
          <ExerciseEditor exercise={detail} csrfToken={csrfToken} />
        </section>

        <div className="space-y-4">
          <section className="admin-card p-4">
            <h2 className="text-xs font-semibold">生命周期</h2>
            <p className="mt-1 text-[10px] leading-5 text-[color:var(--muted)]">
              DRAFT → PUBLISHED → ARCHIVED；恢复只能回到草稿。发布前会按题型校验正确答案。
            </p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-[color:var(--muted)]">
              <span>当前：{EXERCISE_STATUS_LABELS[detail.status]}</span>
              <span>更新：{formatAdminDateTime(detail.updatedAt)}</span>
              {detail.publishedAt ? <span>首次发布：{formatAdminDateTime(detail.publishedAt)}</span> : null}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {detail.status === "DRAFT" ? (
                <form action={transitionExerciseAction}>
                  <input type="hidden" name="csrfToken" value={csrfToken} />
                  <input type="hidden" name="id" value={detail.id} />
                  <input type="hidden" name="expectedVersion" value={detail.version} />
                  <input type="hidden" name="operation" value="publish" />
                  <ConfirmSubmitButton confirmText="发布后该习题会立即出现在公开章节练习与判题接口。确认发布？">发布习题</ConfirmSubmitButton>
                </form>
              ) : null}
              {detail.status === "PUBLISHED" ? (
                <form action={transitionExerciseAction}>
                  <input type="hidden" name="csrfToken" value={csrfToken} />
                  <input type="hidden" name="id" value={detail.id} />
                  <input type="hidden" name="expectedVersion" value={detail.version} />
                  <input type="hidden" name="operation" value="archive" />
                  <ConfirmSubmitButton confirmText="归档后该习题会立即从公开章节练习与判题接口隐藏。确认归档？">归档习题</ConfirmSubmitButton>
                </form>
              ) : null}
              {detail.status === "ARCHIVED" ? (
                <form action={transitionExerciseAction}>
                  <input type="hidden" name="csrfToken" value={csrfToken} />
                  <input type="hidden" name="id" value={detail.id} />
                  <input type="hidden" name="expectedVersion" value={detail.version} />
                  <input type="hidden" name="operation" value="restore" />
                  <ConfirmSubmitButton confirmText="恢复为草稿后可继续编辑，但不会自动重新公开。确认恢复？">恢复为草稿</ConfirmSubmitButton>
                </form>
              ) : null}
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-2 border-t border-[color:var(--border)] pt-3 text-[10px]">
              <div><dt className="text-[color:var(--muted)]">答案摘要</dt><dd className="mt-0.5 text-xs">{answerSummary(detail)}</dd></div>
              <div><dt className="text-[color:var(--muted)]">章节关联</dt><dd className="mt-0.5 text-xs">{detail.lessonLinks.length} 个</dd></div>
            </dl>
            {detail.status === "PUBLISHED" ? (
              <p className="mt-3 rounded-lg border border-amber-300/60 bg-amber-50 px-2.5 py-2 text-[10px] leading-5 text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200">
                已发布题目禁止自动保存；修改题干、选项、答案或解析时必须点击“显式保存”，保存后版本递增并立即影响公开内容。
              </p>
            ) : null}
          </section>

          <section className="admin-card p-4">
            <div className="flex items-center gap-1.5">
              <Link2 className="h-4 w-4 text-[color:var(--muted)]" aria-hidden />
              <h2 className="text-xs font-semibold">章节关联</h2>
              <span className="ml-auto text-[10px] text-[color:var(--muted)]">{detail.lessonLinks.length} 个</span>
            </div>
            {detail.lessonLinks.length === 0 ? (
              <p className="mt-2 text-[10px] leading-5 text-[color:var(--muted)]">尚未关联章节。未关联的已发布习题仍不会出现在公开章节练习中。</p>
            ) : (
              <ol className="mt-3 space-y-2">
                {detail.lessonLinks.map((link, index) => (
                  <li key={link.id} className="rounded-lg border border-[color:var(--border)] p-2.5">
                    <p className="text-[10px] text-[color:var(--muted)]">{link.courseTitle} / {link.sectionTitle}</p>
                    <p className="mt-0.5 text-xs font-medium">{link.lessonTitle}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      <span className="mr-auto font-mono text-[9px] text-[color:var(--muted)]">#{link.sortOrder + 1}</span>
                      <form action={moveLessonExerciseAction}>
                        <input type="hidden" name="csrfToken" value={csrfToken} />
                        <input type="hidden" name="exerciseId" value={detail.id} />
                        <input type="hidden" name="linkId" value={link.id} />
                        <input type="hidden" name="direction" value="up" />
                        <Button type="submit" variant="ghost" size="sm" disabled={index === 0} className="h-7 w-7 p-0" aria-label="上移关联"><ArrowUp className="h-3.5 w-3.5" /></Button>
                      </form>
                      <form action={moveLessonExerciseAction}>
                        <input type="hidden" name="csrfToken" value={csrfToken} />
                        <input type="hidden" name="exerciseId" value={detail.id} />
                        <input type="hidden" name="linkId" value={link.id} />
                        <input type="hidden" name="direction" value="down" />
                        <Button type="submit" variant="ghost" size="sm" disabled={index === detail.lessonLinks.length - 1} className="h-7 w-7 p-0" aria-label="下移关联"><ArrowDown className="h-3.5 w-3.5" /></Button>
                      </form>
                      <form action={removeLessonExerciseAction}>
                        <input type="hidden" name="csrfToken" value={csrfToken} />
                        <input type="hidden" name="exerciseId" value={detail.id} />
                        <input type="hidden" name="linkId" value={link.id} />
                        <ConfirmSubmitButton confirmText="只移除当前章节关联，不删除习题本身，也不影响其他章节复用。确认移除？">
                          <Trash2 className="mr-1 h-3.5 w-3.5" aria-hidden />移除
                        </ConfirmSubmitButton>
                      </form>
                    </div>
                  </li>
                ))}
              </ol>
            )}

            <div className="mt-4 border-t border-[color:var(--border)] pt-3">
              <p className="text-[10px] font-medium">关联到章节</p>
              <div className="mt-2 space-y-2">
                {options.map((course) => {
                  const lessons = course.sections.flatMap((section) => section.lessons.map((lesson) => ({ ...lesson, sectionTitle: section.title })));
                  if (lessons.length === 0) return null;
                  return (
                    <form key={course.courseId} action={addLessonExerciseAction} className="rounded-lg border border-[color:var(--border)] p-2">
                      <input type="hidden" name="csrfToken" value={csrfToken} />
                      <input type="hidden" name="exerciseId" value={detail.id} />
                      <input type="hidden" name="courseId" value={course.courseId} />
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-medium">{course.courseTitle}</span>
                        <span className="text-[9px] text-[color:var(--muted)]">{COURSE_STATUS_META[course.courseStatus].label}</span>
                      </div>
                      <div className="mt-1.5 flex gap-1.5">
                        <select name="lessonId" required className="admin-select min-w-0 flex-1 text-[10px]" aria-label={`${course.courseTitle} 的章节`}>
                          <option value="">选择章节…</option>
                          {lessons.map((lesson) => (
                            <option key={lesson.id} value={lesson.id}>{lesson.sectionTitle} / {lesson.title}（{COURSE_STATUS_META[lesson.status].label}）</option>
                          ))}
                        </select>
                        <Button type="submit" variant="outline" size="sm" className="h-9 shrink-0 px-2 text-[10px]">关联</Button>
                      </div>
                    </form>
                  );
                })}
                {options.every((course) => course.sections.every((section) => section.lessons.length === 0)) ? (
                  <p className="text-[10px] text-[color:var(--muted)]">还没有可选章节，请先在课程管理中创建章节。</p>
                ) : null}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
