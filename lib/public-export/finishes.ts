/**
 * A race's finishes in and out of the public export. A finish names its boat
 * by `ref` (and sail number, for a reader); per-fleet points go out keyed by
 * fleet name and redress pools by race number, and come back onto the ids
 * the import minted.
 */
import type { Competitor, Finish, RaceStart, Series } from '../types';
import type { PublicSeriesExport } from '../public-export';
import { calculateRaceScores, startKeyResolver } from '../scoring';
import { seriesCodeTable } from '../scoring-codes';
import type { ExportRefs, ImportIds } from './context';

type ExportFinish = PublicSeriesExport['races'][number]['finishes'][number];

/**
 * A race's finishes as the export carries them: one row per boat the race
 * scores, including the implicit DNC an absent boat scores, so that a reader
 * sees the same rows the results page does. On a championship that DNC is
 * not the export's to invent: a boat sails the stage races of her own fleet
 * and no others, and the split engine materialises the absentees itself on
 * the read side — where it also knows the case that is not a DNC at all, a
 * boat selected into the medal fleet being absent from her old fleet's
 * remaining races rather than scored for missing them. So only recorded rows
 * travel.
 *
 * Unresolved finishes (no competitor matched) are deliberately not exported:
 * they are the scorer's unfinished business, never rendered on a published
 * page, and score-neutral — scoring filters to resolved rows before assigning
 * places. v1 exports carried them; import still reads them for those.
 */
export function exportRaceFinishes(
  finishesForRace: Finish[],
  context: {
    series: Series;
    competitors: Competitor[];
    raceStarts: RaceStart[];
    splitFleet: boolean;
    publishTrackData: boolean;
  },
  refs: ExportRefs,
): ExportFinish[] {
  const { series, competitors, raceStarts, splitFleet, publishTrackData } = context;
  const raceScores = calculateRaceScores(
    finishesForRace,
    competitors,
    seriesCodeTable(series),
    undefined,
    startKeyResolver(competitors, raceStarts),
  );
  const recordedIds = splitFleet
    ? new Set(finishesForRace.map((f) => f.competitorId))
    : null;
  return [...raceScores.entries()]
    .filter(([competitorId]) => recordedIds === null || recordedIds.has(competitorId))
    .map(([competitorId, score]) => {
      const finish = finishesForRace.find((f) => f.competitorId === competitorId);
      return {
        sailNumber: refs.sailNumberById.get(competitorId) ?? competitorId,
        ...(refs.refById.has(competitorId) ? { competitorRef: refs.refById.get(competitorId)! } : {}),
        ...(finish?.matchedOn ? { matchedOn: finish.matchedOn } : {}),
        ...(finish?.enteredSailNumber ? { enteredSailNumber: finish.enteredSailNumber } : {}),
        sortOrder: finish?.sortOrder ?? null,
        ...(finish?.tiedWithPrevious ? { tiedWithPrevious: true } : {}),
        ...(finish?.finishTime ? { finishTime: finish.finishTime } : {}),
        ...(finish?.elapsedSecs != null ? { elapsedSecs: finish.elapsedSecs } : {}),
        ...(finish?.laps != null ? { laps: finish.laps } : {}),
        ...(publishTrackData && finish?.trackData ? { trackData: finish.trackData } : {}),
        resultCode: score.resultCode,
        startPresent: finish?.startPresent ?? null,
        ...(finish?.penaltyCode ? { penaltyCode: finish.penaltyCode } : {}),
        ...(finish?.penaltyOverride != null ? { penaltyOverride: finish.penaltyOverride } : {}),
        ...(finish?.penaltyOverrideByFleet && Object.keys(finish.penaltyOverrideByFleet).length ? { penaltyOverrideByFleet: refs.perFleetByName(finish.penaltyOverrideByFleet) } : {}),
        ...(finish?.penaltyLabel ? { penaltyLabel: finish.penaltyLabel } : {}),
        ...(finish?.penaltyInPoints ? { penaltyInPoints: true } : {}),
        ...(finish?.resultCode === 'RDG' ? {
          redressMethod: finish.redressMethod,
          ...(finish.redressExcludeRaceIds?.length ? { redressExcludeRaces: refs.raceNumbers(finish.redressExcludeRaceIds) } : {}),
          ...(finish.redressIncludeRaceIds?.length ? { redressIncludeRaces: refs.raceNumbers(finish.redressIncludeRaceIds) } : {}),
          ...(finish.redressIncludeAllLater ? { redressIncludeAllLater: true } : {}),
          ...(finish.redressPoints != null ? { redressPoints: finish.redressPoints } : {}),
          ...(finish.redressPointsByFleet && Object.keys(finish.redressPointsByFleet).length ? { redressPointsByFleet: refs.perFleetByName(finish.redressPointsByFleet) } : {}),
        } : {}),
      };
    });
}

/** Exports written before alternative sail numbers carried only a
 *  "matched on bow" flag; fold it forward on import. */
function exportedMatchedOn(finish: {
  matchedOn?: 'bow' | 'alternative';
  matchedOnBowNumber?: boolean;
}): 'bow' | 'alternative' | undefined {
  return finish.matchedOn ?? (finish.matchedOnBowNumber ? 'bow' : undefined);
}

/**
 * A race's finishes back from an export. A finish finds its boat by `ref`, or
 * in an export older than v6 by sail number — each boat once, so two boats
 * sharing a number take a finish each. A finish no boat answers to is kept
 * only when it was exported as unresolved (`unknownSailNumber`), with no
 * competitor, so it survives the round trip.
 */
export function importRaceFinishes(finishes: ExportFinish[], raceId: string, ids: ImportIds): Finish[] {
  const usedIds = new Set<string>();
  const out: Finish[] = [];
  for (const finish of finishes) {
    const exportedUnknownSail = finish.unknownSailNumber;
    const byRef = finish.competitorRef ? ids.competitorIdByRef.get(finish.competitorRef) : undefined;
    const candidates = byRef
      ? [byRef]
      : finish.sailNumber
        ? ids.competitorIdsBySail.get(finish.sailNumber) ?? []
        : [];
    const competitorId = candidates.find((id) => !usedIds.has(id)) ?? candidates[0];
    if (!competitorId && !exportedUnknownSail) continue;
    if (competitorId) usedIds.add(competitorId);
    out.push({
      id: ids.newId(),
      raceId,
      competitorId: competitorId ?? null,
      ...(!competitorId && exportedUnknownSail ? { unknownSailNumber: exportedUnknownSail } : {}),
      ...(competitorId && exportedMatchedOn(finish)
        ? { matchedOn: exportedMatchedOn(finish)! }
        : {}),
      ...(competitorId && finish.enteredSailNumber
        ? { enteredSailNumber: finish.enteredSailNumber }
        : {}),
      sortOrder: finish.sortOrder,
      tiedWithPrevious: finish.tiedWithPrevious ?? false,
      ...(finish.finishTime ? { finishTime: finish.finishTime } : {}),
      ...(finish.elapsedSecs != null ? { elapsedSecs: finish.elapsedSecs } : {}),
      ...(finish.laps != null ? { laps: finish.laps } : {}),
      ...(finish.trackData ? { trackData: finish.trackData } : {}),
      resultCode: finish.resultCode,
      startPresent: finish.startPresent,
      penaltyCode: finish.penaltyCode ?? null,
      penaltyOverride: finish.penaltyOverride ?? null,
      ...(finish.penaltyLabel ? { penaltyLabel: finish.penaltyLabel } : {}),
      ...(finish.penaltyInPoints ? { penaltyInPoints: true } : {}),
      ...(finish.penaltyOverrideByFleet ? { penaltyOverrideByFleet: ids.perFleetToNewIds(finish.penaltyOverrideByFleet) } : {}),
      redressMethod: finish.redressMethod ?? null,
      redressExcludeRaceIds: ids.raceIds(finish.redressExcludeRaces),
      redressIncludeRaceIds: ids.raceIds(finish.redressIncludeRaces),
      redressIncludeAllLater: finish.redressIncludeAllLater ?? false,
      redressPoints: finish.redressPoints ?? null,
      ...(finish.redressPointsByFleet ? { redressPointsByFleet: ids.perFleetToNewIds(finish.redressPointsByFleet) } : {}),
    });
  }
  return out;
}
