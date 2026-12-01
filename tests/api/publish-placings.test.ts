// @vitest-environment node

/**
 * A publication's placings: captured with each publish for the public
 * ranking and competitor pages, they say what was published, not what the
 * live series holds now. They follow the pages a fleet at a time — a fleet
 * left unticked keeps what it had — and go with the pages they belong to.
 *
 * Skipped when DATABASE_URL is unset.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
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
import { publishSeries, retractPage, unpublishBySeries } from '@/lib/api-handlers/publish';
import { getPublishedBySeries, getPublishedPlacings } from '@/lib/published-repository';

const DATABASE_URL = process.env.DATABASE_URL;
const skip = !DATABASE_URL;

function uuid() {
  return crypto.randomUUID();
}

describe.skipIf(skip)('publish handler — placings', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  let workspaceId: string;
  let ctx: WorkspaceContext;

  interface Made {
    seriesId: string;
    raceId: string;
    /** sail number → its competitor id and race-1 finish id */
    boats: Map<string, { competitorId: string; finishId: string; sortOrder: number }>;
  }

  /** A series with one race: each fleet's boats finish in the order given. */
  async function makeSeries(name: string, fleetBoats: Record<string, string[]>): Promise<Made> {
    const id = uuid();
    await series.putSeries(ctx, id, {
      id, name, venue: 'HYC',
      startDate: '2026-07-01', endDate: '2026-07-31',
      venueLogoUrl: '', eventLogoUrl: '', venueUrl: '', eventUrl: '',
      createdAt: Date.now(), lastSavedAt: null, lastModifiedAt: Date.now(),
      scoringMode: 'scratch' as const,
      discardThresholds: [], dnfScoring: 'seriesEntries' as const,
      ftpHost: '', ftpPath: '', ftpPaths: {}, includeJsonExport: false,
      enabledCompetitorFields: ['boatName'],
      primaryPersonLabel: 'helm' as const, subdivisionAxes: [],
    });
    const raceId = uuid();
    await races.putRace(ctx, id, raceId, {
      id: raceId, seriesId: id, raceNumber: 1, date: '2026-07-04', createdAt: Date.now(),
    });
    const boats: Made['boats'] = new Map();
    let sortOrder = 0;
    for (const [i, [fleetName, sails]] of Object.entries(fleetBoats).entries()) {
      const fleetId = uuid();
      await fleets.putFleet(ctx, id, fleetId, {
        id: fleetId, seriesId: id, name: fleetName, displayOrder: i,
        scoringSystem: 'scratch' as const,
      });
      for (const sail of sails) {
        const competitorId = uuid();
        await competitors.putCompetitor(ctx, id, competitorId, {
          id: competitorId, seriesId: id, fleetIds: [fleetId],
          sailNumber: sail, names: [`Helm ${sail}`], clubs: ['HYC'],
          gender: '' as const, age: null, createdAt: Date.now(),
        });
        const finishId = uuid();
        sortOrder++;
        await finish(raceId, finishId, competitorId, sortOrder, null);
        boats.set(sail, { competitorId, finishId, sortOrder });
      }
    }
    return { seriesId: id, raceId, boats };
  }

  async function finish(
    raceId: string,
    finishId: string,
    competitorId: string,
    sortOrder: number,
    resultCode: 'DNF' | null,
  ) {
    await finishes.putFinish(ctx, raceId, finishId, {
      id: finishId, raceId, competitorId, sortOrder,
      tiedWithPrevious: false, resultCode, startPresent: null,
      penaltyCode: null, penaltyOverride: null, redressMethod: null,
      redressExcludeRaceIds: null, redressIncludeRaceIds: null,
      redressIncludeAllLater: false, redressPoints: null,
    });
  }

  /** Give a boat a DNF, which drops it behind the rest of its fleet. */
  async function retire(made: Made, sail: string) {
    const b = made.boats.get(sail)!;
    await finish(made.raceId, b.finishId, b.competitorId, b.sortOrder, 'DNF');
  }

  /** The publication's placings as sail number → [fleet, rank]. */
  async function placed(made: Made): Promise<Record<string, readonly [string, number | null]>> {
    const pub = await getPublishedBySeries(made.seriesId);
    if (!pub) return {};
    const bySail = new Map([...made.boats].map(([sail, b]) => [b.competitorId, sail]));
    return Object.fromEntries(
      (await getPublishedPlacings(pub.id))
        .map((p) => [bySail.get(p.competitorId)!, [p.fleetName, p.rank]] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  }

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    workspaceId = `org_ppl_${uuid().replace(/-/g, '')}`;
    await db.insert(schema.organization).values({
      id: workspaceId,
      name: 'Placings',
      slug: `ppl-${workspaceId.slice(8, 18)}`,
      createdAt: new Date(),
    });
    ctx = {
      userId: 'ppl-user',
      email: 'ppl@sailscoring.test',
      workspaceId,
      workspaceSlug: `ppl-${workspaceId.slice(8, 18)}`,
      role: 'owner',
      features: [],
    };
  });

  afterAll(async () => {
    if (workspaceId) {
      await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    }
    await sql?.end();
  });

  test('a publish captures every placing, with the published fields', async () => {
    const made = await makeSeries('Capture League', { Cruisers: ['11', '12'], Whitesails: ['21', '22'] });
    await publishSeries(ctx, made.seriesId, {});
    expect(await placed(made)).toEqual({
      '11': ['Cruisers', 1],
      '12': ['Cruisers', 2],
      '21': ['Whitesails', 1],
      '22': ['Whitesails', 2],
    });
    const pub = (await getPublishedBySeries(made.seriesId))!;
    const eleven = (await getPublishedPlacings(pub.id)).find(
      (p) => p.competitorId === made.boats.get('11')!.competitorId,
    );
    expect(eleven).toMatchObject({
      sailNumber: '11', names: ['Helm 11'], clubs: ['HYC'], fleetSize: 2, multiFleet: true,
    });
  });

  test('an edit after publishing leaves them alone; publishing again takes it', async () => {
    const made = await makeSeries('Edit League', { Cruisers: ['11', '12'], Whitesails: ['21', '22'] });
    await publishSeries(ctx, made.seriesId, {});
    await retire(made, '11');
    expect((await placed(made))['11']).toEqual(['Cruisers', 1]);

    await publishSeries(ctx, made.seriesId, {});
    expect((await placed(made))['11']).toEqual(['Cruisers', 2]);
    expect((await placed(made))['12']).toEqual(['Cruisers', 1]);
  });

  test('a fleet left unticked keeps what was published', async () => {
    const made = await makeSeries('Untick League', { Cruisers: ['11', '12'], Whitesails: ['21', '22'] });
    await publishSeries(ctx, made.seriesId, {});
    await retire(made, '11');
    await retire(made, '21');

    // Only Cruisers is re-published: Whitesails' change stays unpublished.
    await publishSeries(ctx, made.seriesId, { fleets: ['Cruisers'] });
    expect(await placed(made)).toEqual({
      '11': ['Cruisers', 2],
      '12': ['Cruisers', 1],
      '21': ['Whitesails', 1],
      '22': ['Whitesails', 2],
    });
  });

  test('a fleet never published has no placings', async () => {
    const made = await makeSeries('First League', { Cruisers: ['11'], Whitesails: ['21'] });
    await publishSeries(ctx, made.seriesId, { fleets: ['Cruisers'] });
    expect(await placed(made)).toEqual({ '11': ['Cruisers', 1] });
  });

  test('retracting a fleet’s page takes its placings with it', async () => {
    const made = await makeSeries('Retract League', { Cruisers: ['11'], Whitesails: ['21'] });
    await publishSeries(ctx, made.seriesId, {});
    await retractPage(ctx, made.seriesId, 'whitesails');
    expect(await placed(made)).toEqual({ '11': ['Cruisers', 1] });
  });

  test('unpublishing deletes them', async () => {
    const made = await makeSeries('Gone League', { Cruisers: ['11'] });
    await publishSeries(ctx, made.seriesId, {});
    const pub = (await getPublishedBySeries(made.seriesId))!;
    expect(await getPublishedPlacings(pub.id)).toHaveLength(1);
    await unpublishBySeries(ctx, made.seriesId);
    expect(await getPublishedPlacings(pub.id)).toEqual([]);
  });

  test('a single-fleet series’ placings follow its lone page', async () => {
    const made = await makeSeries('Solo League', { Fleet: ['1', '2'] });
    await publishSeries(ctx, made.seriesId, {});
    expect(await placed(made)).toEqual({ '1': ['Fleet', 1], '2': ['Fleet', 2] });
    const pub = (await getPublishedBySeries(made.seriesId))!;
    expect((await getPublishedPlacings(pub.id))[0].multiFleet).toBe(false);
  });
});
