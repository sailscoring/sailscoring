import type { MetadataRoute } from 'next';

/**
 * Crawlers are welcome on the public results tree (`/p`), and nowhere else.
 *
 * Published results are meant to be found: being in search, and in what AI
 * assistants can read, is one of the ways clubs and sailors come to Sail
 * Scoring. Crawling them costs next to nothing, because a `/p` page that
 * misses the CDN is served from the public site snapshot in Blob storage and
 * never reads Postgres. The sitemaps name every indexable page.
 *
 * Two parts of the tree stay closed: the competitor index and the competitor
 * timelines. Each gathers one person's results across years, juniors
 * included, so they are shareable by link but kept out of search. The pages
 * also carry `noindex`, for crawlers that reach them anyway.
 *
 * `/llms.txt` is open too: it tells AI agents where the published results'
 * JSON lives. The rest of the app is behind the login gate, so there is
 * nothing there to crawl.
 *
 * Google and Bing apply the most specific matching rule, so the longer
 * competitor patterns win over the `/p/` allowance, and `/p/` wins over `/`.
 * `/p$` is the directory itself, anchored so it opens nothing else that
 * happens to start with `/p`.
 *
 * This governs pages served from this domain only. HTML downloaded or
 * FTP-published to a club's own server carries no robots directive from us:
 * whether those copies are indexed is the club's call.
 */
export default function robots(): MetadataRoute.Robots {
  // A sitemap URL must be absolute; without a configured origin (local dev)
  // there is none to give.
  const origin = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/+$/, '');
  return {
    rules: {
      userAgent: '*',
      allow: ['/p$', '/p/', '/llms.txt'],
      disallow: ['/', '/p/*/competitors', '/p/*/competitor/'],
    },
    ...(origin ? { sitemap: `${origin}/p/sitemap.xml` } : {}),
  };
}
