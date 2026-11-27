"use client";

import { useEffect } from "react";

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

export function ArticleEnhancers() {
  useEffect(() => {
    let cancelled = false;
    let rendering = false;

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
        history.replaceState(null, "", href);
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
      const renderAll = async () => {
        if (rendering || cancelled) return;
        rendering = true;
        try {
          if (!mermaid) mermaid = (await import("mermaid")).default;
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: "strict",
            theme: document.documentElement.classList.contains("dark") ? "dark" : "default",
            maxTextSize: 20_000,
            maxEdges: 500,
            flowchart: { htmlLabels: false, useMaxWidth: true },
          });
          for (const [index, block] of mermaidBlocks.entries()) {
            if (cancelled) return;
            const canvas = block.querySelector<HTMLElement>(".mermaid-canvas");
            const sourcePre = block.querySelector<HTMLPreElement>(".mermaid-source");
            const source = block.dataset.mermaid ?? "";
            if (!canvas) continue;
            try {
              const result = await mermaid.render(`mermaid-diagram-${index}`, source);
              canvas.innerHTML = result.svg;
              canvas.setAttribute("aria-busy", "false");
              result.bindFunctions?.(canvas);
            } catch (error) {
              console.error("Mermaid render failed", error);
              canvas.textContent = "流程图渲染失败，已显示源码。";
              canvas.setAttribute("aria-busy", "false");
              if (sourcePre) sourcePre.hidden = false;
            }
          }
        } finally {
          rendering = false;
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
  }, []);

  return null;
}
