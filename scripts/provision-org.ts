/**
 * ADR-008 Phase 7 — manual workspace (organization) administration.
 *
 * Phase 10 (#153) added an in-app Members card (invite by email, role
 * changes, removal) on Workspace settings, so day-to-day membership no
 * longer needs this CLI. It remains the privileged/admin path for
 * provisioning the organization itself (create-org) — self-service org
 * creation is request-and-approve (see iteration 3) — and as the
 * out-of-process fallback for bulk or break-glass member operations.
 *
 * Operations write directly to the Better Auth Drizzle tables. The
 * organization plugin's HTTP endpoints all require a session (see
 * `node_modules/better-auth/dist/plugins/organization/routes/*`), which
 * makes them awkward for an out-of-process admin script. The
 * personal-workspace creation in `lib/auth.ts:76-92` already takes the
 * direct-write approach for the same reason — keep the two paths
 * symmetrical.
 *
 * Usage (production: against the production DATABASE_URL):
 *   pnpm tsx scripts/provision-org.ts create-org "Howth Yacht Club" --slug hyc
 *   pnpm tsx scripts/provision-org.ts rename-org hyc "Howth Yacht Club"
 *   pnpm tsx scripts/provision-org.ts list-orgs
 *   pnpm tsx scripts/provision-org.ts pre-create-user alice@example.com --name "Alice Adams"
 *   pnpm tsx scripts/provision-org.ts add-member hyc alice@example.com --role owner
 *   pnpm tsx scripts/provision-org.ts add-member hyc bob@example.com
 *   pnpm tsx scripts/provision-org.ts list-members hyc
 *   pnpm tsx scripts/provision-org.ts set-role hyc bob@example.com admin
 *   pnpm tsx scripts/provision-org.ts remove-member hyc bob@example.com
 *   pnpm tsx scripts/provision-org.ts delete-org hyc --force
 *   pnpm tsx scripts/provision-org.ts support find alice@example.com
 *   pnpm tsx scripts/provision-org.ts support join hyc mark@example.com --reason "standings query"
 *   pnpm tsx scripts/provision-org.ts support list
 *   pnpm tsx scripts/provision-org.ts support leave hyc mark@example.com
 *
 * `add-member` looks members up by email, so they must exist as users
 * first. Either get them to sign in once (the magic-link flow creates the
 * user row and a personal workspace), or seed them ahead of time with
 * `pre-create-user`. Pre-created rows match what the sign-up hook in
 * lib/auth.ts produces, so when the user later requests a magic link
 * Better Auth recognises the email and signs them straight in.
 */

import { and, eq, inArray, like, notLike, or, sql } from 'drizzle-orm';

import { getDb, getDbClient, type SailScoringDb } from '@/lib/db/client';
import { invitation, member, organization, orgRequest, user } from '@/lib/db/schema/auth';
import { competitors, fleets, races, series } from '@/lib/db/schema/series';
import {
  ALL_FEATURE_KEYS,
  FEATURES,
  applyFeatureToggle,
  isFeatureKey,
  isPersonalWorkspaceSlug,
  parseOrgMetadata,
  serializeOrgMetadata,
  type FeatureDef,
  type FeatureKey,
} from '@/lib/features';
import { seedFeatureSample, seedSampleSeries } from '@/lib/sample-series/seed';
import {
  DEFAULT_SUPPORT_HOURS,
  expectedSupportEnd,
  findWorkspacesForEmail,
  formatUtcTime,
  joinAsSupport,
  leaveSupport,
  listSupportGrants,
  SUPPORT_SWEEP_HOURS_UTC,
  type SupportGrantRow,
} from '@/lib/support-grants';

import { ROLE_PERMISSIONS, type WorkspaceRole } from '@/lib/auth/permissions';
import { printPublicCacheReminder } from '@/scripts/public-cache-reminder';

export type Role = WorkspaceRole;

/**
 * Parse a comma-separated `--enable-feature` value into validated feature
 * keys. The single-value arg parser means repeated `--enable-feature` flags
 * collapse, so multiple features are given as `--enable-feature a,b`.
 */
function parseFeatureList(raw: string | undefined): FeatureKey[] {
  if (!raw || raw === 'true') return [];
  const keys = raw
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  const unknown = keys.filter((k) => !isFeatureKey(k));
  if (unknown.length > 0) {
    throw new Error(
      `unknown feature(s): ${unknown.join(', ')} — valid keys: ${ALL_FEATURE_KEYS.join(', ')}`,
    );
  }
  return keys as FeatureKey[];
}

// The app's role table is the single source of truth — provisioning must
// never lag it (it did: scorer and archivist were unassignable here).
const ROLES = Object.keys(ROLE_PERMISSIONS) as Role[];

function isRole(value: string): value is Role {
  return (ROLES as string[]).includes(value);
}

function randomId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
}

function defaultSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

async function findOrgBySlugOrId(
  db: SailScoringDb,
  slugOrId: string,
): Promise<{ id: string; name: string; slug: string } | null> {
  const [row] = await db
    .select({ id: organization.id, name: organization.name, slug: organization.slug })
    .from(organization)
    .where(or(eq(organization.slug, slugOrId), eq(organization.id, slugOrId)))
    .limit(1);
  return row ?? null;
}

async function findUserByEmail(
  db: SailScoringDb,
  email: string,
): Promise<{ id: string; email: string; name: string } | null> {
  const [row] = await db
    .select({ id: user.id, email: user.email, name: user.name })
    .from(user)
    .where(eq(user.email, email.toLowerCase()))
    .limit(1);
  return row ?? null;
}

/**
 * Personal-workspace name used by the sign-up hook in `lib/auth.ts`.
 * Duplicated here on purpose — keeping the constant private to auth.ts
 * avoids accidentally importing the full Better Auth bundle into this
 * CLI; the workspace switcher already renders existing rows as-is, so
 * the two values just need to stay in sync by inspection.
 */
const PERSONAL_WORKSPACE_NAME = 'My Workspace';

export async function preCreateUser(
  db: SailScoringDb,
  args: { email: string; name: string },
): Promise<{ userId: string; email: string; name: string; personalWorkspaceId: string }> {
  const email = args.email.trim().toLowerCase();
  const name = args.name.trim();
  if (!email) throw new Error('email is required');
  if (!name) throw new Error('name is required');

  const existing = await findUserByEmail(db, email);
  if (existing) {
    throw new Error(`user "${email}" already exists (id: ${existing.id})`);
  }

  // Mirror lib/auth.ts databaseHooks.user.create.after — we are taking
  // the same direct-write path the sign-up hook takes, so a later
  // magic-link sign-in finds the user row by email and proceeds without
  // creating a duplicate. emailVerified stays false; Better Auth flips
  // it on first successful magic-link sign-in.
  const userId = randomId('usr');
  const orgId = randomId('org');
  const memberId = randomId('mem');
  const now = new Date();

  await db.insert(user).values({
    id: userId,
    name,
    email,
    emailVerified: false,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(organization).values({
    id: orgId,
    name: PERSONAL_WORKSPACE_NAME,
    slug: `u-${userId.slice(0, 16)}`,
    createdAt: now,
  });
  await db.insert(member).values({
    id: memberId,
    organizationId: orgId,
    userId,
    role: 'owner',
    createdAt: now,
  });
  // Mirror the sign-up hook: seed the new personal workspace with the sample
  // series. Best-effort — a seeding failure shouldn't abort user provisioning.
  try {
    await seedSampleSeries(orgId, db);
  } catch (err) {
    console.error(`[sample-series] seeding failed for ${email}'s workspace:`, err);
  }
  return { userId, email, name, personalWorkspaceId: orgId };
}

/**
 * Backfill the sample series into an existing user's personal workspace —
 * for accounts created before the sign-up hook started seeding (lib/auth.ts).
 * The personal-workspace org row exists as soon as the user row does (sign-up
 * or `pre-create-user`), so this works whether or not the user has ever
 * signed in.
 *
 * Guarded on "any series present": `seedSampleSeries` always inserts a fresh
 * Samples category + two series, so re-running it would duplicate them. We
 * skip any workspace that already holds series — that covers both newer
 * accounts already seeded at sign-up and anyone who's started real scoring.
 */
export async function seedSamplesForUser(
  db: SailScoringDb,
  args: { email: string },
): Promise<{ email: string; workspaceId: string; seeded: boolean; existingSeries: number }> {
  const u = await findUserByEmail(db, args.email);
  if (!u) throw new Error(`user "${args.email}" not found`);

  // Personal workspace = the org the user owns whose slug is the
  // auto-generated `u-<userId-prefix>` (see the sign-up hook in lib/auth.ts
  // and preCreateUser above). Club workspaces get human slugs, so the
  // `u-%` filter distinguishes the personal one even for multi-org users.
  const [ws] = await db
    .select({ id: organization.id })
    .from(organization)
    .innerJoin(member, eq(member.organizationId, organization.id))
    .where(
      and(
        eq(member.userId, u.id),
        eq(member.role, 'owner'),
        like(organization.slug, 'u-%'),
      ),
    )
    .limit(1);
  if (!ws) throw new Error(`no personal workspace found for "${args.email}"`);

  const outcome = await seedSamplesIfEmpty(db, ws.id);
  return { email: u.email, workspaceId: ws.id, ...outcome };
}

/**
 * Backfill the sample series into a club workspace — for workspaces created
 * before `create-org` / `fulfil-request` started seeding them. Same guard as
 * `seedSamplesForUser`: a workspace that already holds series is skipped.
 */
export async function seedSamplesForOrg(
  db: SailScoringDb,
  args: { orgSlugOrId: string },
): Promise<{ org: { id: string; name: string; slug: string }; seeded: boolean; existingSeries: number }> {
  const org = await findOrgBySlugOrId(db, args.orgSlugOrId);
  if (!org) throw new Error(`org "${args.orgSlugOrId}" not found`);
  const outcome = await seedSamplesIfEmpty(db, org.id);
  return { org, ...outcome };
}

/** Seed the sample series unless the workspace already holds any series —
 *  `seedSampleSeries` always inserts fresh copies, so this is what makes the
 *  backfill commands safe to re-run. */
async function seedSamplesIfEmpty(
  db: SailScoringDb,
  workspaceId: string,
): Promise<{ seeded: boolean; existingSeries: number }> {
  const [{ n: existingSeries }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(series)
    .where(eq(series.workspaceId, workspaceId));
  if (existingSeries > 0) return { seeded: false, existingSeries };
  await seedSampleSeries(workspaceId, db);
  return { seeded: true, existingSeries: 0 };
}

export async function createOrg(
  db: SailScoringDb,
  args: {
    name: string;
    slug?: string;
    enabledFeatures?: FeatureKey[];
    /** Seed the sample series, as a personal workspace gets at sign-up. The
     *  CLI turns this on unless `--no-samples` is passed; archive workspaces
     *  hold only ingested results and want it off. */
    seedSamples?: boolean;
  },
): Promise<{ id: string; name: string; slug: string }> {
  const name = args.name.trim();
  if (!name) throw new Error('org name is required');
  const slug = (args.slug ?? defaultSlug(name)).trim();
  if (!slug) throw new Error('slug is required (could not derive from name)');

  const existing = await findOrgBySlugOrId(db, slug);
  if (existing) throw new Error(`org with slug "${slug}" already exists`);

  const id = randomId('org');
  // provision-org always creates an onboarded club workspace (#155).
  const metadata =
    args.enabledFeatures && args.enabledFeatures.length > 0
      ? serializeOrgMetadata({
          kind: 'club',
          enabledFeatures: args.enabledFeatures,
          disabledFeatures: [],
          seededFeatureSamples: [],
        })
      : null;
  await db.insert(organization).values({
    id,
    name,
    slug,
    metadata,
    createdAt: new Date(),
  });
  // Best-effort, like the sign-up hook: a seeding failure leaves an empty
  // workspace rather than failing its creation. Seeded before the feature
  // demos so the two samples head the Samples category.
  if (args.seedSamples) {
    try {
      await seedSampleSeries(id, db);
    } catch (err) {
      console.error(`[sample-series] seeding failed for workspace ${slug}:`, err);
    }
  }
  // Features enabled at creation seed their worked example immediately, same
  // as a later enable-feature would. Best-effort per feature.
  const withSamples = (args.enabledFeatures ?? []).filter(
    (f) => (FEATURES[f] as FeatureDef).demoSample,
  );
  if (withSamples.length > 0) {
    const seeded: FeatureKey[] = [];
    for (const f of withSamples) {
      try {
        await seedFeatureSample(f, id, db);
        seeded.push(f);
      } catch (err) {
        console.error(`[feature-sample] seeding failed for ${f}:`, err);
      }
    }
    if (seeded.length > 0) {
      await db
        .update(organization)
        .set({
          metadata: serializeOrgMetadata({
            kind: 'club',
            enabledFeatures: args.enabledFeatures ?? [],
            disabledFeatures: [],
            seededFeatureSamples: seeded,
          }),
        })
        .where(eq(organization.id, id));
    }
  }
  return { id, name, slug };
}

/**
 * Correct a workspace's display name. The name is a label — the slug is
 * what URLs, published pages and every lookup key off — so this touches
 * one column and cascades nowhere. Published pages read the name live, so
 * a rename shows up on them at their next request.
 */
export async function renameOrg(
  db: SailScoringDb,
  args: { orgSlugOrId: string; name: string },
): Promise<{ id: string; slug: string; previousName: string; name: string }> {
  const org = await findOrgBySlugOrId(db, args.orgSlugOrId);
  if (!org) throw new Error(`org "${args.orgSlugOrId}" not found`);
  const name = args.name.trim();
  if (!name) throw new Error('rename-org: <new-name> is required');
  await db.update(organization).set({ name }).where(eq(organization.id, org.id));
  return { id: org.id, slug: org.slug, previousName: org.name, name };
}

/**
 * Turn an experimental feature (#155) on or off for an existing club
 * workspace. Reads the current metadata, applies the shared toggle policy
 * (`applyFeatureToggle`), and writes it back. Returns the resulting
 * enabled-feature list. The CLI ignores the `selfService` flag — it is the
 * operator seam, so it can flip any key, including operator-managed ones.
 */
export async function setOrgFeature(
  db: SailScoringDb,
  args: { orgSlugOrId: string; feature: FeatureKey; enabled: boolean },
): Promise<{ org: { id: string; name: string; slug: string }; enabledFeatures: FeatureKey[] }> {
  const org = await findOrgBySlugOrId(db, args.orgSlugOrId);
  if (!org) throw new Error(`org "${args.orgSlugOrId}" not found`);
  const [row] = await db
    .select({ metadata: organization.metadata })
    .from(organization)
    .where(eq(organization.id, org.id))
    .limit(1);
  const meta = parseOrgMetadata(row?.metadata ?? null, org.slug);
  const next = applyFeatureToggle(meta, args.feature, args.enabled);
  // Enabling a feature with a worked example seeds it if this workspace has
  // never had it (the self-service path only seeds on an off→on flip; here an
  // operator re-running enable-feature deliberately backfills a workspace
  // enabled before the sample existed). The seededFeatureSamples marker keeps
  // it once-only. Best-effort: a seeding failure must never fail the toggle.
  if (
    args.enabled &&
    (FEATURES[args.feature] as FeatureDef).demoSample &&
    !meta.seededFeatureSamples.includes(args.feature)
  ) {
    try {
      await seedFeatureSample(args.feature, org.id, db);
      next.seededFeatureSamples = [...next.seededFeatureSamples, args.feature];
      console.log(`seeded the "${args.feature}" sample series into ${org.slug}`);
    } catch (err) {
      console.error(`[feature-sample] seeding failed for ${args.feature}:`, err);
    }
  }
  await db
    .update(organization)
    .set({ metadata: serializeOrgMetadata(next) })
    .where(eq(organization.id, org.id));
  return { org, enabledFeatures: next.enabledFeatures };
}

/**
 * List the orgs that have a given feature enabled — the containment-audience
 * query. Metadata is a text JSON column, so we scan and parse in JS; there
 * are few orgs and this runs from the CLI. Personal workspaces all share the
 * name "My Workspace" and a slug derived from the user id, so each carries
 * its owner to say whose it is.
 */
export async function listOrgsWithFeature(
  db: SailScoringDb,
  feature: FeatureKey,
): Promise<
  Array<{
    id: string;
    name: string;
    slug: string;
    owner?: { name: string; email: string };
  }>
> {
  const rows = await db
    .select({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      metadata: organization.metadata,
    })
    .from(organization);
  const orgs = rows.filter((r) =>
    parseOrgMetadata(r.metadata, r.slug).enabledFeatures.includes(feature),
  );

  const owners = await personalWorkspaceOwners(db, orgs);
  return orgs.map(({ id, name, slug }) => {
    const owner = owners.get(id);
    return owner ? { id, name, slug, owner } : { id, name, slug };
  });
}

/**
 * The owner of each personal workspace in `orgs`, keyed by org id. Personal
 * workspaces are all called "My Workspace", so a listing that shows one needs
 * its owner to say whose it is; club workspaces are named and left out.
 */
async function personalWorkspaceOwners(
  db: SailScoringDb,
  orgs: Array<{ id: string; slug: string }>,
): Promise<Map<string, { name: string; email: string }>> {
  const personalIds = orgs.filter((o) => isPersonalWorkspaceSlug(o.slug)).map((o) => o.id);
  const owners = new Map<string, { name: string; email: string }>();
  if (personalIds.length === 0) return owners;
  const ownerRows = await db
    .select({ orgId: member.organizationId, name: user.name, email: user.email })
    .from(member)
    .innerJoin(user, eq(member.userId, user.id))
    .where(and(inArray(member.organizationId, personalIds), eq(member.role, 'owner')))
    .orderBy(member.createdAt);
  for (const r of ownerRows) {
    if (!owners.has(r.orgId)) owners.set(r.orgId, { name: r.name, email: r.email });
  }
  return owners;
}

export interface OrgListRow {
  id: string;
  name: string;
  slug: string;
  createdAt: Date;
  members: number;
  series: number;
  /** Set for a personal workspace only. */
  owner?: { name: string; email: string };
}

/**
 * Every club workspace, oldest first, with its member and series counts —
 * the operator's view of who is on the platform, and the check that a new
 * club isn't already here under another name. Personal workspaces outnumber
 * club ones by far and are left out unless `all` is set.
 */
export async function listOrgs(
  db: SailScoringDb,
  args: { all?: boolean } = {},
): Promise<OrgListRow[]> {
  const orgs = await db
    .select({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      createdAt: organization.createdAt,
    })
    .from(organization)
    .where(args.all ? undefined : notLike(organization.slug, 'u-%'))
    .orderBy(organization.createdAt);
  if (orgs.length === 0) return [];

  const countExpr = sql<number>`count(*)::int`;
  const [memberCounts, seriesCounts, owners] = await Promise.all([
    db
      .select({ orgId: member.organizationId, n: countExpr })
      .from(member)
      .groupBy(member.organizationId),
    db
      .select({ orgId: series.workspaceId, n: countExpr })
      .from(series)
      .groupBy(series.workspaceId),
    personalWorkspaceOwners(db, orgs),
  ]);
  const membersBy = new Map(memberCounts.map((r) => [r.orgId, r.n]));
  const seriesBy = new Map(seriesCounts.map((r) => [r.orgId, r.n]));

  return orgs.map((o) => {
    const row: OrgListRow = {
      ...o,
      members: membersBy.get(o.id) ?? 0,
      series: seriesBy.get(o.id) ?? 0,
    };
    const owner = owners.get(o.id);
    return owner ? { ...row, owner } : row;
  });
}

export async function addMember(
  db: SailScoringDb,
  args: { orgSlugOrId: string; email: string; role?: Role },
): Promise<{ memberId: string; userId: string; role: Role; organizationId: string }> {
  const role = args.role ?? 'member';
  if (!isRole(role)) {
    throw new Error(`invalid role "${role}" (expected one of: ${ROLES.join(', ')})`);
  }
  const org = await findOrgBySlugOrId(db, args.orgSlugOrId);
  if (!org) throw new Error(`org "${args.orgSlugOrId}" not found`);

  const u = await findUserByEmail(db, args.email);
  if (!u) {
    throw new Error(
      `user "${args.email}" not found — ask them to sign in once first to create the user row`,
    );
  }

  const [existing] = await db
    .select({ id: member.id, role: member.role })
    .from(member)
    .where(and(eq(member.organizationId, org.id), eq(member.userId, u.id)))
    .limit(1);
  if (existing) {
    throw new Error(
      `${args.email} is already a member of "${org.slug}" (role: ${existing.role})`,
    );
  }

  const memberId = randomId('mem');
  await db.insert(member).values({
    id: memberId,
    organizationId: org.id,
    userId: u.id,
    role,
    createdAt: new Date(),
  });
  return { memberId, userId: u.id, role, organizationId: org.id };
}

/**
 * Refuse to take away a workspace's last owner. The app's Members card and
 * Better Auth's own endpoints hold this line; the CLI is the only path that
 * could quietly leave a workspace nobody owns, so it holds it too, with
 * `force` as the deliberate override for a workspace being wound down.
 */
async function assertNotLastOwner(
  db: SailScoringDb,
  args: { orgId: string; orgSlug: string; memberRole: string; force?: boolean; verb: string },
): Promise<void> {
  if (args.memberRole !== 'owner' || args.force) return;
  const [{ n: owners }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(member)
    .where(and(eq(member.organizationId, args.orgId), eq(member.role, 'owner')));
  if (owners <= 1) {
    throw new Error(
      `refusing to ${args.verb} the only owner of "${args.orgSlug}" — make someone else owner first, or pass --force to leave the workspace without one`,
    );
  }
}

export async function setRole(
  db: SailScoringDb,
  args: { orgSlugOrId: string; email: string; role: Role; force?: boolean },
): Promise<{ memberId: string; userId: string; role: Role }> {
  if (!isRole(args.role)) {
    throw new Error(`invalid role "${args.role}" (expected one of: ${ROLES.join(', ')})`);
  }
  const org = await findOrgBySlugOrId(db, args.orgSlugOrId);
  if (!org) throw new Error(`org "${args.orgSlugOrId}" not found`);

  const u = await findUserByEmail(db, args.email);
  if (!u) throw new Error(`user "${args.email}" not found`);

  const [existing] = await db
    .select({ id: member.id, role: member.role })
    .from(member)
    .where(and(eq(member.organizationId, org.id), eq(member.userId, u.id)))
    .limit(1);
  if (!existing) {
    throw new Error(`${args.email} is not a member of "${org.slug}"`);
  }
  if (args.role !== 'owner') {
    await assertNotLastOwner(db, {
      orgId: org.id,
      orgSlug: org.slug,
      memberRole: existing.role,
      force: args.force,
      verb: 'demote',
    });
  }
  await db.update(member).set({ role: args.role }).where(eq(member.id, existing.id));
  return { memberId: existing.id, userId: u.id, role: args.role };
}

export async function removeMember(
  db: SailScoringDb,
  args: { orgSlugOrId: string; email: string; force?: boolean },
): Promise<{ removed: boolean }> {
  const org = await findOrgBySlugOrId(db, args.orgSlugOrId);
  if (!org) throw new Error(`org "${args.orgSlugOrId}" not found`);

  const u = await findUserByEmail(db, args.email);
  if (!u) throw new Error(`user "${args.email}" not found`);

  const [existing] = await db
    .select({ role: member.role })
    .from(member)
    .where(and(eq(member.organizationId, org.id), eq(member.userId, u.id)))
    .limit(1);
  if (existing) {
    await assertNotLastOwner(db, {
      orgId: org.id,
      orgSlug: org.slug,
      memberRole: existing.role,
      force: args.force,
      verb: 'remove',
    });
  }

  const result = await db
    .delete(member)
    .where(and(eq(member.organizationId, org.id), eq(member.userId, u.id)));
  // postgres-js delete doesn't return rowCount through Drizzle's typing;
  // a follow-up SELECT is the cheap way to confirm removal.
  const [stillThere] = await db
    .select({ id: member.id })
    .from(member)
    .where(and(eq(member.organizationId, org.id), eq(member.userId, u.id)))
    .limit(1);
  void result;
  return { removed: !stillThere };
}

export interface DeleteOrgSummary {
  org: { id: string; name: string; slug: string };
  members: number;
  series: number;
  races: number;
  competitors: number;
  fleets: number;
}

export async function summariseOrg(
  db: SailScoringDb,
  args: { orgSlugOrId: string },
): Promise<DeleteOrgSummary> {
  const org = await findOrgBySlugOrId(db, args.orgSlugOrId);
  if (!org) throw new Error(`org "${args.orgSlugOrId}" not found`);
  const countExpr = sql<number>`count(*)::int`;
  const [membersRow, seriesRow, racesRow, competitorsRow, fleetsRow] = await Promise.all([
    db.select({ n: countExpr }).from(member).where(eq(member.organizationId, org.id)),
    db.select({ n: countExpr }).from(series).where(eq(series.workspaceId, org.id)),
    db.select({ n: countExpr }).from(races).where(eq(races.workspaceId, org.id)),
    db.select({ n: countExpr }).from(competitors).where(eq(competitors.workspaceId, org.id)),
    db.select({ n: countExpr }).from(fleets).where(eq(fleets.workspaceId, org.id)),
  ]);
  return {
    org,
    members: membersRow[0]?.n ?? 0,
    series: seriesRow[0]?.n ?? 0,
    races: racesRow[0]?.n ?? 0,
    competitors: competitorsRow[0]?.n ?? 0,
    fleets: fleetsRow[0]?.n ?? 0,
  };
}

export async function deleteOrg(
  db: SailScoringDb,
  args: { orgSlugOrId: string },
): Promise<{ id: string; slug: string; name: string }> {
  const org = await findOrgBySlugOrId(db, args.orgSlugOrId);
  if (!org) throw new Error(`org "${args.orgSlugOrId}" not found`);
  // Members, invitations, series, races, competitors, fleets, ftp_servers,
  // feedback, idempotency_keys all FK organization.id with onDelete cascade,
  // so the single delete cascades through everything.
  await db.delete(organization).where(eq(organization.id, org.id));
  return org;
}

export interface MemberRow {
  email: string;
  name: string;
  role: Role;
  joinedAt: Date;
}

export async function listMembers(
  db: SailScoringDb,
  args: { orgSlugOrId: string },
): Promise<{ org: { id: string; name: string; slug: string }; members: MemberRow[] }> {
  const org = await findOrgBySlugOrId(db, args.orgSlugOrId);
  if (!org) throw new Error(`org "${args.orgSlugOrId}" not found`);

  const rows = await db
    .select({
      email: user.email,
      name: user.name,
      role: member.role,
      joinedAt: member.createdAt,
    })
    .from(member)
    .innerJoin(user, eq(member.userId, user.id))
    .where(eq(member.organizationId, org.id))
    .orderBy(member.createdAt);
  return {
    org,
    members: rows.map((r) => ({
      email: r.email,
      name: r.name,
      role: r.role as Role,
      joinedAt: r.joinedAt,
    })),
  };
}

/**
 * Resolve a user's personal workspace from their email, so the operator can
 * feed its slug to `list-members` / `remove-member`. Personal workspaces have
 * no name to search on — they're all called "My Workspace" — and their slug is
 * derived from a user id nobody has to hand, which otherwise leaves the
 * operator with no way in. Also reports pending invitations, since clearing a
 * personal workspace means cancelling those too.
 */
export async function findPersonalWorkspace(
  db: SailScoringDb,
  args: { email: string },
): Promise<{
  org: { id: string; name: string; slug: string };
  members: MemberRow[];
  pendingInvitations: { email: string; role: string | null }[];
}> {
  const email = args.email.toLowerCase();
  const [owner] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email))
    .limit(1);
  if (!owner) throw new Error(`no user with email "${args.email}"`);

  const slug = `u-${owner.id.slice(0, 16)}`;
  const org = await findOrgBySlugOrId(db, slug);
  if (!org) throw new Error(`no personal workspace (slug "${slug}") for ${args.email}`);

  const { members } = await listMembers(db, { orgSlugOrId: org.id });
  const pending = await db
    .select({ email: invitation.email, role: invitation.role })
    .from(invitation)
    .where(
      and(eq(invitation.organizationId, org.id), eq(invitation.status, 'pending')),
    )
    .orderBy(invitation.email);
  return { org, members, pendingInvitations: pending };
}

/** Cancel every pending invitation on a workspace. Removing a member who
 *  shouldn't be there is only half the job if an unredeemed invitation is
 *  still sitting in the list. */
export async function cancelInvitations(
  db: SailScoringDb,
  args: { orgSlugOrId: string },
): Promise<{ cancelled: string[] }> {
  const org = await findOrgBySlugOrId(db, args.orgSlugOrId);
  if (!org) throw new Error(`org "${args.orgSlugOrId}" not found`);
  const rows = await db
    .update(invitation)
    .set({ status: 'canceled' })
    .where(
      and(eq(invitation.organizationId, org.id), eq(invitation.status, 'pending')),
    )
    .returning({ email: invitation.email });
  return { cancelled: rows.map((r) => r.email) };
}

// ─── Org-creation requests (#153, iteration 3) ───────────────────────────────

export interface OrgRequestSummary {
  id: string;
  userEmail: string;
  requestedName: string;
  note: string | null;
  status: string;
  createdAt: Date;
}

export async function listRequests(
  db: SailScoringDb,
  args: { all?: boolean } = {},
): Promise<OrgRequestSummary[]> {
  const select = {
    id: orgRequest.id,
    userEmail: orgRequest.userEmail,
    requestedName: orgRequest.requestedName,
    note: orgRequest.note,
    status: orgRequest.status,
    createdAt: orgRequest.createdAt,
  };
  return args.all
    ? db.select(select).from(orgRequest).orderBy(orgRequest.createdAt)
    : db
        .select(select)
        .from(orgRequest)
        .where(eq(orgRequest.status, 'pending'))
        .orderBy(orgRequest.createdAt);
}

/**
 * Fulfil a pending request: create the workspace, add the requester as its
 * owner, and mark the request fulfilled — all in one transaction so a partial
 * fulfilment can't leave an orphaned org or an unflagged request. The
 * requester already exists as a user (they were signed in to submit), so
 * `addMember` finds them by email.
 */
export async function fulfilRequest(
  db: SailScoringDb,
  args: { requestId: string; slug?: string; enabledFeatures?: FeatureKey[]; seedSamples?: boolean },
): Promise<{ org: { id: string; name: string; slug: string }; email: string }> {
  const [req] = await db
    .select()
    .from(orgRequest)
    .where(eq(orgRequest.id, args.requestId))
    .limit(1);
  if (!req) throw new Error(`request "${args.requestId}" not found`);
  if (req.status !== 'pending') {
    throw new Error(`request "${args.requestId}" is already ${req.status}`);
  }

  return db.transaction(async (tx) => {
    const org = await createOrg(tx, {
      name: req.requestedName,
      slug: args.slug,
      enabledFeatures: args.enabledFeatures,
      // A requested workspace is always for a scorer, so it gets the samples
      // unless the caller says otherwise.
      seedSamples: args.seedSamples ?? true,
    });
    await addMember(tx, { orgSlugOrId: org.id, email: req.userEmail, role: 'owner' });
    await tx
      .update(orgRequest)
      .set({ status: 'fulfilled', resolvedAt: new Date(), resolvedOrgId: org.id })
      .where(eq(orgRequest.id, req.id));
    return { org, email: req.userEmail };
  });
}

export async function declineRequest(
  db: SailScoringDb,
  args: { requestId: string },
): Promise<{ requestedName: string; userEmail: string }> {
  const [req] = await db
    .select()
    .from(orgRequest)
    .where(eq(orgRequest.id, args.requestId))
    .limit(1);
  if (!req) throw new Error(`request "${args.requestId}" not found`);
  if (req.status !== 'pending') {
    throw new Error(`request "${args.requestId}" is already ${req.status}`);
  }
  await db
    .update(orgRequest)
    .set({ status: 'declined', resolvedAt: new Date() })
    .where(eq(orgRequest.id, req.id));
  return { requestedName: req.requestedName, userEmail: req.userEmail };
}

// ─── CLI dispatcher ──────────────────────────────────────────────────────────

interface ParsedFlags {
  positional: string[];
  flags: Record<string, string>;
}

function parseArgs(argv: string[]): ParsedFlags {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[key] = 'true';
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function usage(): string {
  return `provision-org — ADR-008 Phase 7 manual org administration

  create-org <name> [--slug <slug>] [--enable-feature <key[,key...]>] [--owner <email>] [--no-samples]
  rename-org <org-slug-or-id> <new-name>
  list-orgs [--all]
  delete-org <org-slug-or-id> [--force]
  pre-create-user <email> --name <full-name>
  seed-samples <email> | --org <org-slug-or-id>
  add-member <org-slug-or-id> <email> [--role owner|admin|member]
  set-role <org-slug-or-id> <email> <role> [--force]
  remove-member <org-slug-or-id> <email> [--force]
  list-members <org-slug-or-id>
  personal-workspace <email>
  cancel-invitations <org-slug-or-id>
  list-requests [--all]
  fulfil-request <request-id> [--slug <slug>] [--enable-feature <key[,key...]>] [--no-samples]
  decline-request <request-id>
  enable-feature <org-slug-or-id> <feature>
  disable-feature <org-slug-or-id> <feature>
  list-feature <feature>
  support find <email>
  support join <org-slug-or-id> <email> [--hours ${DEFAULT_SUPPORT_HOURS}] [--reason <text>] [--role member|scorer|admin|owner]
  support list [--all]
  support leave <org-slug-or-id> <email>

create-org and fulfil-request seed the two sample series into the new
workspace's Samples category, as sign-up does for a personal workspace.
Pass --no-samples for a workspace that will only hold ingested archives.

rename-org changes a workspace's display name only; the slug stays put, so
published URLs are unaffected.

list-orgs shows every club workspace, oldest first, with its member and
series counts; --all includes personal workspaces, named by their owner.

delete-org without --force only prints what would be deleted. Cascades
through members, invitations, and all series/race/competitor data.

set-role and remove-member refuse to take away a workspace's only owner;
--force overrides that for a workspace being wound down.

seed-samples backfills the two sample series into a user's personal
workspace, or with --org into a club workspace (for workspaces created
before they were seeded at creation). It skips any workspace that already
holds series, so it's safe to re-run and won't touch anyone who's started
real scoring.

personal-workspace resolves a user's own workspace from their email — they
all share the name "My Workspace" and a slug derived from the user id, so
there's otherwise nothing to look them up by. Prints the slug, the roster,
and any pending invitations, ready for remove-member / cancel-invitation.

list-requests shows pending self-service workspace requests (#153); --all
includes resolved ones. fulfil-request creates the workspace, adds the
requester as owner, and marks the request fulfilled.

enable-feature / disable-feature toggle an experimental feature (#155) for a
club workspace; list-feature prints which orgs have a feature enabled (the
containment-audience query). Feature keys: ${ALL_FEATURE_KEYS.join(', ')}.

support is the paved path into a workspace you are not a member of, for
a support request (see docs/workspace-provisioning.md, "Support access").
find maps the requester's email to their workspaces. join adds <email> as
a read-only member for --hours (default ${DEFAULT_SUPPORT_HOURS}), records --reason, and writes a
support.joined entry in that workspace's activity log. Run leave as soon as
you are finished. The sweep that removes the membership once the time is up
runs only at ${SUPPORT_SWEEP_HOURS_UTC.map((h) => `${String(h).padStart(2, '0')}:00`).join(' and ')} UTC, so access can outlast --hours by up to 12
hours. If you agreed a period over 24 hours, pass 13 fewer.
list shows every active grant (--all includes released ones) — review it.

Members must already exist (signed in once, or seeded via pre-create-user).
Reads DATABASE_URL.`;
}

/** One `support list` line. Exported for tests. */
export function formatGrant(g: SupportGrantRow, now: Date): string {
  const age = Math.max(0, now.getTime() - g.grantedAt.getTime()) / 3_600_000;
  const left = (g.expiresAt.getTime() - now.getTime()) / 3_600_000;
  // Being past its time is ordinary until the next sweep; only a grant that
  // outlived the sweep means one was missed. A cron can start at any point in
  // its minute, so allow it that long.
  const end = expectedSupportEnd(g.expiresAt);
  const missed = now.getTime() >= end.getTime() + 60_000;
  const state = g.releasedAt
    ? `released ${g.releasedAt.toISOString().slice(0, 16)} (${g.releasedBy})`
    : missed
      ? `overdue: the sweep due at ${formatUtcTime(end)} has not ended it`
      : `${left > 0 ? `time up in ${left.toFixed(1)}h` : `time up ${(-left).toFixed(1)}h ago`}, expected to end by ${formatUtcTime(end)}`;
  // Releasing a grant removes its member row, so only an active grant can be
  // missing one — that is the Members card having removed it underneath.
  const membership = g.memberId || g.releasedAt ? g.role : `${g.role}, member row gone`;
  return `  ${g.org.slug.padEnd(24)}  ${g.user.email.padEnd(36)}  ${membership.padEnd(8)}  joined ${age.toFixed(1)}h ago, ${state}${
    g.reason ? `\n${' '.repeat(26)}reason: ${g.reason}` : ''
  }`;
}

/** The `support` subcommand group: find / join / list / leave. */
async function runSupport(
  db: SailScoringDb,
  verb: string | undefined,
  args: string[],
  flags: Record<string, string>,
): Promise<number> {
  const now = new Date();
  switch (verb) {
    case 'find': {
      const [email] = args;
      if (!email) throw new Error('support find: <email> is required');
      const { user: u, workspaces } = await findWorkspacesForEmail(db, email);
      console.log(`${u.email} (${u.name || 'no name'}, id: ${u.id})`);
      if (workspaces.length === 0) {
        console.log('  (no workspaces)');
        return 0;
      }
      for (const w of workspaces) {
        const kind = w.personal ? 'personal' : 'club';
        const via = w.supportGrant ? ', via support grant' : '';
        console.log(
          `  ${w.org.slug.padEnd(24)}  ${w.role.padEnd(9)} ${kind.padEnd(8)}  ${String(w.seriesCount).padStart(3)} series  ${w.org.name}${via}`,
        );
      }
      return 0;
    }
    case 'join': {
      const [orgSlugOrId, email] = args;
      if (!orgSlugOrId || !email) {
        throw new Error('support join: <org-slug-or-id> <email> are required');
      }
      const hours = flags.hours === undefined ? undefined : Number(flags.hours);
      const role = flags.role;
      if (role !== undefined && !isRole(role)) {
        throw new Error(`invalid role "${role}" (expected one of: ${ROLES.join(', ')})`);
      }
      const reason = flags.reason === 'true' ? undefined : flags.reason;
      const g = await joinAsSupport(db, {
        orgSlugOrId,
        email,
        hours,
        reason,
        role: role as Role | undefined,
        now,
      });
      console.log(
        `joined ${g.org.slug} as ${g.user.email} (${g.role})${g.reason ? ` — ${g.reason}` : ''}`,
      );
      console.log(
        `  time is up at ${formatUtcTime(g.expiresAt)}; access is expected to end by ${formatUtcTime(expectedSupportEnd(g.expiresAt))}, when the next sweep runs`,
      );
      console.log(`  logged as support.joined in "${g.org.name}"; when you are finished: support leave ${g.org.slug} ${g.user.email}`);
      return 0;
    }
    case 'list': {
      const all = flags.all === 'true';
      const grants = await listSupportGrants(db, { all });
      if (grants.length === 0) {
        console.log(all ? '(no support grants)' : '(no active support grants)');
        return 0;
      }
      console.log(all ? 'support grants:' : 'active support grants:');
      for (const g of grants) console.log(formatGrant(g, now));
      return 0;
    }
    case 'leave': {
      const [orgSlugOrId, email] = args;
      if (!orgSlugOrId || !email) {
        throw new Error('support leave: <org-slug-or-id> <email> are required');
      }
      const { grant, how, memberRemoved } = await leaveSupport(db, { orgSlugOrId, email, now });
      if (memberRemoved) {
        console.log(`left ${grant.org.slug} as ${grant.user.email}; logged as support.left`);
      } else {
        console.log(
          `closed the grant on ${grant.org.slug} for ${grant.user.email} (${how}): the membership had already been removed`,
        );
      }
      return 0;
    }
    default:
      throw new Error(
        `support: expected one of find, join, list, leave${verb ? ` (got "${verb}")` : ''}`,
      );
  }
}

/**
 * Rebuild a workspace's public site snapshot after a CLI write. Loaded on
 * first use: the refresh module is server-only, and the e2e helpers import
 * this script's functions outside the react-server condition.
 */
async function refreshPublicSite(workspaceId: string): Promise<void> {
  const { refreshPublicSite: refresh } = await import('@/lib/public-site/refresh');
  await refresh(workspaceId);
}

export async function runCli(argv: string[]): Promise<number> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === '--help' || subcommand === '-h') {
    console.log(usage());
    return subcommand ? 0 : 1;
  }

  const { positional, flags } = parseArgs(rest);
  const db = getDb();

  try {
    switch (subcommand) {
      case 'create-org': {
        const [name] = positional;
        if (!name) throw new Error('create-org: <name> is required');
        const enabledFeatures = parseFeatureList(flags['enable-feature']);
        const seedSamples = flags['no-samples'] !== 'true';
        const result = await createOrg(db, {
          name,
          slug: flags.slug,
          enabledFeatures,
          seedSamples,
        });
        console.log(`created org "${result.name}" (slug: ${result.slug}, id: ${result.id})`);
        if (!seedSamples) console.log('  sample series: skipped (--no-samples)');
        if (enabledFeatures.length > 0) {
          console.log(`  features: ${enabledFeatures.join(', ')}`);
        }
        const owner = flags.owner;
        if (owner && owner !== 'true') {
          const membership = await addMember(db, {
            orgSlugOrId: result.id,
            email: owner,
            role: 'owner',
          });
          console.log(`  owner: ${owner} (role: ${membership.role})`);
        }
        return 0;
      }
      case 'rename-org': {
        const [orgSlugOrId, name] = positional;
        if (!orgSlugOrId) throw new Error('rename-org: <org-slug-or-id> is required');
        if (!name) throw new Error('rename-org: <new-name> is required');
        const result = await renameOrg(db, { orgSlugOrId, name });
        console.log(
          `renamed org "${result.previousName}" to "${result.name}" (slug: ${result.slug}, id: ${result.id})`,
        );
        await refreshPublicSite(result.id);
        printPublicCacheReminder([result.id]);
        return 0;
      }
      case 'delete-org': {
        const [orgSlugOrId] = positional;
        if (!orgSlugOrId) throw new Error('delete-org: <org-slug-or-id> is required');
        const summary = await summariseOrg(db, { orgSlugOrId });
        const { org, members, series: nSeries, races: nRaces, competitors: nCompetitors, fleets: nFleets } = summary;
        console.log(`org "${org.name}" (slug: ${org.slug}, id: ${org.id})`);
        console.log(`  members:     ${members}`);
        console.log(`  series:      ${nSeries}`);
        console.log(`  races:       ${nRaces}`);
        console.log(`  competitors: ${nCompetitors}`);
        console.log(`  fleets:      ${nFleets}`);
        if (flags.force !== 'true') {
          console.log('\nDry run — pass --force to actually delete (cascades through all of the above).');
          return 0;
        }
        await deleteOrg(db, { orgSlugOrId: org.id });
        console.log(`\ndeleted org "${org.slug}"`);
        await refreshPublicSite(org.id);
        printPublicCacheReminder([org.id]);
        return 0;
      }
      case 'pre-create-user': {
        const [email] = positional;
        if (!email) throw new Error('pre-create-user: <email> is required');
        const name = flags.name;
        if (!name || name === 'true') {
          throw new Error('pre-create-user: --name <full-name> is required');
        }
        const result = await preCreateUser(db, { email, name });
        console.log(
          `pre-created user ${result.email} (id: ${result.userId}, personal workspace: ${result.personalWorkspaceId})`,
        );
        return 0;
      }
      case 'seed-samples': {
        const orgSlugOrId = flags.org;
        if (orgSlugOrId === 'true') throw new Error('seed-samples: --org needs <org-slug-or-id>');
        if (orgSlugOrId) {
          const result = await seedSamplesForOrg(db, { orgSlugOrId });
          console.log(
            result.seeded
              ? `seeded sample series into ${result.org.slug} (${result.org.id})`
              : `skipped ${result.org.slug}: workspace already has ${result.existingSeries} series`,
          );
          return 0;
        }
        const [email] = positional;
        if (!email) throw new Error('seed-samples: <email> or --org <org-slug-or-id> is required');
        const result = await seedSamplesForUser(db, { email });
        if (result.seeded) {
          console.log(
            `seeded sample series into ${result.email}'s personal workspace (${result.workspaceId})`,
          );
        } else {
          console.log(
            `skipped ${result.email}: personal workspace already has ${result.existingSeries} series`,
          );
        }
        return 0;
      }
      case 'add-member': {
        const [orgSlugOrId, email] = positional;
        if (!orgSlugOrId || !email) {
          throw new Error('add-member: <org-slug-or-id> <email> are required');
        }
        const role = (flags.role as Role) ?? 'member';
        const result = await addMember(db, { orgSlugOrId, email, role });
        console.log(`added ${email} to ${orgSlugOrId} as ${result.role}`);
        return 0;
      }
      case 'set-role': {
        const [orgSlugOrId, email, role] = positional;
        if (!orgSlugOrId || !email || !role) {
          throw new Error('set-role: <org-slug-or-id> <email> <role> are required');
        }
        if (!isRole(role)) {
          throw new Error(`invalid role "${role}" (expected one of: ${ROLES.join(', ')})`);
        }
        const result = await setRole(db, { orgSlugOrId, email, role, force: flags.force === 'true' });
        console.log(`set ${email} role to ${result.role} in ${orgSlugOrId}`);
        return 0;
      }
      case 'remove-member': {
        const [orgSlugOrId, email] = positional;
        if (!orgSlugOrId || !email) {
          throw new Error('remove-member: <org-slug-or-id> <email> are required');
        }
        const result = await removeMember(db, {
          orgSlugOrId,
          email,
          force: flags.force === 'true',
        });
        if (result.removed) {
          console.log(`removed ${email} from ${orgSlugOrId}`);
        } else {
          console.log(`${email} was not a member of ${orgSlugOrId}`);
        }
        return 0;
      }
      case 'list-orgs': {
        const all = flags.all === 'true';
        const orgs = await listOrgs(db, { all });
        if (orgs.length === 0) {
          console.log(all ? '(no workspaces)' : '(no club workspaces)');
          return 0;
        }
        const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
        const slugWidth = Math.max(...orgs.map((o) => o.slug.length));
        for (const o of orgs) {
          const created = o.createdAt.toISOString().slice(0, 10);
          const who = o.owner
            ? `  — ${o.owner.name ? `${o.owner.name} <${o.owner.email}>` : o.owner.email}`
            : '';
          console.log(
            `  ${o.slug.padEnd(slugWidth)}  ${count(o.members, 'member').padStart(11)}  ${count(o.series, 'series', 'series').padStart(10)}  ${created}  ${o.name}${who}`,
          );
        }
        console.log(
          `${count(orgs.length, 'workspace')}${all ? '' : ' (club only; --all includes personal workspaces)'}`,
        );
        return 0;
      }
      case 'list-members': {
        const [orgSlugOrId] = positional;
        if (!orgSlugOrId) throw new Error('list-members: <org-slug-or-id> is required');
        const { org, members } = await listMembers(db, { orgSlugOrId });
        console.log(`${org.name} (slug: ${org.slug}, id: ${org.id})`);
        if (members.length === 0) {
          console.log('  (no members)');
        } else {
          for (const m of members) {
            const joined = m.joinedAt.toISOString().slice(0, 10);
            console.log(`  ${m.role.padEnd(6)}  ${m.email.padEnd(40)}  ${m.name || '(no name)'}  joined ${joined}`);
          }
        }
        return 0;
      }
      case 'personal-workspace': {
        const [email] = positional;
        if (!email) throw new Error('personal-workspace: <email> is required');
        const { org, members, pendingInvitations } = await findPersonalWorkspace(db, {
          email,
        });
        console.log(`${org.name} (slug: ${org.slug}, id: ${org.id})`);
        for (const m of members) {
          const joined = m.joinedAt.toISOString().slice(0, 10);
          console.log(
            `  ${m.role.padEnd(6)}  ${m.email.padEnd(40)}  ${m.name || '(no name)'}  joined ${joined}`,
          );
        }
        if (pendingInvitations.length > 0) {
          console.log('  pending invitations:');
          for (const inv of pendingInvitations) {
            console.log(`    ${inv.email} (${inv.role ?? 'member'})`);
          }
        }
        return 0;
      }
      case 'cancel-invitations': {
        const [orgSlugOrId] = positional;
        if (!orgSlugOrId) throw new Error('cancel-invitations: <org-slug-or-id> is required');
        const { cancelled } = await cancelInvitations(db, { orgSlugOrId });
        if (cancelled.length === 0) {
          console.log(`no pending invitations on ${orgSlugOrId}`);
        } else {
          console.log(`cancelled ${cancelled.length} invitation(s) on ${orgSlugOrId}:`);
          for (const email of cancelled) console.log(`  ${email}`);
        }
        return 0;
      }
      case 'list-requests': {
        const requests = await listRequests(db, { all: flags.all === 'true' });
        if (requests.length === 0) {
          console.log(flags.all === 'true' ? '(no requests)' : '(no pending requests)');
          return 0;
        }
        for (const r of requests) {
          const when = r.createdAt.toISOString().slice(0, 10);
          console.log(`${r.status.padEnd(9)}  ${r.id}  ${r.userEmail.padEnd(36)}  "${r.requestedName}"  (${when})`);
          if (r.note) console.log(`             note: ${r.note}`);
        }
        return 0;
      }
      case 'fulfil-request': {
        const [requestId] = positional;
        if (!requestId) throw new Error('fulfil-request: <request-id> is required');
        const enabledFeatures = parseFeatureList(flags['enable-feature']);
        const { org, email } = await fulfilRequest(db, {
          requestId,
          slug: flags.slug,
          enabledFeatures,
          seedSamples: flags['no-samples'] !== 'true',
        });
        console.log(
          `fulfilled: created "${org.name}" (slug: ${org.slug}, id: ${org.id}) and added ${email} as owner`,
        );
        if (enabledFeatures.length > 0) {
          console.log(`  features: ${enabledFeatures.join(', ')}`);
        }
        return 0;
      }
      case 'decline-request': {
        const [requestId] = positional;
        if (!requestId) throw new Error('decline-request: <request-id> is required');
        const { requestedName, userEmail } = await declineRequest(db, { requestId });
        console.log(`declined request "${requestedName}" from ${userEmail}`);
        return 0;
      }
      case 'enable-feature':
      case 'disable-feature': {
        const [orgSlugOrId, feature] = positional;
        if (!orgSlugOrId || !feature) {
          throw new Error(`${subcommand}: <org-slug-or-id> <feature> are required`);
        }
        if (!isFeatureKey(feature)) {
          throw new Error(
            `unknown feature "${feature}" — valid keys: ${ALL_FEATURE_KEYS.join(', ')}`,
          );
        }
        const enabled = subcommand === 'enable-feature';
        const result = await setOrgFeature(db, { orgSlugOrId, feature, enabled });
        console.log(
          `${enabled ? 'enabled' : 'disabled'} "${feature}" for ${result.org.slug} — now: ${
            result.enabledFeatures.length > 0 ? result.enabledFeatures.join(', ') : '(none)'
          }`,
        );
        await refreshPublicSite(result.org.id);
        printPublicCacheReminder([result.org.id]);
        return 0;
      }
      case 'list-feature': {
        const [feature] = positional;
        if (!feature) throw new Error('list-feature: <feature> is required');
        if (!isFeatureKey(feature)) {
          throw new Error(
            `unknown feature "${feature}" — valid keys: ${ALL_FEATURE_KEYS.join(', ')}`,
          );
        }
        const orgs = await listOrgsWithFeature(db, feature);
        if (orgs.length === 0) {
          console.log(`(no orgs have "${feature}" enabled)`);
          return 0;
        }
        console.log(`orgs with "${feature}" enabled:`);
        for (const o of orgs) {
          const who = o.owner
            ? `  — ${o.owner.name ? `${o.owner.name} <${o.owner.email}>` : o.owner.email}`
            : '';
          console.log(`  ${o.slug.padEnd(24)}  ${o.name}${who}  (id: ${o.id})`);
        }
        return 0;
      }
      case 'support': {
        const [verb, ...args] = positional;
        // Awaited so a refusal lands in the catch below like every other subcommand.
        return await runSupport(db, verb, args, flags);
      }
      default:
        console.error(`unknown subcommand: ${subcommand}\n`);
        console.error(usage());
        return 1;
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

// "main module" check. `tsx scripts/provision-org.ts` runs this file
// directly; importing it from a test does not.
const isMain = require.main === module;
if (isMain) {
  void (async () => {
    const code = await runCli(process.argv.slice(2));
    await getDbClient().end();
    process.exit(code);
  })();
}
