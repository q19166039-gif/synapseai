"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArchiveRestore,
  ArrowLeft,
  Bold,
  CheckCircle2,
  Code2,
  Columns2,
  Eye,
  Heading1,
  Heading2,
  Italic,
  List,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Pin,
  Save,
  Sigma,
  Table2,
  Tags,
  TriangleAlert,
  Workflow,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { PostStatus } from "@/generated/prisma/enums";
import { formatAdminTime } from "@/lib/admin-format";
import { cn } from "@/lib/utils";
import { MarkdownPreview } from "@/components/admin/markdown-preview";
import { PostStatusBadge } from "@/components/admin/content-ui";
import { Button } from "@/components/ui/button";
import { savePostAction, type PostActionResult } from "@/server/content/admin-actions";

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_CONTENT_BYTES = 200_000;
const MAX_TAG_COUNT = 12;

export interface EditorCategory {
  id: string;
  name: string;
  slug: string;
}

export interface EditorTag {
  id: string;
  name: string;
  slug: string;
}

export interface EditorPost {
  id: string | null;
  slug: string;
  title: string;
  summary: string;
  content: string;
  status: PostStatus;
  categoryId: string | null;
  tagIds: string[];
  isPinned: boolean;
  updatedAt: string | null;
}

type SaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";
type Operation = "save" | "autosave" | "publish" | "archive" | "restore";

function suggestSlug(title: string): string {
  const ascii = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  if (ascii) return ascii;
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "-",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");
  return `post-${stamp}`;
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function stateLabel(state: SaveState, savedAt: Date | null, hasPost: boolean): string {
  if (state === "saving") return "保存中…";
  if (state === "saved" && savedAt) return `已保存 ${formatAdminTime(savedAt)}`;
  if (state === "dirty") return "有未保存更改";
  if (state === "error") return "保存失败";
  if (state === "conflict") return "版本冲突";
  return hasPost ? "已加载" : "未保存";
}

export function PostEditor({
  post,
  categories,
  tags,
  csrfToken,
}: {
  post: EditorPost;
  categories: EditorCategory[];
  tags: EditorTag[];
  csrfToken: string;
}) {
  const router = useRouter();
  const [postId, setPostId] = useState(post.id);
  const [title, setTitle] = useState(post.title);
  const [slug, setSlug] = useState(post.slug);
  const [slugTouched, setSlugTouched] = useState(Boolean(post.id));
  const [summary, setSummary] = useState(post.summary);
  const [content, setContent] = useState(post.content);
  const [categoryId, setCategoryId] = useState(post.categoryId ?? "");
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>(post.tagIds);
  const [isPinned, setIsPinned] = useState(post.isPinned);
  const [status, setStatus] = useState<PostStatus>(post.status);
  const [updatedAt, setUpdatedAt] = useState<string | null>(post.updatedAt);
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>(post.id ? "saved" : "idle");
  const [savedAt, setSavedAt] = useState<Date | null>(post.updatedAt ? new Date(post.updatedAt) : null);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<Operation | null>(null);
  const [mobileTab, setMobileTab] = useState<"edit" | "preview">("edit");
  const [split, setSplit] = useState(50);
  const [dragging, setDragging] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [previewHtml, setPreviewHtml] = useState("");
  const [previewState, setPreviewState] = useState<"idle" | "loading" | "ready" | "error">("idle");

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const splitRef = useRef<HTMLDivElement>(null);
  const revisionRef = useRef(0);
  const savedRevisionRef = useRef(0);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const conflictRef = useRef(false);
  const previewSeqRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);

  const markDirty = useCallback(() => {
    revisionRef.current += 1;
    dirtyRef.current = true;
    setDirty(true);
    setSaveState((current) => (current === "saving" ? current : "dirty"));
    setError(null);
  }, []);

  const persist = useCallback(
    async (operation: Operation): Promise<boolean> => {
      if (savingRef.current) return false;
      if (!title.trim()) {
        setError("标题不能为空");
        return false;
      }
      if (!slug.trim() || !SLUG_PATTERN.test(slug.trim())) {
        setError("slug 只能包含小写字母、数字和单个连字符");
        return false;
      }
      if (byteLength(content) > MAX_CONTENT_BYTES) {
        setError("Markdown 内容超过 200000 字节上限");
        return false;
      }
      if ((operation === "publish" || status === "PUBLISHED") && content.trim().length === 0) {
        setError("发布前需要填写正文");
        return false;
      }

      const requestRevision = revisionRef.current;
      savingRef.current = true;
      setBusyAction(operation);
      setSaveState("saving");
      setError(null);

      try {
        const result: PostActionResult = await savePostAction({
          id: postId ?? undefined,
          title: title.trim(),
          slug: slug.trim(),
          summary: summary.trim(),
          content,
          categoryId: categoryId || null,
          tagIds: selectedTagIds,
          isPinned,
          operation,
          expectedUpdatedAt: postId ? (updatedAt ?? undefined) : undefined,
          csrfToken,
        });

        if (!result.ok) {
          if (result.code === "CONFLICT") {
            conflictRef.current = true;
            setSaveState("conflict");
          } else {
            setSaveState("error");
          }
          setError(result.message ?? "保存失败，请稍后重试");
          return false;
        }

        conflictRef.current = false;
        if (result.id && !postId) {
          setPostId(result.id);
          router.replace(`/admin/posts/${result.id}`);
        }
        if (result.status) setStatus(result.status);
        if (result.updatedAt) {
          setUpdatedAt(result.updatedAt);
          setSavedAt(new Date(result.updatedAt));
        }
        savedRevisionRef.current = requestRevision;
        if (revisionRef.current === requestRevision) {
          dirtyRef.current = false;
          setDirty(false);
          setSaveState("saved");
        } else {
          setSaveState("dirty");
        }
        return true;
      } catch {
        setSaveState("error");
        setError("保存失败，请检查网络后重试");
        return false;
      } finally {
        savingRef.current = false;
        setBusyAction(null);
      }
    },
    [categoryId, content, csrfToken, isPinned, postId, router, selectedTagIds, slug, status, summary, title, updatedAt],
  );

  useEffect(() => {
    if (!postId || !dirty || savingRef.current || conflictRef.current) return;
    if (saveState === "saving" || saveState === "error" || saveState === "conflict") return;
    const timer = window.setTimeout(() => {
      if (dirtyRef.current && !conflictRef.current) void persist("autosave");
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [postId, dirty, saveState, persist]);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  useEffect(() => {
    if (!fullscreen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", handler);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", handler);
    };
  }, [fullscreen]);

  useEffect(() => {
    if (!dragging) return;
    const move = (event: PointerEvent) => {
      const rect = splitRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0) return;
      const percent = ((event.clientX - rect.left) / rect.width) * 100;
      setSplit(Math.min(70, Math.max(30, Math.round(percent))));
    };
    const stop = () => setDragging(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop, { once: true });
    window.addEventListener("pointercancel", stop, { once: true });
    const previous = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      document.body.style.userSelect = previous;
    };
  }, [dragging]);

  useEffect(() => {
    const seq = ++previewSeqRef.current;
    previewAbortRef.current?.abort();
    if (!content.trim()) {
      setPreviewHtml("");
      setPreviewState("idle");
      return;
    }
    const timer = window.setTimeout(async () => {
      const controller = new AbortController();
      previewAbortRef.current = controller;
      setPreviewState("loading");
      try {
        const response = await fetch("/api/admin/markdown/preview", {
          method: "POST",
          headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
          body: JSON.stringify({ content }),
          signal: controller.signal,
        });
        const payload = (await response.json()) as { ok?: boolean; html?: string; message?: string };
        if (!response.ok || typeof payload.html !== "string") throw new Error(payload.message ?? "预览生成失败");
        if (seq !== previewSeqRef.current) return;
        setPreviewHtml(payload.html);
        setPreviewState("ready");
      } catch (fetchError) {
        if (controller.signal.aborted || seq !== previewSeqRef.current) return;
        setPreviewState("error");
        void fetchError;
      }
    }, 450);
    return () => {
      window.clearTimeout(timer);
      previewAbortRef.current?.abort();
    };
  }, [content, csrfToken]);

  const changeTitle = (value: string) => {
    setTitle(value);
    if (!slugTouched) setSlug(suggestSlug(value));
    markDirty();
  };

  const toggleTag = (tagId: string) => {
    if (selectedTagIds.includes(tagId)) {
      markDirty();
      setSelectedTagIds(selectedTagIds.filter((id) => id !== tagId));
      return;
    }
    if (selectedTagIds.length >= MAX_TAG_COUNT) {
      setError(`最多选择 ${MAX_TAG_COUNT} 个标签`);
      return;
    }
    markDirty();
    setSelectedTagIds([...selectedTagIds, tagId]);
  };

  const insertInline = (before: string, after: string, placeholder: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = content.slice(start, end) || placeholder;
    const next = `${content.slice(0, start)}${before}${selected}${after}${content.slice(end)}`;
    setContent(next);
    markDirty();
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  };

  const insertBlock = (prefix: string, suffix = "", placeholder = "") => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const lineStart = content.lastIndexOf("\n", start - 1) + 1;
    const selected = content.slice(start, end) || placeholder;
    const next = `${content.slice(0, lineStart)}${prefix}${content.slice(lineStart, start)}${selected}${suffix}${content.slice(end)}`;
    setContent(next);
    markDirty();
    requestAnimationFrame(() => {
      textarea.focus();
      const cursor = lineStart + prefix.length + (start - lineStart) + selected.length;
      textarea.setSelectionRange(cursor, cursor);
    });
  };

  const insertSnippet = (snippet: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const next = `${content.slice(0, start)}${snippet}${content.slice(end)}`;
    setContent(next);
    markDirty();
    requestAnimationFrame(() => {
      textarea.focus();
      const cursor = start + snippet.length;
      textarea.setSelectionRange(cursor, cursor);
    });
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void persist("save");
    } else if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void (status === "PUBLISHED" ? persist("save") : persist("publish"));
    } else if (event.key === "Tab") {
      event.preventDefault();
      insertSnippet("  ");
    }
  };

  const isPublished = status === "PUBLISHED";
  const isArchived = status === "ARCHIVED";
  const isBusy = busyAction !== null;
  const canEditSlug = status === "DRAFT";

  const saveLabel = stateLabel(saveState, savedAt, Boolean(postId));

  const primaryLabel = isArchived ? "恢复发布" : isPublished ? "更新发布" : "发布文章";
  const handlePrimary = () => {
    if (isArchived) void persist("restore");
    else void (isPublished ? persist("save") : persist("publish"));
  };

  const handleArchive = () => {
    if (!isPublished) return;
    if (!window.confirm("归档后文章会从公开页面、搜索和 sitemap 中移除，但内容会保留。确定归档？")) return;
    void persist("archive");
  };

  return (
    <div
      className={cn(
        "flex flex-col",
        fullscreen
          ? "fixed inset-0 z-50 overflow-hidden bg-[color:var(--background)] p-2 pb-16 md:p-4 md:pb-4"
          : "space-y-4",
      )}
    >
      <header className={cn("z-20 bg-[color:var(--background)]", !fullscreen && "sticky top-0 -mx-1 px-1 pb-2")}>
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] px-3 py-2.5">
          <Link
            href="/admin/posts"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs text-[color:var(--muted)] hover:text-[color:var(--accent)]"
            aria-label="返回文章列表"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">文章列表</span>
          </Link>
          <span className="h-5 w-px bg-[color:var(--border)]" aria-hidden />
          <PostStatusBadge status={status} />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{title.trim() || "未命名文章"}</span>
          <span
            aria-live="polite"
            className={cn(
              "inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px]",
              saveState === "error" || saveState === "conflict"
                ? "bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300"
                : saveState === "saved"
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300"
                  : "bg-[color:var(--surface-subtle)] text-[color:var(--muted)]",
            )}
          >
            {saveState === "saving" ? <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden /> : null}
            {saveState === "saved" ? <CheckCircle2 className="h-3 w-3" aria-hidden /> : null}
            {saveState === "error" || saveState === "conflict" ? <TriangleAlert className="h-3 w-3" aria-hidden /> : null}
            {saveLabel}
          </span>
          <div className="hidden items-center gap-2 md:flex">
            <Button type="button" variant="outline" size="sm" onClick={() => void persist("save")} disabled={isBusy} className="h-8 text-xs">
              <Save className="h-3.5 w-3.5" aria-hidden />
              {isBusy && busyAction === "save" ? "保存中…" : isPublished || isArchived ? "保存更改" : "保存草稿"}
            </Button>
            {isPublished ? (
              <Button type="button" variant="outline" size="sm" onClick={handleArchive} disabled={isBusy} className="h-8 text-xs text-[color:var(--danger)]">
                <ArchiveRestore className="h-3.5 w-3.5" aria-hidden />
                归档
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              onClick={handlePrimary}
              disabled={isBusy}
              className="h-8 bg-emerald-600 text-xs hover:bg-emerald-500"
            >
              {isBusy && (busyAction === "publish" || busyAction === "restore") ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Eye className="h-3.5 w-3.5" aria-hidden />}
              {isBusy && busyAction === "publish" ? "发布中…" : primaryLabel}
            </Button>
            <Button type="button" variant="ghost" size="icon" onClick={() => setFullscreen((value) => !value)} aria-label={fullscreen ? "退出全屏编辑" : "全屏编辑"} className="h-8 w-8">
              {fullscreen ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
            </Button>
          </div>
        </div>

        {fullscreen ? (
          <div className="mt-2 flex flex-col gap-2 rounded-lg border border-[color:var(--border)] bg-[color:var(--card)] px-3 py-2 sm:flex-row sm:items-center">
            <input
              value={title}
              onChange={(event) => changeTitle(event.target.value)}
              maxLength={200}
              aria-label="文章标题"
              className="min-w-0 flex-1 border-0 bg-transparent text-lg font-semibold outline-none"
              placeholder="文章标题"
            />
            <div className="flex items-center gap-1 text-[11px] text-[color:var(--muted)]">
              <span>/posts/</span>
              <input
                value={slug}
                onChange={(event) => {
                  setSlug(event.target.value);
                  setSlugTouched(true);
                  markDirty();
                }}
                maxLength={160}
                disabled={!canEditSlug}
                aria-label="文章 slug"
                className="w-40 border-b border-[color:var(--border)] bg-transparent px-1 py-0.5 font-mono text-[11px] text-[color:var(--foreground)] outline-none disabled:opacity-60"
              />
            </div>
          </div>
        ) : null}
      </header>

      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-red-300/70 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-800/60 dark:bg-red-950/30 dark:text-red-300">
          <TriangleAlert className="h-4 w-4" aria-hidden />
          <span className="min-w-0 flex-1">{error}</span>
          {saveState === "conflict" ? (
            <Button type="button" variant="outline" size="sm" className="h-7 text-[11px]" onClick={() => window.location.reload()}>
              刷新页面
            </Button>
          ) : null}
        </div>
      ) : null}

      {!fullscreen ? (
        <section className="admin-card space-y-4 p-4">
          <div>
            <label htmlFor="post-title" className="admin-label">标题</label>
            <input
              id="post-title"
              value={title}
              onChange={(event) => changeTitle(event.target.value)}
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
                onChange={(event) => {
                  setSlug(event.target.value);
                  setSlugTouched(true);
                  markDirty();
                }}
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
              onChange={(event) => {
                setSummary(event.target.value);
                markDirty();
              }}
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
                onChange={(event) => {
                  setCategoryId(event.target.value);
                  markDirty();
                }}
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
                        onClick={() => toggleTag(tag.id)}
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
              onChange={(event) => {
                setIsPinned(event.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-sky-600"
            />
            <Pin className="h-3.5 w-3.5 text-[color:var(--muted)]" aria-hidden />
            置顶文章
          </label>
        </section>
      ) : null}

      <section
        className={cn(
          "admin-card flex min-h-0 flex-col overflow-hidden",
          fullscreen ? "mt-2 flex-1" : "h-[calc(100dvh-250px)] min-h-[540px] max-h-[920px]",
        )}
      >
        <div className="flex items-center gap-1 border-b border-[color:var(--border)] p-1.5 md:hidden" role="tablist" aria-label="编辑器视图">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "edit"}
            onClick={() => setMobileTab("edit")}
            className={cn("flex h-8 flex-1 items-center justify-center gap-1 rounded-md text-xs", mobileTab === "edit" ? "bg-[color:var(--surface-subtle)] font-medium" : "text-[color:var(--muted)]")}
          >
            <Code2 className="h-3.5 w-3.5" aria-hidden />
            编辑
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "preview"}
            onClick={() => setMobileTab("preview")}
            className={cn("flex h-8 flex-1 items-center justify-center gap-1 rounded-md text-xs", mobileTab === "preview" ? "bg-[color:var(--surface-subtle)] font-medium" : "text-[color:var(--muted)]")}
          >
            <Eye className="h-3.5 w-3.5" aria-hidden />
            预览
          </button>
        </div>

        <div
          ref={splitRef}
          className="admin-split min-h-0 flex-1"
          style={{ "--split": `${split}%` } as CSSProperties}
        >
          <div className={cn("min-h-0 flex-col", mobileTab === "edit" ? "flex" : "hidden", "md:flex")}>
            <div className="flex flex-wrap items-center gap-0.5 border-b border-[color:var(--border)] bg-[color:var(--surface-subtle)] px-1.5 py-1">
              <ToolButton label="粗体" onClick={() => insertInline("**", "**", "粗体文本")}><Bold className="h-3.5 w-3.5" aria-hidden /></ToolButton>
              <ToolButton label="斜体" onClick={() => insertInline("*", "*", "斜体文本")}><Italic className="h-3.5 w-3.5" aria-hidden /></ToolButton>
              <ToolButton label="一级标题" onClick={() => insertBlock("# ", "", "标题")}><Heading1 className="h-3.5 w-3.5" aria-hidden /></ToolButton>
              <ToolButton label="二级标题" onClick={() => insertBlock("## ", "", "标题")}><Heading2 className="h-3.5 w-3.5" aria-hidden /></ToolButton>
              <ToolButton label="无序列表" onClick={() => insertBlock("- ", "", "列表项")}><List className="h-3.5 w-3.5" aria-hidden /></ToolButton>
              <ToolButton label="表格" onClick={() => insertSnippet("\n| 列 1 | 列 2 |\n| --- | --- |\n| 内容 | 内容 |\n")}><Table2 className="h-3.5 w-3.5" aria-hidden /></ToolButton>
              <ToolButton label="代码块" onClick={() => insertSnippet("\n```text\n代码\n```\n")}><Code2 className="h-3.5 w-3.5" aria-hidden /></ToolButton>
              <ToolButton label="公式" onClick={() => insertSnippet("\n$$\nE = mc^2\n$$\n")}><Sigma className="h-3.5 w-3.5" aria-hidden /></ToolButton>
              <ToolButton label="流程图" onClick={() => insertSnippet("\n```mermaid\nflowchart TD\n  A[开始] --> B[结束]\n```\n")}><Workflow className="h-3.5 w-3.5" aria-hidden /></ToolButton>
              <span className="ml-auto hidden items-center gap-1 px-1 text-[10px] text-[color:var(--muted)] xl:flex">
                <Columns2 className="h-3 w-3" aria-hidden />
                拖动分隔条调整比例
              </span>
            </div>
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(event) => {
                setContent(event.target.value);
                markDirty();
              }}
              onKeyDown={handleKeyDown}
              spellCheck={false}
              aria-label="Markdown 源码"
              placeholder="## 什么是 API?&#10;&#10;API 是软件之间的接口契约。&#10;&#10;```http&#10;GET /api/posts&#10;```"
              className="admin-editor-textarea min-h-0 flex-1"
            />
            <div className="flex items-center justify-between gap-2 border-t border-[color:var(--border)] px-3 py-1.5 text-[10px] text-[color:var(--muted)]">
              <span>{content.length} 字符</span>
              <span>{byteLength(content)} / {MAX_CONTENT_BYTES} 字节</span>
            </div>
          </div>

          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="调整源码与预览宽度"
            aria-valuemin={30}
            aria-valuemax={70}
            aria-valuenow={split}
            tabIndex={0}
            onPointerDown={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft") setSplit((value) => Math.max(30, value - 2));
              if (event.key === "ArrowRight") setSplit((value) => Math.min(70, value + 2));
            }}
            className={cn(
              "admin-split-divider relative cursor-col-resize touch-none bg-[color:var(--border)]",
              dragging && "bg-[color:var(--accent)]",
            )}
          >
            <span className="absolute left-1/2 top-1/2 h-8 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[color:var(--muted)] opacity-35" aria-hidden />
          </div>

          <div className={cn("min-h-0 flex-col", mobileTab === "preview" ? "flex" : "hidden", "md:flex")}>
            <div className="flex items-center justify-between gap-2 border-b border-[color:var(--border)] bg-[color:var(--surface-subtle)] px-3 py-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium">
                <Eye className="h-3.5 w-3.5 text-[color:var(--muted)]" aria-hidden />
                实时预览
              </div>
              <span className="text-[10px] text-[color:var(--muted)]">
                {previewState === "loading" ? "正在更新…" : previewState === "error" ? "预览失败" : "与公开页面同一渲染器"}
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {content.trim() ? (
                previewState === "error" ? (
                  <div className="p-5 text-xs text-[color:var(--danger)]">预览生成失败，请检查内容或稍后重试。源码不受影响。</div>
                ) : previewHtml ? (
                  <MarkdownPreview html={previewHtml} />
                ) : (
                  <div className="p-5 text-xs text-[color:var(--muted)]">正在生成预览…</div>
                )
              ) : (
                <div className="p-5 text-xs leading-6 text-[color:var(--muted)]">
                  开始输入 Markdown 后，这里会显示与公开文章一致的安全渲染结果。
                  <br />
                  支持 GFM、KaTeX、Mermaid、代码高亮与脚注。
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <div className={cn("sticky bottom-0 z-30 -mx-1 border-t border-[color:var(--border)] bg-[color:var(--background)]/95 px-2 py-2 backdrop-blur md:hidden", fullscreen && "fixed inset-x-0 bottom-0 mx-0")}>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void persist("save")} disabled={isBusy} className="h-10 flex-1 text-xs">
            <Save className="h-3.5 w-3.5" aria-hidden />
            {isBusy && busyAction === "save" ? "保存中…" : isPublished || isArchived ? "保存更改" : "保存草稿"}
          </Button>
          {isPublished ? (
            <Button type="button" variant="outline" size="sm" onClick={handleArchive} disabled={isBusy} className="h-10 text-xs text-[color:var(--danger)]">
              归档
            </Button>
          ) : null}
          <Button type="button" size="sm" onClick={handlePrimary} disabled={isBusy} className="h-10 flex-1 bg-emerald-600 text-xs hover:bg-emerald-500">
            <Eye className="h-3.5 w-3.5" aria-hidden />
            {isBusy && busyAction === "publish" ? "发布中…" : primaryLabel}
          </Button>
          <Button type="button" variant="ghost" size="icon" onClick={() => setFullscreen((value) => !value)} aria-label={fullscreen ? "退出全屏编辑" : "全屏编辑"} className="h-10 w-10">
            {fullscreen ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
          </Button>
        </div>
      </div>

      <p className="hidden text-[10px] leading-5 text-[color:var(--muted)] md:block">
        快捷键：{`Ctrl/⌘ + S`} 保存，{`Ctrl/⌘ + Enter`} 发布；全屏时按 {`Esc`} 退出。
        {status === "PUBLISHED" ? " 已发布文章的 slug 已锁定。" : ""}
      </p>
    </div>
  );
}

function ToolButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className="inline-flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 text-[color:var(--muted)] hover:bg-[color:var(--card)] hover:text-[color:var(--foreground)]"
    >
      {children}
    </button>
  );
}
