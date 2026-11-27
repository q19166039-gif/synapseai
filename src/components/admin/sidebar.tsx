import Link from "next/link";
import { BookOpen, FileText, LayoutDashboard, Library, ScrollText, Settings, Tags, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getCsrfToken } from "@/server/auth/csrf";
import { logoutAction } from "@/server/auth/actions";
import type { SessionRecord } from "@/server/auth/session-store";

const items = [
  { label: "仪表盘", href: "/admin", icon: LayoutDashboard, ready: true },
  { label: "文章管理", href: null, icon: FileText, ready: false },
  { label: "课程管理", href: null, icon: BookOpen, ready: false },
  { label: "分类标签", href: null, icon: Tags, ready: false },
  { label: "媒体资源", href: null, icon: Library, ready: false },
  { label: "审计日志", href: null, icon: ScrollText, ready: false },
  { label: "系统设置", href: null, icon: Settings, ready: false },
] as const;

export async function AdminSidebar({ session }: { session: SessionRecord }) {
  const csrfToken = await getCsrfToken();

  return (
    <aside className="flex flex-col gap-5 md:sticky md:top-6 md:self-start">
      <div className="flex items-center gap-2">
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-sky-600 text-xs font-bold text-white">S</span>
        <div>
          <p className="text-sm font-semibold leading-tight">SynapseAI</p>
          <p className="text-[11px] text-[color:var(--muted)]">管理后台</p>
        </div>
      </div>

      <nav className="flex gap-1 overflow-x-auto rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-1.5 md:flex-col md:overflow-visible">
        {items.map((item) => {
          const Icon = item.icon;
          const base = "flex min-w-max items-center gap-2 rounded-lg px-3 py-2 text-sm";
          if (item.ready && item.href) {
            return (
              <Link key={item.label} href={item.href} className={`${base} bg-sky-600/10 font-medium text-sky-700 dark:text-sky-300`}>
                <Icon className="h-4 w-4" aria-hidden />
                {item.label}
              </Link>
            );
          }
          return (
            <span key={item.label} aria-disabled="true" className={`${base} cursor-not-allowed text-[color:var(--muted)]`} title="待开发">
              <Icon className="h-4 w-4" aria-hidden />
              {item.label}
              <span className="ml-auto rounded-md border border-[color:var(--border)] px-1.5 py-0.5 text-[10px]">待开发</span>
            </span>
          );
        })}
      </nav>

      <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-3">
        <div className="flex items-center gap-2">
          <UserRound className="h-4 w-4 text-[color:var(--muted)]" aria-hidden />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{session.user.name ?? "管理员"}</p>
            <p className="truncate text-[11px] text-[color:var(--muted)]">{session.user.email}</p>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Link href="/admin/account" className="text-xs text-sky-700 hover:underline dark:text-sky-300">
            账户设置
          </Link>
        </div>
        <form action={logoutAction} className="mt-2">
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <Button type="submit" variant="outline" size="sm" className="w-full">
            退出登录
          </Button>
        </form>
      </div>
    </aside>
  );
}
