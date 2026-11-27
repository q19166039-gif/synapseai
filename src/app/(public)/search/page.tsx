import { headers } from "next/headers";
import { Pagination } from "@/components/public/pagination";
import { PostCard } from "@/components/public/post-card";
import { SearchForm } from "@/components/public/search-form";
import { firstParam } from "@/lib/params";
import { consumeSearchBudget } from "@/lib/search-rate-limit";
import { publicSearchQuerySchema, validate } from "@/lib/validation";
import { resolveTrustedClientKey } from "@/server/auth/rate-limit";
import { searchPublishedPosts } from "@/server/db/posts";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "搜索",
  description: "搜索 SynapseAI 2.0 公开文章",
  robots: { index: false, follow: true },
};

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[]; page?: string | string[] }>;
}) {
  const params = await searchParams;
  const parsed = validate(publicSearchQuerySchema, {
    q: firstParam(params.q),
    page: firstParam(params.page),
  });

  if (!parsed.ok) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-10">
        <h1 className="text-3xl font-semibold tracking-tight">搜索</h1>
        <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {parsed.issues[0]?.message ?? "搜索参数无效"}
        </p>
        <div className="mt-5 max-w-2xl"><SearchForm defaultValue={firstParam(params.q) ?? ""} /></div>
      </div>
    );
  }

  const h = await headers();
  const source = resolveTrustedClientKey((name) => h.get(name));
  if (!consumeSearchBudget(source)) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-10">
        <h1 className="text-3xl font-semibold tracking-tight">搜索</h1>
        <p role="alert" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          搜索请求过于频繁，请稍后再试。
        </p>
      </div>
    );
  }

  const { q, page } = parsed.data;
  const result = q ? await searchPublishedPosts({ query: q, page, pageSize: 10 }) : null;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10">
      <header className="max-w-2xl">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-sky-700 dark:text-sky-300">Search</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">搜索</h1>
        <p className="mt-2 text-sm leading-6 text-[color:var(--muted)]">在标题、摘要、正文、分类与标签中进行中文子串匹配。</p>
        <div className="mt-5"><SearchForm defaultValue={q} /></div>
      </header>

      {!q ? (
        <p className="mt-8 text-sm text-[color:var(--muted)]">输入关键词开始搜索。</p>
      ) : result && result.total === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-[color:var(--border)] bg-[color:var(--card)] p-8 text-center">
          <p className="text-sm font-medium">没有找到“{q}”</p>
          <p className="mt-1 text-xs text-[color:var(--muted)]">尝试更短的关键词，或从分类与标签入口浏览。</p>
        </div>
      ) : result ? (
        <>
          <p className="mt-8 text-sm text-[color:var(--muted)]">找到 {result.total} 篇公开文章</p>
          <div className="mt-4 grid gap-4">
            {result.items.map((post) => <PostCard key={post.id} post={post} excerpt={post.excerpt} />)}
          </div>
          <Pagination basePath="/search" page={result.page} pageCount={result.pageCount} query={{ q }} />
        </>
      ) : null}
    </div>
  );
}
