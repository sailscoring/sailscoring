// @vitest-environment node

/**
 * getCareerArc enriches an identity's arc with each series' finishing position
 * as it was published (the placings a publish captures), and (public =
 * published) includes only series with a live publication and competitors who
 * were in it. The part pure tests can't reach is that round-trip: seed a
 * published mini-series in the DB, link a competitor to an identity, and
 * assert the published rank / fleet size — plus that an unpublished series,
 * a later entry, and an edit since publishing all stay off the public arc.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { getCareerArc, listPublicIdentityArcs, loadPublicCompetitors } from '@/lib/career-arc';
import { toCompetitorIndexEntries } from '@/lib/published-competitor-index';
import { listPublishedSeriesIds } from '@/lib/published-repository';
import * as schema from '@/lib/db/schema';
import type { PublishedSeriesPage } from '@/lib/types';

const DATABASE_URL = process.env.DATABASE_URL;
const skip = !DATABASE_URL;

const uuid = () => crypto.randomUUID();

describe.skipIf(skip)('getCareerArc placements', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  let workspaceId!: string;
  let identityId!: string;
  let starRow!: string;

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    workspaceId = `org_arc_${uuid().replace(/-/g, '')}`;
    await db.insert(schema.organization).values({
      id: workspaceId,
      name: 'arc-test',
      slug: `arc-${workspaceId.slice(8, 16)}`,
      createdAt: new Date(),
    });

    identityId = uuid();
    await db.insert(schema.competitorIdentities).values({
      id: identityId,
      workspaceId,
      label: 'Aoife Murphy',
      sailNumber: 'IRL1200',
      club: 'RCYC',
    });

    // A scored series: one scratch fleet, two boats, one race. The star (sort
    // order 0) wins; the filler is second.
    const scoredSeries = uuid();
    const fleetId = uuid();
    const raceId = uuid();
    const star = uuid();
    const filler = uuid();
    await db.insert(schema.series).values({
      id: scoredSeries,
      workspaceId,
      name: 'IODAI Leinsters 2018',
      startDate: '2018-05-01',
      displayOrder: 1,
    });
    await db.insert(schema.fleets).values({
      id: fleetId,
      seriesId: scoredSeries,
      workspaceId,
      name: 'Main Fleet',
      displayOrder: 0,
      scoringSystem: 'scratch',
    });
    await db.insert(schema.competitors).values([
      {
        id: star,
        seriesId: scoredSeries,
        workspaceId,
        fleetIds: [fleetId],
        sailNumber: 'IRL1200',
        names: ['Aoife Murphy'],
        clubs: ['RCYC'],
        gender: '',
        age: null,
      },
      {
        id: filler,
        seriesId: scoredSeries,
        workspaceId,
        fleetIds: [fleetId],
        sailNumber: 'IRL1300',
        names: ['Other Sailor'],
        clubs: ['NYC'],
        gender: '',
        age: null,
      },
    ]);
    await db.insert(schema.races).values({
      id: raceId,
      seriesId: scoredSeries,
      workspaceId,
      raceNumber: 1,
      date: '2018-05-01',
    });
    await db.insert(schema.finishes).values([
      { id: uuid(), raceId, competitorId: star, sortOrder: 0 },
      { id: uuid(), raceId, competitorId: filler, sortOrder: 1 },
    ]);

    // Publish the scored series so its timeline entry deep-links to results,
    // with the placings a publish captures.
    const publicationId = uuid();
    await db.insert(schema.publishedSeries).values({
      id: publicationId,
      workspaceId,
      seriesId: scoredSeries,
      slug: 'leinsters-2018',
      pages: [],
      contentHash: 'x',
      publishedVersion: 1,
    });
    await db.insert(schema.publishedPlacings).values([
      {
        publicationId, workspaceId, competitorId: star, fleetName: 'Main Fleet',
        rank: 1, fleetSize: 2, sailNumber: 'IRL1200', names: ['Aoife Murphy'], clubs: ['RCYC'],
      },
      {
        publicationId, workspaceId, competitorId: filler, fleetName: 'Main Fleet',
        rank: 2, fleetSize: 2, sailNumber: 'IRL1300', names: ['Other Sailor'], clubs: ['NYC'],
      },
    ]);
    starRow = star;

    // A second, race-less series the same sailor entered — not yet rankable.
    const emptySeries = uuid();
    await db.insert(schema.series).values({
      id: emptySeries,
      workspaceId,
      name: 'IODAI Munsters 2019',
      startDate: '2019-05-01',
      displayOrder: 2,
    });
    const emptyRow = uuid();
    await db.insert(schema.competitors).values({
      id: emptyRow,
      seriesId: emptySeries,
      workspaceId,
      fleetIds: [],
      sailNumber: 'IRL1200',
      names: ['Aoife Murphy'],
      clubs: ['RCYC'],
      gender: '',
      age: null,
    });
    // Memberships via the link table (#316).
    await db.insert(schema.competitorIdentityLinks).values(
      [star, emptyRow].map((competitorId) => ({ competitorId, identityId, workspaceId })),
    );
  });

  afterAll(async () => {
    if (workspaceId) {
      await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    }
    await sql?.end();
  });

  test('includes only published series, enriched with rank and fleet size', async () => {
    const arc = await getCareerArc(workspaceId, identityId);
    expect(arc).not.toBeNull();
    // Only the published "Leinsters 2018" surfaces; the unpublished, race-less
    // "Munsters 2019" is the club's "not public", so it's dropped entirely.
    expect(arc!.entries).toHaveLength(1);

    const scored = arc!.entries[0];
    expect(scored.seriesName).toBe('IODAI Leinsters 2018');
    expect(scored.rank).toBe(1);
    expect(scored.fleetSize).toBe(2);
    expect(scored.fleetName).toBeNull(); // single-fleet series
    // The slug is this publication's alone, so its own listing is the event.
    expect(scored.publishedPath).toBe('leinsters-2018');
    // The year span reflects only the published entries.
    expect(arc!.firstYear).toBe(2018);
    expect(arc!.lastYear).toBe(2018);
  });

  test('a co-owned entry appears on each linked identity\'s arc (#316)', async () => {
    // Second co-owner claims the same starred row via a second membership.
    const coOwnerId = uuid();
    await db.insert(schema.competitorIdentities).values({
      id: coOwnerId,
      workspaceId,
      label: 'Brian Murphy',
      sailNumber: 'IRL1200',
      club: 'RCYC',
    });
    const aoifeLinks = await db
      .select({ competitorId: schema.competitorIdentityLinks.competitorId })
      .from(schema.competitorIdentityLinks)
      .where(eq(schema.competitorIdentityLinks.identityId, identityId));
    await db.insert(schema.competitorIdentityLinks).values(
      aoifeLinks.map((l) => ({
        competitorId: l.competitorId,
        identityId: coOwnerId,
        workspaceId,
      })),
    );

    const coArc = await getCareerArc(workspaceId, coOwnerId);
    expect(coArc).not.toBeNull();
    expect(coArc!.entries).toHaveLength(1);
    expect(coArc!.entries[0].seriesName).toBe('IODAI Leinsters 2018');
    expect(coArc!.entries[0].rank).toBe(1);

    // The original arc is unchanged — full credit once per identity.
    const arc = await getCareerArc(workspaceId, identityId);
    expect(arc!.entries).toHaveLength(1);
    expect(arc!.entries[0].rank).toBe(1);

    await db
      .delete(schema.competitorIdentities)
      .where(eq(schema.competitorIdentities.id, coOwnerId));
  });

  test('returns an empty arc when the identity has nothing published', async () => {
    const id = uuid();
    await db.insert(schema.competitorIdentities).values({
      id,
      workspaceId,
      label: 'Unpublished Only',
      sailNumber: 'IRL9000',
      club: null,
    });
    const unpublished = uuid();
    await db.insert(schema.series).values({
      id: unpublished,
      workspaceId,
      name: 'IODAI Westerns 2020',
      startDate: '2020-05-01',
      displayOrder: 9,
    });
    const rowId = uuid();
    await db.insert(schema.competitors).values({
      id: rowId,
      seriesId: unpublished,
      workspaceId,
      fleetIds: [],
      sailNumber: 'IRL9000',
      names: ['Unpublished Only'],
      clubs: [],
      gender: '',
      age: null,
    });
    await db.insert(schema.competitorIdentityLinks).values({
      competitorId: rowId,
      identityId: id,
      workspaceId,
    });

    const arc = await getCareerArc(workspaceId, id);
    expect(arc).not.toBeNull();
    expect(arc!.entries).toHaveLength(0);
    expect(arc!.firstYear).toBeNull();
    expect(arc!.lastYear).toBeNull();
  });

  test('deep-links past a shared season slug to the event itself', async () => {
    // The archive shape (ADR-011): a season folder holding several events —
    // one with class pages under its own folder, one a lone page at the root.
    // `/p/{ws}/2024` lists the whole season, so neither entry may stop there.
    const id = uuid();
    await db.insert(schema.competitorIdentities).values({
      id,
      workspaceId,
      label: 'Season Sailor',
      sailNumber: 'IRL77',
      club: null,
    });
    const seed = async (name: string, pages: PublishedSeriesPage[]) => {
      const seriesId = uuid();
      await db.insert(schema.series).values({
        id: seriesId,
        workspaceId,
        name,
        startDate: '2024-05-01',
        displayOrder: 20,
      });
      const rowId = uuid();
      await db.insert(schema.competitors).values({
        id: rowId,
        seriesId,
        workspaceId,
        fleetIds: [],
        sailNumber: 'IRL77',
        names: ['Season Sailor'],
        clubs: [],
        gender: '',
        age: null,
      });
      await db.insert(schema.competitorIdentityLinks).values({
        competitorId: rowId,
        identityId: id,
        workspaceId,
      });
      const publicationId = uuid();
      await db.insert(schema.publishedSeries).values({
        id: publicationId,
        workspaceId,
        seriesId,
        slug: '2024',
        pages,
        contentHash: 'x',
        publishedVersion: 1,
      });
      await db.insert(schema.publishedPlacings).values({
        publicationId, workspaceId, competitorId: rowId, fleetName: 'Default',
        rank: null, fleetSize: null, sailNumber: 'IRL77', names: ['Season Sailor'], clubs: [],
      });
    };
    const page = (fleetName: string, subPath: string): PublishedSeriesPage => ({
      fleetName,
      subPath,
      blobUrl: `db:${subPath}`,
    });
    await seed('GP14 Munsters 2024', [
      page('Overall', 'gp14-munsters/overall'),
      page('Gold Fleet', 'gp14-munsters/gold-fleet'),
    ]);
    await seed('Warmer Series 2024', [page('Default', 'warmer-series')]);

    const arc = await getCareerArc(workspaceId, id);
    const byName = new Map(arc!.entries.map((e) => [e.seriesName, e.publishedPath]));
    expect(byName.get('GP14 Munsters 2024')).toBe('2024/gp14-munsters');
    expect(byName.get('Warmer Series 2024')).toBe('2024/warmer-series');
  });

  test('shows what was published, not what the live series says now', async () => {
    await db
      .update(schema.competitors)
      .set({ sailNumber: 'IRL9999', clubs: ['XYZ'] })
      .where(eq(schema.competitors.id, starRow));
    const arc = await getCareerArc(workspaceId, identityId);
    expect(arc!.entries[0]).toMatchObject({ sailNumber: 'IRL1200', club: 'RCYC', rank: 1 });
    await db
      .update(schema.competitors)
      .set({ sailNumber: 'IRL1200', clubs: ['RCYC'] })
      .where(eq(schema.competitors.id, starRow));
  });

  test('leaves out a competitor entered since the series was published', async () => {
    const id = uuid();
    await db.insert(schema.competitorIdentities).values({
      id, workspaceId, label: 'Late Entry', sailNumber: 'IRL55', club: null,
    });
    const [leinsters] = await db
      .select({ id: schema.publishedSeries.seriesId })
      .from(schema.publishedSeries)
      .where(eq(schema.publishedSeries.slug, 'leinsters-2018'));
    const rowId = uuid();
    await db.insert(schema.competitors).values({
      id: rowId, seriesId: leinsters.id!, workspaceId, fleetIds: [],
      sailNumber: 'IRL55', names: ['Late Entry'], clubs: [], gender: '', age: null,
    });
    await db.insert(schema.competitorIdentityLinks).values({ competitorId: rowId, identityId: id, workspaceId });
    const arc = await getCareerArc(workspaceId, id);
    expect(arc!.entries).toEqual([]);
  });

  test('returns null for an unknown identity', async () => {
    expect(await getCareerArc(workspaceId, uuid())).toBeNull();
  });

  // Last, so it runs over every identity the cases above left behind.
  test('the bulk load gives each public identity the arc getCareerArc gives', async () => {
    const { arcs, index } = await loadPublicCompetitors(workspaceId);
    const identities = await db
      .select({ id: schema.competitorIdentities.id })
      .from(schema.competitorIdentities)
      .where(eq(schema.competitorIdentities.workspaceId, workspaceId));
    const expected = [];
    for (const { id } of identities) {
      const arc = await getCareerArc(workspaceId, id);
      if (arc && (arc.entries.length > 0 || arc.rankingEntries.length > 0)) expected.push(arc);
    }
    expect(expected.length).toBeGreaterThan(1);
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    expect([...arcs].sort(byId)).toEqual(expected.sort(byId));
    expect(index).toEqual(
      toCompetitorIndexEntries(
        await listPublicIdentityArcs(workspaceId),
        await listPublishedSeriesIds(workspaceId),
      ),
    );
  });
});
