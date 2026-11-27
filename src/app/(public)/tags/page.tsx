import Link from "next/link";
import { listPublicTags } from "@/server/db/posts";

export const dynamic = "force-dynamic";
export const metadata = { title: "标签", description: "SynapseAI 2.0 公开文章标签", alternates: { canonical: "/tags" } };

export default async function TagsPage() {
  const tags = await listPublicTags();
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10">
      <header className="max-w-2xl">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-sky-700 dark:text-sky-300">Tags</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">标签</h1>
        <p className="mt-2 text-sm leading-6 text-[color:var(--muted)]">标签计数只包含公开文章，草稿与归档不会出现在任何入口。</p>
      </header>
      {tags.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-[color:var(--border)] bg-[color:var(--card)] p-8 text-center">
          <p className="text-sm font-medium">暂无公开标签</p>
        </div>
      ) : (
        <ul className="mt-8 flex flex-wrap gap-3">
          {tags.map((tag) => (
            <li key={tag.id}>
              <Link href={`/tags/${tag.slug}`} className="inline-flex items-center gap-2 rounded-full border border-[color:var(--border)] bg-[color:var(--card)] px-4 py-2 text-sm hover:border-sky-300">
                <span>#{tag.name}</span>
                <span className="text-xs tabular-nums text-[color:var(--muted)]">{tag.count}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
