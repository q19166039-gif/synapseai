"use client";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="py-24 text-center">
      <h1 className="text-base font-medium">页面加载失败</h1>
      <p className="mt-2 text-sm text-[color:var(--muted)]">请稍后重试，若持续失败请联系站点维护者。</p>
      <button
        type="button"
        onClick={reset}
        className="mt-6 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
      >
        重试
      </button>
    </div>
  );
}
