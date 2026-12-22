// @vitest-environment node

/**
 * The public ranking ladder, competitor timeline and competitor index read
 * what was published. Between publishes, an edit to the series — a result, a
 * sail number, a new entry — stays off all three until the scorer publishes
 * it, while the in-app ladder scores the live series so the scorer sees the
 * effect of unpublished work.
 *
 * Skipped when DATABASE_URL is unset.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';
import { NextRequest } from 'next/server';

import * as schema from '@/lib/db/schema';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';
import * as series from '@/lib/api-handlers/series';
import * as fleets from '@/lib/api-handlers/fleets';
import * as competitors from '@/lib/api-handlers/competitors';
import * as races from '@/lib/api-handlers/races';
import * as finishes from '@/lib/api-handlers/finishes';
import { publishSeries } from '@/lib/api-handlers/publish';
import { getCareerArc, loadPublicCompetitors } from '@/lib/career-arc';
import { computeRankingStandings } from '@/lib/ranking-standings';
import type { RankingConfig } from '@/lib/ranking';
import { serializeOrgMetadata } from '@/lib/features';
import { GET } from '@/app/p/[[...slug]]/route';
import { refreshPublicSite } from '@/lib/public-site/refresh';
import { settlePublicSite } from '../support/public-site';

const DATABASE_URL = process.env.DATABASE_URL;
const skip = !DATABASE_URL;

function uuid() {
  return crypto.randomUUID();
}

describe.skipIf(skip)('public pages read the published placings', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  let workspaceId: string;
  let ctx: WorkspaceContext;
  let seriesId: string;
  let raceId: string;
  let fleetId: string;
  const sailors = new Map<string, { competitorId: string; finishId: string; identityId: string }>();
  let config: RankingConfig;
  let slug: string;
  let identitySlugs: Map<string, string>;

  function get(path: string) {
    return GET(new NextRequest(`http://localhost:3000${path}`), {
      params: Promise.resolve({ slug: path.split('/').slice(2) }),
    });
  }

  async function finish(name: string, sortOrder: number, resultCode: 'DNF' | null) {
    const s = sailors.get(name)!;
    await finishes.putFinish(ctx, raceId, s.finishId, {
      id: s.finishId, raceId, competitorId: s.competitorId, sortOrder,
      tiedWithPrevious: false, resultCode, startPresent: null,
      penaltyCode: null, penaltyOverride: null, redressMethod: null,
      redressExcludeRaceIds: null, redressIncludeRaceIds: null,
      redressIncludeAllLater: false, redressPoints: null,
    });
  }

  async function putSailor(competitorId: string, name: string, sail: string) {
    await competitors.putCompetitor(ctx, seriesId, competitorId, {
      id: competitorId, seriesId, fleetIds: [fleetId], sailNumber: sail,
      names: [name], clubs: ['HYC'], gender: '' as const, age: null, createdAt: Date.now(),
    });
  }

  /** An entrant, linked to an identity of their own by the reconcile pass
   *  that runs after a competitor write. */
  async function enter(name: string, sail: string, sortOrder: number) {
    const competitorId = uuid();
    await putSailor(competitorId, name, sail);
    const [linked] = await db
      .select({ identityId: schema.competitorIdentities.id, slug: schema.competitorIdentities.slug })
      .from(schema.competitorIdentityLinks)
      .innerJoin(
        schema.competitorIdentities,
        eq(schema.competitorIdentities.id, schema.competitorIdentityLinks.identityId),
      )
      .where(eq(schema.competitorIdentityLinks.competitorId, competitorId));
    const identityId = linked.identityId;
    identitySlugs.set(name, linked.slug!);
    sailors.set(name, { competitorId, finishId: uuid(), identityId });
    await finish(name, sortOrder, null);
  }

  const ladder = async (source: 'live' | 'published') =>
    (await computeRankingStandings(workspaceId, config, { source })).result.rows.map((r) => [
      r.label,
      r.rank,
    ]);

  const timeline = async (name: string) => {
    const arc = await getCareerArc(workspaceId, sailors.get(name)!.identityId);
    return arc!.entries.map((e) => ({ sailNumber: e.sailNumber, rank: e.rank }));
  };

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    workspaceId = `org_ppr_${uuid().replace(/-/g, '')}`;
    slug = `ppr-${workspaceId.slice(8, 18)}`;
    identitySlugs = new Map();
    await db.insert(schema.organization).values({
      id: workspaceId, name: 'Public', slug, createdAt: new Date(),
      metadata: serializeOrgMetadata({
        kind: 'club',
        enabledFeatures: ['competitor-identity', 'rankings'],
        disabledFeatures: [],
        seededFeatureSamples: [],
        // Unlisted, so this workspace doesn't move the public directory
        // that other test files read in parallel.
        directory: { unlisted: true },
      }),
    });
    ctx = { userId: 'ppr-user', email: 'ppr@sailscoring.test', workspaceId, workspaceSlug: slug, role: 'owner', features: [] };

    seriesId = uuid();
    await series.putSeries(ctx, seriesId, {
      id: seriesId, name: 'Ladder League', venue: 'HYC',
      startDate: '2026-07-01', endDate: '2026-07-31',
      venueLogoUrl: '', eventLogoUrl: '', venueUrl: '', eventUrl: '',
      createdAt: Date.now(), lastSavedAt: null, lastModifiedAt: Date.now(),
      scoringMode: 'scratch' as const, discardThresholds: [], dnfScoring: 'seriesEntries' as const,
      ftpHost: '', ftpPath: '', ftpPaths: {}, includeJsonExport: false,
      enabledCompetitorFields: [], primaryPersonLabel: 'helm' as const, subdivisionAxes: [],
    });
    fleetId = uuid();
    await fleets.putFleet(ctx, seriesId, fleetId, {
      id: fleetId, seriesId, name: 'Fleet', displayOrder: 0, scoringSystem: 'scratch' as const,
    });
    raceId = uuid();
    await races.putRace(ctx, seriesId, raceId, {
      id: raceId, seriesId, raceNumber: 1, date: '2026-07-04', createdAt: Date.now(),
    });
    await enter('Aoife', '1', 1);
    await enter('Brian', '2', 2);
    config = {
      buckets: [{ id: 'b', name: 'All', seriesIds: [seriesId], countBest: 1, requiredMin: 1 }],
    };
    await publishSeries(ctx, seriesId, {});
    await db.insert(schema.rankings).values({
      id: uuid(), workspaceId, name: 'Season', slug: 'season', config, publishedAt: new Date(),
    });
    // Written directly, so refreshed as the rankings handler would.
    await refreshPublicSite(workspaceId);
    await settlePublicSite();
  });

  afterAll(async () => {
    if (workspaceId) {
      await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    }
    await sql?.end();
  });

  test('an edit since publishing stays off the public pages until it is published', async () => {
    expect(await ladder('published')).toEqual([['Aoife', 1], ['Brian', 2]]);

    // Aoife retires and changes sail number; Cara enters and wins. None of it
    // is published yet.
    await finish('Aoife', 1, 'DNF');
    await putSailor(sailors.get('Aoife')!.competitorId, 'Aoife', '111');
    await enter('Cara', '3', 0);

    // In-app, the ladder is the live series.
    expect(await ladder('live')).toEqual([['Cara', 1], ['Brian', 2], ['Aoife', 3]]);
    // In public, it is what was published.
    expect(await ladder('published')).toEqual([['Aoife', 1], ['Brian', 2]]);
    expect(await timeline('Aoife')).toEqual([{ sailNumber: '1', rank: 1 }]);
    expect(await timeline('Cara')).toEqual([]);
    // And so the pages are held for a day like the rest, as nothing but a
    // publish (or a change to who a competitor is) changes them.
    const base = `/p/${slug}`;
    for (const path of [
      `${base}/ranking/season`,
      `${base}/competitors`,
      `${base}/competitor/${identitySlugs.get('Aoife')}`,
    ]) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('vercel-cdn-cache-control'), path).toBe('public, s-maxage=86400');
      const html = await res.text();
      expect(html, path).not.toContain('Cara');
      expect(html, path).not.toContain('111');
    }
    // A link made before slugs names the identity's id, and lands on the
    // same timeline.
    const byId = await get(`${base}/competitor/${sailors.get('Aoife')!.identityId}`);
    expect(byId.status).toBe(200);
    expect(await byId.text()).toContain('Aoife');
    expect((await get(`${base}/competitor/${uuid()}`)).status).toBe(404);

    const { index } = await loadPublicCompetitors(workspaceId);
    expect(index.map((i) => [i.name, i.sailNumbers]).sort()).toEqual([
      ['Aoife', ['1']],
      ['Brian', ['2']],
    ]);

    // Publishing takes it all.
    await publishSeries(ctx, seriesId, {});
    expect(await ladder('published')).toEqual([['Cara', 1], ['Brian', 2], ['Aoife', 3]]);
    expect(await timeline('Aoife')).toEqual([{ sailNumber: '111', rank: 3 }]);
    expect(await timeline('Cara')).toEqual([{ sailNumber: '3', rank: 1 }]);
  });
});
