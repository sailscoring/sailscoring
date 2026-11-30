/**
 * Every stored field of a series and its children, carried through every
 * format a series travels in: the `.sailscoring` file (opened, restored, and
 * replayed over an existing series) and the public JSON export.
 *
 * What each format deliberately leaves behind is listed below with the
 * reason. Adding a field to a type without carrying it through a format fails
 * here, naming the format and the field — or, until the field is given a
 * value, fails to compile in tests/support/full-series.ts. The database round
 * trip is tests/db/schema-roundtrip.test.ts; the follow-on copy is
 * tests/api/series-follow-on.test.ts.
 */
import { describe, it } from 'vitest';
import {
  buildSeriesFile,
  openSeriesFromFile,
  parseSeriesFile,
  restoreSeriesFromFile,
  updateSeriesFromFile,
} from '@/lib/series-file';
import { buildPublicExportFromSnapshot, importPublicExport, parsePublicExport } from '@/lib/public-export';
import { fullSeries, type FullSeries } from './support/full-series';
import { memorySeriesRepos } from './support/memory-series-repos';
import { expectEveryFieldCarried, type NotCarried } from './support/field-roundtrip';

const VERSION = 'server-side concurrency token';
const NOW = 'stamped with the time of the write';

/** What every write of a series' children leaves behind. */
const CHILDREN = {
  fleet: {
    splitRoundId: 'round ownership is re-stamped from the split-fleet block, not carried on the fleet',
    version: VERSION,
  },
  competitor: { createdAt: NOW, version: VERSION },
  race: { createdAt: NOW, version: VERSION },
  raceStart: { version: VERSION },
  finish: { version: VERSION },
  subSeries: { version: VERSION },
  ratingOverride: { version: VERSION },
} satisfies NotCarried;

/** A series written as a new one, from a file. */
const FILE_NEW_SERIES: NotCarried['series'] = {
  createdAt: NOW,
  lastModifiedAt: NOW,
  lastSavedAt: 'file tracking starts afresh: the new series has never been saved',
  categoryId: 'workspace-local; the import dialog picks one',
  asPublished: 'set by the archive ingest, never written to a file',
  source: 'provenance comes from the caller (the Sailwave wizard), not the file',
  previousSeriesId: 'follow-on lineage is workspace-local',
  displayOrder: 'its place in the workspace list',
  version: VERSION,
};

async function fileOf(source: FullSeries) {
  const from = memorySeriesRepos(source);
  const file = await buildSeriesFile(source.series.id, from.repos);
  return parseSeriesFile(JSON.stringify(file));
}

describe('the .sailscoring file', () => {
  it('carries every field when opened as a new series', async () => {
    const source = fullSeries();
    const file = await fileOf(source);
    const to = memorySeriesRepos();
    const id = await openSeriesFromFile(file, to.repos);
    expectEveryFieldCarried('file open', source, to.snapshot(id), {
      ...CHILDREN,
      series: { ...FILE_NEW_SERIES, archived: 'workspace-local; an opened file lands active' },
    });
  });

  it('carries every field when restored from a deleted series', async () => {
    const source = fullSeries();
    const file = await fileOf(source);
    const to = memorySeriesRepos();
    await restoreSeriesFromFile(source.series.id, file, to.repos);
    // Restored series land archived, as the fixture's is.
    expectEveryFieldCarried('file restore', source, to.snapshot(source.series.id), {
      ...CHILDREN,
      series: FILE_NEW_SERIES,
    });
  });

  it('carries every field when it updates an existing series', async () => {
    const source = fullSeries();
    const file = await fileOf(source);
    // The series being updated differs from the file in everything an
    // update keeps, so keeping it can't pass for carrying the file's.
    const existing = fullSeries();
    Object.assign(existing.series, {
      name: 'Before the update',
      createdAt: 1,
      lastSavedAt: null,
      categoryId: crypto.randomUUID(),
      archived: false,
      asPublished: true,
      source: undefined,
      previousSeriesId: crypto.randomUUID(),
      displayOrder: 0,
      version: 1,
    });
    const to = memorySeriesRepos(existing);
    await updateSeriesFromFile(existing.series.id, file, to.repos);
    const KEPT = 'kept from the series being updated';
    expectEveryFieldCarried('file update', source, to.snapshot(existing.series.id), {
      ...CHILDREN,
      series: {
        createdAt: KEPT,
        lastModifiedAt: NOW,
        lastSavedAt: KEPT,
        categoryId: KEPT,
        archived: KEPT,
        asPublished: KEPT,
        source: KEPT,
        previousSeriesId: KEPT,
        displayOrder: KEPT,
        version: KEPT,
      },
    });
  });
});

describe('the public JSON export', () => {
  it('carries every field it publishes through import', async () => {
    const source = fullSeries();
    const data = parsePublicExport(JSON.stringify(buildPublicExportFromSnapshot(source)));
    const to = memorySeriesRepos();
    const id = await importPublicExport(data, to.repos);
    const PUBLISHING = 'where and how the scorer publishes: an import starts with none';
    const CERT = 'only the figures a reader needs to check the rating travel; the rest is the scorer\'s audit trail';
    expectEveryFieldCarried('public export', source, to.snapshot(id), {
      ...CHILDREN,
      series: {
        ...FILE_NEW_SERIES,
        archived: 'workspace-local; an import lands active',
        ftpServerId: PUBLISHING,
        ftpHost: PUBLISHING,
        ftpPath: PUBLISHING,
        ftpPaths: PUBLISHING,
        ftpPagesExcluded: PUBLISHING,
        publishMode: PUBLISHING,
        ftpLastUploadedAt: PUBLISHING,
        ftpUploadedVersion: PUBLISHING,
        includeJsonExport: PUBLISHING,
        publishingGroups: PUBLISHING,
        publishIndividualFleetPages: PUBLISHING,
        rrsOrgPush: PUBLISHING,
      },
      fleet: {
        ...CHILDREN.fleet,
        importGroups: 'a data-entry aid: which classes in an entry-list import join the fleet',
        ratingVariant: 'which certificate ratings are looked up from; the rating applied travels on the competitor',
      },
      competitor: {
        ...CHILDREN.competitor,
        ircCert: CERT,
        ircSecondaryCert: CERT,
        orcCert: CERT,
      },
      race: {
        ...CHILDREN.race,
        raceSenseLinks: 'import bookkeeping: where a RaceSense import put each race',
      },
      finish: {
        ...CHILDREN.finish,
        unknownSailNumber: 'unresolved finishes aren\'t published, so it travels only on a finish with no competitor',
      },
      subSeries: {
        ...CHILDREN.subSeries,
        startingHandicapSource: 'not in the format: an imported sub-series starts from base handicaps',
        continueFromSubSeriesId: 'not in the format: an imported sub-series starts from base handicaps',
      },
    });
  });
});
