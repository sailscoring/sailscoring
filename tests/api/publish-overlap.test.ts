// @vitest-environment node

/**
 * Two changes to one series' publication at the same time: each keeps what the
 * other did, on the pages and in the published results API.
 *
 * Skipped when DATABASE_URL is unset.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq, like } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';

import * as schema from '@/lib/db/schema';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';
import * as series from '@/lib/api-handlers/series';
import * as fleets from '@/lib/api-handlers/fleets';
import * as competitors from '@/lib/api-handlers/competitors';
import * as races from '@/lib/api-handlers/races';
import * as finishes from '@/lib/api-handlers/finishes';
import { movePage, publishSeries, retractPage, unpublishBySeries } from '@/lib/api-handlers/publish';
import { readPublishedHtml, readPublishedObject } from '@/lib/blob-storage';
import { publishedResourceKey } from '@/lib/public-api/store';
import { getPublishedBySeries } from '@/lib/published-repository';
import { standingsSchema } from '@/lib/validation/public-api-v1';
import { overlap } from '../support/overlap';

const order = overlap();
vi.mock('@/lib/blob-storage', async (original) => {
  const real = await original<typeof import('@/lib/blob-storage')>();
  return {
    ...real,
    putPublishedHtml: async (...args: Parameters<typeof real.putPublishedHtml>) => {
      await order.before('store a page');
      return real.putPublishedHtml(...args);
    },
  };
});

const DATABASE_URL = process.env.DATABASE_URL;
const uuid = () => crypto.randomUUID();

describe.skipIf(!DATABASE_URL)('two changes to a publication at once', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  const workspaceId = `org_pov_${uuid().replace(/-/g, '')}`;
  const seriesId = uuid();
  const raceId = uuid();
  /** Two boats in each fleet: 1 and 3 in Cruisers, 2 and 4 in Whitesails. */
  const boats = [1, 2, 3, 4].map((n) => ({ id: uuid(), finishId: uuid(), sail: `${n}` }));
  const ctx: WorkspaceContext = {
    userId: 'pov-user', email: 'pov@sailscoring.test', workspaceId,
    workspaceSlug: `pov-${workspaceId.slice(8, 18)}`, role: 'owner', features: [],
  };

  const finish = (sail: string, resultCode: 'DNF' | null) => {
    const boat = boats.find((b) => b.sail === sail)!;
    return finishes.putFinish(ctx, raceId, boat.finishId, {
      id: boat.finishId, raceId, competitorId: boat.id, sortOrder: Number(sail),
      tiedWithPrevious: false, resultCode, startPresent: null,
      penaltyCode: null, penaltyOverride: null, redressMethod: null,
      redressExcludeRaceIds: null, redressIncludeRaceIds: null,
      redressIncludeAllLater: false, redressPoints: null,
    });
  };

  /** Publish one fleet's page, and while it is storing that page do `other`. */
  async function whilePublishing(fleet: string, other: () => Promise<unknown>) {
    order.hold({ 'first store a page': 'second done' });
    const first = order.as('first', () => publishSeries(ctx, seriesId, { fleets: [fleet] }));
    await order.reached('first store a page started');
    await Promise.all([first, order.as('second', other)]);
  }

  /** The live pages by path, each with whether its file is there. */
  const livePages = async () => {
    const pages = (await getPublishedBySeries(seriesId))!.pages;
    return Promise.all(pages.map(async (p) => [p.subPath, (await readPublishedHtml(p.blobUrl)) !== null]));
  };
  /** Who the published results API says did not finish. */
  const apiDnfs = async () => {
    const { id } = (await getPublishedBySeries(seriesId))!;
    const text = await readPublishedObject(publishedResourceKey(id, 'standings'));
    return standingsSchema
      .parse(JSON.parse(text!))
      .tables.flatMap((t) => t.rows)
      .filter((r) => r.scores[0]!.code === 'DNF')
      .map((r) => r.competitor.sailNumber);
  };

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    await db.insert(schema.organization).values({
      id: workspaceId, name: 'Overlap', slug: ctx.workspaceSlug, createdAt: new Date(),
    });
    await series.putSeries(ctx, seriesId, {
      id: seriesId, name: 'Autumn League', venue: 'GBSC',
      startDate: '2026-09-01', endDate: '2026-10-31',
      venueLogoUrl: '', eventLogoUrl: '', venueUrl: '', eventUrl: '',
      createdAt: Date.now(), lastSavedAt: null, lastModifiedAt: Date.now(),
      scoringMode: 'scratch' as const, discardThresholds: [], dnfScoring: 'seriesEntries' as const,
      ftpHost: '', ftpPath: '', ftpPaths: {}, includeJsonExport: false,
      enabledCompetitorFields: [], primaryPersonLabel: 'helm' as const, subdivisionAxes: [],
    });
    const fleetIds = [uuid(), uuid()];
    for (const [i, name] of ['Cruisers', 'Whitesails'].entries()) {
      await fleets.putFleet(ctx, seriesId, fleetIds[i], {
        id: fleetIds[i], seriesId, name, displayOrder: i, scoringSystem: 'scratch' as const,
      });
    }
    for (const [i, boat] of boats.entries()) {
      await competitors.putCompetitor(ctx, seriesId, boat.id, {
        id: boat.id, seriesId, fleetIds: [fleetIds[i % 2]], sailNumber: boat.sail,
        names: [`Helm ${boat.sail}`], clubs: ['GBSC'], gender: '' as const, age: null, createdAt: Date.now(),
      });
    }
    await races.putRace(ctx, seriesId, raceId, {
      id: raceId, seriesId, raceNumber: 1, date: '2026-09-20', createdAt: Date.now(),
    });
  });

  // Everything published with every boat finishing, then 1 and 2 retire.
  beforeEach(async () => {
    order.hold({});
    await unpublishBySeries(ctx, seriesId);
    for (const boat of boats) await finish(boat.sail, null);
    await publishSeries(ctx, seriesId, {});
    await finish('1', 'DNF');
    await finish('2', 'DNF');
  });

  afterAll(async () => {
    await unpublishBySeries(ctx, seriesId);
    await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    await db.delete(schema.publishedBlobs).where(like(schema.publishedBlobs.key, `site/v1/${workspaceId}/%`));
    await sql.end();
  });

  test('publishing two different pages publishes both', async () => {
    await whilePublishing('Cruisers', () => publishSeries(ctx, seriesId, { fleets: ['Whitesails'] }));
    expect(await livePages()).toEqual([['cruisers', true], ['whitesails', true]]);
    expect(await apiDnfs()).toEqual(['1', '2']);
  });

  test('a page removed during a publish stays removed', async () => {
    await whilePublishing('Cruisers', () => retractPage(ctx, seriesId, 'whitesails'));
    expect(await livePages()).toEqual([['cruisers', true]]);
    expect(await apiDnfs()).toEqual(['1']);
  });

  test('a page moved during a publish stays moved', async () => {
    await whilePublishing('Cruisers', () => movePage(ctx, seriesId, 'whitesails', { segment: 'white-sails' }));
    expect(await livePages()).toEqual([['cruisers', true], ['white-sails', true]]);
    expect(await apiDnfs()).toEqual(['1']);
  });

  test('unpublishing during a publish leaves nothing behind', async () => {
    const { id } = (await getPublishedBySeries(seriesId))!;
    await whilePublishing('Cruisers', () => unpublishBySeries(ctx, seriesId));
    expect(await getPublishedBySeries(seriesId)).toBeNull();
    const left = await db
      .select({ key: schema.publishedBlobs.key })
      .from(schema.publishedBlobs)
      .where(like(schema.publishedBlobs.key, `api/v1/${id}/%`));
    expect(left).toEqual([]);
  });
});
