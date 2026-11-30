/**
 * scoreSeriesSnapshot and scoreSubSeriesSnapshot read every scoring input
 * from the series' own settings: each test turns one setting on and checks
 * the standings follow it.
 */
import { describe, expect, it } from 'vitest';
import { scoreSeriesSnapshot, scoreSubSeriesSnapshot, type ScorableSubSeries } from '@/lib/scoring-series';
import type { Competitor, Finish, Series } from '@/lib/types';

const series: Series = {
  id: 's', name: 'S', venue: '', startDate: '2026-09-05', endDate: '', venueLogoUrl: '', eventLogoUrl: '',
  venueUrl: '', eventUrl: '', createdAt: 0, lastSavedAt: null, lastModifiedAt: 0, scoringMode: 'scratch',
  discardThresholds: [], dnfScoring: 'seriesEntries', ftpHost: '', ftpPath: '', ftpPaths: {},
  includeJsonExport: true, enabledCompetitorFields: [], primaryPersonLabel: 'competitor', subdivisionAxes: [],
};
const boat = (id: string): Competitor => ({
  id, seriesId: 's', fleetIds: ['f'], sailNumber: id, names: [id], clubs: [], gender: '', age: null, createdAt: 0,
});
const place = (raceId: string, competitorId: string, sortOrder: number): Finish => ({
  id: `${raceId}-${competitorId}`, raceId, competitorId, sortOrder, tiedWithPrevious: false, resultCode: null,
  startPresent: null, penaltyCode: null, penaltyOverride: null, redressMethod: null, redressExcludeRaceIds: null,
  redressIncludeRaceIds: null, redressIncludeAllLater: false, redressPoints: null,
});
const coded = (raceId: string, competitorId: string, resultCode: string): Finish => ({
  ...place(raceId, competitorId, 0), sortOrder: null, resultCode,
});

/** Three boats, two races: A wins both, B second in both, C never sails. */
function snapshot(overrides: Partial<Series> = {}, finishes?: Finish[]): ScorableSubSeries {
  return {
    series: { ...series, ...overrides },
    fleets: [{ id: 'f', seriesId: 's', name: 'Fleet', displayOrder: 0, scoringSystem: 'scratch' }],
    competitors: [boat('A'), boat('B'), boat('C')],
    races: [
      { id: 'r1', seriesId: 's', raceNumber: 1, name: null, date: '2026-09-05', createdAt: 0 },
      { id: 'r2', seriesId: 's', raceNumber: 2, name: null, date: '2026-09-12', createdAt: 0 },
    ],
    finishes: finishes ?? [place('r1', 'A', 0), place('r1', 'B', 1), place('r2', 'A', 0), place('r2', 'B', 1)],
    raceStarts: [],
    ratingOverrides: [],
    subSeries: [{ id: 'ss', seriesId: 's', name: 'Block', displayOrder: 0, raceIds: ['r1', 'r2'] }],
  };
}

const standingOf = (s: ScorableSubSeries, id: string) =>
  scoreSeriesSnapshot(s).fleetStandings[0].standings.find((x) => x.competitor.id === id);

describe('scoreSeriesSnapshot', () => {
  it('scores every boat on the list by default', () => {
    expect(standingOf(snapshot(), 'C')?.racePoints).toEqual([4, 4]);
  });

  it('applies the series\' all-DNC rule', () => {
    const s = snapshot({ excludeDncOnlyCompetitors: true });
    expect(standingOf(s, 'C')).toBeUndefined();
  });

  it('strikes a race from a fleet the series strikes it from', () => {
    const s = snapshot({ raceFleetExclusions: [{ raceId: 'r2', fleetId: 'f' }] });
    expect(standingOf(s, 'B')?.racePoints).toEqual([2, 0]);
  });

  it('discards by the series\' rule', () => {
    const s = snapshot({ countBest: 1 });
    expect(standingOf(s, 'B')?.netPoints).toBe(2);
  });

  it('scores a code by the series\' own rule for it', () => {
    const s = snapshot(
      { scoringCodes: [{ code: 'DNF', kind: 'replace', rule: { type: 'fixedPoints', points: 10 }, discardable: true }] },
      [place('r1', 'A', 0), coded('r1', 'B', 'DNF')],
    );
    expect(standingOf(s, 'B')?.racePoints[0]).toBe(10);
  });
});

describe('scoreSubSeriesSnapshot', () => {
  it('applies the series\' all-DNC rule to a block that sets none of its own', () => {
    const [block] = scoreSubSeriesSnapshot(snapshot({ excludeDncOnlyCompetitors: true }));
    expect(block.fleetStandings[0].standings.map((x) => x.competitor.id)).toEqual(['A', 'B']);
  });
});
