import Link from "next/link";
import { PostCard } from "@/components/public/post-card";
import { SearchForm } from "@/components/public/search-form";
import { listPublicCategories, listPublicTags, listPublishedPosts } from "@/server/db/posts";

export const dynamic = "force-dynamic";
export const metadata = { alternates: { canonical: "/" } };

export default async function HomePage() {
  const [latest, categories, tags] = await Promise.all([
    listPublishedPosts({ page: 1, pageSize: 6 }),
    listPublicCategories(),
    listPublicTags(),
  ]);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:py-14">
      <section className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] px-6 py-10 sm:px-10 sm:py-12">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-sky-700 dark:text-sky-300">Personal knowledge base</p>
        <h1 className="mt-4 max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">SynapseAI 2.0</h1>
        <p className="mt-4 max-w-2xl text-base leading-7 text-[color:var(--muted)]">
          记录技术、工程与学习路径的个人知识库。公开内容以 Markdown 为唯一来源，按分类与标签组织，支持中文全文搜索。
        </p>
        <div className="mt-7 max-w-2xl">
          <SearchForm />
        </div>
      </section>

      <section className="mt-10" aria-labelledby="latest-posts">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="latest-posts" className="text-2xl font-semibold tracking-tight">最新文章</h2>
            <p className="mt-1 text-sm text-[color:var(--muted)]">只展示已发布且已到发布时间的文章。</p>
          </div>
          <Link href="/posts" className="text-sm text-sky-700 hover:underline dark:text-sky-300">查看全部文章 →</Link>
        </div>
        {latest.items.length === 0 ? (
          <div className="mt-5 rounded-xl border border-dashed border-[color:var(--border)] bg-[color:var(--card)] p-8 text-center">
            <p className="text-sm font-medium">还没有已发布文章</p>
            <p className="mt-1 text-xs text-[color:var(--muted)]">知识库已经就绪，等待第一篇公开内容。</p>
          </div>
        ) : (
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            {latest.items.map((post) => <PostCard key={post.id} post={post} />)}
          </div>
        )}
      </section>

      <div className="mt-10 grid gap-6 md:grid-cols-2">
        <section aria-labelledby="category-entry">
          <div className="flex items-end justify-between">
            <h2 id="category-entry" className="text-xl font-semibold tracking-tight">按分类浏览</h2>
            <Link href="/categories" className="text-sm text-sky-700 hover:underline dark:text-sky-300">全部分类</Link>
          </div>
          {categories.length === 0 ? (
            <p className="mt-4 text-sm text-[color:var(--muted)]">暂无公开分类。</p>
          ) : (
            <ul className="mt-4 grid gap-2 sm:grid-cols-2">
              {categories.map((category) => (
                <li key={category.id}>
                  <Link href={`/categories/${category.slug}`} className="flex items-center justify-between rounded-lg border border-[color:var(--border)] bg-[color:var(--card)] px-3 py-2 text-sm hover:border-sky-300">
                    <span>{category.name}</span>
                    <span className="text-xs tabular-nums text-[color:var(--muted)]">{category.count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="tag-entry">
          <div className="flex items-end justify-between">
            <h2 id="tag-entry" className="text-xl font-semibold tracking-tight">按标签浏览</h2>
            <Link href="/tags" className="text-sm text-sky-700 hover:underline dark:text-sky-300">全部标签</Link>
          </div>
          {tags.length === 0 ? (
            <p className="mt-4 text-sm text-[color:var(--muted)]">暂无公开标签。</p>
          ) : (
            <ul className="mt-4 flex flex-wrap gap-2">
              {tags.slice(0, 14).map((tag) => (
                <li key={tag.id}>
                  <Link href={`/tags/${tag.slug}`} className="inline-flex items-center gap-1 rounded-full border border-[color:var(--border)] bg-[color:var(--card)] px-3 py-1 text-sm hover:border-sky-300">
                    #{tag.name}<span className="text-xs text-[color:var(--muted)]">{tag.count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
