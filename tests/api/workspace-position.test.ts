// @vitest-environment node

/**
 * The workspace's venue position: it round-trips and is logged, a new series
 * starts with a copy of it, choosing a built-in club logo brings the club's,
 * and the public pages show it.
 *
 * Skipped when DATABASE_URL is unset.
 */
import { afterAll, beforeEach, beforeAll, describe, expect, test } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { and, eq } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';
import { ZodError } from 'zod';

import * as schema from '@/lib/db/schema';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';
import { setWorkspaceLogo } from '@/lib/api-handlers/logos';
import { getSeries, putSeries } from '@/lib/api-handlers/series';
import {
  getWorkspacePosition,
  setDirectorySettings,
  setWorkspacePosition,
} from '@/lib/api-handlers/workspace';
import { canonicalLogoUrl, clubsWithPosition } from '@/lib/canonical-logos';
import { readDirectoryRows } from '@/lib/published-repository';

const DATABASE_URL = process.env.DATABASE_URL;
const skip = !DATABASE_URL;

const HOWTH = { lat: 53.392, lng: -6.066 };
const GALWAY = { lat: 53.243, lng: -8.976 };

describe.skipIf(skip)('workspace venue position', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const ctx: WorkspaceContext = {
    userId: `pos-user-${suffix}`,
    email: 'pos@sailscoring.test',
    workspaceId: `org_pos_${suffix}`,
    workspaceSlug: `pos-${suffix}`,
    role: 'owner',
    features: ['logo-library'],
  };

  async function newSeries(over: { venuePosition?: typeof HOWTH } = {}) {
    const id = crypto.randomUUID();
    return putSeries(ctx, id, {
      id, name: `Series ${id}`, venue: '',
      startDate: '2026-07-01', endDate: '',
      venueLogoUrl: '', eventLogoUrl: '', venueUrl: '', eventUrl: '',
      createdAt: Date.now(), lastSavedAt: null, lastModifiedAt: Date.now(),
      scoringMode: 'scratch' as const, discardThresholds: [], dnfScoring: 'seriesEntries' as const,
      ftpHost: '', ftpPath: '', ftpPaths: {}, includeJsonExport: false,
      enabledCompetitorFields: [], primaryPersonLabel: 'helm' as const, subdivisionAxes: [],
      ...over,
    });
  }

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
    await db.insert(schema.organization).values({
      id: ctx.workspaceId, name: 'Position Club', slug: ctx.workspaceSlug, createdAt: new Date(),
    });
  });

  beforeEach(async () => {
    await db
      .update(schema.organization)
      .set({ metadata: null, logo: null })
      .where(eq(schema.organization.id, ctx.workspaceId));
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, ctx.workspaceId));
    await sql?.end();
  });

  test('is unset at first, and setting and clearing it round-trip', async () => {
    expect(await getWorkspacePosition(ctx)).toEqual({ position: null });
    await setWorkspacePosition(ctx, { position: HOWTH });
    expect(await getWorkspacePosition(ctx)).toEqual({ position: HOWTH });
    await setWorkspacePosition(ctx, { position: null });
    expect(await getWorkspacePosition(ctx)).toEqual({ position: null });
    const log = await db
      .select({ summary: schema.activityLog.summary })
      .from(schema.activityLog)
      .where(
        and(
          eq(schema.activityLog.workspaceId, ctx.workspaceId),
          eq(schema.activityLog.action, 'publish.position-updated'),
        ),
      );
    expect(log.map((l) => l.summary).sort()).toEqual([
      'Cleared the workspace’s venue position',
      'Set the workspace’s venue position',
    ]);
  });

  test('refuses a position that is not on the globe', async () => {
    await expect(setWorkspacePosition(ctx, { position: { lat: 153, lng: 0 } })).rejects.toThrow(ZodError);
  });

  test('is kept when the directory settings are saved, and the directory reads it', async () => {
    await setWorkspacePosition(ctx, { position: HOWTH });
    await setDirectorySettings(ctx, { listed: true, description: 'Racing' });
    const { workspaces } = await readDirectoryRows();
    expect(workspaces.find((w) => w.id === ctx.workspaceId)).toMatchObject({
      description: 'Racing',
      position: HOWTH,
    });
  });

  test('a new series copies it, and keeps its copy when it changes', async () => {
    const before = await newSeries();
    expect(before.venuePosition).toBeUndefined();

    await setWorkspacePosition(ctx, { position: HOWTH });
    const made = await newSeries();
    expect(made.venuePosition).toEqual(HOWTH);
    expect((await newSeries({ venuePosition: GALWAY })).venuePosition).toEqual(GALWAY);

    await setWorkspacePosition(ctx, { position: GALWAY });
    expect((await getSeries(ctx, made.id)).venuePosition).toEqual(HOWTH);
    expect((await getSeries(ctx, before.id)).venuePosition).toBeUndefined();
  });

  test('a series can clear the position it started with', async () => {
    await setWorkspacePosition(ctx, { position: HOWTH });
    const made = await newSeries();
    const { venuePosition: _, ...cleared } = made;
    await putSeries(ctx, made.id, cleared);
    expect((await getSeries(ctx, made.id)).venuePosition).toBeUndefined();
  });

  describe('choosing a built-in club logo', () => {
    const [first, second] = clubsWithPosition();

    test('brings the club’s position with it, and the next club’s after it', async () => {
      await setWorkspaceLogo(ctx, { logo: canonicalLogoUrl(first.file) });
      expect(await getWorkspacePosition(ctx)).toEqual({ position: first.position });
      await setWorkspaceLogo(ctx, { logo: canonicalLogoUrl(second.file) });
      expect(await getWorkspacePosition(ctx)).toEqual({ position: second.position });
    });

    test('leaves a position somebody set', async () => {
      await setWorkspacePosition(ctx, { position: { lat: 10, lng: 10 } });
      await setWorkspaceLogo(ctx, { logo: canonicalLogoUrl(first.file) });
      expect(await getWorkspacePosition(ctx)).toEqual({ position: { lat: 10, lng: 10 } });
    });

    test('any other logo changes nothing', async () => {
      await setWorkspaceLogo(ctx, { logo: 'https://example.com/logo.png' });
      expect(await getWorkspacePosition(ctx)).toEqual({ position: null });
    });
  });
});
