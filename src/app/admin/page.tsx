import Link from "next/link";
import { FolderTree, Plus, ShieldCheck, Tags } from "lucide-react";
import { AdminPageHeader, AdminStatCard, PinnedBadge, PostStatusBadge } from "@/components/admin/content-ui";
import { Button } from "@/components/ui/button";
import { formatAdminDateTime } from "@/lib/admin-format";
import { getPrisma } from "@/server/db/client";
import { getAdminPostStats, listAdminPosts, listAdminTaxonomies } from "@/server/db/admin-content";
import { requireAdminPage } from "@/server/auth/guard";
import { PASSWORD_HASH_POLICY } from "@/server/auth/password";

export const dynamic = "force-dynamic";
export const metadata = { title: "仪表盘" };

export default async function AdminDashboardPage() {
  const session = await requireAdminPage("/admin");
  const prisma = getPrisma();
  const [users, stats, postsResult, taxonomies, recentAudit] = await Promise.all([
    prisma.user.count(),
    getAdminPostStats(),
    listAdminPosts({ page: 1 }),
    listAdminTaxonomies(),
    prisma.auditLog.findMany({
      take: 6,
      orderBy: { createdAt: "desc" },
      select: { id: true, action: true, actorEmail: true, resourceType: true, createdAt: true },
    }),
  ]);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Dashboard"
        title={`你好，${session.user.name ?? session.user.email}`}
        description="内容管理已上线：文章、分类、标签、Markdown 编辑与操作审计。课程、媒体与系统设置仍按计划待开发。"
        actions={
          <Link href="/admin/posts/new">
            <Button size="sm">
              <Plus className="h-4 w-4" aria-hidden />
              新建文章
            </Button>
          </Link>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <AdminStatCard label="全部文章" value={stats.total} hint="后台全部状态" />
        <AdminStatCard label="已发布" value={stats.published} hint="公开可见" accent="success" />
        <AdminStatCard label="草稿" value={stats.draft} hint="仅后台可见" accent="warning" />
        <AdminStatCard label="已归档" value={stats.archived} hint="不在公开列表" accent="muted" />
        <AdminStatCard label="用户" value={users} hint="含管理员与后续作者" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_330px]">
        <section className="admin-card overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-[color:var(--border)] px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">最近更新</h2>
              <p className="mt-0.5 text-[10px] text-[color:var(--muted)]">真实文章数据，按置顶与更新时间排序</p>
            </div>
            <Link href="/admin/posts" className="text-[11px] text-sky-700 hover:underline dark:text-sky-300">全部文章 →</Link>
          </div>
          {postsResult.posts.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-sm font-medium">还没有文章</p>
              <p className="mt-1 text-xs text-[color:var(--muted)]">从新建草稿开始，发布后会出现在公开网站。</p>
              <Link href="/admin/posts/new" className="mt-4 inline-block">
                <Button size="sm">新建第一篇文章</Button>
              </Link>
            </div>
          ) : (
            <ul className="divide-y divide-[color:var(--border)]">
              {postsResult.posts.slice(0, 5).map((post) => (
                <li key={post.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                  <Link href={`/admin/posts/${post.id}`} className="min-w-0 flex-1 text-sm font-medium hover:text-[color:var(--accent)]">
                    <span className="line-clamp-1">{post.title}</span>
                  </Link>
                  <PinnedBadge isPinned={post.isPinned} />
                  <PostStatusBadge status={post.status} />
                  <span className="text-[10px] text-[color:var(--muted)]">{formatAdminDateTime(post.updatedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="space-y-4">
          <section className="grid grid-cols-2 gap-3">
            <Link href="/admin/categories" className="admin-card flex items-center gap-3 p-3 hover:border-[color:var(--accent)]">
              <FolderTree className="h-5 w-5 text-sky-600 dark:text-sky-400" aria-hidden />
              <div>
                <p className="text-[11px] text-[color:var(--muted)]">分类</p>
                <p className="text-lg font-semibold tabular-nums">{taxonomies.categories.length}</p>
              </div>
            </Link>
            <Link href="/admin/tags" className="admin-card flex items-center gap-3 p-3 hover:border-[color:var(--accent)]">
              <Tags className="h-5 w-5 text-sky-600 dark:text-sky-400" aria-hidden />
              <div>
                <p className="text-[11px] text-[color:var(--muted)]">标签</p>
                <p className="text-lg font-semibold tabular-nums">{taxonomies.tags.length}</p>
              </div>
            </Link>
          </section>

          <section className="admin-card p-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-500" aria-hidden />
              <h2 className="text-sm font-semibold">安全状态</h2>
            </div>
            <dl className="mt-3 grid gap-2 text-[11px]">
              <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">密码哈希</dt><dd>scrypt (N={PASSWORD_HASH_POLICY.N}, r={PASSWORD_HASH_POLICY.r}, p={PASSWORD_HASH_POLICY.p})</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">会话策略</dt><dd>7 天绝对 / 24 小时空闲</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">当前会话到期</dt><dd>{formatAdminDateTime(session.expires)}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">权限校验</dt><dd>页面 / Action / API 三层</dd></div>
            </dl>
            <p className="mt-3 text-[10px] leading-5 text-[color:var(--muted)]">
              后台写操作均要求管理员会话、CSRF 与输入校验；草稿和归档不会进入公开列表、搜索、RSS、sitemap。
            </p>
          </section>
        </div>
      </div>

      <section className="admin-card p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">最近审计事件</h2>
          <Link href="/admin/audit" className="text-[11px] text-sky-700 hover:underline dark:text-sky-300">查看全部 →</Link>
        </div>
        {recentAudit.length === 0 ? (
          <p className="mt-3 text-xs text-[color:var(--muted)]">暂无审计记录。</p>
        ) : (
          <ul className="mt-3 divide-y divide-[color:var(--border)] text-[11px]">
            {recentAudit.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="font-mono text-[color:var(--foreground)]">{entry.action}</span>
                <span className="text-[color:var(--muted)]">{entry.resourceType}</span>
                <span className="text-[color:var(--muted)]">{entry.actorEmail ?? "系统"}</span>
                <span className="ml-auto text-[color:var(--muted)]">{formatAdminDateTime(entry.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
