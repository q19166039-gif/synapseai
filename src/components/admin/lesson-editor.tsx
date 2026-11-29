"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArrowLeft,
  Eye,
  LoaderCircle,
  Maximize2,
  Minimize2,
  RotateCcw,
  Save,
  Send,
  TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { CourseStatusBadge } from "@/components/admin/course-ui";
import { MarkdownEditorWorkspace } from "@/components/admin/post-editor-workspace";
import { Button } from "@/components/ui/button";
import { formatAdminTime } from "@/lib/admin-format";
import { readDraft, removeDraft, writeDraft } from "@/lib/admin-draft-storage";
import { cn } from "@/lib/utils";
import { CourseStatus } from "@/generated/prisma/enums";
import { saveLessonAction, type LessonActionResult } from "@/server/courses/actions";

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_CONTENT_BYTES = 200_000;
const MAX_OBJECTIVES = 10_000;
const DRAFT_KEY_PREFIX = "synapse-course-lesson-draft:";

type Operation = "save" | "autosave" | "publish" | "archive" | "restore";
type SaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";
type PreviewState = "idle" | "loading" | "ready" | "error";

interface DraftSnapshot {
  baseVersion: number;
  title: string;
  slug: string;
  summary: string;
  content: string;
  learningObjectives: string;
  estimatedMinutes: number;
  savedAt: number;
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function stateLabel(state: SaveState, savedAt: Date | null): string {
  if (state === "saving") return "保存中…";
  if (state === "saved" && savedAt) return `已保存 ${formatAdminTime(savedAt)}`;
  if (state === "dirty") return "有未保存更改";
  if (state === "error") return "保存失败";
  if (state === "conflict") return "版本冲突，本地内容已保留";
  return "已加载";
}

export interface LessonEditorProps {
  lesson: {
    id: string;
    courseId: string;
    sectionId: string;
    slug: string;
    title: string;
    summary: string | null;
    content: string;
    learningObjectives: string | null;
    estimatedMinutes: number;
    status: CourseStatus;
    version: number;
    updatedAt: string;
    publishedAt: string | null;
    course: { id: string; slug: string; title: string; status: CourseStatus };
    section: { id: string; title: string };
  };
  csrfToken: string;
}

export function LessonEditor({ lesson, csrfToken }: LessonEditorProps) {
  const router = useRouter();
  const [title, setTitle] = useState(lesson.title);
  const [slug, setSlug] = useState(lesson.slug);
  const [summary, setSummary] = useState(lesson.summary ?? "");
  const [content, setContent] = useState(lesson.content);
  const [learningObjectives, setLearningObjectives] = useState(lesson.learningObjectives ?? "");
  const [estimatedMinutes, setEstimatedMinutes] = useState(lesson.estimatedMinutes);
  const [status, setStatus] = useState<CourseStatus>(lesson.status);
  const [slugFrozen, setSlugFrozen] = useState(lesson.publishedAt !== null);
  const [version, setVersion] = useState(lesson.version);
  const [updatedAt, setUpdatedAt] = useState<string>(lesson.updatedAt);
  const [savedAt, setSavedAt] = useState<Date | null>(new Date(lesson.updatedAt));
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Operation | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied">("idle");
  const [mobileTab, setMobileTab] = useState<"edit" | "preview">("edit");
  const [split, setSplit] = useState(50);
  const [dragging, setDragging] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [previewHtml, setPreviewHtml] = useState("");
  const [previewState, setPreviewState] = useState<PreviewState>("idle");

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const splitRef = useRef<HTMLDivElement>(null);
  const revisionRef = useRef(0);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const conflictRef = useRef(false);
  const previewSeqRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const draftLoadedRef = useRef(false);

  const draftKey = `${DRAFT_KEY_PREFIX}${lesson.id}`;
  const editable = status !== CourseStatus.ARCHIVED;
  const contentBytes = byteLength(content);
  const slugLocked = slugFrozen;

  const markDirty = useCallback(() => {
    revisionRef.current += 1;
    dirtyRef.current = true;
    setDirty(true);
    setSaveState((current) => (current === "saving" ? current : "dirty"));
    setError(null);
  }, []);

  const change = useCallback(
    <T,>(setter: (value: T) => void, value: T) => {
      setter(value);
      markDirty();
    },
    [markDirty],
  );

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
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  useEffect(() => {
    if (draftLoadedRef.current) return;
    draftLoadedRef.current = true;
    const raw = readDraft(draftKey);
    if (!raw) return;
    try {
      const draft = JSON.parse(raw) as Partial<DraftSnapshot>;
      if (typeof draft.content !== "string" || typeof draft.title !== "string") return;
      const differs =
        draft.title !== lesson.title ||
        (draft.slug ?? "") !== lesson.slug ||
        (draft.summary ?? "") !== (lesson.summary ?? "") ||
        draft.content !== lesson.content ||
        (draft.learningObjectives ?? "") !== (lesson.learningObjectives ?? "") ||
        draft.estimatedMinutes !== lesson.estimatedMinutes;
      if (!differs) return;
      setTitle(draft.title);
      setSlug(draft.slug ?? lesson.slug);
      setSummary(draft.summary ?? "");
      setContent(draft.content);
      setLearningObjectives(draft.learningObjectives ?? "");
      setEstimatedMinutes(draft.estimatedMinutes ?? lesson.estimatedMinutes);
      markDirty();
      setDraftRestored(true);
      if (typeof draft.baseVersion === "number" && draft.baseVersion !== lesson.version) {
        setSaveState("conflict");
        setError("本地草稿来自旧版本；服务端内容已变化。已载入本地内容，保存会触发版本冲突，请先复制或合并。");
        conflictRef.current = true;
      }
    } catch {
      // 本地草稿损坏时忽略，不阻塞服务端内容。
    }
  }, [draftKey, lesson.content, lesson.estimatedMinutes, lesson.learningObjectives, lesson.slug, lesson.summary, lesson.title, lesson.version, markDirty]);

  useEffect(() => {
    if (!dirty) return;
    const snapshot: DraftSnapshot = {
      baseVersion: version,
      title,
      slug,
      summary,
      content,
      learningObjectives,
      estimatedMinutes,
      savedAt: Date.now(),
    };
    writeDraft(draftKey, JSON.stringify(snapshot));
  }, [content, dirty, draftKey, estimatedMinutes, learningObjectives, slug, summary, title, version]);

  useEffect(() => {
    if (!dragging) return;
    const move = (event: PointerEvent) => {
      const element = splitRef.current;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const value = ((event.clientX - rect.left) / rect.width) * 100;
      setSplit(Math.min(70, Math.max(30, Math.round(value))));
    };
    const stop = () => setDragging(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
  }, [dragging]);

  useEffect(() => {
    if (!content.trim()) {
      previewAbortRef.current?.abort();
      setPreviewHtml("");
      setPreviewState("idle");
      return;
    }
    const seq = ++previewSeqRef.current;
    const controller = new AbortController();
    previewAbortRef.current?.abort();
    previewAbortRef.current = controller;
    setPreviewState("loading");
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/admin/markdown/preview", {
          method: "POST",
          headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
          body: JSON.stringify({ content }),
          signal: controller.signal,
        });
        if (seq !== previewSeqRef.current) return;
        if (!response.ok) {
          setPreviewState("error");
          return;
        }
        const data = (await response.json()) as { html?: string };
        if (seq !== previewSeqRef.current) return;
        setPreviewHtml(data.html ?? "");
        setPreviewState("ready");
      } catch (fetchError) {
        if (fetchError instanceof DOMException && fetchError.name === "AbortError") return;
        if (seq === previewSeqRef.current) setPreviewState("error");
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [content, csrfToken]);

  const persist = useCallback(
    async (operation: Operation): Promise<boolean> => {
      if (savingRef.current) return false;
      if (conflictRef.current && operation !== "restore") {
        setError("当前存在版本冲突，请先复制本地内容并刷新页面，或仅执行恢复操作。");
        return false;
      }
      if (!title.trim()) {
        setError("章节标题不能为空");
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
      if (learningObjectives.length > MAX_OBJECTIVES) {
        setError("学习目标超过 10000 字符上限");
        return false;
      }
      if (operation === "publish" && !content.trim()) {
        setError("发布前需要填写章节正文");
        return false;
      }
      if (operation === "autosave" && status !== CourseStatus.DRAFT) {
        setError("只有草稿章节允许自动保存；已发布章节请点击“保存更新”。");
        return false;
      }
      if ((operation === "archive" || operation === "restore") && dirtyRef.current) {
        setError("有未保存更改，请先保存或刷新页面后再执行状态操作。");
        return false;
      }

      const requestRevision = revisionRef.current;
      savingRef.current = true;
      setBusy(operation);
      setSaveState("saving");
      setError(null);

      const payload = {
        id: lesson.id,
        courseId: lesson.courseId,
        sectionId: lesson.sectionId,
        expectedVersion: version,
        title: title.trim(),
        slug: slug.trim(),
        summary: summary.trim(),
        content,
        learningObjectives: learningObjectives.trim(),
        estimatedMinutes,
        operation,
        csrfToken,
      };

      try {
        const result: LessonActionResult = await saveLessonAction(payload);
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
        if (result.version) setVersion(result.version);
        if (result.status) {
          setStatus(result.status);
          if (result.status === CourseStatus.PUBLISHED) setSlugFrozen(true);
        }
        if (result.updatedAt) {
          setUpdatedAt(result.updatedAt);
          setSavedAt(new Date(result.updatedAt));
        }
        conflictRef.current = false;
        removeDraft(draftKey);
        if (revisionRef.current === requestRevision) {
          dirtyRef.current = false;
          setDirty(false);
          setSaveState("saved");
        } else {
          setSaveState("dirty");
        }
        if (lesson.status !== result.status && result.status === CourseStatus.PUBLISHED) {
          router.refresh();
        }
        return true;
      } catch {
        setSaveState("error");
        setError("保存失败，请检查网络后重试");
        return false;
      } finally {
        savingRef.current = false;
        setBusy(null);
      }
    },
    [content, csrfToken, draftKey, estimatedMinutes, learningObjectives, lesson.courseId, lesson.id, lesson.sectionId, lesson.status, router, slug, status, summary, title, version],
  );

  // 草稿章节自动保存：1200ms 防抖，服务端仍会按版本号做并发保护。
  useEffect(() => {
    if (!dirty || status !== CourseStatus.DRAFT || conflictRef.current) return;
    const timer = window.setTimeout(() => void persist("autosave"), 1200);
    return () => window.clearTimeout(timer);
  }, [dirty, persist, status]);

  const copyLocal = async () => {
    const text = [
      `# ${title}`,
      "",
      `slug: ${slug}`,
      `预计学习时间: ${estimatedMinutes} 分钟`,
      "",
      "## 学习目标",
      learningObjectives,
      "",
      content,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopyState("copied");
      window.setTimeout(() => setCopyState("idle"), 2000);
    } catch {
      setError("复制失败，请手动选择正文内容。");
    }
  };

  const insertInline = (before: string, after: string, placeholder: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = content.slice(start, end) || placeholder;
    const next = `${content.slice(0, start)}${before}${selected}${after}${content.slice(end)}`;
    change(setContent, next);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  };

  const insertBlock = (prefix: string, suffix = "", placeholder = "文本") => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = content.lastIndexOf("\n", textarea.selectionStart - 1) + 1;
    const lineEndRaw = content.indexOf("\n", textarea.selectionEnd);
    const end = lineEndRaw === -1 ? content.length : lineEndRaw;
    const selected = content.slice(start, end) || placeholder;
    const next = `${content.slice(0, start)}${prefix}${selected}${suffix}${content.slice(end)}`;
    change(setContent, next);
    requestAnimationFrame(() => textarea.focus());
  };

  const insertSnippet = (snippet: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const next = `${content.slice(0, start)}${snippet}${content.slice(textarea.selectionEnd)}`;
    change(setContent, next);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + snippet.length, start + snippet.length);
    });
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void persist("save");
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      const textarea = event.currentTarget;
      const start = textarea.selectionStart;
      const next = `${content.slice(0, start)}  ${content.slice(textarea.selectionEnd)}`;
      change(setContent, next);
      requestAnimationFrame(() => textarea.setSelectionRange(start + 2, start + 2));
    }
  };

  return (
    <div className={cn(fullscreen && "fixed inset-0 z-50 overflow-y-auto bg-[color:var(--background)] p-2 md:p-4")}>
      <div className={cn("mx-auto flex min-h-full w-full max-w-[1500px] flex-col gap-3", !fullscreen && "space-y-3")}>
        <div className="flex flex-wrap items-center gap-2">
          {!fullscreen ? (
            <>
              <Link href={`/admin/courses/${lesson.courseId}`} className="inline-flex h-8 items-center gap-1 rounded-md border border-[color:var(--border)] px-2.5 text-[11px] text-[color:var(--muted)] hover:border-[color:var(--accent)]">
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
                返回课程结构
              </Link>
              <span className="text-[11px] text-[color:var(--muted)]">
                {lesson.course.title} / {lesson.section.title}
              </span>
            </>
          ) : null}
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <CourseStatusBadge status={status} />
            <span className="rounded-md border border-[color:var(--border)] px-2 py-1 text-[10px] text-[color:var(--muted)]">v{version}</span>
            <button type="button" onClick={() => setFullscreen((value) => !value)} className="inline-flex h-8 items-center gap-1 rounded-md border border-[color:var(--border)] px-2 text-[11px] text-[color:var(--muted)] hover:border-[color:var(--accent)]">
              {fullscreen ? <Minimize2 className="h-3.5 w-3.5" aria-hidden /> : <Maximize2 className="h-3.5 w-3.5" aria-hidden />}
              {fullscreen ? "退出全屏" : "全屏"}
            </button>
          </div>
        </div>

        {draftRestored ? (
          <div className="rounded-lg border border-sky-300/70 bg-sky-50 px-3 py-2 text-[11px] leading-5 text-sky-800 dark:border-sky-700/60 dark:bg-sky-950/30 dark:text-sky-200">
            已恢复本标签页的本地草稿。保存前请确认内容；服务端版本变化时会拒绝覆盖并保留本地内容。
          </div>
        ) : null}

        {error ? (
          <div className="flex flex-wrap items-start gap-2 rounded-lg border border-rose-300/70 bg-rose-50 px-3 py-2 text-[11px] leading-5 text-rose-800 dark:border-rose-700/60 dark:bg-rose-950/30 dark:text-rose-200">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5" aria-hidden />
            <span className="min-w-0 flex-1">{error}</span>
            {saveState === "conflict" ? (
              <button type="button" onClick={() => void copyLocal()} className="rounded-md border border-rose-300/70 px-2 py-1 text-[10px] font-medium hover:bg-rose-100 dark:border-rose-700/60 dark:hover:bg-rose-950/50">
                {copyState === "copied" ? "已复制" : "复制本地内容"}
              </button>
            ) : null}
          </div>
        ) : null}

        {!fullscreen ? (
          <section className="admin-card space-y-4 p-4">
            <div className="grid gap-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
              <div>
                <label htmlFor="lesson-title" className="admin-label">章节标题</label>
                <input
                  id="lesson-title"
                  value={title}
                  onChange={(event) => change(setTitle, event.target.value)}
                  disabled={!editable}
                  maxLength={200}
                  className="admin-input text-lg font-semibold"
                />
              </div>
              <div>
                <label htmlFor="lesson-slug" className="admin-label">章节 Slug</label>
                <div className="flex items-center rounded-lg border border-[color:var(--border)] bg-[color:var(--card)] focus-within:border-[color:var(--accent)]">
                  <span className="pl-3 font-mono text-[10px] text-[color:var(--muted)]">/{lesson.course.slug}/</span>
                  <input
                    id="lesson-slug"
                    value={slug}
                    onChange={(event) => change(setSlug, event.target.value)}
                    disabled={!editable || slugLocked}
                    maxLength={160}
                    className="h-10 min-w-0 flex-1 border-0 bg-transparent px-1 font-mono text-xs outline-none disabled:opacity-60"
                  />
                </div>
                <p className="admin-hint">{slugLocked ? "首次发布后 slug 已冻结；归档或恢复草稿都不会解锁。" : "同一课程内唯一；首次发布后冻结。"}</p>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_180px]">
              <div>
                <label htmlFor="lesson-summary" className="admin-label">章节摘要</label>
                <textarea
                  id="lesson-summary"
                  value={summary}
                  onChange={(event) => change(setSummary, event.target.value)}
                  disabled={!editable}
                  maxLength={500}
                  rows={2}
                  className="admin-textarea min-h-[72px]"
                />
              </div>
              <div>
                <label htmlFor="lesson-minutes" className="admin-label">预计学习时间（分钟）</label>
                <input
                  id="lesson-minutes"
                  type="number"
                  min={1}
                  max={600}
                  value={estimatedMinutes}
                  onChange={(event) => change(setEstimatedMinutes, Number(event.target.value))}
                  disabled={!editable}
                  className="admin-input"
                />
              </div>
            </div>

            <div>
              <label htmlFor="lesson-objectives" className="admin-label">学习目标</label>
              <textarea
                id="lesson-objectives"
                value={learningObjectives}
                onChange={(event) => change(setLearningObjectives, event.target.value)}
                disabled={!editable}
                maxLength={MAX_OBJECTIVES}
                rows={4}
                placeholder="每行一个学习目标；仅课程作者可见于后台编辑。"
                className="admin-textarea min-h-[96px]"
              />
              <p className="admin-hint">{learningObjectives.length} / {MAX_OBJECTIVES}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-[color:var(--border)] pt-3">
              {status === CourseStatus.DRAFT ? (
                <Button type="button" size="sm" onClick={() => void persist("save")} disabled={busy !== null}>
                  {busy === "save" ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                  保存草稿
                </Button>
              ) : null}
              {status === CourseStatus.PUBLISHED ? (
                <Button type="button" size="sm" onClick={() => void persist("save")} disabled={busy !== null}>
                  {busy === "save" ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                  保存更新
                </Button>
              ) : null}
              {status === CourseStatus.DRAFT ? (
                <Button type="button" variant="outline" size="sm" onClick={() => void persist("publish")} disabled={busy !== null || !title.trim() || !content.trim()}>
                  <Send className="h-3.5 w-3.5" aria-hidden />
                  发布章节
                </Button>
              ) : null}
              {status === CourseStatus.PUBLISHED ? (
                <Button type="button" variant="outline" size="sm" onClick={() => void persist("archive")} disabled={busy !== null || dirty}>
                  <Archive className="h-3.5 w-3.5" aria-hidden />
                  归档章节
                </Button>
              ) : null}
              {status === CourseStatus.ARCHIVED ? (
                <>
                  <Button type="button" variant="outline" size="sm" onClick={() => void persist("restore")} disabled={busy !== null || dirty}>
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                    恢复为草稿
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => void persist("publish")} disabled={busy !== null || dirty || !content.trim()}>
                    <Send className="h-3.5 w-3.5" aria-hidden />
                    恢复并发布
                  </Button>
                </>
              ) : null}
              <span className="ml-auto text-[10px] text-[color:var(--muted)]">
                {stateLabel(saveState, savedAt)}
                {status === CourseStatus.DRAFT ? " · 草稿自动保存" : status === CourseStatus.PUBLISHED ? " · 已发布不自动保存" : " · 归档已锁定"}
              </span>
            </div>
            {status === CourseStatus.PUBLISHED ? (
              <p className="rounded-md border border-amber-300/70 bg-amber-50 px-2.5 py-2 text-[10px] leading-5 text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200">
                已发布章节不会自动保存。修改后请使用“保存更新”，服务端会校验版本号并写审计；有未保存更改时不能归档。
              </p>
            ) : null}
            {status === CourseStatus.ARCHIVED ? (
              <p className="rounded-md border border-slate-300/70 bg-slate-50 px-2.5 py-2 text-[10px] leading-5 text-slate-700 dark:border-slate-700/60 dark:bg-slate-950/30 dark:text-slate-300">
                归档章节只读；可恢复为草稿后编辑，也可直接“恢复并发布”。状态操作不会写入正文或元数据。
              </p>
            ) : null}
          </section>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[color:var(--muted)]">
          <Eye className="h-3.5 w-3.5" aria-hidden />
          <span>Markdown 源码与公开渲染同源；预览受现有资源预算与安全清洗约束。</span>
          {contentBytes > MAX_CONTENT_BYTES ? <span className="text-[color:var(--danger)]">内容超限</span> : null}
        </div>

        <MarkdownEditorWorkspace
          fullscreen={fullscreen}
          locked={!editable}
          mobileTab={mobileTab}
          onMobileTabChange={setMobileTab}
          splitRef={splitRef}
          split={split}
          onSplitChange={setSplit}
          dragging={dragging}
          onDraggingChange={setDragging}
          content={content}
          contentBytes={contentBytes}
          maxContentBytes={MAX_CONTENT_BYTES}
          onContentChange={(value) => change(setContent, value)}
          onKeyDown={handleKeyDown}
          textareaRef={textareaRef}
          previewState={previewState}
          previewHtml={previewHtml}
          onInsertInline={insertInline}
          onInsertBlock={insertBlock}
          onInsertSnippet={insertSnippet}
        />

        {!fullscreen ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[color:var(--muted)]">
            <span>更新于 {formatAdminTime(new Date(updatedAt))} · 版本 v{version}</span>
            <Link href={`/admin/courses/${lesson.courseId}`} className="hover:text-[color:var(--accent)]">返回课程结构</Link>
          </div>
        ) : null}
      </div>
    </div>
  );
}
