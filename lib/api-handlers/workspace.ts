import 'server-only';

import { eq } from 'drizzle-orm';

import {
  ForbiddenError,
  type WorkspaceContext,
} from '@/lib/auth/require-workspace';
import { getDb } from '@/lib/db/client';
import { organization } from '@/lib/db/schema/auth';
import { recordActivity } from '@/lib/activity-log';
import {
  applyFeatureToggle,
  FEATURES,
  isSelfServiceFeature,
  listedInDirectory,
  parseOrgMetadata,
  serializeOrgMetadata,
  type FeatureDef,
  type FeatureKey,
  type DirectorySettings,
  type WorkspacePosition,
} from '@/lib/features';
import {
  directorySettingsSchema,
  featureToggleSchema,
  workspacePositionSchema,
} from '@/lib/validation/workspace';
import {
  refreshPublicDirectory,
  refreshPublicSite,
  refreshPublicSiteIfPublished,
} from '@/lib/public-site/refresh';
import { forgetPublicationChecks } from '@/lib/published-repository';
import { readWorkspacePosition, writeWorkspacePosition } from '@/lib/workspace-position';

/**
 * ADR-009 M4 — the caller's resolved identity and active workspace, for
 * `GET /api/v1/workspace` (the CLI's `whoami`). Everything here is already in
 * the request's `WorkspaceContext`, so there is no extra query: it just
 * projects the safe, caller-owned fields.
 */
export interface WorkspaceIdentity {
  userId: string;
  email: string;
  workspaceId: string;
  workspaceSlug: string;
  role: WorkspaceContext['role'];
  features: WorkspaceContext['features'];
}

export function workspaceIdentity(workspace: WorkspaceContext): WorkspaceIdentity {
  return {
    userId: workspace.userId,
    email: workspace.email,
    workspaceId: workspace.workspaceId,
    workspaceSlug: workspace.workspaceSlug,
    role: workspace.role,
    features: workspace.features,
  };
}

/**
 * Self-service feature toggle for the active workspace (#278). The route
 * already enforces `manage-workspace` (owner/admin); this handler adds the
 * self-service guard — operator-managed keys (`selfService: false`) are the
 * CLI's alone, so an attempt to flip one from the UI is a 403 rather than a
 * silent write. The mutation itself is the shared `applyFeatureToggle` policy,
 * read-modify-written server-side so the client only ever names one key.
 *
 * The first time a feature carrying a `demoSample` is switched on, we also seed
 * its worked example into the workspace (#256) so the scorer lands on a live,
 * editable demonstration rather than an empty affordance. Seeded once — a marker
 * in `seededFeatureSamples` keeps a later disable/re-enable (or a re-enable after
 * the demo was deleted) from resurrecting it — and best-effort, so a seeding
 * failure logs but never fails the toggle.
 */
export async function setWorkspaceFeature(
  workspace: WorkspaceContext,
  body: unknown,
): Promise<{ enabledFeatures: FeatureKey[]; disabledFeatures: FeatureKey[] }> {
  const input = featureToggleSchema.parse(body);
  if (!isSelfServiceFeature(input.feature)) {
    throw new ForbiddenError(`feature-not-self-service:${input.feature}`);
  }
  const db = getDb();
  const [row] = await db
    .select({ metadata: organization.metadata })
    .from(organization)
    .where(eq(organization.id, workspace.workspaceId))
    .limit(1);
  const meta = parseOrgMetadata(row?.metadata ?? null, workspace.workspaceSlug);
  const wasEnabled = meta.enabledFeatures.includes(input.feature);
  const next = applyFeatureToggle(meta, input.feature, input.enabled);

  // First-time enable of a feature with a worked example → seed it.
  const demoSample = (FEATURES[input.feature] as FeatureDef).demoSample;
  if (
    input.enabled &&
    !wasEnabled &&
    demoSample &&
    !meta.seededFeatureSamples.includes(input.feature)
  ) {
    try {
      const { seedFeatureSample } = await import('@/lib/sample-series/seed');
      await seedFeatureSample(input.feature, workspace.workspaceId, db);
      next.seededFeatureSamples = [...next.seededFeatureSamples, input.feature];
    } catch (err) {
      console.error(
        '[feature-sample] seeding failed for',
        input.feature,
        workspace.workspaceId,
        err,
      );
    }
  }

  await db
    .update(organization)
    .set({ metadata: serializeOrgMetadata(next) })
    .where(eq(organization.id, workspace.workspaceId));
  // Features decide which public pages exist and what the workspace listing
  // links to. The ones that do so today (competitor identity, rankings) are
  // operator-managed, but a self-service one could join them unnoticed, and a
  // toggle is rare enough to refresh on every change.
  if (next.enabledFeatures.includes(input.feature) !== wasEnabled) {
    await refreshPublicSite(workspace.workspaceId);
    // Some, such as prizes, decide which pages a series publishes.
    await forgetPublicationChecks(workspace.workspaceId);
  }
  return {
    enabledFeatures: next.enabledFeatures,
    disabledFeatures: next.disabledFeatures,
  };
}

async function readMetadata(workspace: WorkspaceContext) {
  const [row] = await getDb()
    .select({ metadata: organization.metadata })
    .from(organization)
    .where(eq(organization.id, workspace.workspaceId))
    .limit(1);
  return parseOrgMetadata(row?.metadata ?? null, workspace.workspaceSlug);
}

export async function getDirectorySettings(
  workspace: WorkspaceContext,
): Promise<DirectorySettings> {
  const meta = await readMetadata(workspace);
  return {
    kind: meta.kind,
    listed: listedInDirectory(meta),
    description: meta.directory?.description ?? '',
  };
}

/**
 * Set the active workspace's directory entry: whether it is listed, and its
 * description. A personal workspace is never listed, so it can't be opted in
 * (a 403, not a silent no-op). Logged to the activity feed — whether a club
 * is advertised is a decision the rest of its panel should be able to see —
 * and the directory and the workspace's own page, which gives search engines
 * the description, are brought up to date so the change shows at once.
 */
export async function setDirectorySettings(
  workspace: WorkspaceContext,
  body: unknown,
): Promise<DirectorySettings> {
  const input = directorySettingsSchema.parse(body);
  const meta = await readMetadata(workspace);
  if (meta.kind !== 'club') {
    throw new ForbiddenError('directory-club-only');
  }
  const before = await getDirectorySettings(workspace);
  const next = {
    ...meta,
    directory: {
      ...(input.listed ? {} : { unlisted: true }),
      ...(input.description ? { description: input.description } : {}),
    },
  };
  await getDb()
    .update(organization)
    .set({ metadata: serializeOrgMetadata(next) })
    .where(eq(organization.id, workspace.workspaceId));
  const after: DirectorySettings = {
    kind: meta.kind,
    listed: input.listed,
    description: input.description,
  };

  if (before.listed !== after.listed || before.description !== after.description) {
    await recordActivity(workspace, {
      action: 'publish.directory-updated',
      summary:
        before.listed !== after.listed
          ? after.listed
            ? 'Listed the workspace in the public directory'
            : 'Took the workspace out of the public directory'
          : 'Changed the workspace’s directory description',
    });
    await refreshPublicSiteIfPublished(workspace.workspaceId);
    await refreshPublicDirectory();
  }
  return after;
}

export async function getWorkspacePosition(
  workspace: WorkspaceContext,
): Promise<{ position: WorkspacePosition | null }> {
  return { position: await readWorkspacePosition(workspace.workspaceId) };
}

/** Set the active workspace's venue position, or clear it with null. Series
 *  already made keep the position they have. */
export async function setWorkspacePosition(
  workspace: WorkspaceContext,
  body: unknown,
): Promise<{ position: WorkspacePosition | null }> {
  const { position } = workspacePositionSchema.parse(body);
  const before = await readWorkspacePosition(workspace.workspaceId);
  if (before?.lat === position?.lat && before?.lng === position?.lng) return { position };
  await writeWorkspacePosition(workspace.workspaceId, position);
  await recordActivity(workspace, {
    action: 'publish.position-updated',
    summary: position
      ? before
        ? 'Changed the workspace’s venue position'
        : 'Set the workspace’s venue position'
      : 'Cleared the workspace’s venue position',
  });
  // The workspace's own page describes the club by it; the directory maps it.
  await refreshPublicSite(workspace.workspaceId);
  return { position };
}
