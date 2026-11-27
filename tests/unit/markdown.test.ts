import { describe, expect, it, vi } from "vitest";
import { MARKDOWN_MAX_BYTES, plainTextExcerpt, renderMarkdown } from "@/lib/markdown";

vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 });

describe("Markdown 安全渲染（P1-06）", () => {
  it("默认禁用危险 HTML，脚本、事件处理器与 javascript: 链接不会进入输出", async () => {
    const rendered = await renderMarkdown(
      [
        "# 安全测试",
        "",
        "<script>alert(1)</script>",
        "",
        '<img src="x" onerror="alert(1)">',
        "",
        "[危险链接](javascript:alert(1))",
        "",
        "![危险图片](javascript:alert(1))",
        "",
        "[data 链接](data:text/html,<script>alert(1)</script>)",
        "",
        "```html",
        "<script>alert(3)</script>",
        "```",
      ].join("\n"),
    );

    expect(rendered.html).not.toContain("<script");
    expect(rendered.html.toLowerCase()).not.toContain("onerror");
    expect(rendered.html.toLowerCase()).not.toContain("javascript:");
    expect(rendered.html.toLowerCase()).not.toContain("data:text/html");
    expect(rendered.html).toContain("&#x3C;");
  });

  it("GFM 表格、任务列表、脚注可用，脚注标题不进入目录", async () => {
    const rendered = await renderMarkdown(
      [
        "## 功能",
        "",
        "| 名称 | 状态 |",
        "| --- | --- |",
        "| 表格 | 可用 |",
        "",
        "- [x] 已完成",
        "- [ ] 未完成",
        "",
        "引用[^1]。",
        "",
        "[^1]: 脚注内容",
      ].join("\n"),
    );

    expect(rendered.html).toContain("<table>");
    expect(rendered.html).toContain('type="checkbox"');
    expect(rendered.html).toContain("footnotes");
    expect(rendered.toc.map((item) => item.text)).toEqual(["功能"]);
  });

  it("KaTeX 公式输出 HTML 与 MathML，且不包含原始 script", async () => {
    const rendered = await renderMarkdown("## 公式\n\n$E = mc^2$\n\n$$\\int_0^1 x^2 dx$$");
    expect(rendered.html).toContain('class="katex"');
    expect(rendered.html).toContain("<math");
    expect(rendered.html).not.toContain("<script");
  });

  it("Mermaid 只输出 data 容器，不在服务端执行脚本", async () => {
    const rendered = await renderMarkdown(
      ["```mermaid", "graph TD", "A-->B", "```"].join("\n"),
    );
    expect(rendered.hasMermaid).toBe(true);
    expect(rendered.html).toContain("data-mermaid=");
    expect(rendered.html).not.toContain("<svg");
    expect(rendered.html).not.toContain("<script");
  });

  it("Shiki 双主题代码块带语言标签与复制按钮", async () => {
    const rendered = await renderMarkdown("```sql\nSELECT 1;\n```");
    expect(rendered.html).toContain("code-block");
    expect(rendered.html).toContain("data-language=\"sql\"");
    expect(rendered.html).toContain("data-copy-code=\"true\"");
    expect(rendered.html).toContain("github-light");
    expect(rendered.html).toContain("github-dark");
    expect(rendered.html).toContain("SELECT");
  });

  it("标题锚点生成稳定 slug，重复标题自动加后缀", async () => {
    const rendered = await renderMarkdown("## 重复\n\n## 重复\n\n### 子标题");
    expect(rendered.toc.map((item) => item.id)).toEqual(["synapse-重复", "synapse-重复-1", "synapse-子标题"]);
    expect(rendered.html).toContain('id="synapse-重复"');
    expect(rendered.html).toContain('id="synapse-重复-1"');
    expect(rendered.html).toContain("data-copy-heading");
  });

  it("GitHub 提示块转换为 callout，未知标记保持普通引用", async () => {
    const rendered = await renderMarkdown("> [!WARNING]\n> 小心操作\n\n> [!UNKNOWN]\n> 不是提示块");
    expect(rendered.html).toContain("callout callout-warning");
    expect(rendered.html).toContain("警告");
    expect(rendered.html).toContain("小心操作");
    expect(rendered.html).not.toContain("callout-unknown");
  });

  it("超过大小上限的 Markdown 被拒绝", async () => {
    await expect(renderMarkdown("a".repeat(MARKDOWN_MAX_BYTES + 1))).rejects.toThrow("大小上限");
  });

  it("纯文本摘要有界且去除 Markdown 标记", () => {
    const excerpt = plainTextExcerpt("# 标题\n\n**粗体** [链接](https://example.com) `code`\n\n" + "字".repeat(200), 60);
    expect(excerpt.length).toBeLessThanOrEqual(61);
    expect(excerpt).not.toContain("**");
    expect(excerpt).not.toContain("https://example.com");
  });
});
