import { Search } from "lucide-react";
import {
  AdminEmptyState,
  AdminPageHeader,
  AdminPagination,
} from "@/components/admin/content-ui";
import { Button } from "@/components/ui/button";
import { formatAdminDateTime } from "@/lib/admin-format";
import { parseAdminAuditQuery } from "@/lib/admin-query";
import { listAdminAudit } from "@/server/db/admin-content";
import { requireAdminPage } from "@/server/auth/guard";

export const dynamic = "force-dynamic";
export const metadata = { title: "操作审计" };

const actionLabels: Record<string, string> = {
  "content.post.create_draft": "创建草稿",
  "content.post.publish": "发布文章",
  "content.post.update": "更新文章",
  "content.post.archive": "归档文章",
  "content.post.restore": "恢复文章",
  "content.category.create": "创建分类",
  "content.category.update": "更新分类",
  "content.category.delete": "删除分类",
  "content.tag.create": "创建标签",
  "content.tag.update": "更新标签",
  "content.tag.delete": "删除标签",
  "auth.login": "登录",
  "auth.logout": "退出登录",
  "auth.forbidden": "越权访问",
};

function metadataText(value: unknown): string {
  if (!value) return "—";
  const text = JSON.stringify(value);
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdminPage("/admin/audit");
  const params = await searchParams;
  const query = parseAdminAuditQuery(params);
  const result = await listAdminAudit({ query: query.q, page: query.page });

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Audit"
        title="操作审计"
        description="只记录脱敏元数据，不记录密码、会话令牌、Cookie、连接串或完整文章正文。用于追踪后台写操作与权限事件。"
      />

      <form method="get" className="admin-card flex flex-wrap gap-2 p-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--muted)]" aria-hidden />
          <input
            type="search"
            name="q"
            defaultValue={query.q}
            maxLength={80}
            placeholder="搜索动作、管理员邮箱或资源 ID…"
            aria-label="搜索审计事件"
            className="admin-input admin-search"
          />
        </div>
        <Button type="submit" variant="outline" size="sm" className="h-10">查询</Button>
      </form>

      <section className="admin-card overflow-hidden">
        <div className="hidden md:block">
          <table className="admin-table">
            <thead>
              <tr>
                <th className="w-[24%]">动作</th>
                <th className="w-[18%]">管理员</th>
                <th className="w-[14%]">资源</th>
                <th className="w-[30%]">元数据</th>
                <th className="w-[14%]">时间</th>
              </tr>
            </thead>
            <tbody>
              {result.entries.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    <span className="font-medium">{actionLabels[entry.action] ?? entry.action}</span>
                    <p className="mt-0.5 font-mono text-[10px] text-[color:var(--muted)]">{entry.action}</p>
                  </td>
                  <td className="text-[color:var(--muted)]">{entry.actorEmail ?? "系统"}</td>
                  <td className="text-[color:var(--muted)]">{entry.resourceType}{entry.resourceId ? <span className="block truncate font-mono text-[9px]">{entry.resourceId}</span> : null}</td>
                  <td className="font-mono text-[10px] text-[color:var(--muted)]">{metadataText(entry.metadata)}</td>
                  <td className="text-[11px] text-[color:var(--muted)]">{formatAdminDateTime(entry.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="divide-y divide-[color:var(--border)] md:hidden">
          {result.entries.map((entry) => (
            <div key={entry.id} className="p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{actionLabels[entry.action] ?? entry.action}</span>
                <span className="ml-auto text-[10px] text-[color:var(--muted)]">{formatAdminDateTime(entry.createdAt)}</span>
              </div>
              <p className="mt-0.5 font-mono text-[10px] text-[color:var(--muted)]">{entry.action}</p>
              <div className="mt-2 space-y-1 text-[10px] text-[color:var(--muted)]">
                <p>管理员：{entry.actorEmail ?? "系统"}</p>
                <p>资源：{entry.resourceType}{entry.resourceId ? ` / ${entry.resourceId}` : ""}</p>
                <p className="break-all">元数据：{metadataText(entry.metadata)}</p>
              </div>
            </div>
          ))}
        </div>

        {result.entries.length === 0 ? (
          <AdminEmptyState
            title={query.q ? "没有匹配的审计事件" : "暂无审计事件"}
            description={query.q ? "可以清空关键词后查看全部记录。" : "登录、内容发布、归档与分类标签变更都会留下记录。"}
          />
        ) : (
          <AdminPagination
            basePath="/admin/audit"
            page={result.page}
            pageCount={result.pageCount}
            total={result.total}
            unit="条记录"
            query={{ q: query.q || undefined }}
          />
        )}
      </section>
    </div>
  );
}
