import Link from "next/link";
import { FileText, FolderTree, ShieldCheck, Tags, Users } from "lucide-react";
import { getPrisma } from "@/server/db/client";
import { requireAdminPage } from "@/server/auth/guard";
import { PASSWORD_HASH_POLICY } from "@/server/auth/password";

export const dynamic = "force-dynamic";
export const metadata = { title: "仪表盘" };

const dateFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  dateStyle: "short",
  timeStyle: "short",
});

export default async function AdminDashboardPage() {
  const session = await requireAdminPage("/admin");
  const prisma = getPrisma();
  const [users, posts, categories, tags, recentAudit] = await Promise.all([
    prisma.user.count(),
    prisma.post.count(),
    prisma.category.count(),
    prisma.tag.count(),
    prisma.auditLog.findMany({
      take: 6,
      orderBy: { createdAt: "desc" },
      select: { id: true, action: true, actorEmail: true, resourceType: true, createdAt: true },
    }),
  ]);

  const stats = [
    { label: "用户", value: users, icon: Users, hint: "含管理员与后续作者" },
    { label: "文章", value: posts, icon: FileText, hint: "文章模块待开发" },
    { label: "分类", value: categories, icon: FolderTree, hint: "分类模块待开发" },
    { label: "标签", value: tags, icon: Tags, hint: "标签模块待开发" },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium uppercase tracking-widest text-[color:var(--muted)]">Dashboard</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">你好，{session.user.name ?? session.user.email}</h1>
        <p className="mt-1 text-sm text-[color:var(--muted)]">当前阶段已上线：管理员认证、数据库会话、后台权限边界与审计。</p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((item) => {
          const Icon = item.icon;
          return (
            <div key={item.label} className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
              <div className="flex items-center gap-2 text-[color:var(--muted)]">
                <Icon className="h-4 w-4" aria-hidden />
                <span className="text-xs">{item.label}</span>
              </div>
              <p className="mt-2 text-2xl font-semibold tabular-nums">{item.value}</p>
              <p className="mt-1 text-[11px] text-[color:var(--muted)]">{item.hint}</p>
            </div>
          );
        })}
      </div>

      <section className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-500" aria-hidden />
          <h2 className="text-sm font-semibold">安全状态</h2>
        </div>
        <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
          <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">密码哈希</dt><dd>scrypt (N={PASSWORD_HASH_POLICY.N}, r={PASSWORD_HASH_POLICY.r}, p={PASSWORD_HASH_POLICY.p})</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">会话策略</dt><dd>7 天绝对 / 24 小时空闲</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">当前会话到期</dt><dd>{dateFormatter.format(session.expires)}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">权限校验</dt><dd>页面 / Action / API 三层</dd></div>
        </dl>
        <p className="mt-3 text-[11px] leading-5 text-[color:var(--muted)]">
          文章编辑器、课程、测验、媒体与系统设置尚未实现，侧边栏已标记“待开发”，不会展示任何伪造数据。
          <Link href="/admin/account" className="ml-1 text-sky-700 hover:underline dark:text-sky-300">前往账户设置</Link>
        </p>
      </section>

      <section className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
        <h2 className="text-sm font-semibold">最近审计事件</h2>
        {recentAudit.length === 0 ? (
          <p className="mt-3 text-xs text-[color:var(--muted)]">暂无审计记录。</p>
        ) : (
          <ul className="mt-3 divide-y divide-[color:var(--border)] text-xs">
            {recentAudit.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="font-mono">{entry.action}</span>
                <span className="text-[color:var(--muted)]">{entry.actorEmail ?? "系统"}</span>
                <span className="text-[color:var(--muted)]">{dateFormatter.format(entry.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
