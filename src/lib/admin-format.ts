import { PostStatus } from "@/generated/prisma/enums";

export const STATUS_META: Record<
  PostStatus,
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

const dateFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const dateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const timeFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatAdminDate(value: Date): string {
  return dateFormatter.format(value);
}

export function formatAdminDateTime(value: Date): string {
  return dateTimeFormatter.format(value);
}

export function formatAdminTime(value: Date): string {
  return timeFormatter.format(value);
}

export function statusLabel(status: PostStatus): string {
  return STATUS_META[status].label;
}
