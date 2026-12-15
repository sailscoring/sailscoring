// @vitest-environment node

/**
 * Workspace invitations as the Better Auth config shapes them: links last
 * INVITATION_LIFETIME_DAYS, and re-inviting an address supersedes its
 * earlier invitation even once that one has expired — the plugin's own
 * re-invite cancel skips expired rows, which would otherwise stay listed on
 * the Members card forever.
 *
 * Skipped when DATABASE_URL is unset; CI provides it.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { and, eq } from 'drizzle-orm';

import {
  classifyInvitation,
  INVITATION_EXPIRES_IN_SECONDS,
  isInvitationExpired,
  maskEmail,
} from '@/lib/auth/invitations';
import { getDb } from '@/lib/db/client';
import * as schema from '@/lib/db/schema';
import { removeUser, request, signInFreshUser, type SignedInUser } from './oauth-helpers';

const DATABASE_URL = process.env.DATABASE_URL;

describe('isInvitationExpired', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  test('a link with time left has not expired', () => {
    expect(isInvitationExpired('2026-12-15T12:00:01Z', now)).toBe(false);
  });
  test('a link at or past its expiry has', () => {
    expect(isInvitationExpired(new Date('2026-12-15T12:00:00Z'), now)).toBe(true);
    expect(isInvitationExpired('2026-12-14T00:00:00Z', now)).toBe(true);
  });
});

describe('maskEmail', () => {
  test('keeps the first character and the domain', () => {
    expect(maskEmail('dominic.daly@example.com')).toBe('d•••@example.com');
  });
  test('masks an address with no local part entirely', () => {
    expect(maskEmail('@example.com')).toBe('•••');
    expect(maskEmail('not-an-address')).toBe('•••');
  });
});

describe('classifyInvitation', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  const live = { email: 'invitee@example.com', status: 'pending', expiresAt: '2026-12-20T00:00:00Z' };

  test('a live invitation for the signed-in address is open, whatever the case', () => {
    expect(classifyInvitation(live, 'Invitee@Example.com', { now })).toBe('open');
  });
  test('a live invitation for another address is the wrong account', () => {
    expect(classifyInvitation(live, 'owner@example.com', { now })).toBe('wrong-account');
  });
  test('expiry is reported before the account, since switching would not help', () => {
    const expired = { ...live, expiresAt: '2026-12-14T00:00:00Z' };
    expect(classifyInvitation(expired, 'owner@example.com', { now })).toBe('expired');
    expect(classifyInvitation(expired, live.email, { now })).toBe('expired');
  });
  test('finished invitations say how they finished', () => {
    expect(classifyInvitation({ ...live, status: 'accepted' }, live.email, { now })).toBe('accepted');
    expect(classifyInvitation({ ...live, status: 'rejected' }, live.email, { now })).toBe('declined');
    expect(classifyInvitation({ ...live, status: 'canceled' }, live.email, { now })).toBe('cancelled');
    expect(
      classifyInvitation({ ...live, status: 'canceled' }, live.email, { now, hasNewerPending: true }),
    ).toBe('superseded');
  });
  test('a missing invitation is not found', () => {
    expect(classifyInvitation(null, live.email, { now })).toBe('not-found');
  });
});

describe.skipIf(!DATABASE_URL)('workspace invitation lifetime and re-invites', () => {
  let owner!: SignedInUser;
  const workspaceId = `org_invtest_${Date.now()}`;

  beforeAll(async () => {
    owner = await signInFreshUser('invitations');
    const db = getDb();
    await db.insert(schema.organization).values({
      id: workspaceId,
      name: 'Invitation Test Club',
      slug: `invitation-test-${Date.now()}`,
      createdAt: new Date(),
    });
    await db.insert(schema.member).values({
      id: `mem_${workspaceId}`,
      organizationId: workspaceId,
      userId: owner.userId,
      role: 'owner',
      createdAt: new Date(),
    });
  });

  afterAll(async () => {
    await getDb().delete(schema.organization).where(eq(schema.organization.id, workspaceId));
    if (owner) await removeUser(owner);
  });

  async function invite(email: string): Promise<{ id: string; expiresAt: string }> {
    const res = await request(owner, '/api/auth/organization/invite-member', {
      json: { email, role: 'member', organizationId: workspaceId },
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { id: string; expiresAt: string };
  }

  async function invitationsFor(email: string) {
    return getDb()
      .select({ id: schema.invitation.id, status: schema.invitation.status })
      .from(schema.invitation)
      .where(
        and(
          eq(schema.invitation.organizationId, workspaceId),
          eq(schema.invitation.email, email),
        ),
      );
  }

  test('an invitation link lasts the configured lifetime', async () => {
    const before = Date.now();
    const created = await invite(`lifetime-${Date.now()}@sailscoring.test`);
    const lifetimeMs = new Date(created.expiresAt).getTime() - before;
    expect(lifetimeMs).toBeGreaterThan((INVITATION_EXPIRES_IN_SECONDS - 60) * 1000);
    expect(lifetimeMs).toBeLessThanOrEqual((INVITATION_EXPIRES_IN_SECONDS + 60) * 1000);
  });

  test('re-inviting supersedes an invitation that has expired', async () => {
    const email = `reinvite-${Date.now()}@sailscoring.test`;
    const first = await invite(email);
    await getDb()
      .update(schema.invitation)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.invitation.id, first.id));

    const second = await invite(email);

    const rows = await invitationsFor(email);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === first.id)?.status).toBe('canceled');
    expect(rows.find((r) => r.id === second.id)?.status).toBe('pending');
  });

  test('re-inviting supersedes an invitation that is still live', async () => {
    const email = `resend-${Date.now()}@sailscoring.test`;
    const first = await invite(email);
    const second = await invite(email);
    const rows = await invitationsFor(email);
    expect(rows.find((r) => r.id === first.id)?.status).toBe('canceled');
    expect(rows.find((r) => r.id === second.id)?.status).toBe('pending');
  });
});
