/**
 * Fleets in and out of the public export. A fleet goes out under the name the
 * export refers to it by, with its own name beside it when the two differ; on
 * import it takes the id minted for that name.
 */
import type { Fleet } from '../types';
import type { PublicSeriesExport } from '../public-export';
import type { ExportRefs, ImportIds } from './context';

type ExportFleet = PublicSeriesExport['fleets'][number];

export function exportFleet(f: Fleet, refs: ExportRefs): ExportFleet {
  return {
    name: refs.fleetNameById.get(f.id) ?? f.name,
    ...(refs.fleetNameById.get(f.id) !== f.name ? { label: f.name } : {}),
    displayOrder: f.displayOrder,
    scoringSystem: f.scoringSystem,
    ...(f.ratingLabel ? { ratingLabel: f.ratingLabel } : {}),
    ...(f.echoAlpha != null ? { echoAlpha: f.echoAlpha } : {}),
    ...(f.nhcProfile != null ? { nhcProfile: f.nhcProfile } : {}),
    ...(f.orcProfile != null ? { orcProfile: f.orcProfile } : {}),
    ...(f.color ? { color: f.color } : {}),
  };
}

export function importFleet(f: ExportFleet, ids: ImportIds): Fleet {
  return {
    id: ids.fleetIdByName.get(f.name)!,
    seriesId: ids.seriesId,
    name: f.label ?? f.name,
    displayOrder: f.displayOrder,
    scoringSystem: f.scoringSystem,
    ...(f.ratingLabel ? { ratingLabel: f.ratingLabel } : {}),
    ...(f.echoAlpha != null ? { echoAlpha: f.echoAlpha } : {}),
    ...(f.nhcProfile != null ? { nhcProfile: f.nhcProfile } : {}),
    ...(f.orcProfile != null ? { orcProfile: f.orcProfile } : {}),
    ...(f.color ? { color: f.color } : {}),
  };
}
