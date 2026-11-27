import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-24 text-center">
      <p className="text-5xl font-semibold tracking-tight">404</p>
      <h1 className="mt-4 text-base font-medium">页面不存在</h1>
      <p className="mt-2 text-sm text-[color:var(--muted)]">链接可能已失效，或内容尚未发布。</p>
      <Link href="/" className="mt-6 inline-block rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500">
        返回首页
      </Link>
    </div>
  );
}
