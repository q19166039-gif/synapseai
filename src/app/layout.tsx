import type { Metadata } from "next";
import "katex/dist/katex.min.css";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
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
          <SiteHeader />
          <main className="w-full">{children}</main>
          <SiteFooter />
        </ThemeProvider>
      </body>
    </html>
  );
}
