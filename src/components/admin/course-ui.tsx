import type { CourseStatus } from "@/generated/prisma/enums";
import { cn } from "@/lib/utils";

export const COURSE_STATUS_META: Record<
  CourseStatus,
  { label: string; className: string; dotClassName: string }
> = {
  PUBLISHED: {
    label: "已发布",
    className: "border-emerald-300/70 bg-emerald-50 text-emerald-700 dark:border-emerald-700/60 dark:bg-emerald-950/30 dark:text-emerald-300",
    dotClassName: "bg-emerald-500",
  },
  DRAFT: {
    label: "草稿",
    className: "border-amber-300/70 bg-amber-50 text-amber-700 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-300",
    dotClassName: "bg-amber-500",
  },
  ARCHIVED: {
    label: "已归档",
    className: "border-slate-300/70 bg-slate-100 text-slate-600 dark:border-slate-700/60 dark:bg-slate-900/40 dark:text-slate-300",
    dotClassName: "bg-slate-500",
  },
};

export const COURSE_DIFFICULTY_LABELS: Record<string, string> = {
  BEGINNER: "入门",
  INTERMEDIATE: "进阶",
  ADVANCED: "高级",
};

export function CourseStatusBadge({ status }: { status: CourseStatus }) {
  const meta = COURSE_STATUS_META[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium", meta.className)}>
      <span className={cn("admin-status-dot", meta.dotClassName)} />
      {meta.label}
    </span>
  );
}

export function CourseDifficultyBadge({ difficulty }: { difficulty: string }) {
  return (
    <span className="inline-flex items-center rounded-md border border-[color:var(--border)] px-1.5 py-0.5 text-[10px] text-[color:var(--muted)]">
      {COURSE_DIFFICULTY_LABELS[difficulty] ?? difficulty}
    </span>
  );
}

const RESULT_MESSAGES: Record<string, { tone: "success" | "danger" | "warning"; text: string }> = {
  created: { tone: "success", text: "课程草稿已创建。" },
  updated: { tone: "success", text: "课程信息已更新。" },
  published: { tone: "success", text: "课程已发布。" },
  archived: { tone: "success", text: "课程已归档，公开查询将同时隐藏其章节。" },
  restored: { tone: "success", text: "课程已恢复为草稿，原已发布章节仍保持发布状态。" },
  "section-created": { tone: "success", text: "课程分组已创建。" },
  "section-updated": { tone: "success", text: "课程分组已更新。" },
  "section-moved": { tone: "success", text: "课程分组顺序已调整。" },
  "lesson-created": { tone: "success", text: "章节草稿已创建，可以进入编辑器继续填写。" },
  "lesson-moved": { tone: "success", text: "章节顺序已调整。" },
  invalid: { tone: "danger", text: "输入格式不正确，请检查后重试。" },
  conflict: { tone: "warning", text: "数据已被其他操作更新，请刷新后重试；本地编辑内容不会被覆盖。" },
  status: { tone: "warning", text: "当前状态不允许该操作，请按课程状态机执行。" },
  "slug-conflict": { tone: "danger", text: "slug 已被占用，请换一个。" },
  "not_found": { tone: "danger", text: "目标内容不存在，或不属于当前课程。" },
  auth: { tone: "danger", text: "登录已失效或无权执行该操作。" },
  db: { tone: "danger", text: "操作失败，请稍后重试。" },
};

export function CourseResultBanner({ result }: { result?: string }) {
  if (!result) return null;
  const message = RESULT_MESSAGES[result];
  if (!message) return null;
  const toneClass =
    message.tone === "success"
      ? "border-emerald-300/70 bg-emerald-50 text-emerald-800 dark:border-emerald-700/60 dark:bg-emerald-950/30 dark:text-emerald-200"
      : message.tone === "warning"
        ? "border-amber-300/70 bg-amber-50 text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200"
        : "border-rose-300/70 bg-rose-50 text-rose-800 dark:border-rose-700/60 dark:bg-rose-950/30 dark:text-rose-200";
  return (
    <div className={cn("rounded-lg border px-3 py-2 text-xs leading-5", toneClass)} role="status">
      {message.text}
    </div>
  );
}
