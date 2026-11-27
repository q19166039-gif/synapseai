/**
 * K01/K02/K03 定向回归：
 * - rehype-sanitize 白名单、协议、DOM clobbering、相邻/嵌套危险节点
 * - KaTeX MathML/Shiki 样式/脚注/标题命名空间
 * - Mermaid frontmatter/init 拒绝、数量与行数预算
 * - 代码块/公式降级与 degraded 计数
 */
import { describe, expect, it } from "vitest";
import { fromHtml } from "hast-util-from-html";
import { toText } from "hast-util-to-text";
import { visit } from "unist-util-visit";
import { MARKDOWN_LIMITS, MarkdownRenderError, createRenderLimiter, renderMarkdown } from "@/lib/markdown";

const has = (html: string, value: string) => html.toLowerCase().includes(value.toLowerCase());

function firstPreText(html: string): string {
  let result = "";
  visit(fromHtml(html), "element", (node) => {
    if (node.tagName === "pre" && !result) result = toText(node);
  });
  return result;
}

describe("K01 Markdown 清洗边界", () => {
  it("相邻/嵌套危险 HTML 被整体移除，不产生 script、事件属性或数组越界", async () => {
    const rendered = await renderMarkdown(
      [
        "<div><script>alert(1)</script><p onclick=\"alert(2)\"><span><script>alert(3)</script></span></p></div>",
        "",
        "<script>alert(4)</script><script>alert(5)</script>",
        "",
        "正常段落",
      ].join("\n"),
    );
    expect(has(rendered.html, "<script")).toBe(false);
    expect(has(rendered.html, "onclick=")).toBe(false);
    expect(has(rendered.html, "onerror=")).toBe(false);
    expect(rendered.html).toContain("正常段落");
  });

  it("危险协议被移除，正常 https/mailto 保留并补 rel", async () => {
    const rendered = await renderMarkdown(
      [
        "[js](javascript:alert(1))",
        "[vb](vbscript:msgbox(1))",
        "[file](file:///etc/passwd)",
        "[data](data:text/html;base64,PHNjcmlwdD4=)",
        "![img](data:image/svg+xml;base64,PHN2Zz4=)",
        "[ok](https://example.com/path)",
        "[mail](mailto:test@example.com)",
      ].join("\n\n"),
    );
    for (const protocol of ["javascript:", "vbscript:", "file:", "data:"]) {
      expect(has(rendered.html, protocol)).toBe(false);
    }
    expect(rendered.html).toContain('href="https://example.com/path"');
    expect(rendered.html).toContain('href="mailto:test@example.com"');
    expect(rendered.html).toContain("noopener");
    expect(rendered.html).toContain("noreferrer");
    expect(rendered.html).toContain("nofollow");
  });

  it("标题/脚注 ID 使用 synapse- 命名空间，文内锚点与脚注引用同步", async () => {
    const rendered = await renderMarkdown(
      ["## 重复", "", "## 重复", "", "### 子标题", "", "回到[子标题](#子标题)，引用[^1]。", "", "[^1]: 脚注内容"].join("\n"),
    );
    expect(rendered.toc.map((item) => item.id)).toEqual([
      "synapse-重复",
      "synapse-重复-1",
      "synapse-子标题",
    ]);
    expect(rendered.html).toContain('id="synapse-重复"');
    expect(rendered.html).toContain('id="synapse-重复-1"');
    expect(rendered.html).toContain('href="#synapse-子标题"');
    expect(rendered.html).toContain('href="#synapse-');
    expect(rendered.html).toContain('id="synapse-footnote-label"');
    expect(rendered.html).toContain('aria-describedby="synapse-footnote-label"');
    expect(rendered.html).toContain('href="#synapse-user-content-fnref-1"');
    expect(rendered.html).toContain("data-copy-heading");
  });

  it("DOM clobbering 属性不会以无前缀形式进入输出", async () => {
    const rendered = await renderMarkdown(
      [
        '## 安全标题',
        "",
        '<a id="location" name="getElementById">clobber</a>',
        "",
        '<img id="cookie" name="cookie" src="x">',
        "",
        "正文",
      ].join("\n"),
    );
    expect(rendered.html).not.toContain('id="location"');
    expect(rendered.html).not.toContain('name="getElementById"');
    expect(rendered.html).not.toContain('id="cookie"');
    expect(rendered.html).not.toContain('name="cookie"');
    expect(rendered.html).toContain('id="synapse-安全标题"');
  });

  it("KaTeX 的 MathML、SVG 与安全样式保留，脚本与危险属性不进入输出", async () => {
    const rendered = await renderMarkdown("$$\\frac{1}{3} + \\sqrt{x} + \\text{中文}$$");
    expect(rendered.html).toContain('<span class="katex"');
    expect(rendered.html).toContain("<math");
    expect(rendered.html).toContain("<mfrac");
    expect(rendered.html).toContain("<msqrt");
    expect(rendered.html).toContain("<mtext");
    expect(rendered.html).toContain("<svg");
    expect(rendered.html).toContain("<path");
    expect(rendered.html).not.toContain("<script");
    expect(rendered.html.toLowerCase()).not.toContain("javascript:");
  });

  it("Shiki 双主题的 span 样式与代码文本保留，复制按钮可用", async () => {
    const rendered = await renderMarkdown("```ts\nconst answer: number = 42;\n```");
    expect(rendered.html).toContain("github-light");
    expect(rendered.html).toContain("github-dark");
    expect(rendered.html).toContain("data-copy-code=\"true\"");
    expect(rendered.html).toContain("answer");
    expect(rendered.html).toContain("style=");
    expect(rendered.html).toContain("--shiki-dark");
    expect(rendered.html).not.toContain("<script");
  });
});

describe("K02 Mermaid 安全边界", () => {
  it("拒绝 frontmatter 与 init 指令，显示提示和安全源码，不写 data-mermaid", async () => {
    const rendered = await renderMarkdown(
      [
        "```mermaid",
        "---",
        "config:",
        "  securityLevel: loose",
        "---",
        "graph TD",
        "A-->B",
        "```",
        "",
        "```mermaid",
        "%%{init: {'securityLevel': 'loose'}}%%",
        "graph TD",
        "A-->B",
        "```",
      ].join("\n"),
    );
    expect(rendered.hasMermaid).toBe(false);
    expect(rendered.html).not.toContain("data-mermaid=");
    expect(rendered.html).toContain("mermaid-error");
    expect(rendered.html).toContain("已拒绝渲染");
    expect(rendered.html).toContain("mermaid-source");
    expect(rendered.html).toContain("securityLevel");
  });

  it("正常流程图仍输出可渲染容器", async () => {
    const rendered = await renderMarkdown(
      ["```mermaid", "flowchart TD", "  A[开始] --> B{判断}", "  B -->|是| C[结束]", "```"].join("\n"),
    );
    expect(rendered.hasMermaid).toBe(true);
    expect(rendered.html).toContain("data-mermaid=");
    expect(rendered.html).toContain("mermaid-canvas");
    expect(rendered.html).toContain('aria-busy="true"');
    expect(rendered.html).not.toContain("mermaid-error");
  });

  it("超过行数预算的图表局部降级，提示与源码可见", async () => {
    const source = ["graph TD", ...Array.from({ length: MARKDOWN_LIMITS.maxMermaidLines + 5 }, (_, i) => `  A${i} --> B${i}`)].join("\n");
    const rendered = await renderMarkdown("```mermaid\n" + source + "\n```");
    expect(rendered.hasMermaid).toBe(false);
    expect(rendered.degraded.mermaidBlocks).toBe(1);
    expect(rendered.html).toContain("mermaid-error");
    expect(rendered.html).toContain("超过");
    expect(rendered.html).toContain("A0 --> B0");
  });

  it("超过数量预算时只保留上限内的可渲染块，其余降级", async () => {
    const blocks = Array.from({ length: MARKDOWN_LIMITS.maxMermaidBlocks + 2 }, () => "```mermaid\ngraph TD\nA-->B\n```").join("\n\n");
    const rendered = await renderMarkdown(blocks);
    expect(rendered.hasMermaid).toBe(true);
    expect(rendered.degraded.mermaidBlocks).toBe(2);
    const renderable = (rendered.html.match(/data-mermaid=/g) ?? []).length;
    expect(renderable).toBe(MARKDOWN_LIMITS.maxMermaidBlocks);
  });
});

describe("K03 Markdown 资源预算", () => {
  it("超过代码块数量预算的块回退为纯文本，前 200 块仍可高亮", async () => {
    const blocks = Array.from(
      { length: MARKDOWN_LIMITS.maxCodeBlocks + 2 },
      (_, index) => "```text\nblock " + index + "\n```",
    ).join("\n\n");
    const rendered = await renderMarkdown(blocks);
    expect(rendered.degraded.codeBlocks).toBe(2);
    expect(rendered.html).toContain("code-block-degraded");
    expect(rendered.html).toContain("block 0");
    expect(rendered.html).toContain("block 201");
  });

  it("超长代码块回退为安全纯文本，不再调用高亮", async () => {
    const source = "x".repeat(MARKDOWN_LIMITS.maxCodeBlockChars + 1);
    const rendered = await renderMarkdown("```js\n" + source + "\n```");
    expect(rendered.degraded.codeBlocks).toBe(1);
    expect(rendered.html).toContain("code-block-degraded");
    expect(rendered.html).toContain("code-fallback");
    expect(rendered.html).toContain("未高亮");
    expect(rendered.html).not.toContain("github-light");
  });

  it("超长公式在 mdast 阶段降级为纯文本，正文继续渲染", async () => {
    const formula = "x".repeat(MARKDOWN_LIMITS.maxMathChars + 10);
    const rendered = await renderMarkdown("## 公式预算\n\n$$" + formula + "$$\n\n后续正文");
    expect(rendered.degraded.mathFormulas).toBe(1);
    expect(rendered.html).not.toContain("katex");
    expect(rendered.html).toContain("公式预算");
    expect(rendered.html).toContain("后续正文");
  });

  it("复杂命令超预算的公式局部降级，相邻正常公式仍渲染", async () => {
    const complex = "\\alpha ".repeat(MARKDOWN_LIMITS.maxMathCommands + 5);
    const rendered = await renderMarkdown("$$" + complex + "$$\n\n$E=mc^2$");
    expect(rendered.degraded.mathFormulas).toBe(1);
    expect(rendered.html).toContain("katex");
    expect(rendered.html).toContain("E=mc^2");
  });

  it("公式预算只作用于 math/inlineMath AST，Bash 代码与行内变量保持原文", async () => {
    const bashSource = [
      'echo "$HOME"',
      'for f in $(ls); do echo "${f}"; done',
      "printf '%s\\n' \"$PATH\"",
      'echo "$$" "$1" "$@"',
      "awk '{print $1}' file.txt",
    ].join("\n");
    const source = [
      "## 代码保护",
      "",
      "```bash",
      bashSource,
      "```",
      "",
      "行内代码 `echo $HOME` 与普通变量 $PATH 保持原样。",
      "",
      "$$",
      "\\frac{1}{3}",
      "$$",
    ].join("\n");

    const rendered = await renderMarkdown(source);
    expect(rendered.degraded.mathFormulas).toBe(0);
    expect(firstPreText(rendered.html).trimEnd()).toBe(bashSource);
    expect(rendered.html).toContain("echo $HOME");
    expect(rendered.html).toContain("$PATH");
    expect(rendered.html).toContain("katex");
  });

  it("多行公式按 math 节点正常渲染", async () => {
    const rendered = await renderMarkdown(
      [
        "$$",
        "\\begin{aligned}",
        "a &= b + c \\\\",
        "d &= e + f",
        "\\end{aligned}",
        "$$",
      ].join("\n"),
    );
    expect(rendered.degraded.mathFormulas).toBe(0);
    expect(rendered.html).toContain("katex");
    expect(rendered.html).toContain("<math");
  });

  it("超限公式与正常代码混合时只降级公式，代码复制文本不变", async () => {
    const formula = "x".repeat(MARKDOWN_LIMITS.maxMathChars + 10);
    const bashSource = 'echo "$HOME" && printf "%s\\n" "$PATH"';
    const rendered = await renderMarkdown(
      ["$$" + formula + "$$", "", "```bash", bashSource, "```"].join("\n"),
    );
    expect(rendered.degraded.mathFormulas).toBe(1);
    expect(rendered.html).toContain("公式超过安全限制");
    expect(rendered.html).not.toContain("katex");
    expect(rendered.html).toContain("github-light");
    expect(firstPreText(rendered.html).trimEnd()).toBe(bashSource);
  });

  it("预算常量与统一策略一致", () => {
    expect(MARKDOWN_LIMITS).toMatchObject({
      maxBytes: 200_000,
      maxCodeBlocks: 200,
      maxCodeBlockChars: 50_000,
      maxMermaidBlocks: 8,
      maxMermaidChars: 20_000,
      maxMermaidLines: 300,
      maxMathFormulas: 200,
      maxMathChars: 2_000,
      maxMathCommands: 300,
      maxConcurrentRenders: 2,
      maxRenderQueue: 8,
    });
  });
});

describe("K03-B 资源超限闭环", () => {
  it("正文超过 200 KB 时抛出类型化 CONTENT_TOO_LARGE，而不是通用错误", async () => {
    const oversized = "x".repeat(MARKDOWN_LIMITS.maxBytes + 1);
    await expect(renderMarkdown(oversized)).rejects.toMatchObject({
      name: "MarkdownRenderError",
      code: "CONTENT_TOO_LARGE",
    });
  });

  it("队列饱和抛出 QUEUE_FULL，释放后等待者按顺序交接且 active 不超限", async () => {
    const limiter = createRenderLimiter(1, 1);
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = limiter.run(async () => {
      await firstGate;
      return "first";
    });
    await Promise.resolve();
    expect(limiter.snapshot()).toEqual({ active: 1, waiting: 0 });

    let releaseSecond!: () => void;
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    const second = limiter.run(async () => {
      await secondGate;
      return "second";
    });
    await Promise.resolve();
    expect(limiter.snapshot()).toEqual({ active: 1, waiting: 1 });

    const third = limiter.run(async () => "third");
    await expect(third).rejects.toBeInstanceOf(MarkdownRenderError);
    await expect(third).rejects.toMatchObject({ code: "QUEUE_FULL" });

    releaseFirst();
    await expect(first).resolves.toBe("first");
    expect(limiter.snapshot()).toEqual({ active: 1, waiting: 0 });
    releaseSecond();
    await expect(second).resolves.toBe("second");
    expect(limiter.snapshot()).toEqual({ active: 0, waiting: 0 });
  });

  it("并发上限严格成立，任务异常后槽位恢复", async () => {
    const limiter = createRenderLimiter(1, 3);
    let running = 0;
    let maxRunning = 0;
    const task = (name: string) =>
      limiter.run(async () => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((resolve) => setTimeout(resolve, 15));
        running -= 1;
        return name;
      });

    await expect(Promise.all(["a", "b", "c", "d"].map(task))).resolves.toEqual(["a", "b", "c", "d"]);
    expect(maxRunning).toBe(1);
    expect(limiter.snapshot()).toEqual({ active: 0, waiting: 0 });

    await expect(
      limiter.run(async () => {
        throw new Error("render failed");
      }),
    ).rejects.toThrow("render failed");
    expect(limiter.snapshot()).toEqual({ active: 0, waiting: 0 });
    await expect(limiter.run(async () => "recovered")).resolves.toBe("recovered");
  });
});
