// @vitest-environment node

/**
 * Publishing tells IndexNow which pages changed, once the response has gone:
 * one batch for a request, only in production, only for a workspace the
 * sitemaps list, and never failing the write. The key that vouches for it is
 * served under `/p/`.
 *
 * Skipped when DATABASE_URL is unset.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { eq, like } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { NextRequest } from 'next/server';
import postgres, { type Sql } from 'postgres';

import { GET } from '@/app/p/[[...slug]]/route';
import * as schema from '@/lib/db/schema';
import { serializeOrgMetadata } from '@/lib/features';
import { deletePublished, savePublished } from '@/lib/published-repository';
import { withPublicSiteRefresh } from '@/lib/public-site/refresh';

const afterResponse = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (task: () => Promise<void>) => void afterResponse.push(task),
}));

const DATABASE_URL = process.env.DATABASE_URL;
const ORIGIN = 'https://app.example';
const KEY = 'test-key-0123';

describe.skipIf(!DATABASE_URL)('telling IndexNow what a publish changed', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  const id = crypto.randomUUID().replace(/-/g, '');
  const workspaceId = `org_inow_${id}`;
  const slug = `inow-${id.slice(0, 10)}`;
  const base = `${ORIGIN}/p/${slug}`;
  const publications = { cup: crypto.randomUUID(), league: crypto.randomUUID() };
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

  const publish = (name: keyof typeof publications, hash: string) =>
    savePublished({
      id: publications[name], workspaceId, seriesId: null, slug: name,
      pages: [{ fleetName: 'IRC', subPath: 'irc', blobUrl: `db:p/${name}`, contentHash: hash }],
      contentHash: hash, publishedAt: Date.now(), publishedVersion: 1,
    });
  /** The batches sent once the response has gone. */
  const sent = async (): Promise<string[][]> => {
    fetch.mockClear();
    for (const task of afterResponse.splice(0)) await task();
    return fetch.mock.calls.map(
      ([, init]) => (JSON.parse(init.body as string) as { urlList: string[] }).urlList.sort(),
    );
  };
  const list = (listed: boolean) =>
    db.update(schema.organization).set({
      metadata: serializeOrgMetadata({
        kind: 'club', enabledFeatures: [], disabledFeatures: [], seededFeatureSamples: [],
        ...(listed ? {} : { directory: { unlisted: true } }),
      }),
    }).where(eq(schema.organization.id, workspaceId));

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    await db.insert(schema.organization).values({
      id: workspaceId, name: 'IndexNow Club', slug, createdAt: new Date(),
    });
  });

  beforeEach(() => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', ORIGIN);
    vi.stubEnv('INDEXNOW_KEY', KEY);
    fetch.mockImplementation(async () => new Response('', { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    await db.delete(schema.publishedBlobs).where(like(schema.publishedBlobs.key, `site/v1/${workspaceId}/%`));
    await sql?.end();
  });

  test('a request that publishes several series sends one batch, after the response', async () => {
    await withPublicSiteRefresh(async () => {
      await publish('cup', 'c1');
      await publish('league', 'l1');
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(await sent()).toEqual([
      [base, `${base}/cup`, `${base}/cup/irc`, `${base}/league`, `${base}/league/irc`].sort(),
    ]);
  });

  test('publishing new results sends that page alone', async () => {
    await publish('cup', 'c2');
    expect(await sent()).toEqual([[`${base}/cup/irc`]]);
  });

  test('an engine that refuses is logged, and the publish stands', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetch.mockImplementation(async () => new Response('slow down', { status: 429 }));
    await publish('cup', 'c3');
    expect(await sent()).toHaveLength(1);
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('indexnow: not sent'),
      expect.objectContaining({ message: expect.stringContaining('429') }),
    );
  });

  test('nothing is sent off production, or for an unlisted workspace', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    await publish('cup', 'c4');
    expect(await sent()).toEqual([]);

    vi.stubEnv('VERCEL_ENV', 'production');
    await list(false);
    await publish('cup', 'c5');
    expect(await sent()).toEqual([]);
    await list(true);
  });

  test('unpublishing sends the page that went and the indexes above it', async () => {
    await deletePublished(publications.cup);
    expect(await sent()).toEqual([[base, `${base}/cup`, `${base}/cup/irc`].sort()]);
  });

  test('the key file is served only while there is a key', async () => {
    const get = (name: string) =>
      GET(new NextRequest(`${ORIGIN}/p/${name}`), { params: Promise.resolve({ slug: [name] }) });
    const res = await get(`${KEY}.txt`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(await res.text()).toBe(KEY);
    expect((await get('another-key.txt')).status).toBe(404);
    vi.stubEnv('INDEXNOW_KEY', '');
    expect((await get(`${KEY}.txt`)).status).toBe(404);
  });
});
