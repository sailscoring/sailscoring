import 'server-only';

import { and, eq, gt } from 'drizzle-orm';

import { getDb } from '@/lib/db/client';
import { invitation, organization, user } from '@/lib/db/schema/auth';

export interface InvitationDetails {
  id: string;
  email: string;
  status: string;
  expiresAt: Date;
  organizationName: string;
  inviterLabel: string;
  /** Whether a later invitation to the same address in the same workspace is still pending. */
  hasNewerPending: boolean;
}

/**
 * An invitation as the accept page needs it, read whatever its state. Better
 * Auth's `getInvitation` only answers for a pending, unexpired invitation
 * addressed to the signed-in user, and its refusals don't say which of those
 * failed.
 */
export async function readInvitation(id: string): Promise<InvitationDetails | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: invitation.id,
      email: invitation.email,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      createdAt: invitation.createdAt,
      organizationId: invitation.organizationId,
      organizationName: organization.name,
      inviterName: user.name,
      inviterEmail: user.email,
    })
    .from(invitation)
    .innerJoin(organization, eq(organization.id, invitation.organizationId))
    .innerJoin(user, eq(user.id, invitation.inviterId))
    .where(eq(invitation.id, id))
    .limit(1);
  if (!row) return null;

  let hasNewerPending = false;
  if (row.status === 'canceled') {
    const [newer] = await db
      .select({ id: invitation.id })
      .from(invitation)
      .where(
        and(
          eq(invitation.organizationId, row.organizationId),
          eq(invitation.email, row.email),
          eq(invitation.status, 'pending'),
          gt(invitation.createdAt, row.createdAt),
        ),
      )
      .limit(1);
    hasNewerPending = Boolean(newer);
  }

  return {
    id: row.id,
    email: row.email,
    status: row.status,
    expiresAt: row.expiresAt,
    organizationName: row.organizationName,
    inviterLabel: row.inviterName?.trim() || row.inviterEmail,
    hasNewerPending,
  };
}
