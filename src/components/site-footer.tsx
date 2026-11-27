import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="mt-16 border-t border-[color:var(--border)] py-8">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-2 px-4 text-xs text-[color:var(--muted)] sm:flex-row sm:items-center sm:justify-between">
        <span>SynapseAI 2.0 · 个人技术知识库</span>
        <div className="flex gap-3">
          <Link href="/posts" className="hover:text-sky-700 dark:hover:text-sky-300">文章</Link>
          <Link href="/categories" className="hover:text-sky-700 dark:hover:text-sky-300">分类</Link>
          <Link href="/tags" className="hover:text-sky-700 dark:hover:text-sky-300">标签</Link>
          <Link href="/rss.xml" className="hover:text-sky-700 dark:hover:text-sky-300">RSS</Link>
          <Link href="/sitemap.xml" className="hover:text-sky-700 dark:hover:text-sky-300">Sitemap</Link>
        </div>
      </div>
    </footer>
  );
}
