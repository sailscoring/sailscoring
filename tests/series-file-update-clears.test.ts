/**
 * Updating a series from a file replaces the series with the file: a field
 * the file doesn't carry is cleared, not left as it was. The only fields an
 * update keeps are the workspace's own (where the series is filed, its
 * lineage, its place in the list) and its identity.
 */
import { describe, expect, it } from 'vitest';
import { buildSeriesFile, openSeriesFromFile, updateSeriesFromFile } from '@/lib/series-file';
import type { Series } from '@/lib/types';
import { fullSeries } from './support/full-series';
import { memorySeriesRepos } from './support/memory-series-repos';

/** A series that sets nothing it doesn't have to. */
function plainSeries(): Series {
  return {
    id: crypto.randomUUID(),
    name: 'Plain',
    venue: '',
    startDate: '2026-09-05',
    endDate: '',
    venueLogoUrl: '',
    eventLogoUrl: '',
    venueUrl: '',
    eventUrl: '',
    createdAt: 0,
    lastSavedAt: null,
    lastModifiedAt: 0,
    scoringMode: 'scratch',
    discardThresholds: [],
    dnfScoring: 'seriesEntries',
    ftpHost: '',
    ftpPath: '',
    ftpPaths: {},
    includeJsonExport: true,
    enabledCompetitorFields: [],
    primaryPersonLabel: 'competitor',
    subdivisionAxes: [],
  };
}

/** What an update keeps of the series it replays over. */
const KEPT = [
  'id', 'createdAt', 'lastSavedAt', 'lastModifiedAt',
  'categoryId', 'archived', 'asPublished', 'source', 'previousSeriesId', 'displayOrder', 'version',
] as const satisfies readonly (keyof Series)[];

describe('updating a series from a file', () => {
  it('leaves the series as opening the file would, apart from what it keeps', async () => {
    const plain = plainSeries();
    const from = memorySeriesRepos({
      series: plain, fleets: [], competitors: [], races: [], raceStarts: [], finishes: [], subSeries: [], ratingOverrides: [],
    });
    const file = await buildSeriesFile(plain.id, from.repos);

    const opened = memorySeriesRepos();
    const openedId = await openSeriesFromFile(file, opened.repos);

    const existing = fullSeries();
    const updated = memorySeriesRepos(existing);
    await updateSeriesFromFile(existing.series.id, file, updated.repos);

    const strip = (s: Series) => {
      const rest: Partial<Series> = { ...s };
      for (const k of KEPT) delete rest[k];
      // An absent field and one set to undefined are the same stored value.
      return JSON.parse(JSON.stringify(rest));
    };
    expect(strip(updated.store.series.get(existing.series.id)!)).toEqual(
      strip(opened.store.series.get(openedId)!),
    );
  });
});
