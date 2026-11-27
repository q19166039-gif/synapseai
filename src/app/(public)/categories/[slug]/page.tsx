import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Pagination } from "@/components/public/pagination";
import { PostCard } from "@/components/public/post-card";
import { firstParam } from "@/lib/params";
import { publicListQuerySchema, slugSchema, validate } from "@/lib/validation";
import { getPublicCategoryBySlug, listPublishedPosts } from "@/server/db/posts";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const parsed = slugSchema.safeParse(slug);
  if (!parsed.success) return { title: "分类不存在" };
  const category = await getPublicCategoryBySlug(parsed.data);
  if (!category) return { title: "分类不存在" };
  return {
    title: category.name,
    description: category.description ?? `SynapseAI 2.0 分类：${category.name}`,
    alternates: { canonical: `/categories/${category.slug}` },
    robots: { index: true, follow: true },
  };
}

export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [{ slug }, rawQuery] = await Promise.all([params, searchParams]);
  const parsedSlug = slugSchema.safeParse(slug);
  if (!parsedSlug.success) notFound();
  const category = await getPublicCategoryBySlug(parsedSlug.data);
  if (!category) notFound();

  const parsedQuery = validate(publicListQuerySchema, { page: firstParam(rawQuery.page) });
  const page = parsedQuery.ok ? parsedQuery.data.page : 1;
  const result = await listPublishedPosts({ page, pageSize: 10, categorySlug: category.slug });

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10">
      <nav aria-label="面包屑" className="text-xs text-[color:var(--muted)]">
        <Link href="/categories" className="hover:text-sky-700 dark:hover:text-sky-300">分类</Link>
        <span aria-hidden> / </span>
        <span>{category.name}</span>
      </nav>
      <header className="mt-4 max-w-2xl">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-sky-700 dark:text-sky-300">Category</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">{category.name}</h1>
        {category.description ? <p className="mt-2 text-sm leading-6 text-[color:var(--muted)]">{category.description}</p> : null}
        <p className="mt-2 text-xs tabular-nums text-[color:var(--muted)]">共 {category.count} 篇公开文章</p>
      </header>
      {result.items.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-[color:var(--border)] bg-[color:var(--card)] p-8 text-center text-sm text-[color:var(--muted)]">
          该分类当前没有公开文章。
        </div>
      ) : (
        <div className="mt-8 grid gap-4">{result.items.map((post) => <PostCard key={post.id} post={post} />)}</div>
      )}
      <Pagination basePath={`/categories/${category.slug}`} page={result.page} pageCount={result.pageCount} />
    </div>
  );
}
