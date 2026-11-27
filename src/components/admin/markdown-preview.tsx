"use client";

import { useEffect, useRef } from "react";
import { sanitizeMermaidSvg } from "@/components/public/article-enhancers";

export function MarkdownPreview({ html, className }: { html: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let cancelled = false;
    let rendering = false;
    let rerenderRequested = false;
    let mermaid: typeof import("mermaid").default | undefined;

    const headingAnchors = Array.from(root.querySelectorAll<HTMLAnchorElement>("[data-copy-heading]"));
    const headingHandlers: Array<() => void> = [];
    for (const anchor of headingAnchors) {
      const handler = (event: MouseEvent) => {
        const href = anchor.getAttribute("href");
        if (!href || !href.startsWith("#")) return;
        event.preventDefault();
        const target = root.querySelector<HTMLElement>(`[id="${CSS.escape(href.slice(1))}"]`);
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
      };
      anchor.addEventListener("click", handler);
      headingHandlers.push(() => anchor.removeEventListener("click", handler));
    }

    if (root.querySelectorAll("[data-mermaid]").length === 0) {
      return () => headingHandlers.forEach((remove) => remove());
    }

    const renderAll = async () => {
      if (rendering) {
        rerenderRequested = true;
        return;
      }
      rendering = true;
      rerenderRequested = false;
      try {
        // 父组件重渲染（例如进入全屏、切换主题）会用服务端 HTML 重置 innerHTML，
        // 之前缓存的节点会脱离文档；每次渲染都必须重新查询当前节点。
        const blocks = Array.from(root.querySelectorAll<HTMLElement>("[data-mermaid]"));
        if (blocks.length === 0) return;
        if (!mermaid) mermaid = (await import("mermaid")).default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: document.documentElement.classList.contains("dark") ? "dark" : "default",
          maxTextSize: 20_000,
          maxEdges: 500,
          htmlLabels: false,
          flowchart: { htmlLabels: false, useMaxWidth: true },
        });
        for (const [index, block] of blocks.entries()) {
          if (cancelled) return;
          const canvas = block.querySelector<HTMLElement>(".mermaid-canvas");
          const sourcePre = block.querySelector<HTMLPreElement>(".mermaid-source");
          const source = block.dataset.mermaid ?? "";
          if (!canvas || !source) continue;
          try {
            const result = await mermaid.render(`admin-preview-${index}-${Date.now()}`, source);
            if (cancelled || !canvas.isConnected) return;
            canvas.innerHTML = sanitizeMermaidSvg(result.svg);
            canvas.setAttribute("aria-busy", "false");
          } catch {
            if (cancelled || !canvas.isConnected) return;
            canvas.textContent = "流程图渲染失败，已显示源码。";
            canvas.setAttribute("aria-busy", "false");
            if (sourcePre) sourcePre.hidden = false;
          }
        }
      } finally {
        rendering = false;
        if (rerenderRequested && !cancelled) void renderAll();
      }
    };

    const hasPendingCanvas = () =>
      Array.from(root.querySelectorAll<HTMLElement>("[data-mermaid] .mermaid-canvas")).some(
        (canvas) => !canvas.querySelector("svg") && canvas.getAttribute("aria-busy") !== "false",
      );

    void renderAll();
    const themeObserver = new MutationObserver((mutations) => {
      if (!cancelled && mutations.some((mutation) => mutation.attributeName === "class")) void renderAll();
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    // React 用 dangerouslySetInnerHTML 重放服务端 HTML 时，已渲染的 SVG 会被替换回
    // “正在加载流程图…”。监听预览子树，发现未完成的画布就重新渲染。
    const contentObserver = new MutationObserver(() => {
      if (!cancelled && hasPendingCanvas()) void renderAll();
    });
    contentObserver.observe(root, { childList: true, subtree: true });

    return () => {
      cancelled = true;
      themeObserver.disconnect();
      contentObserver.disconnect();
      headingHandlers.forEach((remove) => remove());
    };
  }, [html]);

  return (
    <div
      ref={ref}
      className={`article-body admin-preview-body ${className ?? ""}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
