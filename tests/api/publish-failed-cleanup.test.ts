// @vitest-environment node

/**
 * When the files a change to a publication replaced can't be deleted, the
 * change still goes through in full: the files are no longer used, so leaving
 * them behind harms nothing. Unpublishing is the exception: it fails, and
 * works when tried again.
 *
 * Skipped when DATABASE_URL is unset.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { and, eq } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';

import * as schema from '@/lib/db/schema';
import type { ArchiveSeriesDoc } from '@/lib/archive-kit/format';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';
import { putArchiveSeries } from '@/lib/api-handlers/archive';
import * as series from '@/lib/api-handlers/series';
import * as fleets from '@/lib/api-handlers/fleets';
import * as competitors from '@/lib/api-handlers/competitors';
import * as races from '@/lib/api-handlers/races';
import * as finishes from '@/lib/api-handlers/finishes';
import { publishSeries, retractPage, unpublishBySeries } from '@/lib/api-handlers/publish';
import { readPublishedHtml, readPublishedObject } from '@/lib/blob-storage';
import { publishedResourceKey } from '@/lib/public-api/store';
import { getPublishedBySeries } from '@/lib/published-repository';
import { UnavailableError } from '@/lib/time-limits';
import { standingsSchema } from '@/lib/validation/public-api-v1';

const blob = vi.hoisted(() => ({ deletesFail: false }));
vi.mock('@/lib/blob-storage', async (original) => {
  const real = await original<typeof import('@/lib/blob-storage')>();
  return {
    ...real,
    deletePublishedHtml: async (locator: string) => {
      if (blob.deletesFail) throw new UnavailableError(`deleting ${locator} took longer than 10s`);
      return real.deletePublishedHtml(locator);
    },
  };
});

const DATABASE_URL = process.env.DATABASE_URL;
const uuid = () => crypto.randomUUID();

describe.skipIf(!DATABASE_URL)('replaced files that cannot be deleted', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  const workspaceId = `org_pfc_${uuid().replace(/-/g, '')}`;
  const seriesId = uuid();
  const raceId = uuid();
  const boats = ['1', '2'].map((sail) => ({ id: uuid(), finishId: uuid(), sail }));
  const ctx: WorkspaceContext = {
    userId: 'pfc-user', email: 'pfc@sailscoring.test', workspaceId,
    workspaceSlug: `pfc-${workspaceId.slice(8, 18)}`, role: 'owner', features: [],
  };
  let logged!: ReturnType<typeof vi.spyOn>;

  const finish = (boat: (typeof boats)[number], resultCode: 'DNF' | null) =>
    finishes.putFinish(ctx, raceId, boat.finishId, {
      id: boat.finishId, raceId, competitorId: boat.id, sortOrder: Number(boat.sail),
      tiedWithPrevious: false, resultCode, startPresent: null,
      penaltyCode: null, penaltyOverride: null, redressMethod: null,
      redressExcludeRaceIds: null, redressIncludeRaceIds: null,
      redressIncludeAllLater: false, redressPoints: null,
    });

  const publication = async () => (await getPublishedBySeries(seriesId))!;
  const loggedText = () => logged.mock.calls.map((call: unknown[]) => String(call[0])).join('\n');
  const publishRevisions = () =>
    db
      .select({ id: schema.seriesRevision.id })
      .from(schema.seriesRevision)
      .where(and(eq(schema.seriesRevision.seriesId, seriesId), eq(schema.seriesRevision.kind, 'publish')));
  const activity = (action: string) =>
    db
      .select({ id: schema.activityLog.id })
      .from(schema.activityLog)
      .where(and(eq(schema.activityLog.seriesId, seriesId), eq(schema.activityLog.action, action)));

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    await db.insert(schema.organization).values({
      id: workspaceId, name: 'Failed cleanup', slug: ctx.workspaceSlug, createdAt: new Date(),
    });
    await series.putSeries(ctx, seriesId, {
      id: seriesId, name: 'Dinghy Regatta', venue: 'HYC',
      startDate: '2026-09-01', endDate: '2026-10-31',
      venueLogoUrl: '', eventLogoUrl: '', venueUrl: '', eventUrl: '',
      createdAt: Date.now(), lastSavedAt: null, lastModifiedAt: Date.now(),
      scoringMode: 'scratch' as const, discardThresholds: [], dnfScoring: 'seriesEntries' as const,
      ftpHost: '', ftpPath: '', ftpPaths: {}, includeJsonExport: true,
      enabledCompetitorFields: [], primaryPersonLabel: 'helm' as const, subdivisionAxes: [],
    });
    for (const [i, name] of ['Cruisers', 'Whitesails'].entries()) {
      const fleetId = uuid();
      await fleets.putFleet(ctx, seriesId, fleetId, {
        id: fleetId, seriesId, name, displayOrder: i, scoringSystem: 'scratch' as const,
      });
      await competitors.putCompetitor(ctx, seriesId, boats[i].id, {
        id: boats[i].id, seriesId, fleetIds: [fleetId], sailNumber: boats[i].sail,
        names: [`Helm ${boats[i].sail}`], clubs: ['HYC'], gender: '' as const, age: null,
        createdAt: Date.now(),
      });
    }
    await races.putRace(ctx, seriesId, raceId, {
      id: raceId, seriesId, raceNumber: 1, date: '2026-09-20', createdAt: Date.now(),
    });
  });

  beforeEach(async () => {
    await unpublishBySeries(ctx, seriesId);
    for (const boat of boats) await finish(boat, null);
    await publishSeries(ctx, seriesId, {});
    logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    blob.deletesFail = false;
    logged.mockRestore();
  });

  afterAll(async () => {
    await unpublishBySeries(ctx, seriesId);
    await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    await sql.end();
  });

  test('a publish succeeds, and is recorded in the history', async () => {
    const before = await publication();
    const revisions = (await publishRevisions()).length;
    const entries = (await activity('publish.published')).length;
    for (const boat of boats) await finish(boat, 'DNF');

    blob.deletesFail = true;
    await publishSeries(ctx, seriesId, {});

    const after = await publication();
    expect(after.contentHash).not.toBe(before.contentHash);
    for (const p of after.pages) expect(await readPublishedHtml(p.blobUrl)).toContain('DNF');
    expect(await publishRevisions()).toHaveLength(revisions + 1);
    expect(await activity('publish.published')).toHaveLength(entries + 1);
    // Every file left behind is named, the data file among them.
    expect(before.dataBlobUrl).toBeTruthy();
    for (const url of [...before.pages.map((p) => p.blobUrl), before.dataBlobUrl!]) {
      expect(loggedText()).toContain(url);
    }
  });

  test('removing a page takes it out of the published results API too', async () => {
    const { id, pages } = await publication();
    const entries = (await activity('publish.page-retracted')).length;

    blob.deletesFail = true;
    await retractPage(ctx, seriesId, 'whitesails');

    expect((await publication()).pages.map((p) => p.subPath)).toEqual(['cruisers']);
    const standings = standingsSchema.parse(
      JSON.parse((await readPublishedObject(publishedResourceKey(id, 'standings')))!),
    );
    const sails = standings.tables.flatMap((t) => t.rows).map((r) => r.competitor.sailNumber);
    expect(sails).toEqual(['1']);
    expect(await activity('publish.page-retracted')).toHaveLength(entries + 1);
    expect(loggedText()).toContain(pages.find((p) => p.subPath === 'whitesails')!.blobUrl);
  });

  test('unpublishing fails, and works when tried again', async () => {
    blob.deletesFail = true;
    await expect(unpublishBySeries(ctx, seriesId)).rejects.toThrow(UnavailableError);
    expect(await publication()).not.toBeNull();

    blob.deletesFail = false;
    await unpublishBySeries(ctx, seriesId);
    expect(await publication()).toBeNull();
  });

  test('an archive ingest succeeds', async () => {
    const archiveId = uuid();
    const fleetId = uuid();
    const competitorId = uuid();
    const doc = (name: string): ArchiveSeriesDoc => ({
      formatVersion: 1,
      series: {
        id: archiveId, name, venue: 'HYC', startDate: '2015-06-13',
        publishedSlug: 'regatta-2015', source: 'sailwave',
      },
      fleets: [{
        id: fleetId, name: 'Main Fleet', subPath: 'main-fleet',
        results: {
          caption: 'Sailed: 1, Entries: 1',
          leadColumns: [{ key: 'sailno', label: 'Sail Number' }],
          raceHeaders: [{ label: 'R1' }],
          summaryColumns: [{ key: 'nett', label: 'Nett' }],
          rows: [{
            competitorId, rank: 1, rankLabel: '1',
            leadCells: ['1605'], raceCells: [{ text: '1' }], summaryCells: ['1'],
          }],
        },
      }],
      competitors: [{ id: competitorId, fleetIds: [fleetId], sailNumber: '1605', name: 'Helm', club: 'HYC' }],
    });
    await putArchiveSeries(ctx, archiveId, doc('Regatta 2015'));
    const before = (await getPublishedBySeries(archiveId))!;

    blob.deletesFail = true;
    await putArchiveSeries(ctx, archiveId, doc('Dinghy Regatta 2015'));

    const after = (await getPublishedBySeries(archiveId))!;
    expect(await readPublishedHtml(after.pages[0].blobUrl)).toContain('Dinghy Regatta 2015');
    expect(loggedText()).toContain(before.pages[0].blobUrl);
    // Done with: the same document again changes nothing.
    expect((await putArchiveSeries(ctx, archiveId, doc('Dinghy Regatta 2015'))).unchanged).toBe(true);
  });
});
