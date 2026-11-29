import Link from "next/link";
import { ArrowLeft, Plus } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/content-ui";
import { CourseResultBanner } from "@/components/admin/course-ui";
import { Button } from "@/components/ui/button";
import { getCsrfToken } from "@/server/auth/csrf";
import { requireAdminPage } from "@/server/auth/guard";
import { createCourseAction } from "@/server/courses/actions";
import { COURSE_DIFFICULTY_VALUES } from "@/server/courses/schemas";

export const dynamic = "force-dynamic";
export const metadata = { title: "新建课程" };

const difficultyLabels: Record<(typeof COURSE_DIFFICULTY_VALUES)[number], string> = {
  BEGINNER: "入门",
  INTERMEDIATE: "进阶",
  ADVANCED: "高级",
};

export default async function NewCoursePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdminPage("/admin/courses/new");
  const csrfToken = await getCsrfToken();
  const params = await searchParams;
  const result = typeof params.result === "string" ? params.result : undefined;

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Learning / New"
        title="新建课程"
        description="先创建草稿。课程发布前至少需要一个分组和一个已发布章节，草稿章节不会因为课程发布自动公开。"
        actions={
          <Link href="/admin/courses">
            <Button variant="outline" size="sm">
              <ArrowLeft className="h-4 w-4" aria-hidden />
              返回课程列表
            </Button>
          </Link>
        }
      />
      <CourseResultBanner result={result} />

      <form action={createCourseAction} className="admin-card space-y-5 p-5">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <div className="grid gap-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
          <div>
            <label htmlFor="course-title" className="admin-label">课程标题</label>
            <input id="course-title" name="title" required maxLength={200} className="admin-input" placeholder="例如：软件架构设计入门" autoComplete="off" />
          </div>
          <div>
            <label htmlFor="course-slug" className="admin-label">Slug</label>
            <div className="flex items-center rounded-lg border border-[color:var(--border)] bg-[color:var(--card)] focus-within:border-[color:var(--accent)] focus-within:ring-2 focus-within:ring-sky-500/15">
              <span className="pl-3 font-mono text-xs text-[color:var(--muted)]">/courses/</span>
              <input id="course-slug" name="slug" required maxLength={160} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" className="h-10 min-w-0 flex-1 border-0 bg-transparent px-1 font-mono text-xs outline-none" placeholder="software-architecture" autoComplete="off" />
            </div>
            <p className="admin-hint">只允许小写字母、数字和单个连字符；全站唯一。发布后不可修改。</p>
          </div>
        </div>

        <div>
          <label htmlFor="course-summary" className="admin-label">课程摘要</label>
          <textarea id="course-summary" name="summary" maxLength={500} rows={2} className="admin-textarea min-h-[72px]" placeholder="用于课程列表与详情页的摘要，可留空" />
        </div>

        <div>
          <label htmlFor="course-description" className="admin-label">课程描述</label>
          <textarea id="course-description" name="description" maxLength={20000} rows={6} className="admin-textarea min-h-[140px]" placeholder="课程定位、适合人群、学习建议等（纯文本）。" />
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="course-difficulty" className="admin-label">难度</label>
            <select id="course-difficulty" name="difficulty" defaultValue="BEGINNER" className="admin-select">
              {COURSE_DIFFICULTY_VALUES.map((value) => (
                <option key={value} value={value}>{difficultyLabels[value]}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="course-sort-order" className="admin-label">课程排序</label>
            <input id="course-sort-order" name="sortOrder" type="number" min={0} max={2147483647} defaultValue={0} className="admin-input" />
            <p className="admin-hint">数值越小越靠前；仅影响后台与后续课程列表展示。</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-[color:var(--border)] pt-4">
          <Button type="submit" size="sm">
            <Plus className="h-4 w-4" aria-hidden />
            创建课程草稿
          </Button>
          <Link href="/admin/courses" className="inline-flex h-9 items-center rounded-lg px-3 text-xs text-[color:var(--muted)] hover:text-[color:var(--accent)]">
            取消
          </Link>
        </div>
      </form>
    </div>
  );
}
