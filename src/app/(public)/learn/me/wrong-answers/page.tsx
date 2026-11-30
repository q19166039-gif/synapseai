import Link from "next/link";
import type { Metadata } from "next";
import { ArrowLeft, ArrowRight, BookOpen, CircleAlert, Filter, History } from "lucide-react";
import { formatAdminDate, formatAdminDateTime } from "@/lib/admin-format";
import { formatAttemptAnswer, formatCorrectAnswer } from "@/lib/learning-format";
import { requireLearnerPage } from "@/server/auth/guard";
import { listWrongAnswerFilterOptions, listWrongAnswers } from "@/server/learning/attempts";
import { wrongAnswerFilterSchema } from "@/server/learning/schemas";
import { plainTextExcerpt } from "@/lib/markdown";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "错题本",
  robots: { index: false, follow: false },
};

function firstParam(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (Array.isArray(value) && value[0]?.trim()) return value[0].trim();
  return undefined;
}

export default async function WrongAnswersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireLearnerPage("/learn/me/wrong-answers");
  const params = await searchParams;
  const filter = wrongAnswerFilterSchema.safeParse({
    course: firstParam(params.course),
    lesson: firstParam(params.lesson),
  });
  const selected = filter.success ? filter.data : {};

  const [rows, courses] = await Promise.all([
    listWrongAnswers({ userId: session.user.id, ...selected }),
    listWrongAnswerFilterOptions(session.user.id),
  ]);
  const pendingCount = rows.filter((row) => row.status === "PENDING").length;
  const allLessons = courses.flatMap((course) =>
    course.lessons.map((lesson) => ({ ...lesson, courseTitle: course.title })),
  );

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:py-10">
      <nav aria-label="面包屑" className="text-xs text-[color:var(--muted)]">
        <Link href="/learn/me" className="inline-flex items-center gap-1 hover:text-sky-700 dark:hover:text-sky-300">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> 我的学习
        </Link>
      </nav>

      <header className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-sky-700 dark:text-sky-300">Wrong Answers</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">错题本</h1>
          <p className="mt-2 text-sm text-[color:var(--muted)]">保留每次错误当时看到的题面、答案与解析；改对不会删除历史错误。</p>
        </div>
        <span className="rounded-full border border-[color:var(--border)] px-3 py-1.5 text-xs">
          待复习 <strong className="text-rose-700 dark:text-rose-300">{pendingCount}</strong>
          <span className="mx-1.5 text-[color:var(--muted)]">/</span>
          共 {rows.length} 条
        </span>
      </header>

      <form className="mt-6 rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4" action="/learn/me/wrong-answers">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs">
            <span className="mb-1 block text-[color:var(--muted)]">课程</span>
            <select name="course" defaultValue={selected.course ?? ""} className="h-9 rounded-lg border border-[color:var(--border)] bg-transparent px-2 text-xs">
              <option value="">全部课程</option>
              {courses.map((course) => (
                <option key={course.slug} value={course.slug}>{course.title}</option>
              ))}
            </select>
          </label>
          <label className="text-xs">
            <span className="mb-1 block text-[color:var(--muted)]">章节</span>
            <select name="lesson" defaultValue={selected.lesson ?? ""} className="h-9 max-w-72 rounded-lg border border-[color:var(--border)] bg-transparent px-2 text-xs">
              <option value="">全部章节</option>
              {allLessons.map((lesson) => (
                <option key={`${lesson.courseTitle}/${lesson.slug}`} value={lesson.slug}>
                  {lesson.courseTitle} / {lesson.title}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-sky-600 px-3 text-xs font-medium text-white hover:bg-sky-500">
            <Filter className="h-3.5 w-3.5" aria-hidden /> 筛选
          </button>
          {selected.course || selected.lesson ? (
            <Link href="/learn/me/wrong-answers" className="text-xs text-[color:var(--muted)] hover:text-sky-700 dark:hover:text-sky-300">清除筛选</Link>
          ) : null}
        </div>
      </form>

      {rows.length === 0 ? (
        <div className="mt-6 rounded-xl border border-dashed border-[color:var(--border)] p-10 text-center">
          <CircleAlert className="mx-auto h-8 w-8 text-[color:var(--muted)]" aria-hidden />
          <p className="mt-3 text-sm font-medium">没有符合条件的错题</p>
          <p className="mt-1 text-xs text-[color:var(--muted)]">答错的题会自动进入这里；归档题目仍保留历史记录。</p>
          <Link href="/learn" className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg border border-[color:var(--border)] px-3 text-xs hover:border-sky-300">
            去学习中心 <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </div>
      ) : (
        <ul className="mt-6 space-y-4">
          {rows.map((row) => {
            const retryable =
              row.status === "PENDING" &&
              row.exercise.status === "PUBLISHED" &&
              row.lesson.status === "PUBLISHED" &&
              row.lesson.course.status === "PUBLISHED";
            const currentVersion = row.exercise.version;
            const historicalVersion = row.lastAttempt?.exerciseVersion;
            return (
              <li key={row.id} className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-[color:var(--muted)]">
                    <span className={`rounded-full px-2 py-0.5 font-medium ${row.status === "PENDING" ? "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-200" : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200"}`}>
                      {row.status === "PENDING" ? "待复习" : "已订正"}
                    </span>
                    <span>累计答错 {row.wrongCount} 次</span>
                    <span>首次 {formatAdminDate(row.firstWrongAt)}</span>
                    <span>最近错误 {formatAdminDate(row.lastWrongAt)}</span>
                    {row.exercise.status !== "PUBLISHED" ? (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700 dark:bg-slate-900 dark:text-slate-300">题目已归档</span>
                    ) : null}
                  </div>
                  {retryable ? (
                    <Link
                      href={`/learn/${row.lesson.course.slug}/${row.lesson.slug}#exercise-${row.exercise.id}`}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[color:var(--border)] px-2.5 text-[11px] font-medium hover:border-sky-300"
                    >
                      重新练习当前版本 <ArrowRight className="h-3 w-3" aria-hidden />
                    </Link>
                  ) : row.status === "CORRECTED" ? (
                    <span className="text-[10px] text-emerald-700 dark:text-emerald-300">
                      {row.correctedAt ? `已于 ${formatAdminDateTime(row.correctedAt)} 订正` : "已订正"}
                    </span>
                  ) : (
                    <span className="text-[10px] text-[color:var(--muted)]">题目或章节已下线，仅保留历史</span>
                  )}
                </div>

                <p className="mt-3 text-[10px] text-[color:var(--muted)]">
                  {row.lesson.course.title} / {row.lesson.title}
                  {historicalVersion ? ` · 历史题面 v${historicalVersion}` : ""}
                  {currentVersion !== historicalVersion ? ` · 当前 v${currentVersion}` : ""}
                </p>
                <h2 className="mt-1 whitespace-pre-wrap text-sm font-medium leading-6">
                  {row.lastAttempt ? plainTextExcerpt(row.lastAttempt.promptSnapshot, 300) : plainTextExcerpt(row.exercise.prompt, 300)}
                </h2>

                {row.lastAttempt ? (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-rose-200/70 bg-rose-50/60 p-3 dark:border-rose-900/50 dark:bg-rose-950/20">
                      <p className="text-[10px] font-medium text-rose-700 dark:text-rose-300">当次错误答案</p>
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-5">{formatAttemptAnswer(row.lastAttempt.submittedAnswer)}</p>
                    </div>
                    <div className="rounded-lg border border-emerald-200/70 bg-emerald-50/60 p-3 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                      <p className="text-[10px] font-medium text-emerald-700 dark:text-emerald-300">当次标准答案</p>
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-5">{formatCorrectAnswer(row.lastAttempt.correctAnswerSnapshot)}</p>
                    </div>
                  </div>
                ) : null}

                <div className="mt-3 rounded-lg bg-[color:var(--muted-bg,#f8fafc)] p-3 dark:bg-slate-900/40">
                  <p className="flex items-center gap-1 text-[10px] font-medium text-[color:var(--muted)]">
                    <BookOpen className="h-3 w-3" aria-hidden /> 历史解析
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-xs leading-6">
                    {row.lastAttempt?.explanationSnapshot?.trim() || "该次作答没有保存解析。"}
                  </p>
                </div>
                {row.lastAttempt ? (
                  <p className="mt-2 flex items-center gap-1 text-[10px] text-[color:var(--muted)]">
                    <History className="h-3 w-3" aria-hidden /> 错误记录保存于 {formatAdminDateTime(row.lastAttempt.submittedAt)}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
