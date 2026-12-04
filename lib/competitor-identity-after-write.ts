import 'server-only';

import { and, eq, isNotNull } from 'drizzle-orm';

import {
  relinkIdentitiesBestEffort,
  sweepOrphanIdentitiesBestEffort,
} from '@/lib/competitor-identity-reconcile';
import { workspaceHasCompetitors } from '@/lib/competitor-identity-repository';
import { getDb } from '@/lib/db/client';
import { competitorIdentities } from '@/lib/db/schema/series';
import { anyCompetitorPublished } from '@/lib/published-repository';
import { refreshPublicSite } from '@/lib/public-site/refresh';

/**
 * The identity passes a handler runs after its own write commits: the lazy
 * relink after competitors are written, the orphan sweep after they're
 * deleted. Both are best effort and never fail the write they follow.
 *
 * They also keep the public pages honest, which show the public site
 * snapshot until something refreshes it. The workspace listing links to the competitor index
 * only while the workspace has a competitor to show, so the link appears with
 * the first identity and goes with the last. The competitor pages and ranking
 * ladders show published placings under the identity each competitor is
 * linked to, so a pass that links a competitor already published changes
 * them. These refresh on exactly those changes, not on every pass: the lazy
 * relink runs after every competitor write on race day, and a competitor
 * entered since the last publish isn't on any public page yet.
 */

/** Relink after competitors were written. */
export async function relinkIdentitiesAfterCompetitorWrite(workspaceId: string): Promise<void> {
  const result = await relinkIdentitiesBestEffort(workspaceId);
  if (!result || result.linkedCompetitorIds.length === 0) return;
  // Only the first identities make the listing's link appear. If there were
  // already others, nothing on the listing changed.
  if (
    (result.identitiesCreated > 0 &&
      (await isFirstIdentities(workspaceId, result.identitiesCreated))) ||
    (await anyCompetitorPublished(result.linkedCompetitorIds))
  ) {
    await refreshPublicSite(workspaceId);
  }
}

/** Sweep the identities that a delete left with no competitors. */
export async function sweepIdentitiesAfterCompetitorDelete(workspaceId: string): Promise<void> {
  const removed = await sweepOrphanIdentitiesBestEffort(workspaceId);
  if (removed > 0 && !(await workspaceHasCompetitors(workspaceId))) {
    await refreshPublicSite(workspaceId);
  }
}

/** Whether the identities a pass just created are the workspace's only
 *  ones that have a slug. Reads at most one row more than were created. */
async function isFirstIdentities(workspaceId: string, created: number): Promise<boolean> {
  const rows = await getDb()
    .select({ id: competitorIdentities.id })
    .from(competitorIdentities)
    .where(
      and(
        eq(competitorIdentities.workspaceId, workspaceId),
        isNotNull(competitorIdentities.slug),
      ),
    )
    .limit(created + 1);
  return rows.length <= created;
}
