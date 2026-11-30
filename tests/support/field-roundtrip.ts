/**
 * Field-by-field comparison of a {@link fullSeries} against what a format
 * wrote back, for the format round-trip tests.
 *
 * Formats mint fresh ids for everything they write, so the written entities
 * are first matched to their originals by a natural key (a fleet by name, a
 * race by number, …) and every id inside them is translated back. Then each
 * field of each fully-populated entity must either arrive unchanged or be on
 * the format's list of fields it leaves out — and a field on that list must
 * really be left out, so the list can't go stale.
 */
import { expect } from 'vitest';
import type { SeriesSnapshot } from '@/lib/series-snapshot';
import type { FullSeries } from './full-series';

type Full = FullSeries['full'];
export type EntityName = keyof Full;

/** Per entity, the fields a format doesn't carry, each with the reason — or,
 *  as a bare reason, the whole entity. */
export type NotCarried = {
  [E in EntityName]?: Partial<Record<keyof Full[E], string>> | string;
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** Written id → original id, by matching each written entity to its source. */
function idMap(source: SeriesSnapshot, out: SeriesSnapshot): Map<string, string> {
  const map = new Map<string, string>([[out.series.id, source.series.id]]);
  const match = <T extends { id: string }>(src: T[], dst: T[], key: (v: T) => string) => {
    const byKey = new Map(src.map((v) => [key(v), v.id]));
    for (const v of dst) {
      const original = byKey.get(key(v));
      if (original) map.set(v.id, original);
    }
  };
  match(source.fleets, out.fleets, (f) => f.name);
  match(source.competitors, out.competitors, (c) => c.sailNumber);
  match(source.races, out.races, (r) => String(r.raceNumber));
  match(source.subSeries, out.subSeries, (s) => s.name);
  // Prizes and officials carry ids of their own, which a format without ids
  // mints afresh.
  match(source.series.prizes ?? [], out.series.prizes ?? [], (p) => p.name);
  const officials = (s: SeriesSnapshot) => [
    ...(s.series.officials ?? []),
    ...s.races.flatMap((r) => r.officials ?? []),
  ];
  match(officials(source), officials(out), (o) => `${o.role}|${o.name}`);
  // Children of races and competitors are keyed by their (translated) parents.
  const orig = (id: string | null) => (id ? (map.get(id) ?? id) : '');
  for (const s of out.raceStarts) {
    const twin = source.raceStarts.find((o) => o.raceId === orig(s.raceId) && o.startTime === s.startTime);
    if (twin) map.set(s.id, twin.id);
  }
  for (const f of out.finishes) {
    const twin = source.finishes.find(
      (o) => o.raceId === orig(f.raceId) && o.competitorId === orig(f.competitorId),
    );
    if (twin) map.set(f.id, twin.id);
  }
  for (const r of out.ratingOverrides) {
    const twin = source.ratingOverrides.find(
      (o) => o.raceId === orig(r.raceId) && o.competitorId === orig(r.competitorId) && o.field === r.field,
    );
    if (twin) map.set(r.id, twin.id);
  }
  return map;
}

/** `value` with every id in it — string values and object keys — translated. */
function translateIds<T>(value: T, map: Map<string, string>): T {
  const tr = (s: string) => s.replace(UUID, (m) => map.get(m) ?? m);
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return tr(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [tr(k), walk(x)]));
    }
    return v;
  };
  return walk(value) as T;
}

const LISTS: Record<Exclude<EntityName, 'series'>, keyof SeriesSnapshot> = {
  fleet: 'fleets',
  competitor: 'competitors',
  race: 'races',
  raceStart: 'raceStarts',
  finish: 'finishes',
  subSeries: 'subSeries',
  ratingOverride: 'ratingOverrides',
};

/**
 * Assert that every field of every fully-populated entity in `source` arrived
 * in `out`, except the ones `notCarried` lists for `format` — which must not
 * have arrived.
 */
export function expectEveryFieldCarried(
  format: string,
  source: FullSeries,
  written: SeriesSnapshot,
  notCarried: NotCarried,
): void {
  const out = translateIds(written, idMap(source, written));
  for (const entity of Object.keys(source.full) as EntityName[]) {
    const original = source.full[entity] as unknown as Record<string, unknown>;
    const arrived = (
      entity === 'series'
        ? out.series
        : (out[LISTS[entity]] as { id: string }[]).find((v) => v.id === original.id)
    ) as Record<string, unknown> | undefined;
    const rule = notCarried[entity];
    if (typeof rule === 'string') {
      expect.soft(arrived, `${format}: ${entity} is listed as not carried (${rule}), but it arrives`).toBeUndefined();
      continue;
    }
    expect(arrived, `${format}: the full ${entity} didn't arrive at all`).toBeDefined();
    const skipped = (rule ?? {}) as Record<string, string>;
    for (const field of Object.keys(original)) {
      const label = `${format}: ${entity}.${field}`;
      if (field in skipped) {
        expect.soft(
          arrived![field],
          `${label} is listed as not carried (${skipped[field]}), but it arrives — take it off the list`,
        ).not.toEqual(original[field]);
      } else {
        expect.soft(arrived![field], `${label} was lost or changed`).toEqual(original[field]);
      }
    }
  }
}
