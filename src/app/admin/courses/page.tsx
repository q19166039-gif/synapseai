import Link from "next/link";
import { BookOpen, Pencil, Plus, Search } from "lucide-react";
import {
  AdminEmptyState,
  AdminPageHeader,
  AdminPagination,
  AdminStatCard,
} from "@/components/admin/content-ui";
import { CourseDifficultyBadge, CourseStatusBadge } from "@/components/admin/course-ui";
import { Button } from "@/components/ui/button";
import { CourseStatus } from "@/generated/prisma/enums";
import { formatAdminDate, formatAdminDateTime } from "@/lib/admin-format";
import { parseAdminCourseQuery } from "@/lib/course-query";
import { getAdminCourseStats, listAdminCourses } from "@/server/courses/service";
import { requireAdminPage } from "@/server/auth/guard";

export const dynamic = "force-dynamic";
export const metadata = { title: "课程管理" };

const statusOptions = [
  { value: "ALL", label: "全部状态" },
  { value: CourseStatus.PUBLISHED, label: "已发布" },
  { value: CourseStatus.DRAFT, label: "草稿" },
  { value: CourseStatus.ARCHIVED, label: "已归档" },
];

export default async function AdminCoursesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdminPage("/admin/courses");
  const query = parseAdminCourseQuery(await searchParams);
  const [stats, result] = await Promise.all([
    getAdminCourseStats(),
    listAdminCourses({ query: query.q, status: query.status, page: query.page }),
  ]);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Learning"
        title="课程管理"
        description="管理课程基础结构：课程、分组与章节。当前批次只做内容结构管理，不包含习题、学习进度、统计或 AI API。"
        actions={
          <Link href="/admin/courses/new">
            <Button size="sm">
              <Plus className="h-4 w-4" aria-hidden />
              新建课程
            </Button>
          </Link>
        }
      />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <AdminStatCard label="全部课程" value={stats.total} hint="所有状态" />
        <AdminStatCard label="已发布" value={stats.published} hint="公开可见" accent="success" />
        <AdminStatCard label="草稿" value={stats.draft} hint="仅后台可见" accent="warning" />
        <AdminStatCard label="已归档" value={stats.archived} hint="公开查询隐藏" accent="muted" />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <AdminStatCard label="课程分组" value={stats.sections} hint="真实数据库计数" />
        <AdminStatCard label="课程章节" value={stats.lessons} hint="含草稿、已发布、归档" />
      </div>

      <form method="get" className="admin-card grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_150px_auto_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--muted)]" aria-hidden />
          <input
            type="search"
            name="q"
            defaultValue={query.q}
            maxLength={80}
            placeholder="搜索课程标题、slug 或摘要…"
            aria-label="搜索课程"
            className="admin-input admin-search"
          />
        </div>
        <select name="status" defaultValue={query.status ?? "ALL"} aria-label="按课程状态筛选" className="admin-select">
          {statusOptions.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
        <Button type="submit" variant="outline" size="sm">筛选</Button>
        <Link href="/admin/courses" className="inline-flex h-9 items-center justify-center rounded-lg px-3 text-xs text-[color:var(--muted)] hover:text-[color:var(--accent)]">
          重置
        </Link>
      </form>

      <section className="admin-card overflow-hidden">
        <div className="hidden md:block">
          <table className="admin-table">
            <thead>
              <tr>
                <th className="w-[46%]">课程</th>
                <th className="w-[12%]">状态</th>
                <th className="w-[12%]">难度</th>
                <th className="w-[12%]">结构</th>
                <th className="w-[12%]">更新时间</th>
                <th className="w-[6%] text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {result.courses.map((course) => (
                <tr key={course.id} className="hover:bg-[color:var(--surface-subtle)]/60">
                  <td>
                    <div className="flex min-w-0 items-center gap-2">
                      <Link href={`/admin/courses/${course.id}`} className="line-clamp-1 font-medium hover:text-[color:var(--accent)]">
                        {course.title}
                      </Link>
                    </div>
                    <p className="mt-1 truncate font-mono text-[10px] text-[color:var(--muted)]">/courses/{course.slug}</p>
                  </td>
                  <td><CourseStatusBadge status={course.status} /></td>
                  <td><CourseDifficultyBadge difficulty={course.difficulty} /></td>
                  <td className="text-[11px] text-[color:var(--muted)]">
                    {course.sectionCount} 个分组 · {course.lessonCount} 节课
                  </td>
                  <td className="text-[11px] text-[color:var(--muted)]">
                    <span title={formatAdminDateTime(course.updatedAt)}>{formatAdminDate(course.updatedAt)}</span>
                  </td>
                  <td className="text-right">
                    <Link href={`/admin/courses/${course.id}`} className="inline-flex items-center gap-1 text-[11px] text-sky-700 hover:underline dark:text-sky-300">
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                      管理
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="divide-y divide-[color:var(--border)] md:hidden">
          {result.courses.map((course) => (
            <div key={course.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <Link href={`/admin/courses/${course.id}`} className="min-w-0 flex-1 text-sm font-medium leading-5">
                  <span className="line-clamp-2">{course.title}</span>
                </Link>
                <CourseStatusBadge status={course.status} />
              </div>
              <p className="mt-1 truncate font-mono text-[10px] text-[color:var(--muted)]">/courses/{course.slug}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-[color:var(--muted)]">
                <CourseDifficultyBadge difficulty={course.difficulty} />
                <span>{course.sectionCount} 个分组 · {course.lessonCount} 节课</span>
                <span>更新于 {formatAdminDate(course.updatedAt)}</span>
              </div>
              <Link href={`/admin/courses/${course.id}`} className="mt-3 inline-flex h-8 items-center gap-1 rounded-md border border-[color:var(--border)] px-2.5 text-[11px]">
                <Pencil className="h-3.5 w-3.5" aria-hidden />
                管理课程
              </Link>
            </div>
          ))}
        </div>

        {result.courses.length === 0 ? (
          <AdminEmptyState
            title={query.q || query.status ? "没有匹配的课程" : "还没有课程"}
            description={
              query.q || query.status
                ? "当前搜索或筛选条件没有结果，可以重置条件后重试。"
                : "先创建课程草稿，再建立分组、章节并逐节发布。课程发布前至少需要一个分组和一个已发布章节。"
            }
            action={
              query.q || query.status ? (
                <Link href="/admin/courses"><Button variant="outline" size="sm">清除筛选</Button></Link>
              ) : (
                <Link href="/admin/courses/new"><Button size="sm"><BookOpen className="h-4 w-4" aria-hidden />创建第一门课程</Button></Link>
              )
            }
          />
        ) : (
          <AdminPagination
            basePath="/admin/courses"
            page={result.page}
            pageCount={result.pageCount}
            total={result.total}
            unit="门课程"
            query={{ q: query.q || undefined, status: query.status }}
          />
        )}
      </section>
    </div>
  );
}
