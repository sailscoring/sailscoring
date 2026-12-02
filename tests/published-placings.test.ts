import { describe, expect, it } from 'vitest';

import {
  coverageOf,
  followPages,
  groupCoverage,
  pageCoverage,
  placingsOf,
  publishedArcEntries,
  publishedCompetitors,
  type PublishedPlacing,
} from '@/lib/published-placings';
import type { FleetStandingsResult } from '@/lib/scoring';
import type { Fleet, PublishingGroup } from '@/lib/types';

function standings(
  fleets: Record<string, Array<{ id: string; rank: number; sail?: string; nat?: string }>>,
): Pick<FleetStandingsResult, 'fleetStandings'> {
  return {
    fleetStandings: Object.entries(fleets).map(([name, rows]) => ({
      fleet: { name },
      standings: rows.map((r) => ({
        rank: r.rank,
        competitor: {
          id: r.id,
          sailNumber: r.sail ?? r.id,
          names: [`Helm ${r.id}`],
          clubs: ['HYC'],
          nationality: r.nat,
          age: 30,
        },
      })),
    })),
  } as unknown as Pick<FleetStandingsResult, 'fleetStandings'>;
}

function placing(competitorId: string, fleetName: string, rank: number): PublishedPlacing {
  return {
    competitorId,
    fleetName,
    rank,
    fleetSize: 2,
    multiFleet: true,
    sailNumber: competitorId,
    names: [],
    clubs: [],
    nationality: null,
    age: null,
  };
}

describe('placingsOf', () => {
  it('records each competitor’s rank, fleet size and published fields', () => {
    const out = placingsOf(
      standings({ IRC: [{ id: 'a', rank: 1, nat: 'IRL' }, { id: 'b', rank: 2 }] }),
      { hasRaces: true, multiFleet: false },
    );
    expect(out).toEqual([
      {
        competitorId: 'a', fleetName: 'IRC', rank: 1, fleetSize: 2, multiFleet: false,
        sailNumber: 'a', names: ['Helm a'], clubs: ['HYC'], nationality: 'IRL', age: 30,
      },
      {
        competitorId: 'b', fleetName: 'IRC', rank: 2, fleetSize: 2, multiFleet: false,
        sailNumber: 'b', names: ['Helm b'], clubs: ['HYC'], nationality: null, age: 30,
      },
    ]);
  });

  it('places nobody before a race is sailed', () => {
    const out = placingsOf(standings({ IRC: [{ id: 'a', rank: 1 }] }), {
      hasRaces: false,
      multiFleet: false,
    });
    expect(out[0]).toMatchObject({ competitorId: 'a', rank: null, fleetSize: null });
  });

  it('keeps one row per competitor per fleet', () => {
    const out = placingsOf(
      standings({ IRC: [{ id: 'a', rank: 1 }], Echo: [{ id: 'a', rank: 3 }] }),
      { hasRaces: true, multiFleet: true },
    );
    expect(out.map((p) => [p.fleetName, p.rank])).toEqual([['IRC', 1], ['Echo', 3]]);
  });
});

describe('pageCoverage', () => {
  const groups = new Map([['Overall', new Set(['IRC', 'Echo'])] as const]);

  it('a fleet’s page shows that fleet, a combined page its members', () => {
    expect(pageCoverage({ fleetName: 'IRC' }, groups)).toEqual(new Set(['IRC']));
    expect(pageCoverage({ fleetName: 'Overall' }, groups)).toEqual(new Set(['IRC', 'Echo']));
  });

  it('the default page shows every fleet', () => {
    expect(pageCoverage({ fleetName: 'Default', isDefault: true }, groups)).toBe('all');
    expect(pageCoverage({ fleetName: 'Championship', isDefault: true, isNamedPage: true }, groups)).toBe('all');
  });

  it('pages that are not standings show no fleet', () => {
    for (const page of [
      { fleetName: 'Prizes', isPrizes: true },
      { fleetName: 'Entries', isEntryList: true },
      { fleetName: 'Schedule', isSchedule: true, isAuxiliary: true },
      { fleetName: 'Fleet assignments', isAuxiliary: true },
      { fleetName: 'Race results', isNamedPage: true },
    ]) {
      expect(pageCoverage(page, groups)).toEqual(new Set());
    }
  });

  it('a group over every fleet covers them all', () => {
    const fleets = [{ id: 'f1', name: 'IRC' }, { id: 'f2', name: 'Echo' }] as Fleet[];
    const g = groupCoverage(
      [
        { name: 'Everyone', fleetMode: 'all', fleetIds: [] },
        { name: ' Big boats ', fleetMode: 'chosen', fleetIds: ['f1'] },
      ] as unknown as PublishingGroup[],
      fleets,
    );
    expect(g.get('Everyone')).toBe('all');
    expect(g.get('Big boats')).toEqual(new Set(['IRC']));
  });

  it('coverageOf unions the pages', () => {
    expect(coverageOf([{ fleetName: 'IRC' }, { fleetName: 'Entries', isEntryList: true }], groups)).toEqual(
      new Set(['IRC']),
    );
    expect(coverageOf([{ fleetName: 'IRC' }, { fleetName: 'Default', isDefault: true }], groups)).toBe('all');
  });
});

describe('followPages', () => {
  const previous = [placing('a', 'IRC', 1), placing('b', 'Echo', 1)];
  const next = [placing('a', 'IRC', 2), placing('b', 'Echo', 2), placing('c', 'Sports', 1)];

  it('takes the fleets this publish built from it', () => {
    expect(followPages(previous, next, 'all', 'all')).toEqual(next);
  });

  it('keeps what a live page left unticked had', () => {
    const out = followPages(previous, next, new Set(['IRC']), new Set(['IRC', 'Echo']));
    expect(out).toEqual([placing('a', 'IRC', 2), placing('b', 'Echo', 1)]);
  });

  it('drops a fleet left with no live page, and never adds an unpublished one', () => {
    const out = followPages(previous, next, new Set(), new Set(['IRC']));
    expect(out).toEqual([placing('a', 'IRC', 1)]);
  });
});

describe('publishedCompetitors', () => {
  it('keeps each competitor’s best placing, naming its fleet only when there are several', () => {
    const out = publishedCompetitors([
      { ...placing('a', 'IRC', 3), clubs: ['HYC', 'NYC'] },
      { ...placing('a', 'Echo', 1), names: ['Ann'] },
      { ...placing('b', 'IRC', 2), multiFleet: false },
    ]);
    expect(out.get('a')).toMatchObject({ rank: 1, fleetName: 'Echo', names: ['Ann'] });
    expect(out.get('b')).toMatchObject({ rank: 2, fleetName: null });
  });

  it('prefers a placing to none', () => {
    const out = publishedCompetitors([
      { ...placing('a', 'IRC', 1), rank: null, fleetSize: null },
      placing('a', 'Echo', 4),
    ]);
    expect(out.get('a')?.rank).toBe(4);
  });
});

describe('publishedArcEntries', () => {
  const entry = (competitorId: string, seriesId: string, extra: object = {}) => ({
    competitorId,
    seriesId,
    sailNumber: 'LIVE',
    club: 'LIVE',
    age: 99,
    role: 'primary' as const,
    sailedWith: '',
    asPublished: false,
    ...extra,
  });
  const published = publishedCompetitors([
    { ...placing('a', 'IRC', 1), sailNumber: 'IRL1', clubs: ['HYC'], names: ['Ann', 'Bob'], age: 12 },
  ]);

  it('takes the published fields in place of the live ones', () => {
    const [e] = publishedArcEntries([entry('a', 's1')], new Set(['s1']), published);
    expect(e).toMatchObject({ sailNumber: 'IRL1', club: 'HYC', age: 12, sailedWith: '' });
    expect(e.published?.rank).toBe(1);
  });

  it('names whose boat a crewing appearance was, as published', () => {
    const [e] = publishedArcEntries([entry('a', 's1', { role: 'crew' })], new Set(['s1']), published);
    expect(e.sailedWith).toBe('Ann & Bob');
  });

  it('leaves out unpublished series and competitors not yet published', () => {
    expect(publishedArcEntries([entry('a', 's2')], new Set(['s1']), published)).toEqual([]);
    expect(publishedArcEntries([entry('z', 's1')], new Set(['s1']), published)).toEqual([]);
  });

  it('keeps an as-published entry as it stands', () => {
    const e = entry('z', 's1', { asPublished: true });
    expect(publishedArcEntries([e], new Set(['s1']), published)).toEqual([{ ...e, published: null }]);
  });
});
