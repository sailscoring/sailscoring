/**
 * A sub-series as the Races tab's editor drafts it, and back: the selections
 * the dialog holds as sets, and the fields a sub-series stores. Its discard
 * rule and entry pins are drafted beside these and travel separately.
 */
import type { Race, RaceFleetExclusion, StartingHandicapSource, SubSeries } from './types';

export interface SubSeriesDraft {
  name: string;
  raceIds: Set<string>;
  /** The fleets it scores; every fleet means all of them. */
  fleetIds: Set<string>;
  /** Races struck for one fleet, as {@link exclusionKey}s. */
  excludedPairs: Set<string>;
  /** The sub-series whose handicaps it continues, or '' to start from base. */
  carryFromId: string;
}

/** A race struck for one fleet within the sub-series, as the draft keys it. */
export function exclusionKey(raceId: string, fleetId: string): string {
  return `${raceId}::${fleetId}`;
}

/** The draft for editing `ss`, or for a new sub-series when it is null: no
 *  races, every fleet, nothing struck, base handicaps. */
export function subSeriesDraft(ss: SubSeries | null, allFleetIds: string[]): SubSeriesDraft {
  if (!ss) {
    return { name: '', raceIds: new Set(), fleetIds: new Set(allFleetIds), excludedPairs: new Set(), carryFromId: '' };
  }
  return {
    name: ss.name,
    raceIds: new Set(ss.raceIds),
    fleetIds: new Set(ss.fleetIds ?? allFleetIds),
    excludedPairs: new Set((ss.raceFleetExclusions ?? []).map((ex) => exclusionKey(ex.raceId, ex.fleetId))),
    carryFromId: ss.startingHandicapSource === 'continue' ? ss.continueFromSubSeriesId ?? '' : '',
  };
}

export interface SubSeriesDraftFields {
  name: string;
  /** In race order, whatever order they were picked in. */
  raceIds: string[];
  /** Absent when every fleet is picked: the server stores "all" that way. */
  fleetIds: string[] | undefined;
  raceFleetExclusions: RaceFleetExclusion[];
  startingHandicapSource: StartingHandicapSource;
  continueFromSubSeriesId: string | null;
}

/**
 * The fields the draft stores, or why it can't be saved. A strike only means
 * something for a race the sub-series has and a fleet it scores, so the rest
 * are dropped.
 */
export function subSeriesDraftFields(
  draft: SubSeriesDraft,
  races: readonly Race[],
  allFleetIds: string[],
): { error: string } | { fields: SubSeriesDraftFields } {
  const name = draft.name.trim();
  if (!name) return { error: 'Enter a name for the sub-series.' };
  const raceIds = races.filter((r) => draft.raceIds.has(r.id)).map((r) => r.id);
  const scopedFleetIds = allFleetIds.filter((id) => draft.fleetIds.has(id));
  const fleetIds =
    scopedFleetIds.length > 0 && scopedFleetIds.length < allFleetIds.length
      ? scopedFleetIds
      : undefined;
  const effectiveFleetIds = new Set(fleetIds ?? allFleetIds);
  const selectedRaces = new Set(raceIds);
  const raceFleetExclusions = [...draft.excludedPairs]
    .map((key) => {
      const [raceId, fleetId] = key.split('::');
      return { raceId, fleetId };
    })
    .filter((ex) => selectedRaces.has(ex.raceId) && effectiveFleetIds.has(ex.fleetId));
  return {
    fields: {
      name,
      raceIds,
      fleetIds,
      raceFleetExclusions,
      startingHandicapSource: draft.carryFromId ? 'continue' : 'base',
      continueFromSubSeriesId: draft.carryFromId || null,
    },
  };
}
