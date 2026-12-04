/**
 * The bulk reads the public site snapshot is built from agree with the
 * per-slug and per-path reads the public pages used to make: every slug group
 * in one read, in the same member order, and the whole redirect table.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';

import * as schema from '@/lib/db/schema';
import {
  getPublicWorkspace,
  getPublishedGroupByWorkspaceSlug,
  getPublishedRedirect,
  getWorkspaceBySlug,
  listPublishedGroups,
  listPublishedRedirects,
} from '@/lib/published-repository';

const DATABASE_URL = process.env.DATABASE_URL;
const uuid = () => crypto.randomUUID();

describe.skipIf(!DATABASE_URL)('bulk published reads', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  let workspaceId!: string;
  let slug!: string;

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    workspaceId = `org_groups_${uuid().replace(/-/g, '')}`;
    slug = `groups-${workspaceId.slice(11, 19)}`;
    await db.insert(schema.organization).values({
      id: workspaceId,
      name: 'Groups Club',
      slug,
      logo: 'https://example.test/logo.png',
      createdAt: new Date(),
    });
    // Three series in one season slug, ordered by the in-app order rather
    // than publish time, and one on its own.
    const order = [2, 0, 1];
    for (const [i, displayOrder] of order.entries()) {
      const seriesId = uuid();
      await db.insert(schema.series).values({
        id: seriesId,
        workspaceId,
        name: `Season Series ${i}`,
        startDate: '2026-05-01',
        displayOrder,
      });
      await db.insert(schema.publishedSeries).values({
        id: uuid(),
        workspaceId,
        seriesId,
        slug: '2026',
        pages: [{ fleetName: 'Main', subPath: `series-${i}/main`, blobUrl: `db:p/${i}` }],
        contentHash: `hash-${i}`,
        publishedAt: new Date(Date.UTC(2026, 5, 1 + i)),
        publishedVersion: 1,
      });
    }
    await db.insert(schema.publishedSeries).values({
      id: uuid(),
      workspaceId,
      seriesId: null,
      slug: 'old-regatta',
      pages: [{ fleetName: 'Overall', subPath: 'overall', blobUrl: 'db:p/old' }],
      contentHash: 'hash-old',
      publishedAt: new Date(Date.UTC(2025, 6, 1)),
      publishedVersion: 1,
    });
    await db.insert(schema.publishedRedirects).values([
      { workspaceId, fromPath: 'summer', toPath: '2026/summer' },
      { workspaceId, fromPath: 'winter/main', toPath: '2025/winter/main' },
    ]);
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    await sql?.end();
  });

  test('every slug group in one read matches the per-slug read', async () => {
    const groups = await listPublishedGroups(workspaceId);
    expect([...groups.keys()].sort()).toEqual(['2026', 'old-regatta']);
    for (const [groupSlug, members] of groups) {
      expect(members).toEqual(await getPublishedGroupByWorkspaceSlug(workspaceId, groupSlug));
    }
    expect(groups.get('2026')!.map((m) => m.seriesName)).toEqual([
      'Season Series 1',
      'Season Series 2',
      'Season Series 0',
    ]);
  });

  test('the whole redirect table, and the workspace by id', async () => {
    const redirects = await listPublishedRedirects(workspaceId);
    expect(Object.fromEntries(redirects)).toEqual({
      summer: '2026/summer',
      'winter/main': '2025/winter/main',
    });
    for (const [from, to] of redirects) {
      expect(await getPublishedRedirect(workspaceId, from)).toBe(to);
    }
    expect(await getPublicWorkspace(workspaceId)).toEqual(await getWorkspaceBySlug(slug));
    expect((await getPublicWorkspace(workspaceId))?.slug).toBe(slug);
  });
});
