/**
 * The Races tab's sub-series editor: a sub-series drafted from what it stores
 * and back, and what a draft is refused for.
 */
import { describe, expect, it } from 'vitest';
import { exclusionKey, subSeriesDraft, subSeriesDraftFields } from '@/lib/sub-series-draft';
import type { Race, SubSeries } from '@/lib/types';

const race = (id: string, raceNumber: number): Race => ({ id, seriesId: 's', raceNumber, name: null, date: '', createdAt: 0 });
const races = [race('r1', 1), race('r2', 2), race('r3', 3)];
const fleets = ['a', 'b'];

describe('subSeriesDraft', () => {
  it('starts a new sub-series with no races, every fleet and base handicaps', () => {
    const d = subSeriesDraft(null, fleets);
    expect([...d.fleetIds]).toEqual(fleets);
    expect(d.raceIds.size).toBe(0);
    expect(d.carryFromId).toBe('');
  });

  it('round-trips a stored sub-series', () => {
    const ss: SubSeries = {
      id: 'ss', seriesId: 's', name: 'Spring', displayOrder: 0, raceIds: ['r1', 'r3'], fleetIds: ['a'],
      raceFleetExclusions: [{ raceId: 'r3', fleetId: 'a' }], startingHandicapSource: 'continue', continueFromSubSeriesId: 'prev',
    };
    const result = subSeriesDraftFields(subSeriesDraft(ss, fleets), races, fleets);
    expect(result).toEqual({
      fields: {
        name: 'Spring', raceIds: ['r1', 'r3'], fleetIds: ['a'], raceFleetExclusions: [{ raceId: 'r3', fleetId: 'a' }],
        startingHandicapSource: 'continue', continueFromSubSeriesId: 'prev',
      },
    });
  });
});

describe('subSeriesDraftFields', () => {
  it('refuses a draft with no name', () => {
    expect(subSeriesDraftFields({ ...subSeriesDraft(null, fleets), name: '  ' }, races, fleets)).toEqual({
      error: 'Enter a name for the sub-series.',
    });
  });

  it('puts the races in race order and stores every fleet as all of them', () => {
    const draft = { ...subSeriesDraft(null, fleets), name: ' Spring ', raceIds: new Set(['r3', 'r1']) };
    const result = subSeriesDraftFields(draft, races, fleets);
    expect(result).toMatchObject({ fields: { name: 'Spring', raceIds: ['r1', 'r3'], fleetIds: undefined } });
  });

  it('drops a strike for a race it lost or a fleet it no longer scores', () => {
    const draft = {
      ...subSeriesDraft(null, fleets),
      name: 'Spring',
      raceIds: new Set(['r1']),
      fleetIds: new Set(['a']),
      excludedPairs: new Set([exclusionKey('r1', 'a'), exclusionKey('r2', 'a'), exclusionKey('r1', 'b')]),
    };
    const result = subSeriesDraftFields(draft, races, fleets);
    expect(result).toMatchObject({ fields: { raceFleetExclusions: [{ raceId: 'r1', fleetId: 'a' }] } });
  });
});
