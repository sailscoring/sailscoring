/**
 * Scoring a series as its settings say: the one place a series' own scoring
 * inputs — its discards, its codes, the races struck from one fleet, its
 * all-DNC rule — are turned into the engine's options. Every view of a
 * series' standings (the Standings and Prizes tabs, the published pages, the
 * data file, rankings, the TCF history) scores through here, so a new
 * scoring input is threaded through once rather than by hand at each.
 */
import {
  buildRaceFleetExclusionMap,
  calculateFleetStandings,
  calculateSubSeriesFleetStandings,
  discardRuleOf,
  type FleetScoringOptions,
  type FleetStandingsResult,
  type SubSeriesScoringOptions,
  type SubSeriesStandings,
} from './scoring';
import { seriesCodeTable } from './scoring-codes';
import type { SeriesSnapshot } from './series-snapshot';

/** What a series' whole-series standings are scored from. */
export type ScorableSeries = Pick<
  SeriesSnapshot,
  'series' | 'fleets' | 'competitors' | 'races' | 'finishes' | 'raceStarts' | 'ratingOverrides'
>;

/** What its sub-series' standings are scored from. */
export type ScorableSubSeries = ScorableSeries & Pick<SeriesSnapshot, 'subSeries'>;

/** The engine options a series' settings give its whole-series standings. */
export function seriesScoringOptions(s: ScorableSeries): FleetScoringOptions {
  const { series } = s;
  return {
    discardThresholds: series.discardThresholds ?? [],
    discardRule: discardRuleOf(series),
    codes: seriesCodeTable(series),
    raceStarts: s.raceStarts,
    ratingOverrides: s.ratingOverrides,
    excludedRaceIdsByFleet: buildRaceFleetExclusionMap(series.raceFleetExclusions),
    entry: { excludeDncOnlyCompetitors: series.excludeDncOnlyCompetitors },
  };
}

/** The series' whole-series standings, every fleet. `opts` overrides an
 *  option the series' settings would give. */
export function scoreSeriesSnapshot(
  s: ScorableSeries,
  opts?: FleetScoringOptions,
): FleetStandingsResult {
  return calculateFleetStandings(s.fleets, s.competitors, s.races, s.finishes, {
    ...seriesScoringOptions(s),
    ...opts,
  });
}

/** The engine options a series' settings give its sub-series. A sub-series
 *  strikes races per fleet only by its own list, never the series'. */
export function subSeriesScoringOptions(s: ScorableSeries): SubSeriesScoringOptions {
  const { series } = s;
  return {
    discardThresholds: series.discardThresholds ?? [],
    discardRule: discardRuleOf(series),
    codes: seriesCodeTable(series),
    raceStarts: s.raceStarts,
    ratingOverrides: s.ratingOverrides,
    excludeDncOnlyCompetitors: series.excludeDncOnlyCompetitors ?? false,
  };
}

/** Every sub-series' standings, each scored over its own races. */
export function scoreSubSeriesSnapshot(
  s: ScorableSubSeries,
  opts?: SubSeriesScoringOptions,
): SubSeriesStandings[] {
  return calculateSubSeriesFleetStandings(s.subSeries, s.fleets, s.competitors, s.races, s.finishes, {
    ...subSeriesScoringOptions(s),
    ...opts,
  });
}
