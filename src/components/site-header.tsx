import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-[color:var(--border)] bg-[color:var(--background)]/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
        <Link href="/" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
          <span className="grid h-7 w-7 place-items-center rounded-md bg-sky-600 text-xs font-bold text-white">S</span>
          SynapseAI
        </Link>
        <div className="flex items-center gap-1">
          <span className="hidden text-xs text-[color:var(--muted)] sm:block">第一阶段 · 基础架构</span>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
