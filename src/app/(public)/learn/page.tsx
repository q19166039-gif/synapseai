import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight, BookOpen, Clock3, Layers3 } from "lucide-react";
import { CourseDifficultyBadge } from "@/components/admin/course-ui";
import { listPublicCourses } from "@/server/learning/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "学习中心",
  description: "按顺序阅读 SynapseAI 公开课程，配套章节练习与即时判题。",
  alternates: { canonical: "/learn" },
  openGraph: {
    title: "SynapseAI 学习中心",
    description: "按顺序阅读公开课程，配套章节练习与即时判题。",
    url: "/learn",
    type: "website",
  },
};

function minutesLabel(minutes: number): string {
  if (minutes <= 0) return "时长待补充";
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`;
}

export default async function LearnPage() {
  const courses = await listPublicCourses();

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-10 sm:py-14">
      <nav aria-label="面包屑" className="text-xs text-[color:var(--muted)]">
        <Link href="/" className="hover:text-sky-700 dark:hover:text-sky-300">首页</Link>
        <span className="mx-1.5">/</span>
        <span aria-current="page">学习中心</span>
      </nav>
      <header className="mt-5 max-w-3xl">
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-sky-700 dark:text-sky-300">Learning Center</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">公开学习中心</h1>
        <p className="mt-3 text-sm leading-7 text-[color:var(--muted)]">
          按顺序阅读课程，配合章节练习与即时判题。当前只展示已发布课程；草稿和归档内容不会出现在这里。
        </p>
      </header>

      {courses.length === 0 ? (
        <div className="mt-10 rounded-xl border border-dashed border-[color:var(--border)] bg-[color:var(--card)] p-10 text-center">
          <BookOpen className="mx-auto h-8 w-8 text-[color:var(--muted)]" aria-hidden />
          <p className="mt-3 text-sm font-medium">还没有公开课程</p>
          <p className="mt-1 text-xs text-[color:var(--muted)]">课程发布后会自动出现在这里。</p>
        </div>
      ) : (
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {courses.map((course) => (
            <article key={course.id} className="group flex min-h-56 flex-col rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-5 transition-colors hover:border-sky-300 dark:hover:border-sky-700">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <CourseDifficultyBadge difficulty={course.difficulty} />
                  <span className="text-[10px] text-[color:var(--muted)]">{course.sectionCount} 个分组</span>
                </div>
                <BookOpen className="h-4 w-4 shrink-0 text-[color:var(--muted)]" aria-hidden />
              </div>
              <h2 className="mt-4 text-xl font-semibold tracking-tight">
                <Link href={`/learn/${course.slug}`} className="hover:text-sky-700 dark:hover:text-sky-300">
                  {course.title}
                </Link>
              </h2>
              <p className="mt-2 line-clamp-3 text-sm leading-6 text-[color:var(--muted)]">
                {course.summary || "进入课程查看完整目录与章节内容。"}
              </p>
              <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[color:var(--border)] pt-4 text-[11px] text-[color:var(--muted)]">
                <span className="inline-flex items-center gap-1"><Layers3 className="h-3.5 w-3.5" aria-hidden />{course.lessonCount} 节</span>
                <span className="inline-flex items-center gap-1"><Clock3 className="h-3.5 w-3.5" aria-hidden />{minutesLabel(course.estimatedMinutes)}</span>
                <Link href={`/learn/${course.slug}`} className="ml-auto inline-flex items-center gap-1 text-sky-700 dark:text-sky-300">
                  查看课程 <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
