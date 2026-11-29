"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  FileText,
  FolderTree,
  LayoutDashboard,
  Library,
  ListChecks,
  Menu,
  ScrollText,
  Settings,
  Tags,
  UserRound,
} from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { logoutAction } from "@/server/auth/actions";
import type { SessionRecord } from "@/server/auth/session-store";
import { cn } from "@/lib/utils";

const items = [
  { label: "仪表盘", href: "/admin", icon: LayoutDashboard, ready: true },
  { label: "文章管理", href: "/admin/posts", icon: FileText, ready: true },
  { label: "分类管理", href: "/admin/categories", icon: FolderTree, ready: true },
  { label: "标签管理", href: "/admin/tags", icon: Tags, ready: true },
  { label: "课程管理", href: "/admin/courses", icon: BookOpen, ready: true },
  { label: "习题管理", href: "/admin/exercises", icon: ListChecks, ready: true },
  { label: "媒体资源", href: null, icon: Library, ready: false },
  { label: "操作审计", href: "/admin/audit", icon: ScrollText, ready: true },
  { label: "系统设置", href: null, icon: Settings, ready: false },
] as const;

function isActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavItems({ pathname }: { pathname: string }) {
  return (
    <nav className="flex flex-col gap-1" aria-label="后台导航">
      {items.map((item) => {
        const Icon = item.icon;
        const active = item.href ? isActive(pathname, item.href) : false;
        if (item.ready && item.href) {
          return (
            <Link
              key={item.label}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] transition-colors",
                active
                  ? "bg-sky-600/10 font-medium text-sky-700 dark:bg-sky-400/10 dark:text-sky-300"
                  : "text-[color:var(--muted)] hover:bg-[color:var(--surface-subtle)] hover:text-[color:var(--foreground)]",
              )}
            >
              <Icon className="h-4 w-4" aria-hidden />
              {item.label}
            </Link>
          );
        }
        return (
          <span
            key={item.label}
            aria-disabled="true"
            className="flex cursor-not-allowed items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] text-[color:var(--muted)] opacity-70"
            title="待开发"
          >
            <Icon className="h-4 w-4" aria-hidden />
            {item.label}
            <span className="ml-auto rounded border border-[color:var(--border)] px-1.5 py-0.5 text-[9px]">待开发</span>
          </span>
        );
      })}
    </nav>
  );
}

function AccountBlock({
  session,
  csrfToken,
  compact = false,
}: {
  session: SessionRecord;
  csrfToken: string;
  compact?: boolean;
}) {
  return (
    <div className={cn("rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-3", compact && "border-0 bg-transparent p-0")}>
      <div className="flex items-center gap-2">
        <UserRound className="h-4 w-4 shrink-0 text-[color:var(--muted)]" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium">{session.user.name ?? "管理员"}</p>
          <p className="truncate text-[10px] text-[color:var(--muted)]">{session.user.email}</p>
        </div>
        <ThemeToggle />
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <Link href="/admin/account" className="text-[11px] text-sky-700 hover:underline dark:text-sky-300">
          账户设置
        </Link>
        <form action={logoutAction}>
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <Button type="submit" variant="ghost" size="sm" aria-label="退出登录" className="h-7 px-2 text-[11px] text-[color:var(--muted)]">
            退出
          </Button>
        </form>
      </div>
    </div>
  );
}

export function AdminSidebar({ session, csrfToken }: { session: SessionRecord; csrfToken: string }) {
  const pathname = usePathname();

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3 md:hidden">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-sky-600 text-xs font-bold text-white">S</span>
          <div>
            <p className="text-sm font-semibold leading-tight">SynapseAI</p>
            <p className="text-[10px] text-[color:var(--muted)]">管理后台</p>
          </div>
        </div>
        <details className="group relative">
          <summary className="flex h-9 cursor-pointer list-none items-center gap-1.5 rounded-lg border border-[color:var(--border)] bg-[color:var(--card)] px-3 text-xs">
            <Menu className="h-4 w-4" aria-hidden />
            菜单
          </summary>
          <div className="absolute right-0 z-40 mt-2 w-64 rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-2 shadow-xl">
            <NavItems pathname={pathname} />
            <div className="mt-2 border-t border-[color:var(--border)] pt-2">
              <AccountBlock session={session} csrfToken={csrfToken} compact />
            </div>
          </div>
        </details>
      </div>

      <aside className="hidden flex-col gap-5 md:sticky md:top-5 md:flex md:self-start">
        <div className="flex items-center gap-2 px-1">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-sky-600 text-xs font-bold text-white">S</span>
          <div>
            <p className="text-sm font-semibold leading-tight">SynapseAI</p>
            <p className="text-[10px] text-[color:var(--muted)]">管理控制台</p>
          </div>
        </div>
        <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-2">
          <NavItems pathname={pathname} />
        </div>
        <AccountBlock session={session} csrfToken={csrfToken} />
      </aside>
    </>
  );
}
