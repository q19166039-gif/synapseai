import { FolderTree, Plus, Tags } from "lucide-react";
import { AdminEmptyState } from "@/components/admin/content-ui";
import { ConfirmSubmitButton } from "@/components/admin/confirm-submit-button";
import { Button } from "@/components/ui/button";
import { deleteCategoryAction, deleteTagAction, saveCategoryAction, saveTagAction } from "@/server/content/admin-actions";

export interface TaxonomyItem {
  id: string;
  name: string;
  slug: string;
  postCount: number;
  description?: string | null;
  sortOrder?: number;
}

export function TaxonomyManager({
  kind,
  items,
  csrfToken,
}: {
  kind: "category" | "tag";
  items: TaxonomyItem[];
  csrfToken: string;
}) {
  const isCategory = kind === "category";
  const saveAction = isCategory ? saveCategoryAction : saveTagAction;
  const deleteAction = isCategory ? deleteCategoryAction : deleteTagAction;
  const label = isCategory ? "分类" : "标签";
  const actionPath = isCategory ? "/admin/categories" : "/admin/tags";
  const Icon = isCategory ? FolderTree : Tags;

  return (
    <div className="space-y-4">
      <form action={saveAction} className="admin-card p-4" data-testid="taxonomy-create-form">
        <div className="flex items-center gap-2">
          <Plus className="h-4 w-4 text-sky-600 dark:text-sky-400" aria-hidden />
          <h2 className="text-sm font-semibold">新建{label}</h2>
        </div>
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div>
            <label htmlFor={`new-${kind}-name`} className="admin-label">名称</label>
            <input id={`new-${kind}-name`} name="name" required maxLength={120} className="admin-input" placeholder={isCategory ? "例如：软件架构" : "例如：API"} />
          </div>
          <div>
            <label htmlFor={`new-${kind}-slug`} className="admin-label">Slug</label>
            <input id={`new-${kind}-slug`} name="slug" required maxLength={160} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" className="admin-input font-mono" placeholder={isCategory ? "software-architecture" : "api"} />
          </div>
          {isCategory ? (
            <>
              <div>
                <label htmlFor="new-category-description" className="admin-label">描述</label>
                <input id="new-category-description" name="description" maxLength={500} className="admin-input" placeholder="可选，用于分类页说明" />
              </div>
              <div>
                <label htmlFor="new-category-sort" className="admin-label">排序</label>
                <input id="new-category-sort" name="sortOrder" type="number" defaultValue={0} className="admin-input" />
              </div>
            </>
          ) : null}
        </div>
        <div className="mt-4">
          <Button type="submit" size="sm">
            <Plus className="h-3.5 w-3.5" aria-hidden />
            创建{label}
          </Button>
        </div>
      </form>

      {items.length === 0 ? (
        <div className="admin-card">
          <AdminEmptyState
            title={`还没有${label}`}
            description={`创建${label}后，可在文章编辑器中关联使用。`}
          />
        </div>
      ) : (
        <div className="space-y-2" data-testid="taxonomy-list">
          {items.map((item) => (
            <div key={item.id} className="admin-card p-3" data-testid="taxonomy-row">
              <div className="flex flex-wrap items-center gap-2">
                <Icon className="h-4 w-4 text-[color:var(--muted)]" aria-hidden />
                <span className="text-sm font-medium">{item.name}</span>
                <span className="font-mono text-[10px] text-[color:var(--muted)]">/{item.slug}</span>
                <span className="admin-chip ml-auto">{item.postCount} 篇文章</span>
              </div>

              <div className="mt-3 flex flex-wrap items-start gap-2">
                <form action={saveAction} className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <input type="hidden" name="csrfToken" value={csrfToken} />
                  <input type="hidden" name="id" value={item.id} />
                  <label className="sr-only" htmlFor={`${kind}-name-${item.id}`}>名称</label>
                  <input id={`${kind}-name-${item.id}`} name="name" defaultValue={item.name} required maxLength={120} className="admin-input admin-inline-input h-9 min-w-40 flex-1" />
                  <label className="sr-only" htmlFor={`${kind}-slug-${item.id}`}>Slug</label>
                  <input id={`${kind}-slug-${item.id}`} name="slug" defaultValue={item.slug} required maxLength={160} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" className="admin-input admin-inline-input h-9 w-44 font-mono text-xs" />
                  {isCategory ? (
                    <>
                      <label className="sr-only" htmlFor={`category-description-${item.id}`}>描述</label>
                      <input id={`category-description-${item.id}`} name="description" defaultValue={item.description ?? ""} maxLength={500} className="admin-input admin-inline-input h-9 min-w-40 flex-1" placeholder="描述" />
                      <label className="sr-only" htmlFor={`category-sort-${item.id}`}>排序</label>
                      <input id={`category-sort-${item.id}`} name="sortOrder" type="number" defaultValue={item.sortOrder ?? 0} className="admin-input admin-inline-input h-9 w-20" />
                    </>
                  ) : null}
                  <Button type="submit" variant="outline" size="sm" className="h-9">保存</Button>
                </form>
                <form action={deleteAction}>
                  <input type="hidden" name="csrfToken" value={csrfToken} />
                  <input type="hidden" name="id" value={item.id} />
                  <ConfirmSubmitButton
                    confirmText={`删除${label}“${item.name}”？有文章关联时不会被删除。`}
                    className="h-9 text-[color:var(--danger)]"
                  >
                    删除
                  </ConfirmSubmitButton>
                </form>
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="text-[10px] leading-5 text-[color:var(--muted)]">
        {actionPath} · 修改{label}名称不会自动修改文章正文；删除前请确认没有关联文章。
      </p>
    </div>
  );
}

const resultMessages: Record<string, { text: string; ok: boolean }> = {
  ok: { text: "已保存。", ok: true },
  deleted: { text: "已删除。", ok: true },
  duplicate: { text: "名称或 slug 已存在，请换一个。", ok: false },
  invalid: { text: "输入格式不正确，请检查名称、slug 与排序。", ok: false },
  "in-use": { text: "该条目仍有关联文章，不能删除；请先调整文章关联。", ok: false },
  "not-found": { text: "目标条目不存在或已被删除。", ok: false },
  csrf: { text: "请求校验失败，请刷新页面后重试。", ok: false },
  failed: { text: "操作失败，请稍后重试。", ok: false },
};

export function TaxonomyResultBanner({ result }: { result?: string }) {
  if (!result) return null;
  const message = resultMessages[result] ?? { text: "操作失败，请稍后重试。", ok: false };
  return (
    <p
      role={message.ok ? "status" : "alert"}
      className={
        message.ok
          ? "rounded-lg border border-emerald-300/70 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-300"
          : "rounded-lg border border-red-300/70 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-800/60 dark:bg-red-950/30 dark:text-red-300"
      }
    >
      {message.text}
    </p>
  );
}
