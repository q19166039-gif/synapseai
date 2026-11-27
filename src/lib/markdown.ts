import { fromHtml } from "hast-util-from-html";
import { toText } from "hast-util-to-text";
import type { Element, ElementContent, Root as HastRoot, RootContent } from "hast";
import type { Root as MdastRoot, RootContent as MdastRootContent } from "mdast";
import rehypeKatex from "rehype-katex";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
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
import type { Options as SanitizeSchema } from "rehype-sanitize";

/**
 * Markdown 渲染策略（P1-06 + K01/K02/K03）
 *
 * 安全边界：
 * - Markdown 原文始终按不可信输入处理；remark-rehype 的 allowDangerousHtml=false
 * - 清洗使用 rehype-sanitize 的成熟属性白名单，不再维护自定义黑名单
 * - 生成器（KaTeX、Shiki、Mermaid 容器、目录锚点）只使用固定安全属性
 * - 所有 id/name 使用 clobberPrefix 命名空间，避免 DOM clobbering
 * - 资源预算在进入高成本渲染前执行，异常内容局部降级，不拖垮整篇文章
 */

export const MARKDOWN_MAX_BYTES = 200_000;
export const MERMAID_MAX_CHARS = 20_000;
export const MERMAID_MAX_LINES = 300;

/**
 * 统一资源预算。阈值按正常技术文章 + 大阪 2 vCPU 环境设定：
 * - 代码块数量/单块大小限制 Shiki 的 CPU 与内存峰值
 * - Mermaid 数量限制客户端动态渲染成本
 * - KaTeX 公式数量/长度/命令数限制解析与展开复杂度
 * - 服务端并发限制避免单实例同时被多篇文章的 Markdown 渲染拖满
 * 下一阶段后台编辑器与 AI 发布接口应直接复用这个策略，而不是另建一套。
 */
export const MARKDOWN_LIMITS = {
  maxBytes: MARKDOWN_MAX_BYTES,
  maxCodeBlocks: 200,
  maxCodeBlockChars: 50_000,
  maxMermaidBlocks: 8,
  maxMermaidChars: MERMAID_MAX_CHARS,
  maxMermaidLines: MERMAID_MAX_LINES,
  maxMathFormulas: 200,
  maxMathChars: 2_000,
  maxMathCommands: 300,
  maxConcurrentRenders: 2,
  maxRenderQueue: 8,
} as const;

/** 公式预算只约束 KaTeX 的展开规模，不参与正文大小限制。 */
const KATEX_MAX_EXPAND = 100;
const KATEX_MAX_SIZE = 50;

export type MarkdownRenderErrorCode = "CONTENT_TOO_LARGE" | "QUEUE_FULL";

/** 资源超限使用类型化错误，路由层据此给出明确提示，而不是通用 500。 */
export class MarkdownRenderError extends Error {
  readonly code: MarkdownRenderErrorCode;

  constructor(code: MarkdownRenderErrorCode, message: string) {
    super(message);
    this.name = "MarkdownRenderError";
    this.code = code;
  }
}

export interface TocItem {
  id: string;
  text: string;
  depth: 2 | 3;
}

export interface RenderedMarkdown {
  html: string;
  toc: TocItem[];
  hasMermaid: boolean;
  degraded: {
    codeBlocks: number;
    mermaidBlocks: number;
    mathFormulas: number;
  };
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

/** Shiki 使用纯 JavaScript 正则引擎，不依赖 oniguruma WASM 或平台原生模块。 */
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
  return typeof id === "string" && (id.startsWith("footnote") || id.startsWith("synapse-footnote"));
}

/** 代码块必须保留换行；hast-util-to-text 默认会折叠空白，不能用于 Mermaid 源码。 */
function textContent(node: RootContent | ElementContent): string {
  if (node.type === "text") return node.value;
  if (!("children" in node)) return "";
  return node.children.map(textContent).join("");
}

/** KaTeX 展开复杂度的保守估算：命令数 + 花括号结构。 */
function mathComplexity(source: string): number {
  const commands = source.match(/\\[a-zA-Z]+/g)?.length ?? 0;
  const braces = Math.ceil((source.match(/[{}]/g)?.length ?? 0) / 2);
  return commands + braces;
}

/** Mermaid 初始化指令/frontmatter 会覆盖安全配置，直接在服务端拒绝。 */
function mermaidUnsafeReason(source: string): string | null {
  const trimmed = source.trimStart();
  if (/^---(?:\r?\n|$)/.test(trimmed)) return "Mermaid frontmatter 会覆盖安全配置，已拒绝渲染。";
  if (/%%\s*\{/.test(trimmed)) return "Mermaid 初始化指令会覆盖安全配置，已拒绝渲染。";
  return null;
}

function mermaidErrorBlock(source: string, message: string): Element {
  return {
    type: "element",
    tagName: "div",
    properties: {
      className: ["mermaid-block", "mermaid-error"],
      dataMermaidError: message,
    },
    children: [
      {
        type: "element",
        tagName: "div",
        properties: {
          className: ["mermaid-canvas"],
          role: "img",
          ariaLabel: "Mermaid 图表未渲染",
        },
        children: [{ type: "text", value: message }],
      },
      {
        type: "element",
        tagName: "pre",
        properties: { className: ["mermaid-source"] },
        children: [{ type: "text", value: source }],
      },
    ],
  };
}

function codeFallbackBlock(raw: string, language: string, message: string): Element {
  return {
    type: "element",
    tagName: "div",
    properties: {
      className: ["code-block", "code-block-degraded"],
      dataLanguage: language,
      dataCodeDegraded: "true",
    },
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
            children: [{ type: "text", value: language }],
          },
          {
            type: "element",
            tagName: "span",
            properties: { className: ["code-note"] },
            children: [{ type: "text", value: message }],
          },
          {
            type: "element",
            tagName: "button",
            properties: {
              type: "button",
              className: ["code-copy"],
              dataCopyCode: "true",
              ariaLabel: "复制代码",
            },
            children: [{ type: "text", value: "复制" }],
          },
        ],
      },
      {
        type: "element",
        tagName: "pre",
        properties: { className: ["code-fallback"] },
        children: [
          {
            type: "element",
            tagName: "code",
            properties: {},
            children: [{ type: "text", value: raw }],
          },
        ],
      },
    ],
  };
}

/**
 * 受限的 Markdown HAST 清洗 schema。
 * 只允许 Markdown/GFM/KaTeX/Shiki/目录/脚注实际生成的标签与属性；
 * 原始 HTML 已在 remark-rehype 阶段关闭，schema 是第二道独立边界。
 */
const SAFE_CLASS = /^[A-Za-z0-9_-]+$/;
const MATHML_TAGS = [
  "math",
  "semantics",
  "annotation",
  "annotation-xml",
  "mrow",
  "mi",
  "mo",
  "mn",
  "ms",
  "mtext",
  "mspace",
  "mfrac",
  "msqrt",
  "mroot",
  "mstyle",
  "merror",
  "mpadded",
  "mphantom",
  "menclose",
  "mtable",
  "mtr",
  "mtd",
  "mmultiscripts",
  "mprescripts",
  "none",
  "msub",
  "msup",
  "msubsup",
  "munder",
  "mover",
  "munderover",
];
const KATEX_SVG_TAGS = ["svg", "path", "line", "g", "rect", "circle", "polygon", "polyline"];
const MATHML_ATTRIBUTES = [
  "display",
  "displaystyle",
  "mathvariant",
  "mathcolor",
  "mathbackground",
  "stretchy",
  "fence",
  "separator",
  "lspace",
  "rspace",
  "minsize",
  "maxsize",
  "linethickness",
  "columnalign",
  "rowalign",
  "columnspan",
  "rowspan",
  "width",
  "height",
  "depth",
  "voffset",
  "movablelimits",
  "largeop",
  "symmetric",
  "alttext",
  "encoding",
  "xmlns",
];
const DANGEROUS_TAGS = [
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "form",
  "textarea",
  "select",
  "option",
  "link",
  "meta",
  "base",
  "template",
  "foreignObject",
  "audio",
  "video",
  "source",
  "track",
];

const baseAttributes = defaultSchema.attributes ?? {};
const baseWildcard = baseAttributes["*"] ?? [];

export const MARKDOWN_SANITIZE_SCHEMA: SanitizeSchema = {
  ...defaultSchema,
  clobberPrefix: "synapse-",
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    "button",
    "article",
    "aside",
    "figure",
    "figcaption",
    ...MATHML_TAGS,
    ...KATEX_SVG_TAGS,
  ],
  strip: [...(defaultSchema.strip ?? []), ...DANGEROUS_TAGS],
  protocols: {
    ...(defaultSchema.protocols ?? {}),
    href: ["http", "https", "mailto"],
    src: ["http", "https"],
  },
  attributes: {
    ...baseAttributes,
    "*": [
      ...baseWildcard,
      ["className", SAFE_CLASS],
      "role",
      "ariaLabel",
      "ariaHidden",
      "ariaBusy",
      "ariaDescribedBy",
      "ariaLabelledBy",
    ],
    a: [
      ...(baseAttributes.a ?? []),
      ["className", SAFE_CLASS],
      "rel",
      "dataCopyHeading",
      "dataFootnoteBackref",
      "dataFootnoteRef",
    ],
    div: [
      ...(baseAttributes.div ?? []),
      ["className", SAFE_CLASS],
      "dataMermaid",
      "dataMermaidError",
      "dataLanguage",
      "dataCodeDegraded",
      "dataFootnotes",
      "hidden",
    ],
    span: [
      ...(baseAttributes.span ?? []),
      ["className", SAFE_CLASS],
      "style",
    ],
    pre: [
      ...(baseAttributes.pre ?? []),
      ["className", SAFE_CLASS],
      "style",
      "hidden",
    ],
    code: [
      ...(baseAttributes.code ?? []),
      ["className", SAFE_CLASS],
      "style",
    ],
    ...Object.fromEntries(
      MATHML_TAGS.map((tag) => [
        tag,
        [...(baseAttributes[tag] ?? []), ...MATHML_ATTRIBUTES, ["className", SAFE_CLASS]],
      ]),
    ),
    button: ["type", ["className", SAFE_CLASS], "dataCopyCode", "ariaLabel"],
    math: [...MATHML_ATTRIBUTES, ["className", SAFE_CLASS]],
    semantics: [...MATHML_ATTRIBUTES, ["className", SAFE_CLASS]],
    annotation: ["encoding", ...MATHML_ATTRIBUTES],
    svg: [
      "viewBox",
      "preserveAspectRatio",
      "width",
      "height",
      "role",
      "ariaHidden",
      "focusable",
      "style",
      ["className", SAFE_CLASS],
    ],
    path: ["d", "fill", "stroke", "strokeWidth", "transform", "style"],
    line: ["x1", "y1", "x2", "y2", "stroke", "strokeWidth", "style"],
    g: ["transform", "style"],
    rect: ["x", "y", "width", "height", "rx", "ry", "fill", "stroke", "strokeWidth", "style"],
    circle: ["cx", "cy", "r", "fill", "stroke", "strokeWidth", "style"],
    polygon: ["points", "fill", "stroke", "strokeWidth", "style"],
    polyline: ["points", "fill", "stroke", "strokeWidth", "style"],
  },
  required: {
    ...(defaultSchema.required ?? {}),
    input: { disabled: true, type: "checkbox" },
  },
};

const SAFE_STYLE_PROPERTIES = new Set([
  "color",
  "background",
  "background-color",
  "height",
  "vertical-align",
  "top",
  "bottom",
  "left",
  "right",
  "width",
  "min-width",
  "max-width",
  "padding",
  "padding-left",
  "padding-right",
  "padding-top",
  "padding-bottom",
  "margin",
  "margin-left",
  "margin-right",
  "margin-top",
  "margin-bottom",
  "font-size",
  "line-height",
  "font-weight",
  "border",
  "border-bottom",
  "border-radius",
  "display",
  "overflow",
  "white-space",
  "--shiki-dark",
  "--shiki-dark-bg",
]);

function sanitizeStyleValue(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 500) return undefined;
  const declarations: string[] = [];
  for (const declaration of value.split(";")) {
    const trimmed = declaration.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf(":");
    if (separator < 0) return undefined;
    const property = trimmed.slice(0, separator).trim().toLowerCase();
    let cssValue = trimmed.slice(separator + 1).trim();
    if (!SAFE_STYLE_PROPERTIES.has(property) || cssValue.length > 160) return undefined;
    if (/url\s*\(|expression\s*\(|@import|javascript:|behavior\s*:|binding\s*:|var\s*\(/i.test(cssValue)) return undefined;
    if (cssValue.includes("<") || cssValue.includes(">")) return undefined;
    cssValue = cssValue.replace(/\s*!important\s*/i, "");
    declarations.push(`${property}:${cssValue}`);
  }
  return declarations.length > 0 ? declarations.join(";") : undefined;
}

/** 清洗 style 属性的值，只保留固定安全 CSS 属性；其余属性由 rehype-sanitize 处理。 */
function sanitizeStyles(tree: HastRoot): void {
  visit(tree, "element", (node) => {
    const style = node.properties.style;
    if (style === undefined) return;
    const safe = sanitizeStyleValue(style);
    if (safe) node.properties.style = safe;
    else delete node.properties.style;
  });
}

function prefixFragment(value: string): string {
  const fragment = value.slice(1);
  if (!fragment || fragment.startsWith("synapse-")) return value;
  return `#synapse-${fragment}`;
}

/** rehype-sanitize 会为 id/name 加前缀；这里同步修正文内 #fragment 引用。 */
function prefixFragmentLinks(tree: HastRoot): void {
  visit(tree, "element", (node) => {
    const href = node.properties.href;
    if (typeof href === "string" && href.startsWith("#")) {
      node.properties.href = prefixFragment(href);
    }
  });
}

/** 外部链接补 rel；链接协议已由 schema 的 protocols 限制。 */
function externalLinkRel(tree: HastRoot): void {
  visit(tree, "element", (node) => {
    if (node.tagName !== "a") return;
    const href = node.properties.href;
    if (typeof href === "string" && /^https?:/i.test(href)) {
      node.properties.rel = ["noopener", "noreferrer", "nofollow"];
    }
  });
}

function collectToc(tree: HastRoot, toc: TocItem[]): void {
  visit(tree, "element", (node) => {
    if (node.tagName !== "h2" && node.tagName !== "h3") return;
    if (isGeneratedHeading(node)) return;
    const id = typeof node.properties.id === "string" ? node.properties.id : "";
    if (!id) return;
    toc.push({ id, text: toText(node).trim(), depth: node.tagName === "h2" ? 2 : 3 });
  });
}

function addHeadingAnchors(tree: HastRoot): void {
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
        dataCopyHeading: "true",
        ariaLabel: "复制本节链接",
        title: "点击复制本节链接",
      },
      children: [{ type: "text", value: "#" }],
    });
  });
}

/**
 * K03-A：公式预算只在 remark-math 解析出的 math/inlineMath AST 节点上执行。
 * 代码块、行内代码、普通文本及 Shell 变量不会进入这里，也不会被改写。
 * 超限公式替换为普通 text/paragraph 节点，避免 KaTeX 继续展开。
 */
function remarkMathBudget(onDegraded: () => void) {
  return (tree: MdastRoot) => {
    let formulaCount = 0;

    visit(tree, (node, index, parent) => {
      if (node.type !== "math" && node.type !== "inlineMath") return;
      formulaCount += 1;

      const source = node.value;
      const overLimit =
        formulaCount > MARKDOWN_LIMITS.maxMathFormulas ||
        source.length > MARKDOWN_LIMITS.maxMathChars ||
        mathComplexity(source) > MARKDOWN_LIMITS.maxMathCommands;
      if (!overLimit || parent === undefined || index === undefined) return;

      onDegraded();
      const textNode = {
        type: "text" as const,
        value: `[公式超过安全限制，已按纯文本显示] ${source}`,
      };
      if (node.type === "inlineMath") {
        (parent.children as MdastRootContent[])[index] = textNode;
      } else {
        (parent.children as MdastRootContent[])[index] = {
          type: "paragraph",
          children: [textNode],
        };
      }
    });
  };
}

interface RenderLimiterSnapshot {
  active: number;
  waiting: number;
}

export interface RenderLimiter {
  run<T>(task: () => Promise<T>): Promise<T>;
  snapshot(): RenderLimiterSnapshot;
}

/**
 * K03-B：并发槽位只在真正空闲时递减；有等待者时直接把槽位交接给下一个任务，
 * 避免 release 与 waiter 各自加计数造成并发上限被突破。
 */
export function createRenderLimiter(maxConcurrent: number, maxQueue: number): RenderLimiter {
  let active = 0;
  const waiters: Array<() => void> = [];

  async function acquire(): Promise<void> {
    if (active < maxConcurrent) {
      active += 1;
      return;
    }
    if (waiters.length >= maxQueue) {
      throw new MarkdownRenderError(
        "QUEUE_FULL",
        `Markdown 渲染队列已满（上限 ${maxQueue} 个等待任务）`,
      );
    }
    await new Promise<void>((resolve) => waiters.push(resolve));
  }

  function release(): void {
    const next = waiters.shift();
    if (next) {
      // 槽位直接从完成的任务交接给等待者，active 保持不变。
      next();
      return;
    }
    active -= 1;
  }

  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      await acquire();
      try {
        return await task();
      } finally {
        release();
      }
    },
    snapshot() {
      return { active, waiting: waiters.length };
    },
  };
}

const renderLimiter = createRenderLimiter(
  MARKDOWN_LIMITS.maxConcurrentRenders,
  MARKDOWN_LIMITS.maxRenderQueue,
);

async function renderMarkdownInternal(source: string): Promise<RenderedMarkdown> {
  if (Buffer.byteLength(source, "utf8") > MARKDOWN_LIMITS.maxBytes) {
    throw new MarkdownRenderError(
      "CONTENT_TOO_LARGE",
      `Markdown 内容超过 ${MARKDOWN_LIMITS.maxBytes} 字节大小上限`,
    );
  }
  const toc: TocItem[] = [];
  let hasMermaid = false;
  const degraded = { codeBlocks: 0, mermaidBlocks: 0, mathFormulas: 0 };

  const highlighter = await getHighlighter();
  const loaded = new Set(highlighter.getLoadedLanguages());

  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath)
    .use(remarkMathBudget, () => {
      degraded.mathFormulas += 1;
    })
    .use(remarkRehype, { allowDangerousHtml: false })
    .use(rehypeSlug)
    .use(rehypeCallouts)
    .use(rehypeKatex as unknown as Plugin<[Record<string, unknown>?], HastRoot>, {
      throwOnError: false,
      strict: "error",
      trust: false,
      output: "htmlAndMathml",
      maxExpand: KATEX_MAX_EXPAND,
      maxSize: KATEX_MAX_SIZE,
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
      let mermaidCount = 0;
      let codeCount = 0;

      for (const candidate of candidates) {
        if (candidate.language === "mermaid") {
          mermaidCount += 1;
          const lines = candidate.raw.split("\n").length;
          const unsafe = mermaidUnsafeReason(candidate.raw);
          const overLimit =
            mermaidCount > MARKDOWN_LIMITS.maxMermaidBlocks ||
            candidate.raw.length > MARKDOWN_LIMITS.maxMermaidChars ||
            lines > MARKDOWN_LIMITS.maxMermaidLines;
          if (unsafe || overLimit) {
            degraded.mermaidBlocks += 1;
            replacements.push({
              parent: candidate.parent,
              index: candidate.index,
              replacement: mermaidErrorBlock(
                candidate.raw,
                unsafe ??
                  `Mermaid 图表超过安全上限（最多 ${MARKDOWN_LIMITS.maxMermaidBlocks} 个、${MARKDOWN_LIMITS.maxMermaidChars} 字符、${MARKDOWN_LIMITS.maxMermaidLines} 行），已显示源码。`,
              ),
            });
            continue;
          }

          hasMermaid = true;
          replacements.push({
            parent: candidate.parent,
            index: candidate.index,
            replacement: {
              type: "element",
              tagName: "div",
              properties: { className: ["mermaid-block"], dataMermaid: candidate.raw },
              children: [
                {
                  type: "element",
                  tagName: "div",
                  properties: {
                    className: ["mermaid-canvas"],
                    role: "img",
                    ariaLabel: "Mermaid 流程图",
                    ariaBusy: "true",
                  },
                  children: [{ type: "text", value: "正在加载流程图…" }],
                },
                {
                  type: "element",
                  tagName: "pre",
                  properties: { className: ["mermaid-source"], hidden: true },
                  children: [{ type: "text", value: candidate.raw }],
                },
              ],
            },
          });
          continue;
        }

        codeCount += 1;
        if (codeCount > MARKDOWN_LIMITS.maxCodeBlocks) {
          degraded.codeBlocks += 1;
          replacements.push({
            parent: candidate.parent,
            index: candidate.index,
            replacement: codeFallbackBlock(
              candidate.raw,
              candidate.language,
              `代码块数量超过 ${MARKDOWN_LIMITS.maxCodeBlocks} 个，已显示纯文本。`,
            ),
          });
          continue;
        }
        if (candidate.raw.length > MARKDOWN_LIMITS.maxCodeBlockChars) {
          degraded.codeBlocks += 1;
          replacements.push({
            parent: candidate.parent,
            index: candidate.index,
            replacement: codeFallbackBlock(
              candidate.raw,
              candidate.language,
              `代码块超过 ${MARKDOWN_LIMITS.maxCodeBlockChars} 字符，未高亮。`,
            ),
          });
          continue;
        }

        const highlightLang = loaded.has(candidate.language) ? candidate.language : "text";
        try {
          const highlighted = await highlighter.codeToHtml(candidate.raw, {
            lang: highlightLang,
            themes: { light: "github-light", dark: "github-dark" },
          });
          const fragment = fromHtml(highlighted, { fragment: true });
          const pre = fragment.children.find(
            (child): child is Element => child.type === "element" && child.tagName === "pre",
          );
          if (!pre) throw new Error("Shiki 未输出 pre");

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
                        ariaLabel: "复制代码",
                      },
                      children: [{ type: "text", value: "复制" }],
                    },
                  ],
                },
                pre,
              ],
            },
          });
        } catch (error) {
          console.error("Shiki highlight failed", error);
          degraded.codeBlocks += 1;
          replacements.push({
            parent: candidate.parent,
            index: candidate.index,
            replacement: codeFallbackBlock(candidate.raw, candidate.language, "代码高亮失败，已显示纯文本。"),
          });
        }
      }

      // 同一父节点内从后往前替换，避免索引偏移。
      for (const job of replacements.sort((a, b) => b.index - a.index)) {
        job.parent.children[job.index] = job.replacement;
      }
    })
    .use(rehypeSanitize, MARKDOWN_SANITIZE_SCHEMA)
    .use(() => (tree: HastRoot) => {
      sanitizeStyles(tree);
      prefixFragmentLinks(tree);
      externalLinkRel(tree);
      collectToc(tree, toc);
      addHeadingAnchors(tree);
    })
    .use(rehypeStringify, { allowDangerousHtml: false });

  const html = String(await processor.process(source));
  return { html, toc, hasMermaid, degraded };
}

/** 仅在服务端调用。所有 Markdown 都要经过大小/资源预算与并发限制。 */
export async function renderMarkdown(source: string): Promise<RenderedMarkdown> {
  if (Buffer.byteLength(source, "utf8") > MARKDOWN_LIMITS.maxBytes) {
    throw new MarkdownRenderError(
      "CONTENT_TOO_LARGE",
      `Markdown 内容超过 ${MARKDOWN_LIMITS.maxBytes} 字节大小上限`,
    );
  }
  return renderLimiter.run(() => renderMarkdownInternal(source));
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
