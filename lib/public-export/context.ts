/**
 * The public export refers to a series' things by name, number and `ref` —
 * never by the ids they are stored under, which mean nothing outside the
 * workspace. These are the two halves of that translation: the names an
 * export gives each id, and the ids an import mints for each name.
 *
 * Each entity's export and import (fleets.ts, competitors.ts, races.ts, …)
 * reads through one of these, so a reference is translated the same way
 * everywhere and its reverse is easy to find.
 */
import type { Competitor, Fleet } from '../types';
import type { PublicSeriesExport } from '../public-export';
import type { SeriesSnapshot } from '../series-snapshot';

/** An export's names for the ids a series stores. */
export interface ExportRefs {
  /** Fleet id → the name the export refers to it by (see {@link uniqueFleetNames}). */
  fleetNameById: Map<string, string>;
  /** Competitor id → the competitor's `ref`, its identity within the export. */
  refById: Map<string, string>;
  sailNumberById: Map<string, string>;
  raceNumberById: Map<string, number>;
  competitorById: Map<string, Competitor>;
  /** A boat's fleets by name, in the series' own fleet order. */
  fleetNames(fleetIds: readonly string[]): string[];
  /** A per-fleet point map (per-fleet RDG / DPI), re-keyed from fleet id to name. */
  perFleetByName(m: Record<string, number>): Record<string, number>;
  /** Races by number, for references held by id (redress pools). */
  raceNumbers(ids: string[] | null | undefined): number[];
}

/**
 * Fleet id → the name the export refers to it by: the fleet's own, suffixed
 * "(2)", "(3)" … where a series holds more than one fleet of that name. The
 * suffix is an export-local disambiguation, never the scorer's name for the
 * fleet — `fleets[].label` carries that whenever the two differ.
 *
 * Fleets are referred to by name throughout the export — the portable
 * identity, since internal UUIDs are not carried. A split-fleet championship
 * breaks the assumption that a name names one fleet: it mints a fresh set of
 * fleets each assignment round and reuses the labels, so a series can hold
 * two fleets called Yellow, with different boats in them. Collapsing those on
 * import destroys the reassignment, and with it the standings.
 */
function uniqueFleetNames(fleets: Fleet[]): Map<string, string> {
  const taken = new Set<string>();
  const byId = new Map<string, string>();
  for (const fleet of fleets) {
    let name = fleet.name;
    for (let n = 2; taken.has(name); n++) name = `${fleet.name} (${n})`;
    taken.add(name);
    byId.set(fleet.id, name);
  }
  return byId;
}

export function exportRefs(snapshot: Pick<SeriesSnapshot, 'fleets' | 'competitors' | 'races'>): ExportRefs {
  const { fleets, competitors, races } = snapshot;
  const fleetNameById = uniqueFleetNames(fleets);
  // The export's own competitor identity: a sail number need not name one
  // boat (two fleets may share it, and a supplied-boat championship's entries
  // carry an entry number beside the boats they are drawn), so everything
  // that points at a competitor — finishes, round overrides, sub-series pins —
  // points at her `ref` from v6.
  const refById = new Map(competitors.map((c, i) => [c.id, String(i + 1)]));
  // A boat's fleet names, in the series' own fleet order rather than in the
  // order its membership happened to be written — so the JSON agrees with the
  // published page beside it, and two boats in the same fleets export the same
  // bytes. An id no fleet answers to is kept verbatim (the importer matches on
  // it) and sorts last, having no order of its own.
  const fleetOrderById = new Map(fleets.map((f) => [f.id, f]));
  // Redress race references are held internally by race id but exported
  // positionally (by race number) so the public JSON carries no internal
  // UUIDs and stays portable.
  const raceNumberById = new Map(races.map((r) => [r.id, r.raceNumber]));
  return {
    fleetNameById,
    refById,
    sailNumberById: new Map(competitors.map((c) => [c.id, c.sailNumber])),
    raceNumberById,
    competitorById: new Map(competitors.map((c) => [c.id, c])),
    fleetNames: (fleetIds) =>
      [...fleetIds]
        .sort((a, b) => {
          const fa = fleetOrderById.get(a);
          const fb = fleetOrderById.get(b);
          if (!fa || !fb) return (fa ? 0 : 1) - (fb ? 0 : 1);
          return fa.displayOrder - fb.displayOrder || fa.name.localeCompare(fb.name);
        })
        .map((id) => fleetNameById.get(id) ?? id),
    perFleetByName: (m) =>
      Object.fromEntries(
        Object.entries(m).map(([fleetId, v]) => [fleetNameById.get(fleetId) ?? fleetId, v]),
      ),
    raceNumbers: (ids) =>
      (ids ?? []).map((id) => raceNumberById.get(id)).filter((n): n is number => n != null),
  };
}

/** The ids an import mints for an export's names, numbers and refs. */
export interface ImportIds {
  /** Mints every id the import writes, in the order it writes them. */
  newId: () => string;
  seriesId: string;
  /** The import's one timestamp, for createdAt and the like. */
  now: number;
  fleetIdByName: Map<string, string>;
  raceIdByNumber: Map<number, string>;
  /** From v6 each competitor carries a `ref`, and everything pointing at one
   *  uses it; the sail-number maps below are how older exports are read. */
  competitorIdByRef: Map<string, string>;
  /** Keyed by sail number and fleet names, to tell apart boats in different
   *  fleets that share a sail number. */
  competitorIdBySailFleet: Map<string, string>;
  /** Every competitor sailing a number, for finishes, which carry no fleet. */
  competitorIdsBySail: Map<string, string[]>;
  competitorIdOf: Map<PublicSeriesExport['competitors'][number], string>;
  /** Sub-series by name, in the order the races first name them. */
  subSeriesIdByName: Map<string, string>;
  /** The fleets named, those that resolve. */
  fleetIds(names: string[]): string[];
  /** A per-fleet point map, re-keyed from fleet name onto the new fleet ids.
   *  Entries whose fleet no longer resolves are dropped (the scoring engine
   *  then treats that fleet as a gap). */
  perFleetToNewIds(m: Record<string, number>): Record<string, number>;
  /** Races by id for positional references; null when none resolve. */
  raceIds(numbers: number[] | null | undefined): string[] | null;
}

export function competitorKey(sailNumber: string, fleetNames: string[]): string {
  return `${sailNumber}\0${[...fleetNames].sort().join('\0')}`;
}

/**
 * Mint the ids an import writes under, up front: race ids especially, since
 * series-level references and redress pools name races by number and may
 * point forward. Ids are minted in a fixed order — competitors, fleets,
 * races, sub-series — so a caller with a deterministic `newId` (the spectator
 * viewer) gets the same series every time it reads the same file.
 */
export function mintImportIds(
  data: PublicSeriesExport,
  base: { newId: () => string; seriesId: string; now: number },
): ImportIds {
  const { newId } = base;
  const competitorIdBySailFleet = new Map<string, string>();
  const competitorIdsBySail = new Map<string, string[]>();
  const competitorIdByRef = new Map<string, string>();
  const competitorIdOf = new Map<PublicSeriesExport['competitors'][number], string>();
  for (const c of data.competitors) {
    const id = newId();
    competitorIdOf.set(c, id);
    if (c.ref) competitorIdByRef.set(c.ref, id);
    competitorIdBySailFleet.set(competitorKey(c.sailNumber, c.fleetNames), id);
    const arr = competitorIdsBySail.get(c.sailNumber);
    if (arr) arr.push(id);
    else competitorIdsBySail.set(c.sailNumber, [id]);
  }

  const fleetIdByName = new Map<string, string>();
  for (const f of data.fleets) fleetIdByName.set(f.name, newId());

  const raceIdByNumber = new Map(data.races.map((r) => [r.raceNumber, newId()]));

  // Sub-series are rebuilt from the per-race names, in first-appearance order.
  const subSeriesIdByName = new Map<string, string>();
  for (const race of data.races) {
    for (const name of race.subSeries ?? []) {
      if (!subSeriesIdByName.has(name)) subSeriesIdByName.set(name, newId());
    }
  }

  return {
    ...base,
    fleetIdByName,
    raceIdByNumber,
    competitorIdByRef,
    competitorIdBySailFleet,
    competitorIdsBySail,
    competitorIdOf,
    subSeriesIdByName,
    fleetIds: (names) =>
      names.map((n) => fleetIdByName.get(n)).filter((id): id is string => id != null),
    perFleetToNewIds: (m) =>
      Object.fromEntries(
        Object.entries(m).flatMap(([name, v]) => {
          const id = fleetIdByName.get(name);
          return id ? [[id, v] as [string, number]] : [];
        }),
      ),
    raceIds: (numbers) => {
      const ids = (numbers ?? [])
        .map((n) => raceIdByNumber.get(n))
        .filter((id): id is string => id != null);
      return ids.length > 0 ? ids : null;
    },
  };
}
