import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, BookOpen, CheckCircle2, Clock3, Layers3, PlayCircle } from "lucide-react";
import { cache } from "react";
import { CourseDifficultyBadge } from "@/components/admin/course-ui";
import { getPublicCourseBySlug } from "@/server/courses/service";
import { getCurrentSession } from "@/server/auth/session";
import { getCourseLessonProgressMap } from "@/server/learning/progress";
import { slugSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

const getCourse = cache(async (slug: string) => getPublicCourseBySlug(slug));

function minutesLabel(minutes: number): string {
  if (minutes <= 0) return "时长待补充";
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`;
}

export async function generateMetadata({ params }: { params: Promise<{ courseSlug: string }> }): Promise<Metadata> {
  const { courseSlug } = await params;
  const parsed = slugSchema.safeParse(courseSlug);
  if (!parsed.success) return { title: "课程不存在", robots: { index: false, follow: false } };
  const course = await getCourse(parsed.data);
  if (!course) return { title: "课程不存在", robots: { index: false, follow: false } };
  const description = course.summary || `${course.title}：SynapseAI 公开课程，包含 ${course.lessonCount} 个章节。`;
  return {
    title: course.title,
    description,
    alternates: { canonical: `/learn/${course.slug}` },
    openGraph: { type: "website", title: course.title, description, url: `/learn/${course.slug}` },
    twitter: { card: "summary", title: course.title, description },
    robots: { index: true, follow: true },
  };
}

export default async function CoursePage({ params }: { params: Promise<{ courseSlug: string }> }) {
  const { courseSlug } = await params;
  const parsed = slugSchema.safeParse(courseSlug);
  if (!parsed.success) notFound();
  const course = await getCourse(parsed.data);
  if (!course) notFound();

  const firstLesson = course.sections[0]?.lessons[0];
  const session = await getCurrentSession();
  const lessonIds = course.sections.flatMap((section) => section.lessons.map((lesson) => lesson.id));
  const progressMap = session ? await getCourseLessonProgressMap(session.user.id, course.id, lessonIds) : new Map();
  const completedCount = lessonIds.filter((id) => progressMap.get(id)?.status === "COMPLETED").length;
  const inProgress = course.sections
    .flatMap((section) => section.lessons)
    .find((lesson) => progressMap.get(lesson.id)?.status === "IN_PROGRESS");
  const continueLesson = inProgress ?? firstLesson;
  let lessonIndex = 0;

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-10 sm:py-14">
      <nav aria-label="面包屑" className="text-xs text-[color:var(--muted)]">
        <Link href="/" className="hover:text-sky-700 dark:hover:text-sky-300">首页</Link>
        <span className="mx-1.5">/</span>
        <Link href="/learn" className="hover:text-sky-700 dark:hover:text-sky-300">学习中心</Link>
        <span className="mx-1.5">/</span>
        <span aria-current="page">{course.title}</span>
      </nav>

      <header className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_280px] lg:items-start">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CourseDifficultyBadge difficulty={course.difficulty} />
            <span className="rounded-full border border-[color:var(--border)] px-2 py-1 text-[10px] text-[color:var(--muted)]">公开课程</span>
          </div>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">{course.title}</h1>
          {course.summary ? <p className="mt-3 text-sm leading-7 text-[color:var(--muted)]">{course.summary}</p> : null}
          <div className="mt-5 flex flex-wrap gap-4 text-xs text-[color:var(--muted)]">
            <span className="inline-flex items-center gap-1.5"><Layers3 className="h-4 w-4" aria-hidden />{course.sectionCount} 个分组</span>
            <span className="inline-flex items-center gap-1.5"><BookOpen className="h-4 w-4" aria-hidden />{course.lessonCount} 个章节</span>
            <span className="inline-flex items-center gap-1.5"><Clock3 className="h-4 w-4" aria-hidden />预计 {minutesLabel(course.estimatedMinutes)}</span>
          </div>
          {continueLesson ? (
            <Link
              href={`/learn/${course.slug}/${continueLesson.slug}`}
              className="mt-6 inline-flex h-10 items-center gap-2 rounded-lg bg-sky-600 px-4 text-sm font-medium text-white hover:bg-sky-500"
            >
              {inProgress ? "继续上次学习" : completedCount > 0 && completedCount === lessonIds.length ? "回看第一节" : "从第一节开始"}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          ) : null}
          {session ? (
            <div className="mt-5 max-w-sm">
              <div className="flex items-center justify-between text-[11px] text-[color:var(--muted)]">
                <span>当前账户完成进度</span>
                <span>{completedCount}/{lessonIds.length} 节</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[color:var(--border)]">
                <div className="h-full rounded-full bg-sky-500" style={{ width: `${lessonIds.length ? Math.round((completedCount / lessonIds.length) * 100) : 0}%` }} />
              </div>
              <p className="mt-1.5 text-[10px] text-[color:var(--muted)]">新增章节后比例会重算，历史完成记录不会删除。</p>
            </div>
          ) : (
            <p className="mt-4 text-[11px] text-[color:var(--muted)]">
              匿名可阅读。登录后可保存章节完成进度与错题。
            </p>
          )}
        </div>

        {course.description.trim() ? (
          <aside className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4 text-sm leading-7 whitespace-pre-line">
            <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.16em] text-[color:var(--muted)]">About</p>
            {course.description}
          </aside>
        ) : null}
      </header>

      <section aria-labelledby="catalog-title" className="mt-12">
        <div className="flex items-end justify-between gap-4 border-b border-[color:var(--border)] pb-3">
          <h2 id="catalog-title" className="text-xl font-semibold tracking-tight">课程目录</h2>
          <p className="text-[11px] text-[color:var(--muted)]">按顺序阅读</p>
        </div>

        {course.sections.length === 0 ? (
          <p className="mt-6 rounded-lg border border-dashed border-[color:var(--border)] p-6 text-sm text-[color:var(--muted)]">
            这门课程暂时没有公开章节。
          </p>
        ) : (
          <div className="mt-5 space-y-6">
            {course.sections.map((section) => (
              <div key={section.id}>
                <div className="flex flex-wrap items-baseline gap-2">
                  <h3 className="text-sm font-semibold">{section.title}</h3>
                  {section.summary ? <p className="text-xs leading-5 text-[color:var(--muted)]">{section.summary}</p> : null}
                </div>
                <ol className="mt-2 divide-y divide-[color:var(--border)] rounded-xl border border-[color:var(--border)] bg-[color:var(--card)]">
                  {section.lessons.map((lesson) => {
                    lessonIndex += 1;
                    const progress = progressMap.get(lesson.id);
                    return (
                      <li key={lesson.id}>
                        <Link
                          href={`/learn/${course.slug}/${lesson.slug}`}
                          className="flex items-center gap-3 px-4 py-3 text-sm transition-colors hover:bg-sky-50/70 dark:hover:bg-sky-950/30"
                        >
                          <span className="w-7 shrink-0 font-mono text-[11px] tabular-nums text-[color:var(--muted)]">
                            {String(lessonIndex).padStart(2, "0")}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium">{lesson.title}</span>
                            {lesson.summary ? <span className="mt-0.5 block text-xs leading-5 text-[color:var(--muted)]">{lesson.summary}</span> : null}
                          </span>
                          {progress?.status === "COMPLETED" ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" aria-hidden /> 已完成
                            </span>
                          ) : progress?.status === "IN_PROGRESS" ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[10px] text-sky-700 dark:bg-sky-950/40 dark:text-sky-300">
                              <PlayCircle className="h-3 w-3" aria-hidden /> 学习中
                            </span>
                          ) : null}
                          <span className="shrink-0 text-[10px] text-[color:var(--muted)]">{lesson.estimatedMinutes} 分钟</span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[color:var(--muted)]" aria-hidden />
                        </Link>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="mt-10">
        <Link href="/learn" className="inline-flex items-center gap-1.5 text-xs text-[color:var(--muted)] hover:text-sky-700 dark:hover:text-sky-300">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> 返回学习中心
        </Link>
      </div>
    </div>
  );
}
