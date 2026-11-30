/**
 * The Prizes tab allocates from the standings the series' settings give —
 * the same ones the Standings tab and the published prize sheet show.
 */
import { describe, expect, it } from 'vitest';
import { allocateSeriesPrizes } from '@/lib/prizes';
import { scoreSeriesSnapshot, type ScorableSeries } from '@/lib/scoring-series';
import type { Competitor, Finish, Prize, Series } from '@/lib/types';

const series: Series = {
  id: 's', name: 'S', venue: '', startDate: '2026-09-05', endDate: '', venueLogoUrl: '', eventLogoUrl: '',
  venueUrl: '', eventUrl: '', createdAt: 0, lastSavedAt: null, lastModifiedAt: 0, scoringMode: 'scratch',
  discardThresholds: [], dnfScoring: 'seriesEntries', ftpHost: '', ftpPath: '', ftpPaths: {},
  includeJsonExport: true, enabledCompetitorFields: [], primaryPersonLabel: 'competitor', subdivisionAxes: [],
  // A boat with nothing but DNCs is not an entrant.
  excludeDncOnlyCompetitors: true,
};
const boat = (id: string): Competitor => ({
  id, seriesId: 's', fleetIds: ['f'], sailNumber: id, names: [id], clubs: [], gender: '', age: null, createdAt: 0,
});
const place = (raceId: string, competitorId: string, sortOrder: number): Finish => ({
  id: `${raceId}-${competitorId}`, raceId, competitorId, sortOrder, tiedWithPrevious: false, resultCode: null,
  startPresent: null, penaltyCode: null, penaltyOverride: null, redressMethod: null, redressExcludeRaceIds: null,
  redressIncludeRaceIds: null, redressIncludeAllLater: false, redressPoints: null,
});

/** A and B race; C is on the list but never comes to the start. */
const scorable: ScorableSeries = {
  series,
  fleets: [{ id: 'f', seriesId: 's', name: 'Fleet', displayOrder: 0, scoringSystem: 'scratch' }],
  competitors: [boat('A'), boat('B'), boat('C')],
  races: [{ id: 'r1', seriesId: 's', raceNumber: 1, name: null, date: '2026-09-05', createdAt: 0 }],
  finishes: [place('r1', 'A', 0), place('r1', 'B', 1)],
  raceStarts: [],
  ratingOverrides: [],
};

const podium: Prize = { id: 'p', name: '1st to 3rd', recipientCount: 3, clauses: [{ kind: 'rank', max: 3 }] };

describe('allocateSeriesPrizes', () => {
  it('names only entrants under the all-DNC rule, as the standings do', () => {
    const [allocation] = allocateSeriesPrizes(scorable, [podium]);
    expect(allocation.recipients.map((r) => r.standing.competitor.id)).toEqual(['A', 'B']);

    const standings = scoreSeriesSnapshot(scorable).fleetStandings[0].standings;
    expect(standings.map((s) => s.competitor.id)).toEqual(['A', 'B']);
  });
});
