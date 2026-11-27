import Link from "next/link";
import type { PublicPostListItem } from "@/server/db/posts";

const formatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function PostCard({
  post,
  excerpt,
}: {
  post: PublicPostListItem;
  excerpt?: string | null;
}) {
  const summary = excerpt ?? post.summary;
  return (
    <article className="group rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-5 transition-colors hover:border-sky-300 dark:hover:border-sky-700">
      <div className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--muted)]">
        {post.category ? (
          <Link
            href={`/categories/${post.category.slug}`}
            className="rounded-full border border-[color:var(--border)] px-2 py-0.5 hover:border-sky-400 hover:text-sky-700 dark:hover:text-sky-300"
          >
            {post.category.name}
          </Link>
        ) : null}
        {post.isPinned ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800 dark:bg-amber-950 dark:text-amber-200">置顶</span> : null}
        <time dateTime={post.publishedAt?.toISOString()} className="tabular-nums">
          {post.publishedAt ? formatter.format(post.publishedAt) : "未发布"}
        </time>
      </div>
      <h2 className="mt-3 text-xl font-semibold leading-7 tracking-tight">
        <Link href={`/posts/${post.slug}`} className="hover:text-sky-700 dark:hover:text-sky-300">
          {post.title}
        </Link>
      </h2>
      {summary ? <p className="mt-2 line-clamp-2 text-sm leading-6 text-[color:var(--muted)]">{summary}</p> : null}
    </article>
  );
}
