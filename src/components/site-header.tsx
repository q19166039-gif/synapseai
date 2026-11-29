import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";

const nav = [
  { href: "/learn", label: "学习" },
  { href: "/posts", label: "文章" },
  { href: "/categories", label: "分类" },
  { href: "/tags", label: "标签" },
  { href: "/learn/me", label: "我的学习" },
];

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-[color:var(--border)] bg-[color:var(--background)]/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-2 px-4">
        <div className="flex min-w-0 items-center gap-3">
          <Link href="/" className="flex shrink-0 items-center gap-2 text-sm font-semibold tracking-tight" aria-label="SynapseAI 首页">
            <span className="grid h-7 w-7 place-items-center rounded-md bg-sky-600 text-xs font-bold text-white">S</span>
            <span className="hidden sm:inline">SynapseAI</span>
          </Link>
          <nav aria-label="主导航" className="flex items-center gap-0.5 text-xs sm:text-sm">
            {nav.map((item) => (
              <Link key={item.href} href={item.href} className="rounded-md px-2 py-1.5 text-[color:var(--muted)] hover:bg-sky-50 hover:text-sky-800 dark:hover:bg-sky-950 dark:hover:text-sky-200">
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Link href="/search" className="hidden rounded-md px-2 py-1.5 text-xs text-[color:var(--muted)] hover:bg-sky-50 hover:text-sky-800 sm:inline-block dark:hover:bg-sky-950 dark:hover:text-sky-200">
            搜索
          </Link>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
