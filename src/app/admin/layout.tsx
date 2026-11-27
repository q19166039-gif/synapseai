import type { ReactNode } from "react";
import { AdminNavigationGuard } from "@/components/admin/navigation-guard";
import { AdminSidebar } from "@/components/admin/sidebar";
import { getCsrfToken } from "@/server/auth/csrf";
import { requireAdminPage } from "@/server/auth/guard";

export const dynamic = "force-dynamic";
export const metadata = { title: "管理后台" };

export default async function AdminLayout({ children }: { children: ReactNode }) {
  // 布局层守卫只是第一道；每个页面与 Server Action 仍各自调用 requireAdmin*
  const session = await requireAdminPage("/admin");
  const csrfToken = await getCsrfToken();
  return (
    <div className="mx-auto grid w-full max-w-[1500px] gap-5 px-3 py-4 md:grid-cols-[248px_minmax(0,1fr)] md:gap-6 md:px-5 md:py-5">
      <AdminNavigationGuard />
      <AdminSidebar session={session} csrfToken={csrfToken} />
      <section className="min-w-0 pb-10">{children}</section>
    </div>
  );
}
