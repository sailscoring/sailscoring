/**
 * A public site refresh whose database connections stop answering: the write
 * it follows still succeeds, the refresh is tried again after the response,
 * and a request that is nothing but the refresh says that it failed. The
 * database is the real one, behind a relay that goes silent; the writes go
 * straight to it.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { eq, like } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { NextRequest } from 'next/server';
import postgres, { type Sql } from 'postgres';

import { POST as refreshPOST } from '@/app/api/v1/archive/refresh/route';
import { requireWorkspace, type WorkspaceContext } from '@/lib/auth/require-workspace';
import { getDb, getDbClient } from '@/lib/db/client';
import * as schema from '@/lib/db/schema';
import { navKey, type SiteGroup, type SiteNav } from '@/lib/public-site/format';
import { readNamed } from '@/lib/public-site/read';
import {
  refreshPublicSite,
  refreshPublicSiteForSeries,
  withPublicSiteRefresh,
} from '@/lib/public-site/refresh';
import { readCurrent } from '@/lib/public-site/store';
import { startSilentRelay, type SilentRelay } from '../support/silent-relay';

vi.mock('@/lib/time-limits', async (original) => ({
  ...(await original<typeof import('@/lib/time-limits')>()),
  DB_QUERY_SECONDS: 1,
  DB_QUEUE_SECONDS: 1,
}));

vi.mock('@/lib/auth/require-workspace', async (original) => ({
  ...(await original<typeof import('@/lib/auth/require-workspace')>()),
  requireWorkspace: vi.fn(),
}));

/** What the request left to run once its response had gone. */
const afterResponse = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (task: () => Promise<void>) => void afterResponse.push(task),
}));

const DATABASE_URL = process.env.DATABASE_URL;
vi.setConfig({ testTimeout: 60_000 });

describe.skipIf(!DATABASE_URL)('a refresh whose database stops answering', () => {
  let relay!: SilentRelay;
  let sql!: Sql;
  let direct!: PostgresJsDatabase<typeof schema>;
  let logged!: ReturnType<typeof vi.spyOn>;
  const workspaceId = `org_hang_${crypto.randomUUID().replace(/-/g, '')}`;
  const seriesId = crypto.randomUUID();

  const rename = (name: string) =>
    direct.update(schema.series).set({ name }).where(eq(schema.series.id, seriesId));
  /** The series' name as `/p` shows it. */
  const shown = async () => {
    const nav = (await readCurrent<SiteNav>(navKey(workspaceId)))!;
    return (await readNamed<SiteGroup>(nav, nav.groups['spring-league']!))?.[0]?.seriesName;
  };
  /** Answer again, and wait for the client's next try at connecting. */
  const reset = async () => {
    relay.reset();
    await vi.waitFor(() => getDb().execute('select 1'), { timeout: 30_000, interval: 100 });
  };
  const post = () =>
    refreshPOST(new Request('http://localhost/api/v1/archive/refresh', { method: 'POST' }) as NextRequest, {
      params: Promise.resolve({}),
    });

  beforeAll(async () => {
    relay = await startSilentRelay(DATABASE_URL!);
    // Before the app's first query, which is when its client connects.
    vi.stubEnv('DATABASE_URL', relay.url);
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    direct = drizzle(sql, { schema });
    await direct.insert(schema.organization).values({
      id: workspaceId,
      name: 'Hang Club',
      slug: workspaceId.replace(/_/g, '-'),
      createdAt: new Date(),
    });
    await direct.insert(schema.series).values({
      id: seriesId,
      workspaceId,
      name: 'Spring League',
      startDate: '2026-04-01',
      displayOrder: 0,
    });
    await direct.insert(schema.publishedSeries).values({
      id: crypto.randomUUID(),
      workspaceId,
      seriesId,
      slug: 'spring-league',
      pages: [{ fleetName: 'Cruisers', subPath: 'cruisers', blobUrl: 'db:p/cruisers' }],
      contentHash: 'h1',
      publishedAt: new Date(),
      publishedVersion: 1,
    });
    vi.mocked(requireWorkspace).mockResolvedValue({
      userId: 'u',
      email: 'u@example.com',
      workspaceId,
      workspaceSlug: 'hang-club',
      role: 'archivist',
      features: [],
    } as WorkspaceContext);
    await refreshPublicSite(workspaceId);
  });

  beforeEach(() => {
    logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    logged.mockRestore();
    afterResponse.length = 0;
    await reset();
  });

  afterAll(async () => {
    await getDbClient().end({ timeout: 0 });
    await relay.close();
    await direct.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    await direct
      .delete(schema.publishedBlobs)
      .where(like(schema.publishedBlobs.key, `site/v1/${workspaceId}/%`));
    await sql.end();
    vi.unstubAllEnvs();
  });

  test('the write succeeds, and the retry after the response shows it', async () => {
    const result = await withPublicSiteRefresh(async () => {
      await refreshPublicSiteForSeries(workspaceId, seriesId);
      await rename('Spring Cup');
      relay.goSilentForGood();
      return 'saved';
    });
    expect(result).toBe('saved');
    expect(logged).toHaveBeenCalledWith(
      expect.stringMatching(/failed at the workspace stage \(workspace \d+\.\ds, purge/),
      expect.anything(),
    );

    await reset();
    expect(await shown()).toBe('Spring League');
    expect(afterResponse).toHaveLength(1);
    await afterResponse[0]!();
    expect(await shown()).toBe('Spring Cup');
  });

  test('a retry that fails too is logged, and the next refresh catches up', async () => {
    await rename('Spring Trophy');
    relay.goSilentForGood();
    await refreshPublicSite(workspaceId);
    await afterResponse[0]!();
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('failed twice'));

    await reset();
    await refreshPublicSite(workspaceId);
    expect(await shown()).toBe('Spring Trophy');
  });

  test('not knowing whether a series is published does not fail its write', async () => {
    await rename('Spring Shield');
    relay.goSilentOn('published_series');
    await refreshPublicSiteForSeries(workspaceId, seriesId);
    await reset();
    await afterResponse[0]!();
    expect(await shown()).toBe('Spring Shield');
  });

  test('the archive refresh call answers 503, then works when sent again', async () => {
    await rename('Spring Plate');
    relay.goSilentForGood();
    const failed = await post();
    expect(failed.status).toBe(503);
    expect(afterResponse).toHaveLength(0);

    await reset();
    expect((await post()).status).toBe(204);
    expect(await shown()).toBe('Spring Plate');
  });
});
