/**
 * Workspace-invitation rules shared by the server (Better Auth config, the
 * accept page) and the client (the Members card). No server-only imports.
 */

/** How long an invitation link works. The invite email states it. */
export const INVITATION_LIFETIME_DAYS = 7;

export const INVITATION_EXPIRES_IN_SECONDS = INVITATION_LIFETIME_DAYS * 24 * 60 * 60;

/**
 * Better Auth leaves an expired invitation's status as `pending` — expiry is
 * only ever checked against `expiresAt` — so "pending" alone doesn't say
 * whether the link still works.
 */
export function isInvitationExpired(
  expiresAt: Date | string,
  now: Date = new Date(),
): boolean {
  return new Date(expiresAt).getTime() <= now.getTime();
}

/**
 * An address shown to whoever holds an invitation link while signed in as
 * someone else: enough to recognise as one's own, not the whole address.
 * `dominic@example.com` → `d•••@example.com`.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '•••';
  return `${email[0]}•••${email.slice(at)}`;
}

export interface InvitationRecord {
  email: string;
  status: string;
  expiresAt: Date | string;
}

/**
 * What the accept page should say about an invitation, most useful first: a
 * link that can no longer be accepted by anyone says so before any mention of
 * the account, since signing in as someone else wouldn't help.
 *
 * `superseded` is a cancelled invitation with a newer one pending for the
 * same address — a resend, so the invitee should look for the later email.
 */
export type InvitationVerdict =
  | 'not-found'
  | 'accepted'
  | 'declined'
  | 'superseded'
  | 'cancelled'
  | 'expired'
  | 'wrong-account'
  | 'open';

export function classifyInvitation(
  invitation: InvitationRecord | null,
  signedInEmail: string,
  opts: { hasNewerPending?: boolean; now?: Date } = {},
): InvitationVerdict {
  if (!invitation) return 'not-found';
  switch (invitation.status) {
    case 'accepted':
      return 'accepted';
    case 'rejected':
      return 'declined';
    case 'canceled':
      return opts.hasNewerPending ? 'superseded' : 'cancelled';
    case 'pending':
      break;
    default:
      return 'not-found';
  }
  if (isInvitationExpired(invitation.expiresAt, opts.now)) return 'expired';
  if (invitation.email.toLowerCase() !== signedInEmail.toLowerCase()) return 'wrong-account';
  return 'open';
}
