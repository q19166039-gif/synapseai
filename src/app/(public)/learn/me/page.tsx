import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight, BookOpenCheck, ClipboardCheck, CircleAlert, FolderOpen, History, Target } from "lucide-react";
import { formatAdminDateTime } from "@/lib/admin-format";
import { plainTextExcerpt } from "@/lib/markdown";
import { requireLearnerPage } from "@/server/auth/guard";
import { getPersonalDashboard } from "@/server/learning/progress";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "我的学习",
  robots: { index: false, follow: false },
};

function percent(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 100)}%`;
}

function RateCard({
  title,
  accuracy,
  correct,
  attempts,
  muted,
}: {
  title: string;
  accuracy: number | null;
  correct: number;
  attempts: number;
  muted: string;
}) {
  return (
    <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
      <p className="text-xs font-medium text-[color:var(--muted)]">{title}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{percent(accuracy)}</p>
      <p className="mt-1 text-[11px] text-[color:var(--muted)]">{correct} / {attempts} 题</p>
      <p className="mt-2 text-[10px] leading-5 text-[color:var(--muted)]">{muted}</p>
    </div>
  );
}

export default async function MyLearningPage() {
  const session = await requireLearnerPage("/learn/me");
  const data = await getPersonalDashboard(session.user.id);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:py-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-sky-700 dark:text-sky-300">My Learning</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">我的学习</h1>
          <p className="mt-2 text-sm text-[color:var(--muted)]">只显示当前账户的学习进度与答题记录。</p>
        </div>
        <Link
          href="/learn/me/wrong-answers"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[color:var(--border)] px-3.5 text-xs font-medium hover:border-sky-300"
        >
          <CircleAlert className="h-3.5 w-3.5" aria-hidden />
          错题本
          {data.stats.pendingWrongAnswers > 0 ? (
            <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-200">
              {data.stats.pendingWrongAnswers}
            </span>
          ) : null}
        </Link>
      </header>

      {data.continueLearning ? (
        <section className="mt-6 rounded-2xl border border-sky-200/70 bg-sky-50/60 p-5 dark:border-sky-800/60 dark:bg-sky-950/25">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-sky-700 dark:text-sky-300">继续学习</p>
          <p className="mt-2 text-xs text-[color:var(--muted)]">{data.continueLearning.courseTitle}</p>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">{data.continueLearning.lessonTitle}</h2>
            <Link
              href={`/learn/${data.continueLearning.courseSlug}/${data.continueLearning.lessonSlug}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              继续学习 <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
          {data.continueLearning.lastViewedAt ? (
            <p className="mt-2 text-[10px] text-[color:var(--muted)]">最近阅读 {formatAdminDateTime(data.continueLearning.lastViewedAt)}</p>
          ) : (
            <p className="mt-2 text-[10px] text-[color:var(--muted)]">还没有学习记录，从第一节课开始。</p>
          )}
        </section>
      ) : (
        <section className="mt-6 rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-5">
          <h2 className="text-sm font-semibold">暂时没有已发布课程</h2>
          <p className="mt-1 text-xs text-[color:var(--muted)]">管理员发布课程后，这里会显示继续学习入口。</p>
        </section>
      )}

      <section aria-labelledby="stats-title" className="mt-8">
        <h2 id="stats-title" className="text-sm font-semibold">学习概览</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
            <p className="text-xs text-[color:var(--muted)]">累计答题</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{data.stats.totalAttempts}</p>
          </div>
          <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
            <p className="text-xs text-[color:var(--muted)]">待复习错题</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums text-rose-700 dark:text-rose-300">{data.stats.pendingWrongAnswers}</p>
          </div>
          <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
            <p className="text-xs text-[color:var(--muted)]">已订正错题</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">{data.stats.correctedWrongAnswers}</p>
          </div>
          <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
            <p className="text-xs text-[color:var(--muted)]">已学习课程</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{data.recentCourses.length}</p>
          </div>
          <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
            <p className="text-xs text-[color:var(--muted)]">已完成章节</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">
              {data.recentCourses.reduce((sum, course) => sum + course.completedLessons, 0)}
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="accuracy-title" className="mt-8">
        <h2 id="accuracy-title" className="text-sm font-semibold">正确率（首次与重复练习分开统计）</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <RateCard
            title="首次答题正确率"
            accuracy={data.stats.firstAccuracy}
            correct={data.stats.firstCorrectCount}
            attempts={data.stats.firstAttemptCount}
            muted="每题第一次提交计入；反复刷题不会抬高这个指标。"
          />
          <RateCard
            title="重复练习正确率"
            accuracy={data.stats.repeatAccuracy}
            correct={data.stats.repeatCorrectCount}
            attempts={data.stats.repeatAttemptCount}
            muted="同一题第 2 次及以后提交计入；用于复习进步，不代表首次掌握。"
          />
        </div>
      </section>

      <section aria-labelledby="courses-title" className="mt-8">
        <h2 id="courses-title" className="text-sm font-semibold">已学习课程</h2>
        {data.recentCourses.length === 0 ? (
          <div className="mt-3 rounded-xl border border-dashed border-[color:var(--border)] p-6 text-center text-xs text-[color:var(--muted)]">
            还没有课程学习记录。打开课程并手动完成章节后，这里会显示完成比例。
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            {data.recentCourses.map((course) => (
              <div key={course.courseId} className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">{course.courseTitle}</p>
                    <p className="mt-1 text-[10px] text-[color:var(--muted)]">
                      {course.completedLessons}/{course.totalLessons} 节已完成 · 最近 {formatAdminDateTime(course.lastViewedAt)}
                    </p>
                  </div>
                  <Link href={`/learn/${course.courseSlug}`} className="text-xs text-sky-700 hover:underline dark:text-sky-300">课程目录</Link>
                </div>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[color:var(--border)]">
                  <div className="h-full rounded-full bg-sky-500" style={{ width: `${Math.round(course.progress * 100)}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="recent-title" className="mt-8 grid gap-5 lg:grid-cols-2">
        <div>
          <h2 id="recent-title" className="text-sm font-semibold">最近学习记录</h2>
          {data.recentLessons.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-[color:var(--border)] p-5 text-xs text-[color:var(--muted)]">暂无记录。</p>
          ) : (
            <ul className="mt-3 divide-y divide-[color:var(--border)] rounded-xl border border-[color:var(--border)] bg-[color:var(--card)]">
              {data.recentLessons.map((lesson) => (
                <li key={`${lesson.courseSlug}/${lesson.lessonSlug}`}>
                  <Link href={`/learn/${lesson.courseSlug}/${lesson.lessonSlug}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sky-50/60 dark:hover:bg-sky-950/25">
                    {lesson.status === "COMPLETED" ? (
                      <BookOpenCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                    ) : (
                      <FolderOpen className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium">{lesson.lessonTitle}</span>
                      <span className="mt-0.5 block truncate text-[10px] text-[color:var(--muted)]">
                        {lesson.courseTitle} · {lesson.status === "COMPLETED" ? "已完成" : "学习中"} · {formatAdminDateTime(lesson.lastViewedAt)}
                      </span>
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[color:var(--muted)]" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <h2 className="text-sm font-semibold">最近答题</h2>
          {data.recentAttempts.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-[color:var(--border)] p-5 text-xs text-[color:var(--muted)]">还没有保存的答题记录。</p>
          ) : (
            <ul className="mt-3 divide-y divide-[color:var(--border)] rounded-xl border border-[color:var(--border)] bg-[color:var(--card)]">
              {data.recentAttempts.map((attempt) => (
                <li key={attempt.id} className="flex items-start gap-3 px-4 py-3">
                  {attempt.correct ? (
                    <ClipboardCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                  ) : (
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-xs leading-5">{plainTextExcerpt(attempt.promptSnapshot, 70)}</p>
                    <p className="mt-1 text-[10px] text-[color:var(--muted)]">
                      {attempt.correct ? "正确" : "错误"} · {attempt.lesson.course.title} / {attempt.lesson.title} · {formatAdminDateTime(attempt.submittedAt)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="mt-8 rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4 text-[11px] leading-6 text-[color:var(--muted)]">
        <p className="flex items-center gap-1.5 font-medium text-[color:var(--foreground)]">
          <Target className="h-3.5 w-3.5" aria-hidden /> 学习口径
        </p>
        <p className="mt-1">阅读只会留下“学习中”和最近阅读时间；必须点击章节底部“标记本章完成”，才算完成。首次正确率只统计每题第一次提交，重复练习正确率单独统计。</p>
        <p className="mt-2 inline-flex items-center gap-1.5"><History className="h-3.5 w-3.5" aria-hidden /> 答题快照不会随后台改题变化。</p>
      </section>
    </div>
  );
}
