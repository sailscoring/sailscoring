// @vitest-environment node

/**
 * The stored files of a workspace's publications, as a mirror reads them:
 * the listing flags as-published series, lists orphans, leaves out a data
 * file the series opted out of, and each file comes back exactly as stored,
 * without the navigation and footer the public page adds.
 *
 * Skipped when DATABASE_URL is unset.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';
import { NextRequest } from 'next/server';

import * as schema from '@/lib/db/schema';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';

vi.mock('@/lib/auth/require-workspace', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/auth/require-workspace')>();
  return { ...original, requireWorkspace: vi.fn() };
});

import { requireWorkspace } from '@/lib/auth/require-workspace';
import * as series from '@/lib/api-handlers/series';
import * as competitors from '@/lib/api-handlers/competitors';
import * as races from '@/lib/api-handlers/races';
import * as finishes from '@/lib/api-handlers/finishes';
import { publishSeries } from '@/lib/api-handlers/publish';
import { readPublishedHtml } from '@/lib/blob-storage';
import { getPublishedBySeries } from '@/lib/published-repository';
import { publishedFilesListSchema, type PublishedFilesItem } from '@/lib/validation/published-files';
import { GET as listGET } from '@/app/api/v1/published/files/route';
import { GET as fileGET } from '@/app/api/v1/published/[id]/files/[...subPath]/route';
import { GET as publicGET } from '@/app/p/[[...slug]]/route';
import { settlePublicSite } from '../support/public-site';

const DATABASE_URL = process.env.DATABASE_URL;
const mockedRequire = requireWorkspace as ReturnType<typeof vi.fn>;

function uuid() {
  return crypto.randomUUID();
}

describe.skipIf(!DATABASE_URL)('the stored files of a workspace’s publications', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  let workspaceId: string;
  let ctx: WorkspaceContext;
  const ids: Record<string, string> = {};

  /** A published one-race series. */
  async function published(name: string, includeJsonExport = true): Promise<string> {
    const seriesId = uuid();
    await series.putSeries(ctx, seriesId, {
      id: seriesId, name, venue: 'HYC', startDate: '2026-06-01', endDate: '2026-06-30',
      venueLogoUrl: '', eventLogoUrl: '', venueUrl: '', eventUrl: '',
      createdAt: Date.now(), lastSavedAt: null, lastModifiedAt: Date.now(),
      scoringMode: 'scratch' as const, discardThresholds: [], dnfScoring: 'seriesEntries' as const,
      ftpHost: '', ftpPath: '', ftpPaths: {}, includeJsonExport,
      enabledCompetitorFields: [], primaryPersonLabel: 'helm' as const, subdivisionAxes: [],
    });
    const raceId = uuid();
    await races.putRace(ctx, seriesId, raceId, {
      id: raceId, seriesId, raceNumber: 1, date: '2026-06-06', createdAt: Date.now(),
    });
    const competitorId = uuid();
    await competitors.putCompetitor(ctx, seriesId, competitorId, {
      id: competitorId, seriesId, fleetIds: [], sailNumber: '1', names: ['Aurelia'],
      clubs: ['HYC'], gender: '' as const, age: null, createdAt: Date.now(),
    });
    const finishId = uuid();
    await finishes.putFinish(ctx, raceId, finishId, {
      id: finishId, raceId, competitorId, sortOrder: 1,
      tiedWithPrevious: false, resultCode: null, startPresent: null,
      penaltyCode: null, penaltyOverride: null, redressMethod: null,
      redressExcludeRaceIds: null, redressIncludeRaceIds: null,
      redressIncludeAllLater: false, redressPoints: null,
    });
    await publishSeries(ctx, seriesId, {});
    return seriesId;
  }

  async function list(): Promise<PublishedFilesItem[]> {
    const res = await listGET(new NextRequest('http://localhost/api/v1/published/files'), {
      params: Promise.resolve({}),
    });
    expect(res.status).toBe(200);
    return publishedFilesListSchema.parse(await res.json());
  }

  function file(url: string) {
    const [, id, subPath] = /^\/api\/v1\/published\/([^/]+)\/files\/(.+)$/.exec(url)!;
    return fileGET(new NextRequest(`http://localhost${url}`), {
      params: Promise.resolve({ id, subPath: subPath.split('/').map(decodeURIComponent) }),
    });
  }

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    workspaceId = `org_pfl_${uuid().replace(/-/g, '')}`;
    const slug = `pfl-${workspaceId.slice(8, 18)}`;
    await db.insert(schema.organization).values({ id: workspaceId, name: 'Files', slug, createdAt: new Date() });
    ctx = {
      userId: 'pfl-user', email: 'pfl@sailscoring.test', workspaceId, workspaceSlug: slug,
      role: 'owner', features: [],
    };
    mockedRequire.mockResolvedValue(ctx);

    ids.live = await published('Summer Series');
    ids.noData = await published('No Data Series', false);
    ids.asPublished = await published('Archive Series');
    await db.update(schema.series).set({ asPublished: true }).where(eq(schema.series.id, ids.asPublished));
    const orphan = await published('Gone Series');
    ids.orphan = (await getPublishedBySeries(orphan))!.id;
    await db.delete(schema.series).where(eq(schema.series.id, orphan));
    await settlePublicSite();
  });

  afterAll(async () => {
    if (workspaceId) {
      await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    }
    await sql?.end();
  });

  test('lists every publication with its pages and data file', async () => {
    const items = await list();
    const bySeries = new Map(items.map((i) => [i.seriesId, i]));

    const live = bySeries.get(ids.live)!;
    expect(live).toMatchObject({
      name: 'Summer Series', slug: 'summer-series', asPublished: false, orphaned: false,
    });
    expect(live.pages).toEqual([
      expect.objectContaining({
        subPath: 'standings',
        kind: 'standings',
        path: `/p/${ctx.workspaceSlug}/summer-series/standings`,
        url: `/api/v1/published/${live.id}/files/standings`,
      }),
    ]);
    expect(live.dataFile?.path).toMatch(/^\/p\/.+\/summer-series\/.+\.sailscoring\.json$/);

    expect(bySeries.get(ids.noData)!.dataFile).toBeNull();
    expect(bySeries.get(ids.asPublished)!.asPublished).toBe(true);

    const orphan = items.find((i) => i.id === ids.orphan)!;
    expect(orphan).toMatchObject({ seriesId: null, orphaned: true, slug: 'gone-series' });
    expect(orphan.pages).toHaveLength(1);
  });

  test('returns each file as stored, without the public page’s additions', async () => {
    const items = await list();
    const live = items.find((i) => i.seriesId === ids.live)!;
    const stored = (await getPublishedBySeries(ids.live))!;

    const page = await file(live.pages[0].url);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(page.headers.get('etag')).toBe(`"${live.contentHash}"`);
    const html = await page.text();
    expect(html).toBe(await readPublishedHtml(stored.pages[0].blobUrl));
    // The public page serves the same results with more around them.
    const served = await publicGET(new NextRequest(`http://localhost${live.pages[0].path}`), {
      params: Promise.resolve({ slug: live.pages[0].path.split('/').slice(2) }),
    });
    expect(served.status).toBe(200);
    expect(await served.text()).not.toBe(html);

    const data = await file(live.dataFile!.url);
    expect(data.status).toBe(200);
    expect(data.headers.get('content-type')).toBe('application/json');
    expect(await data.text()).toBe(await readPublishedHtml(stored.dataBlobUrl!));
  });

  test('nothing but a publication’s own files, in the caller’s workspace', async () => {
    const items = await list();
    const noData = items.find((i) => i.seriesId === ids.noData)!;
    const live = items.find((i) => i.seriesId === ids.live)!;
    // A data file the series opted out of isn't there to fetch.
    expect((await file(`/api/v1/published/${noData.id}/files/${live.dataFile!.subPath}`)).status).toBe(404);
    expect((await file(`/api/v1/published/${live.id}/files/elsewhere`)).status).toBe(404);
    expect((await file(`/api/v1/published/${uuid()}/files/standings`)).status).toBe(404);

    mockedRequire.mockResolvedValueOnce({ ...ctx, workspaceId: 'org_someone_else' });
    expect((await file(live.pages[0].url)).status).toBe(404);
  });
});
