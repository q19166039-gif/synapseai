"use client";

import { Bold, Code2, Columns2, Eye, Heading1, Heading2, Italic, List, Sigma, Table2, Workflow } from "lucide-react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from "react";
import { cn } from "@/lib/utils";
import { MarkdownPreview } from "@/components/admin/markdown-preview";

export type PreviewState = "idle" | "loading" | "ready" | "error";

type Props = {
  fullscreen: boolean;
  locked: boolean;
  mobileTab: "edit" | "preview";
  onMobileTabChange: (tab: "edit" | "preview") => void;
  splitRef: RefObject<HTMLDivElement | null>;
  split: number;
  onSplitChange: (value: number | ((current: number) => number)) => void;
  dragging: boolean;
  onDraggingChange: (value: boolean) => void;
  content: string;
  contentBytes: number;
  maxContentBytes: number;
  onContentChange: (value: string) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  previewState: PreviewState;
  previewHtml: string;
  onInsertInline: (before: string, after: string, placeholder: string) => void;
  onInsertBlock: (prefix: string, suffix?: string, placeholder?: string) => void;
  onInsertSnippet: (snippet: string) => void;
};

export function MarkdownEditorWorkspace({
  fullscreen,
  locked,
  mobileTab,
  onMobileTabChange,
  splitRef,
  split,
  onSplitChange,
  dragging,
  onDraggingChange,
  content,
  contentBytes,
  maxContentBytes,
  onContentChange,
  onKeyDown,
  textareaRef,
  previewState,
  previewHtml,
  onInsertInline,
  onInsertBlock,
  onInsertSnippet,
}: Props) {
  return (
  <section
    className={cn(
      "admin-card flex min-h-0 flex-col overflow-hidden",
      locked && "pointer-events-none opacity-60",
      fullscreen ? "mt-2 flex-1" : "h-[calc(100dvh-250px)] min-h-[540px] max-h-[920px]",
    )}
  >
    <div className="flex items-center gap-1 border-b border-[color:var(--border)] p-1.5 md:hidden" role="tablist" aria-label="编辑器视图">
      <button
        type="button"
        role="tab"
        aria-selected={mobileTab === "edit"}
        onClick={() => onMobileTabChange("edit")}
        className={cn("flex h-8 flex-1 items-center justify-center gap-1 rounded-md text-xs", mobileTab === "edit" ? "bg-[color:var(--surface-subtle)] font-medium" : "text-[color:var(--muted)]")}
      >
        <Code2 className="h-3.5 w-3.5" aria-hidden />
        编辑
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mobileTab === "preview"}
        onClick={() => onMobileTabChange("preview")}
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
          <ToolButton label="粗体" onClick={() => onInsertInline("**", "**", "粗体文本")}><Bold className="h-3.5 w-3.5" aria-hidden /></ToolButton>
          <ToolButton label="斜体" onClick={() => onInsertInline("*", "*", "斜体文本")}><Italic className="h-3.5 w-3.5" aria-hidden /></ToolButton>
          <ToolButton label="一级标题" onClick={() => onInsertBlock("# ", "", "标题")}><Heading1 className="h-3.5 w-3.5" aria-hidden /></ToolButton>
          <ToolButton label="二级标题" onClick={() => onInsertBlock("## ", "", "标题")}><Heading2 className="h-3.5 w-3.5" aria-hidden /></ToolButton>
          <ToolButton label="无序列表" onClick={() => onInsertBlock("- ", "", "列表项")}><List className="h-3.5 w-3.5" aria-hidden /></ToolButton>
          <ToolButton label="表格" onClick={() => onInsertSnippet("\n| 列 1 | 列 2 |\n| --- | --- |\n| 内容 | 内容 |\n")}><Table2 className="h-3.5 w-3.5" aria-hidden /></ToolButton>
          <ToolButton label="代码块" onClick={() => onInsertSnippet("\n```text\n代码\n```\n")}><Code2 className="h-3.5 w-3.5" aria-hidden /></ToolButton>
          <ToolButton label="公式" onClick={() => onInsertSnippet("\n$$\nE = mc^2\n$$\n")}><Sigma className="h-3.5 w-3.5" aria-hidden /></ToolButton>
          <ToolButton label="流程图" onClick={() => onInsertSnippet("\n```mermaid\nflowchart TD\n  A[开始] --> B[结束]\n```\n")}><Workflow className="h-3.5 w-3.5" aria-hidden /></ToolButton>
          <span className="ml-auto hidden items-center gap-1 px-1 text-[10px] text-[color:var(--muted)] xl:flex">
            <Columns2 className="h-3 w-3" aria-hidden />
            拖动分隔条调整比例
          </span>
        </div>
        <textarea
          ref={textareaRef}
          value={content}
          disabled={locked}
          onChange={(event) => onContentChange(event.target.value)}
          onKeyDown={onKeyDown}
          spellCheck={false}
          aria-label="Markdown 源码"
          placeholder="## 什么是 API?&#10;&#10;API 是软件之间的接口契约。&#10;&#10;```http&#10;GET /api/posts&#10;```"
          className="admin-editor-textarea min-h-0 flex-1"
        />
        <div className="flex items-center justify-between gap-2 border-t border-[color:var(--border)] px-3 py-1.5 text-[10px] text-[color:var(--muted)]">
          <span>{content.length} 字符</span>
          <span>{contentBytes} / {maxContentBytes} 字节</span>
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
          onDraggingChange(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") onSplitChange((value) => Math.max(30, value - 2));
          if (event.key === "ArrowRight") onSplitChange((value) => Math.min(70, value + 2));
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
