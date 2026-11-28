import type { Metadata } from "next";
import { headers } from "next/headers";
import "katex/dist/katex.min.css";
import { ThemeProvider } from "@/components/theme-provider";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://blog.synapseai.dpdns.org"),
  title: { default: "SynapseAI 2.0", template: "%s · SynapseAI 2.0" },
  description: "SynapseAI 2.0 个人技术知识库：公开技术文章、分类、标签与中文搜索。",
  alternates: {
    types: {
      "application/rss+xml": [{ url: "/rss.xml", title: "SynapseAI 2.0 RSS" }],
    },
  },
  robots: { index: true, follow: true },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // 中间件为每个 HTML 请求生成 nonce；next-themes 需要它来放行主题初始化内联脚本。
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="min-h-dvh antialiased">
        <ThemeProvider nonce={nonce}>
          <div className="flex min-h-dvh flex-col">{children}</div>
        </ThemeProvider>
      </body>
    </html>
  );
}
