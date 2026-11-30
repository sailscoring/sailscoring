/**
 * An in-memory store behind the repository bundles the `.sailscoring` file
 * replays and the public-export import write through, for tests that need to
 * see everything a replay wrote without a database.
 *
 * It implements only what those code paths call; anything else throws, so a
 * replay that starts using another method fails loudly rather than silently
 * doing nothing.
 */
import type { ImportRepos } from '@/lib/public-export';
import type { SeriesFileRepos } from '@/lib/series-file';
import type { SeriesSnapshot } from '@/lib/series-snapshot';
import type {
  Competitor,
  Finish,
  Fleet,
  Race,
  RaceRatingOverride,
  RaceStart,
  Series,
  SubSeries,
} from '@/lib/types';

export interface MemorySeriesStore {
  series: Map<string, Series>;
  fleets: Map<string, Fleet>;
  competitors: Map<string, Competitor>;
  races: Map<string, Race>;
  raceStarts: Map<string, RaceStart>;
  finishes: Map<string, Finish>;
  subSeries: Map<string, SubSeries>;
  ratingOverrides: Map<string, RaceRatingOverride>;
}

export interface MemorySeriesRepos {
  store: MemorySeriesStore;
  repos: SeriesFileRepos & ImportRepos;
  /** One series as a snapshot, read back the way the export paths read it. */
  snapshot(seriesId: string): SeriesSnapshot;
}

const clone = <T>(v: T): T => structuredClone(v);

export function memorySeriesRepos(seed?: SeriesSnapshot): MemorySeriesRepos {
  const store: MemorySeriesStore = {
    series: new Map(),
    fleets: new Map(),
    competitors: new Map(),
    races: new Map(),
    raceStarts: new Map(),
    finishes: new Map(),
    subSeries: new Map(),
    ratingOverrides: new Map(),
  };

  const raceIdsOf = (seriesId: string) =>
    new Set([...store.races.values()].filter((r) => r.seriesId === seriesId).map((r) => r.id));
  const bySeries = <T extends { seriesId: string }>(m: Map<string, T>, seriesId: string) =>
    [...m.values()].filter((v) => v.seriesId === seriesId).map(clone);
  const byRaces = <T extends { raceId: string }>(m: Map<string, T>, raceIds: Set<string>) =>
    [...m.values()].filter((v) => raceIds.has(v.raceId)).map(clone);
  const put = <T extends { id: string }>(m: Map<string, T>) => async (v: T) => {
    m.set(v.id, clone(v));
    return clone(v);
  };
  const putMany = <T extends { id: string }>(m: Map<string, T>) => async (vs: T[]) => {
    for (const v of vs) m.set(v.id, clone(v));
  };
  const dropWhere = <T>(m: Map<string, T>, pred: (v: T) => boolean) => {
    for (const [k, v] of m) if (pred(v)) m.delete(k);
  };

  if (seed) {
    store.series.set(seed.series.id, clone(seed.series));
    for (const f of seed.fleets) store.fleets.set(f.id, clone(f));
    for (const c of seed.competitors) store.competitors.set(c.id, clone(c));
    for (const r of seed.races) store.races.set(r.id, clone(r));
    for (const s of seed.raceStarts) store.raceStarts.set(s.id, clone(s));
    for (const f of seed.finishes) store.finishes.set(f.id, clone(f));
    for (const s of seed.subSeries) store.subSeries.set(s.id, clone(s));
    for (const o of seed.ratingOverrides) store.ratingOverrides.set(o.id, clone(o));
  }

  const repos = {
    seriesRepo: {
      get: async (id: string) => (store.series.has(id) ? clone(store.series.get(id)!) : undefined),
      save: put(store.series),
    },
    fleetRepo: {
      listBySeries: async (seriesId: string) => bySeries(store.fleets, seriesId),
      save: put(store.fleets),
      saveMany: putMany(store.fleets),
    },
    competitorRepo: {
      listBySeries: async (seriesId: string) => bySeries(store.competitors, seriesId),
      save: put(store.competitors),
      saveMany: putMany(store.competitors),
    },
    raceRepo: {
      listBySeries: async (seriesId: string) => bySeries(store.races, seriesId),
      save: put(store.races),
    },
    subSeriesRepo: {
      listBySeries: async (seriesId: string) => bySeries(store.subSeries, seriesId),
      save: put(store.subSeries),
      saveMany: putMany(store.subSeries),
    },
    raceStartRepo: {
      listBySeries: async (seriesId: string) => byRaces(store.raceStarts, raceIdsOf(seriesId)),
      listByRace: async (raceId: string) => byRaces(store.raceStarts, new Set([raceId])),
      save: put(store.raceStarts),
      saveMany: putMany(store.raceStarts),
    },
    finishRepo: {
      listBySeries: async (seriesId: string) => byRaces(store.finishes, raceIdsOf(seriesId)),
      listByRace: async (raceId: string) => byRaces(store.finishes, new Set([raceId])),
      save: put(store.finishes),
      saveMany: putMany(store.finishes),
    },
    raceRatingOverrideRepo: {
      listBySeries: async (seriesId: string) => byRaces(store.ratingOverrides, raceIdsOf(seriesId)),
      listByRaces: async (raceIds: string[]) => byRaces(store.ratingOverrides, new Set(raceIds)),
      saveMany: putMany(store.ratingOverrides),
    },
    listSeriesNames: async (opts?: { excludeId?: string }) =>
      [...store.series.values()].filter((s) => s.id !== opts?.excludeId).map((s) => s.name),
    deleteSeriesChildren: async (seriesId: string) => {
      const raceIds = raceIdsOf(seriesId);
      dropWhere(store.finishes, (f) => raceIds.has(f.raceId));
      dropWhere(store.raceStarts, (s) => raceIds.has(s.raceId));
      dropWhere(store.ratingOverrides, (o) => raceIds.has(o.raceId));
      dropWhere(store.races, (r) => r.seriesId === seriesId);
      dropWhere(store.competitors, (c) => c.seriesId === seriesId);
      dropWhere(store.fleets, (f) => f.seriesId === seriesId);
      dropWhere(store.subSeries, (s) => s.seriesId === seriesId);
    },
  };

  // Any method a replay calls that isn't implemented above throws by name.
  const strict = <T extends object>(name: string, target: T): T =>
    new Proxy(target, {
      get(t, prop, recv) {
        if (prop in t || typeof prop === 'symbol' || prop === 'then') return Reflect.get(t, prop, recv);
        throw new Error(`memorySeriesRepos: ${name}.${String(prop)} is not implemented`);
      },
    });
  const strictRepos = Object.fromEntries(
    Object.entries(repos).map(([k, v]) => [k, typeof v === 'object' ? strict(k, v) : v]),
  ) as unknown as SeriesFileRepos & ImportRepos;

  return {
    store,
    repos: strictRepos,
    snapshot(seriesId: string): SeriesSnapshot {
      const series = store.series.get(seriesId);
      if (!series) throw new Error(`no series ${seriesId}`);
      const raceIds = raceIdsOf(seriesId);
      return {
        series: clone(series),
        fleets: bySeries(store.fleets, seriesId).sort((a, b) => a.displayOrder - b.displayOrder),
        competitors: bySeries(store.competitors, seriesId),
        races: bySeries(store.races, seriesId).sort((a, b) => a.raceNumber - b.raceNumber),
        subSeries: bySeries(store.subSeries, seriesId).sort((a, b) => a.displayOrder - b.displayOrder),
        raceStarts: byRaces(store.raceStarts, raceIds),
        finishes: byRaces(store.finishes, raceIds),
        ratingOverrides: byRaces(store.ratingOverrides, raceIds),
      };
    },
  };
}
