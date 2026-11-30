/**
 * The standings and the progressive-handicap working in the public export.
 * Export only: they are what the scoring engine computed, published so a
 * reader can check the page; an import recomputes them from the finishes.
 */
import type { Competitor, Finish, Fleet, PenaltyCode, Race, RaceStart, ResultCode, Series } from '../types';
import type {
  EchoRaceFleetExport,
  NhcRaceFleetExport,
  PublicSeriesExport,
} from '../public-export';
import { formatPrimaryNames } from '../competitor-fields';
import type { FleetStandingsEntry } from '../scoring';
import {
  assembleSplitFleetData,
  splitFleetStandings,
  type RenderSplitRound,
  type SplitFleetConfig,
  type SplitStandingRow,
} from '../split-fleets';
import type { ExportRefs } from './context';

type ExportStandingRow = PublicSeriesExport['standings'][number]['rows'][number];

/** The additive penalty codes, which a split-fleet cell carries in the same
 *  field as a result code but the export keeps in a column of its own. */
const PENALTY_CODES: ReadonlySet<string> = new Set<PenaltyCode>(['ZFP', 'SCP', 'DPI']);

/**
 * A championship's standings in the export's row shape: one ranking across
 * the fleets, the per-race arrays positional against `races`.
 *
 * The split engine scores a boat cell by cell — one per stage race her fleet
 * sailed — rather than a full row per race, so a race she was not in has no
 * cell and reads here as excluded, at 0 points, exactly like a score the
 * format puts out of her total. What is left over is the carry: the
 * qualifying position carried into the final series, and the medal boats'
 * compressed opening score, neither of which belongs to a race. Those travel
 * as `carriedPoints`, which keeps the row's arithmetic checkable —
 * `sum(racePoints where not raceExcluded) + carriedPoints === totalPoints`.
 */
function championshipStandingRows(
  rows: SplitStandingRow[],
  races: Race[],
  finishes: Finish[],
): ExportStandingRow[] {
  const finishKey = (raceId: string, competitorId: string) => `${raceId}\u0000${competitorId}`;
  const finishByRaceAndBoat = new Map(
    finishes
      .filter((f) => f.competitorId)
      .map((f) => [finishKey(f.raceId, f.competitorId!), f] as const),
  );
  return rows.map((row) => {
    const cellByRace = new Map(row.cells.filter((c) => c.raceId).map((c) => [c.raceId, c] as const));
    const racePoints: number[] = [];
    const raceCodes: (ResultCode | null)[] = [];
    const raceDiscards: boolean[] = [];
    const racePenaltyCodes: (PenaltyCode | null)[] = [];
    const racePenaltyOverrides: (number | null)[] = [];
    const racePenaltyInPoints: boolean[] = [];
    const raceNonDiscardable: boolean[] = [];
    const raceRedressFlags: boolean[] = [];
    const raceExcluded: boolean[] = [];
    for (const race of races) {
      const cell = cellByRace.get(race.id);
      const counts = !!cell && cell.counts;
      const code = cell?.code ?? null;
      const penalty = code && PENALTY_CODES.has(code) ? (code as PenaltyCode) : null;
      racePoints.push(counts ? cell.points : 0);
      raceCodes.push(penalty ? null : (code as ResultCode | null));
      raceDiscards.push(counts && cell.discarded);
      racePenaltyCodes.push(penalty);
      const finish = finishByRaceAndBoat.get(finishKey(race.id, row.competitor.id));
      racePenaltyOverrides.push(finish?.penaltyOverride ?? null);
      racePenaltyInPoints.push(!!penalty && !!finish?.penaltyInPoints);
      raceNonDiscardable.push(!!cell && !cell.discardable);
      raceRedressFlags.push(code === 'RDG');
      raceExcluded.push(!counts);
    }
    const carried = row.cells.filter((c) => c.counts && c.carriedTransform);
    return {
      rank: row.rank,
      sailNumber: row.competitor.sailNumber,
      name: formatPrimaryNames(row.competitor.names),
      racePoints,
      raceCodes,
      raceDiscards,
      racePenaltyCodes,
      racePenaltyOverrides,
      ...(racePenaltyInPoints.some(Boolean) ? { racePenaltyInPoints } : {}),
      raceNonDiscardable,
      raceRedressFlags,
      raceExcluded,
      ...(carried.length > 0
        ? { carriedPoints: carried.reduce((sum, c) => sum + c.points, 0) }
        : {}),
      totalPoints: row.total,
      netPoints: row.net,
      ...(row.unranked ? { unranked: true as const } : {}),
    };
  });
}

/** Each fleet's standings, ranked as the results page ranks them — or, for a
 *  championship, its one ranking across the fleets. A series of one fleet
 *  named "Default" is a series with no fleets of its own, and says so. */
export function exportStandings(
  fleetStandings: FleetStandingsEntry[],
  championship: { config: SplitFleetConfig; rounds: RenderSplitRound[] } | null,
  context: {
    series: Series;
    fleets: Fleet[];
    competitors: Competitor[];
    races: Race[];
    raceStarts: RaceStart[];
    finishes: Finish[];
    isSingleDefault: boolean;
  },
): PublicSeriesExport['standings'] {
  const { series, fleets, competitors, races, raceStarts, finishes, isSingleDefault } = context;
  return championship
    ? [
        {
          fleetName: 'Championship',
          rows: championshipStandingRows(
            splitFleetStandings(
              assembleSplitFleetData({
                config: championship.config,
                rounds: championship.rounds,
                fleets,
                competitors,
                races,
                raceStarts,
                finishes,
                dnfScoring: series.dnfScoring,
                scoringCodes: series.scoringCodes,
              }),
            ),
            races,
            finishes,
          ),
        },
      ]
    : fleetStandings.map(({ fleet, standings }) => ({
        fleetName: isSingleDefault ? 'Default' : fleet.name,
        rows: standings.map((s) => ({
          rank: s.rank,
          sailNumber: s.competitor.sailNumber,
          name: formatPrimaryNames(s.competitor.names),
          racePoints: s.racePoints,
          raceCodes: s.raceCodes,
          raceDiscards: s.raceDiscards,
          racePenaltyCodes: s.racePenaltyCodes,
          racePenaltyOverrides: s.racePenaltyOverrides,
          ...(s.racePenaltyInPoints?.some(Boolean) ? { racePenaltyInPoints: s.racePenaltyInPoints } : {}),
          raceNonDiscardable: s.raceNonDiscardable,
          raceRedressFlags: s.raceRedressFlags,
          raceExcluded: s.raceExcluded,
          ...(s.raceNotScored?.some(Boolean) ? { raceNotScored: s.raceNotScored } : {}),
          totalPoints: s.totalPoints,
          netPoints: s.netPoints,
        })),
      }));
}

/** Race id → fleet name → the race's NHC and ECHO working, for each race's
 *  `nhcByFleet` and `echoByFleet`. */
export function progressiveWorking(
  fleetStandings: FleetStandingsEntry[],
  refs: ExportRefs,
  isSingleDefault: boolean,
): {
  nhcByRace: Map<string, Map<string, NhcRaceFleetExport>>;
  echoByRace: Map<string, Map<string, EchoRaceFleetExport>>;
} {
  const nhcByRace = new Map<string, Map<string, NhcRaceFleetExport>>();
  for (const fr of fleetStandings) {
    if (!fr.nhcRaceScoresByRaceId || !fr.nhcAggregatesByRaceId) continue;
    const fleetName = isSingleDefault ? 'Default' : fr.fleet.name;
    for (const [raceId, scores] of fr.nhcRaceScoresByRaceId) {
      const agg = fr.nhcAggregatesByRaceId.get(raceId);
      if (!agg) continue;
      const rows = [...scores.entries()]
        .filter(([, s]) => s.tcfApplied != null && s.newTcf != null)
        .map(([cid, s]) => ({
          sailNumber: refs.sailNumberById.get(cid) ?? cid,
          tcfApplied: s.tcfApplied!,
          newTcf: s.newTcf!,
          ...(s.nhc ? {
            fairTcf: s.nhc.fairTcf,
            compScore: s.nhc.compScore,
            isExtreme: s.nhc.isExtreme,
            ...(s.nhc.extremeDirection ? { extremeDirection: s.nhc.extremeDirection } : {}),
            alphaApplied: s.nhc.alphaApplied,
            provisionalTcf: s.nhc.provisionalTcf,
            adjustment: s.nhc.adjustment,
          } : {}),
        }));
      const entry: NhcRaceFleetExport = {
        finisherCount: agg.finisherCount,
        ctAvgSecs: agg.ctAvg,
        meanTcf: agg.meanTcf,
        p50: agg.p50,
        w51: agg.w51,
        sMean: agg.sMean,
        sStdev: agg.sStdev,
        sHi: agg.sHi,
        sLo: agg.sLo,
        extremeCount: agg.extremeCount,
        realignmentFactor: agg.realignmentFactor,
        updateSuppressed: agg.updateSuppressed,
        minFinishers: agg.minFinishers,
        rows,
      };
      const byFleet = nhcByRace.get(raceId) ?? new Map();
      byFleet.set(fleetName, entry);
      nhcByRace.set(raceId, byFleet);
    }
  }

  const echoByRace = new Map<string, Map<string, EchoRaceFleetExport>>();
  for (const fr of fleetStandings) {
    if (!fr.echoRaceScoresByRaceId || !fr.echoAggregatesByRaceId) continue;
    const fleetName = isSingleDefault ? 'Default' : fr.fleet.name;
    for (const [raceId, scores] of fr.echoRaceScoresByRaceId) {
      const agg = fr.echoAggregatesByRaceId.get(raceId);
      if (!agg) continue;
      const rows = [...scores.entries()]
        .filter(([, s]) => s.tcfApplied != null && s.newTcf != null)
        .map(([cid, s]) => ({
          sailNumber: refs.sailNumberById.get(cid) ?? cid,
          tcfApplied: s.tcfApplied!,
          newTcf: s.newTcf!,
          ...(s.echo ? { ctRatio: s.echo.ctRatio, fairTcf: s.echo.fairTcf, adjustment: s.echo.adjustment } : {}),
          ...(() => {
            // The full-course time is the one the handicap was worked from.
            const et = s.courseElapsedTime ?? s.elapsedTime;
            return et != null && et > 0 && s.resultCode == null ? { reciprocalEt: 1 / et } : {};
          })(),
        }));
      const entry: EchoRaceFleetExport = {
        alpha: agg.alpha,
        finisherCount: agg.finisherCount,
        ctAvgSecs: agg.ctAvg,
        meanTcf: agg.meanTcf,
        sumH: agg.sumH,
        sumReciprocalEt: agg.sumReciprocalEt,
        updateSuppressed: agg.updateSuppressed,
        minFinishers: agg.minFinishers,
        rows,
      };
      const byFleet = echoByRace.get(raceId) ?? new Map();
      byFleet.set(fleetName, entry);
      echoByRace.set(raceId, byFleet);
    }
  }
  return { nhcByRace, echoByRace };
}
