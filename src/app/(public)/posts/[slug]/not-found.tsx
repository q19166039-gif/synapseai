import Link from "next/link";

export default function PostNotFound() {
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-24 text-center">
      <p className="text-5xl font-semibold tracking-tight">404</p>
      <h1 className="mt-4 text-base font-medium">文章不存在</h1>
      <p className="mt-2 text-sm text-[color:var(--muted)]">文章可能尚未发布、已归档，或链接已经失效。</p>
      <Link href="/posts" className="mt-6 inline-block rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500">
        返回文章列表
      </Link>
    </div>
  );
}
