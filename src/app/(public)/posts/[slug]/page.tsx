import Link from "next/link";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ArticleEnhancers } from "@/components/public/article-enhancers";
import { ArticleToc } from "@/components/public/article-toc";
import { MARKDOWN_LIMITS, MarkdownRenderError, plainTextExcerpt, renderMarkdown } from "@/lib/markdown";
import type { RenderedMarkdown } from "@/lib/markdown";
import { slugSchema } from "@/lib/validation";
import { getPublicPostBySlug, listPublicCategories } from "@/server/db/posts";

export const dynamic = "force-dynamic";

const getPost = cache(async (slug: string) => getPublicPostBySlug(slug));

const dateFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  dateStyle: "long",
});

function readingMinutes(content: string): number {
  const characters = content.replace(/\s+/g, "").length;
  return Math.max(1, Math.round(characters / 500));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const parsed = slugSchema.safeParse(slug);
  if (!parsed.success) return { title: "文章不存在", robots: { index: false, follow: false } };
  const post = await getPost(parsed.data);
  if (!post) return { title: "文章不存在", robots: { index: false, follow: false } };

  const description = post.summary || plainTextExcerpt(post.content, 160);
  return {
    title: post.title,
    description,
    alternates: { canonical: `/posts/${post.slug}` },
    openGraph: {
      type: "article",
      title: post.title,
      description,
      url: `/posts/${post.slug}`,
      publishedTime: post.publishedAt?.toISOString(),
      modifiedTime: post.updatedAt.toISOString(),
      tags: post.tags.map((entry) => entry.tag.name),
      images: post.coverImage ? [{ url: post.coverImage }] : undefined,
    },
    twitter: { card: "summary", title: post.title, description },
    robots: { index: true, follow: true },
  };
}

export default async function PostPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const parsed = slugSchema.safeParse(slug);
  if (!parsed.success) notFound();
  const post = await getPost(parsed.data);
  if (!post) notFound();

  const categories = await listPublicCategories();
  let rendered: RenderedMarkdown | null = null;
  let renderFailure: MarkdownRenderError | null = null;
  try {
    rendered = await renderMarkdown(post.content);
  } catch (error) {
    if (!(error instanceof MarkdownRenderError)) throw error;
    renderFailure = error;
  }
  const toc = rendered?.toc ?? [];
  const renderFailureMessage =
    renderFailure?.code === "CONTENT_TOO_LARGE"
      ? `正文超过 ${MARKDOWN_LIMITS.maxBytes / 1000} KB 安全上限，已停止渲染。请联系作者精简正文后重试。`
      : "当前渲染任务过多，请稍后刷新重试。";

  const description = post.summary || plainTextExcerpt(post.content, 160);
  const authorName = post.author.name ?? "SynapseAI";
  const jsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description,
    datePublished: post.publishedAt?.toISOString(),
    dateModified: post.updatedAt.toISOString(),
    author: { "@type": "Person", name: authorName },
    mainEntityOfPage: `https://blog.synapseai.dpdns.org/posts/${post.slug}`,
    keywords: post.tags.map((entry) => entry.tag.name).join(", "),
  }).replace(/</g, "\\u003c");
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 py-8 sm:py-10">
      <script nonce={nonce} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <div className="xl:grid xl:grid-cols-[180px_minmax(0,860px)_220px] xl:items-start xl:gap-8">
        <aside className="hidden xl:block xl:sticky xl:top-20 self-start" aria-label="分类导航">
          <p className="mb-2 text-xs font-medium uppercase tracking-widest text-[color:var(--muted)]">Categories</p>
          <nav className="space-y-1 text-sm">
            <Link href="/categories" className="block rounded-md px-2 py-1 text-[color:var(--muted)] hover:bg-sky-50 hover:text-sky-800 dark:hover:bg-sky-950 dark:hover:text-sky-200">
              全部分类
            </Link>
            {categories.map((category) => (
              <Link
                key={category.id}
                href={`/categories/${category.slug}`}
                className={`flex items-center justify-between rounded-md px-2 py-1 hover:bg-sky-50 hover:text-sky-800 dark:hover:bg-sky-950 dark:hover:text-sky-200 ${
                  post.category?.slug === category.slug ? "bg-sky-50 font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200" : "text-[color:var(--muted)]"
                }`}
              >
                <span className="truncate">{category.name}</span>
                <span className="ml-2 text-[10px] tabular-nums opacity-70">{category.count}</span>
              </Link>
            ))}
          </nav>
          <div className="mt-5 border-t border-[color:var(--border)] pt-4">
            <Link href="/search" className="text-xs text-sky-700 hover:underline dark:text-sky-300">搜索文章</Link>
          </div>
        </aside>

        <article className="min-w-0">
          <nav aria-label="面包屑" className="text-xs text-[color:var(--muted)]">
            <Link href="/posts" className="hover:text-sky-700 dark:hover:text-sky-300">文章</Link>
            {post.category ? (
              <>
                <span aria-hidden> / </span>
                <Link href={`/categories/${post.category.slug}`} className="hover:text-sky-700 dark:hover:text-sky-300">{post.category.name}</Link>
              </>
            ) : null}
          </nav>

          <header className="mt-4 border-b border-[color:var(--border)] pb-6">
            <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">{post.title}</h1>
            {post.summary ? <p className="mt-3 text-base leading-7 text-[color:var(--muted)]">{post.summary}</p> : null}
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[color:var(--muted)]">
              <span>{authorName}</span>
              {post.publishedAt ? <time dateTime={post.publishedAt.toISOString()}>{dateFormatter.format(post.publishedAt)}</time> : null}
              <span>约 {readingMinutes(post.content)} 分钟阅读</span>
            </div>
            {post.tags.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {post.tags.map((entry) => (
                  <Link key={entry.tag.slug} href={`/tags/${entry.tag.slug}`} className="rounded-full border border-[color:var(--border)] px-2.5 py-0.5 text-xs text-[color:var(--muted)] hover:border-sky-300 hover:text-sky-700 dark:hover:text-sky-300">
                    #{entry.tag.name}
                  </Link>
                ))}
              </div>
            ) : null}
          </header>

          <div className="mt-4 flex flex-wrap gap-2 xl:hidden">
            {categories.slice(0, 8).map((category) => (
              <Link key={category.id} href={`/categories/${category.slug}`} className="rounded-full bg-[color:var(--card)] px-2.5 py-1 text-xs text-[color:var(--muted)] ring-1 ring-[color:var(--border)]">
                {category.name}
              </Link>
            ))}
          </div>

          {toc.length > 0 ? (
            <details className="mt-5 rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-3 xl:hidden">
              <summary className="cursor-pointer text-sm font-medium">文章目录</summary>
              <ol className="mt-2 space-y-1 text-sm">
                {toc.map((item) => (
                  <li key={item.id} className={item.depth === 3 ? "pl-3" : ""}>
                    <a href={`#${item.id}`} className="block rounded px-1 py-1 text-[color:var(--muted)] hover:text-sky-700 dark:hover:text-sky-300">{item.text}</a>
                  </li>
                ))}
              </ol>
            </details>
          ) : null}

          {/* 服务端生成的 HTML 已经过 allowDangerousHtml=false、rehype-sanitize 白名单与独立 SVG 边界；不使用 raw HTML / MDX。 */}
          {renderFailure ? (
            <div
              role="alert"
              data-render-error={renderFailure.code}
              className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
            >
              <p className="font-medium">正文暂时无法渲染</p>
              <p className="mt-1 text-sm leading-6">{renderFailureMessage}</p>
            </div>
          ) : rendered ? (
            <>
              <div className="article-body mt-6" dangerouslySetInnerHTML={{ __html: rendered.html }} />
              {/* key 保证客户端从文章 A 切到 B 时先卸载旧副作用，避免旧异步 Mermaid/监听污染新文章。 */}
              <ArticleEnhancers key={post.id} postKey={post.id} />
            </>
          ) : null}
        </article>

        <aside className="hidden xl:block xl:sticky xl:top-20 self-start" aria-label="文章目录">
          <ArticleToc key={post.id} items={toc} />
        </aside>
      </div>
    </div>
  );
}
