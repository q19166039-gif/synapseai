export interface RssPost {
  title: string;
  slug: string;
  summary: string | null;
  publishedAt: Date | null;
  updatedAt: Date;
  category: { name: string } | null;
}

export interface RssFeedOptions {
  siteUrl: string;
  feedPath?: string;
  title?: string;
  description?: string;
  lastBuildDate?: Date;
}

/** XML 1.0 最小转义；同时处理 RSS 阅读器常见的控制字符。 */
export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
    // XML 1.0 不允许这些控制字符；保留 \t \n \r。
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

function rfc822(date: Date | null): string {
  return (date ?? new Date()).toUTCString();
}

/**
 * 生成 RSS 2.0。只接受调用方已按 PUBLISHED + publishedAt <= now 过滤的文章；
 * 本函数不查询数据库，也不负责可见性判断。
 */
export function buildRssFeed(posts: RssPost[], options: RssFeedOptions): string {
  const siteUrl = options.siteUrl.replace(/\/$/, "");
  const feedPath = options.feedPath ?? "/rss.xml";
  const feedUrl = `${siteUrl}${feedPath}`;
  const title = options.title ?? "SynapseAI 2.0";
  const description = options.description ?? "记录技术、工程与学习路径的个人知识库。";
  const lastBuildDate = options.lastBuildDate ?? posts[0]?.updatedAt ?? new Date();

  const items = posts
    .map((post) => {
      const link = `${siteUrl}/posts/${encodeURIComponent(post.slug)}`;
      const pubDate = rfc822(post.publishedAt ?? post.updatedAt);
      const category = post.category ? `\n      <category>${escapeXml(post.category.name)}</category>` : "";
      return `    <item>
      <title>${escapeXml(post.title)}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="true">${escapeXml(link)}</guid>
      <pubDate>${pubDate}</pubDate>
      <description>${escapeXml(post.summary ?? "")}</description>${category}
    </item>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(title)}</title>
    <link>${escapeXml(siteUrl)}</link>
    <description>${escapeXml(description)}</description>
    <language>zh-cn</language>
    <lastBuildDate>${rfc822(lastBuildDate)}</lastBuildDate>
    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>
`;
}
