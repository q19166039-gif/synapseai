import Link from "next/link";

export interface PaginationProps {
  basePath: string;
  page: number;
  pageCount: number;
  query?: Record<string, string | undefined>;
}

function pageHref(basePath: string, page: number, query: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value) params.set(key, value);
  }
  if (page > 1) params.set("page", String(page));
  const suffix = params.toString();
  return suffix ? `${basePath}?${suffix}` : basePath;
}

export function Pagination({ basePath, page, pageCount, query = {} }: PaginationProps) {
  if (pageCount <= 1) return null;
  const previous = page > 1 ? pageHref(basePath, page - 1, query) : null;
  const next = page < pageCount ? pageHref(basePath, page + 1, query) : null;

  return (
    <nav aria-label="分页" className="mt-8 flex items-center justify-between gap-3 border-t border-[color:var(--border)] pt-4 text-sm">
      <div className="min-w-20">
        {previous ? (
          <Link href={previous} rel="prev" className="rounded-md px-2 py-1 text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-950">
            上一页
          </Link>
        ) : (
          <span className="px-2 py-1 text-[color:var(--muted)]">上一页</span>
        )}
      </div>
      <span className="text-xs tabular-nums text-[color:var(--muted)]" aria-current="page">
        第 {page} / {pageCount} 页
      </span>
      <div className="min-w-20 text-right">
        {next ? (
          <Link href={next} rel="next" className="rounded-md px-2 py-1 text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-950">
            下一页
          </Link>
        ) : (
          <span className="px-2 py-1 text-[color:var(--muted)]">下一页</span>
        )}
      </div>
    </nav>
  );
}
