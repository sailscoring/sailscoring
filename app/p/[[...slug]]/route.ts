import type { NextRequest } from 'next/server';

import { readPublishedHtml } from '@/lib/blob-storage';
import { repeatedLogoStyle } from '@/lib/header-logos';
import { escapeHtml } from '@/lib/html';
import { renderCareerArcHtml } from '@/lib/career-arc-render';
import { instanceTimeZone } from '@/lib/instance-time-zone';
import { renderCompetitorIndexHtml } from '@/lib/published-competitor-index';
import { DIRECTORY_CACHE_TAG, publishedCacheTag } from '@/lib/published-cache';
import { renderDirectoryMap } from '@/lib/directory-map';
import {
  directoryJson,
  PUBLIC_DIRECTORY_VERSION,
  renderDirectoryHtml,
} from '@/lib/published-directory';
import { PUBLIC_SHELL_REVISION } from '@/lib/published-shell';
import { renderSponsorFooterHtml, SPONSORS_REVISION } from '@/lib/sponsors';
import { completeJsonLd, STRUCTURED_DATA_REVISION } from '@/lib/structured-data';
import { contentHash, humanizeSlug } from '@/lib/publishing';
import {
  renderAsPublishedRankingHtml,
  renderRankingHtml,
} from '@/lib/ranking-render';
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
  injectBeforeHeadEnd,
  interiorFolderLabels,
  pagesInFolder,
  renderFolderIndexHtml,
  renderSeasonIndexHtml,
  renderTreeNav,
  slugFolders,
  type SeasonNavTree,
  type TreeNavPosition,
  type TreePage,
} from '@/lib/published-tree';
import {
  frameEtag,
  frameQuery,
  frameViewOf,
  renderFrameView,
} from '@/lib/published-frame';
import { indexNowKey, keyFileName } from '@/lib/indexnow';
import { assemblePublishedSeasonTree } from '@/lib/published-season-tree';
import { buildPublicIndex, PUBLIC_INDEX_VERSION } from '@/lib/published-index-json';
import {
  renderSitemapIndex,
  renderUrlset,
  sitemapIndexEntries,
  workspaceSitemapEntries,
} from '@/lib/published-sitemap';
import {
  CATEGORY_SEGMENT,
  categoryPagePath,
  positionCategoryLink,
  renderCategoryIndexHtml,
  resolveCategorySegment,
  type CategoryLink,
} from '@/lib/published-category';
import {
  listingFromJson,
  seasonRowsFromJson,
  type SiteCompetitorIndex,
  type SiteGroup,
  type SiteIndexRows,
  type SiteListing,
  type SiteNav,
  type SiteRanking,
} from '@/lib/public-site/format';
import { workspaceSitemapInput } from '@/lib/public-site/sitemap';
import {
  readDirectorySnapshot,
  readNamed,
  readTimeline,
  readWorkspaceNav,
  type NavRead,
} from '@/lib/public-site/read';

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
// The CDN keeps a page for a day. Freshness comes from the purge, not the
// lifetime: every write that changes what these pages show rebuilds the
// public site snapshot and then deletes the workspace's tag (publishing,
// seasons, series names and placement, the logo, features, rankings, who a
// competitor is); a write made from a terminal rebuilds the snapshot and
// prints the `public-cache:purge:prod` command to run. So the guarantee above
// survives: browser asks, CDN has been emptied, origin regenerates. A writer
// that misses its refresh leaves pages stale until the daily rebuild. A
// deploy empties the CDN, so a renderer change never waits for it. No
// stale-while-revalidate: it would serve a purged page's old copy once more.
//
// A miss reads the snapshot from storage, never Postgres (#792), so a crawler
// walking an archive one page at a time costs no database time at all. The
// ranking ladder and the competitor timeline and index are computed when the
// snapshot is rebuilt, from what was published, so a race-day save that
// isn't published leaves them as they are.
const CDN_CACHE_CONTROL = 'public, s-maxage=86400';

/** The served ETag for an HTML page: the caller's content-derived tag plus the
 *  sponsor revision. The burgee footer is injected into every page this route
 *  serves and is therefore part of what a caller has cached — without folding
 *  it in, a sponsorship that starts or lapses would never reach a browser
 *  holding a revalidatable copy of a publication that hasn't otherwise
 *  changed, and "always current" is the whole point of that surface. The
 *  page shell's and the structured data's are folded in for the same reason:
 *  a crawler told "not modified" never sees what they added. The frame
 *  view, which is another page at the same path, has a tag of its own. */
function pageEtag(req: NextRequest, contentEtag: string): string {
  const frame = frameEtag(frameViewOf(req.nextUrl.searchParams));
  return `"${contentEtag.replaceAll('"', '')}+s${SPONSORS_REVISION}+p${PUBLIC_SHELL_REVISION}+d${STRUCTURED_DATA_REVISION}${frame}"`;
}

/** 304 when the caller's `If-None-Match` already has this version, else null.
 *  Checked before rendering/reading so an unchanged page costs nothing.
 *  Takes the *content* ETag and compares what `htmlResponse` would serve, so
 *  the two can never drift apart. */
function notModified(req: NextRequest, contentEtag: string): Response | null {
  const etag = pageEtag(req, contentEtag);
  if (req.headers.get('if-none-match') !== etag) return null;
  return new Response(null, {
    status: 304,
    headers: { etag, 'cache-control': CACHE_CONTROL },
  });
}

/**
 * An HTML page, with the sponsor footer and a self-canonical link added (the
 * canonical since #794). The canonical names the page at the public origin,
 * so a copy reached through another host, or with a query string, credits
 * the one address search engines should keep. It is added here rather than
 * stored: the stored results page stays exactly what was published, and the
 * download and FTP copies of it, which live elsewhere, carry none. The page's
 * structured data is completed here for the same reason; `workspace` is the
 * publisher a results page is credited to, and whose logo a frame view may
 * leave out of it. A page published before the renderer hid a repeated logo
 * on phones is given the style that does.
 *
 * With `?embed=1` the page is served as its frame view, for a club's own
 * website to show (`lib/published-frame.ts`). The CDN keys its copies by the
 * query too, and the purge is by tag, so it drops both.
 */
function htmlResponse(
  req: NextRequest,
  html: string,
  contentEtag: string,
  cacheTag: string,
  cdnCacheControl: string = CDN_CACHE_CONTROL,
  workspace?: { slug: string; name: string; logo: string },
): Response {
  const pageUrl = publicOrigin(req) + req.nextUrl.pathname;
  const canonical = `<link rel="canonical" href="${escapeHtml(pageUrl)}">\n`;
  const served = { origin: publicOrigin(req), pathname: req.nextUrl.pathname, workspace };
  const page = injectBeforeBodyEnd(
    injectBeforeHeadEnd(completeJsonLd(html, served), canonical + repeatedLogoStyle(html)),
    renderSponsorFooterHtml(),
  );
  const frameView = frameViewOf(req.nextUrl.searchParams);
  return new Response(frameView ? renderFrameView(page, pageUrl, frameView, workspace?.logo) : page, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': CACHE_CONTROL,
      'Vercel-CDN-Cache-Control': cdnCacheControl,
      'Vercel-Cache-Tag': cacheTag,
      etag: pageEtag(req, contentEtag),
    },
  });
}

/** The navigation cascade, which a frame view goes without: the page it is
 *  shown in has navigation of its own. */
function treeNav(
  req: NextRequest,
  position: TreeNavPosition,
  variant: 'float' | 'block',
): string {
  return frameViewOf(req.nextUrl.searchParams) ? '' : renderTreeNav(position, variant);
}

/** A permanent redirect to another `/p` page. One asked for as a frame view
 *  is sent on to the frame view, so a club's framed page can move. */
function movedTo(req: NextRequest, path: string): Response {
  const query = frameQuery(frameViewOf(req.nextUrl.searchParams));
  return new Response(null, {
    status: 301,
    headers: { location: `${path}${query}`, 'cache-control': 'public, max-age=3600' },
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

/** A sitemap (#794). Cached like the pages, revalidated by ETag. */
function xmlResponse(xml: string, etag: string, cacheTag: string): Response {
  return new Response(xml, {
    status: 200,
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': CACHE_CONTROL,
      'Vercel-CDN-Cache-Control': CDN_CACHE_CONTROL,
      'Vercel-Cache-Tag': cacheTag,
      etag,
    },
  });
}

/**
 * The origin absolute URLs are built on: the configured public origin when
 * there is one, so a page reached through another host (a deployment URL)
 * still names the one address search engines should keep; the request's own
 * origin otherwise (local dev, tests).
 */
function publicOrigin(req: NextRequest): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/+$/, '') || req.nextUrl.origin;
}

/**
 * Public, unauthenticated results pages and listings (ADR-008 Phase 9/10, the
 * bilge replacement — #153, #162). Path shapes:
 *
 *   /p                          → the directory of club workspaces (#670)
 *   /p/index.json               → the same, as JSON
 *   /p/{ws}                     → workspace index: every published series
 *   /p/{ws}/{series}            → series index: that publication's fleet pages
 *   /p/{ws}/{series}/{subPath}  → a fleet's standings HTML (`standings` or `kebab(fleet)`;
 *                                 sub-series pages add a block segment, `{block}/{fleet}`)
 *   /p/{ws}/-/{category}        → a category's events across every season
 *   /p/{ws}/index.json          → the workspace's publications as JSON (#669)
 *   /p/{ws}/{season}/index.json → the same, narrowed to one season
 *   /p/sitemap.xml              → sitemap index: each listed workspace's sitemap (#794)
 *   /p/{ws}/sitemap.xml         → every page of the workspace open to search
 *   /p/{key}.txt                → the IndexNow key, where one is set
 *
 * Any of the HTML pages takes `?embed=1`, the frame view of it for a club's
 * own website (`lib/published-frame.ts`).
 *
 * Everything here is read from the public site snapshot (`lib/public-site`),
 * never from Postgres (#792): a workspace's nav object and the content
 * objects it names, plus the stored page for a results page. The listings and
 * the navigation cascade are rendered from them on each request, so a
 * renderer change shows at the next deploy; the stored page stays exactly the
 * published artifact. Each re-publish writes a fresh content-addressed page
 * (see `publishedBlobKey`) and rebuilds the snapshot to point at it, so there
 * is no overwrite-propagation lag. `proxy.ts` excludes `/p/` from the login
 * gate.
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
    const read = await readWorkspaceNav(segments[0]);
    const to = read?.nav.redirects[segments.slice(1).join('/')];
    if (to) return movedTo(req, `/p/${segments[0]}/${to}`);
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
  if (segments.length === 1 && segments[0] === 'sitemap.xml') {
    return sitemapIndex(req);
  }
  // The key that says addresses sent to IndexNow come from this site.
  const key = indexNowKey();
  if (key && segments.length === 1 && segments[0] === keyFileName(key)) {
    return new Response(key, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  if (segments.length > 4) return NOT_FOUND;

  const read = await readWorkspaceNav(segments[0]);
  if (!read) return NOT_FOUND;
  const workspaceSlug = segments[0];

  // No published slug or page sub-path can contain a dot, so neither the
  // sitemap nor `index.json` ever shadows a page.
  if (segments.length === 2 && segments[1] === 'sitemap.xml') {
    return workspaceSitemap(req, read);
  }

  // The machine-readable indexes (#669).
  if (segments.at(-1) === 'index.json') {
    if (segments.length === 2) return indexJson(req, read, workspaceSlug);
    if (segments.length === 3) return indexJson(req, read, workspaceSlug, segments[1]);
    return NOT_FOUND;
  }

  if (segments.length === 1) return workspaceIndex(req, read, workspaceSlug);
  // `/p/{ws}/competitors` — the public competitor index (#217). Checked before
  // the length-2 series branch so the reserved word wins over a same-named slug.
  if (segments.length === 2 && segments[1] === 'competitors') {
    return competitorIndex(req, read, workspaceSlug);
  }
  // `/p/{ws}/rankings` — the public ranking index; reserved like
  // `competitors`, so it wins over a same-named series slug.
  if (segments.length === 2 && segments[1] === 'rankings') {
    return rankingIndex(req, read, workspaceSlug);
  }
  // `/p/{ws}/competitor/{identityId}` — the public competitor timeline (#212).
  if (segments.length === 3 && segments[1] === 'competitor') {
    return careerArc(req, read, workspaceSlug, segments[2]);
  }
  // `/p/{ws}/ranking/{slug}` — a public cross-series ladder (#209).
  if (segments.length === 3 && segments[1] === 'ranking') {
    return rankingPage(req, read, workspaceSlug, segments[2]);
  }
  // `/p/{ws}/-/{category}` — a category's page. No published slug can be
  // `-`, so the reserved segment never shadows a season or a folder.
  if (segments.length === 3 && segments[1] === CATEGORY_SEGMENT) {
    return categoryPage(req, read, workspaceSlug, segments[2]);
  }
  if (segments.length === 2) return seriesIndex(req, read, workspaceSlug, segments[1]);
  // Page sub-paths are one segment per fleet page, two for a sub-series page
  // (`{kebab(block)}/{fleet}`); the stored subPath carries the slash.
  return fleetPage(req, read, workspaceSlug, segments[1], segments.slice(2).join('/'));
}

/**
 * A page's content ETag. The nav's own ETag changes whenever anything in the
 * workspace's snapshot does — the nav names every other object by hash — so
 * it is a sound basis for every page of the workspace, as broad as the CDN
 * purge that drops them all together. `parts` tell apart pages that share a
 * nav, for any cache that keys on the ETag alone.
 */
function siteEtag(read: NavRead, ...parts: string[]): Promise<string> {
  return contentHash([`site:${read.etag}`, ...parts]).then((h) => `"${h}"`);
}

/** The season tree the cascade and listings render, from the nav. */
function seasonTreeOf(nav: SiteNav): SeasonNavTree {
  return assemblePublishedSeasonTree(seasonRowsFromJson(nav.seasonRows), folderMetaOf(nav));
}

function folderMetaOf(nav: SiteNav): Map<string, { label: string | null; season: string | null }> {
  return new Map(nav.folderMeta);
}

/** The season a published slug is filed in, or undefined when it has none. */
function seasonLabelOf(tree: SeasonNavTree, slug: string): string | undefined {
  return tree.seasons.find((s) => s.folders.some((f) => f.slug === slug))?.label;
}

/** `/p/{ws}` — the public workspace listing. */
async function workspaceIndex(
  req: NextRequest,
  read: NavRead,
  workspaceSlug: string,
): Promise<Response> {
  const { nav } = read;
  const { workspace } = nav;
  // Don't reveal that a workspace exists if it has published nothing.
  if (!nav.listing) return NOT_FOUND;

  const etag = await siteEtag(read, 'workspace');
  const cached = notModified(req, etag);
  if (cached) return cached;

  const listing = await readNamed<SiteListing>(nav, nav.listing);
  if (!listing) return NOT_FOUND;
  // The explicitly-current season opens by default (ADR-011).
  const currentSeason = seasonTreeOf(nav).seasons.find((s) => s.current)?.label;
  // The competitor index and ranking index each get one forward link when
  // their feature is on and there is something to land on — the series
  // results stay the page's focus.
  const html = renderWorkspaceIndexHtml(
    workspaceSlug,
    workspace.name,
    listingFromJson(listing),
    workspace.logo,
    {
      competitorsLink:
        workspace.features.includes('competitor-identity') && nav.competitorsLink,
      rankingsLink: workspace.features.includes('rankings') && nav.rankings.length > 0,
      currentSeason,
      folderMeta: folderMetaOf(nav),
      indexJsonHref: `/p/${workspaceSlug}/index.json`,
      categoryHrefs: new Map(
        nav.categories.map((c) => [c.name, categoryPagePath(workspaceSlug, c.slug)]),
      ),
      position: workspace.position,
      description: workspace.description,
    },
  );
  return htmlResponse(req, html, etag, publishedCacheTag(workspace.id));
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
  read: NavRead,
  workspaceSlug: string,
  segment: string,
): Promise<Response> {
  const { nav } = read;
  const { workspace } = nav;
  const resolved = resolveCategorySegment(nav.categories, segment);
  if (!resolved || !nav.listing) return NOT_FOUND;
  const { category } = resolved;
  if (resolved.former) return movedTo(req, categoryPagePath(workspaceSlug, category.slug));

  const etag = await siteEtag(read, `category:${category.id}`);
  const cached = notModified(req, etag);
  if (cached) return cached;

  const listing = await readNamed<SiteListing>(nav, nav.listing);
  if (!listing) return NOT_FOUND;
  const events = workspaceIndexEvents(
    workspaceSlug,
    listingFromJson(listing),
    folderMetaOf(nav),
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
  return htmlResponse(req, html, etag, publishedCacheTag(workspace.id));
}

/** `/p` — the public directory of club workspaces (#670). */
async function directory(req: NextRequest): Promise<Response> {
  const snapshot = await readDirectorySnapshot();
  if (!snapshot) return NOT_FOUND;
  const etag = `"${await contentHash([`v:${PUBLIC_DIRECTORY_VERSION}`, snapshot.hash])}"`;
  const cached = notModified(req, etag);
  if (cached) return cached;
  const map = await renderDirectoryMap(snapshot.directory.workspaces);
  return htmlResponse(req, renderDirectoryHtml(snapshot.directory, map), etag, DIRECTORY_CACHE_TAG);
}

/** `/p/index.json` — the directory as JSON (#670), each workspace linking
 *  its own `index.json`. */
async function directoryIndexJson(req: NextRequest): Promise<Response> {
  const snapshot = await readDirectorySnapshot();
  if (!snapshot) return NOT_FOUND;
  // The JSON carries absolute URLs and the instance's time zone, so both are
  // part of its version.
  const origin = req.nextUrl.origin;
  const etag = `"${await contentHash([
    `v:${PUBLIC_DIRECTORY_VERSION}`,
    snapshot.hash,
    `origin:${origin}`,
    `tz:${instanceTimeZone()}`,
  ])}"`;
  const cached = jsonNotModified(req, etag);
  if (cached) return cached;
  return jsonResponse(
    JSON.stringify(directoryJson(snapshot.directory, origin), null, 2),
    etag,
    DIRECTORY_CACHE_TAG,
  );
}

/** `/p/sitemap.xml` — names the sitemap of every workspace the directory
 *  lists. An unlisted workspace is left out, as it is from the directory. */
async function sitemapIndex(req: NextRequest): Promise<Response> {
  const snapshot = await readDirectorySnapshot();
  if (!snapshot) return NOT_FOUND;
  const origin = publicOrigin(req);
  const etag = `"${await contentHash(['sitemap', snapshot.hash, `origin:${origin}`])}"`;
  const cached = jsonNotModified(req, etag);
  if (cached) return cached;
  return xmlResponse(
    renderSitemapIndex(sitemapIndexEntries(origin, snapshot.directory.workspaces)),
    etag,
    DIRECTORY_CACHE_TAG,
  );
}

/** `/p/{ws}/sitemap.xml` — every page of the workspace open to search: not
 *  the competitor index or timelines. 404 when nothing is published. */
async function workspaceSitemap(
  req: NextRequest,
  read: NavRead,
): Promise<Response> {
  const { nav } = read;
  const { workspace } = nav;
  if (!nav.indexRows || !nav.listing) return NOT_FOUND;
  const origin = publicOrigin(req);
  const etag = `"${await contentHash([`site:${read.etag}`, 'sitemap', `origin:${origin}`])}"`;
  const cached = jsonNotModified(req, etag);
  if (cached) return cached;

  const [rows, listing] = await Promise.all([
    readNamed<SiteIndexRows>(nav, nav.indexRows),
    readNamed<SiteListing>(nav, nav.listing),
  ]);
  if (!rows || !listing) return NOT_FOUND;
  const entries = workspaceSitemapEntries(workspaceSitemapInput({ nav, rows, listing }, origin));
  return xmlResponse(renderUrlset(entries), etag, publishedCacheTag(workspace.id));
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
  read: NavRead,
  workspaceSlug: string,
  seasonSegment?: string,
): Promise<Response> {
  const { nav } = read;
  const { workspace } = nav;
  if (!nav.indexRows) return NOT_FOUND;
  const seasonTree = seasonTreeOf(nav);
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
    `site:${read.etag}`,
    `season:${season ?? ''}`,
  ])}"`;
  const cached = jsonNotModified(req, etag);
  if (cached) return cached;

  const rows = await readNamed<SiteIndexRows>(nav, nav.indexRows);
  if (!rows) return NOT_FOUND;
  const doc = buildPublicIndex({
    origin,
    workspace: { slug: workspaceSlug, name: workspace.name, logo: workspace.logo },
    seasonTree,
    folderMeta: folderMetaOf(nav),
    publications: rows,
    categories: nav.categories,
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
  read: NavRead,
  workspaceSlug: string,
): Promise<Response> {
  const { nav } = read;
  const { workspace } = nav;
  if (!workspace.features.includes('rankings')) return NOT_FOUND;
  const entries = nav.rankings.map((r) => ({ name: r.title, slug: r.slug }));
  if (entries.length === 0) return NOT_FOUND;

  const etag = await siteEtag(read, 'rankings');
  const cached = notModified(req, etag);
  if (cached) return cached;
  const html = renderRankingIndexHtml(
    workspaceSlug,
    workspace.name,
    entries,
    workspace.logo,
  );
  return htmlResponse(req, html, etag, publishedCacheTag(workspace.id));
}

/** `/p/{ws}/ranking/{slug}` — a public cross-series season ladder (#209), or
 *  a historical season ranking stored exactly as the association published
 *  it (#309). Gated on the workspace's `rankings` feature; a computed ladder
 *  is public only while its own toggle is on, and is computed over the
 *  config's published series only, from the placings each was published
 *  with, with the basis named in the footer. */
async function rankingPage(
  req: NextRequest,
  read: NavRead,
  workspaceSlug: string,
  rankingSlug: string,
): Promise<Response> {
  const { nav } = read;
  const { workspace } = nav;
  if (!workspace.features.includes('rankings')) return NOT_FOUND;
  // A computed ladder wins over an as-published record of the same slug:
  // the nav lists them in that order.
  const ref = nav.rankings.find((r) => r.slug === rankingSlug);
  if (!ref) return NOT_FOUND;

  const etag = await siteEtag(read, `ranking:${rankingSlug}`);
  const cached = notModified(req, etag);
  if (cached) return cached;

  const ranking = await readNamed<SiteRanking>(nav, ref);
  if (!ranking) return NOT_FOUND;
  const opts = {
    competitorLinks: workspace.features.includes('competitor-identity'),
    logoUrl: workspace.logo,
  };
  const html =
    ranking.kind === 'computed'
      ? renderRankingHtml(
          workspaceSlug,
          workspace.name,
          ranking.name,
          ranking.config,
          ranking.standings,
          opts,
        )
      : renderAsPublishedRankingHtml(
          workspaceSlug,
          workspace.name,
          ranking.record,
          new Set(ranking.linkable),
          opts,
        );
  return htmlResponse(req, html, etag, publishedCacheTag(workspace.id));
}

/** `/p/{ws}/competitor/{ref}` — a recurring competitor's timeline across every
 *  series they entered (#212/#217). `ref` is the vanity slug (or, for
 *  back-compat, a raw identity UUID). Gated on the workspace having the
 *  `competitor-identity` feature, so it's invisible where it isn't enabled.
 *  The arc only carries published series and as-published rankings; a
 *  competitor with nothing public isn't public, and 404s. */
async function careerArc(
  req: NextRequest,
  read: NavRead,
  workspaceSlug: string,
  ref: string,
): Promise<Response> {
  const { nav } = read;
  const { workspace } = nav;
  if (!workspace.features.includes('competitor-identity')) return NOT_FOUND;

  const timeline = await readTimeline(nav, ref);
  if (!timeline) return NOT_FOUND;
  const etag = await siteEtag(read, `competitor:${timeline.arc.id}`);
  const cached = notModified(req, etag);
  if (cached) return cached;

  const html = renderCareerArcHtml(
    workspaceSlug,
    workspace.name,
    timeline.arc,
    workspace.logo,
  );
  return htmlResponse(req, html, etag, publishedCacheTag(workspace.id));
}

/** `/p/{ws}/competitors` — the browsable, searchable index of every recurring
 *  competitor in the workspace (#217). Same gate as the timeline; 404s when the
 *  workspace has no competitors so the page never reveals an empty roster. */
async function competitorIndex(
  req: NextRequest,
  read: NavRead,
  workspaceSlug: string,
): Promise<Response> {
  const { nav } = read;
  const { workspace } = nav;
  if (!workspace.features.includes('competitor-identity')) return NOT_FOUND;
  if (!nav.competitorIndex) return NOT_FOUND;

  const etag = await siteEtag(read, 'competitors');
  const cached = notModified(req, etag);
  if (cached) return cached;

  const competitors = await readNamed<SiteCompetitorIndex>(nav, nav.competitorIndex);
  if (!competitors || competitors.length === 0) return NOT_FOUND;
  const html = renderCompetitorIndexHtml(
    workspaceSlug,
    workspace.name,
    competitors,
    workspace.logo,
  );
  return htmlResponse(req, html, etag, publishedCacheTag(workspace.id));
}

/** A slug group's members, or none when nothing is published at the slug. */
async function groupAt(nav: SiteNav, slug: string): Promise<SiteGroup> {
  const ref = nav.groups[slug];
  return ref ? ((await readNamed<SiteGroup>(nav, ref)) ?? []) : [];
}

/** `/p/{ws}/{series}` — the fleet listing for a slug. A slug is a shared
 *  namespace, so this unions the fleet pages of every series publishing into it
 *  (sub-headed per series when there's more than one). */
async function seriesIndex(
  req: NextRequest,
  read: NavRead,
  workspaceSlug: string,
  seriesSlug: string,
): Promise<Response> {
  const { nav } = read;
  const { workspace } = nav;
  if (!nav.groups[seriesSlug]) {
    // No published slug of this name: the segment may name a season whose
    // events publish under their own folders (ADR-011).
    return seasonIndex(req, read, workspaceSlug, seriesSlug);
  }

  const etag = await siteEtag(read, `slug:${seriesSlug}`);
  const cached = notModified(req, etag);
  if (cached) return cached;

  const group = await groupAt(nav, seriesSlug);
  if (group.length === 0) return NOT_FOUND;
  const seasonTree = seasonTreeOf(nav);
  const folderLabels = interiorFolderLabels(folderMetaOf(nav), seriesSlug);
  const categoryLink = positionCategoryLink({
    workspaceSlug,
    categories: nav.categories,
    members: group,
    seasonLabels: seasonTree.seasons.map((s) => s.label),
  });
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
  const cascade = treeNav(
    req,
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
    cascade,
    seasonForSlug ? `/p/${workspaceSlug}/${seriesSlug}/index.json` : '',
    seasonLabelOf(seasonTree, seriesSlug),
  );
  return htmlResponse(req, html, etag, publishedCacheTag(workspace.id));
}

/** `/p/{ws}/{series}/{subPath}` — a single fleet's results HTML. The fleet may
 *  belong to any series publishing into the slug; we read the owning
 *  publication's stored page. */
async function fleetPage(
  req: NextRequest,
  read: NavRead,
  workspaceSlug: string,
  seriesSlug: string,
  subPath: string,
): Promise<Response> {
  const { nav } = read;
  const { workspace } = nav;
  const group = await groupAt(nav, seriesSlug);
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
    return folderIndex(req, read, workspaceSlug, seriesSlug, subPath, group);
  }

  // The page itself is the stored blob; the injected nav also labels pages
  // by their contributing series' names.
  const etag = await siteEtag(read, `page:${seriesSlug}/${subPath}`);
  const cached = notModified(req, etag);
  if (cached) return cached;

  const html = await readPublishedHtml(page.blobUrl);
  if (html === null) return NOT_FOUND;
  const seasonTree = seasonTreeOf(nav);
  const folderLabels = interiorFolderLabels(folderMetaOf(nav), seriesSlug);
  const currentFolder = folderSegmentOf(subPath) ?? undefined;
  const categoryLink = positionCategoryLink({
    workspaceSlug,
    categories: nav.categories,
    members: group,
    ...(currentFolder !== undefined ? { currentFolder } : { currentSubPath: subPath }),
    seasonLabels: seasonTree.seasons.map((s) => s.label),
  });
  // The cascade is injected at serve time so the stored blob stays exactly
  // the published artifact (parity with the download and FTP outputs).
  const cascade = treeNav(
    req,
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
  return htmlResponse(req, cascade ? injectAfterBodyTag(html, cascade) : html, etag, publishedCacheTag(workspace.id), undefined, workspace);
}

/** `/p/{ws}/{season}` for a season with no same-named published slug
 *  (ADR-011): the live-workspace shape, where each event publishes under its
 *  own folder and the season is their grouping. Reached as the fall-through
 *  when the segment matches no slug; 404 when it names no season either. */
async function seasonIndex(
  req: NextRequest,
  read: NavRead,
  workspaceSlug: string,
  segment: string,
): Promise<Response> {
  const { nav } = read;
  const { workspace } = nav;
  const seasonTree = seasonTreeOf(nav);
  const season = seasonTree.seasons.find((s) => s.segment === segment);
  if (!season || season.folders.length === 0) return NOT_FOUND;

  const etag = await siteEtag(read, `season:${season.label}`);
  const cached = notModified(req, etag);
  if (cached) return cached;

  const cascade = treeNav(
    req,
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
    nav: cascade,
    indexJsonHref: `/p/${workspaceSlug}/${segment}/index.json`,
  });
  return htmlResponse(req, html, etag, publishedCacheTag(workspace.id));
}

/** The slug group's pages flattened into tree pages, each carrying its
 *  contributing series' name so labels can tell same-named pages apart. */
function groupTreePages(group: SiteGroup): TreePage[] {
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
  read: NavRead,
  workspaceSlug: string,
  seriesSlug: string,
  subPath: string,
  group: SiteGroup,
): Promise<Response> {
  const { nav } = read;
  const { workspace } = nav;
  // Folders are single segments; a two-segment miss is just a missing page.
  if (subPath.includes('/') || group.length === 0) return NOT_FOUND;

  const folderLabels = interiorFolderLabels(folderMetaOf(nav), seriesSlug);
  const pages = groupTreePages(group);
  const folder = slugFolders(pages, folderLabels).find(
    (f) => f.segment === subPath,
  );
  if (!folder) return NOT_FOUND;

  const etag = await siteEtag(read, `folder:${seriesSlug}/${subPath}`);
  const cached = notModified(req, etag);
  if (cached) return cached;

  const seasonTree = seasonTreeOf(nav);
  const categoryLink = positionCategoryLink({
    workspaceSlug,
    categories: nav.categories,
    members: group,
    currentFolder: subPath,
    seasonLabels: seasonTree.seasons.map((s) => s.label),
  });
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
  const cascade = treeNav(
    req,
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
    workspaceName: workspace.name,
    slug: seriesSlug,
    folder,
    pages: pagesInFolder(pages, subPath),
    soleContributor: group.length === 1,
    slugTitle,
    season: seasonLabelOf(seasonTree, seriesSlug),
    logoUrl: workspace.logo,
    nav: cascade,
  });
  return htmlResponse(req, html, etag, publishedCacheTag(workspace.id));
}
