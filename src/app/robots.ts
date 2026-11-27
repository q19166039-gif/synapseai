import type { MetadataRoute } from "next";

export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: ["/admin", "/login", "/api"] },
    ],
    sitemap: "https://blog.synapseai.dpdns.org/sitemap.xml",
    host: "https://blog.synapseai.dpdns.org",
  };
}
