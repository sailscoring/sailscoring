/**
 * Sub-series in and out of the public export. Membership travels on each race
 * (`races[*].subSeries`, by name); the `subSeries` block carries the extra
 * scoping a sub-series may have — a fleet subset, per-fleet race exclusions,
 * the all-DNC rule, per-boat pins and its own discards — by name and number.
 */
import type { SubSeries } from '../types';
import type { PublicSeriesExport } from '../public-export';
import { competitorKey, type ExportRefs, type ImportIds } from './context';

type ExportSubSeries = NonNullable<PublicSeriesExport['subSeries']>[number];

/** Race id → the names of the sub-series it is in, for each race's
 *  `subSeries` list. */
export function subSeriesNamesByRace(subSeries: SubSeries[]): Map<string, string[]> {
  const byRace = new Map<string, string[]>();
  for (const ss of subSeries) {
    for (const rid of ss.raceIds) {
      const list = byRace.get(rid) ?? [];
      list.push(ss.name);
      byRace.set(rid, list);
    }
  }
  return byRace;
}

/** The scoping of each sub-series that has any; undefined when none does. */
export function exportSubSeries(subSeries: SubSeries[], refs: ExportRefs): ExportSubSeries[] | undefined {
  const scoped = subSeries
    .map((ss) => {
      const fleetNames = ss.fleetIds
        ?.map((id) => refs.fleetNameById.get(id))
        .filter((n): n is string => n != null);
      const raceExclusions = (ss.raceFleetExclusions ?? [])
        .map((ex) => ({
          raceNumber: refs.raceNumberById.get(ex.raceId),
          fleetName: refs.fleetNameById.get(ex.fleetId),
        }))
        .filter((ex): ex is { raceNumber: number; fleetName: string } =>
          ex.raceNumber != null && ex.fleetName != null,
        );
      const competitorOverrides = (ss.competitorOverrides ?? []).flatMap((o) => {
        const c = refs.competitorById.get(o.competitorId);
        if (!c) return [];
        return [{
          competitorRef: refs.refById.get(c.id)!,
          sailNumber: c.sailNumber,
          fleetNames: refs.fleetNames(c.fleetIds),
          status: o.status,
        }];
      });
      return {
        name: ss.name,
        ...(fleetNames && fleetNames.length > 0 ? { fleetNames } : {}),
        ...(raceExclusions.length > 0 ? { raceExclusions } : {}),
        ...(ss.excludeDncOnlyCompetitors ? { excludeDncOnlyCompetitors: true } : {}),
        ...(competitorOverrides.length > 0 ? { competitorOverrides } : {}),
        ...(ss.discards ? { discards: ss.discards } : {}),
      };
    })
    .filter((s) => s.fleetNames || s.raceExclusions || s.excludeDncOnlyCompetitors || s.competitorOverrides || s.discards);
  return scoped.length > 0 ? scoped : undefined;
}

/**
 * The sub-series the races name, in the order they first name them, each on
 * the id minted for it, with the races collected as they were written and
 * its scoping resolved back to the new fleet, race and competitor ids.
 */
export function importSubSeries(
  data: PublicSeriesExport,
  ids: ImportIds,
  raceIdsByName: Map<string, string[]>,
): SubSeries[] {
  const scopeByName = new Map(
    (data.subSeries ?? []).map((s) => {
      const fleetIds = s.fleetNames
        ?.map((n) => ids.fleetIdByName.get(n))
        .filter((id): id is string => id != null);
      const raceFleetExclusions = (s.raceExclusions ?? [])
        .map((ex) => ({
          raceId: ids.raceIdByNumber.get(ex.raceNumber),
          fleetId: ids.fleetIdByName.get(ex.fleetName),
        }))
        .filter((ex): ex is { raceId: string; fleetId: string } =>
          ex.raceId != null && ex.fleetId != null,
        );
      const competitorOverrides = (s.competitorOverrides ?? [])
        .map((o) => ({
          competitorId:
            (o.competitorRef ? ids.competitorIdByRef.get(o.competitorRef) : undefined) ??
            ids.competitorIdBySailFleet.get(competitorKey(o.sailNumber, o.fleetNames)),
          status: o.status,
        }))
        .filter((o): o is { competitorId: string; status: 'included' | 'excluded' } =>
          o.competitorId != null,
        );
      return [s.name, { fleetIds, raceFleetExclusions, excludeDncOnlyCompetitors: s.excludeDncOnlyCompetitors, competitorOverrides, discards: s.discards }] as const;
    }),
  );
  let displayOrder = 0;
  return [...ids.subSeriesIdByName.entries()].map(([name, id]) => {
    const scope = scopeByName.get(name);
    return {
      id,
      seriesId: ids.seriesId,
      name,
      displayOrder: displayOrder++,
      raceIds: raceIdsByName.get(name) ?? [],
      ...(scope?.fleetIds && scope.fleetIds.length > 0 ? { fleetIds: scope.fleetIds } : {}),
      ...(scope?.raceFleetExclusions && scope.raceFleetExclusions.length > 0
        ? { raceFleetExclusions: scope.raceFleetExclusions }
        : {}),
      ...(scope?.excludeDncOnlyCompetitors ? { excludeDncOnlyCompetitors: true } : {}),
      ...(scope?.competitorOverrides && scope.competitorOverrides.length > 0
        ? { competitorOverrides: scope.competitorOverrides }
        : {}),
      ...(scope?.discards ? { discards: scope.discards } : {}),
    };
  });
}
