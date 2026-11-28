import Link from "next/link";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main className="w-full flex-1">
        <div className="mx-auto max-w-2xl px-4 py-24 text-center">
          <p className="text-5xl font-semibold tracking-tight">404</p>
          <h1 className="mt-4 text-base font-medium">页面不存在</h1>
          <p className="mt-2 text-sm text-[color:var(--muted)]">链接可能已失效，或内容尚未发布。</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link href="/" className="inline-block rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500">
              返回首页
            </Link>
            <Link href="/posts" className="inline-block rounded-lg border border-[color:var(--border)] px-4 py-2 text-sm font-medium hover:border-sky-300">
              浏览文章
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
