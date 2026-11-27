import type { ReactNode } from "react";
import { AdminSidebar } from "@/components/admin/sidebar";
import { requireAdminPage } from "@/server/auth/guard";

export const dynamic = "force-dynamic";
export const metadata = { title: "管理后台" };

export default async function AdminLayout({ children }: { children: ReactNode }) {
  // 布局层守卫只是第一道；每个页面与 Server Action 仍各自调用 requireAdmin*
  const session = await requireAdminPage("/admin");
  return (
    <div className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-8 md:grid-cols-[230px_minmax(0,1fr)]">
      <AdminSidebar session={session} />
      <section className="min-w-0">{children}</section>
    </div>
  );
}
