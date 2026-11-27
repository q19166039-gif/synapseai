import { Pagination } from "@/components/public/pagination";
import { PostCard } from "@/components/public/post-card";
import { firstParam } from "@/lib/params";
import { publicListQuerySchema, validate } from "@/lib/validation";
import { listPublishedPosts } from "@/server/db/posts";

export const dynamic = "force-dynamic";
export const metadata = { title: "全部文章", description: "SynapseAI 2.0 公开技术文章列表", alternates: { canonical: "/posts" } };

export default async function PostsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const params = await searchParams;
  const parsed = validate(publicListQuerySchema, { page: firstParam(params.page) });
  const page = parsed.ok ? parsed.data.page : 1;
  const result = await listPublishedPosts({ page, pageSize: 10 });

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10">
      <header className="max-w-2xl">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-sky-700 dark:text-sky-300">Archive</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">全部文章</h1>
        <p className="mt-2 text-sm leading-6 text-[color:var(--muted)]">共 {result.total} 篇已发布文章，按置顶与发布时间排序。</p>
      </header>
      {result.items.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-[color:var(--border)] bg-[color:var(--card)] p-8 text-center">
          <p className="text-sm font-medium">第 {page} 页没有文章</p>
          <p className="mt-1 text-xs text-[color:var(--muted)]">返回第一页，或等待新的公开内容。</p>
        </div>
      ) : (
        <div className="mt-8 grid gap-4">
          {result.items.map((post) => <PostCard key={post.id} post={post} />)}
        </div>
      )}
      <Pagination basePath="/posts" page={result.page} pageCount={result.pageCount} />
    </div>
  );
}
