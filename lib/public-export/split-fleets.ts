/**
 * A split-fleet championship's configuration and assignment rounds in and out
 * of the public export. A round's fleets go out by name and its by-hand
 * placements by competitor `ref`; an import mints fresh round ids, and the
 * writer re-stamps round ownership onto the fleets from each round's list,
 * which is why the fleets themselves carry no marker through the export.
 */
import type { PublicSeriesExport, ExportSplitFleets, ExportSplitRound } from '../public-export';
import type { SeriesFileSplitFleetsWrite } from '../series-file';
import type { RenderSplitRound, SplitFleetConfig } from '../split-fleets';
import type { ExportRefs, ImportIds } from './context';

export function exportSplitFleets(
  sf: { config: SplitFleetConfig; rounds: RenderSplitRound[] },
  refs: ExportRefs,
): ExportSplitFleets {
  const rounds: ExportSplitRound[] = sf.rounds.map((r) => ({
    stage: r.stage,
    fromStageRace: r.fromStageRace,
    fleetNames: r.fleetIds.map((id) => refs.fleetNameById.get(id) ?? id),
    method: r.method,
    ...(r.basis ? { basis: r.basis } : {}),
    ...(r.overrides && Object.keys(r.overrides).length > 0
      ? {
          overrides: Object.fromEntries(
            Object.entries(r.overrides).flatMap(([cid, fid]) => {
              const ref = refs.refById.get(cid);
              const fleetName = refs.fleetNameById.get(fid);
              return ref && fleetName ? [[ref, fleetName] as [string, string]] : [];
            }),
          ),
        }
      : {}),
    ...(r.overrideReasons && Object.keys(r.overrideReasons).length > 0
      ? {
          overrideReasons: Object.fromEntries(
            Object.entries(r.overrideReasons).flatMap(([cid, reason]) => {
              const ref = refs.refById.get(cid);
              return ref ? [[ref, reason] as const] : [];
            }),
          ),
        }
      : {}),
    createdAt: r.createdAt,
  }));
  return { config: sf.config, rounds };
}

/** The championship back onto the new ids. References that no longer
 *  resolve are dropped rather than written dangling, as everywhere else in
 *  the import. */
export function importSplitFleets(
  data: PublicSeriesExport & { splitFleets: ExportSplitFleets },
  ids: ImportIds,
): SeriesFileSplitFleetsWrite {
  return {
    config: data.splitFleets.config,
    rounds: data.splitFleets.rounds.map((r) => ({
      id: ids.newId(),
      stage: r.stage,
      fromStageRace: r.fromStageRace,
      fleetIds: ids.fleetIds(r.fleetNames),
      method: r.method,
      basis: r.basis ?? null,
      ...(r.overrides
        ? {
            overrides: Object.fromEntries(
              Object.entries(r.overrides).flatMap(([key, fleetName]) => {
                // Keyed by `ref` from v6, by sail number before.
                const competitorId =
                  data.version >= 6
                    ? ids.competitorIdByRef.get(key)
                    : ids.competitorIdsBySail.get(key)?.[0];
                const fleetId = ids.fleetIdByName.get(fleetName);
                return competitorId && fleetId
                  ? [[competitorId, fleetId] as [string, string]]
                  : [];
              }),
            ),
          }
        : {}),
      ...(r.overrideReasons
        ? {
            overrideReasons: Object.fromEntries(
              Object.entries(r.overrideReasons).flatMap(([ref, reason]) => {
                const competitorId = ids.competitorIdByRef.get(ref);
                return competitorId ? [[competitorId, reason] as const] : [];
              }),
            ),
          }
        : {}),
      createdAt: r.createdAt,
    })),
  };
}
