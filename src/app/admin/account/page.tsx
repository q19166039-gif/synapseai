import { redirect } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ChangePasswordForm } from "@/components/admin/change-password-form";
import { getCsrfToken } from "@/server/auth/csrf";
import { requireAdminPage } from "@/server/auth/guard";
import { revokeOtherSessionsAction } from "@/server/auth/actions";
import { getPrisma } from "@/server/db/client";

export const dynamic = "force-dynamic";
export const metadata = { title: "账户设置" };

const dateFormatter = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short" });

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ changed?: string; revoked?: string }>;
}) {
  const session = await requireAdminPage("/admin/account");
  const params = await searchParams;
  const user = await getPrisma().user.findUnique({
    where: { id: session.user.id },
    select: { email: true, name: true, role: true, status: true, createdAt: true, updatedAt: true, emailVerified: true },
  });
  if (!user) redirect("/login");
  const csrfToken = await getCsrfToken();

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-medium uppercase tracking-widest text-[color:var(--muted)]">Account</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">账户设置</h1>
        </div>
        <Link href="/admin" className="text-xs text-sky-700 hover:underline dark:text-sky-300">返回仪表盘</Link>
      </header>

      {params.changed ? <p className="rounded-lg border border-emerald-300/60 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300">密码已修改，其他设备的会话已全部撤销。</p> : null}
      {params.revoked ? <p className="rounded-lg border border-emerald-300/60 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300">其他设备会话已撤销，当前会话保持登录。</p> : null}

      <section className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
        <h2 className="text-sm font-semibold">当前管理员</h2>
        <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
          <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">邮箱</dt><dd>{user.email}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">角色</dt><dd>{user.role}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">状态</dt><dd>{user.status}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">创建时间</dt><dd>{dateFormatter.format(user.createdAt)}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">邮箱验证</dt><dd>{user.emailVerified ? "已验证" : "未验证"}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-[color:var(--muted)]">会话到期</dt><dd>{dateFormatter.format(session.expires)}</dd></div>
        </dl>
      </section>

      <section className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
        <h2 className="text-sm font-semibold">修改密码</h2>
        <p className="mt-1 mb-4 text-xs text-[color:var(--muted)]">修改成功后该账户全部旧会话失效，当前浏览器自动换发新会话。</p>
        <ChangePasswordForm csrfToken={csrfToken} />
      </section>

      <section className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
        <h2 className="text-sm font-semibold">会话管理</h2>
        <p className="mt-1 text-xs text-[color:var(--muted)]">撤销其他设备上的登录。当前浏览器会重新签发会话，不会掉线。</p>
        <form action={revokeOtherSessionsAction} className="mt-3">
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <Button variant="outline" size="sm" type="submit">退出其他设备</Button>
        </form>
      </section>
    </div>
  );
}
