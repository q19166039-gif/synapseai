import Link from "next/link";
import { Plus, Search } from "lucide-react";
import {
  AdminEmptyState,
  AdminPageHeader,
  AdminPagination,
  AdminStatCard,
} from "@/components/admin/content-ui";
import { Button } from "@/components/ui/button";
import { ExerciseResultBanner, ExerciseStatusBadge, ExerciseTypeBadge } from "@/components/admin/exercise-ui";
import { ExerciseStatus, ExerciseType } from "@/generated/prisma/enums";
import { EXERCISE_STATUS_VALUES, EXERCISE_TYPE_VALUES } from "@/server/exercises/schemas";
import { EXERCISE_TYPE_LABELS, EXERCISE_STATUS_LABELS } from "@/lib/exercise-labels";
import { formatAdminDateTime } from "@/lib/admin-format";
import { getAdminExerciseStats, listAdminExercises } from "@/server/exercises/service";
import { requireAdminPage } from "@/server/auth/guard";

export const dynamic = "force-dynamic";
export const metadata = { title: "习题管理" };

function one(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function excerpt(value: string): string {
  const plain = value.replace(/[#*_>`[\]()~]/g, " ").replace(/\s+/g, " ").trim();
  return plain.length > 96 ? `${plain.slice(0, 96)}…` : plain || "（空题干）";
}

export default async function AdminExercisesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdminPage("/admin/exercises");
  const raw = await searchParams;
  const q = one(raw.q).slice(0, 80);
  const statusValue = one(raw.status);
  const typeValue = one(raw.type);
  const status = EXERCISE_STATUS_VALUES.includes(statusValue as ExerciseStatus) ? (statusValue as ExerciseStatus) : undefined;
  const type = EXERCISE_TYPE_VALUES.includes(typeValue as ExerciseType) ? (typeValue as ExerciseType) : undefined;
  const page = Math.max(1, Math.min(10_000, Number.parseInt(one(raw.page), 10) || 1));
  const [stats, result] = await Promise.all([
    getAdminExerciseStats(),
    listAdminExercises({ query: q, status, type, page }),
  ]);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Practice"
        title="习题管理"
        description="独立习题库：题型、题干、选项、标准答案与解析只在此处读取。公开接口只返回题面，不返回答案。"
        actions={
          <Link href="/admin/exercises/new">
            <Button size="sm">
              <Plus className="h-4 w-4" aria-hidden />
              新建习题
            </Button>
          </Link>
        }
      />

      <ExerciseResultBanner result={one(raw.result)} />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        <AdminStatCard label="全部习题" value={stats.total} hint="所有状态" />
        <AdminStatCard label="已发布" value={stats.published} hint="公开可答" accent="success" />
        <AdminStatCard label="草稿" value={stats.draft} hint="仅后台可见" accent="warning" />
        <AdminStatCard label="已归档" value={stats.archived} hint="公开隐藏" accent="muted" />
        <AdminStatCard label="章节关联" value={stats.lessonLinks} hint="关联记录数" />
      </div>

      <form method="get" className="admin-card grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_140px_140px_auto_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--muted)]" aria-hidden />
          <input
            type="search"
            name="q"
            defaultValue={q}
            maxLength={80}
            placeholder="搜索题干…"
            aria-label="搜索习题题干"
            className="admin-input admin-search"
          />
        </div>
        <select name="status" defaultValue={status ?? "ALL"} aria-label="按习题状态筛选" className="admin-select">
          <option value="ALL">全部状态</option>
          {EXERCISE_STATUS_VALUES.map((value) => <option key={value} value={value}>{EXERCISE_STATUS_LABELS[value]}</option>)}
        </select>
        <select name="type" defaultValue={type ?? "ALL"} aria-label="按题型筛选" className="admin-select">
          <option value="ALL">全部题型</option>
          {EXERCISE_TYPE_VALUES.map((value) => <option key={value} value={value}>{EXERCISE_TYPE_LABELS[value]}</option>)}
        </select>
        <Button type="submit" variant="outline" size="sm">筛选</Button>
        <Link href="/admin/exercises" className="inline-flex h-9 items-center justify-center rounded-lg px-3 text-xs text-[color:var(--muted)] hover:text-[color:var(--accent)]">
          重置
        </Link>
      </form>

      {result.exercises.length === 0 ? (
        <AdminEmptyState
          title="没有符合条件的习题"
          description={q || status || type ? "调整筛选条件后重试。" : "新建第一道习题，保存为草稿后再发布。"}
          action={<Link href="/admin/exercises/new"><Button size="sm">新建习题</Button></Link>}
        />
      ) : (
        <section className="admin-card overflow-hidden">
          <div className="hidden md:block">
            <table className="admin-table">
              <thead>
                <tr>
                  <th className="w-[48%]">习题</th>
                  <th className="w-[10%]">题型</th>
                  <th className="w-[11%]">状态</th>
                  <th className="w-[10%]">配置</th>
                  <th className="w-[10%]">关联</th>
                  <th className="w-[11%]">更新时间</th>
                </tr>
              </thead>
              <tbody>
                {result.exercises.map((exercise) => (
                  <tr key={exercise.id} className="hover:bg-[color:var(--surface-subtle)]/60">
                    <td>
                      <Link href={`/admin/exercises/${exercise.id}`} className="line-clamp-2 font-medium hover:text-[color:var(--accent)]">
                        {excerpt(exercise.prompt)}
                      </Link>
                      <p className="mt-1 font-mono text-[10px] text-[color:var(--muted)]">{exercise.id.slice(0, 8)} · v{exercise.version}</p>
                    </td>
                    <td><ExerciseTypeBadge type={exercise.type} /></td>
                    <td><ExerciseStatusBadge status={exercise.status} /></td>
                    <td className="text-[11px] text-[color:var(--muted)]">{exercise.choiceCount} 个选项</td>
                    <td className="text-[11px] text-[color:var(--muted)]">{exercise.lessonCount} 个章节</td>
                    <td className="text-[11px] text-[color:var(--muted)]">{formatAdminDateTime(exercise.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-[color:var(--border)] md:hidden">
            {result.exercises.map((exercise) => (
              <Link key={exercise.id} href={`/admin/exercises/${exercise.id}`} className="block p-3 hover:bg-[color:var(--surface-subtle)]/60">
                <div className="flex flex-wrap items-center gap-1.5">
                  <ExerciseTypeBadge type={exercise.type} />
                  <ExerciseStatusBadge status={exercise.status} />
                  <span className="ml-auto font-mono text-[10px] text-[color:var(--muted)]">v{exercise.version}</span>
                </div>
                <p className="mt-2 line-clamp-2 text-sm font-medium">{excerpt(exercise.prompt)}</p>
                <p className="mt-1 text-[10px] text-[color:var(--muted)]">{exercise.choiceCount} 个选项 · {exercise.lessonCount} 个章节 · {formatAdminDateTime(exercise.updatedAt)}</p>
              </Link>
            ))}
          </div>

          <AdminPagination
            basePath="/admin/exercises"
            page={result.page}
            pageCount={result.pageCount}
            total={result.total}
            query={{ q: q || undefined, status, type }}
            unit="道习题"
          />
        </section>
      )}
    </div>
  );
}
