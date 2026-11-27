import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, Pin } from "lucide-react";
import type { PostStatus } from "@/generated/prisma/enums";
import { STATUS_META } from "@/lib/admin-format";
import { cn } from "@/lib/utils";

export function PostStatusBadge({ status }: { status: PostStatus }) {
  const meta = STATUS_META[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium", meta.className)}>
      <span className={cn("admin-status-dot", meta.dotClassName)} />
      {meta.label}
    </span>
  );
}

export function PinnedBadge({ isPinned }: { isPinned: boolean }) {
  if (!isPinned) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] text-sky-700 dark:border-sky-800/60 dark:bg-sky-950/30 dark:text-sky-300">
      <Pin className="h-3 w-3" aria-hidden />
      置顶
    </span>
  );
}

export function AdminStatCard({
  label,
  value,
  hint,
  accent = "default",
}: {
  label: string;
  value: number;
  hint?: string;
  accent?: "default" | "success" | "warning" | "muted";
}) {
  const valueClass =
    accent === "success"
      ? "text-[color:var(--success)]"
      : accent === "warning"
        ? "text-[color:var(--warning)]"
        : accent === "muted"
          ? "text-[color:var(--muted)]"
          : "text-[color:var(--foreground)]";
  return (
    <div className="admin-card p-4">
      <p className="text-[11px] text-[color:var(--muted)]">{label}</p>
      <p className={cn("mt-1.5 text-2xl font-semibold tabular-nums tracking-tight", valueClass)}>{value}</p>
      {hint ? <p className="mt-1 text-[10px] text-[color:var(--muted)]">{hint}</p> : null}
    </div>
  );
}

export function AdminPagination({
  basePath,
  page,
  pageCount,
  total,
  query = {},
  unit,
}: {
  basePath: string;
  page: number;
  pageCount: number;
  total: number;
  query?: Record<string, string | undefined>;
  unit: string;
}) {
  const hrefFor = (nextPage: number) => {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, value]) => {
      if (value) params.set(key, value);
    });
    if (nextPage > 1) params.set("page", String(nextPage));
    const suffix = params.toString();
    return suffix ? `${basePath}?${suffix}` : basePath;
  };

  const prevDisabled = page <= 1;
  const nextDisabled = page >= pageCount;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--border)] px-3 py-3 text-[11px] text-[color:var(--muted)]">
      <span>
        共 {total} {unit} · 第 {page} / {pageCount} 页
      </span>
      <div className="flex items-center gap-1">
        {prevDisabled ? (
          <span className="inline-flex h-7 items-center gap-1 rounded-md border border-[color:var(--border)] px-2 opacity-45">
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
            上一页
          </span>
        ) : (
          <Link href={hrefFor(page - 1)} className="inline-flex h-7 items-center gap-1 rounded-md border border-[color:var(--border)] px-2 hover:border-[color:var(--accent)] hover:text-[color:var(--accent)]">
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
            上一页
          </Link>
        )}
        {nextDisabled ? (
          <span className="inline-flex h-7 items-center gap-1 rounded-md border border-[color:var(--border)] px-2 opacity-45">
            下一页
            <ChevronRight className="h-3.5 w-3.5" aria-hidden />
          </span>
        ) : (
          <Link href={hrefFor(page + 1)} className="inline-flex h-7 items-center gap-1 rounded-md border border-[color:var(--border)] px-2 hover:border-[color:var(--accent)] hover:text-[color:var(--accent)]">
            下一页
            <ChevronRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        )}
      </div>
    </div>
  );
}

export function AdminEmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return (
    <div className="px-4 py-12 text-center">
      <p className="text-sm font-medium">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-[color:var(--muted)]">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function AdminPageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[color:var(--muted)]">{eyebrow}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-xs leading-5 text-[color:var(--muted)]">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
