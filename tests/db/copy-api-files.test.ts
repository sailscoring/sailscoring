// @vitest-environment node

/**
 * Moving the published results API's files to the private store, as the
 * rollout does it: a copy while the app still uses the public store, more
 * publishing there, the switch, and a second copy. Real publishes and a real
 * database; the stores are faked over HTTP.
 *
 * Skipped when DATABASE_URL is unset.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';

import * as schema from '@/lib/db/schema';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';
import * as competitors from '@/lib/api-handlers/competitors';
import * as finishes from '@/lib/api-handlers/finishes';
import * as fleets from '@/lib/api-handlers/fleets';
import { publishSeries, retractPage, unpublishBySeries } from '@/lib/api-handlers/publish';
import * as races from '@/lib/api-handlers/races';
import * as series from '@/lib/api-handlers/series';
import { servePublishedResource } from '@/lib/public-api/serve';
import { publishedResourceKey, publishedViewKey, resourceHash, type StoredView } from '@/lib/public-api/store';
import { navKey, type SiteNav } from '@/lib/public-site/format';
import {
  deferPublicSiteRefresh,
  publicWorkspaceIds,
  rebuildWorkspace,
  withPublicSiteRefresh,
} from '@/lib/public-site/refresh';
import { getPublishedBySeries } from '@/lib/published-repository';
import { runCli } from '@/scripts/copy-api-files';
import { FakeStore, startFakeBlob, type FakeBlob } from '../fake-blob-stores';

const DATABASE_URL = process.env.DATABASE_URL;
const uuid = () => crypto.randomUUID();

const open = new FakeStore('openstore', 'public');
const closed = new FakeStore('closedstore', 'private');

/** Without the snapshot's refresh: it is not what these tests are about, and
 *  shares a lock with the tests running beside them. */
function app<T>(fn: () => Promise<T>): Promise<T> {
  return withPublicSiteRefresh(async () => {
    deferPublicSiteRefresh();
    return fn();
  });
}

/** Run `fn` as the app did before the switch: with these files in the public
 *  store, and the private one untouched. */
async function beforeSwitch<T>(fn: () => Promise<T>): Promise<T> {
  const kept = new Map(closed.files);
  const move = (from: FakeStore, to: FakeStore) => {
    for (const key of from.keys('api/v1/')) {
      to.files.set(key, from.files.get(key)!);
      from.files.delete(key);
    }
  };
  closed.files.clear();
  move(open, closed);
  try {
    return await app(fn);
  } finally {
    move(closed, open);
    for (const [key, file] of kept) closed.files.set(key, file);
  }
}

describe.skipIf(!DATABASE_URL)('copying the API files to the private store', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  let blob!: FakeBlob;
  let ctx!: WorkspaceContext;
  let seriesId!: string;
  let sailors!: { id: string; fleetId: string }[];
  let output!: string;

  async function copy(...args: string[]): Promise<number> {
    output = '';
    const say = (...parts: unknown[]) => {
      output += `${parts.join(' ')}\n`;
    };
    const log = vi.spyOn(console, 'log').mockImplementation(say);
    const error = vi.spyOn(console, 'error').mockImplementation(say);
    try {
      return await runCli(args);
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  }

  async function makeSeries(name: string): Promise<{ id: string; sailors: { id: string; fleetId: string }[] }> {
    const id = uuid();
    await series.putSeries(ctx, id, {
      id, name, venue: 'Club', startDate: '2026-07-01', endDate: '2026-07-31',
      venueLogoUrl: '', eventLogoUrl: '', venueUrl: '', eventUrl: '',
      createdAt: Date.now(), lastSavedAt: null, lastModifiedAt: Date.now(),
      scoringMode: 'scratch' as const, discardThresholds: [], dnfScoring: 'seriesEntries' as const,
      ftpHost: '', ftpPath: '', ftpPaths: {}, includeJsonExport: false,
      enabledCompetitorFields: [], primaryPersonLabel: 'helm' as const, subdivisionAxes: [],
    });
    const raceId = uuid();
    const made: { id: string; fleetId: string }[] = [];
    for (const [i, fleetName] of ['Cruisers', 'Whitesails'].entries()) {
      const fleetId = uuid();
      await fleets.putFleet(ctx, id, fleetId, {
        id: fleetId, seriesId: id, name: fleetName, displayOrder: i, scoringSystem: 'scratch' as const,
      });
      made.push({ id: uuid(), fleetId });
    }
    for (const [i, sailor] of made.entries()) await rename(id, sailor, i, `Helm ${i + 1}`);
    await races.putRace(ctx, id, raceId, {
      id: raceId, seriesId: id, raceNumber: 1, date: '2026-07-04', createdAt: Date.now(),
    });
    for (const [i, sailor] of made.entries()) {
      const finishId = uuid();
      await finishes.putFinish(ctx, raceId, finishId, {
        id: finishId, raceId, competitorId: sailor.id, sortOrder: i + 1, tiedWithPrevious: false,
        resultCode: null, startPresent: null, penaltyCode: null, penaltyOverride: null, redressMethod: null,
        redressExcludeRaceIds: null, redressIncludeRaceIds: null, redressIncludeAllLater: false,
        redressPoints: null,
      });
    }
    return { id, sailors: made };
  }

  const rename = (id: string, sailor: { id: string; fleetId: string }, i: number, name: string) =>
    competitors.putCompetitor(ctx, id, sailor.id, {
      id: sailor.id, seriesId: id, fleetIds: [sailor.fleetId], sailNumber: `${i + 1}`, names: [name],
      clubs: [], gender: '' as const, age: null, createdAt: Date.now(),
    });

  /** The lines the script printed under the heading that starts so. The
   *  database may hold other tests' publications, so not every line is ours. */
  const listed = (heading: string): string[] => {
    const lines = output.split('\n');
    const at = lines.findIndex((line) => line.startsWith(heading));
    if (at === -1) return [];
    const end = lines.findIndex((line, i) => i > at && !line.startsWith('  '));
    return lines.slice(at + 1, end).map((line) => line.trim());
  };
  const publicationId = async () => (await getPublishedBySeries(seriesId))!.id;
  const viewIn = (store: FakeStore, id: string) =>
    JSON.parse(store.text(publishedViewKey(id))!) as StoredView;
  const standings = (store: FakeStore, id: string) =>
    store.text(publishedResourceKey(id, 'standings')) ?? '';
  const served = async (id: string, path: string) => {
    const res = await servePublishedResource(new Request(`https://app.example/${path}`), id, path ? [path] : []);
    return { status: res.status, text: await res.text() };
  };
  /** Everything the private store has of a publication, but for the mark. */
  const inStep = (id: string) => {
    const keys = open.keys(`api/v1/${id}/`);
    expect(closed.keys(`api/v1/${id}/`)).toEqual(keys);
    for (const key of keys) {
      if (key === publishedViewKey(id)) {
        const view = viewIn(closed, id);
        delete view.copied;
        expect(view).toEqual(viewIn(open, id));
      } else expect(closed.text(key)).toBe(open.text(key));
    }
  };

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    const workspaceId = `org_cpy_${uuid().replace(/-/g, '')}`;
    const workspaceSlug = `cpy-${workspaceId.slice(8, 18)}`;
    await db.insert(schema.organization).values({
      id: workspaceId, name: 'Copy', slug: workspaceSlug, createdAt: new Date(),
    });
    ctx = { userId: 'cpy-user', email: 'cpy@sailscoring.test', workspaceId, workspaceSlug, role: 'owner', features: [] };
    blob = await startFakeBlob(open, closed);
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', open.token);
    vi.stubEnv('BLOB_PRIVATE_READ_WRITE_TOKEN', closed.token);
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example');
  });

  beforeEach(async () => {
    for (const store of blob.stores) {
      store.files.clear();
      store.settle();
    }
    ({ id: seriesId, sailors } = await makeSeries('League'));
    await beforeSwitch(() => publishSeries(ctx, seriesId, {}));
  });

  afterEach(async () => {
    blob.onRequest = null;
    await db.delete(schema.publishedSeries).where(eq(schema.publishedSeries.workspaceId, ctx.workspaceId));
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await blob?.close();
    if (ctx) await db.delete(schema.organization).where(eq(schema.organization.id, ctx.workspaceId));
    await sql?.end();
  });

  test('writes nothing unless told to', async () => {
    const before = new Map(open.files);
    blob.requests.length = 0;
    await copy();
    expect(output).toContain('Dry run: nothing will be written');
    expect(output).toContain('would copy 1 publications');
    expect(blob.requests.filter((r) => !r.startsWith('GET'))).toEqual([]);
    expect(closed.keys()).toEqual([]);
    expect(open.files).toEqual(before);
  });

  test('copies what the API serves, and has nothing to do the second time', async () => {
    const id = await publicationId();
    const before = new Map(open.files);
    await copy('--apply');
    inStep(id);
    expect(await served(id, 'standings')).toEqual({ status: 200, text: standings(open, id) });
    expect(open.files).toEqual(before);

    blob.requests.length = 0;
    await copy('--apply');
    expect(output).toContain('copied 0 publications');
    expect(output).toContain('already copied: 1');
    expect(blob.requests.filter((r) => !r.startsWith('GET'))).toEqual([]);
  });

  test('goes on when Blob refuses writes for coming too fast', async () => {
    const id = await publicationId();
    blob.refuse = { writes: 3, retryAfter: 0 };
    await copy('--apply');
    expect(blob.refuse.writes).toBe(0);
    expect(listed('Failed; run this again')).toEqual([]);
    inStep(id);
  });

  describe('what happens between the two copies', () => {
    test('a publish is copied', async () => {
      const id = await publicationId();
      await copy('--apply');
      await rename(seriesId, sailors[0]!, 0, 'Helm Renamed');
      await beforeSwitch(() => publishSeries(ctx, seriesId, {}));
      expect(standings(closed, id)).not.toContain('Helm Renamed');

      await copy('--apply');
      expect(standings(closed, id)).toContain('Helm Renamed');
      inStep(id);
    });

    test('a first publish is copied', async () => {
      await copy('--apply');
      const other = await makeSeries('Regatta');
      await beforeSwitch(() => publishSeries(ctx, other.id, {}));
      await copy('--apply');
      inStep((await getPublishedBySeries(other.id))!.id);
    });

    test('an unpublished series is not brought back', async () => {
      const id = await publicationId();
      await copy('--apply');
      await beforeSwitch(() => unpublishBySeries(ctx, seriesId));
      expect(open.keys('api/v1/')).toEqual([]);
      expect(closed.keys(`api/v1/${id}/`)).not.toEqual([]);

      await copy();
      expect(output).toContain('would delete from the private store, as unpublished since copied: 1');
      expect(closed.keys(`api/v1/${id}/`)).not.toEqual([]);

      await copy('--apply');
      expect(output).toContain('deleted from the private store, as unpublished since copied: 1');
      expect(closed.keys('api/v1/')).toEqual([]);
      expect((await served(id, '')).status).toBe(404);
    });

    test('a page taken down is not brought back', async () => {
      const id = await publicationId();
      await copy('--apply');
      expect(standings(closed, id)).toContain('Helm 1');
      await beforeSwitch(() => retractPage(ctx, seriesId, 'cruisers'));

      await copy('--apply');
      expect(standings(closed, id)).not.toContain('Helm 1');
      expect(standings(closed, id)).toContain('Helm 2');
      inStep(id);
    });

    test('a series unpublished as it is being copied is not left behind', async () => {
      blob.onRequest = async (request) => {
        if (!request.startsWith('PUT') || !request.includes('_view.json')) return;
        blob.onRequest = null;
        await db.delete(schema.publishedSeries).where(eq(schema.publishedSeries.seriesId, seriesId));
      };
      await copy('--apply');
      expect(closed.keys('api/v1/')).toEqual([]);
    });
  });

  describe('what the app has written to the private store', () => {
    test('is not replaced by the older public copy', async () => {
      const id = await publicationId();
      await copy('--apply');
      await rename(seriesId, sailors[0]!, 0, 'Helm Renamed');
      await app(() => publishSeries(ctx, seriesId, {}));
      const after = new Map(closed.files);
      expect(viewIn(closed, id).copied).toBeUndefined();

      await copy('--apply');
      expect(output).toContain('written by the app since, so left alone: 1');
      expect(closed.files).toEqual(after);
      expect((await served(id, 'standings')).text).toContain('Helm Renamed');
    });

    test('is not replaced even if it was never copied', async () => {
      const other = await makeSeries('Regatta');
      await app(() => publishSeries(ctx, other.id, {}));
      const after = new Map(closed.files);
      await copy('--apply');
      for (const [key, file] of after) expect(closed.files.get(key)).toBe(file);
    });

    test('is not brought back after the app unpublishes it', async () => {
      await copy('--apply');
      await app(() => unpublishBySeries(ctx, seriesId));
      expect(closed.keys('api/v1/')).toEqual([]);
      expect(open.keys('api/v1/')).not.toEqual([]);
      await copy('--apply');
      expect(closed.keys('api/v1/')).toEqual([]);
    });

    test('is reported, not replaced, when it lacks a publish the public store had', async () => {
      const id = await publicationId();
      await copy('--apply');
      // Both pages published before the switch, one of them again after it.
      for (const [i, s] of sailors.entries()) await rename(seriesId, s, i, `Second ${i + 1}`);
      await beforeSwitch(() => publishSeries(ctx, seriesId, {}));
      await rename(seriesId, sailors[0]!, 0, 'Third 1');
      await app(() => publishSeries(ctx, seriesId, { fleets: ['Cruisers'] }));
      const after = new Map(closed.files);

      expect(await copy('--apply')).toBe(1);
      expect(listed('Published again by the app before')).toEqual([expect.stringContaining(id)]);
      expect(closed.files).toEqual(after);

      // And what it says to do puts it right.
      await app(() => retractPage(ctx, seriesId, 'whitesails'));
      await app(() => publishSeries(ctx, seriesId, {}));
      expect(standings(closed, id)).toContain('Third 1');
      expect(standings(closed, id)).toContain('Second 2');
      await copy('--apply');
      expect(listed('Published again by the app before')).toEqual([]);
    });

    test('is reported when it was written as the script was copying', async () => {
      const id = await publicationId();
      await copy('--apply');
      await rename(seriesId, sailors[0]!, 0, 'Second 1');
      await beforeSwitch(() => publishSeries(ctx, seriesId, {}));
      blob.onRequest = async (request) => {
        if (!request.startsWith('PUT')) return;
        blob.onRequest = null;
        await app(() => retractPage(ctx, seriesId, 'whitesails'));
      };
      expect(await copy('--apply')).toBe(1);
      expect(listed('Published again by the app before')).toEqual([expect.stringContaining(id)]);
    });
  });

  test('copies a file read out of date, says so, and puts it right next time', async () => {
    const id = await publicationId();
    const key = publishedResourceKey(id, 'standings');
    open.goStale(key);
    await rename(seriesId, sailors[0]!, 0, 'Helm Renamed');
    await beforeSwitch(() => publishSeries(ctx, seriesId, {}));

    expect(await copy('--apply')).toBe(1);
    expect(output).toContain('standings.json is not what its view says it is');
    // The copied view says what the file really holds, so that a publish
    // would see the difference and write it.
    expect(viewIn(closed, id).hashes.standings).toBe(resourceHash(standings(closed, id)));

    open.settle();
    await copy('--apply');
    expect(output).not.toContain('is not what its view says it is');
    expect(standings(closed, id)).toContain('Helm Renamed');
    inStep(id);
  });

  test('lists what the public store should not have, and copies none of it', async () => {
    const id = await publicationId();
    const gone = uuid();
    open.put(publishedResourceKey(gone, 'standings'), '{}');
    open.put(publishedResourceKey(id, 'races/9'), '{}');
    const ws = ctx.workspaceId;
    open.put(`site/v1/${ws}/competitor/still-here.json`, '{}');
    open.put(`site/v1/${ws}/competitor/left-behind.json`, '{}');
    open.put(`site/v1/org_deleted/competitor/someone.json`, '{}');

    await copy('--apply');
    expect(output).toContain('API files in the public store that no publication should have: 2');
    expect(output).toContain(`${gone} (1 files): unpublished, but these were not deleted`);
    expect(output).toContain(`no longer shown, but not deleted: ${publishedResourceKey(id, 'races/9')}`);
    // Nothing to compare the workspace's timelines with until it has a snapshot.
    expect(output).toContain(`2 more can't be judged`);
    expect(output).toContain('someone.json (nothing in this workspace is public)');
    expect(closed.keys()).not.toContain(publishedResourceKey(gone, 'standings'));
    expect(closed.keys()).not.toContain(publishedResourceKey(id, 'races/9'));

    closed.put(`site/v1/${ws}/nav.json`, '{}');
    closed.put(`site/v1/${ws}/competitor/still-here.json`, '{}');
    await copy();
    expect(output).toContain('should have: 2\n');
    expect(output).toContain('left-behind.json');
    expect(output).not.toContain('still-here.json');
  });

  describe('deleting the old files from the public store', () => {
    /** The test database may hold other tests' workspaces, and get more at any
     *  moment: whenever the stores are listed, each has a snapshot. */
    const giveOthersSnapshots = async (request: string) => {
      if (!request.startsWith('GET vercel.com/api/blob')) return;
      for (const id of await publicWorkspaceIds()) {
        if (id !== ctx.workspaceId) closed.put(navKey(id), '{}');
      }
    };
    const apiFiles = () =>
      new Map([...closed.files].filter(([key]) => key.startsWith('api/v1/')));
    const age = () => {
      for (const file of open.files.values()) file.uploadedAt = new Date(Date.now() - 60 * 60 * 1000);
    };

    beforeEach(async () => {
      open.put('p/club/league/index-abc', '<html>', 'text/html; charset=utf-8');
      open.put('logos/burgee.png', 'png', 'image/png');
      open.put('site/v1/workspaces.json', '{}');
      open.put(publishedResourceKey(uuid(), 'standings'), '{}');
      await copy('--apply');
      closed.put(navKey(ctx.workspaceId), '{}');
      blob.onRequest = giveOthersSnapshots;
      age();
    });

    test('says what it would delete, and deletes nothing, unless told to', async () => {
      const before = new Map(open.files);
      expect(await copy('--delete-old')).toBe(0);
      expect(output).toContain('would delete: 1 files under site/v1/');
      expect(output).toContain(`not touched: ${open.keys('p/').length} files under p/`);
      expect(output).toContain('not touched: 1 files under logos/');
      expect(output).toContain('Dry run finished');
      expect(open.files).toEqual(before);
    });

    test('deletes them, leftovers too, and nothing else', async () => {
      const id = await publicationId();
      const kept = apiFiles();
      const others = open.keys().filter((key) => !/^(api|site)\//.test(key));
      expect(others).toContain('p/club/league/index-abc');
      blob.refuse = { writes: 2, retryAfter: 0 };
      expect(await copy('--delete-old', '--apply')).toBe(0);
      expect(open.keys()).toEqual(others);
      expect(apiFiles()).toEqual(kept);
      expect((await served(id, 'standings')).status).toBe(200);

      expect(await copy('--delete-old', '--apply')).toBe(0);
      expect(output).toContain('there is nothing to delete');
    });

    test.each<[string, () => Promise<void> | void, string]>([
      ['a publication was never copied', async () => {
        const id = await publicationId();
        for (const key of closed.keys(`api/v1/${id}/`)) closed.files.delete(key);
      }, 'not in the private store'],
      ['a file is missing from the private store', async () => {
        closed.files.delete(publishedResourceKey(await publicationId(), 'standings'));
      }, 'missing from the private store: api/v1/'],
      ['something was published there since', async () => {
        await rename(seriesId, sailors[0]!, 0, 'Helm Renamed');
        await beforeSwitch(() => publishSeries(ctx, seriesId, {}));
        age();
      }, 'published to the public store since it was copied'],
      ['a workspace has no snapshot', () => {
        closed.files.delete(navKey(ctx.workspaceId));
      }, 'has no public site snapshot'],
      ['a deployment may still be writing there', () => {
        open.put('site/v1/workspaces.json', '{}');
      }, 'written there in the last half hour'],
      ['the two tokens are the wrong way round', () => {
        vi.stubEnv('BLOB_READ_WRITE_TOKEN', closed.token);
        vi.stubEnv('BLOB_PRIVATE_READ_WRITE_TOKEN', open.token);
      }, 'Nothing was deleted'],
    ])('deletes nothing if %s', async (_, spoil, says) => {
      await spoil();
      const before = [new Map(open.files), apiFiles()];
      try {
        expect(await copy('--delete-old', '--apply')).toBe(1);
      } finally {
        vi.stubEnv('BLOB_READ_WRITE_TOKEN', open.token);
        vi.stubEnv('BLOB_PRIVATE_READ_WRITE_TOKEN', closed.token);
      }
      expect(output).toContain(says);
      expect([open.files, apiFiles()]).toEqual(before);
    });

    test('goes ahead where the app has published since the switch', async () => {
      const id = await publicationId();
      await rename(seriesId, sailors[0]!, 0, 'Helm Renamed');
      await app(() => publishSeries(ctx, seriesId, {}));
      age();
      expect(await copy('--delete-old', '--apply')).toBe(0);
      expect(open.keys('api/v1/')).toEqual([]);
      expect((await served(id, 'standings')).text).toContain('Helm Renamed');
    });
  });

  test('the snapshot is built in the private store, and again without what was unpublished since', async () => {
    const other = await makeSeries('Regatta');
    await beforeSwitch(() => publishSeries(ctx, other.id, { slug: 'regatta' }));
    const before = new Map(open.files);
    const groups = async () => {
      await rebuildWorkspace(ctx.workspaceId, { force: true });
      const nav = JSON.parse(closed.text(navKey(ctx.workspaceId))!) as SiteNav;
      return Object.keys(nav.groups);
    };
    expect(await groups()).toHaveLength(2);
    expect(open.files).toEqual(before);

    await beforeSwitch(() => unpublishBySeries(ctx, other.id));
    expect(await groups()).not.toContain('regatta');
    expect(open.keys('site/v1/')).toEqual([]);
  });

  test('stops if the stores and the database do not belong together', async () => {
    await copy('--apply');
    const before = new Map(closed.files);
    await db.delete(schema.publishedSeries).where(eq(schema.publishedSeries.seriesId, seriesId));
    expect(await copy('--apply')).toBe(1);
    expect(output).toContain('Is it the right one? Nothing was done.');
    expect(closed.files).toEqual(before);
  });

  test('has nothing to do where there are no Blob stores', async () => {
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', '');
    vi.stubEnv('BLOB_PRIVATE_READ_WRITE_TOKEN', '');
    expect(await copy('--apply')).toBe(0);
    expect(output).toContain('there is nothing to copy');
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', open.token);
    vi.stubEnv('BLOB_PRIVATE_READ_WRITE_TOKEN', closed.token);
  });
});
