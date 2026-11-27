import Link from "next/link";
import { listPublicCategories } from "@/server/db/posts";

export const dynamic = "force-dynamic";
export const metadata = { title: "分类", description: "SynapseAI 2.0 公开文章分类", alternates: { canonical: "/categories" } };

export default async function CategoriesPage() {
  const categories = await listPublicCategories();
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10">
      <header className="max-w-2xl">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-sky-700 dark:text-sky-300">Topics</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">分类</h1>
        <p className="mt-2 text-sm leading-6 text-[color:var(--muted)]">计数只包含已发布且已到发布时间的文章，不含草稿与归档内容。</p>
      </header>
      {categories.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-[color:var(--border)] bg-[color:var(--card)] p-8 text-center">
          <p className="text-sm font-medium">暂无公开分类</p>
          <p className="mt-1 text-xs text-[color:var(--muted)]">发布文章并设置分类后会出现在这里。</p>
        </div>
      ) : (
        <ul className="mt-8 grid gap-4 sm:grid-cols-2">
          {categories.map((category) => (
            <li key={category.id}>
              <Link href={`/categories/${category.slug}`} className="block h-full rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-5 hover:border-sky-300">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="text-lg font-semibold tracking-tight">{category.name}</h2>
                  <span className="shrink-0 text-xs tabular-nums text-[color:var(--muted)]">{category.count} 篇</span>
                </div>
                {category.description ? <p className="mt-2 line-clamp-2 text-sm leading-6 text-[color:var(--muted)]">{category.description}</p> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
