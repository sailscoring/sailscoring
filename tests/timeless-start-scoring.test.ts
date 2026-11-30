import { describe, it, expect } from 'vitest';

import { calculateFleetStandings } from '@/lib/scoring';
import type { Competitor, Finish, Fleet, Race, RaceStart } from '@/lib/types';

// An IRC fleet where the crossing order (A then B) disagrees with the
// corrected-time order (B's lower TCC pulls it ahead once a gun time exists).
const fleet: Fleet = { id: 'f1', seriesId: 's1', name: 'IRC', displayOrder: 0, scoringSystem: 'irc' };

const compA: Competitor = {
  id: 'a', seriesId: 's1', fleetIds: ['f1'], sailNumber: 'A', names: ['A'], clubs: [],
  gender: '', age: null, createdAt: 0, ircTcc: 1.100,
};
const compB: Competitor = {
  id: 'b', seriesId: 's1', fleetIds: ['f1'], sailNumber: 'B', names: ['B'], clubs: [],
  gender: '', age: null, createdAt: 0, ircTcc: 0.900,
};
const competitors = [compA, compB];
const races: Race[] = [{ id: 'r1', seriesId: 's1', raceNumber: 1, name: null, date: '2025-01-01', createdAt: 0 }];

const finish = (competitorId: string, sortOrder: number, finishTime: string): Finish => ({
  id: `r1-${competitorId}`, raceId: 'r1', competitorId, sortOrder, finishTime, resultCode: null,
  startPresent: true, penaltyCode: null, penaltyOverride: null, tiedWithPrevious: false,
  redressMethod: null, redressExcludeRaceIds: null, redressIncludeRaceIds: null,
  redressIncludeAllLater: false, redressPoints: null,
});
// A crosses first, B second.
const finishes = [finish('a', 1, '14:30:00'), finish('b', 2, '14:35:00')];

const timelessStart: RaceStart = { id: 'rs1', raceId: 'r1', fleetIds: ['f1'] };
const timedStart: RaceStart = { id: 'rs1', raceId: 'r1', fleetIds: ['f1'], startTime: '14:00:00' };

function rankOrder(starts: RaceStart[]): string[] {
  const result = calculateFleetStandings([fleet], competitors, races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: starts });
  return result.fleetStandings[0].standings
    .slice()
    .sort((x, y) => x.rank - y.rank)
    .map((s) => s.competitor.id);
}

describe('membership-only (timeless) starts in scoring', () => {
  it('a timeless start scores identically to no start (scratch fallback)', () => {
    expect(rankOrder([timelessStart])).toEqual(rankOrder([]));
  });

  it('falls back to crossing order, not corrected time', () => {
    // Scratch fallback ranks by finish order: A (crossed first) ahead of B.
    expect(rankOrder([timelessStart])).toEqual(['a', 'b']);
  });

  it('a timed start does apply the handicap (B corrects out ahead)', () => {
    // With a gun time, B's lower TCC wins on corrected time — proving the
    // timeless case really is the no-gun branch, not starts being ignored.
    expect(rankOrder([timedStart])).toEqual(['b', 'a']);
  });
});

function gaps(starts: RaceStart[], fleets = [fleet], allFinishes = finishes) {
  const result = calculateFleetStandings(fleets, competitors, races, allFinishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: starts });
  return result.fleetStandings[0].raceGaps;
}

describe('a handicap fleet in none of a race\'s starts', () => {
  it('reports the race as a scoring gap', () => {
    expect(gaps([])).toEqual([{ raceId: 'r1', fleetId: 'f1', reason: 'fleet_not_in_start' }]);
  });

  it('reports nothing for a membership-only start — that fleet is waiting for a gun', () => {
    expect(gaps([timelessStart])).toEqual([]);
  });

  it('reports nothing once the start has a gun', () => {
    expect(gaps([timedStart])).toEqual([]);
  });

  it('reports nothing for a start that covers the fleet alongside others', () => {
    const other: Fleet = { id: 'f2', seriesId: 's1', name: 'HPH', displayOrder: 1, scoringSystem: 'tcf' };
    const shared: RaceStart = { id: 'rs1', raceId: 'r1', fleetIds: ['f2', 'f1'], startTime: '14:00:00' };
    expect(gaps([shared], [fleet, other])).toEqual([]);
  });

  it('reports nothing for a scratch fleet, which has no correction to lose', () => {
    const scratch: Fleet = { id: 'f1', seriesId: 's1', name: 'Scratch', displayOrder: 0, scoringSystem: 'scratch' };
    expect(gaps([], [scratch])).toEqual([]);
  });

  it('reports nothing for a race the fleet did not come to the start of', () => {
    const dnc = finishes.map((f) => ({ ...f, resultCode: 'DNC' as const, finishTime: undefined, sortOrder: null }));
    expect(gaps([], [fleet], dnc)).toEqual([]);
  });
});

describe('a fleet in none of a race\'s starts, where other fleets have one', () => {
  const other: Fleet = { id: 'f2', seriesId: 's1', name: 'HPH', displayOrder: 1, scoringSystem: 'tcf' };
  /** A start for the other fleet alone — so `fleet` is not in this race. */
  const othersStart: RaceStart = { id: 'rs1', raceId: 'r1', fleetIds: ['f2'], startTime: '14:00:00' };

  it('says the fleet is not in the race, not that it is scored on finishing order', () => {
    // The starts are the statement of who sailed the race, and this fleet is
    // in none of them. Scoring the race on crossing order under the fleet's
    // rating name would publish a table that looks corrected and is not.
    expect(gaps([othersStart], [fleet, other])).toEqual([
      { raceId: 'r1', fleetId: 'f1', reason: 'fleet_not_in_race' },
    ]);
  });

  it('scores the race for nobody in the fleet — no points, and no DNCs', () => {
    const result = calculateFleetStandings(
      [fleet, other],
      competitors,
      races,
      finishes,
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [othersStart],
      },
    );
    const standings = result.fleetStandings.find((f) => f.fleet.id === 'f1')!.standings;
    for (const s of standings) {
      expect(s.racePoints).toEqual([0]);
      expect(s.netPoints).toBe(0);
      expect(s.raceCodes.filter((c) => c === 'DNC')).toEqual([]);
    }
  });
});
