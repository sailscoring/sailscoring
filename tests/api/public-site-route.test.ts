// @vitest-environment node

/**
 * The `/p` pages are served from the public site snapshot, not from Postgres
 * (#792). A write that skips its refresh shows nowhere until something
 * rebuilds the snapshot; redirects and 404s are answered from it too; and a
 * snapshot that doesn't exist yet is built on first read.
 *
 * Skipped when DATABASE_URL is unset.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq, like } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';
import { NextRequest } from 'next/server';

import * as schema from '@/lib/db/schema';
import { serializeOrgMetadata } from '@/lib/features';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';
import * as series from '@/lib/api-handlers/series';
import * as competitors from '@/lib/api-handlers/competitors';
import * as races from '@/lib/api-handlers/races';
import * as finishes from '@/lib/api-handlers/finishes';
import { publishSeries } from '@/lib/api-handlers/publish';
import { setDirectorySettings } from '@/lib/api-handlers/workspace';
import { REPEATED_LOGO_CSS } from '@/lib/header-logos';
import { refreshPublicSite } from '@/lib/public-site/refresh';
import { forgetHeldObjects } from '@/lib/public-site/store';
import { GET } from '@/app/p/[[...slug]]/route';
import { settlePublicSite } from '../support/public-site';

const DATABASE_URL = process.env.DATABASE_URL;
const uuid = () => crypto.randomUUID();

describe.skipIf(!DATABASE_URL)('/p reads the public site snapshot', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  let workspaceId: string;
  let ctx: WorkspaceContext;
  let seriesId: string;
  let base: string;

  function get(path: string) {
    return GET(new NextRequest(`http://localhost:3000${path}`), {
      params: Promise.resolve({ slug: path.split('?')[0].split('/').slice(2) }),
    });
  }

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    workspaceId = `org_psr_${uuid().replace(/-/g, '')}`;
    const slug = `psr-${workspaceId.slice(8, 18)}`;
    base = `/p/${slug}`;
    await db.insert(schema.organization).values({
      id: workspaceId,
      name: 'Snapshot Sailing Club',
      slug,
      metadata: serializeOrgMetadata({
        kind: 'club',
        enabledFeatures: [],
        disabledFeatures: [],
        seededFeatureSamples: [],
        directory: { unlisted: true },
      }),
      createdAt: new Date(),
    });
    ctx = {
      userId: 'psr-user', email: 'psr@sailscoring.test', workspaceId,
      workspaceSlug: slug, role: 'owner', features: [],
    };
    seriesId = uuid();
    await series.putSeries(ctx, seriesId, {
      id: seriesId, name: 'Frostbites', venue: 'HYC',
      startDate: '2026-11-01', endDate: '2027-02-28',
      venueLogoUrl: '', eventLogoUrl: '', venueUrl: '', eventUrl: '',
      createdAt: Date.now(), lastSavedAt: null, lastModifiedAt: Date.now(),
      scoringMode: 'scratch' as const, discardThresholds: [], dnfScoring: 'seriesEntries' as const,
      ftpHost: '', ftpPath: '', ftpPaths: {}, includeJsonExport: true,
      enabledCompetitorFields: ['boatName'], primaryPersonLabel: 'helm' as const, subdivisionAxes: [],
    });
    const raceId = uuid();
    await races.putRace(ctx, seriesId, raceId, {
      id: raceId, seriesId, raceNumber: 1, date: '2026-11-07', createdAt: Date.now(),
    });
    const compId = uuid();
    await competitors.putCompetitor(ctx, seriesId, compId, {
      id: compId, seriesId, fleetIds: [], sailNumber: '7',
      names: ['Niamh'], clubs: ['HYC'], gender: '' as const, age: null, createdAt: Date.now(),
    });
    const finishId = uuid();
    await finishes.putFinish(ctx, raceId, finishId, {
      id: finishId, raceId, competitorId: compId, sortOrder: 1,
      tiedWithPrevious: false, resultCode: null, startPresent: null,
      penaltyCode: null, penaltyOverride: null, redressMethod: null,
      redressExcludeRaceIds: null, redressIncludeRaceIds: null,
      redressIncludeAllLater: false, redressPoints: null,
    });
    await publishSeries(ctx, seriesId, {});
    await settlePublicSite();
  });

  afterAll(async () => {
    if (workspaceId) {
      await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
      await refreshPublicSite(workspaceId);
    }
    await sql?.end();
  });

  test('a write that skips its refresh is not served until the snapshot is rebuilt', async () => {
    expect(await (await get(`${base}/frostbites`)).text()).toContain('Frostbites');
    await db.update(schema.series).set({ name: 'Winter Series' }).where(eq(schema.series.id, seriesId));
    expect(await (await get(`${base}/frostbites`)).text()).not.toContain('Winter Series');
    await refreshPublicSite(workspaceId);
    expect(await (await get(`${base}/frostbites`)).text()).toContain('Winter Series');
  });

  test('pages, the data file and index.json are served', async () => {
    for (const path of [base, `${base}/frostbites`, `${base}/frostbites/standings`, `${base}/index.json`, `${base}/2026`]) {
      expect((await get(path)).status, path).toBe(200);
    }
    const index = await (await get(`${base}/index.json`)).json();
    const dataUrl: string = index.publications[0].data;
    expect(dataUrl).toBeTruthy();
    const res = await get(new URL(dataUrl).pathname);
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  test('index pages describe themselves, the workspace in its own words', async () => {
    const described = async (path: string) =>
      /<meta name="description" content="([^"]*)">/.exec(await (await get(path)).text())?.[1];
    expect(await described(base)).toBe('Sailing results published by Snapshot Sailing Club.');
    expect(await described(`${base}/2026`)).toMatch(
      /^Sailing results for 2026 from Snapshot Sailing Club: /,
    );
    expect(await described(`${base}/frostbites`)).toMatch(
      /^Results for .+ 2026 from Snapshot Sailing Club\.$/,
    );

    await setDirectorySettings(ctx, { listed: false, description: 'Racing all winter' });
    expect(await described(base)).toBe('Racing all winter');
  });

  test('redirects and 404s come from the snapshot', async () => {
    await db.insert(schema.publishedRedirects).values({
      workspaceId, fromPath: 'old-frostbites', toPath: 'frostbites',
    });
    expect((await get(`${base}/old-frostbites`)).status).toBe(404);
    await refreshPublicSite(workspaceId);
    const moved = await get(`${base}/old-frostbites`);
    expect(moved.status).toBe(301);
    expect(moved.headers.get('location')).toBe(`${base}/frostbites`);
    expect((await get(`${base}/nothing-here`)).status).toBe(404);
    expect((await get(`${base}/frostbites/nothing-here`)).status).toBe(404);
    expect((await get(`/p/${uuid()}`)).status).toBe(404);
  });

  test('a page is served as its frame view, under an ETag of its own', async () => {
    const path = `${base}/frostbites/standings`;
    const page = await get(path);
    const framed = await get(`${path}?embed=1`);
    expect(framed.headers.get('etag')).not.toBe(page.headers.get('etag'));

    const html = await framed.text();
    expect(html).toContain('Niamh');
    expect(html).not.toContain('class="breadcrumb"');
    expect(await page.text()).toContain('class="breadcrumb"');
    // Search engines are pointed at the page itself.
    expect(html).toMatch(new RegExp(`<link rel="canonical" href="[^"?]*${path}">`));

    const again = await GET(
      new NextRequest(`http://localhost:3000${path}?embed=1`, {
        headers: { 'if-none-match': framed.headers.get('etag')! },
      }),
      { params: Promise.resolve({ slug: path.split('/').slice(2) }) },
    );
    expect(again.status).toBe(304);
  });

  test('a page published with the same logo twice is served with the style that hides one', async () => {
    const path = `${base}/frostbites/standings`;
    expect(await (await get(path)).text()).not.toContain(REPEATED_LOGO_CSS);
    const logo = '<img class="headerlogo" src="/logos/1" alt="" />';
    const stored = like(schema.publishedBlobs.html, `%${base}/%<table class="headertable"%`);
    const [page] = await db.select().from(schema.publishedBlobs).where(stored);
    await db.update(schema.publishedBlobs)
      .set({ html: page.html.replace('<h1>', `${logo}<h1>${logo}`) })
      .where(eq(schema.publishedBlobs.key, page.key));
    for (const query of ['', '?embed=1']) {
      expect(await (await get(path + query)).text(), query).toContain(`<style>${REPEATED_LOGO_CSS}</style>`);
    }
    await db.update(schema.publishedBlobs).set({ html: page.html }).where(eq(schema.publishedBlobs.key, page.key));
  });

  test('a moved page asked for as a frame view redirects to the frame view', async () => {
    const moved = await get(`${base}/old-frostbites?embed=1`);
    expect(moved.status).toBe(301);
    expect(moved.headers.get('location')).toBe(`${base}/frostbites?embed=1`);
    const hostLinks = await get(`${base}/old-frostbites?embed=1&links=host`);
    expect(hostLinks.headers.get('location')).toBe(`${base}/frostbites?embed=1&links=host`);
    const hostLogo = await get(`${base}/old-frostbites?logo=host&embed=1`);
    expect(hostLogo.headers.get('location')).toBe(`${base}/frostbites?embed=1&logo=host`);
  });

  test('a snapshot that does not exist yet is built on first read', async () => {
    await db.delete(schema.publishedBlobs).where(like(schema.publishedBlobs.key, `site/v1/${workspaceId}/%`));
    forgetHeldObjects();
    const res = await get(`${base}/frostbites/standings`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Niamh');
  });
});
