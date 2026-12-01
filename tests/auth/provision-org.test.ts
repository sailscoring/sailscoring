// @vitest-environment node

import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres, { type Sql } from 'postgres';

import * as schema from '@/lib/db/schema';
import {
  addMember,
  cancelInvitations,
  createOrg,
  declineRequest,
  deleteOrg,
  findPersonalWorkspace,
  fulfilRequest,
  listMembers,
  listOrgs,
  listOrgsWithFeature,
  listRequests,
  preCreateUser,
  removeMember,
  renameOrg,
  seedSamplesForOrg,
  seedSamplesForUser,
  setOrgFeature,
  setRole,
  summariseOrg,
} from '@/scripts/provision-org';
import { parseOrgMetadata } from '@/lib/features';

const DATABASE_URL = process.env.DATABASE_URL;
const skip = !DATABASE_URL;

describe.skipIf(skip)('provision-org operations', () => {
  let sql!: Sql;
  let db!: PostgresJsDatabase<typeof schema>;
  const cleanupUserIds: string[] = [];
  const cleanupOrgIds: string[] = [];

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!, { max: 1, prepare: false });
    db = drizzle(sql, { schema });
  });

  afterAll(async () => {
    for (const id of cleanupUserIds) {
      await db.delete(schema.user).where(eq(schema.user.id, id));
    }
    for (const id of cleanupOrgIds) {
      await db.delete(schema.organization).where(eq(schema.organization.id, id));
    }
    await sql?.end();
  });

  async function makeUser(email: string): Promise<string> {
    const id = `usr_${crypto.randomUUID().replace(/-/g, '')}`;
    cleanupUserIds.push(id);
    await db.insert(schema.user).values({
      id,
      name: email.split('@')[0],
      email: email.toLowerCase(),
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return id;
  }

  /** Create a user + an empty personal workspace (org with a `u-` slug, the
   *  user as owner) without seeding — mirrors the sign-up hook's rows as they
   *  were before sample seeding existed. */
  async function makePersonalWorkspace(email: string): Promise<{ userId: string; orgId: string }> {
    const userId = await makeUser(email);
    const orgId = `org_${crypto.randomUUID().replace(/-/g, '')}`;
    cleanupOrgIds.push(orgId);
    await db.insert(schema.organization).values({
      id: orgId,
      name: 'My Workspace',
      slug: `u-${userId.slice(0, 16)}`,
      createdAt: new Date(),
    });
    await db.insert(schema.member).values({
      id: `mem_${crypto.randomUUID().replace(/-/g, '')}`,
      organizationId: orgId,
      userId,
      role: 'owner',
      createdAt: new Date(),
    });
    return { userId, orgId };
  }

  test('seedSamplesForUser seeds an empty personal workspace, then skips on re-run', async () => {
    const stamp = Date.now();
    const email = `seed-${stamp}@sailscoring.test`;
    const { orgId } = await makePersonalWorkspace(email);

    const first = await seedSamplesForUser(db, { email });
    expect(first.seeded).toBe(true);
    expect(first.workspaceId).toBe(orgId);

    // Two sample series under a "Samples" category.
    const seeded = await db
      .select({ id: schema.series.id })
      .from(schema.series)
      .where(eq(schema.series.workspaceId, orgId));
    expect(seeded).toHaveLength(2);
    const cats = await db
      .select({ name: schema.categories.name })
      .from(schema.categories)
      .where(eq(schema.categories.workspaceId, orgId));
    expect(cats.map((c) => c.name)).toEqual(['Samples']);
    // "My Workspace" is no venue, so the samples keep their own.
    expect(await venuesIn(orgId)).toEqual(['Howth Yacht Club']);

    // Re-running is a no-op: the workspace now has series, so it's skipped
    // rather than seeded a second time.
    const second = await seedSamplesForUser(db, { email });
    expect(second.seeded).toBe(false);
    expect(second.existingSeries).toBe(2);
    const stillTwo = await db
      .select({ id: schema.series.id })
      .from(schema.series)
      .where(eq(schema.series.workspaceId, orgId));
    expect(stillTwo).toHaveLength(2);
  });

  test('seedSamplesForUser skips an already-populated workspace (preCreateUser seeds at creation)', async () => {
    const stamp = Date.now();
    const email = `seed-skip-${stamp}@sailscoring.test`;
    const result = await preCreateUser(db, { email, name: 'Seeded Already' });
    cleanupUserIds.push(result.userId);
    cleanupOrgIds.push(result.personalWorkspaceId);

    const outcome = await seedSamplesForUser(db, { email });
    expect(outcome.seeded).toBe(false);
    expect(outcome.existingSeries).toBeGreaterThan(0);
  });

  async function seriesIn(orgId: string): Promise<string[]> {
    const rows = await db
      .select({ name: schema.series.name })
      .from(schema.series)
      .where(eq(schema.series.workspaceId, orgId));
    return rows.map((r) => r.name).sort();
  }

  async function categoriesIn(orgId: string): Promise<string[]> {
    const rows = await db
      .select({ name: schema.categories.name })
      .from(schema.categories)
      .where(eq(schema.categories.workspaceId, orgId));
    return rows.map((r) => r.name);
  }

  async function venuesIn(orgId: string): Promise<string[]> {
    const rows = await db
      .select({ venue: schema.series.venue })
      .from(schema.series)
      .where(eq(schema.series.workspaceId, orgId));
    return [...new Set(rows.map((r) => r.venue))];
  }

  test('createOrg seeds the sample series only when asked', async () => {
    const stamp = Date.now();
    const seeded = await createOrg(db, { name: `Seeded Club ${stamp}`, seedSamples: true });
    cleanupOrgIds.push(seeded.id);
    expect(await seriesIn(seeded.id)).toHaveLength(2);
    expect(await categoriesIn(seeded.id)).toEqual(['Samples']);
    // The samples take the club's own name as their venue.
    expect(await venuesIn(seeded.id)).toEqual([`Seeded Club ${stamp}`]);

    const bare = await createOrg(db, { name: `Archive Club ${stamp}` });
    cleanupOrgIds.push(bare.id);
    expect(await seriesIn(bare.id)).toEqual([]);
  });

  test('createOrg puts the sample series and a feature demo in one Samples category', async () => {
    const org = await createOrg(db, {
      name: `Sub Club ${Date.now()}`,
      enabledFeatures: ['sub-series'],
      seedSamples: true,
    });
    cleanupOrgIds.push(org.id);
    expect(await seriesIn(org.id)).toHaveLength(3);
    expect(await categoriesIn(org.id)).toEqual(['Samples']);
    expect(await venuesIn(org.id)).toEqual([org.name]);
  });

  test('seedSamplesForOrg seeds an empty club workspace, then skips on re-run', async () => {
    const org = await createOrg(db, { name: `Backfill Club ${Date.now()}` });
    cleanupOrgIds.push(org.id);

    const first = await seedSamplesForOrg(db, { orgSlugOrId: org.slug });
    expect(first).toMatchObject({ seeded: true, org: { id: org.id } });
    expect(await seriesIn(org.id)).toHaveLength(2);

    const second = await seedSamplesForOrg(db, { orgSlugOrId: org.id });
    expect(second).toMatchObject({ seeded: false, existingSeries: 2 });
    expect(await seriesIn(org.id)).toHaveLength(2);

    await expect(seedSamplesForOrg(db, { orgSlugOrId: 'no-such-org' })).rejects.toThrow(
      /not found/,
    );
  });

  test('seedSamplesForUser rejects an unknown user', async () => {
    await expect(
      seedSamplesForUser(db, { email: 'nobody@nowhere.test' }),
    ).rejects.toThrow(/not found/);
  });

  test('seedSamplesForUser rejects a user with no personal workspace', async () => {
    const email = `no-ws-${Date.now()}@sailscoring.test`;
    await makeUser(email);
    await expect(
      seedSamplesForUser(db, { email }),
    ).rejects.toThrow(/no personal workspace/);
  });

  test('findPersonalWorkspace resolves by email and reports strays to clear', async () => {
    const stamp = Date.now();
    const owner = `solo-${stamp}@sailscoring.test`;
    const stray = `stray-${stamp}@sailscoring.test`;
    const { userId, orgId } = await makePersonalWorkspace(owner);
    await makeUser(stray);

    // The state the guard now prevents, reproduced directly: an extra member
    // and an unredeemed invitation on a personal workspace.
    await addMember(db, { orgSlugOrId: orgId, email: stray });
    await db.insert(schema.invitation).values({
      id: `inv_${crypto.randomUUID().replace(/-/g, '')}`,
      organizationId: orgId,
      email: `pending-${stamp}@sailscoring.test`,
      role: 'member',
      status: 'pending',
      expiresAt: new Date(Date.now() + 86_400_000),
      inviterId: userId,
    });

    const found = await findPersonalWorkspace(db, { email: owner });
    expect(found.org.id).toBe(orgId);
    expect(found.org.slug).toBe(`u-${userId.slice(0, 16)}`);
    expect(found.members.map((m) => m.email).sort()).toEqual([owner, stray].sort());
    expect(found.pendingInvitations.map((i) => i.email)).toEqual([
      `pending-${stamp}@sailscoring.test`,
    ]);

    // Clearing it out: remove the stray, cancel the invitation.
    await removeMember(db, { orgSlugOrId: found.org.slug, email: stray });
    const { cancelled } = await cancelInvitations(db, { orgSlugOrId: found.org.slug });
    expect(cancelled).toEqual([`pending-${stamp}@sailscoring.test`]);

    const after = await findPersonalWorkspace(db, { email: owner });
    expect(after.members.map((m) => m.email)).toEqual([owner]);
    expect(after.pendingInvitations).toEqual([]);

    // Cancelling again is a no-op rather than re-cancelling settled rows.
    expect((await cancelInvitations(db, { orgSlugOrId: found.org.slug })).cancelled).toEqual([]);
  });

  test('findPersonalWorkspace rejects an unknown user', async () => {
    await expect(
      findPersonalWorkspace(db, { email: 'nobody@nowhere.test' }),
    ).rejects.toThrow(/no user with email/);
  });

  test('createOrg + add/list/setRole/remove round-trip', async () => {
    const stamp = Date.now();
    const owner = `owner-${stamp}@sailscoring.test`;
    const second = `second-${stamp}@sailscoring.test`;
    await makeUser(owner);
    await makeUser(second);

    const org = await createOrg(db, { name: `Test Panel ${stamp}` });
    cleanupOrgIds.push(org.id);
    expect(org.slug).toContain('test-panel');

    await addMember(db, { orgSlugOrId: org.slug, email: owner, role: 'owner' });
    await addMember(db, { orgSlugOrId: org.slug, email: second });

    let listed = await listMembers(db, { orgSlugOrId: org.slug });
    expect(listed.members).toHaveLength(2);
    expect(listed.members.map((m) => m.email).sort()).toEqual([owner, second].sort());
    expect(listed.members.find((m) => m.email === second)?.role).toBe('member');

    await setRole(db, { orgSlugOrId: org.slug, email: second, role: 'admin' });
    listed = await listMembers(db, { orgSlugOrId: org.slug });
    expect(listed.members.find((m) => m.email === second)?.role).toBe('admin');

    const result = await removeMember(db, { orgSlugOrId: org.slug, email: second });
    expect(result.removed).toBe(true);
    listed = await listMembers(db, { orgSlugOrId: org.slug });
    expect(listed.members).toHaveLength(1);
  });

  test('setRole and removeMember refuse to take away the only owner unless forced', async () => {
    const stamp = Date.now();
    const only = `only-owner-${stamp}@sailscoring.test`;
    const other = `other-owner-${stamp}@sailscoring.test`;
    await makeUser(only);
    await makeUser(other);
    const org = await createOrg(db, { name: `Owner Guard ${stamp}` });
    cleanupOrgIds.push(org.id);
    await addMember(db, { orgSlugOrId: org.slug, email: only, role: 'owner' });
    await addMember(db, { orgSlugOrId: org.slug, email: other, role: 'admin' });

    await expect(
      setRole(db, { orgSlugOrId: org.slug, email: only, role: 'member' }),
    ).rejects.toThrow(/refusing to demote the only owner/);
    await expect(
      removeMember(db, { orgSlugOrId: org.slug, email: only }),
    ).rejects.toThrow(/refusing to remove the only owner/);
    // Owner to owner is a no-op, never a demotion.
    await setRole(db, { orgSlugOrId: org.slug, email: only, role: 'owner' });

    // With a second owner in place, stepping down is allowed.
    await setRole(db, { orgSlugOrId: org.slug, email: other, role: 'owner' });
    await setRole(db, { orgSlugOrId: org.slug, email: only, role: 'admin' });
    let listed = await listMembers(db, { orgSlugOrId: org.slug });
    expect(listed.members.find((m) => m.email === only)?.role).toBe('admin');

    // Now `other` is the only owner: refused again, unless forced.
    await expect(
      removeMember(db, { orgSlugOrId: org.slug, email: other }),
    ).rejects.toThrow(/only owner/);
    const forced = await removeMember(db, { orgSlugOrId: org.slug, email: other, force: true });
    expect(forced.removed).toBe(true);
    listed = await listMembers(db, { orgSlugOrId: org.slug });
    expect(listed.members.map((m) => m.role)).toEqual(['admin']);
  });

  test('createOrg rejects duplicate slug', async () => {
    const slug = `dup-${Date.now()}`;
    const a = await createOrg(db, { name: 'Alpha', slug });
    cleanupOrgIds.push(a.id);
    await expect(
      createOrg(db, { name: 'Beta', slug }),
    ).rejects.toThrow(/already exists/);
  });

  test('renameOrg changes the display name and leaves the slug alone', async () => {
    const slug = `rename-${Date.now()}`;
    const org = await createOrg(db, { name: 'IrishSailing', slug });
    cleanupOrgIds.push(org.id);

    const renamed = await renameOrg(db, { orgSlugOrId: slug, name: '  Irish Sailing  ' });
    expect(renamed).toMatchObject({
      id: org.id,
      slug,
      previousName: 'IrishSailing',
      name: 'Irish Sailing',
    });

    const [row] = await db
      .select({ name: schema.organization.name, slug: schema.organization.slug })
      .from(schema.organization)
      .where(eq(schema.organization.id, org.id));
    expect(row).toEqual({ name: 'Irish Sailing', slug });
  });

  test('renameOrg rejects an unknown org and an empty name', async () => {
    await expect(
      renameOrg(db, { orgSlugOrId: 'no-such-org', name: 'Whatever' }),
    ).rejects.toThrow(/not found/);

    const org = await createOrg(db, { name: `Blank ${Date.now()}` });
    cleanupOrgIds.push(org.id);
    await expect(renameOrg(db, { orgSlugOrId: org.id, name: '   ' })).rejects.toThrow(
      /required/,
    );
  });

  async function makeRequest(
    userId: string,
    email: string,
    requestedName: string,
  ): Promise<string> {
    const id = crypto.randomUUID();
    await db.insert(schema.orgRequest).values({
      id,
      userId,
      userEmail: email,
      requestedName,
      createdAt: new Date(),
    });
    return id;
  }

  test('fulfilRequest creates the workspace, adds the requester as owner, and marks it fulfilled', async () => {
    const stamp = Date.now();
    const email = `requester-${stamp}@sailscoring.test`;
    const userId = await makeUser(email);
    const requestId = await makeRequest(userId, email, `Requested Panel ${stamp}`);

    const pending = await listRequests(db);
    expect(pending.some((r) => r.id === requestId)).toBe(true);

    const { org } = await fulfilRequest(db, { requestId, slug: `req-${stamp}` });
    cleanupOrgIds.push(org.id);
    expect(org.name).toBe(`Requested Panel ${stamp}`);

    // A requested workspace gets the sample series by default.
    expect(await seriesIn(org.id)).toHaveLength(2);

    // Requester is the owner of the new workspace.
    const members = await listMembers(db, { orgSlugOrId: org.id });
    expect(members.members).toHaveLength(1);
    expect(members.members[0]).toMatchObject({ email, role: 'owner' });

    // Request is no longer pending, and points at the new org.
    const [row] = await db
      .select()
      .from(schema.orgRequest)
      .where(eq(schema.orgRequest.id, requestId));
    expect(row.status).toBe('fulfilled');
    expect(row.resolvedOrgId).toBe(org.id);
    expect(row.resolvedAt).not.toBeNull();

    // Already-resolved requests can't be fulfilled again.
    await expect(fulfilRequest(db, { requestId })).rejects.toThrow(/already fulfilled/);
  });

  test('createOrg --enable-feature, setOrgFeature toggle, and listOrgsWithFeature (#155)', async () => {
    const stamp = Date.now();
    // create-org with features set at birth
    const org = await createOrg(db, {
      name: `Featured ${stamp}`,
      slug: `feat-${stamp}`,
      enabledFeatures: ['echo', 'ftp-upload'],
    });
    cleanupOrgIds.push(org.id);

    async function featuresOf(orgId: string) {
      const [row] = await db
        .select({ metadata: schema.organization.metadata, slug: schema.organization.slug })
        .from(schema.organization)
        .where(eq(schema.organization.id, orgId));
      return parseOrgMetadata(row.metadata, row.slug).enabledFeatures.sort();
    }

    expect(await featuresOf(org.id)).toEqual(['echo', 'ftp-upload']);

    // enable-feature adds, idempotently
    await setOrgFeature(db, { orgSlugOrId: org.slug, feature: 'sailwave-import', enabled: true });
    await setOrgFeature(db, { orgSlugOrId: org.slug, feature: 'echo', enabled: true });
    expect(await featuresOf(org.id)).toEqual(['echo', 'ftp-upload', 'sailwave-import']);

    // disable-feature removes, idempotently
    const after = await setOrgFeature(db, { orgSlugOrId: org.slug, feature: 'echo', enabled: false });
    expect(after.enabledFeatures.sort()).toEqual(['ftp-upload', 'sailwave-import']);
    await setOrgFeature(db, { orgSlugOrId: org.slug, feature: 'echo', enabled: false });
    expect(await featuresOf(org.id)).toEqual(['ftp-upload', 'sailwave-import']);

    // list-feature audience query finds this org for ftp-upload, not echo
    const ftpOrgs = await listOrgsWithFeature(db, 'ftp-upload');
    expect(ftpOrgs.map((o) => o.id)).toContain(org.id);
    const echoOrgs = await listOrgsWithFeature(db, 'echo');
    expect(echoOrgs.map((o) => o.id)).not.toContain(org.id);
    expect(ftpOrgs.find((o) => o.id === org.id)?.owner).toBeUndefined();
  });

  test('listOrgsWithFeature names the owner of a personal workspace', async () => {
    const email = `list-owner-${Date.now()}@sailscoring.test`;
    const { orgId } = await makePersonalWorkspace(email);
    await setOrgFeature(db, { orgSlugOrId: orgId, feature: 'ftp-upload', enabled: true });

    const found = (await listOrgsWithFeature(db, 'ftp-upload')).find((o) => o.id === orgId);
    expect(found?.name).toBe('My Workspace');
    expect(found?.owner).toEqual({ name: email.split('@')[0], email });
  });

  test('listOrgs counts members and series, and hides personal workspaces without all', async () => {
    const stamp = Date.now();
    const club = await createOrg(db, {
      name: `Listed ${stamp}`,
      slug: `listed-${stamp}`,
      seedSamples: true,
    });
    cleanupOrgIds.push(club.id);
    const first = `listed-a-${stamp}@sailscoring.test`;
    const second = `listed-b-${stamp}@sailscoring.test`;
    await makeUser(first);
    await makeUser(second);
    await addMember(db, { orgSlugOrId: club.slug, email: first, role: 'owner' });
    await addMember(db, { orgSlugOrId: club.slug, email: second });
    const ownerEmail = `listed-personal-${stamp}@sailscoring.test`;
    const { orgId: personalId } = await makePersonalWorkspace(ownerEmail);

    const clubs = await listOrgs(db);
    const listed = clubs.find((o) => o.id === club.id);
    // The two sample series seeded at creation.
    expect(listed).toMatchObject({ name: `Listed ${stamp}`, slug: club.slug, members: 2, series: 2 });
    expect(listed?.owner).toBeUndefined();
    expect(clubs.map((o) => o.id)).not.toContain(personalId);

    const all = await listOrgs(db, { all: true });
    expect(all.find((o) => o.id === club.id)).toMatchObject({ members: 2, series: 2 });
    expect(all.find((o) => o.id === personalId)).toMatchObject({
      name: 'My Workspace',
      members: 1,
      series: 0,
      owner: { name: ownerEmail.split('@')[0], email: ownerEmail },
    });
  });

  test('disabling a default-on feature records an opt-out; enabling clears it (#155)', async () => {
    const stamp = Date.now();
    const org = await createOrg(db, {
      name: `Default-on ${stamp}`,
      slug: `defon-${stamp}`,
    });
    cleanupOrgIds.push(org.id);

    async function disabledOf(orgId: string) {
      const [row] = await db
        .select({ metadata: schema.organization.metadata })
        .from(schema.organization)
        .where(eq(schema.organization.id, orgId));
      return parseOrgMetadata(row.metadata, org.slug).disabledFeatures.sort();
    }

    // Opting out of irc-rating (default-on) records it in disabledFeatures.
    await setOrgFeature(db, { orgSlugOrId: org.slug, feature: 'irc-rating', enabled: false });
    expect(await disabledOf(org.id)).toEqual(['irc-rating']);

    // Re-enabling clears the opt-out.
    const after = await setOrgFeature(db, { orgSlugOrId: org.slug, feature: 'irc-rating', enabled: true });
    expect(after.enabledFeatures).toContain('irc-rating');
    expect(await disabledOf(org.id)).toEqual([]);
  });

  test('fulfilRequest skips the sample series when told to', async () => {
    const stamp = Date.now();
    const email = `requester-bare-${stamp}@sailscoring.test`;
    const userId = await makeUser(email);
    const requestId = await makeRequest(userId, email, `Bare Panel ${stamp}`);
    const { org } = await fulfilRequest(db, { requestId, seedSamples: false });
    cleanupOrgIds.push(org.id);
    expect(await seriesIn(org.id)).toEqual([]);
  });

  test('declineRequest marks a pending request declined', async () => {
    const stamp = Date.now();
    const email = `declined-${stamp}@sailscoring.test`;
    const userId = await makeUser(email);
    const requestId = await makeRequest(userId, email, `Doomed Panel ${stamp}`);

    await declineRequest(db, { requestId });
    const [row] = await db
      .select()
      .from(schema.orgRequest)
      .where(eq(schema.orgRequest.id, requestId));
    expect(row.status).toBe('declined');
  });

  test('addMember rejects unknown user with a helpful message', async () => {
    const org = await createOrg(db, { name: `Empty ${Date.now()}` });
    cleanupOrgIds.push(org.id);
    await expect(
      addMember(db, { orgSlugOrId: org.slug, email: 'nobody@nowhere.test' }),
    ).rejects.toThrow(/sign in once/);
  });

  test('addMember rejects duplicate membership', async () => {
    const stamp = Date.now();
    const email = `dup-mem-${stamp}@sailscoring.test`;
    await makeUser(email);
    const org = await createOrg(db, { name: `DupMem ${stamp}` });
    cleanupOrgIds.push(org.id);
    await addMember(db, { orgSlugOrId: org.slug, email });
    await expect(
      addMember(db, { orgSlugOrId: org.slug, email }),
    ).rejects.toThrow(/already a member/);
  });

  test('lookup by id works as well as by slug', async () => {
    const org = await createOrg(db, { name: `ById ${Date.now()}` });
    cleanupOrgIds.push(org.id);
    const listed = await listMembers(db, { orgSlugOrId: org.id });
    expect(listed.org.id).toBe(org.id);
  });

  test('preCreateUser creates user + personal workspace, can then be added to an org', async () => {
    const stamp = Date.now();
    const email = `pre-${stamp}@sailscoring.test`;
    const result = await preCreateUser(db, { email, name: 'Pre Created' });
    cleanupUserIds.push(result.userId);
    cleanupOrgIds.push(result.personalWorkspaceId);

    const [u] = await db
      .select({ id: schema.user.id, email: schema.user.email, name: schema.user.name, emailVerified: schema.user.emailVerified })
      .from(schema.user)
      .where(eq(schema.user.id, result.userId));
    expect(u.email).toBe(email);
    expect(u.name).toBe('Pre Created');
    expect(u.emailVerified).toBe(false);

    // Personal workspace exists with the same slug shape lib/auth.ts uses.
    const [ws] = await db
      .select({ id: schema.organization.id, slug: schema.organization.slug })
      .from(schema.organization)
      .where(eq(schema.organization.id, result.personalWorkspaceId));
    expect(ws.slug.startsWith('u-')).toBe(true);

    // Owner membership in the personal workspace.
    const personalMembers = await db
      .select({ role: schema.member.role })
      .from(schema.member)
      .where(eq(schema.member.organizationId, result.personalWorkspaceId));
    expect(personalMembers).toHaveLength(1);
    expect(personalMembers[0].role).toBe('owner');

    // The whole point: pre-created users can be added to a shared org.
    const org = await createOrg(db, { name: `PreOrg ${stamp}` });
    cleanupOrgIds.push(org.id);
    await addMember(db, { orgSlugOrId: org.slug, email });
    const listed = await listMembers(db, { orgSlugOrId: org.slug });
    expect(listed.members.map((m) => m.email)).toContain(email);
  });

  test('preCreateUser rejects duplicate email', async () => {
    const stamp = Date.now();
    const email = `dup-pre-${stamp}@sailscoring.test`;
    const result = await preCreateUser(db, { email, name: 'First' });
    cleanupUserIds.push(result.userId);
    cleanupOrgIds.push(result.personalWorkspaceId);
    await expect(
      preCreateUser(db, { email, name: 'Second' }),
    ).rejects.toThrow(/already exists/);
  });

  test('preCreateUser requires a non-empty name', async () => {
    const email = `noname-${Date.now()}@sailscoring.test`;
    await expect(
      preCreateUser(db, { email, name: '   ' }),
    ).rejects.toThrow(/name is required/);
  });

  test('summariseOrg counts members and cascades; deleteOrg removes the org and all of it', async () => {
    const stamp = Date.now();
    const owner = `del-owner-${stamp}@sailscoring.test`;
    await makeUser(owner);

    const org = await createOrg(db, { name: `Delete Me ${stamp}` });
    // Not pushing onto cleanupOrgIds — deleteOrg removes it for us.
    await addMember(db, { orgSlugOrId: org.slug, email: owner, role: 'owner' });

    const before = await summariseOrg(db, { orgSlugOrId: org.slug });
    expect(before.org.id).toBe(org.id);
    expect(before.members).toBe(1);
    expect(before.series).toBe(0);

    const removed = await deleteOrg(db, { orgSlugOrId: org.slug });
    expect(removed.id).toBe(org.id);

    // Org row is gone.
    const stillThere = await db
      .select({ id: schema.organization.id })
      .from(schema.organization)
      .where(eq(schema.organization.id, org.id));
    expect(stillThere).toHaveLength(0);

    // Membership cascaded.
    const orphanedMembers = await db
      .select({ id: schema.member.id })
      .from(schema.member)
      .where(eq(schema.member.organizationId, org.id));
    expect(orphanedMembers).toHaveLength(0);
  });

  test('summariseOrg rejects unknown org', async () => {
    await expect(
      summariseOrg(db, { orgSlugOrId: 'definitely-not-an-org' }),
    ).rejects.toThrow(/not found/);
  });

  test('deleteOrg rejects unknown org', async () => {
    await expect(
      deleteOrg(db, { orgSlugOrId: 'definitely-not-an-org' }),
    ).rejects.toThrow(/not found/);
  });

  test('preCreateUser normalises email to lowercase', async () => {
    const stamp = Date.now();
    const mixed = `Mixed-${stamp}@SailScoring.Test`;
    const result = await preCreateUser(db, { email: mixed, name: 'Mixed Case' });
    cleanupUserIds.push(result.userId);
    cleanupOrgIds.push(result.personalWorkspaceId);
    expect(result.email).toBe(mixed.toLowerCase());
    // addMember accepts any case; lookup is case-insensitive on the script side.
    const org = await createOrg(db, { name: `MixedOrg ${stamp}` });
    cleanupOrgIds.push(org.id);
    await addMember(db, { orgSlugOrId: org.slug, email: mixed });
    const listed = await listMembers(db, { orgSlugOrId: org.slug });
    expect(listed.members.map((m) => m.email)).toContain(mixed.toLowerCase());
  });
});
