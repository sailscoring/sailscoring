/**
 * Schema round-trip test for ADR-008 Phase 2 PR #1.
 *
 * Proves the Drizzle schema in `lib/db/schema/` and the repository's row
 * mappers are a faithful representation of every persistent field in
 * `lib/types.ts`: saves the fully-populated series from
 * tests/support/full-series.ts, with one of each child resource, through the
 * repositories, reads it back, and checks every field. The other formats a
 * series travels in are checked the same way in tests/format-roundtrip.test.ts.
 *
 * Skipped when DATABASE_URL is unset so the unit-tests workflow keeps
 * passing on contributors without a Postgres handy. The integration-tests
 * workflow provides DATABASE_URL via a service container.
 */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';

import * as schema from '@/lib/db/schema';
import { createRepos, seriesFileReposFor } from '@/lib/postgres-repository';
import { loadSeriesSnapshot } from '@/lib/series-snapshot';
import { fullSeries } from '../support/full-series';
import { expectEveryFieldCarried } from '../support/field-roundtrip';

const DATABASE_URL = process.env.DATABASE_URL;

const skip = !DATABASE_URL;

function uuid(): string {
  return crypto.randomUUID();
}

describe.skipIf(skip)('schema round-trip', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  let workspaceId: string;

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });

    // Seed an organization (= workspace) once. Each test inserts its own
    // series and children, all keyed off this workspace, and cleans up its
    // own rows in a finally block.
    workspaceId = `org_${uuid().replace(/-/g, '')}`;
    await db.insert(schema.organization).values({
      id: workspaceId,
      name: 'Round-trip workspace',
      slug: `roundtrip-${workspaceId.slice(4, 12)}`,
      createdAt: new Date(),
    });
  });

  afterAll(async () => {
    if (workspaceId) {
      // Cascades through every series-scoped row.
      await db.delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    }
    await sql?.end();
  });

  test('round-trips a fully-populated series with every child resource', async () => {
    const source = fullSeries();
    const repos = createRepos({ db, workspaceId });
    // The series' references to other rows have to point at real ones.
    const category = await repos.categories.create(`Round-trip ${source.series.id.slice(0, 8)}`);
    const predecessor = fullSeries().series;
    await repos.series.save({ ...predecessor, categoryId: null, previousSeriesId: null });
    source.series.categoryId = category.id;
    source.series.previousSeriesId = predecessor.id;

    await repos.series.save(source.series);
    await repos.fleets.saveMany(source.fleets);
    await repos.competitors.saveMany(source.competitors);
    for (const race of source.races) await repos.races.save(race);
    await repos.subSeries.saveMany(source.subSeries);
    await repos.raceStarts.saveMany(source.raceStarts);
    await repos.finishes.saveMany(source.finishes);
    await repos.raceRatingOverrides.saveMany(source.ratingOverrides);

    const read = await loadSeriesSnapshot(seriesFileReposFor({ db, workspaceId }), source.series.id);
    const VERSION = 'server-side concurrency token, counted by the database';
    expectEveryFieldCarried('database', source, read!, {
      series: {
        asPublished: 'set only by the archive ingest, which writes the column itself',
        previousSeriesId: 'set only by the follow-on copy, which writes the column itself',
        displayOrder: 'assigned on insert: a new series joins the end of the list',
        version: VERSION,
      },
      fleet: { version: VERSION },
      competitor: { version: VERSION },
      race: { version: VERSION },
      raceStart: { version: VERSION },
      finish: { version: VERSION },
      subSeries: { version: VERSION },
      ratingOverride: { version: VERSION },
    });
  });

  test('CHECK constraints reject invalid enum values', async () => {
    const seriesId = uuid();
    await expect(
      db.insert(schema.series).values({
        id: seriesId,
        workspaceId,
        name: 'invalid',
        scoringMode: 'invalid-mode' as 'scratch',
        enabledCompetitorFields: [],
        displayOrder: 0,
      }),
    ).rejects.toThrow();
  });

  test('cross-workspace cascade: deleting a series removes all children', async () => {
    const seriesId = uuid();
    await db.insert(schema.series).values({
      id: seriesId,
      workspaceId,
      name: 'cascade test',
      scoringMode: 'scratch',
      dnfScoring: 'seriesEntries',
      enabledCompetitorFields: [],
      primaryPersonLabel: 'competitor',
      displayOrder: 0,
    });
    const fleetId = uuid();
    await db.insert(schema.fleets).values({
      id: fleetId,
      seriesId,
      workspaceId,
      name: 'F',
      displayOrder: 0,
      scoringSystem: 'scratch',
    });
    const raceId = uuid();
    await db.insert(schema.races).values({
      id: raceId,
      seriesId,
      workspaceId,
      raceNumber: 1,
    });

    await db.delete(schema.series).where(eq(schema.series.id, seriesId));

    const fleetsAfter = await db.select().from(schema.fleets).where(eq(schema.fleets.id, fleetId));
    const racesAfter = await db.select().from(schema.races).where(eq(schema.races.id, raceId));
    expect(fleetsAfter).toHaveLength(0);
    expect(racesAfter).toHaveLength(0);
  });
});
