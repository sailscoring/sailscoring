// @vitest-environment node

/**
 * The published-placings backfill: a publication made before placings were
 * captured gets the ones a publish would have captured, kept to the fleets
 * its live pages show, and is written only with `--apply`.
 *
 * Skipped when DATABASE_URL is unset.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';

import * as schema from '@/lib/db/schema';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';
import * as series from '@/lib/api-handlers/series';
import * as fleets from '@/lib/api-handlers/fleets';
import * as competitors from '@/lib/api-handlers/competitors';
import * as races from '@/lib/api-handlers/races';
import * as finishes from '@/lib/api-handlers/finishes';
import { publishSeries } from '@/lib/api-handlers/publish';
import { getPublishedBySeries, getPublishedPlacings } from '@/lib/published-repository';
import { runCli as backfill } from '@/scripts/backfill-published-placings';

const DATABASE_URL = process.env.DATABASE_URL;
const skip = !DATABASE_URL;

function uuid() {
  return crypto.randomUUID();
}

describe.skipIf(skip)('published-placings backfill', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  let workspaceId: string;
  let slug: string;
  let ctx: WorkspaceContext;

  /** A published two-fleet series, one boat per fleet, whose placings are
   *  then forgotten — a publication made before they were captured. */
  async function publishedWithoutPlacings(name: string, publishFleets?: string[]) {
    const seriesId = uuid();
    await series.putSeries(ctx, seriesId, {
      id: seriesId, name, venue: 'HYC',
      startDate: '2026-07-01', endDate: '2026-07-31',
      venueLogoUrl: '', eventLogoUrl: '', venueUrl: '', eventUrl: '',
      createdAt: Date.now(), lastSavedAt: null, lastModifiedAt: Date.now(),
      scoringMode: 'scratch' as const, discardThresholds: [], dnfScoring: 'seriesEntries' as const,
      ftpHost: '', ftpPath: '', ftpPaths: {}, includeJsonExport: false,
      enabledCompetitorFields: [], primaryPersonLabel: 'helm' as const, subdivisionAxes: [],
    });
    const raceId = uuid();
    await races.putRace(ctx, seriesId, raceId, {
      id: raceId, seriesId, raceNumber: 1, date: '2026-07-04', createdAt: Date.now(),
    });
    const ids: Record<string, string> = {};
    for (const [i, fleetName] of ['Cruisers', 'Whitesails'].entries()) {
      const fleetId = uuid();
      await fleets.putFleet(ctx, seriesId, fleetId, {
        id: fleetId, seriesId, name: fleetName, displayOrder: i, scoringSystem: 'scratch' as const,
      });
      const competitorId = uuid();
      ids[fleetName] = competitorId;
      await competitors.putCompetitor(ctx, seriesId, competitorId, {
        id: competitorId, seriesId, fleetIds: [fleetId], sailNumber: `${i + 1}`,
        names: [`Helm ${i + 1}`], clubs: [], gender: '' as const, age: null, createdAt: Date.now(),
      });
      const finishId = uuid();
      await finishes.putFinish(ctx, raceId, finishId, {
        id: finishId, raceId, competitorId, sortOrder: i + 1,
        tiedWithPrevious: false, resultCode: null, startPresent: null,
        penaltyCode: null, penaltyOverride: null, redressMethod: null,
        redressExcludeRaceIds: null, redressIncludeRaceIds: null,
        redressIncludeAllLater: false, redressPoints: null,
      });
    }
    await publishSeries(ctx, seriesId, publishFleets ? { fleets: publishFleets } : {});
    const published = (await getPublishedBySeries(seriesId))!;
    const captured = await getPublishedPlacings(published.id);
    await db
      .delete(schema.publishedPlacings)
      .where(eq(schema.publishedPlacings.publicationId, published.id));
    return { seriesId, publicationId: published.id, captured, ids };
  }

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    workspaceId = `org_ppb_${uuid().replace(/-/g, '')}`;
    slug = `ppb-${workspaceId.slice(8, 18)}`;
    await db.insert(schema.organization).values({ id: workspaceId, name: 'Backfill', slug, createdAt: new Date() });
    ctx = { userId: 'ppb-user', email: 'ppb@sailscoring.test', workspaceId, workspaceSlug: slug, role: 'owner', features: [] };
  });

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (workspaceId) {
      await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    }
    await sql?.end();
  });

  test('reports without writing, then captures what the publish did', async () => {
    const { publicationId, captured } = await publishedWithoutPlacings('Backfill League');
    expect(captured).toHaveLength(2);

    expect(await backfill(['--workspace', slug])).toBe(0);
    expect(await getPublishedPlacings(publicationId)).toEqual([]);

    expect(await backfill(['--workspace', slug, '--apply'])).toBe(0);
    const sort = (ps: typeof captured) => [...ps].sort((a, b) => a.fleetName.localeCompare(b.fleetName));
    expect(sort(await getPublishedPlacings(publicationId))).toEqual(sort(captured));
  });

  test('keeps to the fleets the live pages show', async () => {
    const { publicationId, ids } = await publishedWithoutPlacings('Half League', ['Cruisers']);
    expect(await backfill(['--workspace', slug, '--apply'])).toBe(0);
    expect((await getPublishedPlacings(publicationId)).map((p) => p.competitorId)).toEqual([ids.Cruisers]);
  });

  test('leaves a publication that has placings alone', async () => {
    const { publicationId } = await publishedWithoutPlacings('Kept League');
    await db.insert(schema.publishedPlacings).values({
      publicationId, workspaceId, competitorId: uuid(), fleetName: 'Cruisers',
      rank: 9, fleetSize: 9, names: [], clubs: [],
    });
    expect(await backfill(['--workspace', slug, '--apply'])).toBe(0);
    expect((await getPublishedPlacings(publicationId)).map((p) => p.rank)).toEqual([9]);
  });
});
