import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { magicLink } from 'better-auth/plugins/magic-link';
import { organization } from 'better-auth/plugins/organization';
import { apiKey } from '@better-auth/api-key';
import { and, eq, ne } from 'drizzle-orm';

import { recordActivity } from '@/lib/activity-log';
import { endGrantAfterRevoke } from '@/lib/api-handlers/connected-apps';
import { sendInvitationEmail, sendMagicLinkEmail } from '@/lib/auth/email';
import { INVITATION_EXPIRES_IN_SECONDS } from '@/lib/auth/invitations';
import { membershipActivity } from '@/lib/auth/membership-activity';
import { ACCESS_TOKEN_PREFIX, oauthPlugins } from '@/lib/auth/oauth';
import { orgAccessControl, orgRoles } from '@/lib/auth/org-roles';
import { isPersonalWorkspaceSlug } from '@/lib/features';
import { getDb, type SailScoringDb } from '@/lib/db/client';
import * as authSchema from '@/lib/db/schema/auth';

const lazyDb = new Proxy({} as SailScoringDb, {
  get(_target, prop, receiver) {
    // The Drizzle adapter reads Drizzle's own `_` metadata as it is
    // constructed — that is, while this module is still being evaluated.
    // Serving it through `getDb()` would demand a connection string at
    // import time, which unit tests and `next build` don't have. The
    // adapter treats absent metadata as "no relations", and any query on
    // an unconfigured database fails on its own anyway.
    if (prop === '_' && !process.env.DATABASE_URL) {
      return undefined;
    }
    return Reflect.get(getDb(), prop, receiver);
  },
}) as SailScoringDb;

function trustedOrigins(): string[] {
  const origins: string[] = [];
  if (process.env.BETTER_AUTH_URL) {
    origins.push(process.env.BETTER_AUTH_URL);
  }
  if (process.env.VERCEL_URL) {
    origins.push(`https://${process.env.VERCEL_URL}`);
  }
  return origins;
}

/** Personal workspaces all share the same generic name — they belong to
 * exactly one user, who already sees their own email and name on
 * `/account`. The switcher therefore reads "My Workspace" no matter who
 * is signed in. Existing rows from before this rename keep whatever name
 * they were created with; the switcher renders that as-is. */
const PERSONAL_WORKSPACE_NAME = 'My Workspace';

/** Shown when an invite to a personal workspace is refused — the same text
 *  whether it's the inviter or the invitee who hits the guard. */
export const PERSONAL_WORKSPACE_INVITE_MESSAGE =
  'Personal workspaces are for one scorer only. Request a club or class ' +
  'workspace from your account page to score alongside other people.';

function randomId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
}

export const auth = betterAuth({
  appName: 'Sail Scoring',
  baseURL: process.env.BETTER_AUTH_URL,
  trustedOrigins: trustedOrigins(),
  // The organization plugin's own update and delete routes are closed. Its
  // default owner and admin roles may call them, and the update body takes
  // `slug` and `metadata` wholesale. That would let a club owner move every
  // published `/p` URL, switch on operator-managed features, or delete the
  // workspace outside the operator's path. None of those changes reaches the
  // public cache purge, either. Each change the app allows has its own route
  // (`/api/v1/workspace`, the feature toggle, `provision-org`).
  disabledPaths: ['/organization/update', '/organization/delete'],
  database: drizzleAdapter(lazyDb, {
    provider: 'pg',
    schema: authSchema,
  }),
  // Sign-up = first magic-link verify, so the magic-link send endpoint is
  // the only realistic reputation-burn surface. Tighten it to 5 sends /
  // 600s per IP (set on the magicLink plugin below) and back the limiter
  // with Postgres so the cap holds across Vercel function instances. The
  // Playwright server-mode suite signs in many fresh users in parallel
  // from one localhost IP and would trip any limit — opt out via the env
  // var, set by `playwright.config.ts` only in server-mode CI.
  rateLimit:
    process.env.E2E_DISABLE_RATE_LIMIT === '1'
      ? { enabled: false }
      : {
          enabled: true,
          storage: 'database',
          customRules: {
            // The magicLink plugin applies its single `rateLimit` option to
            // both of its endpoints, so the send cap silently became a
            // verify cap too. That is backwards: sending is what burns sender
            // reputation, while verifying only ever redeems a token this
            // server already issued. It also punished the exact user it
            // shouldn't — old sign-in emails are dead links, so working
            // through an inbox spends the verify budget on links that were
            // never going to work, and the one good link is refused at the
            // end of it. A shared club IP hits the same wall with five
            // scorers signing in on race night.
            //
            // Custom rules are resolved after plugin rules, so this wins.
            // Verify keeps a ceiling — nothing here should be unbounded —
            // just one no real person reaches.
            '/magic-link/verify': { window: 600, max: 60 },
          },
        },
  emailAndPassword: {
    enabled: false,
  },
  // Better Auth's default session lifetime is 7 days, which is exactly the
  // wrong length for this app: club racing is a weekly rhythm, and a scorer
  // who uses a given machine one evening a week sits right on the boundary.
  // Worse, the lifetime is per browser — the laptop taken to the club only on
  // race night is the one always found lapsed. One beta user came back to a
  // machine after a 60-day gap and was bounced mid-task. 90 days clears a
  // between-series gap with room to spare. The window slides on use
  // (`updateAge`), so an active scorer never re-authenticates at all and only
  // genuine absence expires a session.
  //
  // The session cookie's Max-Age follows `expiresIn`, so browser and server
  // lapse together with no separate cookie config.
  session: {
    expiresIn: 60 * 60 * 24 * 90,
    // Better Auth's default, set explicitly: a session older than a day is
    // slid forward to a fresh 90 days on its next use.
    updateAge: 60 * 60 * 24,
    // `cookieCache` is deliberately absent, so every request resolves the
    // session against Postgres. Measured before deciding: the drizzle adapter
    // reads the session row and the user row as two sequential queries, and
    // require-workspace.ts then reads memberships — so the cache would take
    // the pre-handler chain from three round-trips to one, about 40-50% of a
    // page load's queries, worth ~35ms per request against a cross-region
    // database. What it costs is a window in which a deleted session row keeps
    // working (the stranding #181 exists to prevent) and in which the
    // organization plugin's own endpoints read the null activeOrganizationId a
    // fresh sign-up caches. Not worth it at that price; see #385 for the
    // measurements and for what a real fix would need. Anything that writes
    // the session row outside `getSession` must still go through
    // `setActiveWorkspace` / `refreshSessionCache` in lib/auth-client.ts,
    // which is what makes turning this on possible at all.
  },
  // Membership changes go through the organization plugin's endpoints, which
  // write nothing to the workspace activity log on their own. The plugin's
  // own hooks know the member acted on but not who acted, so the log is
  // written here, after the fact, where the session (the actor) and the
  // endpoint's return value (what changed) are both to hand. A failure
  // anywhere in here must never fail the membership change itself.
  //
  // An app revoking its last refresh token disconnects it, as the account
  // page's Disconnect does; see endGrantAfterRevoke. That mustn't fail the
  // revoke either.
  hooks: {
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/oauth2/revoke') {
        const token: unknown = ctx.body?.token;
        if (typeof token !== 'string') return;
        try {
          await endGrantAfterRevoke(token);
        } catch (err) {
          console.error('ending the grant after a revoke failed (non-fatal):', err);
        }
        return;
      }
      if (!ctx.path.startsWith('/organization/')) return;
      try {
        // The endpoint's session middleware hands the session to the handler,
        // not to this context; read it off the request cookie ourselves.
        const actor = (await getSessionFromCtx(ctx))?.user;
        if (!actor) return;
        const entry = await membershipActivity({
          path: ctx.path,
          actor: { id: actor.id, name: actor.name, email: actor.email },
          returned: ctx.context.returned,
          lookupUser: async (userId) => {
            const [row] = await getDb()
              .select({ id: authSchema.user.id, name: authSchema.user.name, email: authSchema.user.email })
              .from(authSchema.user)
              .where(eq(authSchema.user.id, userId))
              .limit(1);
            return row ?? null;
          },
        });
        if (!entry) return;
        await recordActivity(
          { workspaceId: entry.workspaceId, userId: actor.id },
          { action: entry.action, seriesId: null, summary: entry.summary, metadata: entry.metadata },
        );
      } catch (err) {
        console.error('membership activity failed (non-fatal):', err);
      }
    }),
  },
  plugins: [
    magicLink({
      sendMagicLink: async ({ email, url }) => {
        const db = getDb();
        const [existing] = await db
          .select({ id: authSchema.user.id })
          .from(authSchema.user)
          .where(eq(authSchema.user.email, email.toLowerCase()))
          .limit(1);
        await sendMagicLinkEmail({ to: email, url, isNewUser: !existing });
      },
      rateLimit: { window: 600, max: 5 },
      // The default 5-minute expiry loses the race against real-world
      // email latency (greylisting, slow relays) — links were arriving
      // already dead. Tokens are single-use and sends are rate-limited,
      // so a longer window costs little. Keep the sign-in form, help
      // page, and email copy in sync with this value.
      expiresIn: 30 * 60,
    }),
    organization({
      // Registers the app's role set — notably `scorer` — so the plugin's
      // invite / update-role endpoints accept it. App-level permissions are
      // enforced separately; see lib/auth/org-roles.ts.
      ac: orgAccessControl,
      roles: orgRoles,
      // Org creation is admin-approved out-of-band (Phase 10 #153, iteration 3):
      // users request a workspace and the project owner provisions it. The
      // plugin's self-serve create endpoint stays closed; personal workspaces
      // are still created directly in the sign-up hook below, not via the
      // plugin endpoint, so this flag doesn't affect them.
      allowUserToCreateOrganization: false,
      // Re-inviting an address with a pending invite supersedes the old one
      // rather than stacking duplicates.
      cancelPendingInvitationsOnReInvite: true,
      // The plugin's 48-hour default is too short for club volunteers, who
      // may not open the email until the weekend.
      invitationExpiresIn: INVITATION_EXPIRES_IN_SECONDS,
      // Personal workspaces are single-user by design; collaboration belongs
      // to club workspaces, whose creation is admin-approved. Without this
      // guard a user is `owner` of their own personal workspace and the
      // plugin ACL lets them invite freely — which routes around the approval
      // step that gates who runs club and class racing on the service.
      // Accept is blocked as well as create, so any invitation issued before
      // this guard existed can't still be redeemed.
      organizationHooks: {
        beforeCreateInvitation: async ({ organization }) => {
          if (isPersonalWorkspaceSlug(organization.slug)) {
            throw new APIError('FORBIDDEN', {
              message: PERSONAL_WORKSPACE_INVITE_MESSAGE,
            });
          }
        },
        // The plugin's re-invite cancel above only finds invitations that
        // haven't expired, so re-inviting someone whose link ran out would
        // leave the expired row listed beside the new one. Supersede every
        // other pending row for the address, expired or not.
        afterCreateInvitation: async ({ invitation }) => {
          await getDb()
            .update(authSchema.invitation)
            .set({ status: 'canceled' })
            .where(
              and(
                eq(authSchema.invitation.organizationId, invitation.organizationId),
                eq(authSchema.invitation.email, invitation.email.toLowerCase()),
                eq(authSchema.invitation.status, 'pending'),
                ne(authSchema.invitation.id, invitation.id),
              ),
            );
        },
        beforeAcceptInvitation: async ({ organization }) => {
          if (isPersonalWorkspaceSlug(organization.slug)) {
            throw new APIError('FORBIDDEN', {
              message: PERSONAL_WORKSPACE_INVITE_MESSAGE,
            });
          }
        },
      },
      sendInvitationEmail: async (data) => {
        const base =
          process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL || '';
        const inviterUser = data.inviter.user;
        await sendInvitationEmail({
          to: data.email,
          organizationName: data.organization.name,
          inviterLabel: inviterUser.name?.trim() || inviterUser.email,
          role: data.role,
          acceptUrl: `${base}/accept-invitation/${data.id}`,
        });
      },
    }),
    // Non-browser API access (ADR-009). The CLI and any API client present
    // the key as `Authorization: Bearer <key>` for public-API familiarity;
    // the plugin otherwise defaults to the `x-api-key` header. A request
    // carrying a valid key gets a synthesized session (no
    // `activeOrganizationId`); `lib/auth/require-workspace.ts` resolves the
    // target workspace from the `x-sailscoring-workspace` header or the key's
    // default-workspace metadata.
    apiKey({
      // Per-key rate limit. The plugin's built-in default is a punishing 10
      // requests / 24h — fine for a stray browser key, fatal for the bulk
      // import the CLI exists for. Set a sane self-service default here
      // (stored per-key at creation); admin/CLI keys are minted with a far
      // higher ceiling via `provision-token --admin`, which writes its own
      // limit onto the key row and overrides this. The window is short so a
      // tripped key recovers in a minute rather than a day.
      rateLimit: { enabled: true, maxRequests: 60, timeWindow: 60_000 },
      // Resolve a key into a session on every request (off by default), so
      // `auth.api.getSession` recognises a Bearer key and require-workspace.ts
      // gets a session for it.
      enableSessionForAPIKeys: true,
      // Keys carry a `defaultWorkspace` in metadata (also off by default);
      // require-workspace.ts reads it.
      enableMetadata: true,
      customAPIKeyGetter: (ctx) => {
        const header = ctx.headers?.get('authorization') ?? null;
        if (!header) return null;
        const match = /^Bearer\s+(.+)$/i.exec(header);
        if (!match) return null;
        const token = match[1].trim();
        // An OAuth access token (ADR-016) is not a key; the route wrappers
        // resolve it themselves.
        return token.startsWith(ACCESS_TOKEN_PREFIX) ? null : token;
      },
    }),
    ...oauthPlugins(),
  ],
  databaseHooks: {
    user: {
      create: {
        async after(user) {
          // Auto-create a personal workspace on sign-up. The organization
          // plugin doesn't expose an autoCreate option today, and calling
          // auth.api.createOrganization from inside this hook fails the
          // plugin's session check (UNAUTHORIZED on ctx.request without
          // a session). Insert the organization + owner member rows
          // directly. activeOrganizationId is intentionally not set
          // here — Better Auth queues create.after past the
          // surrounding transaction, so the session row would already
          // be committed by the time we run. /account derives the
          // workspace from member rows for now; a real switch-workspace
          // flow lands in Phase 4.
          const db = getDb();
          const orgId = randomId('org');
          const memberId = randomId('mem');
          const now = new Date();
          await db.insert(authSchema.organization).values({
            id: orgId,
            name: PERSONAL_WORKSPACE_NAME,
            slug: `u-${user.id.slice(0, 16)}`,
            createdAt: now,
          });
          await db.insert(authSchema.member).values({
            id: memberId,
            organizationId: orgId,
            userId: user.id,
            role: 'owner',
            createdAt: now,
          });
          // Seed the new personal workspace with the two synthetic sample
          // series so the first sign-in lands on a populated list. Awaited so
          // the data is present when the user reaches the series list, but
          // best-effort: a seeding failure logs and leaves an empty workspace
          // rather than failing sign-up. Dynamically imported to keep the
          // Drizzle/fs seed graph out of the auth module's eager load. The e2e
          // suite opts out so it can assert an empty baseline on fresh sign-in.
          if (process.env.E2E_DISABLE_SAMPLE_SEED !== '1') {
            try {
              const { seedSampleSeries } = await import('@/lib/sample-series/seed');
              await seedSampleSeries(orgId);
            } catch (err) {
              console.error('[sample-series] seeding failed for workspace', orgId, err);
            }
          }
        },
      },
    },
  },
});

export type Auth = typeof auth;
