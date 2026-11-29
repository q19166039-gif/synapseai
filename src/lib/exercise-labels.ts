import type { ExerciseStatus, ExerciseType } from "@/generated/prisma/enums";

export const EXERCISE_TYPE_LABELS: Record<ExerciseType, string> = {
  SINGLE_CHOICE: "单选题",
  MULTIPLE_CHOICE: "多选题",
  TRUE_FALSE: "判断题",
  FILL_BLANK: "填空题",
};

export const EXERCISE_STATUS_LABELS: Record<ExerciseStatus, string> = {
  DRAFT: "草稿",
  PUBLISHED: "已发布",
  ARCHIVED: "已归档",
};

export const EXERCISE_STATUS_TONES: Record<ExerciseStatus, string> = {
  DRAFT: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  PUBLISHED: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  ARCHIVED: "border-slate-500/30 bg-slate-500/10 text-slate-600 dark:text-slate-300",
};
