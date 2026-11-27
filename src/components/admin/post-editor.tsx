"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArchiveRestore,
  ArrowLeft,
  CheckCircle2,
  Eye,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Save,
  TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { PostStatus } from "@/generated/prisma/enums";
import { formatAdminTime } from "@/lib/admin-format";
import { readDraft, removeDraft, writeDraft } from "@/lib/admin-draft-storage";
import { cn } from "@/lib/utils";
import { PostStatusBadge } from "@/components/admin/content-ui";
import { PostMetadataFields } from "@/components/admin/post-editor-fields";
import { authorizeAdminLeave, clearAdminLeaveAuthorization, consumeAdminLeaveAuthorization, setAdminLeaveGuard } from "@/components/admin/navigation-guard";
import { MarkdownEditorWorkspace } from "@/components/admin/post-editor-workspace";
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

interface DraftSnapshot {
  title?: string;
  slug?: string;
  summary?: string;
  content?: string;
  categoryId?: string;
  tagIds?: string[];
  isPinned?: boolean;
  baseUpdatedAt?: string | null;
}

function draftSignature(draft: DraftSnapshot): string {
  return JSON.stringify({
    title: draft.title ?? "",
    slug: draft.slug ?? "",
    summary: draft.summary ?? "",
    content: draft.content ?? "",
    categoryId: draft.categoryId ?? null,
    tagIds: [...(draft.tagIds ?? [])].sort(),
    isPinned: Boolean(draft.isPinned),
    baseUpdatedAt: draft.baseUpdatedAt ?? null,
  });
}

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
  const pathname = usePathname();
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
  const pendingNavigateRef = useRef(false);
  const navigationLockedRef = useRef(false);
  const currentUrlRef = useRef("");
  const draftLoadedRef = useRef(false);
  const [navigationLocked, setNavigationLocked] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const [conflictDrafts, setConflictDrafts] = useState<DraftSnapshot[]>([]);
  const [conflictCopied, setConflictCopied] = useState<number | null>(null);
  const [unsavedCopied, setUnsavedCopied] = useState(false);
  const [draftPersistedRevision, setDraftPersistedRevision] = useState<number | null>(null);
  const [draftAttemptedRevision, setDraftAttemptedRevision] = useState<number | null>(null);
  const conflictProtectedRef = useRef(false);
  const conflictSourceKeyRef = useRef<string | null>(null);
  const pendingNewCleanupRef = useRef(false);
  const draftSaveFailed =
    dirty &&
    draftAttemptedRevision === revisionRef.current &&
    draftPersistedRevision !== revisionRef.current;

  const markDirty = useCallback(() => {
    if (navigationLockedRef.current) return;
    revisionRef.current += 1;
    dirtyRef.current = true;
    setDirty(true);
    setSaveState((current) => (current === "saving" ? current : "dirty"));
    setError(null);
  }, []);

  const beginNavigation = useCallback(() => {
    navigationLockedRef.current = true;
    setNavigationLocked(true);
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
          if (revisionRef.current === requestRevision) {
            beginNavigation();
            router.replace(`/admin/posts/${result.id}`);
          } else {
            // A newer edit arrived while the create request was in flight. Keep the
            // editor mounted until that edit has been persisted, otherwise the
            // route replacement would remount the editor with stale server data.
            pendingNavigateRef.current = true;
          }
        } else if (pendingNavigateRef.current && revisionRef.current === requestRevision) {
          pendingNavigateRef.current = false;
          beginNavigation();
          router.replace(`/admin/posts/${result.id ?? postId}`);
        }
        const wasNew = !postId;
        if (result.id && !postId && revisionRef.current !== requestRevision) pendingNewCleanupRef.current = true;
        if (revisionRef.current === requestRevision && !conflictProtectedRef.current) {
          removeDraft(`synapse-admin-draft:${result.id ?? postId ?? "new"}`);
          if (wasNew || pendingNewCleanupRef.current) {
            removeDraft("synapse-admin-draft:new");
            pendingNewCleanupRef.current = false;
          }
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
    [beginNavigation, categoryId, content, csrfToken, isPinned, postId, router, selectedTagIds, slug, status, summary, title, updatedAt],
  );

  useEffect(() => {
    // 只有草稿可以自动写服务器；已发布/归档内容必须由用户明确点击更新。
    if (status !== "DRAFT" || !postId || !dirty || savingRef.current || conflictRef.current) return;
    if (saveState === "saving" || saveState === "error" || saveState === "conflict") return;
    const timer = window.setTimeout(() => {
      if (dirtyRef.current && !conflictRef.current) void persist("autosave");
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [status, postId, dirty, saveState, persist]);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current || consumeAdminLeaveAuthorization()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  useEffect(() => {
    currentUrlRef.current = window.location.href;
    // 首次保存会把 /new 切换为真实文章 ID；pathname 变化后必须重新捕获
    // 当前编辑器的 URL 与 Next 完整 history.state。
    setAdminLeaveGuard({ dirty, url: currentUrlRef.current, state: window.history.state });
    return () => {
      setAdminLeaveGuard(null);
      // 已确认的导航一旦卸载编辑器，授权立即清除，不残留到后续导航。
      clearAdminLeaveAuthorization();
    };
  }, [dirty, pathname]);

  const draftKey = postId ? `synapse-admin-draft:${postId}` : "synapse-admin-draft:new";
  const conflictKey = postId ? `synapse-admin-draft-conflict:${postId}` : "synapse-admin-draft-conflict:new";

  useEffect(() => {
    if (draftLoadedRef.current) return;
    draftLoadedRef.current = true;
    try {
      const conflictRaw = readDraft(conflictKey);
      if (conflictRaw) {
        const parsed = JSON.parse(conflictRaw) as DraftSnapshot[] | DraftSnapshot;
        setConflictDrafts(Array.isArray(parsed) ? parsed : [parsed]);
      }
      const raw = readDraft(draftKey);
      if (!raw) return;
      const draft = JSON.parse(raw) as {
        title?: string;
        slug?: string;
        summary?: string;
        content?: string;
        categoryId?: string;
        tagIds?: string[];
        isPinned?: boolean;
        baseUpdatedAt?: string | null;
      };
      if (postId && updatedAt && draft.baseUpdatedAt && draft.baseUpdatedAt !== updatedAt) {
        // 服务器已有更新版本。不要自动覆盖，也不要把冲突稿降级成普通草稿；
        // 保留独立冲突快照，用户可查看、复制后人工合并。
        const existingRaw = readDraft(conflictKey);
        let existing: DraftSnapshot[] = [];
        try {
          const parsed = existingRaw ? (JSON.parse(existingRaw) as DraftSnapshot[] | DraftSnapshot) : [];
          existing = Array.isArray(parsed) ? parsed : [parsed];
        } catch {
          existing = [];
        }
        const checkpoint = draftSignature(draft);
        const merged = existing.some((item) => draftSignature(item) === checkpoint) ? existing : [...existing, draft];
        if (!writeDraft(conflictKey, JSON.stringify(merged))) {
          conflictProtectedRef.current = true;
          conflictSourceKeyRef.current = draftKey;
          setConflictDrafts(merged);
          setError("冲突草稿未能写入本地存储；已保留原草稿并在上方展示，请立即复制备份。");
          return;
        }
        removeDraft(draftKey);
        setConflictDrafts(merged);
        return;
      }
      if (
        draft.title === title &&
        draft.slug === slug &&
        draft.summary === summary &&
        draft.content === content &&
        (draft.categoryId === undefined || draft.categoryId === categoryId) &&
        (!draft.tagIds || draft.tagIds.join(",") === selectedTagIds.join(",")) &&
        Boolean(draft.isPinned) === isPinned
      ) {
        return;
      }
      if (draft.title !== undefined) setTitle(draft.title);
      if (draft.slug !== undefined) {
        setSlug(draft.slug);
        setSlugTouched(true);
      }
      if (draft.summary !== undefined) setSummary(draft.summary);
      if (draft.content !== undefined) setContent(draft.content);
      if (draft.categoryId !== undefined) setCategoryId(draft.categoryId);
      if (draft.tagIds) setSelectedTagIds(draft.tagIds);
      if (draft.isPinned !== undefined) setIsPinned(draft.isPinned);
      markDirty();
      setDraftRestored(true);
    } catch {
      // 损坏的草稿快照不应阻止编辑器打开。
    }
  }, [categoryId, conflictKey, content, draftKey, isPinned, markDirty, postId, selectedTagIds, slug, summary, title, updatedAt]);

  useEffect(() => {
    if (!dirty || navigationLocked || conflictProtectedRef.current) return;
    const effectRevision = revisionRef.current;
    setDraftAttemptedRevision(effectRevision);
    try {
      const persisted = writeDraft(
        draftKey,
        JSON.stringify({
          title,
          slug,
          summary,
          content,
          categoryId,
          tagIds: selectedTagIds,
          isPinned,
          baseUpdatedAt: updatedAt ?? null,
        }),
      );
      // 旧 revision 写入成功不能证明当前 revision 已保存。
      if (persisted) setDraftPersistedRevision(effectRevision);
      else setDraftPersistedRevision(null);
    } catch {
      setDraftPersistedRevision(null);
    }
  }, [categoryId, content, dirty, draftKey, isPinned, navigationLocked, selectedTagIds, slug, summary, title, updatedAt]);

  useEffect(() => {
    if (!navigationLocked) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }, [navigationLocked]);

  useEffect(() => {
    if (!dirty) return;

    const confirmLeave = () =>
      window.confirm("有未保存的更改，离开会丢失。确定离开？");

    const handleLinkClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a");
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (confirmLeave()) return;
      event.preventDefault();
      event.stopPropagation();
    };

    const handleFormSubmit = (event: SubmitEvent) => {
      if (event.defaultPrevented) return;
      if (confirmLeave()) {
        // 只有真正继续原生提交时才需要抑制同一次导航的 beforeunload。
        // Next Server Action 会在冒泡阶段 preventDefault，届时立即撤销授权。
        authorizeAdminLeave();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };

    const clearPreventedFormAuthorization = (event: SubmitEvent) => {
      if (event.defaultPrevented) clearAdminLeaveAuthorization();
    };

    document.addEventListener("click", handleLinkClick, true);
    document.addEventListener("submit", handleFormSubmit, true);
    document.addEventListener("submit", clearPreventedFormAuthorization);
    return () => {
      document.removeEventListener("click", handleLinkClick, true);
      document.removeEventListener("submit", handleFormSubmit, true);
      document.removeEventListener("submit", clearPreventedFormAuthorization);
    };
  }, [dirty]);

  useEffect(() => {
    setUnsavedCopied(false);
  }, [content]);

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
      if (status === "ARCHIVED") void persist("restore");
      else void (status === "PUBLISHED" ? persist("save") : persist("publish"));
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

  const copyConflictDraft = async (index: number) => {
    const draft = conflictDrafts[index];
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(draft, null, 2));
      setConflictCopied(index);
    } catch {
      setError("复制失败，请在“查看冲突草稿”中手动复制。");
    }
  };

  const copyUnsavedContent = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setUnsavedCopied(true);
    } catch {
      setError("复制失败，请手动选中正文复制。");
    }
  };

  const discardConflictDrafts = () => {
    if (!window.confirm("确定丢弃全部冲突草稿？此操作不可恢复。")) return;
    removeDraft(conflictKey);
    if (conflictSourceKeyRef.current) removeDraft(conflictSourceKeyRef.current);
    conflictSourceKeyRef.current = null;
    conflictProtectedRef.current = false;
    setConflictDrafts([]);
    setConflictCopied(null);
  };

  return (
    <div
      data-testid="post-editor"
      data-pathname={pathname}
      className={cn(
        "flex flex-col",
        fullscreen
          ? "fixed inset-0 z-50 overflow-hidden bg-[color:var(--background)] p-2 pb-16 md:p-4 md:pb-4"
          : "space-y-4",
      )}
    >
      {navigationLocked ? (
        <div
          role="status"
          aria-live="assertive"
          className="fixed inset-0 z-[60] grid place-items-center bg-[color:var(--background)]/85 backdrop-blur-sm"
        >
          <div className="flex items-center gap-2 rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] px-4 py-3 text-sm shadow-lg">
            <LoaderCircle className="h-4 w-4 animate-spin text-sky-600" aria-hidden />
            正在打开文章…
          </div>
        </div>
      ) : null}

      <fieldset disabled={navigationLocked} className="contents">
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
            {!isPublished ? (
              <Button type="button" variant="outline" size="sm" onClick={() => void persist("save")} disabled={isBusy} className="h-8 text-xs">
                <Save className="h-3.5 w-3.5" aria-hidden />
                {isBusy && busyAction === "save" ? "保存中…" : isArchived ? "保存更改" : "保存草稿"}
              </Button>
            ) : null}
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

      {isPublished ? (
        <div
          role="note"
          data-testid="published-autosave-notice"
          className="rounded-lg border border-sky-300/80 bg-sky-50 px-3 py-2.5 text-xs leading-5 text-sky-900 dark:border-sky-800/60 dark:bg-sky-950/30 dark:text-sky-100"
        >
          已发布文章<strong className="font-semibold">不会自动保存</strong>。修改只保留在本地草稿；点击“更新发布”（或按 Ctrl/⌘ + S）后，公开页面会立即更新。
        </div>
      ) : null}

      {conflictDrafts.length > 0 ? (
        <div role="alert" className="rounded-lg border border-amber-300/80 bg-amber-50 px-3 py-3 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-100">
          <div className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="font-medium">
                检测到 {conflictDrafts.length} 份基于旧版本的未保存草稿。服务器已有更新，未自动恢复，避免覆盖新内容。
              </p>
              {conflictDrafts.map((draft, index) => (
                <details key={`${index}-${draft.baseUpdatedAt ?? "unknown"}`} className="rounded-md border border-amber-300/60 bg-[color:var(--card)]/70 p-2">
                  <summary className="cursor-pointer select-none">
                    查看冲突草稿 {index + 1}：{draft.title || "未命名"}
                  </summary>
                  <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[11px] text-[color:var(--foreground)]">
                    {JSON.stringify(draft, null, 2)}
                  </pre>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="mt-2 h-8 text-[11px]"
                    onClick={() => void copyConflictDraft(index)}
                  >
                    {conflictCopied === index ? "已复制" : `复制草稿 ${index + 1}`}
                  </Button>
                </details>
              ))}
              <Button type="button" size="sm" variant="ghost" className="h-8 text-[11px]" onClick={discardConflictDrafts}>
                丢弃全部冲突草稿
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {draftRestored ? (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-sky-300/70 bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:border-sky-800/60 dark:bg-sky-950/30 dark:text-sky-200">
          <CheckCircle2 className="h-4 w-4" aria-hidden />
          已恢复上次未保存的草稿；确认后请保存。
        </div>
      ) : null}
      {draftSaveFailed && !navigationLocked ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-red-300/80 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-800/60 dark:bg-red-950/30 dark:text-red-200">
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            本地草稿无法写入（存储不可用），离开或刷新可能丢失当前正文。请立即复制正文或重试保存。
          </span>
          <Button type="button" size="sm" variant="outline" className="h-8 text-[11px]" onClick={() => void copyUnsavedContent()}>
            {unsavedCopied ? "已复制" : "复制正文"}
          </Button>
        </div>
      ) : null}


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
        <PostMetadataFields
          title={title}
          slug={slug}
          summary={summary}
          categoryId={categoryId}
          selectedTagIds={selectedTagIds}
          isPinned={isPinned}
          canEditSlug={canEditSlug}
          categories={categories}
          tags={tags}
          onTitleChange={changeTitle}
          onSlugChange={(value) => {
            setSlug(value);
            setSlugTouched(true);
            markDirty();
          }}
          onSummaryChange={(value) => {
            setSummary(value);
            markDirty();
          }}
          onCategoryChange={(value) => {
            setCategoryId(value);
            markDirty();
          }}
          onToggleTag={toggleTag}
          onPinnedChange={(value) => {
            setIsPinned(value);
            markDirty();
          }}
        />
      ) : null}

      <MarkdownEditorWorkspace
        fullscreen={fullscreen}
        locked={navigationLocked}
        mobileTab={mobileTab}
        onMobileTabChange={setMobileTab}
        splitRef={splitRef}
        split={split}
        onSplitChange={setSplit}
        dragging={dragging}
        onDraggingChange={setDragging}
        content={content}
        contentBytes={byteLength(content)}
        maxContentBytes={MAX_CONTENT_BYTES}
        onContentChange={(value) => {
          setContent(value);
          markDirty();
        }}
        onKeyDown={handleKeyDown}
        textareaRef={textareaRef}
        previewState={previewState}
        previewHtml={previewHtml}
        onInsertInline={insertInline}
        onInsertBlock={insertBlock}
        onInsertSnippet={insertSnippet}
      />

      <div className={cn("sticky bottom-0 z-30 -mx-1 border-t border-[color:var(--border)] bg-[color:var(--background)]/95 px-2 py-2 backdrop-blur md:hidden", fullscreen && "fixed inset-x-0 bottom-0 mx-0")}>
        <div className="flex items-center gap-2">
          {!isPublished ? (
            <Button type="button" variant="outline" size="sm" onClick={() => void persist("save")} disabled={isBusy} className="h-10 flex-1 text-xs">
              <Save className="h-3.5 w-3.5" aria-hidden />
              {isBusy && busyAction === "save" ? "保存中…" : isArchived ? "保存更改" : "保存草稿"}
            </Button>
          ) : null}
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
        快捷键：{`Ctrl/⌘ + S`} {isPublished ? "更新发布" : "保存"}，{`Ctrl/⌘ + Enter`} {isArchived ? "恢复发布" : isPublished ? "更新发布" : "发布"}；全屏时按 {`Esc`} 退出。
        {isPublished ? " 已发布文章的 slug 已锁定，自动保存已关闭。" : ""}
      </p>
      </fieldset>
    </div>
  );
}

