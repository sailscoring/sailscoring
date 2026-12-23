// @vitest-environment node

/**
 * Where each page of a series stands against what a publish would put up
 * now (`getPageStates`): changed, up to date, not published, unknown (from
 * before pages carried a hash), left over (live, but no longer built — a
 * deleted extra page, a renamed fleet), or coming down at the next publish
 * (fleet pages while individual fleet pages are off).
 *
 * Skipped when DATABASE_URL is unset.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';

import * as schema from '@/lib/db/schema';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';
import * as series from '@/lib/api-handlers/series';
import * as fleets from '@/lib/api-handlers/fleets';
import * as competitors from '@/lib/api-handlers/competitors';
import * as races from '@/lib/api-handlers/races';
import * as finishes from '@/lib/api-handlers/finishes';
import * as subSeries from '@/lib/api-handlers/sub-series';
import { getPageStates, getPublication, publishSeries, retractPage, unpublishBySeries } from '@/lib/api-handlers/publish';
import { getPublishedBySeries, keepPublicationCheck, savePublished } from '@/lib/published-repository';
import { createRepos } from '@/lib/postgres-repository';
import type { Finish, PublishingGroup } from '@/lib/types';

const DATABASE_URL = process.env.DATABASE_URL;
const skip = !DATABASE_URL;

function uuid() {
  return crypto.randomUUID();
}

describe.skipIf(skip)('publish handler — page states', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  let workspaceId: string;
  let ctx: WorkspaceContext;
  let seriesId: string;
  let whitesailsId: string;
  let cruiserFinish: Finish;

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    workspaceId = `org_lft_${uuid().replace(/-/g, '')}`;
    const workspaceSlug = `lft-${workspaceId.slice(8, 18)}`;
    await db.insert(schema.organization).values({
      id: workspaceId, name: 'Leftovers', slug: workspaceSlug, createdAt: new Date(),
    });
    ctx = {
      userId: 'lft-user', email: 'lft@sailscoring.test', workspaceId, workspaceSlug,
      role: 'owner', features: [],
    };

    seriesId = uuid();
    await series.putSeries(ctx, seriesId, {
      id: seriesId, name: 'Leftover League', venue: 'HYC',
      startDate: '2026-07-01', endDate: '2026-07-31',
      venueLogoUrl: '', eventLogoUrl: '', venueUrl: '', eventUrl: '',
      createdAt: Date.now(), lastSavedAt: null, lastModifiedAt: Date.now(),
      scoringMode: 'scratch' as const,
      discardThresholds: [], dnfScoring: 'seriesEntries' as const,
      ftpHost: '', ftpPath: '', ftpPaths: {}, includeJsonExport: false,
      enabledCompetitorFields: ['boatName'],
      primaryPersonLabel: 'helm' as const, subdivisionAxes: [],
    });
    const compIds: string[] = [];
    for (const [i, fleetName] of ['Cruisers', 'Whitesails'].entries()) {
      const fleetId = uuid();
      if (fleetName === 'Whitesails') whitesailsId = fleetId;
      await fleets.putFleet(ctx, seriesId, fleetId, {
        id: fleetId, seriesId, name: fleetName, displayOrder: i,
        scoringSystem: 'scratch' as const,
      });
      const compId = uuid();
      compIds.push(compId);
      await competitors.putCompetitor(ctx, seriesId, compId, {
        id: compId, seriesId, fleetIds: [fleetId], sailNumber: `${i + 1}`,
        names: [`Boat ${i + 1}`], clubs: ['HYC'], gender: '' as const, age: null,
        createdAt: Date.now(),
      });
    }
    // A race nobody has sailed is not published, so every boat finishes.
    const raceId = uuid();
    await races.putRace(ctx, seriesId, raceId, {
      id: raceId, seriesId, raceNumber: 1, date: '2026-07-04', createdAt: Date.now(),
    });
    for (const [i, compId] of compIds.entries()) {
      const finishId = uuid();
      const finish = {
        id: finishId, raceId, competitorId: compId, sortOrder: i + 1,
        tiedWithPrevious: false, resultCode: null, startPresent: null,
        penaltyCode: null, penaltyOverride: null, redressMethod: null,
        redressExcludeRaceIds: null, redressIncludeRaceIds: null,
        redressIncludeAllLater: false, redressPoints: null,
      };
      if (i === 0) cruiserFinish = finish;
      await finishes.putFinish(ctx, raceId, finishId, finish);
    }
  });

  afterAll(async () => {
    if (workspaceId) {
      await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    }
    await sql?.end();
  });

  async function setGroups(groups: PublishingGroup[]) {
    const repos = createRepos({ workspaceId });
    const current = (await repos.series.get(seriesId))!;
    await repos.series.save({ ...current, publishingGroups: groups });
  }

  const stateOf = async () =>
    Object.fromEntries((await getPageStates(ctx, seriesId)).pages.map((p) => [p.fleetName, p.state]));

  test('a series never published has every page not published, with no URL yet', async () => {
    const { pages: states } = await getPageStates(ctx, seriesId);
    expect(states.map((p) => [p.fleetName, p.state, p.url])).toEqual([
      ['Cruisers', 'not-published', null],
      ['Whitesails', 'not-published', null],
    ]);
  });

  test('a publication of every page reads up to date, at its URLs', async () => {
    await publishSeries(ctx, seriesId, {});
    const { pages: states } = await getPageStates(ctx, seriesId);
    expect(states.map((p) => p.state)).toEqual(['up-to-date', 'up-to-date']);
    expect(states[0].url?.endsWith('/cruisers')).toBe(true);
    expect(states.every((p) => p.held.length === 0)).toBe(true);
  });

  test('a publish stores a content hash on each page, and a page it carries keeps its own', async () => {
    const before = (await getPublishedBySeries(seriesId))!.pages;
    for (const p of before) expect(p.contentHash).toMatch(/^[0-9a-f]{64}$/);
    const whitesails = before.find((p) => p.fleetName === 'Whitesails')!;
    await publishSeries(ctx, seriesId, { fleets: ['Cruisers'] });
    const after = (await getPublishedBySeries(seriesId))!.pages;
    expect(after.find((p) => p.fleetName === 'Whitesails')!.contentHash).toBe(whitesails.contentHash);
  });

  test("an edit to one fleet's race marks its page changed and leaves the other up to date", async () => {
    await finishes.putFinish(ctx, cruiserFinish.raceId, cruiserFinish.id, { ...cruiserFinish, resultCode: 'DNF' });
    expect(await stateOf()).toEqual({ Cruisers: 'changed', Whitesails: 'up-to-date' });
    await publishSeries(ctx, seriesId, { fleets: ['Cruisers'] });
    expect(await stateOf()).toEqual({ Cruisers: 'up-to-date', Whitesails: 'up-to-date' });
  });

  test('asking keeps the answer, and counts as no edit and no publish', async () => {
    const repos = createRepos({ workspaceId });
    const trace = async () => ({
      series: await repos.series.get(seriesId),
      publication: { ...(await getPublishedBySeries(seriesId))!, checked: null },
      activity: (await db.select().from(schema.activityLog).where(eq(schema.activityLog.seriesId, seriesId))).length,
      revisions: (await db.select({ id: schema.seriesRevision.id }).from(schema.seriesRevision)
        .where(eq(schema.seriesRevision.seriesId, seriesId))).length,
    });
    await publishSeries(ctx, seriesId, {});
    // Edits before this one capture their revisions after they return.
    await vi.waitFor(async () => {
      const { revisions } = await trace();
      await new Promise((r) => setTimeout(r, 200));
      expect((await trace()).revisions).toBe(revisions);
    });
    const before = await trace();
    const { version, publishedAt } = await getPageStates(ctx, seriesId);
    expect(version).toBe(before.series!.version);
    expect(publishedAt).toBe(before.publication.publishedAt);
    expect((await getPublication(ctx, seriesId)).checked).toEqual({ version, result: 'none' });
    expect(await trace()).toEqual(before);
  });

  test('an edit leaves the answer behind, and undoing it brings it back', async () => {
    const dnf = { ...cruiserFinish, resultCode: 'DNF' as const };
    await finishes.putFinish(ctx, cruiserFinish.raceId, cruiserFinish.id, cruiserFinish);
    const edited = await getPublication(ctx, seriesId);
    expect(edited.seriesVersion).toBeGreaterThan(edited.checked!.version);
    await getPageStates(ctx, seriesId);
    expect((await getPublication(ctx, seriesId)).checked).toEqual({ version: edited.seriesVersion, result: 'changes' });

    await finishes.putFinish(ctx, cruiserFinish.raceId, cruiserFinish.id, dnf);
    await getPageStates(ctx, seriesId);
    expect((await getPublication(ctx, seriesId)).checked!.result).toBe('none');
  });

  test('a changed page held back is still to be published, though the versions match', async () => {
    const repos = createRepos({ workspaceId });
    const current = (await repos.series.get(seriesId))!;
    await repos.series.save({ ...current, venue: 'Lambay' });
    const result = await publishSeries(ctx, seriesId, { fleets: ['Cruisers'] });
    const after = await getPublication(ctx, seriesId);
    expect(after.checked).toBeNull();
    expect(result.publishedVersion).toBe(after.seriesVersion);
    await getPageStates(ctx, seriesId);
    expect((await getPublication(ctx, seriesId)).checked!.result).toBe('changes');
    await publishSeries(ctx, seriesId, {});
  });

  test('an answer about a publication since replaced is neither kept nor used', async () => {
    await getPageStates(ctx, seriesId);
    const old = (await getPublishedBySeries(seriesId))!;
    const version = old.checked!.version;

    // Published again while the pages were being compared with the old ones.
    const repos = createRepos({ workspaceId });
    await repos.series.save({ ...(await repos.series.get(seriesId))!, venue: 'Skerries' });
    await publishSeries(ctx, seriesId, {});
    expect(await keepPublicationCheck(old, version, 'none')).toBe(false);
    expect((await getPublication(ctx, seriesId)).checked).toBeNull();

    // An earlier version's answer doesn't replace a later one's.
    const now = (await getPublishedBySeries(seriesId))!;
    expect(await keepPublicationCheck(now, version + 5, 'changes')).toBe(true);
    expect(await keepPublicationCheck(now, version, 'none')).toBe(true);
    expect((await getPublication(ctx, seriesId)).checked).toEqual({ version: version + 5, result: 'changes' });

    // A writer that doesn't know about the answer leaves it on the row.
    await db.update(schema.publishedSeries).set({ contentHash: 'replaced' })
      .where(eq(schema.publishedSeries.seriesId, seriesId));
    expect((await getPublication(ctx, seriesId)).checked).toBeNull();
    await publishSeries(ctx, seriesId, {});
  });

  test('a page left out by a publish that puts up nothing new is not still to be published', async () => {
    const live = (await getPublishedBySeries(seriesId))!;
    const withNew = { ...live, leftOut: [{ fleetName: 'Entries' }] };
    expect(await keepPublicationCheck(withNew, live.publishedVersion, 'changes')).toBe(false);
    await savePublished(withNew);
    expect(await keepPublicationCheck(withNew, live.publishedVersion, 'none')).toBe(true);
    await savePublished(live);
  });

  test('a page published before pages carried a hash is unknown', async () => {
    const live = (await getPublishedBySeries(seriesId))!;
    await savePublished({
      ...live,
      pages: live.pages.map((p) => {
        if (p.fleetName !== 'Whitesails') return p;
        const { contentHash: _hash, ...rest } = p;
        return rest;
      }),
    });
    expect((await stateOf()).Whitesails).toBe('unknown');
    expect((await getPublication(ctx, seriesId)).checked!.result).toBe('unsure');
    await publishSeries(ctx, seriesId, { fleets: ['Whitesails'] });
    expect((await stateOf()).Whitesails).toBe('up-to-date');
  });

  test('a new extra page is not published, at the URL a publish would give it', async () => {
    await setGroups([{
      id: uuid(), name: 'Overall', fleetMode: 'all', fleetIds: [], detail: 'standings',
    }]);
    const overall = (await getPageStates(ctx, seriesId)).pages.find((p) => p.fleetName === 'Overall')!;
    expect(overall.state).toBe('not-published');
    expect(overall.url?.endsWith('/overall')).toBe(true);
  });

  test('a page left unticked is reported left out, and one added since is not', async () => {
    const leftOut = async () =>
      (await getPageStates(ctx, seriesId)).pages.filter((p) => p.leftOut).map((p) => p.fleetName);
    // Overall was defined after the last publish.
    expect(await leftOut()).toEqual([]);
    await publishSeries(ctx, seriesId, { fleets: ['Cruisers', 'Whitesails'] });
    expect(await leftOut()).toEqual(['Overall']);
    // Left out for good, not only by the last publish…
    await publishSeries(ctx, seriesId, { fleets: ['Cruisers'] });
    expect(await leftOut()).toEqual(['Overall']);
    // …until it is published.
    await publishSeries(ctx, seriesId, { fleets: ['Overall'] });
    expect(await leftOut()).toEqual([]);
    // Unpublishing one page leaves it out.
    await retractPage(ctx, seriesId, 'overall');
    expect((await getPublication(ctx, seriesId)).checked).toBeNull();
    expect(await leftOut()).toEqual(['Overall']);
    expect((await getPublication(ctx, seriesId)).checked!.result).toBe('none');

    // A publication from before this was recorded offers no page as new.
    await savePublished({ ...(await getPublishedBySeries(seriesId))!, leftOut: null });
    expect(await leftOut()).toEqual(['Overall']);
  });

  test('a deleted extra page is left over until it is taken down', async () => {
    await publishSeries(ctx, seriesId, {});
    expect((await stateOf()).Overall).toBe('up-to-date');

    await setGroups([]);
    // Publishing again the way the dialog does, naming the pages it ticks,
    // carries the page rather than dropping it…
    await publishSeries(ctx, seriesId, { fleets: ['Cruisers', 'Whitesails'] });
    const live = (await getPublishedBySeries(seriesId))!;
    expect(live.pages.map((p) => p.fleetName)).toContain('Overall');

    // …and it is reported as left over, with the URL it is served at.
    const leftover = (await getPageStates(ctx, seriesId)).pages.find((p) => p.fleetName === 'Overall')!;
    expect(leftover.state).toBe('leftover');
    expect(leftover.url?.endsWith('/overall')).toBe(true);

    await retractPage(ctx, seriesId, 'overall');
    expect((await stateOf()).Overall).toBeUndefined();
  });

  test('fleet pages come down at the next publish once a combined page replaces them', async () => {
    const group = { id: uuid(), name: 'Overall', fleetMode: 'all' as const, fleetIds: [], detail: 'standings' as const };
    const repos = createRepos({ workspaceId });
    const current = (await repos.series.get(seriesId))!;
    await repos.series.save({ ...current, publishingGroups: [group], publishIndividualFleetPages: false });
    expect(await stateOf()).toEqual({
      Overall: 'not-published',
      Cruisers: 'retracting',
      Whitesails: 'retracting',
    });
    await publishSeries(ctx, seriesId, {});
    expect(await stateOf()).toEqual({ Overall: 'up-to-date' });
    // Back to fleet pages; a publish of everything drops the combined page.
    await repos.series.save({ ...current, publishingGroups: [] });
    await publishSeries(ctx, seriesId, {});
    expect(await stateOf()).toEqual({ Cruisers: 'up-to-date', Whitesails: 'up-to-date' });
  });

  test("a renamed fleet's old page is left over; its new one is not", async () => {
    await fleets.putFleet(ctx, seriesId, whitesailsId, {
      id: whitesailsId, seriesId, name: 'White Sails', displayOrder: 1,
      scoringSystem: 'scratch' as const,
    });
    await publishSeries(ctx, seriesId, { fleets: ['Cruisers', 'White Sails'] });
    const states = await stateOf();
    expect(states.Whitesails).toBe('leftover');
    expect(states['White Sails']).toBe('up-to-date');
  });

  test('pages in a lone sub-series are up to date once published', async () => {
    const raceIds = (await createRepos({ workspaceId }).races.listBySeries(seriesId)).map((r) => r.id);
    await subSeries.createSubSeries(ctx, seriesId, { name: 'Winter', raceIds });
    await unpublishBySeries(ctx, seriesId);
    await publishSeries(ctx, seriesId, {});
    const { pages: states } = await getPageStates(ctx, seriesId);
    expect(states.length).toBeGreaterThan(0);
    expect(states.map((p) => [p.subSeriesName, p.state])).toEqual(states.map(() => ['Winter', 'up-to-date']));
  });

  test('another workspace cannot ask', async () => {
    const other: WorkspaceContext = { ...ctx, workspaceId: 'org_somebody_else' };
    await expect(getPageStates(other, seriesId)).rejects.toThrow(/not-found/);
  });
});
