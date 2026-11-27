"use client";

import Link from "next/link";
import { Pin, Tags } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = {
  title: string;
  slug: string;
  summary: string;
  categoryId: string;
  selectedTagIds: string[];
  isPinned: boolean;
  canEditSlug: boolean;
  categories: Array<{ id: string; name: string }>;
  tags: Array<{ id: string; name: string }>;
  onTitleChange: (value: string) => void;
  onSlugChange: (value: string) => void;
  onSummaryChange: (value: string) => void;
  onCategoryChange: (value: string) => void;
  onToggleTag: (tagId: string) => void;
  onPinnedChange: (value: boolean) => void;
};

export function PostMetadataFields({
  title,
  slug,
  summary,
  categoryId,
  selectedTagIds,
  isPinned,
  canEditSlug,
  categories,
  tags,
  onTitleChange,
  onSlugChange,
  onSummaryChange,
  onCategoryChange,
  onToggleTag,
  onPinnedChange,
}: Props) {
  return (
    <section className="admin-card space-y-4 p-4">
      <div>
        <label htmlFor="post-title" className="admin-label">标题</label>
        <input
          id="post-title"
          value={title}
          onChange={(event) => onTitleChange(event.target.value)}
          maxLength={200}
          placeholder="例如：第七课：API 与网络通信"
          className="admin-input text-lg font-semibold"
          autoComplete="off"
        />
      </div>

      <div>
        <label htmlFor="post-slug" className="admin-label">Slug</label>
        <div className="flex items-center rounded-lg border border-[color:var(--border)] bg-[color:var(--card)] focus-within:border-[color:var(--accent)] focus-within:ring-2 focus-within:ring-sky-500/15">
          <span className="pl-3 font-mono text-xs text-[color:var(--muted)]">/posts/</span>
          <input
            id="post-slug"
            value={slug}
            onChange={(event) => onSlugChange(event.target.value)}
            maxLength={160}
            disabled={!canEditSlug}
            className="h-10 min-w-0 flex-1 border-0 bg-transparent px-1 font-mono text-xs outline-none disabled:opacity-60"
            autoComplete="off"
          />
          {!canEditSlug ? <span className="pr-3 text-[10px] text-[color:var(--muted)]">发布后锁定</span> : null}
        </div>
        <p className="admin-hint">只允许小写字母、数字和单个连字符。发布后不可修改，避免公开链接失效。</p>
      </div>

      <div>
        <label htmlFor="post-summary" className="admin-label">摘要</label>
        <textarea
          id="post-summary"
          value={summary}
          onChange={(event) => onSummaryChange(event.target.value)}
          maxLength={500}
          rows={2}
          placeholder="用于列表与搜索结果的摘要，可留空"
          className="admin-textarea min-h-[72px]"
        />
        <p className="admin-hint">{summary.length} / 500</p>
      </div>

      <div className="grid gap-4 md:grid-cols-[minmax(0,220px)_minmax(0,1fr)]">
        <div>
          <label htmlFor="post-category" className="admin-label">分类</label>
          <select
            id="post-category"
            value={categoryId}
            onChange={(event) => onCategoryChange(event.target.value)}
            className="admin-select"
          >
            <option value="">未分类</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
          </select>
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="admin-label mb-0">标签</span>
            <Link href="/admin/tags" className="text-[10px] text-sky-700 hover:underline dark:text-sky-300">管理标签</Link>
          </div>
          {tags.length === 0 ? (
            <p className="text-xs text-[color:var(--muted)]">还没有标签，可先在标签管理中创建。</p>
          ) : (
            <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-[color:var(--border)] p-2">
              {tags.map((tag) => {
                const selected = selectedTagIds.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onToggleTag(tag.id)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors",
                      selected
                        ? "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-700 dark:bg-sky-950/40 dark:text-sky-300"
                        : "border-[color:var(--border)] text-[color:var(--muted)] hover:border-[color:var(--accent)]",
                    )}
                  >
                    <Tags className="h-3 w-3" aria-hidden />
                    {tag.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <label className="flex w-fit cursor-pointer items-center gap-2 rounded-lg border border-[color:var(--border)] px-3 py-2 text-xs">
        <input
          type="checkbox"
          checked={isPinned}
          onChange={(event) => onPinnedChange(event.target.checked)}
          className="h-4 w-4 accent-sky-600"
        />
        <Pin className="h-3.5 w-3.5 text-[color:var(--muted)]" aria-hidden />
        置顶文章
      </label>
    </section>
  );
}
