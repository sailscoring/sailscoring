/**
 * The public pages a publish or an unpublish changed: what differs between a
 * workspace's public site snapshot before it and after.
 *
 * A results page counts when it appeared, went, or has different results on
 * it. The index pages above it count only when it appeared or went: they list
 * pages, not results, so publishing new results to the same pages leaves them
 * as they were, and IndexNow asks to be told of real changes only. Every
 * address named is one the workspace's sitemap has, or had.
 */

import { CATEGORY_SEGMENT } from '../published-category';
import { pathOf, workspaceSitemapEntries } from '../published-sitemap';
import { folderSegmentOf } from '../published-tree';
import { seasonPagesOf, workspaceSitemapInput, type SitemapSource } from './sitemap';

interface PageState {
  /** Differs when the page's content does. */
  version: string;
  publishedAt: number;
  /** The index pages above it. */
  indexes: string[];
}

function pagesOf(source: SitemapSource, origin: string): Map<string, PageState> {
  const pages = new Map<string, PageState>();
  const { nav, rows } = source;
  const listed = new Set(
    workspaceSitemapEntries(workspaceSitemapInput(source, origin)).map((e) => e.loc),
  );
  const seasons = seasonPagesOf(nav);
  const base = `${origin}/p/${pathOf(nav.workspace.slug)}`;
  for (const pub of rows) {
    const slugUrl = `${base}/${pathOf(pub.slug)}`;
    const category = nav.categories.find((c) => c.id === pub.categoryId);
    const above = [
      base,
      slugUrl,
      ...seasons.filter((s) => s.slugs.includes(pub.slug)).map((s) => `${base}/${pathOf(s.segment)}`),
      ...(category ? [`${base}/${CATEGORY_SEGMENT}/${pathOf(category.slug)}`] : []),
    ];
    for (const page of pub.pages) {
      const folder = folderSegmentOf(page.subPath);
      pages.set(`${slugUrl}/${pathOf(page.subPath)}`, {
        // An as-published page has no hash of its own, but its publication is
        // only saved when something in it changed.
        version: page.contentHash ?? `published:${pub.publishedAt}`,
        publishedAt: pub.publishedAt,
        indexes: [...above, ...(folder !== null ? [`${slugUrl}/${pathOf(folder)}`] : [])].filter(
          (url) => listed.has(url),
        ),
      });
    }
  }
  return pages;
}

/**
 * The addresses to send, each once. With no snapshot from before (`null`:
 * the workspace's first, or the first in a new format), everything would look
 * new, so only what was published after `since` counts.
 */
export function changedPageUrls(
  before: SitemapSource | null,
  after: SitemapSource,
  origin: string,
  since: number,
): string[] {
  const was = before ? pagesOf(before, origin) : new Map<string, PageState>();
  const is = pagesOf(after, origin);
  const changed = new Set<string>();
  const add = (url: string, page: PageState) => {
    changed.add(url);
    for (const index of page.indexes) changed.add(index);
  };
  for (const [url, page] of is) {
    const prior = was.get(url);
    if (!prior) {
      if (before || page.publishedAt > since) add(url, page);
    } else if (prior.version !== page.version) {
      changed.add(url);
    }
  }
  for (const [url, page] of was) {
    if (!is.has(url)) add(url, page);
  }
  return [...changed];
}
