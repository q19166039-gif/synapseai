import { describe, expect, it } from "vitest";

import { hasDangerousCss } from "../../src/lib/mermaid-css";

describe("Mermaid CSS 安全边界", () => {
  it("允许深色主题的内部 gradient 片段引用", () => {
    const css = [
      "#m1 .node rect{fill:#1f2020;stroke:url(#m1-gradient);}",
      "#m1 .node .outer-path{filter:drop-shadow(1px 2px 2px rgba(185,185,185,1));}",
      "#m1 .node rect{stroke:url( '#m1-gradient' );}",
    ].join("");
    expect(hasDangerousCss(css)).toBe(false);
  });

  it("允许 Mermaid 命名空间的 CSS 变量与简单 fallback", () => {
    const css = [
      "#m1 :root{--mermaid-font-family:\"trebuchet ms\",verdana,arial,sans-serif;}",
      "#m1 .node{fill:var(--mermaid-primary-color,#ECECFF);}",
      "#m1 .label{color:var(--mermaid-text-color, rgba(51,51,51,0.9));}",
      "#m1 .actor{font-size:var(--mermaid-usecase-font-size, calc(12px + 2px));}",
      "#m1 .edge{stroke-width:var(--mermaid-edge-width);}",
    ].join("");
    expect(hasDangerousCss(css)).toBe(false);
  });

  it("拒绝外部、数据、协议相对与空白 URL", () => {
    for (const css of [
      ".x{fill:url(https://evil.example/x.svg)}",
      ".x{fill:url(http://evil.example/x.svg)}",
      ".x{fill:url(//evil.example/x.svg)}",
      ".x{fill:url(data:image/svg+xml;base64,PHN2Zy8+)}",
      ".x{fill:url(javascript:alert(1))}",
      ".x{fill:url()}",
      ".x{fill:url(#ok) url(https://evil.example/x.svg)}",
      ".x{fill:url(#ok)} .y{fill:url(https://evil.example/x.svg)}",
    ]) {
      expect(hasDangerousCss(css), css).toBe(true);
    }
  });

  it("拒绝非 Mermaid 变量、嵌套变量和危险 fallback", () => {
    for (const css of [
      ".x{color:var(--custom-color)}",
      ".x{color:var(--mermaid-x, var(--custom))}",
      ".x{color:var(--mermaid-x, url(https://evil.example/x))}",
      ".x{color:var(--mermaid-x, expression(alert(1)))}",
      ".x{color:var(--mermaid-x, red);background:url(https://evil.example/x)}",
      ".x{color:var(--mermaid-x, )}",
    ]) {
      expect(hasDangerousCss(css), css).toBe(true);
    }
  });

  it("拒绝 CSS 转义、表达式、导入与绑定", () => {
    for (const css of [
      ".x{fill:u\\72l(https://evil.example/x.svg)}",
      ".x{width:expression(alert(1))}",
      '@import "https://evil.example/x.css";',
      ".x{behavior:url(#default#time2)}",
      ".x{-moz-binding:url(https://evil.example/x.xml)}",
      ".x{background:url(https://evil.example/x)}",
    ]) {
      expect(hasDangerousCss(css), css).toBe(true);
    }
  });

  it("拒绝未闭合的 url/var 与内嵌注释伪装", () => {
    for (const css of [
      ".x{fill:url(#m1-gradient",
      ".x{color:var(--mermaid-x",
      ".x{fill:u/**/rl(https://evil.example/x)}",
      ".x{fill:url(https://evil.example/x)}/*",
    ]) {
      expect(hasDangerousCss(css), css).toBe(true);
    }
  });
});
