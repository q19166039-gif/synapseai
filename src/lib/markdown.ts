import { fromHtml } from "hast-util-from-html";
import { toText } from "hast-util-to-text";
import type { Element, ElementContent, Root as HastRoot, RootContent } from "hast";
import rehypeKatex from "rehype-katex";
import rehypeSlug from "rehype-slug";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { createHighlighter, createJavaScriptRegexEngine } from "shiki";
import type { Highlighter } from "shiki";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import type { Plugin } from "unified";

export const MARKDOWN_MAX_BYTES = 200_000;
export const MERMAID_MAX_CHARS = 20_000;
export const MERMAID_MAX_LINES = 300;

export interface TocItem {
  id: string;
  text: string;
  depth: 2 | 3;
}

export interface RenderedMarkdown {
  html: string;
  toc: TocItem[];
  hasMermaid: boolean;
}

const SHIKI_LANGS = [
  "text",
  "bash",
  "shellscript",
  "javascript",
  "typescript",
  "tsx",
  "jsx",
  "json",
  "yaml",
  "sql",
  "python",
  "dockerfile",
  "html",
  "css",
  "markdown",
  "rust",
  "go",
  "java",
  "c",
  "cpp",
  "csharp",
  "xml",
  "toml",
  "diff",
  "powershell",
] as const;

const CALLOUTS: Record<string, string> = {
  note: "注意",
  tip: "提示",
  important: "重要",
  warning: "警告",
  caution: "小心",
};

/** GitHub 风格 > [!NOTE] 提示块；只处理固定白名单类型，其余内容保持普通引用。 */
function rehypeCallouts() {
  return (tree: HastRoot) => {
    visit(tree, "element", (node) => {
      if (node.tagName !== "blockquote") return;
      const firstParagraph = node.children.find(
        (child): child is Element => child.type === "element" && child.tagName === "p",
      );
      const firstChild = firstParagraph?.children[0];
      if (!firstParagraph || !firstChild || firstChild.type !== "text") return;
      const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:\n|$)/i.exec(firstChild.value);
      if (!match) return;
      const type = match[1]?.toLowerCase() ?? "note";
      const label = CALLOUTS[type] ?? "注意";
      firstChild.value = firstChild.value.slice(match[0].length);
      firstParagraph.properties.className = ["callout-body"];
      const existingClass = Array.isArray(node.properties.className) ? node.properties.className : [];
      node.properties.className = [...existingClass, "callout", `callout-${type}`];
      node.properties.role = "note";
      node.children.unshift({
        type: "element",
        tagName: "div",
        properties: { className: ["callout-title"] },
        children: [{ type: "text", value: label }],
      });
      if (firstParagraph.children.length === 0) node.children.splice(1, 1);
    });
  };
}

let highlighterPromise: Promise<Highlighter> | undefined;

/**
 * Shiki 使用纯 JavaScript 正则引擎，不依赖 oniguruma WASM 或平台原生模块，
 * 因此同一份构建产物可在大阪 ARM64 容器内运行。
 */
async function getHighlighter(): Promise<Highlighter> {
  highlighterPromise ??= createHighlighter({
    themes: ["github-light", "github-dark"],
    langs: [...SHIKI_LANGS],
    engine: createJavaScriptRegexEngine(),
  });
  return highlighterPromise;
}

function isGeneratedHeading(node: Element): boolean {
  const className = node.properties.className;
  if (Array.isArray(className) && className.includes("sr-only")) return true;
  const id = node.properties.id;
  return typeof id === "string" && id.startsWith("footnote");
}

/** 代码块必须保留换行；hast-util-to-text 默认会折叠空白，不能用于 Mermaid 源码。 */
function textContent(node: RootContent | ElementContent): string {
  if (node.type === "text") return node.value;
  if (!("children" in node)) return "";
  return node.children.map(textContent).join("");
}

/** 仅在服务端调用。Markdown 永远按不可信输入处理。 */
export async function renderMarkdown(source: string): Promise<RenderedMarkdown> {
  if (Buffer.byteLength(source, "utf8") > MARKDOWN_MAX_BYTES) {
    throw new Error("Markdown 内容超过大小上限");
  }
  const toc: TocItem[] = [];
  let hasMermaid = false;

  const highlighter = await getHighlighter();
  const loaded = new Set(highlighter.getLoadedLanguages());

  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath)
    .use(remarkRehype, { allowDangerousHtml: false })
    .use(rehypeSlug)
    .use(rehypeCallouts)
    .use(() => (tree: HastRoot) => {
      visit(tree, "element", (node) => {
        if (node.tagName !== "h2" && node.tagName !== "h3") return;
        if (isGeneratedHeading(node)) return;
        const id = typeof node.properties.id === "string" ? node.properties.id : "";
        if (!id) return;
        toc.push({ id, text: toText(node).trim(), depth: node.tagName === "h2" ? 2 : 3 });
      });
    })
    .use(rehypeKatex as unknown as Plugin<[Record<string, unknown>?], HastRoot>, {
      throwOnError: false,
      strict: "error",
      trust: false,
      output: "htmlAndMathml",
    })
    .use(() => async (tree: HastRoot) => {
      type Candidate = {
        parent: HastRoot | Element;
        index: number;
        language: string;
        raw: string;
      };
      const candidates: Candidate[] = [];

      visit(tree, "element", (node, index, parent) => {
        if (node.tagName !== "pre" || index === undefined || !parent) return;
        const code = node.children.find(
          (child): child is Element => child.type === "element" && child.tagName === "code",
        );
        if (!code) return;
        const className = Array.isArray(code.properties.className) ? code.properties.className.join(" ") : "";
        const match = /language-([\w-]+)/.exec(className);
        const language = (match?.[1] ?? "text").toLowerCase();
        const raw = textContent(code).replace(/\n$/, "");
        candidates.push({ parent: parent as HastRoot | Element, index, language, raw });
      });

      const replacements: Array<{ parent: HastRoot | Element; index: number; replacement: Element }> = [];
      for (const candidate of candidates) {
        if (candidate.language === "mermaid") {
          hasMermaid = true;
          const safeSource = candidate.raw.split("\n").slice(0, MERMAID_MAX_LINES).join("\n").slice(0, MERMAID_MAX_CHARS);
          replacements.push({
            parent: candidate.parent,
            index: candidate.index,
            replacement: {
              type: "element",
              tagName: "div",
              properties: { className: ["mermaid-block"], dataMermaid: safeSource },
              children: [
                {
                  type: "element",
                  tagName: "div",
                  properties: { className: ["mermaid-canvas"], role: "img", "aria-label": "Mermaid 流程图" },
                  children: [{ type: "text", value: "正在加载流程图…" }],
                },
                {
                  type: "element",
                  tagName: "pre",
                  properties: { className: ["mermaid-source"], hidden: true },
                  children: [{ type: "text", value: safeSource }],
                },
              ],
            },
          });
          continue;
        }

        const highlightLang = loaded.has(candidate.language) ? candidate.language : "text";
        const highlighted = await highlighter.codeToHtml(candidate.raw, {
          lang: highlightLang,
          themes: { light: "github-light", dark: "github-dark" },
        });
        const fragment = fromHtml(highlighted, { fragment: true });
        const pre = fragment.children.find(
          (child): child is Element => child.type === "element" && child.tagName === "pre",
        );
        if (!pre) continue;

        replacements.push({
          parent: candidate.parent,
          index: candidate.index,
          replacement: {
            type: "element",
            tagName: "div",
            properties: { className: ["code-block"], dataLanguage: highlightLang },
            children: [
              {
                type: "element",
                tagName: "div",
                properties: { className: ["code-block-toolbar"] },
                children: [
                  {
                    type: "element",
                    tagName: "span",
                    properties: { className: ["code-language"] },
                    children: [{ type: "text", value: highlightLang }],
                  },
                  {
                    type: "element",
                    tagName: "button",
                    properties: {
                      type: "button",
                      className: ["code-copy"],
                      dataCopyCode: "true",
                      "aria-label": "复制代码",
                    },
                    children: [{ type: "text", value: "复制" }],
                  },
                ],
              },
              pre,
            ],
          },
        });
      }

      // 同一父节点内从后往前替换，避免索引偏移。
      for (const job of replacements.sort((a, b) => b.index - a.index)) {
        job.parent.children[job.index] = job.replacement;
      }
    })
    .use(() => (tree: HastRoot) => sanitizeHast(tree))
    .use(() => (tree: HastRoot) => {
      visit(tree, "element", (node) => {
        if (node.tagName !== "h2" && node.tagName !== "h3") return;
        if (isGeneratedHeading(node)) return;
        const id = typeof node.properties.id === "string" ? node.properties.id : "";
        if (!id) return;
        node.children.push({
          type: "element",
          tagName: "a",
          properties: {
            className: ["heading-anchor"],
            href: `#${id}`,
            "data-copy-heading": "true",
            "aria-label": "复制本节链接",
            title: "点击复制本节链接",
          },
          children: [{ type: "text", value: "#" }],
        });
      });
    })
    .use(rehypeStringify, { allowDangerousHtml: false });

  const html = String(await processor.process(source));
  return { html, toc, hasMermaid };
}

const ALLOWED_TAGS = new Set([
  "a", "article", "aside", "blockquote", "br", "button", "caption", "code", "col", "colgroup",
  "dd", "del", "details", "div", "dl", "dt", "em", "figcaption", "figure", "h1", "h2", "h3",
  "h4", "h5", "h6", "hr", "img", "input", "kbd", "li", "mark", "ol", "p", "pre", "s", "section",
  "span", "strong", "sub", "summary", "sup", "table", "tbody", "td", "tfoot", "th", "thead",
  "tr", "ul", "math", "semantics", "annotation", "annotation-xml", "mrow", "mi", "mo", "mn",
  "ms", "mtext", "mspace", "mfrac", "msqrt", "mroot", "mstyle", "merror", "mpadded", "mphantom",
  "menclose", "mtable", "mtr", "mtd", "mmultiscripts", "mprescripts", "none", "msub", "msup",
  "msubsup", "munder", "mover", "munderover", "mtable", "svg", "path", "line", "g", "rect",
]);

const DANGEROUS_TAGS = new Set([
  "script", "style", "iframe", "object", "embed", "form", "textarea", "select", "option",
  "link", "meta", "base", "template", "foreignObject", "audio", "video", "source", "track",
]);

const URL_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);

function safeUrl(value: string, allowMailto = true): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("#") || trimmed.startsWith("/") || trimmed.startsWith("./") || trimmed.startsWith("../")) {
    return trimmed;
  }
  try {
    const url = new URL(trimmed);
    if (!URL_PROTOCOLS.has(url.protocol)) return null;
    if (!allowMailto && url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return trimmed;
  } catch {
    return null;
  }
}

function sanitizeStyle(value: unknown): string | undefined {
  const text = String(value);
  if (/url\s*\(|expression\s*\(|@import|javascript:|behavior\s*:|binding\s*:/i.test(text)) return undefined;
  return text;
}

function sanitizeHast(tree: HastRoot): void {
  visit(tree, "element", (node, index, parent) => {
    if (DANGEROUS_TAGS.has(node.tagName) || !ALLOWED_TAGS.has(node.tagName)) {
      if (parent && index !== undefined) parent.children.splice(index, 1);
      return;
    }

    for (const [rawKey, value] of Object.entries(node.properties)) {
      const key = rawKey.toLowerCase();
      if (key.startsWith("on") || key === "srcdoc" || key === "formaction" || key === "xlink:href") {
        delete node.properties[rawKey];
        continue;
      }
      if (key === "href") {
        const href = typeof value === "string" ? safeUrl(value, node.tagName === "a") : null;
        if (!href) delete node.properties[rawKey];
        else {
          node.properties[rawKey] = href;
          if (/^https?:/i.test(href)) node.properties.rel = ["noopener", "noreferrer", "nofollow"];
        }
      } else if (key === "src") {
        const src = typeof value === "string" ? safeUrl(value, false) : null;
        if (!src) delete node.properties[rawKey];
        else node.properties[rawKey] = src;
      } else if (key === "style") {
        const style = sanitizeStyle(value);
        if (!style) delete node.properties[rawKey];
        else node.properties[rawKey] = style;
      } else if (key === "srcset" || key === "ping" || key === "target") {
        delete node.properties[rawKey];
      }
    }

    if (node.tagName === "img" && typeof node.properties.src !== "string") {
      node.properties.alt = node.properties.alt ?? "图片";
    }
  });
}

/**
 * 用于搜索结果的安全纯文本摘要：去掉常见 Markdown 标记，React 负责最终转义，
 * 绝不把用户正文当作 HTML 注入页面。
 */
export function plainTextExcerpt(markdown: string, maxLength = 160): string {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`{1,3}[^`]*`{1,3}/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~>#|-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1)}…`;
}
