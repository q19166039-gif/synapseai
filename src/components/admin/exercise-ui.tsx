import { cn } from "@/lib/utils";
import { EXERCISE_STATUS_LABELS, EXERCISE_STATUS_TONES, EXERCISE_TYPE_LABELS } from "@/lib/exercise-labels";
import type { ExerciseStatus, ExerciseType } from "@/generated/prisma/enums";

export function ExerciseStatusBadge({ status }: { status: ExerciseStatus }) {
  return (
    <span className={cn("inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-medium", EXERCISE_STATUS_TONES[status])}>
      {EXERCISE_STATUS_LABELS[status]}
    </span>
  );
}

export function ExerciseTypeBadge({ type }: { type: ExerciseType }) {
  return (
    <span className="inline-flex items-center rounded-md border border-[color:var(--border)] px-1.5 py-0.5 text-[10px] text-[color:var(--muted)]">
      {EXERCISE_TYPE_LABELS[type]}
    </span>
  );
}

const RESULT_MESSAGES: Record<string, { tone: "success" | "danger" | "warning"; text: string }> = {
  created: { tone: "success", text: "习题草稿已创建。" },
  updated: { tone: "success", text: "习题内容已显式保存，版本号已递增。" },
  published: { tone: "success", text: "习题已发布，公开章节接口与判题接口开始返回该题。" },
  archived: { tone: "success", text: "习题已归档，公开查询立即隐藏。" },
  restored: { tone: "success", text: "习题已恢复为草稿，需重新发布才会公开。" },
  linked: { tone: "success", text: "习题已关联到指定章节。" },
  unlinked: { tone: "success", text: "章节关联已移除；习题本身与其他章节关联不受影响。" },
  "linked-moved": { tone: "success", text: "章节内习题顺序已调整。" },
  invalid: { tone: "danger", text: "输入格式不正确，请检查题干、选项或答案。" },
  conflict: { tone: "warning", text: "习题已被其他操作更新，请刷新后重试；本地未保存内容不会被覆盖。" },
  status: { tone: "warning", text: "当前状态不允许该操作，或已发布题目禁止自动保存。" },
  validation: { tone: "danger", text: "习题配置未满足发布条件，请检查正确答案与选项。" },
  not_found: { tone: "danger", text: "习题或章节不存在，或不属于当前课程。" },
  auth: { tone: "danger", text: "登录已失效或无权执行该操作。" },
  db: { tone: "danger", text: "操作失败，请稍后重试。" },
};

export function ExerciseResultBanner({ result }: { result?: string }) {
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
