"use client";

import { useEffect, useState } from "react";
import type { TocItem } from "@/lib/markdown";

export function ArticleToc({ items }: { items: TocItem[] }) {
  const [activeId, setActiveId] = useState(items[0]?.id ?? "");

  useEffect(() => {
    // 客户端切换文章后 items 会变化，必须先重置，避免保留上一篇文章的 activeId。
    setActiveId(items[0]?.id ?? "");
    if (items.length === 0) return;
    const headings = items
      .map((item) => document.getElementById(item.id))
      .filter((heading): heading is HTMLElement => Boolean(heading));
    if (headings.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActiveId(visible[0].target.id);
      },
      { rootMargin: "-88px 0px -62% 0px", threshold: [0, 1] },
    );
    headings.forEach((heading) => observer.observe(heading));
    return () => observer.disconnect();
  }, [items]);

  if (items.length === 0) return null;

  return (
    <nav aria-label="文章目录" className="article-toc">
      <p className="mb-2 text-xs font-medium uppercase tracking-widest text-[color:var(--muted)]">On this page</p>
      <ol className="space-y-1 text-sm">
        {items.map((item) => (
          <li key={item.id} className={item.depth === 3 ? "pl-3" : ""}>
            <a
              href={`#${item.id}`}
              aria-current={activeId === item.id ? "location" : undefined}
              className={`block rounded-md px-2 py-1 leading-5 transition-colors hover:bg-sky-50 hover:text-sky-800 dark:hover:bg-sky-950 dark:hover:text-sky-200 ${
                activeId === item.id ? "bg-sky-50 font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200" : "text-[color:var(--muted)]"
              }`}
            >
              {item.text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
