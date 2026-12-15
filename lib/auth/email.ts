import { promises as fs } from 'node:fs';
import { escapeHtmlAttr as escapeHtml } from '../html';
import path from 'node:path';
import { INVITATION_LIFETIME_DAYS } from './invitations';

const FROM_DEFAULT = 'Sail Scoring <noreply@sailscoring.ie>';
const REPLY_TO = 'mark@hyc.ie';
// Hosted in the app's public/ — email clients can't render the SVG logo.
const LOGO_URL = 'https://app.sailscoring.ie/email-logo.png';

const NEW_USER_NOTE_TEXT = `

A note before you dive in: Sail Scoring is generally available to clubs and class associations in Ireland, and you're welcome to trial it anywhere using your personal workspace. Feedback to mark@hyc.ie is always appreciated — and if you'd like to bring your club or class on board, just say so.`;

const NEW_USER_NOTE_HTML = `
<p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#64748b;">
  A note before you dive in: Sail Scoring is generally available to clubs and
  class associations in Ireland, and you're welcome to trial it anywhere using
  your personal workspace.
</p>
<p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#64748b;">
  Feedback to <a href="mailto:mark@hyc.ie" style="color:#475569;">mark@hyc.ie</a>
  is always appreciated — and if you'd like to bring your club or class on
  board, just say so.
</p>`;

export function renderMagicLinkText(args: { to: string; url: string; isNewUser: boolean }): string {
  return `Hi,

You asked to sign in to Sail Scoring as ${args.to}. Open this link in the same browser you used to request it to finish signing in:

${args.url}

This link is single-use and expires in 30 minutes. If you didn't request it, you can safely ignore this email — no one can sign in to your account without the link above.${args.isNewUser ? NEW_USER_NOTE_TEXT : ''}

— Sail Scoring
mark@hyc.ie
`;
}

export function renderMagicLinkHtml(args: { to: string; url: string; isNewUser: boolean }): string {
  const toSafe = escapeHtml(args.to);
  const urlSafe = escapeHtml(args.url);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Sign in to Sail Scoring</title>
</head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#ffffff;border-radius:8px;padding:32px;border-top:3px solid #fb3a3b;">
          <tr>
            <td>
              <img src="${LOGO_URL}" alt="Sail Scoring" width="180" style="display:block;border:0;outline:none;text-decoration:none;margin:0 0 24px;">
              <p style="margin:0 0 16px;font-size:16px;line-height:1.6;">Hi,</p>
              <p style="margin:0 0 24px;font-size:16px;line-height:1.6;">You asked to sign in to Sail Scoring as <strong>${toSafe}</strong>. Use the button below to finish signing in — open it in the same browser you used to request the link.</p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px;">
                <tr>
                  <td style="border-radius:6px;background:#073358;">
                    <a href="${urlSafe}" style="display:inline-block;padding:12px 24px;font-size:16px;color:#ffffff;text-decoration:none;font-weight:500;border-radius:6px;">Sign in to Sail Scoring</a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#475569;">Or copy and paste this link into your browser:</p>
              <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#475569;word-break:break-all;"><a href="${urlSafe}" style="color:#475569;">${urlSafe}</a></p>
              <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#475569;">This link is single-use and expires in 30 minutes. If you didn't request it, you can safely ignore this email — no one can sign in to your account without the link above.</p>
              ${args.isNewUser ? NEW_USER_NOTE_HTML : ''}
              <hr style="margin:24px 0 16px;border:none;border-top:1px solid #e2e8f0;">
              <p style="margin:0;font-size:13px;line-height:1.5;color:#94a3b8;">Sail Scoring · <a href="mailto:mark@hyc.ie" style="color:#475569;">mark@hyc.ie</a></p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function renderInvitationText(args: {
  organizationName: string;
  inviterLabel: string;
  role: string;
  acceptUrl: string;
}): string {
  return `Hi,

${args.inviterLabel} has invited you to join the "${args.organizationName}" workspace on Sail Scoring as ${args.role}.

Open this link to accept (sign in with this email address if you're prompted):

${args.acceptUrl}

The link works for ${INVITATION_LIFETIME_DAYS} days. If it runs out, ask ${args.inviterLabel} to send a new one.

A workspace is shared scoring space: everyone in it sees the same series, can enter results together, and shows up in the activity log. If you weren't expecting this, you can ignore the invitation — nothing happens until you accept.

— Sail Scoring
mark@hyc.ie
`;
}

export function renderInvitationHtml(args: {
  organizationName: string;
  inviterLabel: string;
  role: string;
  acceptUrl: string;
}): string {
  const orgSafe = escapeHtml(args.organizationName);
  const inviterSafe = escapeHtml(args.inviterLabel);
  const roleSafe = escapeHtml(args.role);
  const urlSafe = escapeHtml(args.acceptUrl);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>You've been invited to a Sail Scoring workspace</title>
</head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#ffffff;border-radius:8px;padding:32px;border-top:3px solid #fb3a3b;">
          <tr>
            <td>
              <img src="${LOGO_URL}" alt="Sail Scoring" width="180" style="display:block;border:0;outline:none;text-decoration:none;margin:0 0 24px;">
              <p style="margin:0 0 16px;font-size:16px;line-height:1.6;">Hi,</p>
              <p style="margin:0 0 24px;font-size:16px;line-height:1.6;"><strong>${inviterSafe}</strong> has invited you to join the <strong>${orgSafe}</strong> workspace on Sail Scoring as <strong>${roleSafe}</strong>.</p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px;">
                <tr>
                  <td style="border-radius:6px;background:#073358;">
                    <a href="${urlSafe}" style="display:inline-block;padding:12px 24px;font-size:16px;color:#ffffff;text-decoration:none;font-weight:500;border-radius:6px;">Accept invitation</a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#475569;">Or copy and paste this link into your browser:</p>
              <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#475569;word-break:break-all;"><a href="${urlSafe}" style="color:#475569;">${urlSafe}</a></p>
              <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#475569;">The link works for ${INVITATION_LIFETIME_DAYS} days. If it runs out, ask ${inviterSafe} to send a new one.</p>
              <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#475569;">A workspace is a shared scoring space: everyone in it sees the same series, enters results together, and shows up in the activity log. Sign in with this email address if you're prompted. If you weren't expecting this, you can safely ignore it — nothing happens until you accept.</p>
              <hr style="margin:24px 0 16px;border:none;border-top:1px solid #e2e8f0;">
              <p style="margin:0;font-size:13px;line-height:1.5;color:#94a3b8;">Sail Scoring · <a href="mailto:mark@hyc.ie" style="color:#475569;">mark@hyc.ie</a></p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Send a workspace invitation email via Resend in production; in dev/CI
 * (no RESEND_API_KEY, or a `.test` address) log to the console. e2e tests
 * read the invitation straight from the DB (see `latestInvitationId` in
 * `e2e/helpers.ts`) rather than scraping email.
 */
export async function sendInvitationEmail(args: {
  to: string;
  organizationName: string;
  inviterLabel: string;
  role: string;
  acceptUrl: string;
}): Promise<void> {
  const { to } = args;
  const from = process.env.RESEND_FROM || FROM_DEFAULT;
  const isTestAddress = /\.test$/i.test(to);

  if (isTestAddress || !process.env.RESEND_API_KEY) {
    console.log(`[invitation] to=${to} org="${args.organizationName}" url=${args.acceptUrl}`);
    return;
  }

  const { Resend } = await import('resend');
  const resend = new Resend(process.env.RESEND_API_KEY);
  await resend.emails.send({
    from,
    to,
    replyTo: REPLY_TO,
    subject: `You're invited to ${args.organizationName} on Sail Scoring`,
    text: renderInvitationText(args),
    html: renderInvitationHtml(args),
  });
}

/**
 * Notify the project owner of a self-service org-creation request (#153).
 * Plain text — it's an internal admin ping, not a user-facing email. Reply-to
 * is the requester so the owner can answer directly. In dev/CI (no
 * RESEND_API_KEY) or when `to` uses the RFC 6761 `.test` TLD, log to the
 * console instead of sending — the request is recorded in the DB regardless,
 * and `provision-org list-requests` surfaces it. The `.test` guard mirrors
 * `sendMagicLinkEmail`/`sendFeedbackEmail` and stops e2e runs (which point
 * FEEDBACK_TO at `feedback@sailscoring.test`) from firing real, undeliverable
 * sends that bounce and erode the sending domain's reputation.
 */
export async function sendOrgRequestEmail(args: {
  to: string;
  requesterEmail: string;
  requestedName: string;
  note?: string | null;
}): Promise<void> {
  const from = process.env.RESEND_FROM || FROM_DEFAULT;
  const isTestAddress = /\.test$/i.test(args.to);
  const text = `${args.requesterEmail} has requested a shared Sail Scoring workspace named "${args.requestedName}".${
    args.note ? `\n\nNote from the requester:\n${args.note}` : ''
  }

Fulfil it from the production database with the provision-org CLI:
  list-requests        (find the request id)
  fulfil-request <id>  (creates the workspace + adds them as owner)

— Sail Scoring`;

  if (isTestAddress || !process.env.RESEND_API_KEY) {
    console.log(`[org-request] from=${args.requesterEmail} name="${args.requestedName}"`);
    return;
  }
  const { Resend } = await import('resend');
  const resend = new Resend(process.env.RESEND_API_KEY);
  await resend.emails.send({
    from,
    to: args.to,
    replyTo: args.requesterEmail,
    subject: `Workspace request: ${args.requestedName}`,
    text,
  });
}

/**
 * Send a magic-link email via Resend in production. In dev/CI when
 * RESEND_API_KEY is unset, log to the console *and* append to
 * `tests/.magic-links.log` so e2e tests can read the most recent link
 * without needing to scrape stdout.
 */
export async function sendMagicLinkEmail(args: {
  to: string;
  url: string;
  isNewUser?: boolean;
}): Promise<void> {
  const { to, url, isNewUser = false } = args;
  const from = process.env.RESEND_FROM || FROM_DEFAULT;

  // RFC 6761 reserves the `.test` TLD for testing; route every such
  // address through the file logger so the @auth Playwright suite
  // works the same locally (where RESEND_API_KEY may be set from
  // `vercel env pull`) and in CI (where it isn't). This also catches
  // the case where Resend is configured but unavailable.
  const isTestAddress = /\.test$/i.test(to);

  if (isTestAddress || !process.env.RESEND_API_KEY) {
    console.log(`[magic-link] to=${to} url=${url}`);
    try {
      const file = path.join(process.cwd(), 'tests', '.magic-links.log');
      await fs.mkdir(path.dirname(file), { recursive: true });
      const line = `${new Date().toISOString()}\t${to}\t${url}\n`;
      await fs.appendFile(file, line, 'utf8');
    } catch {
      // best-effort; do not fail sign-in if the log file cannot be written
    }
    return;
  }

  const { Resend } = await import('resend');
  const resend = new Resend(process.env.RESEND_API_KEY);
  await resend.emails.send({
    from,
    to,
    replyTo: REPLY_TO,
    subject: 'Sign in to Sail Scoring',
    text: renderMagicLinkText({ to, url, isNewUser }),
    html: renderMagicLinkHtml({ to, url, isNewUser }),
  });
}
