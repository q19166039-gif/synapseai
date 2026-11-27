import type { Metadata } from "next";
import "katex/dist/katex.min.css";
import { ThemeProvider } from "@/components/theme-provider";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://blog.synapseai.dpdns.org"),
  title: { default: "SynapseAI 2.0", template: "%s · SynapseAI 2.0" },
  description: "SynapseAI 2.0 个人技术知识库：公开技术文章、分类、标签与中文搜索。",
  robots: { index: true, follow: true },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="min-h-dvh antialiased">
        <ThemeProvider>
          <div className="flex min-h-dvh flex-col">{children}</div>
        </ThemeProvider>
      </body>
    </html>
  );
}
