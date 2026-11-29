import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Eye } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/content-ui";
import { MarkdownPreview } from "@/components/admin/markdown-preview";
import { ExerciseStatusBadge, ExerciseTypeBadge } from "@/components/admin/exercise-ui";
import { MARKDOWN_LIMITS, renderMarkdown } from "@/lib/markdown";
import { getAdminExerciseDetail } from "@/server/exercises/service";
import { requireAdminPage } from "@/server/auth/guard";

export const dynamic = "force-dynamic";
export const metadata = { title: "习题预览" };

async function renderPreview(markdown: string): Promise<{ html: string; error: string | null }> {
  if (!markdown.trim()) return { html: "", error: null };
  try {
    return { html: (await renderMarkdown(markdown)).html, error: null };
  } catch {
    return { html: "", error: `内容超过安全渲染限制（${MARKDOWN_LIMITS.maxBytes / 1000} KB）或渲染队列繁忙。` };
  }
}

export default async function ExercisePreviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) notFound();
  await requireAdminPage(`/admin/exercises/${id}/preview`);
  const detail = await getAdminExerciseDetail(id);
  if (!detail) notFound();
  const [prompt, explanation] = await Promise.all([renderPreview(detail.prompt), renderPreview(detail.explanation)]);

  return (
    <div className="space-y-5">
      <Link href={`/admin/exercises/${detail.id}`} className="inline-flex items-center gap-1.5 text-xs text-[color:var(--muted)] hover:text-[color:var(--accent)]">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> 返回答题编辑
      </Link>
      <AdminPageHeader
        eyebrow="Preview"
        title="习题预览"
        description="预览使用与公开页面相同的安全 Markdown 渲染管线；正确答案仅在此后台预览中显示。"
        actions={<><ExerciseTypeBadge type={detail.type} /><ExerciseStatusBadge status={detail.status} /><span className="text-[10px] text-[color:var(--muted)]"><Eye className="mr-1 inline h-3.5 w-3.5" aria-hidden />后台可见</span></>}
      />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px] xl:items-start">
        <section className="admin-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2 border-b border-[color:var(--border)] pb-3">
            <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-sky-600/10 px-1.5 text-[11px] font-semibold text-sky-700 dark:bg-sky-400/10 dark:text-sky-300">1</span>
            <ExerciseTypeBadge type={detail.type} />
            <span className="text-[10px] text-[color:var(--muted)]">公开题干</span>
          </div>
          {prompt.error ? (
            <p className="mt-4 rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200">{prompt.error}</p>
          ) : (
            <MarkdownPreview html={prompt.html} className="mt-4" />
          )}

          {detail.choices.length > 0 ? (
            <fieldset className="mt-4 space-y-2">
              <legend className="text-[10px] font-medium text-[color:var(--muted)]">选项（后台预览含正确标记）</legend>
              {detail.choices.map((choice, index) => (
                <div key={choice.id} className="flex items-start gap-2 rounded-lg border border-[color:var(--border)] px-3 py-2 text-sm leading-6">
                  <span className="font-mono text-[11px] text-[color:var(--muted)]">{String.fromCharCode(65 + index)}.</span>
                  <span className="min-w-0 flex-1">{choice.content || "（空选项）"}</span>
                  {choice.isCorrect ? <span className="shrink-0 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-medium text-emerald-700 dark:text-emerald-300">正确</span> : null}
                </div>
              ))}
            </fieldset>
          ) : null}

          {detail.type === "TRUE_FALSE" ? (
            <p className="mt-4 rounded-lg border border-[color:var(--border)] px-3 py-2 text-sm">
              标准答案：{(() => {
                const data = detail.answerData as { kind?: string; value?: unknown } | null;
                return data?.kind === "boolean" && typeof data.value === "boolean" ? (data.value ? "正确" : "错误") : "未配置";
              })()}
            </p>
          ) : null}

          {detail.type === "FILL_BLANK" ? (
            <div className="mt-4 rounded-lg border border-[color:var(--border)] px-3 py-2 text-sm">
              <p className="text-[10px] text-[color:var(--muted)]">可接受答案</p>
              <p className="mt-0.5">{(() => {
                const data = detail.answerData as { kind?: string; answers?: unknown } | null;
                return data?.kind === "fill" && Array.isArray(data.answers) ? data.answers.join(" / ") : "未配置";
              })()}</p>
            </div>
          ) : null}

          <div className="mt-5 border-t border-[color:var(--border)] pt-4">
            <p className="text-[10px] font-medium text-[color:var(--muted)]">解析预览（提交后显示）</p>
            {explanation.error ? (
              <p className="mt-2 rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200">{explanation.error}</p>
            ) : explanation.html ? (
              <MarkdownPreview html={explanation.html} className="mt-2" />
            ) : (
              <p className="mt-2 text-xs text-[color:var(--muted)]">空解析。</p>
            )}
          </div>
        </section>

        <aside className="admin-card p-4 text-xs leading-6">
          <h2 className="font-semibold">公开隔离检查</h2>
          <ul className="mt-2 space-y-1.5 text-[11px] text-[color:var(--muted)]">
            <li>公开题面接口只返回题目、题型、版本与选项文本。</li>
            <li>标准答案、正确选项和分析字段仅后台与判题事务读取。</li>
            <li>判题响应只返回本次正确/错误与解析，不返回正确答案。</li>
            <li>已发布题目只能通过“显式保存”更新公开内容。</li>
          </ul>
          <div className="mt-3 border-t border-[color:var(--border)] pt-3 text-[10px]">
            <p>章节关联：{detail.lessonLinks.length} 个</p>
            <p className="mt-1">版本：v{detail.version}</p>
            <p className="mt-1">状态：{detail.status}</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
