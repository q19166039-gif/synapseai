import type { Metadata } from "next";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { ThemeProvider } from "@/components/theme-provider";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://blog.synapseai.dpdns.org"),
  title: { default: "SynapseAI 2.0", template: "%s · SynapseAI 2.0" },
  description: "个人技术知识库：技术文章、系列课程、交互测验与项目文档。",
  robots: { index: true, follow: true },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="min-h-dvh antialiased">
        <ThemeProvider>
          <SiteHeader />
          <main className="mx-auto max-w-5xl px-4">{children}</main>
          <SiteFooter />
        </ThemeProvider>
      </body>
    </html>
  );
}
