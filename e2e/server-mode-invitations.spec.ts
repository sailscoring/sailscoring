/**
 * Invitations + member management on a shared workspace (#153, Phase 10).
 *
 * The Phase 10 exit criterion for self-serve membership: an owner invites a
 * co-scorer by email from the Members card, the invitee accepts via the
 * /accept-invitation page, and the owner can then change their role — all
 * without the provision-org CLI.
 *
 * Base Playwright (two contexts = two sessions); both pages are clean paths,
 * so console errors are guarded manually.
 */
import { test, expect, type Page } from '@playwright/test';

import {
  addMemberByEmail,
  createOrgWorkspace,
  expireInvitation,
  latestInvitationId,
  setActiveWorkspace,
  signInFreshUser,
} from './helpers';

test.describe('workspace invitations', () => {
  test('owner invites a co-scorer, who accepts and is then promoted', async ({
    browser,
  }) => {
    const ctxAlice = await browser.newContext();
    const ctxBob = await browser.newContext();
    const alice: Page = await ctxAlice.newPage();
    const bob: Page = await ctxBob.newPage();

    const errors: string[] = [];
    for (const [who, pg] of [
      ['alice', alice],
      ['bob', bob],
    ] as const) {
      pg.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
      pg.on('console', (m) => {
        if (m.type() === 'error') errors.push(`${who}: ${m.text()}`);
      });
    }

    try {
      const stamp = Date.now();
      const emailAlice = await signInFreshUser(alice, `inv-alice-${stamp}`);
      const emailBob = await signInFreshUser(bob, `inv-bob-${stamp}`);

      // Alice owns a shared org workspace (provisioned out-of-band, as today).
      const orgName = `Invite Panel ${stamp}`;
      const org = await createOrgWorkspace(orgName);
      await addMemberByEmail(org.id, emailAlice, 'owner');
      await setActiveWorkspace(alice, org.id);

      // Alice invites Bob from the Members card.
      await alice.goto('/workspace');
      await expect(alice.getByTestId('members-list')).toContainText(emailAlice);
      await alice.getByLabel('Invite a co-scorer by email').fill(emailBob);
      await alice.getByRole('button', { name: 'Invite', exact: true }).click();
      await expect(alice.getByTestId('pending-invitations')).toContainText(emailBob);

      // Bob opens the invitation link and accepts.
      const invitationId = await latestInvitationId(emailBob);
      await bob.goto(`/accept-invitation/${invitationId}`);
      await expect(bob.getByTestId('accept-invitation')).toContainText(orgName);
      await bob.getByTestId('accept-invitation-accept').click();
      await bob.waitForURL(/\/$/);

      // Bob is now in the org: his switcher shows it, and it's his active one.
      await expect(bob.getByTestId('workspace-switcher')).toContainText(orgName);

      // Opening the link again says it has been used, rather than offering it.
      await bob.goto(`/accept-invitation/${invitationId}`);
      await expect(bob.getByTestId('invitation-unavailable')).toHaveAttribute(
        'data-reason',
        'accepted',
      );

      // Alice's roster now lists Bob; the pending invitation is gone.
      await alice.goto('/workspace');
      await expect(alice.getByTestId('members-list')).toContainText(emailBob);
      await expect(alice.getByTestId('pending-invitations')).toHaveCount(0);

      // Alice promotes Bob to admin via the role select.
      await alice.getByTestId(`member-role-${emailBob}`).click();
      await alice.getByRole('option', { name: 'admin' }).click();
      await expect(alice.getByTestId(`member-role-${emailBob}`)).toContainText('admin');

      // Every step is on the workspace Activity tab: the invitation (Alice),
      // the acceptance (Bob, in his own name), and the promotion (Alice,
      // naming Bob). A fresh user has no display name yet, so Bob's label is
      // his email.
      const bobName = emailBob;
      await alice.goto('/workspace/activity');
      const feed = alice.getByTestId('workspace-activity');
      await expect(feed.locator('[data-action="member.invited"]')).toContainText(
        `Invited ${emailBob} as member`,
      );
      await expect(feed.locator('[data-action="member.joined"]')).toContainText(
        `${bobName} accepted an invitation and joined as member`,
      );
      await expect(feed.locator('[data-action="member.role-changed"]')).toContainText(
        `Changed ${bobName}’s role to admin`,
      );
    } finally {
      await ctxAlice.close();
      await ctxBob.close();
      if (errors.length > 0) {
        throw new Error(`unexpected console/page errors:\n${errors.join('\n')}`);
      }
    }
  });

  test('an expired invitation is marked on the card and Resend replaces it', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });

    try {
      const stamp = Date.now();
      const emailOwner = await signInFreshUser(page, `inv-exp-owner-${stamp}`);
      const emailInvitee = `inv-exp-invitee-${stamp}@example.test`;
      const org = await createOrgWorkspace(`Expiry Panel ${stamp}`);
      await addMemberByEmail(org.id, emailOwner, 'owner');
      await setActiveWorkspace(page, org.id);

      await page.goto('/workspace');
      await page.getByLabel('Invite a co-scorer by email').fill(emailInvitee);
      await page.getByRole('button', { name: 'Invite', exact: true }).click();
      const row = page.getByTestId(`invitation-${emailInvitee}`);
      await expect(row).toContainText('invited as member');
      await expect(row).not.toHaveAttribute('data-expired');

      const firstId = await latestInvitationId(emailInvitee);
      await expireInvitation(firstId);
      await page.reload();
      await expect(row).toHaveAttribute('data-expired', 'true');
      await expect(row).toContainText('expired');

      // Resend issues a fresh link and the expired one leaves the list.
      await row.getByRole('button', { name: 'Resend' }).click();
      await expect(row).not.toHaveAttribute('data-expired');
      await expect(row).toHaveCount(1);
      expect(await latestInvitationId(emailInvitee)).not.toBe(firstId);
    } finally {
      if (errors.length > 0) {
        throw new Error(`unexpected console/page errors:\n${errors.join('\n')}`);
      }
    }
  });

  test('an invitation opened from the wrong account says so and offers to switch', async ({
    browser,
  }) => {
    const ctxOwner = await browser.newContext();
    const ctxInvitee = await browser.newContext();
    const owner: Page = await ctxOwner.newPage();
    const invitee: Page = await ctxInvitee.newPage();

    const errors: string[] = [];
    for (const [who, pg] of [
      ['owner', owner],
      ['invitee', invitee],
    ] as const) {
      pg.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
      pg.on('console', (m) => {
        if (m.type() === 'error') errors.push(`${who}: ${m.text()}`);
      });
    }

    try {
      const stamp = Date.now();
      const emailOwner = await signInFreshUser(owner, `inv-wrong-owner-${stamp}`);
      const emailInvitee = await signInFreshUser(invitee, `inv-wrong-invitee-${stamp}`);
      const orgName = `Wrong Account Panel ${stamp}`;
      const org = await createOrgWorkspace(orgName);
      await addMemberByEmail(org.id, emailOwner, 'owner');
      await setActiveWorkspace(owner, org.id);

      await owner.goto('/workspace');
      await owner.getByLabel('Invite a co-scorer by email').fill(emailInvitee);
      await owner.getByRole('button', { name: 'Invite', exact: true }).click();
      await expect(owner.getByTestId(`invitation-${emailInvitee}`)).toBeVisible();
      const invitationId = await latestInvitationId(emailInvitee);

      // The owner opens the link themselves, as someone inviting their own
      // second address would: the page names both accounts.
      await owner.goto(`/accept-invitation/${invitationId}`);
      const card = owner.getByTestId('invitation-unavailable');
      await expect(card).toHaveAttribute('data-reason', 'wrong-account');
      await expect(card).toContainText(orgName);
      await expect(card).toContainText(emailOwner);
      await expect(card).toContainText(`${emailInvitee[0]}•••@`);
      await expect(card).not.toContainText(emailInvitee);

      // Sign out and continue goes to sign-in, coming back to the invitation.
      await owner.getByTestId('invitation-sign-out').click();
      await owner.waitForURL(/\/sign-in\?/);
      expect(new URL(owner.url()).searchParams.get('callbackURL')).toBe(
        `/accept-invitation/${invitationId}`,
      );

      // Once the link runs out, the invitee is told so and who to ask.
      await expireInvitation(invitationId);
      await invitee.goto(`/accept-invitation/${invitationId}`);
      const expired = invitee.getByTestId('invitation-unavailable');
      await expect(expired).toHaveAttribute('data-reason', 'expired');
      await expect(expired).toContainText(emailOwner);
    } finally {
      await ctxOwner.close();
      await ctxInvitee.close();
      if (errors.length > 0) {
        throw new Error(`unexpected console/page errors:\n${errors.join('\n')}`);
      }
    }
  });

  test('a personal workspace has no members UI and refuses invitations', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });

    try {
      const stamp = Date.now();
      // A fresh user's active workspace is their personal one.
      await signInFreshUser(page, `inv-solo-${stamp}`);

      // Membership isn't a concept on a personal workspace: the whole card is
      // absent, not just the invite form. Anchor on a card that does render so
      // we're asserting against a settled page, not an unrendered one.
      await page.goto('/workspace');
      await expect(page.getByRole('heading', { name: /Workspace settings/ })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Members' })).toHaveCount(0);
      await expect(page.getByTestId('members-list')).toHaveCount(0);
      await expect(page.getByLabel('Invite a co-scorer by email')).toHaveCount(0);

      // The guard is server-side, not just a hidden form: calling the
      // endpoint directly is refused too.
      const res = await page.request.post('/api/auth/organization/invite-member', {
        // Better Auth rejects an origin-less request before it reaches the
        // route, so send the one the browser would.
        headers: { origin: new URL(page.url()).origin },
        data: { email: `someone-else-${stamp}@example.test`, role: 'member' },
      });
      expect(res.status()).toBe(403);
      expect(await res.text()).toContain('Personal workspaces are for one scorer only');
    } finally {
      if (errors.length > 0) {
        throw new Error(`unexpected console/page errors:\n${errors.join('\n')}`);
      }
    }
  });
});
