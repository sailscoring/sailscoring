/**
 * Two refreshes of one workspace's public site at the same time, with their
 * writes forced into the orders that would leave a competitor's timeline wrong
 * for good: an older one in place that the manifest says is the newer, and one
 * that nothing names any more.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq, like } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';

import * as schema from '@/lib/db/schema';
import { serializeOrgMetadata } from '@/lib/features';
import { competitorKey, navKey, peopleKey, type SiteCompetitor } from '@/lib/public-site/format';
import { rebuildWorkspace } from '@/lib/public-site/refresh';
import { readCurrent } from '@/lib/public-site/store';
import { overlap } from '../support/overlap';

const order = overlap();
vi.mock('@/lib/public-site/store', async (original) => {
  const real = await original<typeof import('@/lib/public-site/store')>();
  return {
    ...real,
    putJson: async (key: string, text: string) => {
      await order.before(`write ${key}`);
      await real.putJson(key, text);
      order.after(`wrote ${key}`);
    },
    readCurrent: async (key: string) => {
      const value = await real.readCurrent(key);
      order.after(`read ${key}`);
      return value;
    },
  };
});

const DATABASE_URL = process.env.DATABASE_URL;
const uuid = () => crypto.randomUUID();

describe.skipIf(!DATABASE_URL)('two refreshes of a workspace at once', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  const workspaceId = `org_overlap_${uuid().replace(/-/g, '')}`;
  const seriesId = uuid();
  const publicationId = uuid();
  const aoife = { competitorId: uuid(), identityId: uuid(), slug: 'aoife-1' };
  const brian = { competitorId: uuid(), identityId: uuid(), slug: 'brian-1' };
  const cara = { competitorId: uuid(), identityId: uuid(), slug: 'cara-1' };

  const rename = (name: string) =>
    db.update(schema.series).set({ name }).where(eq(schema.series.id, seriesId));
  const place = (s: typeof aoife) =>
    db.insert(schema.publishedPlacings).values({
      publicationId, workspaceId, competitorId: s.competitorId, fleetName: 'Fleet',
      rank: 1, fleetSize: 3, sailNumber: '1', names: [s.slug], clubs: [],
    });
  const timeline = (s: typeof aoife) => readCurrent<SiteCompetitor>(competitorKey(workspaceId, s.slug));
  const timelineKey = (s: typeof aoife) => competitorKey(workspaceId, s.slug);

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    await db.insert(schema.organization).values({
      id: workspaceId,
      name: 'Overlap Club',
      slug: `overlap-${workspaceId.slice(12, 22)}`,
      createdAt: new Date(),
      metadata: serializeOrgMetadata({
        kind: 'club',
        enabledFeatures: ['competitor-identity'],
        disabledFeatures: [],
        seededFeatureSamples: [],
        directory: { unlisted: true },
      }),
    });
    await db.insert(schema.series).values({
      id: seriesId, workspaceId, name: 'Spring League', startDate: '2026-04-01', displayOrder: 0,
    });
    await db.insert(schema.publishedSeries).values({
      id: publicationId, workspaceId, seriesId, slug: 'spring-league',
      pages: [{ fleetName: 'Fleet', subPath: 'standings', blobUrl: 'db:p/standings' }],
      contentHash: 'h1', publishedAt: new Date(), publishedVersion: 1,
    });
    for (const s of [aoife, brian, cara]) {
      await db.insert(schema.competitors).values({
        id: s.competitorId, workspaceId, seriesId, fleetIds: [], sailNumber: '1', names: [s.slug],
      });
      await db.insert(schema.competitorIdentities).values({
        id: s.identityId, workspaceId, label: s.slug, slug: s.slug,
      });
      await db.insert(schema.competitorIdentityLinks).values({
        competitorId: s.competitorId, identityId: s.identityId, workspaceId,
      });
    }
    await place(aoife);
    await place(brian);
    await rebuildWorkspace(workspaceId);
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    await db.delete(schema.publishedBlobs).where(like(schema.publishedBlobs.key, `site/v1/${workspaceId}/%`));
    await sql.end();
  });

  test('a timeline keeps the newer content', async () => {
    order.hold({
      // The older Aoife lands on top of the newer one…
      [`first write ${timelineKey(aoife)}`]: `second wrote ${timelineKey(aoife)}`,
      // …before the second refresh has recorded the newer.
      [`second write ${timelineKey(brian)}`]: `first wrote ${peopleKey(workspaceId)}`,
      [`first write ${navKey(workspaceId)}`]: `second wrote ${navKey(workspaceId)}`,
    });
    await rename('Spring Cup');
    const first = order.as('first', () => rebuildWorkspace(workspaceId));
    await order.reached(`first write ${timelineKey(aoife)} started`);
    await rename('Spring Trophy');
    await Promise.all([first, order.as('second', () => rebuildWorkspace(workspaceId))]);

    expect(JSON.stringify(await timeline(aoife))).toContain('Spring Trophy');
    expect(JSON.stringify(await timeline(brian))).toContain('Spring Trophy');
  });

  test('a timeline that is no longer public is deleted', async () => {
    order.hold({
      // The second refresh looks for what to delete before Cara is recorded…
      [`first write ${timelineKey(cara)}`]: `second read ${peopleKey(workspaceId)}`,
      // …and records what there is after.
      [`second write ${peopleKey(workspaceId)}`]: `first wrote ${peopleKey(workspaceId)}`,
      [`first write ${navKey(workspaceId)}`]: `second wrote ${navKey(workspaceId)}`,
    });
    await place(cara);
    const first = order.as('first', () => rebuildWorkspace(workspaceId));
    await order.reached(`first write ${timelineKey(cara)} started`);
    await db.delete(schema.publishedPlacings).where(eq(schema.publishedPlacings.competitorId, cara.competitorId));
    await rename('Spring Shield');
    await Promise.all([first, order.as('second', () => rebuildWorkspace(workspaceId))]);

    expect(await timeline(cara)).toBeNull();
    expect(JSON.stringify(await timeline(aoife))).toContain('Spring Shield');
  });
});
