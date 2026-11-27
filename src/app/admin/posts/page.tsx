import Link from "next/link";
import { Pencil, Plus, Search } from "lucide-react";
import {
  AdminEmptyState,
  AdminPageHeader,
  AdminPagination,
  AdminStatCard,
  PinnedBadge,
  PostStatusBadge,
} from "@/components/admin/content-ui";
import { Button } from "@/components/ui/button";
import { formatAdminDate, formatAdminDateTime } from "@/lib/admin-format";
import { parseAdminPostQuery } from "@/lib/admin-query";
import { getAdminPostStats, listAdminPosts, listAdminTaxonomies } from "@/server/db/admin-content";
import { PostStatus } from "@/generated/prisma/enums";
import { requireAdminPage } from "@/server/auth/guard";

export const dynamic = "force-dynamic";
export const metadata = { title: "文章管理" };

const statusOptions = [
  { value: "ALL", label: "全部状态" },
  { value: PostStatus.PUBLISHED, label: "已发布" },
  { value: PostStatus.DRAFT, label: "草稿" },
  { value: PostStatus.ARCHIVED, label: "已归档" },
];

export default async function AdminPostsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdminPage("/admin/posts");
  const rawParams = await searchParams;
  const query = parseAdminPostQuery(rawParams);
  const [stats, taxonomies, result] = await Promise.all([
    getAdminPostStats(),
    listAdminTaxonomies(),
    listAdminPosts({
      query: query.q,
      status: query.status,
      categorySlug: query.category,
      page: query.page,
    }),
  ]);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        title="文章管理"
        description="管理草稿、发布与归档。草稿和归档只在后台可见，不会出现在公开页面、搜索、RSS 或 sitemap。"
        actions={
          <Link href="/admin/posts/new">
            <Button size="sm">
              <Plus className="h-4 w-4" aria-hidden />
              新建文章
            </Button>
          </Link>
        }
      />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <AdminStatCard label="全部文章" value={stats.total} hint="所有状态" />
        <AdminStatCard label="已发布" value={stats.published} hint="公开可见" accent="success" />
        <AdminStatCard label="草稿" value={stats.draft} hint="仅后台可见" accent="warning" />
        <AdminStatCard label="已归档" value={stats.archived} hint="不进入公开列表" accent="muted" />
      </div>

      <form method="get" className="admin-card grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_150px_160px_auto_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--muted)]" aria-hidden />
          <input
            type="search"
            name="q"
            defaultValue={query.q}
            maxLength={80}
            placeholder="搜索文章标题或 slug…"
            aria-label="搜索文章标题或 slug"
            className="admin-input admin-search"
          />
        </div>
        <select name="status" defaultValue={query.status ?? "ALL"} aria-label="按状态筛选" className="admin-select">
          {statusOptions.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
        <select name="category" defaultValue={query.category ?? "ALL"} aria-label="按分类筛选" className="admin-select">
          <option value="ALL">全部分类</option>
          {taxonomies.categories.map((category) => (
            <option key={category.id} value={category.slug}>{category.name}</option>
          ))}
        </select>
        <Button type="submit" variant="outline" size="sm">筛选</Button>
        <Link href="/admin/posts" className="inline-flex h-9 items-center justify-center rounded-lg px-3 text-xs text-[color:var(--muted)] hover:text-[color:var(--accent)]">
          重置
        </Link>
      </form>

      <section className="admin-card overflow-hidden">
        <div className="hidden md:block">
          <table className="admin-table">
            <thead>
              <tr>
                <th className="w-[46%]">文章标题</th>
                <th className="w-[14%]">状态</th>
                <th className="w-[16%]">分类</th>
                <th className="w-[14%]">更新时间</th>
                <th className="w-[10%] text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {result.posts.map((post) => (
                <tr key={post.id} className="hover:bg-[color:var(--surface-subtle)]/60">
                  <td>
                    <div className="flex min-w-0 items-center gap-2">
                      <Link href={`/admin/posts/${post.id}`} className="line-clamp-1 font-medium hover:text-[color:var(--accent)]">
                        {post.title}
                      </Link>
                      <PinnedBadge isPinned={post.isPinned} />
                    </div>
                    <p className="mt-1 truncate font-mono text-[10px] text-[color:var(--muted)]">/{post.slug}</p>
                  </td>
                  <td><PostStatusBadge status={post.status} /></td>
                  <td className="text-[color:var(--muted)]">{post.categoryName ?? "未分类"}</td>
                  <td className="text-[11px] text-[color:var(--muted)]">
                    <span title={formatAdminDateTime(post.updatedAt)}>{formatAdminDate(post.updatedAt)}</span>
                  </td>
                  <td className="text-right">
                    <Link href={`/admin/posts/${post.id}`} className="inline-flex items-center gap-1 text-[11px] text-sky-700 hover:underline dark:text-sky-300">
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                      编辑
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="divide-y divide-[color:var(--border)] md:hidden">
          {result.posts.map((post) => (
            <div key={post.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <Link href={`/admin/posts/${post.id}`} className="min-w-0 flex-1 text-sm font-medium leading-5">
                  <span className="line-clamp-2">{post.title}</span>
                </Link>
                <PostStatusBadge status={post.status} />
              </div>
              <p className="mt-1 truncate font-mono text-[10px] text-[color:var(--muted)]">/{post.slug}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-[color:var(--muted)]">
                <PinnedBadge isPinned={post.isPinned} />
                <span>{post.categoryName ?? "未分类"}</span>
                <span>更新于 {formatAdminDate(post.updatedAt)}</span>
              </div>
              <Link href={`/admin/posts/${post.id}`} className="mt-3 inline-flex h-8 items-center gap-1 rounded-md border border-[color:var(--border)] px-2.5 text-[11px]">
                <Pencil className="h-3.5 w-3.5" aria-hidden />
                编辑文章
              </Link>
            </div>
          ))}
        </div>

        {result.posts.length === 0 ? (
          <AdminEmptyState
            title={query.q || query.status || query.category ? "没有匹配的文章" : "还没有文章"}
            description={
              query.q || query.status || query.category
                ? "当前搜索或筛选条件没有结果，可以重置条件后重试。"
                : "新建草稿后，可以继续编辑并使用 Markdown 实时预览。"
            }
            action={
              query.q || query.status || query.category ? (
                <Link href="/admin/posts"><Button variant="outline" size="sm">清除筛选</Button></Link>
              ) : (
                <Link href="/admin/posts/new"><Button size="sm">新建第一篇文章</Button></Link>
              )
            }
          />
        ) : (
          <AdminPagination
            basePath="/admin/posts"
            page={result.page}
            pageCount={result.pageCount}
            total={result.total}
            unit="篇文章"
            query={{ q: query.q || undefined, status: query.status, category: query.category }}
          />
        )}
      </section>

      <p className="text-[10px] leading-5 text-[color:var(--muted)]">
        提示：发布后 slug 将保持稳定，避免已有链接失效。需要改标题时可直接编辑标题，不必修改 slug。
      </p>
    </div>
  );
}
