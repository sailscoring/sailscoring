import type { NextRequest } from 'next/server';

import { readPublishedHtml } from '@/lib/blob-storage';
import { getCareerArc, listPublicIdentityArcs } from '@/lib/career-arc';
import { renderCareerArcHtml } from '@/lib/career-arc-render';
import { instanceTimeZone } from '@/lib/instance-time-zone';
import {
  findIdentityIdByRef,
  workspaceHasCompetitors,
} from '@/lib/competitor-identity-repository';
import {
  renderCompetitorIndexHtml,
  toCompetitorIndexEntries,
} from '@/lib/published-competitor-index';
import { DIRECTORY_CACHE_TAG, publishedCacheTag } from '@/lib/published-cache';
import {
  buildDirectory,
  directoryJson,
  directoryLinkIds,
  PUBLIC_DIRECTORY_VERSION,
  renderDirectoryHtml,
  type Directory,
} from '@/lib/published-directory';
import { renderSponsorFooterHtml, SPONSORS_REVISION } from '@/lib/sponsors';
import { contentHash, humanizeSlug } from '@/lib/publishing';
import {
  renderAsPublishedRankingHtml,
  renderRankingHtml,
} from '@/lib/ranking-render';
import {
  computeRankingStandings,
  filterRankingConfigSeries,
  getAsPublishedRankingBySlug,
  getPublishedRankingBySlug,
  listAsPublishedRankings,
  listPublishedRankings,
} from '@/lib/ranking-standings';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { getDb } from '@/lib/db/client';
import {
  isAuxiliaryPage,
  renderRankingIndexHtml,
  workspaceIndexEvents,
  renderSeriesIndexHtml,
  renderWorkspaceIndexHtml,
  type SeriesIndexGroup,
} from '@/lib/published-index';
import {
  folderSegmentOf,
  injectAfterBodyTag,
  injectBeforeBodyEnd,
  interiorFolderLabels,
  pagesInFolder,
  renderFolderIndexHtml,
  renderSeasonIndexHtml,
  renderTreeNav,
  slugFolders,
  type SeasonNavTree,
  type TreePage,
} from '@/lib/published-tree';
import {
  getPublishedFolderMeta,
  getPublishedGroupByWorkspaceSlug,
  getPublishedRedirect,
  assemblePublishedSeasonTree,
  readPublishedSeasonTreeRows,
  getWorkspaceBySlug,
  listPublishedByWorkspace,
  listPublishedByWorkspaceDigest,
  listPublishedSeriesIds,
  listPublicationsForIndex,
  listPublishedCategories,
  readDirectoryRows,
  readPublicationPages,
} from '@/lib/published-repository';
import { buildPublicIndex, PUBLIC_INDEX_VERSION } from '@/lib/published-index-json';
import {
  CATEGORY_SEGMENT,
  categoryPagePath,
  positionCategoryLink,
  renderCategoryIndexHtml,
  resolveCategorySegment,
  type CategoryLink,
  type PublishedCategory,
} from '@/lib/published-category';
import type { OrgMetadata } from '@/lib/features';
import type {
  PublishedGroupMember,
  PublishedSeasonTreeRows,
} from '@/lib/published-repository';

export const dynamic = 'force-dynamic';

const NOT_FOUND = new Response('Not found', {
  status: 404,
  headers: { 'content-type': 'text/plain; charset=utf-8' },
});

// Always-fresh *for the browser*: cache, but revalidate every request against
// the ETag. A re-publish changes the ETag (the publication's content hash), so
// a reload shows the new results immediately rather than a stale cached copy
// (#162).
const CACHE_CONTROL = 'public, no-cache';

// The CDN is told something different, and only the CDN sees it —
// `Vercel-CDN-Cache-Control` is consumed at the edge and never forwarded, so
// the browser still revalidates on every view and can never hold a stale copy.
// That revalidation then terminates at the CDN, which answers 304 from its own
// copy without waking a function or touching Postgres.
//
// The CDN keeps a page for a day, so a client polling every few minutes
// doesn't keep the database awake. Freshness comes from the purge, not the
// lifetime: every write that changes what these pages show deletes the
// workspace's tag after it commits (publishing, seasons, series names and
// placement, the logo, features, rankings), and a write made from a terminal
// prints the `public-cache:purge:prod` command to run. So the guarantee above
// survives: browser asks, CDN has been emptied, origin regenerates. A writer
// that misses its purge leaves pages stale for up to the lifetime. A deploy
// empties the CDN, so a renderer change never waits for it. No
// stale-while-revalidate: it would serve a purged page's old copy once more.
const CDN_CACHE_CONTROL = 'public, s-maxage=86400';

// The exception: pages scored from the live series on every request (the
// computed ranking ladder, the competitor timeline and index). Every
// competitor, finish or setting written to a published series can change
// them, and purging on all of those would empty the workspace's cache on
// every race-day save. They keep a short lifetime instead.
const LIVE_CDN_CACHE_CONTROL = 'public, s-maxage=60';

/** The served ETag for an HTML page: the caller's content-derived tag plus the
 *  sponsor revision. The burgee footer is injected into every page this route
 *  serves and is therefore part of what a caller has cached — without folding
 *  it in, a sponsorship that starts or lapses would never reach a browser
 *  holding a revalidatable copy of a publication that hasn't otherwise
 *  changed, and "always current" is the whole point of that surface. */
function pageEtag(contentEtag: string): string {
  return `"${contentEtag.replaceAll('"', '')}+s${SPONSORS_REVISION}"`;
}

/** 304 when the caller's `If-None-Match` already has this version, else null.
 *  Checked before rendering/reading so an unchanged page costs nothing.
 *  Takes the *content* ETag and compares what `htmlResponse` would serve, so
 *  the two can never drift apart. */
function notModified(req: NextRequest, contentEtag: string): Response | null {
  const etag = pageEtag(contentEtag);
  if (req.headers.get('if-none-match') !== etag) return null;
  return new Response(null, {
    status: 304,
    headers: { etag, 'cache-control': CACHE_CONTROL },
  });
}

function htmlResponse(
  html: string,
  contentEtag: string,
  cacheTag: string,
  cdnCacheControl: string = CDN_CACHE_CONTROL,
): Response {
  return new Response(injectBeforeBodyEnd(html, renderSponsorFooterHtml()), {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': CACHE_CONTROL,
      'Vercel-CDN-Cache-Control': cdnCacheControl,
      'Vercel-Cache-Tag': cacheTag,
      etag: pageEtag(contentEtag),
    },
  });
}

/** 304 for a JSON document — the data file, an `index.json` — whose ETag is
 *  its content tag alone: no sponsor footer is injected into JSON, so the
 *  sponsor revision `notModified` folds in has no part in it. */
function jsonNotModified(req: NextRequest, etag: string): Response | null {
  if (req.headers.get('if-none-match') !== etag) return null;
  return new Response(null, {
    status: 304,
    headers: {
      etag,
      'cache-control': CACHE_CONTROL,
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'ETag',
    },
  });
}

/** A public JSON document — the data file (ADR-012), an `index.json` (#669).
 *  Served with an open CORS header: these are the portability surface, and
 *  third-party pages and scripts are welcome to read them cross-origin. The
 *  ETag is exposed so a script can poll with `If-None-Match`. */
function jsonResponse(json: string, etag: string, cacheTag: string): Response {
  return new Response(json, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': CACHE_CONTROL,
      'Vercel-CDN-Cache-Control': CDN_CACHE_CONTROL,
      'Vercel-Cache-Tag': cacheTag,
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'ETag',
      etag,
    },
  });
}

/**
 * Public, unauthenticated results pages and listings (ADR-008 Phase 9/10, the
 * bilge replacement — #153, #162). Path shapes:
 *
 *   /p                          → the directory of club workspaces (#670)
 *   /p/index.json               → the same, as JSON
 *   /p/{ws}                     → workspace index: every published series (rendered live)
 *   /p/{ws}/{series}            → series index: that publication's fleet pages (rendered live)
 *   /p/{ws}/{series}/{subPath}  → a fleet's standings HTML (`standings` or `kebab(fleet)`;
 *                                 sub-series pages add a block segment, `{block}/{fleet}`)
 *   /p/{ws}/-/{category}        → a category's events across every season
 *   /p/{ws}/index.json          → the workspace's publications as JSON (#669)
 *   /p/{ws}/{season}/index.json → the same, narrowed to one season
 *
 * The read path is a thin always-fresh function rather than a static blob
 * rewrite: re-publish freshness matters more than shaving the function/DB hit
 * (see #162 / the project decision note). Fleet HTML is read from storage by
 * the locator in the publication's DB row; each re-publish writes a fresh
 * content-addressed blob (see `publishedBlobKey`), so the row always points at
 * the current object — no overwrite-propagation lag. The two listings are
 * rendered on the fly, so there is no index blob to regenerate on publish.
 * `proxy.ts` excludes `/p/` from the login gate.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug?: string[] }> },
): Promise<Response> {
  const { slug: segments = [] } = await params;
  const res = await dispatch(req, segments);
  // Moved URLs (ADR-011): only after everything else 404s, consult the
  // static redirect table — a redirect can never shadow a live page.
  if (res.status === 404 && segments.length >= 2) {
    const workspace = await getWorkspaceBySlug(segments[0]);
    if (workspace) {
      const to = await getPublishedRedirect(
        workspace.id,
        segments.slice(1).join('/'),
      );
      if (to) {
        return new Response(null, {
          status: 301,
          headers: {
            location: `/p/${segments[0]}/${to}`,
            'cache-control': 'public, max-age=3600',
          },
        });
      }
    }
  }
  return res;
}

async function dispatch(
  req: NextRequest,
  segments: string[],
): Promise<Response> {
  // The directory of workspaces (#670): `/p/` and its JSON twin.
  if (segments.length === 0) return directory(req);
  if (segments.length === 1 && segments[0] === 'index.json') {
    return directoryIndexJson(req);
  }
  if (segments.length > 4) return NOT_FOUND;

  // The machine-readable indexes (#669). No published slug or page sub-path
  // can contain a dot, so `index.json` never shadows a page.
  if (segments.at(-1) === 'index.json') {
    if (segments.length === 2) return indexJson(req, segments[0]);
    if (segments.length === 3) return indexJson(req, segments[0], segments[1]);
    return NOT_FOUND;
  }

  if (segments.length === 1) return workspaceIndex(req, segments[0]);
  // `/p/{ws}/competitors` — the public competitor index (#217). Checked before
  // the length-2 series branch so the reserved word wins over a same-named slug.
  if (segments.length === 2 && segments[1] === 'competitors') {
    return competitorIndex(req, segments[0]);
  }
  // `/p/{ws}/rankings` — the public ranking index; reserved like
  // `competitors`, so it wins over a same-named series slug.
  if (segments.length === 2 && segments[1] === 'rankings') {
    return rankingIndex(req, segments[0]);
  }
  // `/p/{ws}/competitor/{identityId}` — the public competitor timeline (#212).
  if (segments.length === 3 && segments[1] === 'competitor') {
    return careerArc(req, segments[0], segments[2]);
  }
  // `/p/{ws}/ranking/{slug}` — a public cross-series ladder (#209).
  if (segments.length === 3 && segments[1] === 'ranking') {
    return rankingPage(req, segments[0], segments[2]);
  }
  // `/p/{ws}/-/{category}` — a category's page. No published slug can be
  // `-`, so the reserved segment never shadows a season or a folder.
  if (segments.length === 3 && segments[1] === CATEGORY_SEGMENT) {
    return categoryPage(req, segments[0], segments[2]);
  }
  if (segments.length === 2) return seriesIndex(req, segments[0], segments[1]);
  // Page sub-paths are one segment per fleet page, two for a sub-series page
  // (`{kebab(block)}/{fleet}`); the stored subPath carries the slash.
  return fleetPage(req, segments[0], segments[1], segments.slice(2).join('/'));
}

/** `/p/{ws}` — the public workspace listing. */
async function workspaceIndex(
  req: NextRequest,
  workspaceSlug: string,
): Promise<Response> {
  const workspace = await getWorkspaceBySlug(workspaceSlug);
  if (!workspace) return NOT_FOUND;

  // Freshness first, contents second. This reads the listing's inputs without
  // the `pages` JSONB (hashed in Postgres instead), so a revalidating client
  // that already holds the current version is answered without transferring
  // every publication's page list — on a workspace with a large archive that
  // is the bulk of the request. The full listing is loaded below, only when
  // the page actually has to be rendered.
  // None of these depend on each other, so they go together. The season tree
  // is read as rows and assembled below rather than fetched whole, because
  // assembling it needs the folder metadata and awaiting that first would put
  // these round trips back in a queue.
  const [digest, folderMeta, seasonRows, categories] = await Promise.all([
    listPublishedByWorkspaceDigest(workspace.id),
    getPublishedFolderMeta(workspace.id),
    readPublishedSeasonTreeRows(workspace.id),
    listPublishedCategories(workspace.id),
  ]);
  // Don't reveal that a workspace exists if it has published nothing.
  if (digest.length === 0) return NOT_FOUND;

  // The explicitly-current season opens by default (ADR-011); the folder
  // metadata carries the event rows' label pins.
  const seasonTree = assemblePublishedSeasonTree(seasonRows, folderMeta);
  const currentSeason = seasonTree.seasons.find((s) => s.current)?.label;

  // Surface the competitor index when the feature is on and there's at least
  // one competitor to browse (so the link never lands on a 404). Public season
  // ladders (#209) and as-published historical rankings (#309) get one forward
  // link to the ranking index when any exist — the series results stay the
  // page's focus. Both flags come from the workspace row already read above;
  // only the existence checks they gate need a query, and a workspace without
  // the feature makes none.
  const [hasCompetitors, publishedRankings, asPublishedRankings] =
    await Promise.all([
      workspace.features.includes('competitor-identity')
        ? workspaceHasCompetitors(workspace.id)
        : false,
      workspace.features.includes('rankings')
        ? listPublishedRankings(workspace.id)
        : [],
      workspace.features.includes('rankings')
        ? listAsPublishedRankings(workspace.id)
        : [],
    ]);
  const competitorsLink =
    workspace.features.includes('competitor-identity') && hasCompetitors;
  const rankingsLink =
    publishedRankings.length > 0 || asPublishedRankings.length > 0;

  // ETag from listing metadata so repeat views revalidate without re-rendering.
  // Includes the placement fields (category / order / season) so
  // re-categorising, re-filing, or reordering a series busts the cached page,
  // plus the competitors-link flag so it appears the first time one is added,
  // and the ranking links so publishing/renaming a ladder shows up. Each
  // publication's page list feeds the quick-jump picker (#320), so it
  // contributes too — via `pagesHash`, which changes whenever any page does.
  //
  // One line per publication, not per rendered slug. Everything the grouped
  // listing derives (title, season, fleet count, the representative series'
  // placement) is a function of these fields and the folder metadata already
  // hashed above, so this is a sound basis. The lines are sorted because
  // `published_at` alone is not a total order over the rows.
  const etag = `"${await contentHash([
    `name:${workspace.name}`,
    `logo:${workspace.logo}`,
    `competitors:${competitorsLink}`,
    `rankings:${rankingsLink}`,
    `current:${currentSeason ?? ''}`,
    ...categoriesEtag(categories),
    ...[...folderMeta].map(
      ([p, m]) => `fmeta:${p}:${m.label ?? ''}:${m.season ?? ''}`,
    ),
    ...digest
      .map(
        (d) =>
          `${d.slug}:${d.seriesId ?? ''}:${d.publishedAt}:${d.publishedVersion}:${d.contentHash}:${d.pagesHash}:${d.seriesName ?? ''}:${d.archived}:${d.seriesOrder}:${d.startYear ?? ''}:${d.categoryName ?? ''}:${d.categoryOrder}`,
      )
      .sort(),
  ])}"`;
  const cached = notModified(req, etag);
  if (cached) return cached;

  const items = await listPublishedByWorkspace(workspace.id);
  const html = renderWorkspaceIndexHtml(workspaceSlug, workspace.name, items, workspace.logo, {
    competitorsLink,
    rankingsLink,
    currentSeason,
    folderMeta,
    indexJsonHref: `/p/${workspaceSlug}/index.json`,
    categoryHrefs: new Map(
      categories.map((c) => [c.name, categoryPagePath(workspaceSlug, c.slug)]),
    ),
  });
  return htmlResponse(html, etag, publishedCacheTag(workspace.id));
}

/** The published categories' contribution to a listing's ETag: a rename, a
 *  new slug, or a category gaining its first publication changes the links. */
function categoriesEtag(categories: PublishedCategory[]): string[] {
  return categories.map((c) => `cat:${c.id}:${c.name}:${c.slug}:${c.publishedCount}`);
}

/** A category link's contribution to a page ETag. */
function categoryLinkEtag(link: CategoryLink | null): string {
  return `catlink:${link ? `${link.href}~${link.label}` : ''}`;
}

/**
 * `/p/{ws}/-/{category}` — every published event filed in a category, across
 * every season. A former slug (the category was renamed) 301s to the current
 * one. 404 for a category with nothing published, so creating a category in
 * the app never quietly creates a public page.
 */
async function categoryPage(
  req: NextRequest,
  workspaceSlug: string,
  segment: string,
): Promise<Response> {
  const workspace = await getWorkspaceBySlug(workspaceSlug);
  if (!workspace) return NOT_FOUND;

  const [digest, folderMeta, categories] = await Promise.all([
    listPublishedByWorkspaceDigest(workspace.id),
    getPublishedFolderMeta(workspace.id),
    listPublishedCategories(workspace.id),
  ]);
  const resolved = resolveCategorySegment(categories, segment);
  if (!resolved) return NOT_FOUND;
  const { category } = resolved;
  if (resolved.former) {
    return new Response(null, {
      status: 301,
      headers: {
        location: categoryPagePath(workspaceSlug, category.slug),
        'cache-control': 'public, max-age=3600',
      },
    });
  }

  // The page is the workspace listing narrowed to one category, so it rests
  // on the same inputs as the listing's own ETag.
  const etag = `"${await contentHash([
    `name:${workspace.name}`,
    `logo:${workspace.logo}`,
    `category:${category.id}:${category.name}:${category.slug}`,
    ...[...folderMeta].map(
      ([p, m]) => `fmeta:${p}:${m.label ?? ''}:${m.season ?? ''}`,
    ),
    ...digest
      .map(
        (d) =>
          `${d.slug}:${d.seriesId ?? ''}:${d.publishedAt}:${d.publishedVersion}:${d.contentHash}:${d.pagesHash}:${d.seriesName ?? ''}:${d.seriesOrder}:${d.startYear ?? ''}:${d.categoryName ?? ''}`,
      )
      .sort(),
  ])}"`;
  const cached = notModified(req, etag);
  if (cached) return cached;

  const events = workspaceIndexEvents(
    workspaceSlug,
    await listPublishedByWorkspace(workspace.id),
    folderMeta,
  ).filter((e) => e.categoryName === category.name);
  // Every publication in the category may share a slug filed under another
  // category (a shared slug lands where its newest contributor sits).
  if (events.length === 0) return NOT_FOUND;

  const html = renderCategoryIndexHtml({
    workspaceSlug,
    workspaceName: workspace.name,
    categoryName: category.name,
    events,
    logoUrl: workspace.logo,
  });
  return htmlResponse(html, etag, publishedCacheTag(workspace.id));
}

/** The directory's ETag: a hash over everything it shows, so a repeat view
 *  revalidates without re-rendering. Its rows are read either way — the
 *  directory is a handful of small queries across every listed workspace,
 *  not a per-workspace page list. */
async function readDirectory(): Promise<{ dir: Directory; etag: string }> {
  const rows = await readDirectoryRows();
  const pages = await readPublicationPages(directoryLinkIds(rows));
  const dir = buildDirectory(rows, pages);
  const etag = `"${await contentHash([`v:${PUBLIC_DIRECTORY_VERSION}`, JSON.stringify(dir)])}"`;
  return { dir, etag };
}

/** `/p` — the public directory of club workspaces (#670). */
async function directory(req: NextRequest): Promise<Response> {
  const { dir, etag } = await readDirectory();
  const cached = notModified(req, etag);
  if (cached) return cached;
  return htmlResponse(renderDirectoryHtml(dir), etag, DIRECTORY_CACHE_TAG);
}

/** `/p/index.json` — the directory as JSON (#670), each workspace linking
 *  its own `index.json`. */
async function directoryIndexJson(req: NextRequest): Promise<Response> {
  const { dir, etag: dirEtag } = await readDirectory();
  // The JSON carries absolute URLs and the instance's time zone, so both are
  // part of its version.
  const origin = req.nextUrl.origin;
  const etag = `"${await contentHash([
    dirEtag,
    `origin:${origin}`,
    `tz:${instanceTimeZone()}`,
  ])}"`;
  const cached = jsonNotModified(req, etag);
  if (cached) return cached;
  return jsonResponse(
    JSON.stringify(directoryJson(dir, origin), null, 2),
    etag,
    DIRECTORY_CACHE_TAG,
  );
}

/**
 * `/p/{ws}/index.json` — every publication in the workspace, as JSON (#669)
 * — and `/p/{ws}/{season}/index.json`, the same narrowed to one season, for
 * either shape: a season whose events publish under their own folders, or a
 * slug that is the season (the archive shape). 404 when nothing is published,
 * like the HTML listing, and for a segment that names no season with
 * publications.
 */
async function indexJson(
  req: NextRequest,
  workspaceSlug: string,
  seasonSegment?: string,
): Promise<Response> {
  const workspace = await getWorkspaceBySlug(workspaceSlug);
  if (!workspace) return NOT_FOUND;

  // Freshness first, as for the HTML listing: the digest condenses each
  // publication's pages and summary into hashes, so a poller holding the
  // current version is answered without reading every page list.
  const [digest, folderMeta, seasonRows, categories] = await Promise.all([
    listPublishedByWorkspaceDigest(workspace.id),
    getPublishedFolderMeta(workspace.id),
    readPublishedSeasonTreeRows(workspace.id),
    listPublishedCategories(workspace.id),
  ]);
  if (digest.length === 0) return NOT_FOUND;
  const seasonTree = assemblePublishedSeasonTree(seasonRows, folderMeta);
  let season: string | undefined;
  if (seasonSegment !== undefined) {
    const found = seasonTree.seasons.find((s) => s.segment === seasonSegment);
    if (!found || found.folders.length === 0) return NOT_FOUND;
    season = found.label;
  }

  const origin = req.nextUrl.origin;
  const etag = `"${await contentHash([
    `v:${PUBLIC_INDEX_VERSION}`,
    `origin:${origin}`,
    `tz:${instanceTimeZone()}`,
    // The `api` links joined the format after it shipped; without this, a
    // poller holding an earlier ETag would never be sent them.
    'api-links',
    `name:${workspace.name}`,
    `logo:${workspace.logo}`,
    `season:${season ?? ''}`,
    ...seasonTreeEtag(seasonTree),
    ...categoriesEtag(categories),
    ...[...folderMeta].map(
      ([p, m]) => `fmeta:${p}:${m.label ?? ''}:${m.season ?? ''}`,
    ),
    ...digest
      .map(
        (d) =>
          `${d.slug}:${d.seriesId ?? ''}:${d.publishedAt}:${d.contentHash}:${d.pagesHash}:${d.summaryHash}:${d.apiId ?? ''}:${d.seriesName ?? ''}:${d.seriesOrder}:${d.categoryName ?? ''}`,
      )
      .sort(),
  ])}"`;
  const cached = jsonNotModified(req, etag);
  if (cached) return cached;

  const doc = buildPublicIndex({
    origin,
    workspace: { slug: workspaceSlug, name: workspace.name, logo: workspace.logo },
    seasonTree,
    folderMeta,
    publications: await listPublicationsForIndex(workspace.id),
    categories,
    ...(season !== undefined ? { season } : {}),
  });
  return jsonResponse(
    JSON.stringify(doc, null, 2),
    etag,
    publishedCacheTag(workspace.id),
  );
}

/** `/p/{ws}/rankings` — the public ranking index (#209/#309): computed
 *  ladders first, then the as-published historical record by season. */
async function rankingIndex(
  req: NextRequest,
  workspaceSlug: string,
): Promise<Response> {
  const workspace = await getWorkspaceBySlug(workspaceSlug);
  if (!workspace) return NOT_FOUND;
  if (!workspace.features.includes('rankings')) return NOT_FOUND;
  const entries = [
    ...(await listPublishedRankings(workspace.id)),
    ...(await listAsPublishedRankings(workspace.id)).map((r) => ({
      name: r.name,
      slug: r.slug,
    })),
  ];
  if (entries.length === 0) return NOT_FOUND;

  const etag = `"${await contentHash([
    `name:${workspace.name}`,
    `logo:${workspace.logo}`,
    ...entries.map((r) => `${r.slug}:${r.name}`),
  ])}"`;
  const cached = notModified(req, etag);
  if (cached) return cached;
  const html = renderRankingIndexHtml(
    workspaceSlug,
    workspace.name,
    entries,
    workspace.logo,
  );
  return htmlResponse(html, etag, publishedCacheTag(workspace.id));
}

/** `/p/{ws}/ranking/{slug}` — a public cross-series season ladder (#209).
 *  Gated on the workspace's `rankings` feature and the ranking's own public
 *  toggle. Public = published: computed over the config's published series
 *  only, from the placings each was published with, with the basis named in
 *  the footer. */
async function rankingPage(
  req: NextRequest,
  workspaceSlug: string,
  rankingSlug: string,
): Promise<Response> {
  const workspace = await getWorkspaceBySlug(workspaceSlug);
  if (!workspace) return NOT_FOUND;
  if (!workspace.features.includes('rankings')) return NOT_FOUND;

  const ranking = await getPublishedRankingBySlug(workspace.id, rankingSlug);
  if (!ranking) {
    return asPublishedRankingPage(req, workspace, workspaceSlug, rankingSlug);
  }

  const publishedIds = await listPublishedSeriesIds(workspace.id);
  const publicConfig = filterRankingConfigSeries(ranking.config, publishedIds);
  const standings = await computeRankingStandings(workspace.id, publicConfig, {
    source: 'published',
  });
  const competitorLinks = workspace.features.includes('competitor-identity');

  // ETag over the computed rows and the basis, so a re-score, a re-publish of
  // a contributing series, or a rename busts the cache while a repeat view
  // revalidates without re-rendering.
  const etag = `"${await contentHash([
    `workspace:${workspace.name}`,
    `logo:${workspace.logo}`,
    `name:${ranking.name}`,
    `links:${competitorLinks}`,
    // The config drives filters, place recomputation, and (via adjustments)
    // tooltip notes that don't surface in the row lines below.
    `config:${JSON.stringify(publicConfig)}`,
    ...standings.includedSeries.map((s) => `series:${s.id}:${s.name}`),
    ...standings.result.rows.map(
      (r) =>
        `${r.identityId}:${r.rank}:${r.total}:${r.gross}:${r.label}:${r.buckets
          .map((b) =>
            b.places.map((p) => `${p.place}${p.counted ? '' : 'd'}`).join(','),
          )
          .join('|')}`,
    ),
  ])}"`;
  const cached = notModified(req, etag);
  if (cached) return cached;

  const html = renderRankingHtml(
    workspaceSlug,
    workspace.name,
    ranking.name,
    publicConfig,
    standings,
    { competitorLinks, logoUrl: workspace.logo },
  );
  return htmlResponse(html, etag, publishedCacheTag(workspace.id), LIVE_CDN_CACHE_CONTROL);
}

/** The as-published fall-through for `/p/{ws}/ranking/{slug}` (#309): a
 *  historical season ranking stored exactly as the association published
 *  it. Always public — the archive pushes only what was already public. */
async function asPublishedRankingPage(
  req: NextRequest,
  workspace: {
    id: string;
    name: string;
    logo: string;
    features: OrgMetadata['enabledFeatures'];
  },
  workspaceSlug: string,
  rankingSlug: string,
): Promise<Response> {
  const record = await getAsPublishedRankingBySlug(workspace.id, rankingSlug);
  if (!record) return NOT_FOUND;

  const competitorLinks = workspace.features.includes('competitor-identity');
  // Only link sailors whose identity actually exists in the workspace —
  // a slug the manifest hasn't (yet) created must not 404.
  const rowSlugs = [
    ...new Set(
      record.table.rows
        .map((r) => r.identity)
        .filter((s): s is string => s !== null),
    ),
  ];
  const present =
    competitorLinks && rowSlugs.length > 0
      ? await getDb()
          .select({ slug: schema.competitorIdentities.slug })
          .from(schema.competitorIdentities)
          .where(
            and(
              eq(schema.competitorIdentities.workspaceId, workspace.id),
              inArray(schema.competitorIdentities.slug, rowSlugs),
            ),
          )
      : [];
  const linkable = new Set(
    present.map((r) => r.slug).filter((s): s is string => s !== null),
  );

  const etag = `"${await contentHash([
    `name:${workspace.name}`,
    `logo:${workspace.logo}`,
    `links:${competitorLinks}`,
    `hash:${record.hash}`,
    `linkable:${[...linkable].sort().join(',')}`,
  ])}"`;
  const cached = notModified(req, etag);
  if (cached) return cached;

  const html = renderAsPublishedRankingHtml(
    workspaceSlug,
    workspace.name,
    record,
    linkable,
    { competitorLinks, logoUrl: workspace.logo },
  );
  return htmlResponse(html, etag, publishedCacheTag(workspace.id));
}

/** `/p/{ws}/competitor/{ref}` — a recurring competitor's timeline across every
 *  series they entered (#212/#217). `ref` is the vanity slug (or, for
 *  back-compat, a raw identity UUID). Gated on the workspace having the
 *  `competitor-identity` feature, so it's invisible where it isn't enabled. */
async function careerArc(
  req: NextRequest,
  workspaceSlug: string,
  ref: string,
): Promise<Response> {
  const workspace = await getWorkspaceBySlug(workspaceSlug);
  if (!workspace) return NOT_FOUND;
  if (!workspace.features.includes('competitor-identity')) return NOT_FOUND;

  const identityId = await findIdentityIdByRef(workspace.id, ref);
  if (!identityId) return NOT_FOUND;
  const identity = await getCareerArc(workspace.id, identityId);
  if (!identity) return NOT_FOUND;
  // The arc only carries published series and as-published rankings; a
  // competitor with nothing public isn't public — don't reveal them by name
  // (matches the index dropping them). A ranking-only sailor IS public: the
  // association already published that ranking.
  if (identity.entries.length === 0 && identity.rankingEntries.length === 0) {
    return NOT_FOUND;
  }

  // ETag over the arc's content so a rename, split, a new linked series, a
  // re-score (which changes a rank), or (un)publishing a contributing series
  // (which changes a deep-link) busts the cache, while a repeat view
  // revalidates without re-rendering.
  const etag = `"${await contentHash([
    `name:${workspace.name}`,
    `logo:${workspace.logo}`,
    `label:${identity.label}`,
    ...identity.entries.map(
      (e) =>
        `${e.competitorId}:${e.seriesName}:${e.year}:${e.sailNumber}:${e.rank}/${e.fleetSize}:${e.publishedPath ?? ''}:${e.role}:${e.sailedWith}`,
    ),
    ...identity.rankingEntries.map(
      (r) => `ranking:${r.rankingId}:${r.rankLabel}:${r.rankedCount}:${r.name}`,
    ),
  ])}"`;
  const cached = notModified(req, etag);
  if (cached) return cached;

  const html = renderCareerArcHtml(
    workspaceSlug,
    workspace.name,
    identity,
    workspace.logo,
  );
  return htmlResponse(html, etag, publishedCacheTag(workspace.id), LIVE_CDN_CACHE_CONTROL);
}

/** `/p/{ws}/competitors` — the browsable, searchable index of every recurring
 *  competitor in the workspace (#217). Same gate as the timeline; 404s when the
 *  workspace has no competitors so the page never reveals an empty roster. */
async function competitorIndex(
  req: NextRequest,
  workspaceSlug: string,
): Promise<Response> {
  const workspace = await getWorkspaceBySlug(workspaceSlug);
  if (!workspace) return NOT_FOUND;
  if (!workspace.features.includes('competitor-identity')) return NOT_FOUND;

  // Published = public: the index reflects only series with a live
  // publication, and only the competitors and sail numbers they were
  // published with, so an unpublished series never contributes a row, sail
  // number, or year, nor an edit since the last publish. As-published rankings (#309) count alongside: each
  // identity's ranked seasons extend its span and add a rankings count.
  const rankingRows = await getDb()
    .select({
      season: schema.asPublishedRankings.season,
      table: schema.asPublishedRankings.table,
    })
    .from(schema.asPublishedRankings)
    .where(eq(schema.asPublishedRankings.workspaceId, workspace.id));
  const rankingSeasonsBySlug = new Map<string, number[]>();
  for (const r of rankingRows) {
    for (const row of r.table.rows) {
      if (!row.identity) continue;
      const seasons = rankingSeasonsBySlug.get(row.identity) ?? [];
      seasons.push(r.season);
      rankingSeasonsBySlug.set(row.identity, seasons);
    }
  }
  const competitors = toCompetitorIndexEntries(
    await listPublicIdentityArcs(workspace.id),
    await listPublishedSeriesIds(workspace.id),
    rankingSeasonsBySlug,
  );
  if (competitors.length === 0) return NOT_FOUND;

  // ETag over each row's identity (slug, name, sails, year span, counts) so a
  // rename, split, a newly linked series, or a new ranking busts the index.
  const etag = `"${await contentHash([
    `name:${workspace.name}`,
    `logo:${workspace.logo}`,
    ...competitors.map(
      (c) =>
        `${c.slug}:${c.name}:${c.sailNumbers.join(',')}:${c.firstYear}-${c.lastYear}:${c.seriesCount}:${c.rankingCount}`,
    ),
  ])}"`;
  const cached = notModified(req, etag);
  if (cached) return cached;

  const html = renderCompetitorIndexHtml(
    workspaceSlug,
    workspace.name,
    competitors,
    workspace.logo,
  );
  return htmlResponse(html, etag, publishedCacheTag(workspace.id), LIVE_CDN_CACHE_CONTROL);
}

/** `/p/{ws}/{series}` — the fleet listing for a slug. A slug is a shared
 *  namespace, so this unions the fleet pages of every series publishing into it
 *  (sub-headed per series when there's more than one). */
async function seriesIndex(
  req: NextRequest,
  workspaceSlug: string,
  seriesSlug: string,
): Promise<Response> {
  const workspace = await getWorkspaceBySlug(workspaceSlug);
  if (!workspace) return NOT_FOUND;

  const [folderMeta, group, seasonRows, categories] = await Promise.all([
    getPublishedFolderMeta(workspace.id),
    getPublishedGroupByWorkspaceSlug(workspace.id, seriesSlug),
    readPublishedSeasonTreeRows(workspace.id),
    listPublishedCategories(workspace.id),
  ]);
  if (group.length === 0) {
    // No published slug of this name: the segment may name a season whose
    // events publish under their own folders (ADR-011).
    return seasonIndex(
      req,
      workspace,
      workspaceSlug,
      seriesSlug,
      folderMeta,
      seasonRows,
    );
  }

  // The listing's pages change only when a contributor re-publishes, so the
  // members' content hashes cover them. The rest is read live: the workspace
  // name and logo the hero shows, each contributor's series name, and the
  // season tree and folder labels the cascade renders.
  const seasonTree = assemblePublishedSeasonTree(seasonRows, folderMeta);
  const folderLabels = interiorFolderLabels(folderMeta, seriesSlug);
  const categoryLink = positionCategoryLink({
    workspaceSlug,
    categories,
    members: group,
    seasonLabels: seasonTree.seasons.map((s) => s.label),
  });
  const etag = `"${await contentHash([
    `name:${workspace.name}`,
    `logo:${workspace.logo}`,
    ...group.map((p) => `${p.contentHash}:${p.seriesName ?? ''}`),
    ...seasonTreeEtag(seasonTree),
    ...[...folderLabels].map(([s, l]) => `flabel:${s}:${l}`),
    categoryLinkEtag(categoryLink),
  ])}"`;
  const cached = notModified(req, etag);
  if (cached) return cached;

  const groups: SeriesIndexGroup[] = group.map((p) => ({
    seriesName: p.seriesName ?? seriesSlug,
    pages: p.pages.map((pg) => ({
      fleetName: pg.fleetName,
      ...(pg.subSeriesName ? { subSeriesName: pg.subSeriesName } : {}),
      ...(pg.isPrizes ? { isPrizes: true } : {}),
      ...(pg.isEntryList ? { isEntryList: true } : {}),
      ...(pg.isAuxiliary ? { isAuxiliary: true } : {}),
      ...(pg.isNamedPage ? { isNamedPage: true } : {}),
      ...(pg.isRaceResults ? { isRaceResults: true } : {}),
      subPath: pg.subPath,
    })),
  }));
  // A slug that IS a season titles as the season, even with one contributor
  // so far — "2026", never the first series' name.
  const seasonForSlug = seasonTree.seasons.find(
    (s) => s.segment === seriesSlug,
  );
  const title =
    seasonForSlug?.label ??
    (groups.length === 1 ? groups[0].seriesName : humanizeSlug(seriesSlug));
  const nav = renderTreeNav(
    {
      workspaceSlug,
      seasonTree,
      currentSlug: seriesSlug,
      pages: groups.flatMap((g) => {
        const single = g.pages.filter((pg) => !isAuxiliaryPage(pg)).length === 1;
        return g.pages.map((pg) => ({
          ...pg,
          ownerName: g.seriesName,
          ownerSingle: single,
        }));
      }),
      soleContributor: group.length === 1,
      folderLabels,
      ...(categoryLink ? { categoryLink } : {}),
    },
    'block',
  );
  const html = renderSeriesIndexHtml(
    workspaceSlug,
    workspace.name,
    seriesSlug,
    title,
    groups,
    workspace.logo,
    nav,
    seasonForSlug ? `/p/${workspaceSlug}/${seriesSlug}/index.json` : '',
  );
  return htmlResponse(html, etag, publishedCacheTag(workspace.id));
}

/** `/p/{ws}/{series}/{subPath}` — a single fleet's results HTML. The fleet may
 *  belong to any series publishing into the slug; we read the owning
 *  publication's blob. */
async function fleetPage(
  req: NextRequest,
  workspaceSlug: string,
  seriesSlug: string,
  subPath: string,
): Promise<Response> {
  const workspace = await getWorkspaceBySlug(workspaceSlug);
  if (!workspace) return NOT_FOUND;

  // The navigation cascade (ADR-011) draws on the whole slug group, the
  // workspace's season tree, and any folder-label overrides, so all three are
  // needed either way — issued together rather than one after the other.
  const [group, folderMeta, seasonRows, categories] = await Promise.all([
    getPublishedGroupByWorkspaceSlug(workspace.id, seriesSlug),
    getPublishedFolderMeta(workspace.id),
    readPublishedSeasonTreeRows(workspace.id),
    listPublishedCategories(workspace.id),
  ]);
  // The publication's data file (ADR-012): `{dataSubPath}` under the slug
  // serves the stored public export — the sanitized series data the pages
  // were rendered from, pinned at publish time. No nav is injected, so the
  // publication's own content hash is the whole ETag. Served with an open
  // CORS header: the data file is the portability surface, and third-party
  // pages and scripts are welcome to read it cross-origin.
  const dataOwner = group.find(
    (p) => p.dataSubPath === subPath && p.dataBlobUrl,
  );
  if (dataOwner) {
    // Its own 304 check, not `notModified`: that one answers for the HTML
    // pages, whose served ETag carries the sponsor revision. The data file
    // gets no footer, so its ETag is the publication's content hash and
    // nothing else.
    const etag = `"${dataOwner.contentHash}"`;
    const cached = jsonNotModified(req, etag);
    if (cached) return cached;
    const json = await readPublishedHtml(dataOwner.dataBlobUrl!);
    if (json === null) return NOT_FOUND;
    return jsonResponse(json, etag, publishedCacheTag(workspace.id));
  }

  const owner = group.find((p) => p.pages.some((pg) => pg.subPath === subPath));
  const page = owner?.pages.find((pg) => pg.subPath === subPath);
  if (!owner || !page) {
    return folderIndex(
      req,
      workspace,
      workspaceSlug,
      seriesSlug,
      subPath,
      group,
      folderMeta,
      seasonRows,
      categories,
    );
  }

  const seasonTree = assemblePublishedSeasonTree(seasonRows, folderMeta);
  const folderLabels = interiorFolderLabels(folderMeta, seriesSlug);
  const currentFolder = folderSegmentOf(subPath) ?? undefined;
  const categoryLink = positionCategoryLink({
    workspaceSlug,
    categories,
    members: group,
    ...(currentFolder !== undefined ? { currentFolder } : { currentSubPath: subPath }),
    seasonLabels: seasonTree.seasons.map((s) => s.label),
  });
  // The page itself is the stored blob; the injected nav also labels pages
  // by their contributing series' names.
  const etag = `"${await contentHash([
    ...group.map((p) => `${p.contentHash}:${p.seriesName ?? ''}`),
    ...seasonTreeEtag(seasonTree),
    ...[...folderLabels].map(([s, l]) => `flabel:${s}:${l}`),
    categoryLinkEtag(categoryLink),
  ])}"`;
  const cached = notModified(req, etag);
  if (cached) return cached;

  const html = await readPublishedHtml(page.blobUrl);
  if (html === null) return NOT_FOUND;
  // The cascade is injected at serve time so the stored blob stays exactly
  // the published artifact (parity with the download and FTP outputs).
  const nav = renderTreeNav(
    {
      workspaceSlug,
      seasonTree,
      currentSlug: seriesSlug,
      pages: groupTreePages(group),
      soleContributor: group.length === 1,
      currentFolder,
      currentSubPath: subPath,
      folderLabels,
      ...(categoryLink ? { categoryLink } : {}),
    },
    'float',
  );
  return htmlResponse(nav ? injectAfterBodyTag(html, nav) : html, etag, publishedCacheTag(workspace.id));
}

/** The season tree's contribution to a page ETag: any season, current-flag,
 *  or folder-label change must bust the cascade's cached render. */
function seasonTreeEtag(tree: SeasonNavTree): string[] {
  return [
    ...tree.seasons.map(
      (s) =>
        `season:${s.label}:${s.current}:${s.folders
          .map((f) => `${f.slug}~${f.label}`)
          .join('|')}`,
    ),
    ...tree.undated.map((f) => `undated:${f.slug}~${f.label}`),
  ];
}

/** `/p/{ws}/{season}` for a season with no same-named published slug
 *  (ADR-011): the live-workspace shape, where each event publishes under its
 *  own folder and the season is their grouping. Reached as the fall-through
 *  when the segment matches no slug; 404 when it names no season either. */
async function seasonIndex(
  req: NextRequest,
  workspace: {
    id: string;
    name: string;
    logo: string;
    features: OrgMetadata['enabledFeatures'];
  },
  workspaceSlug: string,
  segment: string,
  folderMeta: Map<string, { label: string | null; season: string | null }>,
  seasonRows: PublishedSeasonTreeRows,
): Promise<Response> {
  const seasonTree = assemblePublishedSeasonTree(seasonRows, folderMeta);
  const season = seasonTree.seasons.find((s) => s.segment === segment);
  if (!season || season.folders.length === 0) return NOT_FOUND;

  const etag = `"${await contentHash([
    `name:${workspace.name}`,
    `logo:${workspace.logo}`,
    `seasonindex:${season.label}`,
    ...seasonTreeEtag(seasonTree),
  ])}"`;
  const cached = notModified(req, etag);
  if (cached) return cached;

  const nav = renderTreeNav(
    {
      workspaceSlug,
      seasonTree,
      currentSeason: season.label,
      pages: [],
      soleContributor: true,
    },
    'block',
  );
  const html = renderSeasonIndexHtml({
    workspaceSlug,
    workspaceName: workspace.name,
    season: season.label,
    folders: season.folders,
    logoUrl: workspace.logo,
    nav,
    indexJsonHref: `/p/${workspaceSlug}/${segment}/index.json`,
  });
  return htmlResponse(html, etag, publishedCacheTag(workspace.id));
}

/** The slug group's pages flattened into tree pages, each carrying its
 *  contributing series' name so labels can tell same-named pages apart. */
function groupTreePages(group: PublishedGroupMember[]): TreePage[] {
  return group.flatMap((c) => {
    const single = c.pages.filter((pg) => !isAuxiliaryPage(pg)).length === 1;
    return c.pages.map((pg) => ({
      fleetName: pg.fleetName,
      ...(pg.subSeriesName ? { subSeriesName: pg.subSeriesName } : {}),
      ...(pg.isPrizes ? { isPrizes: true } : {}),
      ...(pg.isEntryList ? { isEntryList: true } : {}),
      ...(pg.isAuxiliary ? { isAuxiliary: true } : {}),
      ...(pg.isNamedPage ? { isNamedPage: true } : {}),
      ...(pg.isRaceResults ? { isRaceResults: true } : {}),
      subPath: pg.subPath,
      ownerName: c.seriesName,
      ownerSingle: single,
    }));
  });
}

/** `/p/{ws}/{slug}/{folder}` — an interior folder of the publication tree
 *  (ADR-011): the event or sub-series every two-segment page URL names but
 *  which previously resolved to nothing. Reached as the fall-through when the
 *  sub-path matches no page exactly; 404 when it names no folder either. */
async function folderIndex(
  req: NextRequest,
  workspace: {
    id: string;
    name: string;
    logo: string;
    features: OrgMetadata['enabledFeatures'];
  },
  workspaceSlug: string,
  seriesSlug: string,
  subPath: string,
  group: PublishedGroupMember[],
  folderMeta: Map<string, { label: string | null; season: string | null }>,
  seasonRows: PublishedSeasonTreeRows,
  categories: PublishedCategory[],
): Promise<Response> {
  // Folders are single segments; a two-segment miss is just a missing page.
  if (subPath.includes('/') || group.length === 0) return NOT_FOUND;

  const folderLabels = interiorFolderLabels(folderMeta, seriesSlug);
  const pages = groupTreePages(group);
  const folder = slugFolders(pages, folderLabels).find(
    (f) => f.segment === subPath,
  );
  if (!folder) return NOT_FOUND;

  // Same freshness basis as the series index: the folder's contents only
  // change when a contributor re-publishes; the cascade adds the season
  // tree and label overrides.
  const seasonTree = assemblePublishedSeasonTree(seasonRows, folderMeta);
  const categoryLink = positionCategoryLink({
    workspaceSlug,
    categories,
    members: group,
    currentFolder: subPath,
    seasonLabels: seasonTree.seasons.map((s) => s.label),
  });
  const etag = `"${await contentHash([
    `name:${workspace.name}`,
    `logo:${workspace.logo}`,
    `folder:${subPath}`,
    ...group.map((p) => `${p.contentHash}:${p.seriesName ?? ''}`),
    ...seasonTreeEtag(seasonTree),
    ...[...folderLabels].map(([s, l]) => `flabel:${s}:${l}`),
    categoryLinkEtag(categoryLink),
  ])}"`;
  const cached = notModified(req, etag);
  if (cached) return cached;

  // Like the series index: a slug that IS a season is titled by the season,
  // never a lone contributor's name.
  const seasonForSlug = seasonTree.seasons.find(
    (s) => s.segment === seriesSlug,
  );
  const slugTitle =
    seasonForSlug?.label ??
    (group.length === 1
      ? (group[0].seriesName ?? humanizeSlug(seriesSlug))
      : humanizeSlug(seriesSlug));
  const nav = renderTreeNav(
    {
      workspaceSlug,
      seasonTree,
      currentSlug: seriesSlug,
      pages,
      soleContributor: group.length === 1,
      currentFolder: subPath,
      folderLabels,
      ...(categoryLink ? { categoryLink } : {}),
    },
    'block',
  );
  const html = renderFolderIndexHtml({
    workspaceSlug,
    slug: seriesSlug,
    folder,
    pages: pagesInFolder(pages, subPath),
    soleContributor: group.length === 1,
    slugTitle,
    logoUrl: workspace.logo,
    nav,
  });
  return htmlResponse(html, etag, publishedCacheTag(workspace.id));
}
