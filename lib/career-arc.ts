import 'server-only';

import { loadAsPublishedPlacements } from './archive-kit/places';
import { getDb } from './db/client';
import { asPublishedRankings } from './db/schema/series';
import { eq } from 'drizzle-orm';
import {
  getIdentityArc,
  listIdentitiesWithArcs,
  type ArcEntry,
  type IdentityWithArc,
} from './competitor-identity-repository';
import {
  publishedArcEntries,
  publishedCompetitors,
  type PublishedCompetitor,
} from './published-placings';
import {
  toCompetitorIndexEntries,
  type CompetitorIndexEntry,
} from './published-competitor-index';
import {
  getPublishedPathsBySeries,
  getPublishedPlacingsOfCompetitors,
  getWorkspacePublishedPlacings,
  listPublishedSeriesIds,
} from './published-repository';

/**
 * Career-arc data assembly (#212): an identity's public arc, with each entry
 * enriched by the competitor's finishing position in that series. Public is
 * published: an entry counts only once its series is published with the
 * competitor in it, and shows the placing and the fields it was published
 * with (`published_placings`), so an edit made since never shows here before
 * the scorer publishes it. An as-published series (ADR-010) reads its stored
 * ranks.
 */

/** A competitor's finishing position in one series. Nulls when not rankable —
 *  a series with no race sailed, or a competitor with no place in it. */
export interface ArcPlacement {
  /** Finishing rank within the fleet (1 = first), or null if not placed. */
  rank: number | null;
  /** Number of boats in that fleet's standings (the "of N"). */
  fleetSize: number | null;
  /** Fleet name, only when the series has more than one fleet (otherwise the
   *  series name already says which fleet it is). */
  fleetName: string | null;
}

/** An arc entry plus where the competitor finished in that series, and the
 *  public path its results are published at (`{slug}` or `{slug}/{folder}` —
 *  see `publicationPath`). The public arc only includes published series, so
 *  this is non-null in practice; the type keeps `null` for the field's general
 *  shape. */
export interface CareerArcEntry extends ArcEntry, ArcPlacement {
  publishedPath: string | null;
}

/** An identity's arc with per-event placements. */
export interface CareerArc extends Omit<IdentityWithArc, 'entries'> {
  entries: CareerArcEntry[];
  /** Season-ranking achievements (#309): the identity's rows in the
   *  workspace's as-published rankings — "Ranked 3rd of 44". Only the
   *  published record feeds the arc; live computed ladders don't. */
  rankingEntries: CareerArcRankingEntry[];
}

export interface CareerArcRankingEntry {
  rankingId: string;
  name: string;
  slug: string;
  season: number;
  fleetLabel: string | null;
  rank: number | null;
  rankLabel: string;
  rankedCount: number;
}

/**
 * Every identity in the workspace with only the public part of its arc —
 * what {@link getCareerArc} shows, for the public competitor index.
 */
export async function listPublicIdentityArcs(workspaceId: string): Promise<IdentityWithArc[]> {
  const [identities, publishedIds, placings] = await Promise.all([
    listIdentitiesWithArcs(workspaceId),
    listPublishedSeriesIds(workspaceId),
    getWorkspacePublishedPlacings(workspaceId),
  ]);
  const published = publishedCompetitors(placings);
  return identities.map((identity) => ({
    ...identity,
    entries: publishedArcEntries(identity.entries, publishedIds, published),
  }));
}

/**
 * One identity's public career arc with finishing positions, or null if the
 * identity isn't in the workspace. Nothing is scored: the placings are read
 * as they were published.
 */
export async function getCareerArc(
  workspaceId: string,
  identityId: string,
): Promise<CareerArc | null> {
  const identity = await getIdentityArc(workspaceId, identityId);
  if (!identity) return null;

  const publishedPaths = await getPublishedPathsBySeries(
    workspaceId,
    identity.entries.map((e) => e.seriesId),
  );
  const placings = await getPublishedPlacingsOfCompetitors(
    workspaceId,
    identity.entries.filter((e) => !e.asPublished).map((e) => e.competitorId),
  );
  const published = publishedCompetitors(placings);
  const { placements: storedPlacements } = await loadAsPublishedPlacements(
    getDb(),
    asPublishedSeriesOnRecord([identity], publishedPaths, published),
  );
  const rankingRows = identity.slug ? await readAsPublishedRankingRows(workspaceId) : [];
  return assembleCareerArc(identity, { publishedPaths, published, storedPlacements, rankingRows });
}

/**
 * Every identity in the workspace with something public — its timeline as
 * {@link getCareerArc} gives it — and the public competitor index, from a
 * handful of reads for the whole workspace rather than several per identity.
 * The public site snapshot is built from this.
 */
export async function loadPublicCompetitors(workspaceId: string): Promise<{
  arcs: CareerArc[];
  index: CompetitorIndexEntry[];
}> {
  const identities = await listIdentitiesWithArcs(workspaceId);
  const seriesIds = [...new Set(identities.flatMap((i) => i.entries.map((e) => e.seriesId)))];
  const [publishedPaths, placings, rankingRows] = await Promise.all([
    getPublishedPathsBySeries(workspaceId, seriesIds),
    getWorkspacePublishedPlacings(workspaceId),
    readAsPublishedRankingRows(workspaceId),
  ]);
  const published = publishedCompetitors(placings);
  const { placements: storedPlacements } = await loadAsPublishedPlacements(
    getDb(),
    asPublishedSeriesOnRecord(identities, publishedPaths, published),
  );
  const inputs = { publishedPaths, published, storedPlacements, rankingRows };
  const arcs = identities
    .map((identity) => assembleCareerArc(identity, inputs))
    .filter((arc) => arc.entries.length > 0 || arc.rankingEntries.length > 0);

  const publishedIds = new Set(publishedPaths.keys());
  const index = toCompetitorIndexEntries(
    identities.map((identity) => ({
      ...identity,
      entries: publishedArcEntries(identity.entries, publishedIds, published),
    })),
    publishedIds,
    rankingSeasonsBySlug(rankingRows),
  );
  return { arcs, index };
}

/** Each identity slug's seasons in the workspace's as-published rankings:
 *  what the public competitor index adds to a competitor's years. */
export function rankingSeasonsBySlug(
  rankingRows: readonly Pick<AsPublishedRankingRow, 'season' | 'table'>[],
): Map<string, number[]> {
  const bySlug = new Map<string, number[]>();
  for (const r of rankingRows) {
    for (const row of r.table.rows) {
      if (!row.identity) continue;
      const seasons = bySlug.get(row.identity) ?? [];
      seasons.push(r.season);
      bySlug.set(row.identity, seasons);
    }
  }
  return bySlug;
}

type AsPublishedRankingRow = Awaited<ReturnType<typeof readAsPublishedRankingRows>>[number];

/** The workspace's as-published rankings with their tables. Volumes are
 *  small (tens of rankings), so rows are matched to identities in memory
 *  rather than teaching the DB about jsonb row shapes. */
async function readAsPublishedRankingRows(workspaceId: string) {
  return getDb()
    .select({
      id: asPublishedRankings.id,
      name: asPublishedRankings.name,
      slug: asPublishedRankings.slug,
      season: asPublishedRankings.season,
      fleetLabel: asPublishedRankings.fleetLabel,
      rankedCount: asPublishedRankings.rankedCount,
      table: asPublishedRankings.table,
    })
    .from(asPublishedRankings)
    .where(eq(asPublishedRankings.workspaceId, workspaceId));
}

/** The as-published series whose stored ranks the given identities' public
 *  entries need. */
function asPublishedSeriesOnRecord(
  identities: readonly IdentityWithArc[],
  publishedPaths: ReadonlyMap<string, string>,
  published: ReadonlyMap<string, PublishedCompetitor>,
): string[] {
  const publishedIds = new Set(publishedPaths.keys());
  const ids = new Set<string>();
  for (const identity of identities) {
    for (const e of publishedArcEntries(identity.entries, publishedIds, published)) {
      if (e.asPublished) ids.add(e.seriesId);
    }
  }
  return [...ids];
}

/**
 * One identity's public arc from what was read for it. Public = published:
 * an unpublished series is the club's explicit "not public", so it must not
 * surface here at all — not even as a placing-only row — and nor does a
 * competitor entered since the series was last published. The year span is
 * recomputed from what survives, since the identity's first/last year span
 * every entry. As-published series (ADR-010) carry their places in the
 * stored results.
 */
function assembleCareerArc(
  identity: IdentityWithArc,
  inputs: {
    publishedPaths: ReadonlyMap<string, string>;
    published: ReadonlyMap<string, PublishedCompetitor>;
    storedPlacements: ReadonlyMap<string, ReadonlyMap<string, ArcPlacement>>;
    rankingRows: readonly AsPublishedRankingRow[];
  },
): CareerArc {
  const { publishedPaths, published, storedPlacements, rankingRows } = inputs;
  const onRecord = publishedArcEntries(
    identity.entries,
    new Set(publishedPaths.keys()),
    published,
  );

  const unplaced: ArcPlacement = { rank: null, fleetSize: null, fleetName: null };
  const entries: CareerArcEntry[] = onRecord.map(({ published: record, ...entry }) => {
    const placement: ArcPlacement = record
      ? { rank: record.rank, fleetSize: record.fleetSize, fleetName: record.fleetName }
      : (storedPlacements.get(entry.seriesId)?.get(entry.competitorId) ?? unplaced);
    return {
      ...entry,
      ...placement,
      publishedPath: publishedPaths.get(entry.seriesId) ?? null,
    };
  });

  const years = entries.map((e) => e.year).filter((y): y is number => y != null);
  const firstYear = years.length ? Math.min(...years) : null;
  const lastYear = years.length ? Math.max(...years) : null;

  // Season-ranking achievements: every as-published ranking row carrying
  // this identity's slug.
  const rankingEntries: CareerArcRankingEntry[] = [];
  if (identity.slug) {
    for (const r of rankingRows) {
      const row = r.table.rows.find((x) => x.identity === identity.slug);
      if (!row) continue;
      rankingEntries.push({
        rankingId: r.id,
        name: r.name,
        slug: r.slug,
        season: r.season,
        fleetLabel: r.fleetLabel,
        rank: row.rank,
        rankLabel: row.rankLabel,
        rankedCount: r.rankedCount,
      });
    }
    rankingEntries.sort((a, b) => b.season - a.season || a.name.localeCompare(b.name));
  }

  const rankingYears = rankingEntries.map((r) => r.season);
  const allFirst = [...years, ...rankingYears];
  const arcFirst = allFirst.length ? Math.min(...allFirst) : null;
  const arcLast = allFirst.length ? Math.max(...allFirst) : null;

  return {
    ...identity,
    entries,
    rankingEntries,
    firstYear: arcFirst ?? firstYear,
    lastYear: arcLast ?? lastYear,
  };
}
