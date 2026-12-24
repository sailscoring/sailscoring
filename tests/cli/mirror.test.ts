// @vitest-environment node

/**
 * `published mirror`: the planner's rules on their own (incremental runs,
 * unpublishing, slug moves, as-published publications, a run with nothing
 * new), then whole runs against the real routes into a directory.
 *
 * The runs are skipped when DATABASE_URL is unset; the planner's are not.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';

import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';
import { NextRequest } from 'next/server';

import { emptyManifest, planMirror, serializeManifest, type MirrorManifest } from '@/cli/mirror';
import type { PublishedFilesItem } from '@/lib/validation/published-files';
import * as schema from '@/lib/db/schema';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';

vi.mock('@/lib/auth/require-workspace', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/auth/require-workspace')>();
  return { ...original, requireWorkspace: vi.fn() };
});

import { requireWorkspace } from '@/lib/auth/require-workspace';
import * as series from '@/lib/api-handlers/series';
import * as competitors from '@/lib/api-handlers/competitors';
import * as races from '@/lib/api-handlers/races';
import * as finishes from '@/lib/api-handlers/finishes';
import { publishSeries, unpublishBySeries } from '@/lib/api-handlers/publish';
import { GET as listGET } from '@/app/api/v1/published/files/route';
import { GET as fileGET } from '@/app/api/v1/published/[id]/files/[...subPath]/route';
import { SailscoringClient, type FetchLike } from '@/cli/client';
import { MANIFEST_FILE, runMirror } from '@/cli/commands/mirror';

function item(id: string, over: Partial<PublishedFilesItem> = {}): PublishedFilesItem {
  const slug = over.slug ?? id;
  return {
    id,
    seriesId: `series-${id}`,
    name: `Series ${id}`,
    slug,
    asPublished: false,
    orphaned: false,
    publishedAt: '2026-11-01T10:00:00.000Z',
    contentHash: 'h1',
    pages: [
      {
        subPath: 'standings', label: 'Standings', kind: 'standings',
        path: `/p/ws/${slug}/standings`, url: `/api/v1/published/${id}/files/standings`,
      },
    ],
    dataFile: {
      subPath: `${id}.sailscoring.json`,
      path: `/p/ws/${slug}/${id}.sailscoring.json`,
      url: `/api/v1/published/${id}/files/${id}.sailscoring.json`,
    },
    ...over,
  };
}

/** Plan a run and finish it as though every fetch succeeded. */
function run(
  previous: MirrorManifest,
  listing: PublishedFilesItem[],
  opts: { today?: string; includeAsPublished?: boolean; on?: Set<string>; failed?: Set<string> } = {},
) {
  const plan = planMirror(previous, listing, {
    workspace: 'ws',
    includeAsPublished: opts.includeAsPublished ?? false,
    today: opts.today ?? '2026-12-01',
    exists: (path) => opts.on?.has(path) ?? true,
  });
  const fetched = new Set(plan.fetch.map((f) => f.id).filter((id) => !opts.failed?.has(id)));
  return { fetch: plan.fetch, ...plan.finish(fetched) };
}

describe('the mirror plan', () => {
  const first = run(emptyManifest('ws'), [item('a'), item('b')]);

  test('a first run fetches everything and lays it out by path', () => {
    expect(first.fetch.map((f) => f.id)).toEqual(['a', 'b']);
    expect(first.fetch[0].files).toEqual([
      { url: '/api/v1/published/a/files/standings', path: 'a/standings.html' },
      { url: '/api/v1/published/a/files/a.sailscoring.json', path: 'a/a.sailscoring.json' },
    ]);
    expect(first.remove).toEqual([]);
    expect(first.manifest.publications.a).toEqual({
      seriesId: 'series-a', name: 'Series a', slug: 'a', publishedAt: '2026-11-01T10:00:00.000Z',
      contentHash: 'h1', asPublished: false, pages: ['a/standings.html'],
      dataFile: 'a/a.sailscoring.json', status: 'published',
    });
  });

  test('a run with nothing new fetches nothing and writes the same bytes', () => {
    const again = run(first.manifest, [item('b'), item('a')], { today: '2026-12-02' });
    expect(again.fetch).toEqual([]);
    expect(again.remove).toEqual([]);
    expect(serializeManifest(again.manifest)).toBe(serializeManifest(first.manifest));
  });

  test('a changed publication is fetched again, and a page it dropped removed', () => {
    const changed = item('a', {
      contentHash: 'h2',
      pages: [{ ...item('a').pages[0], subPath: 'irc', url: '/api/v1/published/a/files/irc' }],
    });
    const next = run(first.manifest, [changed, item('b')]);
    expect(next.fetch.map((f) => f.id)).toEqual(['a']);
    expect(next.remove).toEqual(['a/standings.html']);
    expect(next.manifest.publications.a.pages).toEqual(['a/irc.html']);
  });

  test('a missing file is fetched again', () => {
    const next = run(first.manifest, [item('a'), item('b')], {
      on: new Set(['a/standings.html', 'a/a.sailscoring.json', 'b/standings.html']),
    });
    expect(next.fetch.map((f) => f.id)).toEqual(['b']);
  });

  test('an unpublished publication is kept, with the date it went', () => {
    const gone = run(first.manifest, [item('b')]);
    expect(gone.remove).toEqual([]);
    expect(gone.manifest.publications.a).toMatchObject({
      status: 'unpublished', missingSince: '2026-12-01', pages: ['a/standings.html'],
    });
    const later = run(gone.manifest, [item('b')], { today: '2026-12-09' });
    expect(serializeManifest(later.manifest)).toBe(serializeManifest(gone.manifest));
  });

  test('a moved slug writes the new paths, removes the old and records the move', () => {
    const moved = run(first.manifest, [item('a', { slug: '2026' }), item('b')]);
    expect(moved.fetch.map((f) => f.files.map((x) => x.path))).toEqual([
      ['2026/standings.html', '2026/a.sailscoring.json'],
    ]);
    expect(moved.remove).toEqual(['a/a.sailscoring.json', 'a/standings.html']);
    expect(moved.manifest.publications.a.moves).toEqual([{ from: 'a', to: '2026', on: '2026-12-01' }]);
  });

  test('a file another publication now has is not removed', () => {
    // b moves into the folder a had, and takes over a's old page path.
    const next = run(first.manifest, [
      item('a', { slug: 'a-2025' }),
      item('b', { slug: 'a', dataFile: null }),
    ]);
    expect(next.remove).toEqual(['a/a.sailscoring.json', 'b/b.sailscoring.json', 'b/standings.html']);
  });

  test('a failed fetch keeps the last copy for the next run', () => {
    const next = run(first.manifest, [item('a', { contentHash: 'h2', slug: 'moved' }), item('b')], {
      failed: new Set(['a']),
    });
    expect(next.manifest.publications.a).toEqual(first.manifest.publications.a);
    expect(next.remove).toEqual([]);
  });

  test('as-published publications are skipped unless asked for, and never marked unpublished', () => {
    const archive = item('c', { asPublished: true });
    const skipped = run(first.manifest, [item('a'), item('b'), archive]);
    expect(skipped.fetch).toEqual([]);
    expect(skipped.manifest.publications.c).toBeUndefined();

    const full = run(first.manifest, [item('a'), item('b'), archive], { includeAsPublished: true });
    expect(full.fetch.map((f) => f.id)).toEqual(['c']);
    const after = run(full.manifest, [item('a'), item('b'), archive]);
    expect(after.manifest.publications.c).toEqual(full.manifest.publications.c);
  });

  test('a path that would leave the mirror is refused', () => {
    expect(() => run(emptyManifest('ws'), [item('x', { slug: '..' })])).toThrow(/outside the mirror/);
  });
});

const DATABASE_URL = process.env.DATABASE_URL;
const mockedRequire = requireWorkspace as ReturnType<typeof vi.fn>;

function uuid() {
  return crypto.randomUUID();
}

function tree(root: string): string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(relative(root, full).split(sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

describe('published mirror fetching', () => {
  /** One mirror of `item('a')`, whose files are served with this ETag. */
  async function mirrorServedWith(etag: string) {
    const out = mkdtempSync(join(tmpdir(), 'mirror-'));
    const transport: FetchLike = async (url) => ({
      status: 200,
      text: async () =>
        new URL(url).pathname === '/api/v1/published/files' ? JSON.stringify([item('a')]) : 'stored',
      headers: new Headers({ etag }),
    });
    try {
      const result = await runMirror(
        new SailscoringClient({ baseUrl: 'http://localhost', token: 't', fetch: transport }),
        { workspace: 'ws', out, includeAsPublished: false, today: '2026-12-01', log: () => {} },
      );
      return { result, files: tree(out) };
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }

  test.each(['"h1"', 'W/"h1"'])('copies a file served with ETag %s', async (etag) => {
    const { result, files } = await mirrorServedWith(etag);
    expect(result).toMatchObject({ fetched: 1, failed: 0 });
    expect(files).toEqual(['a/a.sailscoring.json', 'a/standings.html', 'manifest.json']);
  });

  test.each(['"h2"', 'W/"h2"'])('leaves one republished since it was listed (%s)', async (etag) => {
    const { result, files } = await mirrorServedWith(etag);
    expect(result).toMatchObject({ fetched: 0, failed: 1 });
    expect(files).toEqual(['manifest.json']);
  });
});

describe.skipIf(!DATABASE_URL)('published mirror runs', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  let workspaceId: string;
  let ctx: WorkspaceContext;
  let client: SailscoringClient;
  let out: string;
  const raceOf = new Map<string, string>();

  const transport: FetchLike = async (url, init) => {
    const { pathname } = new URL(url);
    const wrap = async (res: Response) => ({
      status: res.status,
      text: () => res.text(),
      headers: res.headers,
    });
    if (init.method === 'GET' && pathname === '/api/v1/published/files') {
      return wrap(await listGET(new NextRequest(url), { params: Promise.resolve({}) }));
    }
    const file = /^\/api\/v1\/published\/([^/]+)\/files\/(.+)$/.exec(pathname);
    if (init.method === 'GET' && file) {
      return wrap(
        await fileGET(new NextRequest(url), {
          params: Promise.resolve({ id: file[1], subPath: file[2].split('/').map(decodeURIComponent) }),
        }),
      );
    }
    throw new Error(`unexpected ${init.method} ${pathname}`);
  };

  async function published(name: string): Promise<string> {
    const seriesId = uuid();
    await series.putSeries(ctx, seriesId, {
      id: seriesId, name, venue: 'HYC', startDate: '2026-06-01', endDate: '2026-06-30',
      venueLogoUrl: '', eventLogoUrl: '', venueUrl: '', eventUrl: '',
      createdAt: Date.now(), lastSavedAt: null, lastModifiedAt: Date.now(),
      scoringMode: 'scratch' as const, discardThresholds: [], dnfScoring: 'seriesEntries' as const,
      ftpHost: '', ftpPath: '', ftpPaths: {}, includeJsonExport: true,
      enabledCompetitorFields: [], primaryPersonLabel: 'helm' as const, subdivisionAxes: [],
    });
    const raceId = uuid();
    raceOf.set(seriesId, raceId);
    await races.putRace(ctx, seriesId, raceId, {
      id: raceId, seriesId, raceNumber: 1, date: '2026-06-06', createdAt: Date.now(),
    });
    await enter(seriesId, 'Aurelia', '1');
    await publishSeries(ctx, seriesId, {});
    return seriesId;
  }

  async function enter(seriesId: string, name: string, sail: string) {
    const competitorId = uuid();
    await competitors.putCompetitor(ctx, seriesId, competitorId, {
      id: competitorId, seriesId, fleetIds: [], sailNumber: sail, names: [name],
      clubs: ['HYC'], gender: '' as const, age: null, createdAt: Date.now(),
    });
    const raceId = raceOf.get(seriesId)!;
    const finishId = uuid();
    await finishes.putFinish(ctx, raceId, finishId, {
      id: finishId, raceId, competitorId, sortOrder: Number(sail),
      tiedWithPrevious: false, resultCode: null, startPresent: null,
      penaltyCode: null, penaltyOverride: null, redressMethod: null,
      redressExcludeRaceIds: null, redressIncludeRaceIds: null,
      redressIncludeAllLater: false, redressPoints: null,
    });
  }

  const mirror = (today: string) =>
    runMirror(client, {
      workspace: ctx.workspaceSlug, out, includeAsPublished: false, today, log: () => {},
    });

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    workspaceId = `org_mir_${uuid().replace(/-/g, '')}`;
    const slug = `mir-${workspaceId.slice(8, 18)}`;
    await db.insert(schema.organization).values({ id: workspaceId, name: 'Mirror', slug, createdAt: new Date() });
    ctx = {
      userId: 'mir-user', email: 'mir@sailscoring.test', workspaceId, workspaceSlug: slug,
      role: 'owner', features: [],
    };
    mockedRequire.mockResolvedValue(ctx);
    client = new SailscoringClient({ baseUrl: 'http://localhost', token: 't', fetch: transport });
    out = mkdtempSync(join(tmpdir(), 'mirror-'));
  });

  afterAll(async () => {
    if (out) rmSync(out, { recursive: true, force: true });
    if (workspaceId) {
      await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    }
    await sql?.end();
  });

  test('copies, keeps up, records an unpublish, and leaves an unchanged tree alone', async () => {
    const summer = await published('Summer Series');
    const winter = await published('Winter Series');

    const first = await mirror('2026-12-01');
    expect(first).toMatchObject({ fetched: 2, failed: 0, manifestChanged: true });
    const files = tree(out);
    expect(files).toContain('manifest.json');
    expect(files).toContain('summer-series/standings.html');
    expect(files.some((f) => /^winter-series\/.+\.sailscoring\.json$/.test(f))).toBe(true);

    // Nothing new: nothing fetched, nothing written.
    const manifest = readFileSync(join(out, MANIFEST_FILE), 'utf8');
    expect(await mirror('2026-12-02')).toMatchObject({ fetched: 0, manifestChanged: false });
    expect(readFileSync(join(out, MANIFEST_FILE), 'utf8')).toBe(manifest);

    // A republish with a new result is fetched again.
    const before = readFileSync(join(out, 'summer-series/standings.html'), 'utf8');
    await enter(summer, 'Brigid', '2');
    await publishSeries(ctx, summer, {});
    expect(await mirror('2026-12-03')).toMatchObject({ fetched: 1, manifestChanged: true });
    const after = readFileSync(join(out, 'summer-series/standings.html'), 'utf8');
    expect(after).not.toBe(before);
    expect(after).toContain('Brigid');

    // Unpublished: marked so, its files kept.
    await unpublishBySeries(ctx, winter);
    expect(await mirror('2026-12-04')).toMatchObject({ fetched: 0, unpublished: 1 });
    expect(tree(out)).toEqual(files);
    const recorded = JSON.parse(readFileSync(join(out, MANIFEST_FILE), 'utf8')) as MirrorManifest;
    const entry = Object.values(recorded.publications).find((e) => e.slug === 'winter-series')!;
    expect(entry).toMatchObject({ status: 'unpublished', missingSince: '2026-12-04' });
  });
});
