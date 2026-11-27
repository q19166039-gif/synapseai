import { buildRssFeed } from "@/lib/rss";
import { listPublicFeedPosts } from "@/server/db/posts";

export const dynamic = "force-dynamic";

const SITE_URL = "https://blog.synapseai.dpdns.org";

export async function GET() {
  const posts = await listPublicFeedPosts();
  const xml = buildRssFeed(posts, {
    siteUrl: SITE_URL,
    feedPath: "/rss.xml",
    title: "SynapseAI 2.0",
    description: "SynapseAI 2.0 公开技术文章、分类与标签。",
  });

  return new Response(xml, {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=300",
    },
  });
}
