/**
 * Regenerates public/sitemap.xml from the SEO content data.
 *
 * Run after adding a service or an area:  node scripts-sitemap.mjs
 * A page Google can't discover is a page that doesn't rank, and it's easy to add
 * a landing page and forget the sitemap entry.
 */
import { writeFileSync } from "fs";
import { SERVICES, AREAS } from "./src/utils/seoContent.js";

const ORIGIN = process.env.SITE_ORIGIN || "https://safehandsplumbing.com";
const today = new Date().toISOString().slice(0, 10);

const urls = [
  { loc: "/", priority: "1.0", changefreq: "weekly" },
  ...SERVICES.map((s) => ({ loc: `/services/${s.slug}`, priority: "0.9", changefreq: "monthly" })),
  ...AREAS.map((a) => ({ loc: `/areas/${a.slug}`, priority: "0.8", changefreq: "monthly" })),
  { loc: "/register", priority: "0.7", changefreq: "monthly" },
  { loc: "/login", priority: "0.4", changefreq: "yearly" },
  { loc: "/privacy", priority: "0.3", changefreq: "yearly" },
  { loc: "/terms", priority: "0.3", changefreq: "yearly" },
];

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (u) => `  <url>
    <loc>${ORIGIN}${u.loc}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
  )
  .join("\n")}
</urlset>
`;

writeFileSync("./public/sitemap.xml", xml);
console.log(`Wrote ${urls.length} URLs to public/sitemap.xml`);
