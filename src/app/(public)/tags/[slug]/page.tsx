import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Pagination } from "@/components/public/pagination";
import { PostCard } from "@/components/public/post-card";
import { firstParam } from "@/lib/params";
import { publicListQuerySchema, slugSchema, validate } from "@/lib/validation";
import { getPublicTagBySlug, listPublishedPosts } from "@/server/db/posts";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const parsed = slugSchema.safeParse(slug);
  if (!parsed.success) return { title: "标签不存在" };
  const tag = await getPublicTagBySlug(parsed.data);
  if (!tag) return { title: "标签不存在" };
  return {
    title: `#${tag.name}`,
    description: `SynapseAI 2.0 标签：${tag.name}`,
    alternates: { canonical: `/tags/${tag.slug}` },
    robots: { index: true, follow: true },
  };
}

export default async function TagPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [{ slug }, rawQuery] = await Promise.all([params, searchParams]);
  const parsedSlug = slugSchema.safeParse(slug);
  if (!parsedSlug.success) notFound();
  const tag = await getPublicTagBySlug(parsedSlug.data);
  if (!tag) notFound();

  const parsedQuery = validate(publicListQuerySchema, { page: firstParam(rawQuery.page) });
  const page = parsedQuery.ok ? parsedQuery.data.page : 1;
  const result = await listPublishedPosts({ page, pageSize: 10, tagSlug: tag.slug });

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10">
      <nav aria-label="面包屑" className="text-xs text-[color:var(--muted)]">
        <Link href="/tags" className="hover:text-sky-700 dark:hover:text-sky-300">标签</Link>
        <span aria-hidden> / </span>
        <span>#{tag.name}</span>
      </nav>
      <header className="mt-4 max-w-2xl">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-sky-700 dark:text-sky-300">Tag</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">#{tag.name}</h1>
        <p className="mt-2 text-xs tabular-nums text-[color:var(--muted)]">共 {tag.count} 篇公开文章</p>
      </header>
      {result.items.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-[color:var(--border)] bg-[color:var(--card)] p-8 text-center text-sm text-[color:var(--muted)]">
          该标签当前没有公开文章。
        </div>
      ) : (
        <div className="mt-8 grid gap-4">{result.items.map((post) => <PostCard key={post.id} post={post} />)}</div>
      )}
      <Pagination basePath={`/tags/${tag.slug}`} page={result.page} pageCount={result.pageCount} />
    </div>
  );
}
