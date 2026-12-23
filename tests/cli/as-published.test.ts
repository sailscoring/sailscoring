// @vitest-environment node

/**
 * `as-published push` over a real `SailscoringClient` routed at the real
 * archive route handlers (requireWorkspace mocked, real DB): each document
 * leaves the public site alone, and one refresh at the end of the run brings
 * it up to date.
 *
 * Skipped when DATABASE_URL is unset.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq, like } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';

import * as schema from '@/lib/db/schema';
import type { ArchiveSeriesDoc } from '@/lib/archive-kit/format';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';

vi.mock('@/lib/auth/require-workspace', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/lib/auth/require-workspace')>();
  return { ...original, requireWorkspace: vi.fn() };
});

import { requireWorkspace } from '@/lib/auth/require-workspace';
import { PUT as seriesPUT } from '@/app/api/v1/archive/series/[id]/route';
import { POST as refreshPOST } from '@/app/api/v1/archive/refresh/route';
import { navKey, type SiteNav } from '@/lib/public-site/format';
import { readCurrent } from '@/lib/public-site/store';
import { SailscoringClient, type FetchLike } from '@/cli/client';
import { pushArchiveDir } from '@/cli/commands/as-published';

const DATABASE_URL = process.env.DATABASE_URL;
const mockedRequire = requireWorkspace as ReturnType<typeof vi.fn>;
const uuid = () => crypto.randomUUID();

function seriesDoc(name: string, slug: string): ArchiveSeriesDoc {
  const fleetId = uuid();
  const competitorId = uuid();
  return {
    formatVersion: 1,
    series: {
      id: uuid(),
      name,
      venue: 'HYC',
      startDate: '2015-06-13',
      publishedSlug: slug,
      source: 'sailwave',
    },
    fleets: [
      {
        id: fleetId,
        name: 'Main Fleet',
        subPath: 'main-fleet',
        results: {
          caption: 'Sailed: 1, Discards: 0, Entries: 1',
          leadColumns: [{ key: 'sailno', label: 'Sail Number' }],
          raceHeaders: [{ label: 'R1' }],
          summaryColumns: [{ key: 'nett', label: 'Nett' }],
          rows: [
            {
              competitorId,
              rank: 1,
              rankLabel: '1',
              leadCells: ['IRL1'],
              raceCells: [{ text: '1' }],
              summaryCells: ['1'],
            },
          ],
        },
      },
    ],
    competitors: [{ id: competitorId, fleetIds: [fleetId], sailNumber: 'IRL1', name: 'Holly' }],
  };
}

describe.skipIf(!DATABASE_URL)('as-published push', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  let workspaceId!: string;
  let dir!: string;

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    workspaceId = `org_push_${uuid().replace(/-/g, '')}`;
    const slug = `push-${workspaceId.slice(9, 17)}`;
    await db.insert(schema.organization).values({
      id: workspaceId, name: 'Push Club', slug, createdAt: new Date(),
    });
    const ctx: WorkspaceContext = {
      userId: 'archivist-user', email: 'archivist@sailscoring.test', workspaceId,
      workspaceSlug: slug, role: 'archivist', features: [],
    };
    mockedRequire.mockResolvedValue(ctx);
    dir = mkdtempSync(join(tmpdir(), 'as-published-push-'));
    mkdirSync(join(dir, 'series'));
  });

  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true });
    await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    await db.delete(schema.publishedBlobs).where(like(schema.publishedBlobs.key, `site/v1/${workspaceId}/%`));
    await sql?.end();
  });

  test('pushes every document, then refreshes the public site once', async () => {
    const slugs = ['ulsters-2015', 'munsters-2015'];
    for (const [i, s] of slugs.entries()) {
      writeFileSync(join(dir, 'series', `${i}.json`), JSON.stringify(seriesDoc(s, s)));
    }

    const calls: string[] = [];
    let groupsAtRefresh: string[] | null = null;
    const groupsNow = async () =>
      Object.keys((await readCurrent<SiteNav>(navKey(workspaceId)))?.groups ?? {});
    const transport: FetchLike = async (url, init) => {
      const { pathname, search } = new URL(url);
      calls.push(`${init.method} ${pathname}${search}`);
      const req = new Request(url, { method: init.method, headers: init.headers, body: init.body });
      const wrap = async (res: Response) => ({ status: res.status, text: () => res.text() });
      const series = /^\/api\/v1\/archive\/series\/([^/]+)$/.exec(pathname);
      if (series && init.method === 'PUT') {
        return wrap(await seriesPUT(req as Parameters<typeof seriesPUT>[0], {
          params: Promise.resolve({ id: series[1]! }),
        }));
      }
      if (pathname === '/api/v1/archive/refresh' && init.method === 'POST') {
        groupsAtRefresh = await groupsNow();
        return wrap(await refreshPOST(req as Parameters<typeof refreshPOST>[0], {
          params: Promise.resolve({}),
        }));
      }
      throw new Error(`unexpected ${init.method} ${pathname}`);
    };
    const client = new SailscoringClient({ baseUrl: 'http://localhost', token: 't', fetch: transport });

    expect(await pushArchiveDir(client, dir, { convert: false, force: false })).toBe(0);

    expect(calls.filter((c) => c.startsWith('PUT'))).toHaveLength(2);
    expect(calls.filter((c) => c.startsWith('PUT')).every((c) => c.endsWith('?refresh=0'))).toBe(true);
    expect(calls.at(-1)).toBe('POST /api/v1/archive/refresh');
    expect(groupsAtRefresh).toEqual([]);
    expect((await groupsNow()).sort()).toEqual([...slugs].sort());
  });
});

test('a refresh that fails with a 503 is sent again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'as-published-refresh-'));
  mkdirSync(join(dir, 'series'));
  vi.useFakeTimers();
  try {
    const statuses = [503, 204];
    const transport: FetchLike = async () => ({ status: statuses.shift()!, text: async () => '' });
    const client = new SailscoringClient({ baseUrl: 'http://localhost', token: 't', fetch: transport });
    const pushed = pushArchiveDir(client, dir, { convert: false, force: false });
    await vi.runAllTimersAsync();
    expect(await pushed).toBe(0);
    expect(statuses).toEqual([]);
  } finally {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  }
});
