/**
 * A publication's placings as published: where each competitor finished in
 * the series' whole-series standings, and the competitor fields the public
 * ranking ladder, competitor timelines and competitor index show, captured at
 * publish so those pages say what the scorer published rather than whatever
 * the live series holds at the time of the request.
 *
 * Pure: the capture works on standings already scored, and the follow-the-
 * pages rule on page lists. The rows are stored in `published_placings`.
 */

import { resolvePublishingGroups } from './publishing-groups';
import type { FleetStandingsResult } from './scoring';
import type { Fleet, PublishingGroup } from './types';

/** One competitor's place in one fleet's standings, as published. */
export interface PublishedPlacing {
  competitorId: string;
  fleetName: string;
  /** Null when no race had been sailed: everyone is unplaced. */
  rank: number | null;
  fleetSize: number | null;
  /** The series was scored as more than one fleet, so the placing names its
   *  fleet where the series name doesn't already say it. */
  multiFleet: boolean;
  sailNumber: string;
  names: string[];
  clubs: string[];
  nationality: string | null;
  age: number | null;
}

/**
 * Every competitor's placing in the series' whole-series standings — the
 * standings the published pages were built from. A series with no race sailed
 * places nobody, as its pages do: they list the entrants unranked.
 */
export function placingsOf(
  standings: Pick<FleetStandingsResult, 'fleetStandings'>,
  opts: { hasRaces: boolean; multiFleet: boolean },
): PublishedPlacing[] {
  const byKey = new Map<string, PublishedPlacing>();
  for (const fs of standings.fleetStandings) {
    for (const s of fs.standings) {
      const c = s.competitor;
      const key = `${c.id}\u0000${fs.fleet.name}`;
      const placing: PublishedPlacing = {
        competitorId: c.id,
        fleetName: fs.fleet.name,
        rank: opts.hasRaces ? s.rank : null,
        fleetSize: opts.hasRaces ? fs.standings.length : null,
        multiFleet: opts.multiFleet,
        sailNumber: c.sailNumber ?? '',
        names: c.names ?? [],
        clubs: c.clubs ?? [],
        nationality: c.nationality?.trim() || null,
        age: c.age ?? null,
      };
      const prev = byKey.get(key);
      if (!prev || (placing.rank ?? Infinity) < (prev.rank ?? Infinity)) {
        byKey.set(key, placing);
      }
    }
  }
  return [...byKey.values()];
}

// ---- Following the pages ----

/** The fleets whose standings a page shows: every fleet, or a named set. */
export type FleetCoverage = 'all' | ReadonlySet<string>;

const NONE: FleetCoverage = new Set<string>();

/** A published page, as far as the coverage rule needs to know it — the
 *  stored page and a freshly built one both fit. */
export interface CoveragePage {
  fleetName: string;
  isDefault?: boolean;
  isNamedPage?: boolean;
  isPrizes?: boolean;
  isEntryList?: boolean;
  isSchedule?: boolean;
  isAuxiliary?: boolean;
}

/** Each publishing group's page name and the fleets it carries, for
 *  {@link pageCoverage}. A group over every fleet covers them all, including
 *  the synthetic fleet a series without fleet rows scores. */
export function groupCoverage(
  groups: PublishingGroup[] | undefined,
  fleets: Fleet[],
): Map<string, FleetCoverage> {
  return new Map(
    resolvePublishingGroups(groups, fleets).map(({ group, fleets: members }) => [
      group.name.trim(),
      group.fleetMode === 'all' ? 'all' : new Set(members.map((f) => f.name)),
    ]),
  );
}

/**
 * The fleets a page shows the standings of. The lone default page — a
 * single-fleet series' standings, or a championship's — shows every fleet; a
 * publishing group's combined page shows its members; a fleet's page (or a
 * sub-series page of that fleet) shows that fleet. The prize sheet, entry
 * list, schedule, a championship's race results and other supporting pages
 * show no standings.
 */
export function pageCoverage(
  page: CoveragePage,
  groups: ReadonlyMap<string, FleetCoverage>,
): FleetCoverage {
  if (page.isPrizes || page.isEntryList || page.isSchedule || page.isAuxiliary) return NONE;
  if (page.isDefault) return 'all';
  // A page named for itself that isn't the default one: a championship's
  // race results, which are races, not standings.
  if (page.isNamedPage) return NONE;
  return groups.get(page.fleetName) ?? new Set([page.fleetName]);
}

/** The union of several pages' coverage. */
export function coverageOf(
  pages: readonly CoveragePage[],
  groups: ReadonlyMap<string, FleetCoverage>,
): FleetCoverage {
  const fleets = new Set<string>();
  for (const page of pages) {
    const c = pageCoverage(page, groups);
    if (c === 'all') return 'all';
    for (const f of c) fleets.add(f);
  }
  return fleets;
}

function covers(coverage: FleetCoverage, fleetName: string): boolean {
  return coverage === 'all' || coverage.has(fleetName);
}

/**
 * The placings a publication holds after a publish. They follow the pages a
 * fleet at a time, as the published view does: the fleets whose pages this
 * publish built take their placings from it, the fleets whose live pages it
 * left alone keep the ones they had, and a fleet with no live page keeps
 * none. So a fleet the scorer left unticked keeps saying what was published,
 * and its unpublished standings never reach the ranking or a timeline.
 */
export function followPages(
  previous: readonly PublishedPlacing[],
  next: readonly PublishedPlacing[],
  built: FleetCoverage,
  live: FleetCoverage,
): PublishedPlacing[] {
  return [
    ...next.filter((p) => covers(built, p.fleetName)),
    ...previous.filter((p) => !covers(built, p.fleetName) && covers(live, p.fleetName)),
  ];
}
