/**
 * The series' own settings in and out of the public export: its details,
 * scoring rules, display hints, prize list and notes. Everything that points
 * at a fleet or race goes out by name or number and comes back onto the ids
 * the import minted.
 */
import type { CustomField, Series } from '../types';
import type { ExportStartGroup, PublicSeriesExport } from '../public-export';
import {
  defaultEnabledCompetitorFields,
  DEFAULT_PRIMARY_PERSON_LABEL,
} from '../competitor-fields';
import { pointsSystemFields } from '../high-point';
import { tidySponsors } from '../series-sponsors';
import type { ExportRefs, ImportIds } from './context';
import { exportOfficials, importOfficials } from './officials';
import { exportPrizes, importPrizes } from './prizes';

type ExportSeries = PublicSeriesExport['series'];

/** The default start sequence, by fleet name. The export carries cumulative
 *  minutes from the first start; the series stores intervals. */
function exportStartSequence(series: Series, refs: ExportRefs): ExportStartGroup[] | undefined {
  let cumulativeOffset = 0;
  return series.defaultStartSequence?.length
    ? series.defaultStartSequence.map((g, i) => {
        if (i > 0) cumulativeOffset += g.intervalMinutes;
        return {
          fleetNames: g.fleetIds.map((id) => refs.fleetNameById.get(id) ?? id),
          offsetMinutes: cumulativeOffset,
        };
      })
    : undefined;
}

/** The start sequence back onto the new fleet ids, cumulative offsets turned
 *  back into per-step intervals. A group none of whose fleets resolve is
 *  dropped. */
function importStartSequence(data: PublicSeriesExport, ids: ImportIds) {
  if (!data.series.defaultStartSequence?.length) return undefined;
  const resolved = data.series.defaultStartSequence
    .map((g) => ({
      fleetIds: ids.fleetIds(g.fleetNames),
      offsetMinutes: g.offsetMinutes,
    }))
    .filter((g) => g.fleetIds.length > 0);
  return resolved.map((g, i) => ({
    fleetIds: g.fleetIds,
    intervalMinutes: i === 0 ? 0 : Math.max(0, g.offsetMinutes - resolved[i - 1].offsetMinutes),
  }));
}

export function exportSeries(
  series: Series,
  refs: ExportRefs,
  opts: {
    publishOfficials: boolean;
    publishTrackData: boolean;
    /** The custom fields the series publishes as columns: the only ones that
     *  leave the app. */
    publishedFields: CustomField[];
  },
): ExportSeries {
  const { publishOfficials, publishTrackData, publishedFields } = opts;
  const startSequence = exportStartSequence(series, refs);
  return {
    name: series.name,
    venue: series.venue,
    startDate: series.startDate,
    endDate: series.endDate,
    ...(series.venueLogoUrl ? { venueLogoUrl: series.venueLogoUrl } : {}),
    ...(series.eventLogoUrl ? { eventLogoUrl: series.eventLogoUrl } : {}),
    ...(series.venueUrl ? { venueUrl: series.venueUrl } : {}),
    ...(series.venuePosition ? { venuePosition: series.venuePosition } : {}),
    ...(series.eventUrl ? { eventUrl: series.eventUrl } : {}),
    ...(series.sponsors?.length ? { sponsors: series.sponsors } : {}),
    discardThresholds: series.discardThresholds,
    ...(series.proportionalDiscard ? { proportionalDiscard: series.proportionalDiscard } : {}),
    ...(series.countBest != null ? { countBest: series.countBest } : {}),
    ...pointsSystemFields(series),
    dnfScoring: series.dnfScoring,
    ...(series.excludeDncOnlyCompetitors ? { excludeDncOnlyCompetitors: true } : {}),
    ...(series.scoringCodes && series.scoringCodes.length > 0 ? { scoringCodes: series.scoringCodes } : {}),
    ...(() => {
      // Whole-series exclusions, re-keyed to the export's portable identity
      // (race number + fleet name), like the sub-series `raceExclusions`.
      const raceFleetExclusions = (series.raceFleetExclusions ?? [])
        .map((ex) => ({
          raceNumber: refs.raceNumberById.get(ex.raceId),
          fleetName: refs.fleetNameById.get(ex.fleetId),
        }))
        .filter((ex): ex is { raceNumber: number; fleetName: string } =>
          ex.raceNumber != null && ex.fleetName != null,
        );
      return raceFleetExclusions.length > 0 ? { raceFleetExclusions } : {};
    })(),
    displayFields: series.enabledCompetitorFields ?? defaultEnabledCompetitorFields(),
    ...(series.multiPersonFields?.length ? { multiPersonFields: series.multiPersonFields } : {}),
    primaryPersonLabel: series.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL,
    ...(series.subdivisionAxes?.length ? { subdivisionAxes: series.subdivisionAxes } : {}),
    ...(publishedFields.length ? { customFields: publishedFields } : {}),
    ...(series.resultsColumns ? { resultsColumns: series.resultsColumns } : {}),
    scoringMode: series.scoringMode ?? 'scratch',
    ...(series.publishRatingCalculations != null ? { publishRatingCalculations: series.publishRatingCalculations } : {}),
    ...(series.showPerRaceRatingsInSummary != null ? { showPerRaceRatingsInSummary: series.showPerRaceRatingsInSummary } : {}),
    ...(series.publishDetail === 'races' ? { publishDetail: 'races' as const } : {}),
    ...(startSequence ? { defaultStartSequence: startSequence } : {}),
    ...(() => {
      const prizes = exportPrizes(series.prizes, refs);
      return prizes.length > 0 ? { prizes } : {};
    })(),
    ...(series.resultsStatus === 'final' ? { resultsStatus: 'final' as const } : {}),
    ...(series.resultsStatus === 'final' && series.finalisedAt != null
      ? { finalisedAt: series.finalisedAt }
      : {}),
    ...(series.protestTimeLimit ? { protestTimeLimit: series.protestTimeLimit } : {}),
    ...(exportOfficials(series.officials, publishOfficials)),
    ...(publishOfficials ? { publishOfficials: true } : {}),
    ...(publishTrackData ? { publishTrackData: true } : {}),
    // What each ORC rating field is called. Naming, so a reader of the
    // export sees "5-Band All Purpose L/M" where the race says
    // IRL_5B_AP_LM_TOT — and a re-import keeps the names rather than
    // falling back to the field.
    ...(series.orcScoringOptions && Object.keys(series.orcScoringOptions).length > 0
      ? { orcScoringOptions: series.orcScoringOptions }
      : {}),
    // Notes travel verbatim: the key is a page name, and the pages keep
    // their names across the export.
    ...(series.seriesNote?.trim() ? { seriesNote: series.seriesNote } : {}),
    ...(series.pageNotes?.length ? { pageNotes: series.pageNotes } : {}),
    // NB: `categoryId`/`archived` (#154) and `previousSeriesId` are
    // deliberately not exported — workspace-local organisation and
    // lineage, not series data.
  };
}

/**
 * The new series an export describes, under `name`. It has no file history
 * and no publishing configuration. The results lifecycle is deliberately
 * absent: the import applies it last, once everything it declares final has
 * been written.
 */
export function importSeries(data: PublicSeriesExport, ids: ImportIds, name: string): Series {
  // Whole-series per-fleet exclusions (race number + fleet name) back onto
  // the freshly minted ids; any whose race or fleet no longer resolves is
  // dropped.
  const raceFleetExclusions = (data.series.raceFleetExclusions ?? [])
    .map((ex) => ({
      raceId: ids.raceIdByNumber.get(ex.raceNumber),
      fleetId: ids.fleetIdByName.get(ex.fleetName),
    }))
    .filter((ex): ex is { raceId: string; fleetId: string } => !!ex.raceId && !!ex.fleetId);
  const startSequence = importStartSequence(data, ids);
  return {
    id: ids.seriesId,
    name,
    venue: data.series.venue,
    startDate: data.series.startDate,
    endDate: data.series.endDate,
    venueLogoUrl: data.series.venueLogoUrl ?? '',
    eventLogoUrl: data.series.eventLogoUrl ?? '',
    venueUrl: data.series.venueUrl ?? '',
    eventUrl: data.series.eventUrl ?? '',
    ...(data.series.sponsors?.length ? { sponsors: tidySponsors(data.series.sponsors) } : {}),
    ...(data.series.venuePosition ? { venuePosition: data.series.venuePosition } : {}),
    createdAt: ids.now,
    lastSavedAt: null,
    lastModifiedAt: ids.now,
    scoringMode: data.series.scoringMode,
    ...(startSequence?.length ? { defaultStartSequence: startSequence } : {}),
    discardThresholds: data.series.discardThresholds,
    ...(data.series.proportionalDiscard ? { proportionalDiscard: data.series.proportionalDiscard } : {}),
    ...(data.series.countBest != null ? { countBest: data.series.countBest } : {}),
    ...pointsSystemFields(data.series),
    dnfScoring: data.series.dnfScoring,
    ...(data.series.excludeDncOnlyCompetitors ? { excludeDncOnlyCompetitors: true } : {}),
    ...(data.series.scoringCodes?.length ? { scoringCodes: data.series.scoringCodes } : {}),
    ...(raceFleetExclusions.length ? { raceFleetExclusions } : {}),
    ftpHost: '',
    ftpPath: '',
    ftpPaths: {},
    includeJsonExport: true,
    ...(data.series.publishRatingCalculations != null ? { publishRatingCalculations: data.series.publishRatingCalculations } : {}),
    ...(data.series.showPerRaceRatingsInSummary != null ? { showPerRaceRatingsInSummary: data.series.showPerRaceRatingsInSummary } : {}),
    ...(data.series.publishDetail === 'races' ? { publishDetail: 'races' as const } : {}),
    enabledCompetitorFields: data.series.displayFields ?? defaultEnabledCompetitorFields(),
    ...(data.series.multiPersonFields?.length ? { multiPersonFields: data.series.multiPersonFields } : {}),
    primaryPersonLabel: data.series.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL,
    ...(data.series.protestTimeLimit ? { protestTimeLimit: data.series.protestTimeLimit } : {}),
    ...(importOfficials(data.series.officials, ids.newId)),
    // A published export only carries officials when the source series opted
    // in, so the flag comes back with them rather than quietly resetting a
    // publishing series to unpublished on re-import.
    ...(data.series.publishOfficials ? { publishOfficials: true } : {}),
    // Likewise for track data: the export only carries it when the source
    // series published it, so the flag comes back with the data.
    ...(data.series.publishTrackData ? { publishTrackData: true } : {}),
    ...(data.series.orcScoringOptions ? { orcScoringOptions: data.series.orcScoringOptions } : {}),
    // The notes come back as they went out — the pages they key by keep
    // their names through the round trip.
    ...(data.series.seriesNote ? { seriesNote: data.series.seriesNote } : {}),
    ...(data.series.pageNotes?.length ? { pageNotes: data.series.pageNotes } : {}),
    // Axis ids are series-local opaque keys; carried verbatim so the imported
    // competitors' `subdivisions` maps still resolve.
    subdivisionAxes: data.series.subdivisionAxes ?? [],
    ...(data.series.customFields?.length ? { customFields: data.series.customFields } : {}),
    ...(data.series.resultsColumns ? { resultsColumns: data.series.resultsColumns } : {}),
    prizes: importPrizes(data.series.prizes ?? [], ids.fleetIdByName, ids.newId),
  };
}
