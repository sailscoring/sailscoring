/**
 * The app's database client gives up on a connection that stops answering, and
 * on waiting for a free one, rather than leaving the request to run to the
 * platform's limit. The database is the real one, behind a relay that goes
 * silent; only the limits are shortened.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { errorToResponse } from '@/app/api/v1/_lib/handler';
import { publicErrorResponse } from '@/app/api/public/v1/_lib/handler';
import { resolveWorkspace, workspaceFromHeaders } from '@/lib/auth/require-workspace';
import { getDb, getDbClient } from '@/lib/db/client';
import * as schema from '@/lib/db/schema';
import { isUnavailable } from '@/lib/time-limits';
import { startSilentRelay, type SilentRelay } from '../support/silent-relay';

vi.mock('@/lib/time-limits', async (original) => ({
  ...(await original<typeof import('@/lib/time-limits')>()),
  DB_CONNECT_SECONDS: 0.8,
  DB_QUERY_SECONDS: 1,
  DB_QUEUE_SECONDS: 0.5,
}));

const DATABASE_URL = process.env.DATABASE_URL;
/** The limit, the 5s the client gives an unanswered cancel, and some slack. */
const DEAD_CONNECTION_MS = 6_000 + 3_000;

// Giving up on a dead connection takes longer than Vitest gives a test.
vi.setConfig({ testTimeout: 30_000 });

const one = () => getDb().execute(sql`select 1 as one`);

/** What a call fails with, and how long it took to. */
async function failure(call: Promise<unknown>): Promise<{ err: unknown; ms: number }> {
  const startedAt = Date.now();
  try {
    await call;
  } catch (err) {
    return { err, ms: Date.now() - startedAt };
  }
  throw new Error('expected it to fail');
}

describe.skipIf(!DATABASE_URL)('limits on the database client', () => {
  let relay!: SilentRelay;

  beforeAll(async () => {
    relay = await startSilentRelay(DATABASE_URL!);
    // Before the first query, which is when the client connects.
    vi.stubEnv('DATABASE_URL', relay.url);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  // A test silences more connections than it uses: leave none for the next.
  afterEach(async () => {
    relay.reset();
    await vi.waitFor(() => expect(getDbClient().stats.connections).toBe(0));
  });

  afterAll(async () => {
    await getDbClient().end({ timeout: 0 });
    await relay.close();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test('queries on connections that stop answering fail, and the next one works', async () => {
    await Promise.all([one(), one(), one()]);
    relay.goSilent();
    const failures = await Promise.all([one(), one(), one()].map(failure));
    for (const { err, ms } of failures) {
      expect(isUnavailable(err)).toBe(true);
      expect(ms).toBeLessThan(DEAD_CONNECTION_MS);
    }
    expect((await one())[0]).toEqual({ one: 1 });
  });

  test('a transaction on one fails, and the next one works', async () => {
    await one();
    relay.goSilent();
    const { err, ms } = await failure(getDb().transaction((tx) => tx.execute(sql`select 1`)));
    expect(isUnavailable(err)).toBe(true);
    expect(ms).toBeLessThan(DEAD_CONNECTION_MS);
    await getDb().transaction((tx) => tx.execute(sql`select 1`));
  });

  test('an attempt to connect that gets stuck does not hold up later queries', async () => {
    relay.goSilentForGood();
    await failure(one());
    relay.recover();
    await vi.waitFor(one, { timeout: 5_000, interval: 50 });
  });

  test('a query the server is still running is cancelled there', async () => {
    const { err, ms } = await failure(getDb().execute(sql`select pg_sleep(30), 'limit-probe'`));
    expect(isUnavailable(err)).toBe(true);
    expect(ms).toBeLessThan(3_000);
    const running = await getDb().execute(sql`
      select 1 from pg_stat_activity
      where state = 'active' and pid <> pg_backend_pid() and query like '%limit-probe%'`);
    expect(running).toHaveLength(0);
  });

  test('a transaction gives up waiting for a connection when all are taken', async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const taken = Array.from({ length: 10 }, () => {
      let started!: () => void;
      const isOpen = new Promise<void>((resolve) => (started = resolve));
      const closed = getDb().transaction(async (tx) => {
        await tx.execute(sql`select 1`);
        started();
        await released;
      });
      return { isOpen, closed };
    });
    await Promise.all(taken.map((t) => t.isOpen));
    const { err } = await failure(getDb().transaction((tx) => tx.execute(sql`select 1`)));
    expect(isUnavailable(err)).toBe(true);
    release();
    await Promise.all(taken.map((t) => t.closed));
  });

  test('a burst of quick queries far larger than the pool is not cut off', async () => {
    const results = await Promise.all(Array.from({ length: 2_000 }, one));
    expect(results).toHaveLength(2_000);
  });

  test('both APIs answer it with a 503, which clients may retry', async () => {
    await one();
    relay.goSilent();
    const { err } = await failure(one());
    for (const res of [errorToResponse(err), publicErrorResponse(err)]) {
      expect(res.status).toBe(503);
      expect(res.headers.get('retry-after')).toBe('5');
    }
  });

  test('so does signing in with a key', async () => {
    relay.goSilentForGood();
    const headers = new Headers({ authorization: `Bearer ${'k'.repeat(64)}` });
    const { err } = await failure(workspaceFromHeaders(headers));
    expect(errorToResponse(err).status).toBe(503);
  });

  test('a key’s default workspace is not guessed at when it can’t be read', async () => {
    const direct = drizzle(postgres(DATABASE_URL!, { max: 1, prepare: false }), { schema });
    const id = crypto.randomUUID();
    const workspaceId = `org_limits_${id}`;
    await direct.insert(schema.user).values({ id, name: 'Limits', email: `${id}@example.com` });
    await direct.insert(schema.organization).values({
      id: workspaceId, name: 'Limits Club', slug: `limits-${id}`, createdAt: new Date(),
    });
    await direct.insert(schema.member).values({
      id, organizationId: workspaceId, userId: id, role: 'owner', createdAt: new Date(),
    });
    const resolve = () =>
      resolveWorkspace({ userId: id, email: 'e', activeOrganizationId: null, apiKeyId: 'none' });
    try {
      expect((await resolve()).workspaceId).toBe(workspaceId);
      relay.goSilentOn('from "apikey"');
      const { err } = await failure(resolve());
      expect(errorToResponse(err).status).toBe(503);
    } finally {
      await direct.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
      await direct.delete(schema.user).where(eq(schema.user.id, id));
      await direct.$client.end();
    }
  });
});
