/**
 * Sitemaps for the public results tree (sitemaps.org protocol).
 *
 *   /p/sitemap.xml        a sitemap index naming each listed workspace's sitemap
 *   /p/{ws}/sitemap.xml   every page of the workspace that is open to search
 *
 * The index follows the directory: a workspace that opts out of the
 * directory, and every personal workspace, is left out of it. A workspace's
 * sitemap lists its index, its season, series and folder pages, its results
 * pages, its category pages and its rankings, and leaves out the competitor
 * index and timelines, which are kept out of search.
 *
 * Built from the public site snapshot alone, like every other `/p` page.
 * Pure: the route reads the snapshot and hands the parts in.
 */

import { escapeHtmlAttr as esc } from './html';
import { folderSegmentOf } from './published-tree';
import type { PublicIndexInputRow } from './published-index-json';

export interface SitemapEntry {
  /** Absolute URL. */
  loc: string;
  /** Epoch ms. */
  lastmod?: number;
}

/** W3C datetime, as the protocol asks; seconds are plenty. */
function w3cDate(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function entryXml(tag: 'url' | 'sitemap', e: SitemapEntry): string {
  const lastmod = e.lastmod !== undefined ? `<lastmod>${w3cDate(e.lastmod)}</lastmod>` : '';
  return `<${tag}><loc>${esc(e.loc)}</loc>${lastmod}</${tag}>`;
}

const XMLNS = 'http://www.sitemaps.org/schemas/sitemap/0.9';

export function renderSitemapIndex(entries: SitemapEntry[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="${XMLNS}">
${entries.map((e) => entryXml('sitemap', e)).join('\n')}
</sitemapindex>
`;
}

export function renderUrlset(entries: SitemapEntry[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="${XMLNS}">
${entries.map((e) => entryXml('url', e)).join('\n')}
</urlset>
`;
}

/** The addresses a sitemap, or a sitemap index, of ours names. */
export function sitemapLocations(xml: string): string[] {
  return [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map(([, loc]) =>
    loc!
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&'),
  );
}

/** A path's segments escaped for a URL, `/` separators kept. */
export function pathOf(...parts: string[]): string {
  return parts
    .flatMap((p) => p.split('/'))
    .map(encodeURIComponent)
    .join('/');
}

/** The sitemap index: one entry per listed workspace. */
export function sitemapIndexEntries(
  origin: string,
  workspaces: { slug: string; lastPublishedAt: number }[],
): SitemapEntry[] {
  return workspaces.map((w) => ({
    loc: `${origin}/p/${pathOf(w.slug)}/sitemap.xml`,
    lastmod: w.lastPublishedAt,
  }));
}

export interface WorkspaceSitemapInput {
  /** Absolute origin, e.g. `https://app.sailscoring.ie`. */
  origin: string;
  workspaceSlug: string;
  /** Every publication, as `index.json` lists them. */
  publications: PublicIndexInputRow[];
  /** Segments of the season pages that are not also a published slug: a
   *  season whose events publish under their own folders (ADR-011). */
  seasonSegments: string[];
  /** Slugs of the category pages that have something to show. */
  categorySlugs: string[];
  /** Ranking slugs, when the workspace's rankings are public. */
  rankingSlugs: string[];
}

/**
 * Every page of a workspace open to search. Results pages and their slug's
 * index carry the publish time as `lastmod`; the index pages above them change
 * with whatever is published beneath, so they carry the newest.
 */
export function workspaceSitemapEntries(input: WorkspaceSitemapInput): SitemapEntry[] {
  const { origin, workspaceSlug, publications } = input;
  const base = `${origin}/p/${pathOf(workspaceSlug)}`;
  const entries = new Map<string, SitemapEntry>();
  const add = (loc: string, lastmod?: number) => {
    const prior = entries.get(loc);
    const newest =
      lastmod === undefined ? prior?.lastmod : Math.max(lastmod, prior?.lastmod ?? 0);
    entries.set(loc, { loc, ...(newest !== undefined ? { lastmod: newest } : {}) });
  };

  if (publications.length === 0) return [];
  const newest = Math.max(...publications.map((p) => p.publishedAt));
  add(base, newest);
  for (const segment of input.seasonSegments) add(`${base}/${pathOf(segment)}`, undefined);

  for (const pub of publications) {
    const slugUrl = `${base}/${pathOf(pub.slug)}`;
    add(slugUrl, pub.publishedAt);
    for (const page of pub.pages) {
      const folder = folderSegmentOf(page.subPath);
      if (folder !== null) add(`${slugUrl}/${pathOf(folder)}`, pub.publishedAt);
      add(`${slugUrl}/${pathOf(page.subPath)}`, pub.publishedAt);
    }
  }

  for (const slug of input.categorySlugs) add(`${base}/-/${pathOf(slug)}`, undefined);
  if (input.rankingSlugs.length > 0) {
    add(`${base}/rankings`, undefined);
    for (const slug of input.rankingSlugs) add(`${base}/ranking/${pathOf(slug)}`, undefined);
  }
  return [...entries.values()];
}
