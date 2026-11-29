/**
 * A published page's content hash leaves out when the page was built, so a
 * page published at 10:02 and built again at 14:40 with the same results
 * reads as unchanged — and a change reaches exactly the pages that show it.
 */
import { describe, it, expect } from 'vitest';

import { buildFleetHtmlFiles } from '@/lib/results-export';
import { pageContentHash } from '@/lib/publish-page-hash';
import type { ExportRepos } from '@/lib/public-export';
import type { Competitor, Finish, Fleet, PublishingGroup, Race, Series } from '@/lib/types';

const FLEETS: Fleet[] = [
  { id: 'f-a', seriesId: 's1', name: 'Class 1', displayOrder: 0, scoringSystem: 'scratch' },
  { id: 'f-b', seriesId: 's1', name: 'Class 2', displayOrder: 1, scoringSystem: 'scratch' },
];

const COMPETITORS: Competitor[] = [
  { id: 'c1', seriesId: 's1', fleetIds: ['f-a'], sailNumber: '101', names: ['A'], clubs: [], gender: '', age: null, createdAt: 0 },
  { id: 'c2', seriesId: 's1', fleetIds: ['f-a'], sailNumber: '102', names: ['B'], clubs: [], gender: '', age: null, createdAt: 0 },
  { id: 'c3', seriesId: 's1', fleetIds: ['f-b'], sailNumber: '201', names: ['C'], clubs: [], gender: '', age: null, createdAt: 0 },
];

const RACES: Race[] = [{ id: 'r1', seriesId: 's1', raceNumber: 1, name: null, date: '2026-09-05', createdAt: 0 }];

function finishes(order: string[]): Finish[] {
  return order.map((competitorId, i) => ({
    id: `r1-${competitorId}`, raceId: 'r1', competitorId, sortOrder: i + 1, tiedWithPrevious: false,
    resultCode: null, startPresent: null, penaltyCode: null, penaltyOverride: null,
    redressMethod: null, redressExcludeRaceIds: null, redressIncludeRaceIds: null,
    redressIncludeAllLater: false, redressPoints: null,
  }));
}

const OVERALL: PublishingGroup = {
  id: 'g', name: 'Overall', fleetMode: 'all', fleetIds: [], detail: 'standings',
};

const SERIES: Series = {
  id: 's1', name: 'Autumn League', venue: 'HYC', startDate: '2026-09-01', endDate: '',
  venueLogoUrl: '', eventLogoUrl: '', venueUrl: '', eventUrl: '',
  createdAt: 0, lastSavedAt: null, lastModifiedAt: 0, scoringMode: 'scratch',
  discardThresholds: [], dnfScoring: 'seriesEntries', ftpHost: '', ftpPath: '', ftpPaths: {},
  includeJsonExport: false, enabledCompetitorFields: [], primaryPersonLabel: 'helm',
  subdivisionAxes: [], publishingGroups: [OVERALL],
};

function makeRepos(finishRows: Finish[]): ExportRepos {
  return {
    seriesRepo: { get: async (id: string) => (id === SERIES.id ? SERIES : undefined) },
    competitorRepo: { listBySeries: async () => COMPETITORS },
    raceRepo: { listBySeries: async () => RACES },
    fleetRepo: { listBySeries: async () => FLEETS },
    subSeriesRepo: { listBySeries: async () => [] },
    finishRepo: { listBySeries: async () => finishRows },
    raceStartRepo: { listBySeries: async () => [] },
    raceRatingOverrideRepo: { listBySeries: async () => [] },
  } as unknown as ExportRepos;
}

async function hashes(finishRows: Finish[], generatedAt: Date): Promise<Map<string, string>> {
  const build = await buildFleetHtmlFiles(makeRepos(finishRows), 's1', undefined, {
    includeEntryList: true,
    generatedAt,
  });
  return new Map(
    await Promise.all(
      build!.files.map(async (f) => [f.fleetName, await pageContentHash(f.html, generatedAt)] as const),
    ),
  );
}

const MORNING = new Date('2026-09-05T10:02:00Z');
const AFTERNOON = new Date('2026-09-05T14:40:00Z');

describe('pageContentHash', () => {
  it('reads two builds of the same results at different times as the same page', async () => {
    const order = ['c1', 'c2', 'c3'];
    const morning = await hashes(finishes(order), MORNING);
    const afternoon = await hashes(finishes(order), AFTERNOON);
    expect([...morning.keys()]).toEqual(['Overall', 'Class 1', 'Class 2', 'Entries']);
    expect(afternoon).toEqual(morning);
  });

  it('changes the hash of the pages that show a change, and only those', async () => {
    const before = await hashes(finishes(['c1', 'c2', 'c3']), MORNING);
    // Class 1's two boats swap places; Class 2's lone boat is untouched.
    const after = await hashes(finishes(['c2', 'c1', 'c3']), AFTERNOON);
    expect(after.get('Class 1')).not.toBe(before.get('Class 1'));
    expect(after.get('Overall')).not.toBe(before.get('Overall'));
    expect(after.get('Class 2')).toBe(before.get('Class 2'));
    expect(after.get('Entries')).toBe(before.get('Entries'));
  });
});
