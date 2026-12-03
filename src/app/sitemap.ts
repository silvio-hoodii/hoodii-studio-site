import type { MetadataRoute } from 'next';

/* NOTHING TO LIST since 2026-12-03. The front page was the only indexed URL, and it now redirects to
 * /gym (his ruling of 2026-12-02: the gym is the only thing on this site he uses), which is noindex in
 * src/app/gym/layout.tsx. A sitemap naming a redirect, or a page that asks not to be indexed, gives a
 * crawler two answers to one question. Kept as an empty file rather than deleted so robots.txt's
 * sitemap line does not point at a 404. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [];
}
