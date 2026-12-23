/**
 * Rebuilding the public site snapshot (#792): a rebuild writes what changed
 * and nothing else, keeps what the new nav stops naming for a day, and the
 * reader finds a workspace by its public slug without a query.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq, like } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';

import * as schema from '@/lib/db/schema';
import {
  contentKey,
  directoryKey,
  navKey,
  workspacesKey,
  type SiteDirectory,
  type SiteGroup,
  type SiteNav,
  type SiteWorkspaces,
} from '@/lib/public-site/format';
import { readNamed, readWorkspaceNav } from '@/lib/public-site/read';
import {
  deferPublicSiteRefresh,
  rebuildInstance,
  rebuildWorkspace,
  refreshPublicDirectory,
  refreshPublicSite,
  withPublicSiteRefresh,
} from '@/lib/public-site/refresh';
import { putJson, readCurrent } from '@/lib/public-site/store';
import { settlePublicSite } from '../support/public-site';

const DATABASE_URL = process.env.DATABASE_URL;
const uuid = () => crypto.randomUUID();

/** Another instance rebuild, as far as the lock can tell: a transaction
 *  holding it. `done` lets go and closes the connection. */
async function holdInstanceLock(): Promise<{ release: () => void; done: () => Promise<void> }> {
  const holder = postgres(DATABASE_URL!, { max: 1, prepare: false });
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let locked!: () => void;
  const isLocked = new Promise<void>((resolve) => (locked = resolve));
  const holding = holder.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended('public-site:instance', 0))`;
    locked();
    await released;
  });
  await isLocked;
  return {
    release,
    done: async () => {
      release();
      await holding.catch(() => {});
      await holder.end();
    },
  };
}

describe.skipIf(!DATABASE_URL)('rebuilding the public site snapshot', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  let workspaceId!: string;
  let slug!: string;
  let seriesId!: string;

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    workspaceId = `org_site_${uuid().replace(/-/g, '')}`;
    slug = `site-${workspaceId.slice(9, 17)}`;
    await db.insert(schema.organization).values({
      id: workspaceId,
      name: 'Snapshot Club',
      slug,
      createdAt: new Date(),
    });
    seriesId = uuid();
    await db.insert(schema.series).values({
      id: seriesId,
      workspaceId,
      name: 'Autumn League',
      startDate: '2026-09-01',
      displayOrder: 0,
    });
    await db.insert(schema.publishedSeries).values({
      id: uuid(),
      workspaceId,
      seriesId,
      slug: 'autumn-league',
      pages: [{ fleetName: 'Cruisers', subPath: 'cruisers', blobUrl: 'db:p/cruisers' }],
      contentHash: 'h1',
      publishedAt: new Date(),
      publishedVersion: 1,
    });
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    await db.delete(schema.publishedBlobs).where(like(schema.publishedBlobs.key, `site/v1/${workspaceId}/%`));
    await sql?.end();
  });

  test('a first rebuild writes the nav and what it names', async () => {
    expect(await rebuildWorkspace(workspaceId)).toBe(true);
    const nav = (await readCurrent<SiteNav>(navKey(workspaceId)))!;
    expect(nav.workspace).toMatchObject({ id: workspaceId, slug, name: 'Snapshot Club' });
    expect(Object.keys(nav.groups)).toEqual(['autumn-league']);
    const group = await readNamed<SiteGroup>(nav, nav.groups['autumn-league']!);
    expect(group?.map((m) => m.seriesName)).toEqual(['Autumn League']);
    expect(nav.listing).not.toBeNull();
  });

  test('a rebuild with nothing changed writes nothing', async () => {
    expect(await rebuildWorkspace(workspaceId)).toBe(false);
    // Even forced: every object is recomputed, none differs.
    expect(await rebuildWorkspace(workspaceId, { force: true })).toBe(false);
  });

  test('a change rewrites the group, and keeps the old one a day', async () => {
    const before = (await readCurrent<SiteNav>(navKey(workspaceId)))!;
    await db.update(schema.series).set({ name: 'Autumn Series' }).where(eq(schema.series.id, seriesId));
    expect(await rebuildWorkspace(workspaceId)).toBe(true);
    const after = (await readCurrent<SiteNav>(navKey(workspaceId)))!;
    const oldRef = before.groups['autumn-league']!;
    expect(after.groups['autumn-league']!.hash).not.toBe(oldRef.hash);
    const oldKey = contentKey(workspaceId, oldRef.name, oldRef.hash);
    expect(after.retired[oldKey]).toBeTypeOf('number');
    // A reader holding the previous nav still finds what it names.
    expect(await readNamed<SiteGroup>(before, oldRef)).not.toBeNull();
    const group = await readNamed<SiteGroup>(after, after.groups['autumn-league']!);
    expect(group?.[0]?.seriesName).toBe('Autumn Series');
  });

  test('the reader finds the workspace by its public slug', async () => {
    await settlePublicSite();
    const read = await readWorkspaceNav(slug);
    expect(read?.nav.workspace.id).toBe(workspaceId);
    expect(await readWorkspaceNav(`${slug}-nobody`)).toBeNull();
  });

  test('refreshes asked for during a request are made once it is done', async () => {
    const nameNow = async () => {
      const nav = (await readCurrent<SiteNav>(navKey(workspaceId)))!;
      return (await readNamed<SiteGroup>(nav, nav.groups['autumn-league']!))?.[0]?.seriesName;
    };
    await withPublicSiteRefresh(async () => {
      for (const name of ['Autumn Cup', 'Autumn Trophy']) {
        await db.update(schema.series).set({ name }).where(eq(schema.series.id, seriesId));
        await refreshPublicSite(workspaceId);
      }
      expect(await nameNow()).toBe('Autumn Series');
    });
    expect(await nameNow()).toBe('Autumn Trophy');
  });

  test('a request that defers its refreshes leaves the snapshot alone', async () => {
    const nameNow = async () => {
      const nav = (await readCurrent<SiteNav>(navKey(workspaceId)))!;
      return (await readNamed<SiteGroup>(nav, nav.groups['autumn-league']!))?.[0]?.seriesName;
    };
    await withPublicSiteRefresh(async () => {
      deferPublicSiteRefresh();
      await db.update(schema.series).set({ name: 'Autumn Shield' }).where(eq(schema.series.id, seriesId));
      await refreshPublicSite(workspaceId);
    });
    expect(await nameNow()).toBe('Autumn Trophy');
    await refreshPublicSite(workspaceId);
    expect(await nameNow()).toBe('Autumn Shield');
  });

  test('a first publish that finds an instance rebuild running is on /p when it returns', async () => {
    const renamed = `${slug}-moved`;
    const { release, done } = await holdInstanceLock();
    try {
      // As far as the map is concerned, a workspace it has never seen.
      await db.update(schema.organization).set({ slug: renamed }).where(eq(schema.organization.id, workspaceId));
      let returned = false;
      const refreshed = refreshPublicSite(workspaceId).then(() => (returned = true));
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(returned).toBe(false);
      release();
      await refreshed;
      expect((await readWorkspaceNav(renamed))?.nav.workspace.id).toBe(workspaceId);
    } finally {
      await done();
      await db.update(schema.organization).set({ slug }).where(eq(schema.organization.id, workspaceId));
      await rebuildWorkspace(workspaceId);
      await rebuildInstance({ wait: true });
    }
  });

  test('a later publish that finds one running does not wait for it', async () => {
    const { done } = await holdInstanceLock();
    try {
      await db.update(schema.series).set({ name: 'Autumn Plate' }).where(eq(schema.series.id, seriesId));
      // The lock is held throughout: this returning at all is the test.
      await refreshPublicSite(workspaceId);
      const nav = (await readWorkspaceNav(slug))!.nav;
      const group = await readNamed<SiteGroup>(nav, nav.groups['autumn-league']!);
      expect(group?.[0]?.seriesName).toBe('Autumn Plate');
    } finally {
      await done();
      await rebuildInstance({ wait: true });
    }
  });

  test('a directory change that finds a rebuild running is in the directory when it returns', async () => {
    const listedName = async () =>
      JSON.stringify((await readCurrent<SiteDirectory>(directoryKey()))?.directory).includes('Renamed Club');
    const { release, done } = await holdInstanceLock();
    try {
      await db.update(schema.organization).set({ name: 'Renamed Club' }).where(eq(schema.organization.id, workspaceId));
      let returned = false;
      const refreshed = refreshPublicDirectory().then(() => (returned = true));
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(returned).toBe(false);
      expect(await listedName()).toBe(false);
      release();
      await refreshed;
      expect(await listedName()).toBe(true);
    } finally {
      await done();
      await db.update(schema.organization).set({ name: 'Snapshot Club' }).where(eq(schema.organization.id, workspaceId));
      await rebuildInstance({ wait: true });
    }
  });

  test('a directory change waits no longer than the second rebuild to finish after it', async () => {
    // A rebuild that never lets go long enough to be caught, as when other
    // workspaces keep publishing. Holding the lock, nothing else writes the map.
    const { done } = await holdInstanceLock();
    try {
      const map = (await readCurrent<SiteWorkspaces>(workspacesKey()))!;
      let returned = false;
      const refreshed = refreshPublicDirectory().then(() => (returned = true));
      await new Promise((resolve) => setTimeout(resolve, 300));
      // The first to finish may have read the database before the change.
      await putJson(workspacesKey(), JSON.stringify({ ...map, digest: 'first' }));
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(returned).toBe(false);
      // The second began after the first finished, so it has the change.
      await putJson(workspacesKey(), JSON.stringify({ ...map, digest: 'second' }));
      await refreshed;
    } finally {
      await done();
      await rebuildInstance({ wait: true });
    }
  });

  test('an instance rebuild that finds one running leaves its write to it', async () => {
    const { release, done } = await holdInstanceLock();
    const renamed = `${slug}-renamed`;
    const mapped = async (at: string) =>
      (await readCurrent<SiteWorkspaces>(workspacesKey()))?.bySlug[at];
    try {
      await db.update(schema.organization).set({ slug: renamed }).where(eq(schema.organization.id, workspaceId));

      expect(await rebuildInstance()).toBe(false);
      expect(await mapped(renamed)).toBeUndefined();

      // The daily rebuild waits its turn instead.
      let forcedDone = false;
      const forced = rebuildInstance({ force: true }).then(() => (forcedDone = true));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(forcedDone).toBe(false);
      release();
      await forced;
      expect(await mapped(renamed)).toBe(workspaceId);
    } finally {
      await done();
      await db.update(schema.organization).set({ slug }).where(eq(schema.organization.id, workspaceId));
      await rebuildInstance({ wait: true });
    }
  });
});
