import type { MetadataRoute } from "next";
import { getPrimaryAppUrl, parseAppUrls } from "@/lib/appUrl";

const configuredSiteUrls = parseAppUrls(process.env.APP_URL);
const siteUrls =
  configuredSiteUrls.length > 0
    ? configuredSiteUrls
    : [getPrimaryAppUrl(process.env.APP_URL)];

export default function sitemap(): MetadataRoute.Sitemap {
  return siteUrls.flatMap((siteUrl) => [
    { url: siteUrl, changeFrequency: "weekly" as const, priority: 1 },
    { url: `${siteUrl}/faq`, changeFrequency: "monthly" as const, priority: 0.8 },
    { url: `${siteUrl}/contact`, changeFrequency: "yearly" as const, priority: 0.5 },
    { url: `${siteUrl}/terms`, changeFrequency: "yearly" as const, priority: 0.4 },
    { url: `${siteUrl}/privacy`, changeFrequency: "yearly" as const, priority: 0.4 },
  ]);
}
