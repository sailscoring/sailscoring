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
