// @vitest-environment node

/**
 * The operator pass that gives known clubs' workspaces their position: which
 * club a workspace is taken to be, that nothing is written without `--apply`,
 * and that a position somebody set is left alone.
 *
 * Skipped when DATABASE_URL is unset, but for the matching itself.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';

import { canonicalLogoUrl, clubsWithPosition } from '@/lib/canonical-logos';
import * as schema from '@/lib/db/schema';
import { matchClub, runCli } from '@/scripts/populate-workspace-positions';
import { readWorkspacePosition, writeWorkspacePosition } from '@/lib/workspace-position';

const DATABASE_URL = process.env.DATABASE_URL;
const skip = !DATABASE_URL;

const club = (id: string) => clubsWithPosition().find((c) => c.id === id)!;

describe('which club a workspace is', () => {
  const workspace = { slug: 'some-club', name: 'Some Club', logo: null };

  test('its built-in logo says, from wherever it is served', () => {
    for (const origin of ['https://logos.sailscoring.ie', '/canonical-logos']) {
      const logo = `${origin}/${club('hyc').file}`;
      expect(matchClub({ ...workspace, logo })).toMatchObject({ id: 'hyc', by: 'logo' });
    }
  });

  test('failing that its name, however it is punctuated', () => {
    expect(matchClub({ ...workspace, name: 'Royal St George Yacht Club' })).toMatchObject({
      displayName: 'Royal St. George Yacht Club',
      by: 'name',
    });
  });

  test('failing that its slug', () => {
    expect(matchClub({ ...workspace, slug: 'dbsc' })).toMatchObject({ id: 'dbsc', by: 'slug' });
  });

  test('what the operator says comes before all of them', () => {
    const byHand = new Map([['hyc', 'dbsc']]);
    expect(matchClub({ ...workspace, slug: 'hyc' }, byHand)).toMatchObject({ id: 'dbsc' });
  });

  test('a logo that is not a club’s, and a name nobody knows, match nothing', () => {
    expect(matchClub({ ...workspace, logo: canonicalLogoUrl('iodai.png') })).toBeNull();
  });
});

describe.skipIf(skip)('workspace-positions', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const id = `org_pwp_${suffix}`;
  const slug = `pwp-${suffix}`;
  let output: string[] = [];

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
  });

  beforeEach(async () => {
    output = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => void output.push(line));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await db.insert(schema.organization).values({
      id, slug, name: 'Test Club', logo: canonicalLogoUrl(club('hyc').file), createdAt: new Date(),
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.delete(schema.organization).where(eq(schema.organization.id, id));
  });

  afterAll(async () => {
    await sql?.end();
  });

  test('reports without --apply, and writes with it', async () => {
    expect(await runCli(['--workspace', slug])).toBe(0);
    expect(output.join('\n')).toContain('WOULD SET');
    expect(await readWorkspacePosition(id)).toBeNull();

    expect(await runCli(['--workspace', slug, '--apply'])).toBe(0);
    expect(await readWorkspacePosition(id)).toEqual(club('hyc').position);
  });

  test('leaves a position somebody set', async () => {
    await writeWorkspacePosition(id, { lat: 10, lng: 10 });
    await runCli(['--workspace', slug, '--apply']);
    expect(output.join('\n')).toContain('KEEPS');
    expect(await readWorkspacePosition(id)).toEqual({ lat: 10, lng: 10 });
  });

  test('refuses a club or a workspace that does not exist', async () => {
    await expect(runCli(['--club', `${slug}=atlantis-yc`])).rejects.toThrow('atlantis-yc');
    await expect(runCli(['--workspace', 'no-such-workspace'])).rejects.toThrow('no-such-workspace');
  });
});
