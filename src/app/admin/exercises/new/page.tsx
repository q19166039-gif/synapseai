import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/content-ui";
import { ExerciseEditor } from "@/components/admin/exercise-editor";
import { getCsrfToken } from "@/server/auth/csrf";
import { requireAdminPage } from "@/server/auth/guard";

export const dynamic = "force-dynamic";
export const metadata = { title: "新建习题" };

export default async function NewExercisePage() {
  await requireAdminPage("/admin/exercises/new");
  const csrfToken = await getCsrfToken();
  return (
    <div className="space-y-5">
      <Link href="/admin/exercises" className="inline-flex items-center gap-1.5 text-xs text-[color:var(--muted)] hover:text-[color:var(--accent)]">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> 返回习题列表
      </Link>
      <AdminPageHeader
        eyebrow="New exercise"
        title="新建习题"
        description="先保存为草稿。创建后进入详情页维护正确答案、解析与章节关联，再执行发布。"
      />
      <section className="admin-card p-4 sm:p-5">
        <ExerciseEditor csrfToken={csrfToken} />
      </section>
    </div>
  );
}
