import 'server-only';

import { and, eq, isNotNull, sql } from 'drizzle-orm';

import { loadPublicCompetitors, type CareerArc } from '../career-arc';
import { getDb } from '../db/client';
import { competitorIdentities } from '../db/schema/series';
import { buildDirectory, directoryLinkIds, type Directory } from '../published-directory';
import {
  getPublishedFolderMeta,
  listPublicationsForIndex,
  listPublishedByWorkspace,
  listPublishedCategories,
  listPublishedGroups,
  listPublishedRedirects,
  listPublishedSeriesIds,
  readDirectoryRows,
  readPublicationPages,
  readPublishedSeasonTreeRows,
  type PublicWorkspace,
} from '../published-repository';
import {
  computeRankingStandings,
  filterRankingConfigSeries,
  getAsPublishedRankingBySlug,
  getPublishedRankingBySlug,
  listAsPublishedRankings,
  listPublishedRankings,
} from '../ranking-standings';
import {
  listingToJson,
  seasonRowsToJson,
  type SiteCompetitorIndex,
  type SiteGroup,
  type SiteIndexRows,
  type SiteListing,
  type SiteNav,
  type SiteRanking,
} from './format';

/**
 * Building the public site snapshot's parts from Postgres (#792). Each part
 * reads through the same repository functions the pages used to call on
 * every request, so what a page shows is unchanged; only when it is read
 * moves. The rows each part reads are the ones its digest in `digest.ts`
 * covers.
 */

/** The workspace part: everything but the people pages. */
export interface SitePart {
  folderMeta: SiteNav['folderMeta'];
  seasonRows: SiteNav['seasonRows'];
  categories: SiteNav['categories'];
  redirects: SiteNav['redirects'];
  groups: Map<string, SiteGroup>;
  /** Null while nothing is published. */
  listing: SiteListing | null;
  indexRows: SiteIndexRows | null;
}

export async function buildSitePart(workspace: PublicWorkspace): Promise<SitePart> {
  const id = workspace.id;
  const [folderMeta, seasonRows, categories, redirects, groups, listing, indexRows] =
    await Promise.all([
      getPublishedFolderMeta(id),
      readPublishedSeasonTreeRows(id),
      listPublishedCategories(id),
      listPublishedRedirects(id),
      listPublishedGroups(id),
      listPublishedByWorkspace(id),
      listPublicationsForIndex(id),
    ]);
  return {
    folderMeta: [...folderMeta],
    seasonRows: seasonRowsToJson(seasonRows),
    categories,
    redirects: Object.fromEntries(redirects),
    groups,
    listing: listing.length > 0 ? listingToJson(listing) : null,
    indexRows: indexRows.length > 0 ? indexRows : null,
  };
}

/** The people part: the rankings and the competitor pages, each present only
 *  while its feature is on in the workspace. */
export interface PeoplePart {
  competitorsLink: boolean;
  competitorIndex: SiteCompetitorIndex | null;
  /** Identity id → its public timeline, for each identity with something
   *  public. */
  timelines: Map<string, CareerArc>;
  rankings: { slug: string; title: string; body: SiteRanking }[];
}

export async function buildPeoplePart(workspace: PublicWorkspace): Promise<PeoplePart> {
  const id = workspace.id;
  const identityFeature = workspace.features.includes('competitor-identity');
  const rankingFeature = workspace.features.includes('rankings');

  const [competitors, identitySlugs] = await Promise.all([
    identityFeature ? loadPublicCompetitors(id) : null,
    identityFeature && rankingFeature ? readIdentitySlugs(id) : new Set<string>(),
  ]);

  const rankings: PeoplePart['rankings'] = [];
  if (rankingFeature) {
    const publishedIds = await listPublishedSeriesIds(id);
    for (const { slug } of await listPublishedRankings(id)) {
      const ranking = await getPublishedRankingBySlug(id, slug);
      if (!ranking) continue;
      const config = filterRankingConfigSeries(ranking.config, publishedIds);
      const standings = await computeRankingStandings(id, config, { source: 'published' });
      rankings.push({
        slug,
        title: ranking.name,
        body: { kind: 'computed', name: ranking.name, config, standings },
      });
    }
    for (const { slug, name } of await listAsPublishedRankings(id)) {
      const record = await getAsPublishedRankingBySlug(id, slug);
      if (!record) continue;
      // Only sailors whose identity exists in the workspace are linked, so
      // a slug the manifest hasn't created yet never links to a 404.
      const linkable = identityFeature
        ? [
            ...new Set(
              record.table.rows
                .map((r) => r.identity)
                .filter((s): s is string => s !== null && identitySlugs.has(s)),
            ),
          ].sort()
        : [];
      rankings.push({ slug, title: name, body: { kind: 'as-published', record, linkable } });
    }
  }

  const index = competitors?.index ?? [];
  return {
    // The listing links the index only when there is one to land on.
    competitorsLink: index.length > 0,
    competitorIndex: index.length > 0 ? index : null,
    timelines: new Map((competitors?.arcs ?? []).map((arc) => [arc.id, arc])),
    rankings,
  };
}

async function readIdentitySlugs(workspaceId: string): Promise<Set<string>> {
  const rows = await getDb()
    .select({ slug: competitorIdentities.slug })
    .from(competitorIdentities)
    .where(
      and(eq(competitorIdentities.workspaceId, workspaceId), isNotNull(competitorIdentities.slug)),
    );
  return new Set(rows.map((r) => r.slug!));
}

/** Whether workspace `o` has anything public. */
const HAS_PUBLIC = sql`(
  exists (select 1 from published_series p where p.workspace_id = o.id)
  or exists (select 1 from rankings k where k.workspace_id = o.id and k.published_at is not null)
  or exists (select 1 from as_published_rankings a where a.workspace_id = o.id))`;

/** The slug a workspace's pages are under, or null when it has none. */
export async function publicSlugOf(workspaceId: string): Promise<string | null> {
  const rows = await getDb().execute<{ slug: string }>(sql`
    select slug from organization o where id = ${workspaceId} and ${HAS_PUBLIC}`);
  return rows[0]?.slug ?? null;
}

/** The instance part: the workspaces with anything public, by public slug,
 *  and the directory. */
export interface InstancePart {
  bySlug: Record<string, string>;
  directory: Directory;
}

export async function buildInstancePart(): Promise<InstancePart> {
  const workspaces = await getDb().execute<{ id: string; slug: string }>(sql`
    select id, slug from organization o where ${HAS_PUBLIC}`);
  const rows = await readDirectoryRows();
  const pages = await readPublicationPages(directoryLinkIds(rows));
  return {
    bySlug: Object.fromEntries([...workspaces].map((w) => [w.slug, w.id])),
    directory: buildDirectory(rows, pages),
  };
}
