import type { MetadataRoute } from "next";
import { listPublicCategories, listPublicSitemapPosts, listPublicTags } from "@/server/db/posts";

export const dynamic = "force-dynamic";

const BASE = "https://blog.synapseai.dpdns.org";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [posts, categories, tags] = await Promise.all([
    listPublicSitemapPosts(),
    listPublicCategories(),
    listPublicTags(),
  ]);

  return [
    { url: `${BASE}/`, lastModified: new Date(), changeFrequency: "daily", priority: 1 },
    { url: `${BASE}/posts`, lastModified: new Date(), changeFrequency: "daily", priority: 0.8 },
    { url: `${BASE}/categories`, lastModified: new Date(), changeFrequency: "weekly", priority: 0.6 },
    { url: `${BASE}/tags`, lastModified: new Date(), changeFrequency: "weekly", priority: 0.6 },
    ...posts.map((post) => ({
      url: `${BASE}/posts/${post.slug}`,
      lastModified: post.updatedAt,
      changeFrequency: "monthly" as const,
      priority: 0.9,
    })),
    ...categories.map((category) => ({
      url: `${BASE}/categories/${category.slug}`,
      lastModified: new Date(),
      changeFrequency: "weekly" as const,
      priority: 0.6,
    })),
    ...tags.map((tag) => ({
      url: `${BASE}/tags/${tag.slug}`,
      lastModified: new Date(),
      changeFrequency: "weekly" as const,
      priority: 0.5,
    })),
  ];
}
