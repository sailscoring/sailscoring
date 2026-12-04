import 'server-only';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';

import { getDb } from './db/client';
import * as schema from './db/schema';
import { listedInDirectory, parseOrgMetadata, type OrgMetadata } from './features';
import { purgePublishedCache } from './published-cache';
import type { PublishedPlacing } from './published-placings';
import { humanizeSlug, kebab } from './publishing';
import type { PublishedCategory } from './published-category';
import { publicationPath, seasonLikeSlug } from './published-tree';
import type { PublicationSummary, PublishedSeries, PublishedSeriesPage } from './types';

/**
 * Server-side data access for `published_series` (ADR-008 Phase 9/10, #153).
 *
 * A publication is identified by `(workspace_id, slug)` and is decoupled from
 * its series (`series_id` nullable — null = orphaned). `save` upserts by `id`,
 * which covers all three cases the handler drives: first publish (new id),
 * re-publish (the series' existing row), and orphan takeover (an orphaned
 * row's id, repointed to the new series). There is no concurrency column —
 * publish is the only writer.
 */

type PublishedRow = typeof schema.publishedSeries.$inferSelect;

function rowToPublished(row: PublishedRow): PublishedSeries {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    seriesId: row.seriesId,
    slug: row.slug,
    pages: row.pages,
    dataSubPath: row.dataSubPath,
    dataBlobUrl: row.dataBlobUrl,
    contentHash: row.contentHash,
    publishedAt: row.publishedAt.getTime(),
    publishedVersion: row.publishedVersion,
    summary: row.summary ?? null,
    apiView: row.apiView,
  };
}

/** The live publication for a series, or null if it has never been published. */
export async function getPublishedBySeries(
  seriesId: string,
): Promise<PublishedSeries | null> {
  const [row] = await getDb()
    .select()
    .from(schema.publishedSeries)
    .where(eq(schema.publishedSeries.seriesId, seriesId))
    .limit(1);
  return row ? rowToPublished(row) : null;
}

/** Map each given series id to the public path its publication lives at,
 *  omitting any that aren't published. Where a slug holds several publications
 *  the path descends past it to the event itself (see `publicationPath`), so a
 *  link lands on the event rather than on the season listing it. Two queries
 *  for a whole career arc — the publications, then how crowded their slugs
 *  are — so its timeline can deep-link every event with a public results page.
 *  Workspace-scoped. */
export async function getPublishedPathsBySeries(
  workspaceId: string,
  seriesIds: string[],
): Promise<Map<string, string>> {
  if (seriesIds.length === 0) return new Map();
  const rows = await getDb()
    .select({
      seriesId: schema.publishedSeries.seriesId,
      slug: schema.publishedSeries.slug,
      pages: schema.publishedSeries.pages,
    })
    .from(schema.publishedSeries)
    .where(
      and(
        eq(schema.publishedSeries.workspaceId, workspaceId),
        inArray(schema.publishedSeries.seriesId, seriesIds),
      ),
    );
  if (rows.length === 0) return new Map();

  // How many publications sit in each slug the arc touches. Counted rather
  // than inferred from `rows`: the other occupants are usually series this
  // sailor never entered, so the arc's own rows can't see the crowd.
  const slugs = [...new Set(rows.map((r) => r.slug))];
  const counts = await getDb()
    .select({
      slug: schema.publishedSeries.slug,
      n: sql<number>`count(*)::int`,
    })
    .from(schema.publishedSeries)
    .where(
      and(
        eq(schema.publishedSeries.workspaceId, workspaceId),
        inArray(schema.publishedSeries.slug, slugs),
      ),
    )
    .groupBy(schema.publishedSeries.slug);
  const occupants = new Map(counts.map((c) => [c.slug, c.n]));

  const map = new Map<string, string>();
  for (const r of rows) {
    if (!r.seriesId) continue;
    const shared = (occupants.get(r.slug) ?? 1) > 1;
    map.set(r.seriesId, publicationPath(r.slug, r.pages, shared));
  }
  return map;
}

/** Whether the workspace has anything published at all. `/p/{slug}` 404s
 *  until it does — the index refuses to reveal that a workspace exists — so
 *  workspace settings asks this before offering the public URL as a link. */
export async function workspaceHasPublished(workspaceId: string): Promise<boolean> {
  const rows = await getDb()
    .select({ id: schema.publishedSeries.id })
    .from(schema.publishedSeries)
    .where(eq(schema.publishedSeries.workspaceId, workspaceId))
    .limit(1);
  return rows.length > 0;
}

/** Whether this series has a live publication. */
export async function seriesHasPublication(seriesId: string): Promise<boolean> {
  const rows = await getDb()
    .select({ id: schema.publishedSeries.id })
    .from(schema.publishedSeries)
    .where(eq(schema.publishedSeries.seriesId, seriesId))
    .limit(1);
  return rows.length > 0;
}

/**
 * Drop a workspace's public pages from the CDN after a write to a series row
 * that has a publication. The public listings, the season tree and every
 * page's navigation read the series' name, start date, order, category and
 * archive flag live from the series row, not from the publication. A change
 * to any of them shows on `/p` only once the cached copies go.
 *
 * Call this after the write has committed, never inside its transaction.
 * A reader arriving between the purge and the commit would re-cache the old
 * state for the full CDN lifetime.
 */
export async function purgePublishedCacheForSeries(
  workspaceId: string,
  seriesId: string,
): Promise<void> {
  if (await seriesHasPublication(seriesId)) await purgePublishedCache(workspaceId);
}

/** The same for a workspace-wide change that publications read (series
 *  order, categories): purge only when there's something published. */
export async function purgePublishedCacheIfPublished(workspaceId: string): Promise<void> {
  if (await workspaceHasPublished(workspaceId)) await purgePublishedCache(workspaceId);
}

/** The workspace's categories that hold at least one publication, in display
 *  order. A category with nothing published has no public page, so it is not
 *  listed here and every link to it is left out. */
export async function listPublishedCategories(
  workspaceId: string,
): Promise<PublishedCategory[]> {
  const rows = await getDb()
    .select({
      id: schema.categories.id,
      name: schema.categories.name,
      slug: schema.categories.slug,
      formerSlugs: schema.categories.formerSlugs,
      displayOrder: schema.categories.displayOrder,
      publishedCount: sql<number>`count(${schema.publishedSeries.id})::int`,
    })
    .from(schema.categories)
    .innerJoin(schema.series, eq(schema.series.categoryId, schema.categories.id))
    .innerJoin(
      schema.publishedSeries,
      eq(schema.publishedSeries.seriesId, schema.series.id),
    )
    .where(eq(schema.categories.workspaceId, workspaceId))
    .groupBy(schema.categories.id)
    .orderBy(asc(schema.categories.displayOrder));
  return rows;
}

/** The set of series ids that have a live publication in the workspace. One
 *  query, used to filter the public competitor index down to published series
 *  (an unpublished series is the club's explicit "not public"). */
export async function listPublishedSeriesIds(
  workspaceId: string,
): Promise<Set<string>> {
  const rows = await getDb()
    .select({ seriesId: schema.publishedSeries.seriesId })
    .from(schema.publishedSeries)
    .where(eq(schema.publishedSeries.workspaceId, workspaceId));
  const ids = new Set<string>();
  for (const r of rows) if (r.seriesId) ids.add(r.seriesId);
  return ids;
}

/** The publication identified by its stable `id`, or null. Drives the
 *  workspace management page's unpublish-by-id path (#164), which addresses a
 *  publication directly — including an orphan whose series is gone. */
export async function getPublishedById(
  id: string,
): Promise<PublishedSeries | null> {
  const [row] = await getDb()
    .select()
    .from(schema.publishedSeries)
    .where(eq(schema.publishedSeries.id, id))
    .limit(1);
  return row ? rowToPublished(row) : null;
}

/** Every publication in a workspace, with its series' as-published flag:
 *  null for an orphan, whose series is gone. */
export async function listPublicationsWithSeriesFlag(
  workspaceId: string,
): Promise<(PublishedSeries & { seriesAsPublished: boolean | null })[]> {
  const rows = await getDb()
    .select({ row: schema.publishedSeries, asPublished: schema.series.asPublished })
    .from(schema.publishedSeries)
    .leftJoin(schema.series, eq(schema.publishedSeries.seriesId, schema.series.id))
    .where(eq(schema.publishedSeries.workspaceId, workspaceId))
    .orderBy(schema.publishedSeries.slug, schema.publishedSeries.id);
  return rows.map((r) => ({ ...rowToPublished(r.row), seriesAsPublished: r.asPublished }));
}

/** A publication in a slug group, with its series' current name: null for
 *  an orphan, whose series is gone. The public pages show the name, so it is
 *  part of what their ETags must cover. */
export type PublishedGroupMember = PublishedSeries & {
  seriesName: string | null;
  /** The contributing series' category; null when uncategorised or orphaned. */
  categoryId: string | null;
};

/** Every publication sharing `(workspaceId, slug)`. A slug is a shared
 *  namespace, so this can be more than one series' publication; the public read
 *  path unions their pages (sub-heading each series in this order) and the
 *  publish handler checks the group for sub-path collisions. Empty when nothing
 *  is published at the slug.
 *
 *  Ordered by the contributing series' manual `displayOrder` so the
 *  series-index page mirrors the in-app series order rather than publish
 *  recency; `publishedAt desc` is the tiebreak, and an orphaned publication
 *  (series deleted, no `displayOrder`) sorts last via NULLS LAST. The two
 *  order-insensitive callers (publish handler, single-fleet read) use `.find`
 *  on the result, so this only changes the rendered series-index order. */
export async function getPublishedGroupByWorkspaceSlug(
  workspaceId: string,
  slug: string,
): Promise<PublishedGroupMember[]> {
  return readGroupMembers(
    and(
      eq(schema.publishedSeries.workspaceId, workspaceId),
      eq(schema.publishedSeries.slug, slug),
    )!,
  );
}

/** Every slug group of a workspace in one read: slug → its members, each
 *  group in the order {@link getPublishedGroupByWorkspaceSlug} gives it. The
 *  public site snapshot is built from this rather than a query per slug. */
export async function listPublishedGroups(
  workspaceId: string,
): Promise<Map<string, PublishedGroupMember[]>> {
  const members = await readGroupMembers(
    eq(schema.publishedSeries.workspaceId, workspaceId),
  );
  const groups = new Map<string, PublishedGroupMember[]>();
  for (const m of members) {
    const group = groups.get(m.slug);
    if (group) group.push(m);
    else groups.set(m.slug, [m]);
  }
  return groups;
}

async function readGroupMembers(where: SQL): Promise<PublishedGroupMember[]> {
  const rows = await getDb()
    .select({
      seriesName: schema.series.name,
      categoryId: schema.series.categoryId,
      id: schema.publishedSeries.id,
      workspaceId: schema.publishedSeries.workspaceId,
      seriesId: schema.publishedSeries.seriesId,
      slug: schema.publishedSeries.slug,
      pages: schema.publishedSeries.pages,
      dataSubPath: schema.publishedSeries.dataSubPath,
      dataBlobUrl: schema.publishedSeries.dataBlobUrl,
      contentHash: schema.publishedSeries.contentHash,
      publishedAt: schema.publishedSeries.publishedAt,
      publishedVersion: schema.publishedSeries.publishedVersion,
      summary: schema.publishedSeries.summary,
      apiView: schema.publishedSeries.apiView,
    })
    .from(schema.publishedSeries)
    .leftJoin(
      schema.series,
      eq(schema.publishedSeries.seriesId, schema.series.id),
    )
    .where(where)
    .orderBy(
      asc(schema.series.displayOrder),
      desc(schema.publishedSeries.publishedAt),
    );
  return rows.map(({ seriesName, categoryId, ...row }) => ({
    ...rowToPublished(row),
    seriesName,
    categoryId: categoryId ?? null,
  }));
}

/** A workspace as the public pages show it: id, public slug, display name,
 *  own logo, and its enabled features. */
export interface PublicWorkspace {
  id: string;
  slug: string;
  name: string;
  logo: string;
  features: OrgMetadata['enabledFeatures'];
}

/** Resolve a workspace from its public slug. Drives the public route's
 *  workspace lookup, listing heading and hero logo (#162).
 *
 *  The features come back here rather than from `workspaceOwnFeatureOn`
 *  because they live in `organization.metadata` — the very row this query
 *  already reads. Every `/p/` handler needs at least one flag, so fetching
 *  them separately meant re-reading the same row once per flag. */
export async function getWorkspaceBySlug(
  workspaceSlug: string,
): Promise<PublicWorkspace | null> {
  return readPublicWorkspace(eq(schema.organization.slug, workspaceSlug));
}

/** {@link getWorkspaceBySlug} by id, for the public site snapshot. */
export async function getPublicWorkspace(
  workspaceId: string,
): Promise<PublicWorkspace | null> {
  return readPublicWorkspace(eq(schema.organization.id, workspaceId));
}

async function readPublicWorkspace(where: SQL): Promise<PublicWorkspace | null> {
  const [row] = await getDb()
    .select({
      id: schema.organization.id,
      name: schema.organization.name,
      logo: schema.organization.logo,
      metadata: schema.organization.metadata,
      slug: schema.organization.slug,
    })
    .from(schema.organization)
    .where(where)
    .limit(1);
  return row
    ? {
        id: row.id,
        slug: row.slug,
        name: row.name,
        logo: row.logo ?? '',
        features: parseOrgMetadata(row.metadata, row.slug).enabledFeatures,
      }
    : null;
}

/** The display name of a series, or null if it no longer exists (orphaned
 *  publication). Unscoped — published pages are public, and the name already
 *  appears in the rendered results. Drives the series-listing title (#162). */
export async function getSeriesName(seriesId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ name: schema.series.name })
    .from(schema.series)
    .where(eq(schema.series.id, seriesId))
    .limit(1);
  return row?.name ?? null;
}

/** Calendar year parsed from an ISO start-date string ("YYYY-MM-DD"); null if
 *  unset or unparseable. Mirrors `seriesEventYear` (lib/series-list.ts) for the
 *  public listing's "Past results" year grouping. */
function yearOf(startDate: string | null): number | null {
  const m = /^(\d{4})/.exec(startDate ?? '');
  return m ? Number(m[1]) : null;
}

/** Every published slug in a workspace, newest first, for the public listing
 *  (#162). One entry per slug — contributions from several series sharing a
 *  slug collapse into a single row: `fleetCount` sums their pages, `publishedAt`
 *  is the most recent, and the title is the lone contributor's series name or,
 *  when several share the slug, a humanised slug (no single name fits). An
 *  orphaned sole contributor falls back to the slug itself.
 *
 *  Each row also carries placement fields (category / archive / order / year)
 *  so the listing can mirror the in-app series organisation. They
 *  come from the slug's *representative* series — the most recently published
 *  contributor (rows are newest-first). When several series share a slug under
 *  different categories this is a deliberate fudge: the slug lands wherever its
 *  newest contributor sits. An orphaned publication (series deleted) reads as
 *  active and uncategorised.
 *
 *  `contributors` carries each publication sharing the slug — its own series
 *  name, placement (year / category) and fleet pages, in the in-app series
 *  order — for the quick-jump picker (#320), whose Series level is the
 *  contributing series, not the slug (an archive workspace publishes a whole
 *  year of series into one slug). Stripped of blob locators — this listing
 *  feeds a public page. */
export async function listPublishedByWorkspace(workspaceId: string): Promise<
  {
    slug: string;
    title: string;
    publishedAt: number;
    fleetCount: number;
    archived: boolean;
    categoryName: string | null;
    categoryOrder: number;
    seriesOrder: number;
    year: number | null;
    /** The season the slug files under (ADR-011): folder-metadata pin, a
     *  season-like slug, or the start-date year; null = undated. */
    season: string | null;
    contributors: {
      /** The contributing series' name; null for an orphaned publication. */
      title: string | null;
      year: number | null;
      categoryName: string | null;
      /** The category's displayOrder; Infinity when uncategorised. */
      categoryOrder: number;
      pages: {
        fleetName: string;
        subSeriesName?: string;
        isPrizes?: boolean;
        isEntryList?: boolean;
        isDefault?: boolean;
        isAuxiliary?: boolean;
        isNamedPage?: boolean;
        isRaceResults?: boolean;
        subPath: string;
      }[];
    }[];
  }[]
> {
  const rows = await getDb()
    .select({
      slug: schema.publishedSeries.slug,
      pages: schema.publishedSeries.pages,
      publishedAt: schema.publishedSeries.publishedAt,
      seriesName: schema.series.name,
      archived: schema.series.archived,
      seriesOrder: schema.series.displayOrder,
      startDate: schema.series.startDate,
      categoryName: schema.categories.name,
      categoryOrder: schema.categories.displayOrder,
    })
    .from(schema.publishedSeries)
    .leftJoin(
      schema.series,
      eq(schema.publishedSeries.seriesId, schema.series.id),
    )
    .leftJoin(
      schema.categories,
      eq(schema.series.categoryId, schema.categories.id),
    )
    .where(eq(schema.publishedSeries.workspaceId, workspaceId))
    .orderBy(desc(schema.publishedSeries.publishedAt));
  const meta = await getPublishedFolderMeta(workspaceId);

  type Rep = {
    archived: boolean;
    categoryName: string | null;
    categoryOrder: number;
    seriesOrder: number;
    year: number | null;
  };
  type PageEntry = {
    fleetName: string;
    subSeriesName?: string;
    isPrizes?: boolean;
    isEntryList?: boolean;
    isDefault?: boolean;
    isAuxiliary?: boolean;
    isNamedPage?: boolean;
    isRaceResults?: boolean;
    subPath: string;
  };
  type Contributor = {
    title: string | null;
    year: number | null;
    categoryName: string | null;
    categoryOrder: number;
    // Sort keys only — the in-app series order, publish recency as tiebreak
    // (mirroring getPublishedGroupByWorkspaceSlug); stripped before return.
    seriesOrder: number;
    publishedAt: number;
    pages: PageEntry[];
  };
  const groups = new Map<
    string,
    {
      publishedAt: number;
      fleetCount: number;
      names: (string | null)[];
      contributors: Contributor[];
      rep: Rep;
    }
  >();
  for (const r of rows) {
    let g = groups.get(r.slug);
    if (!g) {
      // Rows are newest-first, so the first row seen for a slug is its
      // representative; its series' category / order / archive state place the
      // slug on the listing.
      g = {
        publishedAt: 0,
        fleetCount: 0,
        names: [],
        contributors: [],
        rep: {
          archived: r.archived ?? false,
          categoryName: r.categoryName ?? null,
          categoryOrder: r.categoryOrder ?? Number.POSITIVE_INFINITY,
          seriesOrder: r.seriesOrder ?? Number.POSITIVE_INFINITY,
          year: yearOf(r.startDate),
        },
      };
      groups.set(r.slug, g);
    }
    g.publishedAt = Math.max(g.publishedAt, r.publishedAt.getTime());
    g.fleetCount += r.pages.length;
    g.names.push(r.seriesName);
    g.contributors.push({
      title: r.seriesName ?? null,
      year: yearOf(r.startDate),
      categoryName: r.categoryName ?? null,
      categoryOrder: r.categoryOrder ?? Number.POSITIVE_INFINITY,
      seriesOrder: r.seriesOrder ?? Number.POSITIVE_INFINITY,
      publishedAt: r.publishedAt.getTime(),
      pages: r.pages.map((p) => ({
        fleetName: p.fleetName,
        ...(p.subSeriesName ? { subSeriesName: p.subSeriesName } : {}),
        ...(p.isPrizes ? { isPrizes: true } : {}),
        ...(p.isEntryList ? { isEntryList: true } : {}),
        ...(p.isDefault ? { isDefault: true } : {}),
        ...(p.isAuxiliary ? { isAuxiliary: true } : {}),
        ...(p.isNamedPage ? { isNamedPage: true } : {}),
        ...(p.isRaceResults ? { isRaceResults: true } : {}),
        subPath: p.subPath,
      })),
    });
  }

  return [...groups.entries()]
    .map(([slug, g]) => ({
      slug,
      title:
        meta.get(slug)?.label ??
        (g.names.length === 1 ? (g.names[0] ?? slug) : humanizeSlug(slug)),
      publishedAt: g.publishedAt,
      fleetCount: g.fleetCount,
      archived: g.rep.archived,
      categoryName: g.rep.categoryName,
      categoryOrder: g.rep.categoryOrder,
      seriesOrder: g.rep.seriesOrder,
      year: g.rep.year,
      season: seasonOf(slug, meta.get(slug), g.rep.year),
      contributors: g.contributors
        .sort(
          // Not `a - b`: unordered rows are both Infinity and the difference
          // would be NaN, which sorts unpredictably.
          (a, b) =>
            (a.seriesOrder < b.seriesOrder
              ? -1
              : a.seriesOrder > b.seriesOrder
                ? 1
                : 0) || b.publishedAt - a.publishedAt,
        )
        .map(({ title, year, categoryName, categoryOrder, pages }) => ({
          title,
          year,
          categoryName,
          categoryOrder,
          pages,
        })),
    }))
    .sort((a, b) => b.publishedAt - a.publishedAt);
}

/**
 * The freshness inputs for the public workspace listing, without the `pages`
 * JSONB. Same rows, joins and ordering as {@link listPublishedByWorkspace} —
 * only the page detail is condensed, into an `md5` Postgres computes so the
 * column itself never crosses the wire.
 *
 * The listing needs the full page lists to render, but a client revalidating a
 * copy it already holds does not. Reading this first lets an unchanged page
 * answer 304 without transferring every publication's pages, which on a
 * workspace with a large archive is the bulk of the request.
 *
 * One row per publication rather than per slug: everything the grouped listing
 * derives — the title, the season, `fleetCount`, the representative series'
 * placement — is a function of these fields plus the folder metadata the
 * caller already folds into the ETag, so hashing the rows is a sound (and
 * slightly broader) basis than hashing the grouped result.
 */
export async function listPublishedByWorkspaceDigest(
  workspaceId: string,
): Promise<
  {
    slug: string;
    seriesId: string | null;
    publishedAt: number;
    publishedVersion: number;
    contentHash: string;
    pagesHash: string;
    /** md5 of the publish-time summary; '' while it is null. */
    summaryHash: string;
    /** The publication's id while its API resources exist (ADR-015), else
     *  null: what its `index.json` entry links. */
    apiId: string | null;
    seriesName: string | null;
    archived: boolean | null;
    seriesOrder: number | null;
    startYear: number | null;
    categoryName: string | null;
    categoryOrder: number | null;
  }[]
> {
  const rows = await getDb()
    .select({
      slug: schema.publishedSeries.slug,
      seriesId: schema.publishedSeries.seriesId,
      publishedAt: schema.publishedSeries.publishedAt,
      publishedVersion: schema.publishedSeries.publishedVersion,
      contentHash: schema.publishedSeries.contentHash,
      // jsonb has a canonical text form, so this digest is stable for a given
      // stored value — the same page list always hashes the same way.
      pagesHash: sql<string>`md5(${schema.publishedSeries.pages}::text)`,
      summaryHash: sql<string>`coalesce(md5(${schema.publishedSeries.summary}::text), '')`,
      id: schema.publishedSeries.id,
      apiView: schema.publishedSeries.apiView,
      seriesName: schema.series.name,
      archived: schema.series.archived,
      seriesOrder: schema.series.displayOrder,
      startDate: schema.series.startDate,
      categoryName: schema.categories.name,
      categoryOrder: schema.categories.displayOrder,
    })
    .from(schema.publishedSeries)
    .leftJoin(
      schema.series,
      eq(schema.publishedSeries.seriesId, schema.series.id),
    )
    .leftJoin(
      schema.categories,
      eq(schema.series.categoryId, schema.categories.id),
    )
    .where(eq(schema.publishedSeries.workspaceId, workspaceId))
    .orderBy(desc(schema.publishedSeries.publishedAt));
  return rows.map((r) => ({
    slug: r.slug,
    seriesId: r.seriesId,
    publishedAt: r.publishedAt.getTime(),
    publishedVersion: r.publishedVersion,
    contentHash: r.contentHash,
    pagesHash: r.pagesHash,
    summaryHash: r.summaryHash,
    apiId: r.apiView ? r.id : null,
    seriesName: r.seriesName,
    archived: r.archived,
    seriesOrder: r.seriesOrder,
    startYear: yearOf(r.startDate),
    categoryName: r.categoryName,
    categoryOrder: r.categoryOrder,
  }));
}

/** One publication as the public `index.json` lists it (#669). */
export interface IndexPublicationRow {
  slug: string;
  /** The contributing series' name; null for an orphaned publication. */
  seriesName: string | null;
  pages: Omit<PublishedSeriesPage, 'blobUrl'>[];
  /** The data file's sub-path, when the publication has one. */
  dataSubPath: string | null;
  summary: PublicationSummary | null;
  publishedAt: number;
  /** The publication's id while its API resources exist (ADR-015). */
  apiId: string | null;
  /** The series' category; null when uncategorised or orphaned. */
  categoryId: string | null;
}

/**
 * Every publication in a workspace, for the public `index.json` (#669): one
 * row per publication — per series — rather than per slug, since an
 * integrator wants each series' pages and data file, and an archive year
 * files dozens of series under one slug. Ordered the way a slug's own index
 * lists its contributors (the in-app series order, then publish recency),
 * so grouping by slug keeps each group in display order. Blob locators are
 * stripped: this feeds a public document.
 */
export async function listPublicationsForIndex(
  workspaceId: string,
): Promise<IndexPublicationRow[]> {
  const rows = await getDb()
    .select({
      slug: schema.publishedSeries.slug,
      seriesName: schema.series.name,
      pages: schema.publishedSeries.pages,
      dataSubPath: schema.publishedSeries.dataSubPath,
      dataBlobUrl: schema.publishedSeries.dataBlobUrl,
      summary: schema.publishedSeries.summary,
      publishedAt: schema.publishedSeries.publishedAt,
      id: schema.publishedSeries.id,
      apiView: schema.publishedSeries.apiView,
      categoryId: schema.series.categoryId,
    })
    .from(schema.publishedSeries)
    .leftJoin(
      schema.series,
      eq(schema.publishedSeries.seriesId, schema.series.id),
    )
    .where(eq(schema.publishedSeries.workspaceId, workspaceId))
    .orderBy(
      asc(schema.series.displayOrder),
      desc(schema.publishedSeries.publishedAt),
    );
  return rows.map((r) => ({
    categoryId: r.categoryId ?? null,
    slug: r.slug,
    seriesName: r.seriesName,
    pages: r.pages.map(({ blobUrl: _blobUrl, ...page }) => page),
    dataSubPath: r.dataSubPath && r.dataBlobUrl ? r.dataSubPath : null,
    summary: r.summary ?? null,
    publishedAt: r.publishedAt.getTime(),
    apiId: r.apiView ? r.id : null,
  }));
}

/** Everything the public directory at `/p/` is built from, read in bulk
 *  across the listed workspaces (#670). Raw rows: `buildDirectory` in
 *  `lib/published-directory.ts` does the grouping and counting. */
export interface DirectoryRows {
  workspaces: {
    id: string;
    slug: string;
    name: string;
    logo: string;
    description: string | null;
  }[];
  publications: {
    id: string;
    workspaceId: string;
    slug: string;
    seriesName: string | null;
    publishedAt: Date;
    startDate: string | null;
    summary: PublicationSummary | null;
  }[];
  folders: {
    workspaceId: string;
    path: string;
    label: string | null;
    season: string | null;
  }[];
  seasons: { workspaceId: string; label: string; isCurrent: boolean }[];
}

/**
 * The directory's rows (#670): club workspaces not opted out, their
 * publications (summaries, not page lists — a large archive's pages would be
 * most of the read), folder metadata and defined seasons. Four queries for
 * the whole directory, however many workspaces it lists. A listed workspace
 * with nothing published comes back with no publications; the builder drops
 * it.
 */
export async function readDirectoryRows(): Promise<DirectoryRows> {
  const orgs = await getDb()
    .select({
      id: schema.organization.id,
      slug: schema.organization.slug,
      name: schema.organization.name,
      logo: schema.organization.logo,
      metadata: schema.organization.metadata,
    })
    .from(schema.organization)
    .where(sql`${schema.organization.slug} not like 'u-%'`);
  const workspaces = orgs.flatMap((o) => {
    const meta = parseOrgMetadata(o.metadata, o.slug);
    if (!listedInDirectory(meta)) return [];
    return [
      {
        id: o.id,
        slug: o.slug,
        name: o.name,
        logo: o.logo ?? '',
        description: meta.directory?.description ?? null,
      },
    ];
  });
  if (workspaces.length === 0) {
    return { workspaces, publications: [], folders: [], seasons: [] };
  }
  const ids = workspaces.map((w) => w.id);
  const [publications, folders, seasons] = await Promise.all([
    getDb()
      .select({
        id: schema.publishedSeries.id,
        workspaceId: schema.publishedSeries.workspaceId,
        slug: schema.publishedSeries.slug,
        seriesName: schema.series.name,
        publishedAt: schema.publishedSeries.publishedAt,
        startDate: schema.series.startDate,
        summary: schema.publishedSeries.summary,
      })
      .from(schema.publishedSeries)
      .leftJoin(
        schema.series,
        eq(schema.publishedSeries.seriesId, schema.series.id),
      )
      .where(inArray(schema.publishedSeries.workspaceId, ids))
      .orderBy(desc(schema.publishedSeries.publishedAt)),
    getDb()
      .select({
        workspaceId: schema.publishedFolders.workspaceId,
        path: schema.publishedFolders.path,
        label: schema.publishedFolders.label,
        season: schema.publishedFolders.season,
      })
      .from(schema.publishedFolders)
      .where(inArray(schema.publishedFolders.workspaceId, ids)),
    getDb()
      .select({
        workspaceId: schema.workspaceSeasons.workspaceId,
        label: schema.workspaceSeasons.label,
        isCurrent: schema.workspaceSeasons.isCurrent,
      })
      .from(schema.workspaceSeasons)
      .where(inArray(schema.workspaceSeasons.workspaceId, ids)),
  ]);
  return {
    workspaces,
    publications: publications.map((p) => ({ ...p, summary: p.summary ?? null })),
    folders,
    seasons,
  };
}

/** The page lists of a few publications, by id — the ones the directory
 *  links into, so each link can land on the publication's own event rather
 *  than a season listing (see `publicationPath`). */
export async function readPublicationPages(
  ids: string[],
): Promise<Map<string, Omit<PublishedSeriesPage, 'blobUrl'>[]>> {
  if (ids.length === 0) return new Map();
  const rows = await getDb()
    .select({ id: schema.publishedSeries.id, pages: schema.publishedSeries.pages })
    .from(schema.publishedSeries)
    .where(inArray(schema.publishedSeries.id, ids));
  return new Map(
    rows.map((r) => [r.id, r.pages.map(({ blobUrl: _blobUrl, ...page }) => page)]),
  );
}

/** The redirect target for a moved public path (ADR-011), or null. `fromPath`
 *  is the path under `/p/{ws}/` (no leading slash); the returned target is
 *  the same shape. Consulted by the `/p/` route only after everything else
 *  404s, so a redirect can never shadow a live page. */
export async function getPublishedRedirect(
  workspaceId: string,
  fromPath: string,
): Promise<string | null> {
  const [row] = await getDb()
    .select({ toPath: schema.publishedRedirects.toPath })
    .from(schema.publishedRedirects)
    .where(
      and(
        eq(schema.publishedRedirects.workspaceId, workspaceId),
        eq(schema.publishedRedirects.fromPath, fromPath),
      ),
    )
    .limit(1);
  return row?.toPath ?? null;
}

/** Every redirect in a workspace's table (ADR-011), from-path → to-path:
 *  the public site snapshot carries them all, so a 404 can be redirected
 *  without a query. */
export async function listPublishedRedirects(
  workspaceId: string,
): Promise<Map<string, string>> {
  const rows = await getDb()
    .select({
      fromPath: schema.publishedRedirects.fromPath,
      toPath: schema.publishedRedirects.toPath,
    })
    .from(schema.publishedRedirects)
    .where(eq(schema.publishedRedirects.workspaceId, workspaceId));
  return new Map(rows.map((r) => [r.fromPath, r.toPath]));
}

/** Folder metadata rows for a workspace (ADR-011), keyed by path. The tree
 *  renders fine without rows — labels humanise, seasons derive — so this maps
 *  only the overrides. */
export async function getPublishedFolderMeta(
  workspaceId: string,
): Promise<Map<string, { label: string | null; season: string | null }>> {
  const rows = await getDb()
    .select({
      path: schema.publishedFolders.path,
      label: schema.publishedFolders.label,
      season: schema.publishedFolders.season,
    })
    .from(schema.publishedFolders)
    .where(eq(schema.publishedFolders.workspaceId, workspaceId));
  return new Map(rows.map((r) => [r.path, { label: r.label, season: r.season }]));
}

/** Insert or update one folder's metadata. Only the given fields change, so
 *  an ingest pinning `season` never clears a label set elsewhere. */
export async function upsertPublishedFolder(
  workspaceId: string,
  path: string,
  meta: { label?: string | null; season?: string | null },
): Promise<void> {
  const set: { label?: string | null; season?: string | null } = {};
  if ('label' in meta) set.label = meta.label;
  if ('season' in meta) set.season = meta.season;
  await getDb()
    .insert(schema.publishedFolders)
    .values({ workspaceId, path, ...set })
    .onConflictDoUpdate({
      target: [
        schema.publishedFolders.workspaceId,
        schema.publishedFolders.path,
      ],
      set,
    });
  await purgePublishedCache(workspaceId);
}

/** Pin a folder's display label unless one is already pinned — first
 *  publisher wins, so a series joining an existing event folder never
 *  renames it. */
export async function pinPublishedFolderLabelIfAbsent(
  workspaceId: string,
  path: string,
  label: string,
): Promise<void> {
  await getDb()
    .insert(schema.publishedFolders)
    .values({ workspaceId, path, label })
    .onConflictDoUpdate({
      target: [
        schema.publishedFolders.workspaceId,
        schema.publishedFolders.path,
      ],
      set: {
        label: sql`coalesce(${schema.publishedFolders.label}, excluded.label)`,
      },
    });
  await purgePublishedCache(workspaceId);
}

/** The season a published slug files under (ADR-011): the folder-metadata
 *  pin, a season-like slug itself, or the representative series' start year.
 *  Null = undated. */
function seasonOf(
  slug: string,
  meta: { season: string | null } | undefined,
  year: number | null,
): string | null {
  if (meta?.season) return meta.season;
  if (seasonLikeSlug(slug)) return slug;
  return year != null ? String(year) : null;
}

/** One season of the workspace's publication tree (ADR-011). `segment` is
 *  its URL form under `/p/{ws}/`; `folders` are the published top-level
 *  folders filed in it (for the archive shape, the single folder whose slug
 *  IS the season). */
export interface PublishedSeason {
  label: string;
  segment: string;
  current: boolean;
  folders: { slug: string; label: string }[];
}

/**
 * The workspace's seasons, newest first, each with its published top-level
 * folders (ADR-011). Seasons union the defined rows (`workspace_seasons`)
 * with those derived from publications; the current season is the explicitly
 * flagged one, else the newest label. Folders whose season can't be derived
 * land in `undated` (kept out of the season cascade).
 */
export async function getPublishedSeasonTree(
  workspaceId: string,
  folderMeta?: Map<string, { label: string | null; season: string | null }>,
): Promise<{ seasons: PublishedSeason[]; undated: { slug: string; label: string }[] }> {
  const [rows, meta] = await Promise.all([
    readPublishedSeasonTreeRows(workspaceId),
    folderMeta ?? getPublishedFolderMeta(workspaceId),
  ]);
  return assemblePublishedSeasonTree(rows, meta);
}

/** The rows behind {@link getPublishedSeasonTree}. */
export type PublishedSeasonTreeRows = {
  publications: {
    slug: string;
    seriesName: string | null;
    publishedAt: Date;
    startDate: string | null;
  }[];
  defined: { label: string; isCurrent: boolean }[];
};

/**
 * The season tree's two reads, issued together.
 *
 * Split out of {@link getPublishedSeasonTree} so the public read path can
 * start these at the same time as the folder metadata and the slug group
 * rather than after them. The tree needs the metadata only to *assemble*
 * itself, not to query, so making a caller await it first serialised three
 * independent round trips for no reason.
 */
export async function readPublishedSeasonTreeRows(
  workspaceId: string,
): Promise<PublishedSeasonTreeRows> {
  const [publications, defined] = await Promise.all([
    getDb()
      .select({
        slug: schema.publishedSeries.slug,
        seriesName: schema.series.name,
        publishedAt: schema.publishedSeries.publishedAt,
        startDate: schema.series.startDate,
      })
      .from(schema.publishedSeries)
      .leftJoin(
        schema.series,
        eq(schema.publishedSeries.seriesId, schema.series.id),
      )
      .where(eq(schema.publishedSeries.workspaceId, workspaceId))
      .orderBy(desc(schema.publishedSeries.publishedAt)),
    getDb()
      .select({
        label: schema.workspaceSeasons.label,
        isCurrent: schema.workspaceSeasons.isCurrent,
      })
      .from(schema.workspaceSeasons)
      .where(eq(schema.workspaceSeasons.workspaceId, workspaceId)),
  ]);
  return { publications, defined };
}

/** Assemble the season tree from its rows and the folder metadata. Pure — no
 *  reads, so a caller that already has both can skip straight to this. */
export function assemblePublishedSeasonTree(
  { publications: rows, defined }: PublishedSeasonTreeRows,
  meta: Map<string, { label: string | null; season: string | null }>,
): { seasons: PublishedSeason[]; undated: { slug: string; label: string }[] } {
  const groups = new Map<
    string,
    { names: (string | null)[]; at: number; year: number | null }
  >();
  for (const r of rows) {
    const g = groups.get(r.slug) ?? { names: [], at: 0, year: null };
    g.names.push(r.seriesName);
    if (r.publishedAt.getTime() > g.at) {
      g.at = r.publishedAt.getTime();
      g.year = yearOf(r.startDate);
    }
    groups.set(r.slug, g);
  }

  const folderOf = (slug: string, g: { names: (string | null)[] }) => ({
    slug,
    label:
      meta.get(slug)?.label ??
      (g.names.length === 1 && g.names[0] !== null
        ? g.names[0]
        : humanizeSlug(slug)),
  });

  const bySeason = new Map<string, { slug: string; label: string; at: number }[]>();
  const undated: { slug: string; label: string }[] = [];
  for (const [slug, g] of groups) {
    const season = seasonOf(slug, meta.get(slug), g.year);
    if (season === null) {
      undated.push(folderOf(slug, g));
      continue;
    }
    const list = bySeason.get(season) ?? [];
    list.push({ ...folderOf(slug, g), at: g.at });
    bySeason.set(season, list);
  }

  for (const d of defined) {
    if (!bySeason.has(d.label)) bySeason.set(d.label, []);
  }

  const labels = [...bySeason.keys()].sort((a, b) => b.localeCompare(a));
  const explicitCurrent = defined.find((d) => d.isCurrent)?.label;
  const current =
    explicitCurrent !== undefined && bySeason.has(explicitCurrent)
      ? explicitCurrent
      : labels[0];
  const seasons: PublishedSeason[] = labels.map((label) => ({
    label,
    segment: kebab(label),
    current: label === current,
    folders: (bySeason.get(label) ?? [])
      // A season-named folder (the archive shape) leads; the rest newest
      // publish first.
      .sort((a, b) =>
        a.slug === kebab(label) ? -1 : b.slug === kebab(label) ? 1 : b.at - a.at,
      )
      .map(({ slug, label: l }) => ({ slug, label: l })),
  }));
  return { seasons, undated };
}

/**
 * Every publication in a workspace, newest first, for the authenticated
 * management page (#164). Richer than {@link listPublishedByWorkspace} (the
 * public listing): carries the publication `id` (the unpublish handle), the
 * orphan flag, `editsSincePublish` — how many series edits have landed
 * since the snapshot, from the live `series.version` vs the captured
 * `publishedVersion` (0 for an orphan, whose series is gone) — and the
 * `seriesId` so live rows can link back to the authoring page.
 *
 * Unlike the public listing there is one row per publication, not per slug, so
 * the placement fields (category / archive / order / year) are each row's own
 * series — no representative fudge. An orphan has no placement at all.
 *
 * `path` is where the publication's own pages are, below the workspace: the
 * bare slug while it has the slug to itself, else its event folder (see
 * `publicationPath`). A series published into a season has the season as its
 * slug, so showing the slug alone would give every series in the season the
 * same address. `sharedWith` is decided by that path too: a row shares with
 * the publications at its path or below it — the other series in its event
 * folder, not the rest of the season.
 */
export async function listPublishedForWorkspace(workspaceId: string): Promise<
  {
    id: string;
    slug: string;
    path: string;
    title: string;
    seriesId: string | null;
    orphaned: boolean;
    publishedAt: number;
    editsSincePublish: number;
    sharedWith: string[];
    fleetCount: number;
    archived: boolean;
    categoryName: string | null;
    // null (not Infinity, which JSON can't carry — these rows cross /api/v1)
    // when the series has no category / manual order; sorts last either way.
    categoryOrder: number | null;
    seriesOrder: number | null;
    year: number | null;
  }[]
> {
  const rows = await getDb()
    .select({
      id: schema.publishedSeries.id,
      slug: schema.publishedSeries.slug,
      seriesId: schema.publishedSeries.seriesId,
      pages: schema.publishedSeries.pages,
      publishedVersion: schema.publishedSeries.publishedVersion,
      publishedAt: schema.publishedSeries.publishedAt,
      seriesName: schema.series.name,
      seriesVersion: schema.series.version,
      archived: schema.series.archived,
      seriesOrder: schema.series.displayOrder,
      startDate: schema.series.startDate,
      categoryName: schema.categories.name,
      categoryOrder: schema.categories.displayOrder,
    })
    .from(schema.publishedSeries)
    .leftJoin(
      schema.series,
      eq(schema.publishedSeries.seriesId, schema.series.id),
    )
    .leftJoin(
      schema.categories,
      eq(schema.series.categoryId, schema.categories.id),
    )
    .where(eq(schema.publishedSeries.workspaceId, workspaceId))
    .orderBy(desc(schema.publishedSeries.publishedAt));

  // Titles keyed by row id, so each row can name the *other* publications
  // sharing its slug (a slug is a shared namespace — see the schema note).
  // An orphan (series deleted) falls back to its event folder's pinned label
  // — the old series name (ADR-011) — before the bare slug, which under a
  // season slug would just read "2026".
  const meta = await getPublishedFolderMeta(workspaceId);
  const titleOf = (r: (typeof rows)[number]) => {
    if (r.seriesName) return r.seriesName;
    const segments = new Set(
      r.pages
        .filter((p) => p.subPath.includes('/'))
        .map((p) => p.subPath.split('/')[0]),
    );
    if (segments.size === 1) {
      const label = meta.get(`${r.slug}/${[...segments][0]}`)?.label;
      if (label) return label;
    }
    return r.slug;
  };
  const slugCounts = new Map<string, number>();
  for (const r of rows) slugCounts.set(r.slug, (slugCounts.get(r.slug) ?? 0) + 1);
  const pathOf = new Map(
    rows.map((r) => [
      r.id,
      publicationPath(r.slug, r.pages, (slugCounts.get(r.slug) ?? 0) > 1),
    ]),
  );
  const sharesWith = (r: (typeof rows)[number]) => {
    const mine = pathOf.get(r.id)!;
    return rows.filter((o) => {
      if (o.id === r.id) return false;
      const theirs = pathOf.get(o.id)!;
      return theirs === mine || theirs.startsWith(`${mine}/`);
    });
  };

  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    path: pathOf.get(r.id)!,
    title: titleOf(r),
    seriesId: r.seriesId,
    orphaned: r.seriesId === null,
    publishedAt: r.publishedAt.getTime(),
    editsSincePublish:
      r.seriesVersion === null
        ? 0
        : Math.max(0, r.seriesVersion - r.publishedVersion),
    sharedWith: sharesWith(r).map(titleOf),
    fleetCount: r.pages.length,
    archived: r.archived ?? false,
    categoryName: r.categoryName ?? null,
    categoryOrder: r.categoryOrder ?? null,
    seriesOrder: r.seriesOrder ?? null,
    year: yearOf(r.startDate),
  }));
}

/** Remove a publication row by `id`. The caller deletes the stored HTML
 *  blobs first (see the unpublish handler) — this only drops the record, which
 *  is what frees the `(workspace, slug)` and makes the public page 404. */
export async function deletePublished(id: string): Promise<void> {
  const [row] = await getDb()
    .delete(schema.publishedSeries)
    .where(eq(schema.publishedSeries.id, id))
    .returning({ workspaceId: schema.publishedSeries.workspaceId });
  if (row) await purgePublishedCache(row.workspaceId);
}

/** Insert or overwrite a publication, keyed by `id`. `placings`, when
 *  given, replace the publication's placings in the same transaction, so a
 *  publication never stands without the placings it was published with:
 *  were they written after the row, a failure between the two would leave
 *  the gap for good, since a retry finds the content unchanged and stops. */
export async function savePublished(
  p: PublishedSeries,
  placings?: readonly PublishedPlacing[],
): Promise<void> {
  await getDb().transaction(async (tx) => {
    await tx
      .insert(schema.publishedSeries)
      .values({
        id: p.id,
        workspaceId: p.workspaceId,
        seriesId: p.seriesId,
        slug: p.slug,
        pages: p.pages,
        dataSubPath: p.dataSubPath ?? null,
        dataBlobUrl: p.dataBlobUrl ?? null,
        contentHash: p.contentHash,
        publishedAt: new Date(p.publishedAt),
        publishedVersion: p.publishedVersion,
        summary: p.summary ?? null,
        apiView: p.apiView ?? false,
      })
      .onConflictDoUpdate({
        target: schema.publishedSeries.id,
        set: {
          seriesId: p.seriesId,
          slug: p.slug,
          pages: p.pages,
          dataSubPath: p.dataSubPath ?? null,
          dataBlobUrl: p.dataBlobUrl ?? null,
          contentHash: p.contentHash,
          publishedAt: new Date(p.publishedAt),
          publishedVersion: p.publishedVersion,
          summary: p.summary ?? null,
          apiView: p.apiView ?? false,
        },
      });
    if (placings) {
      await tx
        .delete(schema.publishedPlacings)
        .where(eq(schema.publishedPlacings.publicationId, p.id));
      // Batched: a large regatta has hundreds of rows, and one insert's
      // parameters are capped.
      for (let i = 0; i < placings.length; i += PLACINGS_BATCH) {
        await tx.insert(schema.publishedPlacings).values(
          placings.slice(i, i + PLACINGS_BATCH).map((pl) => ({
            publicationId: p.id,
            workspaceId: p.workspaceId,
            ...pl,
          })),
        );
      }
    }
  });
  await purgePublishedCache(p.workspaceId);
}

const PLACINGS_BATCH = 500;

type PlacingRow = typeof schema.publishedPlacings.$inferSelect;

function rowToPlacing(r: PlacingRow): PublishedPlacing {
  return {
    competitorId: r.competitorId,
    fleetName: r.fleetName,
    rank: r.rank,
    fleetSize: r.fleetSize,
    multiFleet: r.multiFleet,
    sailNumber: r.sailNumber,
    names: r.names,
    clubs: r.clubs,
    nationality: r.nationality,
    age: r.age,
  };
}

/** One publication's placings as published. */
export async function getPublishedPlacings(publicationId: string): Promise<PublishedPlacing[]> {
  const rows = await getDb()
    .select()
    .from(schema.publishedPlacings)
    .where(eq(schema.publishedPlacings.publicationId, publicationId));
  return rows.map(rowToPlacing);
}

/** The placings published for each of `seriesIds` that has a publication:
 *  series id → its placings. A series with none is absent. */
export async function getPublishedPlacingsBySeries(
  seriesIds: readonly string[],
): Promise<Map<string, PublishedPlacing[]>> {
  const out = new Map<string, PublishedPlacing[]>();
  if (seriesIds.length === 0) return out;
  const rows = await getDb()
    .select({ seriesId: schema.publishedSeries.seriesId, placing: schema.publishedPlacings })
    .from(schema.publishedPlacings)
    .innerJoin(
      schema.publishedSeries,
      eq(schema.publishedPlacings.publicationId, schema.publishedSeries.id),
    )
    .where(inArray(schema.publishedSeries.seriesId, [...seriesIds]));
  for (const r of rows) {
    if (!r.seriesId) continue;
    const list = out.get(r.seriesId) ?? [];
    list.push(rowToPlacing(r.placing));
    out.set(r.seriesId, list);
  }
  return out;
}

/** The placings published for any of these competitors. */
export async function getPublishedPlacingsOfCompetitors(
  workspaceId: string,
  competitorIds: readonly string[],
): Promise<PublishedPlacing[]> {
  if (competitorIds.length === 0) return [];
  const rows = await getDb()
    .select()
    .from(schema.publishedPlacings)
    .where(
      and(
        eq(schema.publishedPlacings.workspaceId, workspaceId),
        inArray(schema.publishedPlacings.competitorId, [...competitorIds]),
      ),
    );
  return rows.map(rowToPlacing);
}

/** Every placing published in the workspace. */
export async function getWorkspacePublishedPlacings(
  workspaceId: string,
): Promise<PublishedPlacing[]> {
  const rows = await getDb()
    .select()
    .from(schema.publishedPlacings)
    .where(eq(schema.publishedPlacings.workspaceId, workspaceId));
  return rows.map(rowToPlacing);
}

/** Whether any of these competitors was published. */
export async function anyCompetitorPublished(
  competitorIds: readonly string[],
): Promise<boolean> {
  if (competitorIds.length === 0) return false;
  const [row] = await getDb()
    .select({ id: schema.publishedPlacings.competitorId })
    .from(schema.publishedPlacings)
    .where(inArray(schema.publishedPlacings.competitorId, [...competitorIds]))
    .limit(1);
  return row !== undefined;
}

