/**
 * What a workspace's sitemap lists, from its public site snapshot. Shared by
 * the sitemap itself and by what is sent to IndexNow when results are
 * published, so neither names a page the other leaves out.
 *
 * Plain data only, like `format.ts`.
 */

import { workspaceIndexEvents } from '../published-index';
import { assemblePublishedSeasonTree } from '../published-season-tree';
import type { WorkspaceSitemapInput } from '../published-sitemap';
import {
  listingFromJson,
  seasonRowsFromJson,
  type SiteIndexRows,
  type SiteListing,
  type SiteNav,
} from './format';

/** A workspace's nav with the two content objects its sitemap is built from. */
export interface SitemapSource {
  nav: SiteNav;
  rows: SiteIndexRows;
  listing: SiteListing;
}

/** The seasons with a page of their own, rather than a published slug of the
 *  same name: each one's segment and the slugs filed in it. */
export function seasonPagesOf(nav: SiteNav): { segment: string; slugs: string[] }[] {
  return assemblePublishedSeasonTree(seasonRowsFromJson(nav.seasonRows), new Map(nav.folderMeta))
    .seasons.filter((s) => s.folders.length > 0 && !nav.groups[s.segment])
    .map((s) => ({ segment: s.segment, slugs: s.folders.map((f) => f.slug) }));
}

export function workspaceSitemapInput(
  { nav, rows, listing }: SitemapSource,
  origin: string,
): WorkspaceSitemapInput {
  const { workspace } = nav;
  // A category page lists what the workspace listing files under it, and
  // 404s when that is nothing: name only the ones that would show.
  const filed = new Set(
    workspaceIndexEvents(workspace.slug, listingFromJson(listing), new Map(nav.folderMeta)).map(
      (e) => e.categoryName,
    ),
  );
  return {
    origin,
    workspaceSlug: workspace.slug,
    publications: rows,
    seasonSegments: seasonPagesOf(nav).map((s) => s.segment),
    categorySlugs: nav.categories.filter((c) => filed.has(c.name)).map((c) => c.slug),
    rankingSlugs: workspace.features.includes('rankings') ? nav.rankings.map((r) => r.slug) : [],
  };
}
