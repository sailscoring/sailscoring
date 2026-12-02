import 'server-only';

import { and, eq } from 'drizzle-orm';

import { BadRequestError, NotFoundError } from '@/app/api/v1/_lib/handler';
import {
  relinkIdentitiesAfterCompetitorWrite,
  sweepIdentitiesAfterCompetitorDelete,
} from '@/lib/competitor-identity-after-write';
import { trackChange } from '@/lib/revision-log';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';
import { getDb } from '@/lib/db/client';
import * as schema from '@/lib/db/schema';
import { createRepos } from '@/lib/postgres-repository';
import { purgePublishedCacheForSeries } from '@/lib/published-repository';
import {
  assertCompetitorWritable,
  assertSeriesWritable,
} from '@/lib/api-handlers/series-access';
import {
  competitorInputSchema,
  competitorsBulkInputSchema,
  competitorsBulkSetSchema,
  competitorsDeleteInputSchema,
  handicapBulkUpdateSchema,
} from '@/lib/validation/competitor';
import {
  COMPETITOR_FIELD_LABELS,
  subdivisionAxisLabel,
} from '@/lib/competitor-fields';
import type { CompetitorFieldPatch } from '@/lib/repository';
import type { AuditStamp, Competitor, RaceRatingOverride } from '@/lib/types';

async function assertSeriesInWorkspace(
  workspace: WorkspaceContext,
  seriesId: string,
): Promise<void> {
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  const series = await repos.series.get(seriesId);
  if (!series) throw new NotFoundError('series');
}

export async function listCompetitors(
  workspace: WorkspaceContext,
  seriesId: string,
): Promise<Competitor[]> {
  await assertSeriesInWorkspace(workspace, seriesId);
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  return repos.competitors.listBySeries(seriesId);
}

export async function getCompetitor(
  workspace: WorkspaceContext,
  seriesId: string,
  competitorId: string,
): Promise<Competitor> {
  await assertSeriesInWorkspace(workspace, seriesId);
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  const competitor = await repos.competitors.get(competitorId);
  if (!competitor || competitor.seriesId !== seriesId) {
    throw new NotFoundError('competitor');
  }
  return competitor;
}

export async function putCompetitor(
  workspace: WorkspaceContext,
  seriesId: string,
  pathCompetitorId: string,
  body: unknown,
  opts?: { expectedVersion?: number },
): Promise<Competitor> {
  await assertSeriesWritable(workspace, seriesId);
  const input = competitorInputSchema.parse(body);
  const id = input.id ?? pathCompetitorId;
  if (id !== pathCompetitorId) throw new NotFoundError('competitor id mismatch');
  if (input.seriesId !== seriesId) throw new NotFoundError('competitor series mismatch');
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  const existing = await repos.competitors.get(id);
  const saved = await repos.competitors.save(
    { ...input, id },
    { expectedVersion: opts?.expectedVersion, updatedBy: workspace.userId },
  );
  await trackChange(workspace, {
    action: 'competitor.updated',
    seriesId,
    summary: `${existing ? 'Updated' : 'Added'} competitor ${saved.sailNumber}`,
    sessionKey: 'competitors',
    dedupeKey: `competitor:${id}`,
  });
  // Lazy identity population (#222): resolve the row's cross-series identity
  // at the point it enters the series. No-op unless the workspace has adopted
  // the identity spine.
  await relinkIdentitiesAfterCompetitorWrite(workspace.workspaceId);
  return saved;
}

export async function deleteCompetitor(
  workspace: WorkspaceContext,
  seriesId: string,
  competitorId: string,
): Promise<void> {
  await assertSeriesWritable(workspace, seriesId);
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  const existing = await repos.competitors.get(competitorId);
  if (!existing || existing.seriesId !== seriesId) return;
  await repos.competitors.delete(competitorId);
  await sweepIdentitiesAfterCompetitorDelete(workspace.workspaceId);
  await purgePublishedCacheForSeries(workspace.workspaceId, seriesId);
  await trackChange(workspace, {
    action: 'competitor.deleted',
    seriesId,
    summary: `Removed competitor ${existing.sailNumber}`,
    sessionKey: 'competitors',
  });
}

/**
 * Bulk upsert. The body is `{ competitors: Competitor[] }`. All
 * competitors must share the path's seriesId; mixed-series batches are
 * rejected.
 */
export async function bulkPutCompetitors(
  workspace: WorkspaceContext,
  seriesId: string,
  body: unknown,
): Promise<{ count: number }> {
  await assertSeriesWritable(workspace, seriesId);
  const input = competitorsBulkInputSchema.parse(body);
  for (const c of input.competitors) {
    if (c.seriesId !== seriesId) {
      throw new NotFoundError('bulk competitor series mismatch');
    }
  }
  const competitors: Competitor[] = input.competitors.map((c) => ({
    ...c,
    id: c.id ?? crypto.randomUUID(),
  }));
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  await repos.competitors.saveMany(competitors, { updatedBy: workspace.userId });
  const n = competitors.length;
  await trackChange(workspace, {
    action: 'competitors.imported',
    seriesId,
    summary: `Imported ${n} competitor${n === 1 ? '' : 's'}`,
    sessionKey: 'competitors',
  });
  // Lazy identity population (#222). This is the import choke point: CSV,
  // Sailwave, and client-side `.sailscoring` imports all land here.
  await relinkIdentitiesAfterCompetitorWrite(workspace.workspaceId);
  return { count: competitors.length };
}

/**
 * Bulk handicap update for the Update Handicaps dialog (#144). Writes
 * only the listed handicap fields on each competitor; non-handicap
 * fields are untouched. The whole batch runs in one Drizzle transaction,
 * so a `ConflictError` on any row rolls the lot back — the dialog asks
 * the scorer to refresh and try again rather than partially applying.
 *
 * Each row carries an `expectedVersion`; the repo's per-row CAS surfaces
 * the standard 409 detail (`currentVersion`, `actor`) for whichever row
 * lost the race.
 */
export async function bulkUpdateHandicaps(
  workspace: WorkspaceContext,
  seriesId: string,
  body: unknown,
): Promise<{ updated: Competitor[] }> {
  await assertSeriesWritable(workspace, seriesId);
  const { updates, freezeScoredRaces } = handicapBulkUpdateSchema.parse(body);

  const db = getDb();
  const updated: Competitor[] = [];
  let addedToFleet = 0;
  let removedFromFleet = 0;
  let frozenRaces = 0;
  await db.transaction(async (tx) => {
    const repos = createRepos({ db: tx, workspaceId: workspace.workspaceId });

    // Validate any fleet-add targets up front: every id must be a fleet of
    // this series (fleetIds is otherwise only shape-validated).
    const wantsFleetChange = updates.some(
      (u) =>
        (u.addFleetIds && u.addFleetIds.length > 0) ||
        (u.removeFleetIds && u.removeFleetIds.length > 0),
    );
    const seriesFleetIds = wantsFleetChange
      ? new Set((await repos.fleets.listBySeries(seriesId)).map((f) => f.id))
      : new Set<string>();

    // Freeze-past: when a static rating changes, pin the boat's already-scored
    // races to the *old* value with per-race overrides. Load the series' races,
    // finishes and existing overrides once, up front.
    const newOverrides: RaceRatingOverride[] = [];
    let scoredRacesByComp = new Map<string, string[]>(); // competitorId → raceIds with a finish
    let existingOverrideKeys = new Set<string>(); // `${raceId}:${competitorId}:${field}`
    if (freezeScoredRaces) {
      const [races, finishes] = await Promise.all([
        repos.races.listBySeries(seriesId),
        repos.finishes.listBySeries(seriesId),
      ]);
      const raceIds = races.map((r) => r.id);
      const overrides = await repos.raceRatingOverrides.listByRaces(raceIds);
      existingOverrideKeys = new Set(overrides.map((o) => `${o.raceId}:${o.competitorId}:${o.field}`));
      scoredRacesByComp = new Map();
      for (const f of finishes) {
        if (!f.competitorId) continue;
        const list = scoredRacesByComp.get(f.competitorId) ?? [];
        list.push(f.raceId);
        scoredRacesByComp.set(f.competitorId, list);
      }
    }

    for (const u of updates) {
      const existing = await repos.competitors.get(u.competitorId);
      if (!existing || existing.seriesId !== seriesId) {
        throw new NotFoundError('competitor');
      }
      // Union in any fleet additions (#170), keeping membership a set.
      let fleetIds = existing.fleetIds;
      if (u.addFleetIds && u.addFleetIds.length > 0) {
        for (const fid of u.addFleetIds) {
          if (!seriesFleetIds.has(fid)) {
            throw new BadRequestError(`fleet ${fid} is not in this series`);
          }
        }
        const merged = new Set([...existing.fleetIds, ...u.addFleetIds]);
        if (merged.size !== existing.fleetIds.length) addedToFleet++;
        fleetIds = [...merged];
      }
      // …and subtract any removals, after the additions so a single update
      // that does both lands on the intended membership.
      if (u.removeFleetIds && u.removeFleetIds.length > 0) {
        for (const fid of u.removeFleetIds) {
          if (!seriesFleetIds.has(fid)) {
            throw new BadRequestError(`fleet ${fid} is not in this series`);
          }
        }
        const drop = new Set(u.removeFleetIds);
        const kept = fleetIds.filter((id) => !drop.has(id));
        if (kept.length !== fleetIds.length) removedFromFleet++;
        fleetIds = kept;
      }
      // Build the next row by merging only the supplied handicap fields.
      // `undefined` means "not in this update" and leaves the field alone.
      const next: Competitor = {
        ...existing,
        fleetIds,
        ...(u.ircTcc !== undefined ? { ircTcc: u.ircTcc } : {}),
        ...(u.vprsTcc !== undefined ? { vprsTcc: u.vprsTcc } : {}),
        ...(u.fixedTcf !== undefined ? { fixedTcf: u.fixedTcf } : {}),
        ...(u.pyNumber !== undefined ? { pyNumber: u.pyNumber } : {}),
        ...(u.ytcNumber !== undefined ? { ytcNumber: u.ytcNumber } : {}),
        ...(u.nhcStartingTcf !== undefined ? { nhcStartingTcf: u.nhcStartingTcf } : {}),
        ...(u.echoStartingTcf !== undefined ? { echoStartingTcf: u.echoStartingTcf } : {}),
        ...(u.orcCert !== undefined ? { orcCert: u.orcCert } : {}),
        ...(u.ircCert !== undefined ? { ircCert: u.ircCert } : {}),
        ...(u.ircSecondaryTcc !== undefined ? { ircSecondaryTcc: u.ircSecondaryTcc ?? undefined } : {}),
        ...(u.ircSecondaryCert !== undefined ? { ircSecondaryCert: u.ircSecondaryCert ?? undefined } : {}),
        ...(u.boatClass !== undefined ? { boatClass: u.boatClass } : {}),
      };
      // Freeze-past: for each static rating that actually changes, pin the
      // boat's already-scored races to the OLD value (unless already pinned).
      if (freezeScoredRaces) {
        const fields: RaceRatingOverride['field'][] = ['ircTcc', 'pyNumber', 'vprsTcc', 'fixedTcf', 'ytcNumber'];
        for (const field of fields) {
          const oldValue = existing[field];
          const newValue = u[field];
          if (newValue === undefined || oldValue == null || oldValue === newValue) continue;
          for (const raceId of scoredRacesByComp.get(u.competitorId) ?? []) {
            const key = `${raceId}:${u.competitorId}:${field}`;
            if (existingOverrideKeys.has(key)) continue;
            existingOverrideKeys.add(key);
            newOverrides.push({ id: crypto.randomUUID(), raceId, competitorId: u.competitorId, field, value: oldValue });
          }
        }
      }

      const saved = await repos.competitors.save(next, {
        expectedVersion: u.expectedVersion,
        updatedBy: workspace.userId,
      });
      updated.push(saved);
    }

    if (newOverrides.length > 0) {
      await repos.raceRatingOverrides.saveMany(newOverrides, { updatedBy: workspace.userId });
      frozenRaces = newOverrides.length;
    }
  });
  const n = updated.length;
  const parts = [`Updated handicaps for ${n} competitor${n === 1 ? '' : 's'}`];
  if (addedToFleet > 0) parts.push(`added ${addedToFleet} to a fleet`);
  if (removedFromFleet > 0) parts.push(`removed ${removedFromFleet} from a fleet`);
  if (frozenRaces > 0) parts.push(`froze ${frozenRaces} scored race${frozenRaces === 1 ? '' : 's'} on the old rating`);
  await trackChange(workspace, {
    action: 'competitors.handicaps_updated',
    seriesId,
    summary: parts.join('; '),
    sessionKey: 'competitors',
  });
  return { updated };
}

/**
 * Bulk field set: PATCH with `{ ids, set }` writes one descriptive field to
 * one value across the selection — the "Set field…" action behind the
 * multi-select toolbar. Ids not belonging to the series (or workspace) are
 * ignored rather than erroring, so a stale selection can't block the rest of
 * the batch. The whole batch records a single activity entry.
 *
 * `set.fleet` is an add/remove of fleet membership rather than a value
 * write. The targets are narrowed to rows the op actually changes (no
 * version bumps for boats already in — or not in — the fleet); on remove,
 * boats whose only fleet is the target are skipped and counted, since a
 * competitor must belong to at least one fleet; on add, the batch is
 * rejected if it would duplicate a sail number within the fleet, mirroring
 * the competitor form's rule.
 */
export async function updateCompetitors(
  workspace: WorkspaceContext,
  seriesId: string,
  body: unknown,
): Promise<{ count: number; skipped?: number }> {
  await assertSeriesWritable(workspace, seriesId);
  const input = competitorsBulkSetSchema.parse(body);
  const repos = createRepos({ workspaceId: workspace.workspaceId });

  if (input.set.fleet !== undefined) {
    return updateCompetitorsFleet(workspace, seriesId, input.ids, input.set.fleet);
  }

  const { set } = input;
  if (set.excluded !== undefined) {
    return setCompetitorsExcluded(workspace, seriesId, input.ids, set.excluded);
  }
  let patch: CompetitorFieldPatch;
  let fieldLabel: string;
  if (set.subdivision !== undefined) {
    const series = await repos.series.get(seriesId);
    const axis = (series?.subdivisionAxes ?? []).find(
      (a) => a.id === set.subdivision!.axisId,
    );
    if (!axis) throw new BadRequestError('unknown subdivision axis');
    patch = { field: 'subdivision', axisId: axis.id, value: set.subdivision.value.trim() };
    fieldLabel = subdivisionAxisLabel(axis);
  } else if (set.gender !== undefined) {
    patch = { field: 'gender', value: set.gender };
    fieldLabel = COMPETITOR_FIELD_LABELS.gender;
  } else {
    const field =
      set.club !== undefined ? 'club' : set.boatClass !== undefined ? 'boatClass' : 'nationality';
    patch = { field, value: (set[field] ?? '').trim() };
    fieldLabel = COMPETITOR_FIELD_LABELS[field];
  }

  const existing = await repos.competitors.listBySeries(seriesId);
  const wanted = new Set(input.ids);
  const targets = existing.filter((c) => wanted.has(c.id));
  if (targets.length === 0) return { count: 0 };
  await repos.competitors.updateMany(
    seriesId,
    targets.map((c) => c.id),
    patch,
    { updatedBy: workspace.userId },
  );
  const n = targets.length;
  const noun = `${n} competitor${n === 1 ? '' : 's'}`;
  await trackChange(workspace, {
    action: 'competitors.updated',
    seriesId,
    summary: patch.value
      ? `Set ${fieldLabel.toLowerCase()} to "${patch.value}" for ${noun}`
      : `Cleared ${fieldLabel.toLowerCase()} for ${noun}`,
    sessionKey: 'competitors',
  });
  return { count: n };
}

/** Exclude a set of boats from the series, or bring them back in. Boats already
 *  in the requested state are left alone so the activity summary counts only
 *  what changed. */
async function setCompetitorsExcluded(
  workspace: WorkspaceContext,
  seriesId: string,
  ids: string[],
  excluded: boolean,
): Promise<{ count: number }> {
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  const existing = await repos.competitors.listBySeries(seriesId);
  const wanted = new Set(ids);
  const targets = existing.filter((c) => wanted.has(c.id) && (c.excluded ?? false) !== excluded);
  if (targets.length === 0) return { count: 0 };
  await repos.competitors.updateMany(
    seriesId,
    targets.map((c) => c.id),
    { field: 'excluded', value: excluded },
    { updatedBy: workspace.userId },
  );
  const n = targets.length;
  const noun = `${n} competitor${n === 1 ? '' : 's'}`;
  await trackChange(workspace, {
    action: 'competitors.updated',
    seriesId,
    summary: excluded ? `Excluded ${noun} from the series` : `Included ${noun} in the series`,
    sessionKey: 'competitors',
  });
  return { count: n };
}

async function updateCompetitorsFleet(
  workspace: WorkspaceContext,
  seriesId: string,
  ids: string[],
  { fleetId, op }: { fleetId: string; op: 'add' | 'remove' },
): Promise<{ count: number; skipped: number }> {
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  const fleet = (await repos.fleets.listBySeries(seriesId)).find((f) => f.id === fleetId);
  if (!fleet) throw new BadRequestError('unknown fleet');

  const existing = await repos.competitors.listBySeries(seriesId);
  const wanted = new Set(ids);
  const requested = existing.filter((c) => wanted.has(c.id));
  let targets: Competitor[];
  let skipped = 0;
  if (op === 'add') {
    targets = requested.filter((c) => !c.fleetIds.includes(fleetId));
    // Reject the batch if the add would put two boats with the same sail
    // number in the fleet — either against boats already there or between
    // two boats being added together.
    const inFleet = new Set(
      existing
        .filter((c) => c.fleetIds.includes(fleetId))
        .map((c) => c.sailNumber.trim().toUpperCase()),
    );
    const collisions = new Set<string>();
    for (const c of targets) {
      const sail = c.sailNumber.trim().toUpperCase();
      if (inFleet.has(sail)) collisions.add(sail);
      inFleet.add(sail);
    }
    if (collisions.size > 0) {
      throw new BadRequestError(
        `would duplicate sail number${collisions.size === 1 ? '' : 's'} in fleet ${fleet.name}: ${[...collisions].sort().join(', ')}`,
      );
    }
  } else {
    const members = requested.filter((c) => c.fleetIds.includes(fleetId));
    targets = members.filter((c) => c.fleetIds.length > 1);
    skipped = members.length - targets.length;
  }
  if (targets.length === 0) return { count: 0, skipped };

  await repos.competitors.updateMany(
    seriesId,
    targets.map((c) => c.id),
    { field: 'fleet', fleetId, op },
    { updatedBy: workspace.userId },
  );
  const n = targets.length;
  const noun = `${n} competitor${n === 1 ? '' : 's'}`;
  await trackChange(workspace, {
    action: 'competitors.updated',
    seriesId,
    summary:
      op === 'add'
        ? `Added ${noun} to fleet "${fleet.name}"`
        : `Removed ${noun} from fleet "${fleet.name}"`,
    sessionKey: 'competitors',
  });
  return { count: n, skipped };
}

/**
 * Collection delete: DELETE /api/v1/series/:id/competitors — drop every
 * competitor in the series in one round-trip. The repo method is
 * workspace-scoped, so `assertSeriesInWorkspace` is the tenancy check.
 */
/**
 * Selective batch delete: DELETE with an `{ ids }` body. Ids not belonging
 * to the series (or workspace) are ignored rather than erroring, so a stale
 * selection can't block the rest of the batch. Each deleted competitor's
 * finishes cascade away with the row. The whole batch records a single
 * activity entry, not one per competitor.
 */
export async function deleteCompetitors(
  workspace: WorkspaceContext,
  seriesId: string,
  body: unknown,
): Promise<{ count: number }> {
  await assertSeriesWritable(workspace, seriesId);
  const input = competitorsDeleteInputSchema.parse(body);
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  const existing = await repos.competitors.listBySeries(seriesId);
  const wanted = new Set(input.ids);
  const targets = existing.filter((c) => wanted.has(c.id));
  if (targets.length === 0) return { count: 0 };
  await repos.competitors.deleteMany(seriesId, targets.map((c) => c.id));
  await sweepIdentitiesAfterCompetitorDelete(workspace.workspaceId);
  await purgePublishedCacheForSeries(workspace.workspaceId, seriesId);
  await trackChange(workspace, {
    action: 'competitors.deleted',
    seriesId,
    summary:
      targets.length === 1
        ? `Removed competitor ${targets[0].sailNumber}`
        : `Removed ${targets.length} competitors`,
    sessionKey: 'competitors',
  });
  return { count: targets.length };
}

export async function bulkDeleteCompetitors(
  workspace: WorkspaceContext,
  seriesId: string,
): Promise<void> {
  await assertSeriesWritable(workspace, seriesId);
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  await repos.competitors.deleteBySeries(seriesId);
  await purgePublishedCacheForSeries(workspace.workspaceId, seriesId);
  await trackChange(workspace, {
    action: 'competitors.cleared',
    seriesId,
    summary: 'Cleared all competitors',
    sessionKey: 'competitors',
  });
}

/**
 * Flat lookup: GET /api/v1/competitors/:id. Tenancy is enforced by the
 * repository layer (competitors.workspace_id is denormalised onto the
 * row); cross-workspace ids return 404. Symmetrical with `getRaceFlat`.
 */
export async function getCompetitorFlat(
  workspace: WorkspaceContext,
  id: string,
): Promise<Competitor | undefined> {
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  return repos.competitors.get(id);
}

/** Flat delete: DELETE /api/v1/competitors/:id. Cross-workspace ids are no-ops. */
export async function deleteCompetitorFlat(
  workspace: WorkspaceContext,
  id: string,
): Promise<void> {
  await assertCompetitorWritable(workspace, id);
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  const existing = await repos.competitors.get(id);
  if (!existing) return;
  await repos.competitors.delete(id);
  await purgePublishedCacheForSeries(workspace.workspaceId, existing.seriesId);
  await trackChange(workspace, {
    action: 'competitor.deleted',
    seriesId: existing.seriesId,
    summary: `Removed competitor ${existing.sailNumber}`,
    sessionKey: 'competitors',
  });
}

/**
 * "Who last edited this" stamp for the competitor edit dialog (#153). Reads the
 * row's server-managed `updated_at` / `updated_by` and resolves the actor's
 * display name — the passive companion to the conflict dialog's actor line,
 * which only appears on a 409. Its own endpoint so it doesn't bloat the
 * Competitor DTO (and its file/CSV/JSON round-trips).
 */
export async function getCompetitorAudit(
  workspace: WorkspaceContext,
  id: string,
): Promise<AuditStamp> {
  const db = getDb();
  const [row] = await db
    .select({
      updatedAt: schema.competitors.updatedAt,
      updatedBy: schema.competitors.updatedBy,
    })
    .from(schema.competitors)
    .where(
      and(
        eq(schema.competitors.id, id),
        eq(schema.competitors.workspaceId, workspace.workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new NotFoundError('competitor');

  let actor: AuditStamp['actor'] = null;
  if (row.updatedBy) {
    const [u] = await db
      .select({ id: schema.user.id, email: schema.user.email, name: schema.user.name })
      .from(schema.user)
      .where(eq(schema.user.id, row.updatedBy))
      .limit(1);
    actor = u
      ? {
          id: u.id,
          email: u.email,
          displayName: u.name && u.name.trim().length > 0 ? u.name : undefined,
        }
      : { id: row.updatedBy };
  }

  return { updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null, actor };
}
