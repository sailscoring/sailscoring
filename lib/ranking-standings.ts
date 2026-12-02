import 'server-only';

import { and, desc, eq, inArray } from 'drizzle-orm';

import { loadAsPublishedPlacements } from './archive-kit/places';
import type {
  AsPublishedRankingSource,
  AsPublishedRankingTable,
} from './archive-kit/types';

import { getDb } from './db/client';
import {
  asPublishedRankings,
  competitorIdentities,
  competitorIdentityLinks,
  competitors,
  rankings,
  series,
} from './db/schema/series';
import { seriesFileReposFor } from './postgres-repository';
import { getPublishedPlacingsBySeries, listPublishedSeriesIds } from './published-repository';
import {
  compressPlaces,
  computeRanking,
  matchesFleetFilter,
  matchesNationalityFilter,
  type RankingConfig,
  type RankingEntrant,
  type RankingResult,
} from './ranking';
import { scoreSeriesSnapshot } from './scoring-series';
import { loadSeriesSnapshot } from './series-snapshot';

/**
 * Ranking standings assembly (#209): take each series' places in a ranking's
 * config, collapse them onto competitor identities, and hand the pure engine
 * its entrants. In-app, a series is scored live through the same engine the
 * standings use, so the scorer sees the effect of work not yet published; the
 * public ladder reads the placings each series was published with instead.
 * An as-published series contributes its stored ranks either way.
 */

/** Where a ranking's places come from: the live series, scored now (the
 *  in-app view), or what each series was published with (the public page). */
export type RankingSource = 'live' | 'published';

/** One fleet's standings as the ladder reads them. */
interface FleetTable {
  fleetName: string;
  rows: Array<{ competitorId: string; rank: number | null; nationality: string | null }>;
}

export interface RankingStandingsData {
  result: RankingResult;
  /** Placed competitor rows in the ranking's series that have no identity
   *  link yet — each is a sailor the ladder can't see. Surfaced in-app so
   *  the scorer knows to reconcile, never silently absorbed. */
  unmatchedCount: number;
  /** With place recomputation on: ranked competitors skipped from place
   *  numbering because they have no nationality at all. A missing flag
   *  silently improves everyone behind it, so the scorer must see this. */
  unflaggedCount: number;
  /** Config series that exist in the workspace, in bucket order — what the
   *  ladder was actually computed over. `published` lets the in-app view say
   *  which contributors the public page won't show yet. */
  includedSeries: Array<{ id: string; name: string; published: boolean }>;
}

/** A ranking with a live public page, by its vanity slug. Null when the slug
 *  is unknown or the ranking is private — the public route 404s either way. */
export async function getPublishedRankingBySlug(
  workspaceId: string,
  slug: string,
): Promise<{
  id: string;
  name: string;
  slug: string;
  config: RankingConfig;
  publishedAt: Date;
} | null> {
  const [row] = await getDb()
    .select()
    .from(rankings)
    .where(
      and(eq(rankings.workspaceId, workspaceId), eq(rankings.slug, slug)),
    )
    .limit(1);
  if (!row || !row.publishedAt || !row.slug) return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    config: row.config,
    publishedAt: row.publishedAt,
  };
}

/** The workspace's public rankings, for the `/p/{ws}` listing's links. */
export async function listPublishedRankings(
  workspaceId: string,
): Promise<Array<{ name: string; slug: string }>> {
  const rows = await getDb()
    .select({
      name: rankings.name,
      slug: rankings.slug,
      publishedAt: rankings.publishedAt,
    })
    .from(rankings)
    .where(eq(rankings.workspaceId, workspaceId))
    .orderBy(rankings.displayOrder, rankings.createdAt);
  return rows
    .filter((r) => r.publishedAt !== null && r.slug !== null)
    .map((r) => ({ name: r.name, slug: r.slug as string }));
}

/** Restrict a config to an allow-list of series ids (the public path computes
 *  over published series only). Bucket floors then apply to what remains. */
export function filterRankingConfigSeries(
  config: RankingConfig,
  allowed: ReadonlySet<string>,
): RankingConfig {
  return {
    ...config,
    buckets: config.buckets.map((b) => ({
      ...b,
      seriesIds: b.seriesIds.filter((id) => allowed.has(id)),
    })),
  };
}

/**
 * Compute a ranking's ladder for a workspace. Series in the config that no
 * longer exist in the workspace are skipped (a deleted series just stops
 * contributing). A competitor ranked in more than one fleet of a series
 * counts their best place — one combined pool, a place is a place. A config
 * fleet filter narrows that pool first: only standings from fleets of that
 * name (in any of the config's series) feed the ladder.
 */
export async function computeRankingStandings(
  workspaceId: string,
  config: RankingConfig,
  opts: { source?: RankingSource } = {},
): Promise<RankingStandingsData> {
  const source = opts.source ?? 'live';
  const wantedIds = [
    ...new Set(config.buckets.flatMap((b) => b.seriesIds)),
  ];
  const db = getDb();
  // Workspace scoping: only this workspace's series count, whatever ids the
  // stored config carries.
  const scoped =
    wantedIds.length === 0
      ? []
      : (
          await db
            .select({
              id: series.id,
              name: series.name,
              workspaceId: series.workspaceId,
            })
            .from(series)
            .where(inArray(series.id, wantedIds))
        ).filter((r) => r.workspaceId === workspaceId);
  const presentIds = new Set(scoped.map((r) => r.id));
  const publishedIds = await listPublishedSeriesIds(workspaceId);
  const orderedIncluded = wantedIds
    .filter((id) => presentIds.has(id))
    .map((id) => ({
      id,
      name: scoped.find((r) => r.id === id)!.name,
      published: publishedIds.has(id),
    }));

  // Score each series once and collect (competitorId → best place). An
  // as-published series (ADR-010) contributes its *stored* ranks instead of
  // being scored — a place there is exactly the originally-published place.
  // With place recomputation on, places are counted among filter-matching
  // sailors only, in both paths.
  const compressNationality =
    config.recomputePlaces && config.nationality?.trim()
      ? config.nationality.trim().toUpperCase()
      : undefined;
  const { placements: storedPlacements, unflaggedCount: storedUnflagged } =
    await loadAsPublishedPlacements(db, orderedIncluded.map((s) => s.id), {
      fleetFilter: config.fleet,
      compressNationality,
    });
  const repos = seriesFileReposFor({ workspaceId });
  const published =
    source === 'published'
      ? await getPublishedPlacingsBySeries(
          orderedIncluded.map((s) => s.id).filter((id) => !storedPlacements.has(id)),
        )
      : null;
  /** A series' fleet standings: as published, or scored now. A series not
   *  yet sailed — or never published — has none. */
  const fleetTables = async (seriesId: string): Promise<FleetTable[]> => {
    if (published) {
      const byFleet = new Map<string, FleetTable>();
      for (const p of published.get(seriesId) ?? []) {
        let table = byFleet.get(p.fleetName);
        if (!table) {
          table = { fleetName: p.fleetName, rows: [] };
          byFleet.set(p.fleetName, table);
        }
        table.rows.push({ competitorId: p.competitorId, rank: p.rank, nationality: p.nationality });
      }
      return [...byFleet.values()];
    }
    const snap = await loadSeriesSnapshot(repos, seriesId);
    if (!snap || snap.races.length === 0) return [];
    return scoreSeriesSnapshot(snap).fleetStandings.map((fs) => ({
      fleetName: fs.fleet.name,
      rows: fs.standings.map((s) => ({
        competitorId: s.competitor.id,
        rank: s.rank,
        nationality: s.competitor.nationality?.trim() || null,
      })),
    }));
  };

  // competitorId → their best place, and the nationality it was placed
  // under (unknown for a stored rank, which carries none of its own).
  const placeByCompetitor = new Map<
    string,
    { seriesId: string; place: number; nationality?: string | null }
  >();
  const unflagged = new Set<string>();
  for (const { id: seriesId } of orderedIncluded) {
    const stored = storedPlacements.get(seriesId);
    if (stored) {
      for (const [competitorId, placement] of stored) {
        const prev = placeByCompetitor.get(competitorId);
        if (!prev || placement.rank < prev.place) {
          placeByCompetitor.set(competitorId, { seriesId, place: placement.rank });
        }
      }
      continue;
    }
    for (const table of await fleetTables(seriesId)) {
      if (!matchesFleetFilter(table.fleetName, config.fleet)) continue;
      const ranked = table.rows.filter(
        (r): r is FleetTable['rows'][number] & { rank: number } => r.rank !== null,
      );
      let placeFor: (r: { competitorId: string; rank: number }) => number | undefined = (r) =>
        r.rank;
      if (compressNationality) {
        for (const r of ranked) {
          if (!r.nationality) unflagged.add(r.competitorId);
        }
        const compressed = compressPlaces(
          ranked.map((r) => ({
            key: r.competitorId,
            rank: r.rank,
            matches: matchesNationalityFilter(r.nationality, compressNationality),
          })),
        );
        placeFor = (r) => compressed.get(r.competitorId);
      }
      for (const r of ranked) {
        const place = placeFor(r);
        if (place === undefined) continue;
        const prev = placeByCompetitor.get(r.competitorId);
        if (!prev || place < prev.place) {
          placeByCompetitor.set(r.competitorId, { seriesId, place, nationality: r.nationality });
        }
      }
    }
  }
  const unflaggedCount = unflagged.size + storedUnflagged;

  if (placeByCompetitor.size === 0) {
    return {
      result: computeRanking(config, []),
      unmatchedCount: 0,
      unflaggedCount,
      includedSeries: orderedIncluded,
    };
  }

  // Resolve the placed rows to identities.
  const placedIds = [...placeByCompetitor.keys()];
  // One row per identity membership: a co-owned entry (several links) credits
  // each linked identity with the full place, once per identity (#316).
  //
  // Primary memberships only (#348). Crew now carry identities too, and a
  // crew link on the same row would otherwise be credited with the boat's
  // place automatically. Whether crew should accrue ranking points is a
  // scoring-policy question for the club, not something to decide by leaving
  // a join unfiltered — so the ladder keeps crediting the slot it always did.
  const rows = await db
    .select({
      id: competitors.id,
      identityId: competitorIdentityLinks.identityId,
      nationality: competitors.nationality,
      seriesId: competitors.seriesId,
    })
    .from(competitors)
    .leftJoin(
      competitorIdentityLinks,
      and(
        eq(competitorIdentityLinks.competitorId, competitors.id),
        eq(competitorIdentityLinks.role, 'primary'),
      ),
    )
    .where(inArray(competitors.id, placedIds));

  const seriesOrder = new Map(orderedIncluded.map((s, i) => [s.id, i]));
  interface Accum {
    places: Map<string, number>;
    /** (series order, nationality) of the latest row that carried one. */
    nationality: { order: number; value: string } | null;
  }
  const byIdentity = new Map<string, Accum>();
  let unmatchedCount = 0;
  for (const row of rows) {
    const placed = placeByCompetitor.get(row.id);
    if (!placed) continue;
    if (!row.identityId) {
      unmatchedCount++;
      continue;
    }
    let acc = byIdentity.get(row.identityId);
    if (!acc) {
      acc = { places: new Map(), nationality: null };
      byIdentity.set(row.identityId, acc);
    }
    const prev = acc.places.get(placed.seriesId);
    if (prev === undefined || placed.place < prev) {
      acc.places.set(placed.seriesId, placed.place);
    }
    const order = seriesOrder.get(row.seriesId) ?? -1;
    // The nationality the place was earned under — as published, on the
    // public ladder — else the row's own.
    const nationality =
      placed.nationality !== undefined ? placed.nationality : row.nationality;
    if (
      nationality &&
      (!acc.nationality || order >= acc.nationality.order)
    ) {
      acc.nationality = { order, value: nationality };
    }
  }

  const identityRows =
    byIdentity.size === 0
      ? []
      : await db
          .select({
            id: competitorIdentities.id,
            label: competitorIdentities.label,
            slug: competitorIdentities.slug,
            club: competitorIdentities.club,
            nationality: competitorIdentities.nationality,
          })
          .from(competitorIdentities)
          .where(
            inArray(competitorIdentities.id, [...byIdentity.keys()]),
          );
  const entrants: RankingEntrant[] = identityRows.map((identity) => {
    const acc = byIdentity.get(identity.id)!;
    return {
      identityId: identity.id,
      label: identity.label,
      slug: identity.slug,
      club: identity.club,
      nationality: acc.nationality?.value ?? identity.nationality,
      places: acc.places,
    };
  });

  return {
    result: computeRanking(config, entrants),
    unmatchedCount,
    unflaggedCount,
    includedSeries: orderedIncluded,
  };
}

// ─── As-published season rankings (#309) ─────────────────────────────────────

export interface AsPublishedRankingRecord {
  id: string;
  name: string;
  slug: string;
  season: number;
  fleetLabel: string | null;
  ruleNote: string | null;
  source: AsPublishedRankingSource | null;
  table: AsPublishedRankingTable;
  rankedCount: number;
  /** Ingest content hash — doubles as the public page's ETag basis. */
  hash: string;
}

/** One as-published ranking by its public slug, or null. Always public —
 *  the archive pushes only what the association itself published. */
export async function getAsPublishedRankingBySlug(
  workspaceId: string,
  slug: string,
): Promise<AsPublishedRankingRecord | null> {
  const [row] = await getDb()
    .select()
    .from(asPublishedRankings)
    .where(
      and(
        eq(asPublishedRankings.workspaceId, workspaceId),
        eq(asPublishedRankings.slug, slug),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** The workspace's as-published rankings, newest season first — for the
 *  `/p/{ws}` listing and the in-app Rankings tab. */
export async function listAsPublishedRankings(
  workspaceId: string,
): Promise<
  Array<{ id: string; name: string; slug: string; season: number; fleetLabel: string | null }>
> {
  const rows = await getDb()
    .select({
      id: asPublishedRankings.id,
      name: asPublishedRankings.name,
      slug: asPublishedRankings.slug,
      season: asPublishedRankings.season,
      fleetLabel: asPublishedRankings.fleetLabel,
    })
    .from(asPublishedRankings)
    .where(eq(asPublishedRankings.workspaceId, workspaceId))
    .orderBy(desc(asPublishedRankings.season), asPublishedRankings.name);
  return rows;
}
