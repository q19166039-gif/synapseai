import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, BookOpen, CheckCircle2, Clock3, ListChecks } from "lucide-react";
import { cache } from "react";
import { ArticleEnhancers } from "@/components/public/article-enhancers";
import { ArticleToc } from "@/components/public/article-toc";
import { ExercisePlayer, type ExercisePlayerItem } from "@/components/public/exercise-player";
import { LearningTracker } from "@/components/public/learning-tracker";
import { LessonCompletionForm } from "@/components/public/lesson-completion-form";
import { MARKDOWN_LIMITS, MarkdownRenderError, plainTextExcerpt, renderMarkdown } from "@/lib/markdown";
import type { RenderedMarkdown } from "@/lib/markdown";
import { slugSchema } from "@/lib/validation";
import { getPublicLessonPage } from "@/server/learning/service";
import { getLessonCourseProgress, getLessonProgressState } from "@/server/learning/progress";
import { getCurrentSession } from "@/server/auth/session";
import { getCsrfToken } from "@/server/auth/csrf";
import { listPublicExercisesForLesson, type PublicExercise } from "@/server/exercises/service";

export const dynamic = "force-dynamic";

const getPage = cache(async (courseSlug: string, lessonSlug: string) => getPublicLessonPage(courseSlug, lessonSlug));

function objectivesList(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 12);
}

async function renderExercise(exercise: PublicExercise): Promise<ExercisePlayerItem> {
  try {
    const rendered = await renderMarkdown(exercise.prompt);
    return { ...exercise, promptHtml: rendered.html, promptRenderFailed: false };
  } catch {
    return { ...exercise, promptHtml: "", promptRenderFailed: true };
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ courseSlug: string; lessonSlug: string }>;
}): Promise<Metadata> {
  const { courseSlug, lessonSlug } = await params;
  const courseParsed = slugSchema.safeParse(courseSlug);
  const lessonParsed = slugSchema.safeParse(lessonSlug);
  if (!courseParsed.success || !lessonParsed.success) {
    return { title: "章节不存在", robots: { index: false, follow: false } };
  }
  const page = await getPage(courseParsed.data, lessonParsed.data);
  if (!page) return { title: "章节不存在", robots: { index: false, follow: false } };
  const description = page.lesson.summary || plainTextExcerpt(page.lesson.content, 160);
  return {
    title: `${page.lesson.title} · ${page.course.title}`,
    description,
    alternates: { canonical: `/learn/${page.course.slug}/${page.lesson.slug}` },
    openGraph: {
      type: "article",
      title: page.lesson.title,
      description,
      url: `/learn/${page.course.slug}/${page.lesson.slug}`,
      publishedTime: page.lesson.publishedAt?.toISOString(),
    },
    twitter: { card: "summary", title: page.lesson.title, description },
    robots: { index: true, follow: true },
  };
}

function CourseNav({
  course,
  activeSlug,
  className,
}: {
  course: NonNullable<Awaited<ReturnType<typeof getPublicLessonPage>>>["course"];
  activeSlug: string;
  className?: string;
}) {
  let index = 0;
  return (
    <nav aria-label="课程目录" className={className}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-[color:var(--muted)]">Course</p>
        <Link href={`/learn/${course.slug}`} className="text-[10px] text-sky-700 hover:underline dark:text-sky-300">课程首页</Link>
      </div>
      <p className="text-sm font-semibold leading-5">{course.title}</p>
      <div className="mt-3 max-h-[calc(100vh-12rem)] space-y-4 overflow-y-auto pr-1">
        {course.sections.map((section) => (
          <div key={section.id}>
            <p className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-[color:var(--muted)]">{section.title}</p>
            <ol className="space-y-0.5">
              {section.lessons.map((lesson) => {
                index += 1;
                const active = lesson.slug === activeSlug;
                return (
                  <li key={lesson.id}>
                    <Link
                      href={`/learn/${course.slug}/${lesson.slug}`}
                      aria-current={active ? "page" : undefined}
                      className={`flex items-start gap-2 rounded-md px-2 py-1.5 text-xs leading-5 transition-colors ${
                        active
                          ? "bg-sky-50 font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200"
                          : "text-[color:var(--muted)] hover:bg-sky-50/70 hover:text-sky-800 dark:hover:bg-sky-950/30 dark:hover:text-sky-200"
                      }`}
                    >
                      <span className="mt-0.5 w-5 shrink-0 font-mono text-[10px] tabular-nums opacity-70">{String(index).padStart(2, "0")}</span>
                      <span className="min-w-0">{lesson.title}</span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
    </nav>
  );
}

export default async function LessonPage({
  params,
}: {
  params: Promise<{ courseSlug: string; lessonSlug: string }>;
}) {
  const { courseSlug, lessonSlug } = await params;
  const courseParsed = slugSchema.safeParse(courseSlug);
  const lessonParsed = slugSchema.safeParse(lessonSlug);
  if (!courseParsed.success || !lessonParsed.success) notFound();
  const page = await getPage(courseParsed.data, lessonParsed.data);
  if (!page) notFound();

  const [exercises, session] = await Promise.all([
    listPublicExercisesForLesson(page.course.slug, page.lesson.slug),
    getCurrentSession(),
  ]);
  const [renderedExercises, rendered] = await Promise.all([
    Promise.all(exercises.map(renderExercise)),
    renderMarkdown(page.lesson.content).catch((error: unknown) => {
      if (error instanceof MarkdownRenderError) return error;
      throw error;
    }),
  ]);
  const [lessonProgress, courseProgress, csrfToken] = session
    ? await Promise.all([
        getLessonProgressState(session.user.id, page.lesson.id),
        getLessonCourseProgress(session.user.id, page.course.id),
        getCsrfToken(),
      ])
    : [{ status: "NOT_STARTED" as const, completedAt: null }, { completedLessons: 0, totalLessons: 0, progress: 0 }, ""];
  const renderFailure = rendered instanceof MarkdownRenderError ? rendered : null;
  const renderedContent: RenderedMarkdown | null = rendered instanceof MarkdownRenderError ? null : rendered;
  const renderFailureMessage =
    renderFailure?.code === "CONTENT_TOO_LARGE"
      ? `章节正文超过 ${MARKDOWN_LIMITS.maxBytes / 1000} KB 安全上限，已停止渲染。请联系管理员精简正文。`
      : "当前渲染任务过多，请稍后刷新重试。";
  const objectives = objectivesList(page.lesson.learningObjectives ?? "");
  const toc = renderedContent?.toc ?? [];

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 py-8 sm:py-10">
      <div className="xl:grid xl:grid-cols-[250px_minmax(0,860px)_200px] xl:items-start xl:gap-8">
        <aside className="hidden xl:sticky xl:top-20 xl:block self-start" aria-label="课程目录">
          <CourseNav course={page.course} activeSlug={page.lesson.slug} />
        </aside>

        <article className="min-w-0">
          <nav aria-label="面包屑" className="text-xs text-[color:var(--muted)]">
            <Link href="/" className="hover:text-sky-700 dark:hover:text-sky-300">首页</Link>
            <span className="mx-1.5">/</span>
            <Link href="/learn" className="hover:text-sky-700 dark:hover:text-sky-300">学习中心</Link>
            <span className="mx-1.5">/</span>
            <Link href={`/learn/${page.course.slug}`} className="hover:text-sky-700 dark:hover:text-sky-300">{page.course.title}</Link>
            <span className="mx-1.5">/</span>
            <span aria-current="page">{page.lesson.title}</span>
          </nav>

          <details className="mt-4 rounded-lg border border-[color:var(--border)] p-3 xl:hidden">
            <summary className="cursor-pointer text-xs font-medium">课程目录：{page.course.title}</summary>
            <CourseNav course={page.course} activeSlug={page.lesson.slug} className="mt-3" />
          </details>

          <header className="mt-6">
            <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-sky-700 dark:text-sky-300">{page.lesson.section.title}</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">{page.lesson.title}</h1>
            {page.lesson.summary ? <p className="mt-3 text-sm leading-7 text-[color:var(--muted)]">{page.lesson.summary}</p> : null}
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[color:var(--muted)]">
              <span className="inline-flex items-center gap-1"><BookOpen className="h-3.5 w-3.5" aria-hidden />{page.course.title}</span>
              <span className="inline-flex items-center gap-1"><Clock3 className="h-3.5 w-3.5" aria-hidden />约 {page.lesson.estimatedMinutes} 分钟</span>
              <span className="inline-flex items-center gap-1"><ListChecks className="h-3.5 w-3.5" aria-hidden />{exercises.length} 道章节练习</span>
              {session ? (
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                  课程已完成 {courseProgress.completedLessons}/{courseProgress.totalLessons}
                </span>
              ) : null}
            </div>
            {session ? (
              <p className="mt-3 text-[11px] text-[color:var(--muted)]">
                已登录。学习记录只属于当前账户；阅读会自动更新最近学习，但只有手动点击才会标记完成。
                <Link href="/learn/me" className="ml-2 text-sky-700 hover:underline dark:text-sky-300">我的学习</Link>
              </p>
            ) : (
              <p className="mt-3 text-[11px] text-[color:var(--muted)]">
                当前为匿名阅读，问答即时判定但不保存历史。
                <Link href={`/login?next=${encodeURIComponent(`/learn/${page.course.slug}/${page.lesson.slug}`)}`} className="ml-2 text-sky-700 hover:underline dark:text-sky-300">登录后保存进度</Link>
              </p>
            )}
          </header>

          {objectives.length > 0 ? (
            <section aria-labelledby="objectives-title" className="mt-6 rounded-xl border border-sky-200/70 bg-sky-50/60 p-4 dark:border-sky-800/60 dark:bg-sky-950/25">
              <h2 id="objectives-title" className="text-xs font-semibold text-sky-800 dark:text-sky-200">学习目标</h2>
              <ul className="mt-2 space-y-1 text-xs leading-6 text-[color:var(--muted)]">
                {objectives.map((objective) => (
                  <li key={objective} className="flex gap-2"><span aria-hidden className="text-sky-600 dark:text-sky-400">•</span><span>{objective}</span></li>
                ))}
              </ul>
            </section>
          ) : null}

          {renderFailure ? (
            <div role="alert" className="mt-6 rounded-lg border border-amber-300/70 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100">
              {renderFailureMessage}
            </div>
          ) : renderedContent ? (
            <>
              <div className="article-body mt-6" dangerouslySetInnerHTML={{ __html: renderedContent.html }} />
              <ArticleEnhancers key={page.lesson.id} postKey={page.lesson.id} />
            </>
          ) : null}

          <LearningTracker authenticated={Boolean(session)} courseSlug={page.course.slug} lessonSlug={page.lesson.slug} />

          <ExercisePlayer exercises={renderedExercises} courseSlug={page.course.slug} lessonSlug={page.lesson.slug} authenticated={Boolean(session)} />

          {session ? <LessonCompletionForm status={lessonProgress.status} courseSlug={page.course.slug} lessonSlug={page.lesson.slug} csrfToken={csrfToken} /> : null}

          <nav aria-label="章节导航" className="mt-10 grid gap-3 border-t border-[color:var(--border)] pt-5 sm:grid-cols-2">
            {page.previous ? (
              <Link href={`/learn/${page.course.slug}/${page.previous.slug}`} className="group rounded-lg border border-[color:var(--border)] p-3 transition-colors hover:border-sky-300">
                <span className="inline-flex items-center gap-1 text-[10px] text-[color:var(--muted)]"><ArrowLeft className="h-3 w-3" aria-hidden />上一节</span>
                <span className="mt-1 block text-sm font-medium group-hover:text-sky-700 dark:group-hover:text-sky-300">{page.previous.title}</span>
              </Link>
            ) : <span />}
            {page.next ? (
              <Link href={`/learn/${page.course.slug}/${page.next.slug}`} className="group rounded-lg border border-[color:var(--border)] p-3 text-right transition-colors hover:border-sky-300">
                <span className="inline-flex items-center gap-1 text-[10px] text-[color:var(--muted)]">下一节<ArrowRight className="h-3 w-3" aria-hidden /></span>
                <span className="mt-1 block text-sm font-medium group-hover:text-sky-700 dark:group-hover:text-sky-300">{page.next.title}</span>
              </Link>
            ) : null}
          </nav>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
            <Link href={`/learn/${page.course.slug}`} className="inline-flex items-center gap-1.5 text-xs text-[color:var(--muted)] hover:text-sky-700 dark:hover:text-sky-300">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> 返回课程目录
            </Link>
            <Link href="/learn" className="text-xs text-[color:var(--muted)] hover:text-sky-700 dark:hover:text-sky-300">全部课程</Link>
          </div>
        </article>

        <aside className="hidden xl:sticky xl:top-20 xl:block self-start" aria-label="本页目录">
          <ArticleToc key={page.lesson.id} items={toc} />
        </aside>
      </div>
    </div>
  );
}
