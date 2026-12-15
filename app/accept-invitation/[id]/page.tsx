import { headers } from 'next/headers';
import Link from 'next/link';

import { auth } from '@/lib/auth';
import { classifyInvitation, maskEmail, type InvitationVerdict } from '@/lib/auth/invitations';
import { readInvitation, type InvitationDetails } from '@/lib/auth/read-invitation';
import { getOptionalSession } from '@/lib/auth/require-session';
import { Button } from '@/components/ui/button';

import { AcceptInvitationActions, SignOutAndContinue } from './accept-actions';

export const dynamic = 'force-dynamic';

/**
 * Workspace invitation landing page (#153). Server-rendered: it reads the
 * session and (when signed in) the invitation server-side, matching how the
 * rest of the app resolves session state. When the invitation can't be
 * accepted here, the page says why and what to do about it. The accept/decline
 * actions are a thin client island, since they call the Better Auth org
 * client and then switch the active workspace.
 */
export default async function AcceptInvitationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getOptionalSession();

  if (!session) {
    const callbackURL = `/accept-invitation/${id}`;
    return (
      <section className="max-w-sm mx-auto mt-8 bg-card border rounded-lg p-6">
        <h1 className="text-2xl font-semibold mb-1">Workspace invitation</h1>
        <p className="text-sm text-muted-foreground mb-6">
          You’ve been invited to a shared scoring workspace on Sail Scoring.
          Sign in with the email address the invite was sent to, then you can
          accept it.
        </p>
        <Button asChild>
          <Link href={`/sign-in?callbackURL=${encodeURIComponent(callbackURL)}`}>
            Sign in to continue
          </Link>
        </Button>
      </section>
    );
  }

  const details = await readInvitation(id);
  const verdict = classifyInvitation(details, session.user.email, {
    hasNewerPending: details?.hasNewerPending,
  });

  let invitation: {
    organizationId: string;
    organizationName: string;
    role: string;
    inviterEmail: string;
  } | null = null;
  if (verdict === 'open') {
    try {
      const data = await auth.api.getInvitation({
        headers: await headers(),
        query: { id },
      });
      invitation = {
        organizationId: data.organizationId,
        organizationName: data.organizationName,
        role: data.role ?? 'member',
        inviterEmail: data.inviterEmail,
      };
    } catch {
      // A refusal the checks above don't cover (an unverified email, say).
      invitation = null;
    }
  }

  if (!invitation) {
    return (
      <InvitationUnavailable
        verdict={verdict}
        invitationId={id}
        details={details}
        signedInEmail={session.user.email}
      />
    );
  }

  return (
    <section className="max-w-sm" data-testid="accept-invitation">
      <h1 className="text-2xl font-semibold mb-1">
        Join {invitation.organizationName}
      </h1>
      <p className="text-sm text-muted-foreground mb-6">
        {invitation.inviterEmail} invited you to join{' '}
        <strong className="text-foreground">{invitation.organizationName}</strong>{' '}
        as <strong className="text-foreground">{invitation.role}</strong>. You’ll
        see and edit every series in this workspace alongside the other scorers.
      </p>
      <AcceptInvitationActions
        invitationId={id}
        organizationId={invitation.organizationId}
      />
    </section>
  );
}

function InvitationUnavailable({
  verdict,
  invitationId,
  details,
  signedInEmail,
}: {
  verdict: InvitationVerdict;
  invitationId: string;
  details: InvitationDetails | null;
  signedInEmail: string;
}) {
  const org = details ? <strong className="text-foreground">{details.organizationName}</strong> : null;
  const inviter = details?.inviterLabel;
  let heading = 'Invitation';
  let message: React.ReactNode;
  switch (verdict) {
    case 'wrong-account':
      heading = 'This invitation is for a different account';
      message = (
        <>
          This invitation to join {org} was sent to{' '}
          <strong className="text-foreground">{maskEmail(details!.email)}</strong>, but
          you’re signed in as{' '}
          <strong className="text-foreground">{signedInEmail}</strong>. Sign out, then
          sign in with the address the invitation was sent to.
        </>
      );
      break;
    case 'expired':
      heading = 'This invitation has expired';
      message = (
        <>
          The link in this invitation to join {org} has run out. Ask {inviter} to
          resend it from the Members card in the workspace settings.
        </>
      );
      break;
    case 'superseded':
      heading = 'There is a newer invitation';
      message = (
        <>
          {inviter} has sent a newer invitation to join {org}, which replaces this
          one. Open the link in the most recent invitation email.
        </>
      );
      break;
    case 'cancelled':
      heading = 'This invitation was cancelled';
      message = (
        <>
          This invitation to join {org} was cancelled. To join, ask {inviter} to
          invite you again.
        </>
      );
      break;
    case 'declined':
      heading = 'This invitation was declined';
      message = (
        <>
          This invitation to join {org} was declined. To join, ask {inviter} to
          invite you again.
        </>
      );
      break;
    case 'accepted':
      heading = 'This invitation has already been accepted';
      message = (
        <>
          If you accepted it, {org} is in the workspace menu in the header.
        </>
      );
      break;
    case 'not-found':
      message = (
        <>
          There’s no invitation at this link. Check that you opened the whole
          link from the invitation email.
        </>
      );
      break;
    default:
      // Addressed to this account and still live, yet refused (an
      // unverified email, or a race with an accept in another tab).
      message = (
        <>
          This invitation can’t be accepted right now. Try opening the link
          again; if it still doesn’t work, ask {inviter} to resend it.
        </>
      );
  }

  return (
    <section
      className="max-w-sm mx-auto mt-8 bg-card border rounded-lg p-6"
      data-testid="invitation-unavailable"
      data-reason={verdict}
    >
      <h1 className="text-2xl font-semibold mb-1">{heading}</h1>
      <p className="text-sm text-muted-foreground mb-6">{message}</p>
      <div className="flex flex-wrap gap-2">
        {verdict === 'wrong-account' && (
          <SignOutAndContinue invitationId={invitationId} />
        )}
        <Button asChild variant="outline">
          <Link href="/">Go to your workspaces</Link>
        </Button>
      </div>
    </section>
  );
}
