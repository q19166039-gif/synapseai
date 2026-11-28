import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy, cspHeaderName, resolveCspMode } from "@/lib/csp";
import { buildRssFeed, escapeXml } from "@/lib/rss";

describe("RSS 2.0 生成", () => {
  const post = {
    title: 'A <title> & "quoted"',
    slug: "hello-world",
    summary: "摘要 <script>alert(1)</script>",
    publishedAt: new Date("2026-11-01T00:00:00.000Z"),
    updatedAt: new Date("2026-11-02T00:00:00.000Z"),
    category: { name: "工程 & 实践" },
  };

  it("输出合法 RSS 2.0 并转义 XML 特殊字符", () => {
    const xml = buildRssFeed([post], { siteUrl: "https://blog.synapseai.dpdns.org/" });
    expect(xml).toContain('<rss version="2.0"');
    expect(xml).toContain('xmlns:atom="http://www.w3.org/2005/Atom"');
    expect(xml).toContain("<title>A &lt;title&gt; &amp; &quot;quoted&quot;</title>");
    expect(xml).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(xml).not.toContain("<script>");
    expect(xml).toContain("<link>https://blog.synapseai.dpdns.org/posts/hello-world</link>");
    expect(xml).toContain("<pubDate>Sun, 01 Nov 2026 00:00:00 GMT</pubDate>");
    expect(xml).toContain('<atom:link href="https://blog.synapseai.dpdns.org/rss.xml" rel="self"');
  });

  it("空 Feed 也保留 channel 必需字段", () => {
    const xml = buildRssFeed([], { siteUrl: "https://example.com" });
    expect(xml).toContain("<channel>");
    expect(xml).toContain("<lastBuildDate>");
    expect(xml).not.toContain("<item>");
  });

  it("转义函数移除 XML 1.0 禁止的控制字符", () => {
    expect(escapeXml("a\u0000b\u0001c\t\n")).toBe("abc\t\n");
  });
});

describe("CSP 策略", () => {
  it("生产策略使用 nonce + strict-dynamic，不放行 unsafe-inline 脚本或 eval", () => {
    const policy = buildContentSecurityPolicy("abc123");
    expect(policy).toContain("'nonce-abc123'");
    expect(policy).toContain("'strict-dynamic'");
    expect(policy).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("form-action 'self'");
  });

  it("HTTP 本地/演练不发送 upgrade-insecure-requests，避免 WebKit 升级静态资源失败", () => {
    const policy = buildContentSecurityPolicy("http-nonce", { https: false });
    expect(policy).not.toContain("upgrade-insecure-requests");
    expect(buildContentSecurityPolicy("https-nonce")).toContain("upgrade-insecure-requests");
  });

  it("开发策略仅额外放行 eval 与 HMR WebSocket", () => {
    const policy = buildContentSecurityPolicy("dev-nonce", { dev: true });
    expect(policy).toContain("'unsafe-eval'");
    expect(policy).toContain("ws: wss:");
  });

  it("Report-Only 与正式执行使用不同响应头", () => {
    expect(cspHeaderName("report-only")).toBe("Content-Security-Policy-Report-Only");
    expect(cspHeaderName("enforce")).toBe("Content-Security-Policy");
    expect(resolveCspMode("report-only")).toBe("report-only");
    expect(resolveCspMode("enforce")).toBe("enforce");
    expect(resolveCspMode(undefined)).toBe("enforce");
  });
});
