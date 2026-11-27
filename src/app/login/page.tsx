import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/login-form";
import { getCsrfToken } from "@/server/auth/csrf";
import { safeAdminNext } from "@/server/auth/redirect";
import { getCurrentSession } from "@/server/auth/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "管理员登录" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const params = await searchParams;
  const next = safeAdminNext(typeof params.next === "string" ? params.next : null);
  const session = await getCurrentSession();
  if (session) redirect(next);
  const csrfToken = await getCsrfToken();

  return (
    <div className="mx-auto max-w-md px-4 py-14">
      <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--card)] p-7 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-widest text-[color:var(--muted)]">Admin</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">管理员登录</h1>
        <p className="mt-2 mb-6 text-sm leading-6 text-[color:var(--muted)]">
          后台仅对管理员开放。登录会话保存在数据库，可在服务端撤销。
        </p>
        <LoginForm csrfToken={csrfToken} next={next} />
      </div>
      <p className="mt-5 text-center text-xs text-[color:var(--muted)]">
        连续 5 次失败将临时锁定账户 15 分钟。
      </p>
    </div>
  );
}
