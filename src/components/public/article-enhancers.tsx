"use client";

import DOMPurify from "dompurify";
import { useEffect } from "react";

/** Mermaid 输出是独立于正文的 SVG 边界：DOMPurify 先限制标签/属性/URI，再做 CSS 兜底。 */
const SVG_SANITIZE_CONFIG = {
  USE_PROFILES: { svg: true, svgFilters: true },
  FORBID_TAGS: [
    "script",
    "foreignObject",
    "iframe",
    "object",
    "embed",
    "audio",
    "video",
    "source",
    "track",
    "form",
    "input",
    "button",
    "a",
  ],
  FORBID_ATTR: ["href", "xlink:href", "src", "srcset", "ping", "formaction", "action"],
};

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 浏览器未授权 clipboard 时退回选区复制；不弹窗、不阻塞阅读。
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  textarea.remove();
  return ok;
}

function setButtonStatus(button: HTMLButtonElement, text: string, original: string) {
  button.textContent = text;
  window.setTimeout(() => {
    button.textContent = original;
  }, 1600);
}

function hasDangerousCss(value: string): boolean {
  return /url\s*\(|expression\s*\(|@import|javascript:|behavior\s*:|binding\s*:|var\s*\(/i.test(value);
}

/**
 * 独立的 SVG 安全边界。Mermaid strict 模式仍可能输出带链接/事件的 SVG，
 * 不能直接把 result.svg 写进 innerHTML；这里只保留正常图形所需的结构。
 */
export function sanitizeMermaidSvg(svg: string): string {
  const clean = DOMPurify.sanitize(svg, SVG_SANITIZE_CONFIG);
  const container = document.createElement("div");
  container.innerHTML = clean;

  for (const style of Array.from(container.querySelectorAll("style"))) {
    if (hasDangerousCss(style.textContent ?? "")) style.remove();
  }
  for (const element of Array.from(container.querySelectorAll("*"))) {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith("on") || name === "href" || name === "xlink:href" || name === "src") {
        element.removeAttribute(attribute.name);
      } else if (name === "style" && hasDangerousCss(attribute.value)) {
        element.removeAttribute(attribute.name);
      }
    }
  }
  return container.innerHTML;
}

export function ArticleEnhancers({ postKey }: { postKey: string }) {
  useEffect(() => {
    let cancelled = false;
    let rendering = false;
    let rerenderRequested = false;

    const codeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-copy-code]"));
    const codeHandlers: Array<() => void> = [];
    for (const button of codeButtons) {
      const handler = () => {
        const block = button.closest(".code-block");
        const code = block?.querySelector("code");
        const text = code?.textContent ?? "";
        if (!text) return;
        void copyText(text).then((ok) => setButtonStatus(button, ok ? "已复制" : "复制失败", "复制"));
      };
      button.addEventListener("click", handler);
      codeHandlers.push(() => button.removeEventListener("click", handler));
    }

    const headingAnchors = Array.from(document.querySelectorAll<HTMLAnchorElement>("[data-copy-heading]"));
    const headingHandlers: Array<() => void> = [];
    for (const anchor of headingAnchors) {
      const handler = (event: MouseEvent) => {
        const href = anchor.getAttribute("href");
        if (!href || !href.startsWith("#")) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const target = document.getElementById(href.slice(1));
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
        // 保留 Next.js 写入的 history.state，避免影响客户端回退/前进。
        history.replaceState(history.state, "", href);
        const url = `${location.origin}${location.pathname}${location.search}${href}`;
        void copyText(url).then((ok) => {
          if (!ok) anchor.title = "复制失败，可手动复制地址栏链接";
        });
      };
      anchor.addEventListener("click", handler);
      headingHandlers.push(() => anchor.removeEventListener("click", handler));
    }

    const mermaidBlocks = Array.from(document.querySelectorAll<HTMLElement>("[data-mermaid]"));
    if (mermaidBlocks.length > 0) {
      let mermaid: typeof import("mermaid").default | undefined;
      const renderId = postKey.replace(/[^A-Za-z0-9_-]/g, "") || "article";
      const renderAll = async () => {
        if (rendering) {
          rerenderRequested = true;
          return;
        }
        rendering = true;
        rerenderRequested = false;
        try {
          if (!mermaid) mermaid = (await import("mermaid")).default;
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: "strict",
            theme: document.documentElement.classList.contains("dark") ? "dark" : "default",
            maxTextSize: 20_000,
            maxEdges: 500,
            // Mermaid 12 以全局 htmlLabels 为准；关闭 HTML 标签，避免依赖 foreignObject。
            htmlLabels: false,
            flowchart: { htmlLabels: false, useMaxWidth: true },
          });
          for (const [index, block] of mermaidBlocks.entries()) {
            if (cancelled) return;
            const canvas = block.querySelector<HTMLElement>(".mermaid-canvas");
            const sourcePre = block.querySelector<HTMLPreElement>(".mermaid-source");
            const source = block.dataset.mermaid ?? "";
            if (!canvas || !source) continue;
            try {
              const result = await mermaid.render(`mermaid-${renderId}-${index}`, source);
              // 旧文章/旧主题的异步结果不得污染当前 DOM。
              if (cancelled || !canvas.isConnected) return;
              canvas.innerHTML = sanitizeMermaidSvg(result.svg);
              canvas.setAttribute("aria-busy", "false");
            } catch (error) {
              console.error("Mermaid render failed", error);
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

      void renderAll();
      const observer = new MutationObserver((mutations) => {
        if (mutations.some((mutation) => mutation.attributeName === "class")) void renderAll();
      });
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
      return () => {
        cancelled = true;
        observer.disconnect();
        codeHandlers.forEach((remove) => remove());
        headingHandlers.forEach((remove) => remove());
      };
    }

    return () => {
      cancelled = true;
      codeHandlers.forEach((remove) => remove());
      headingHandlers.forEach((remove) => remove());
    };
  }, [postKey]);

  return null;
}
