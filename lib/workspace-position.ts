import 'server-only';

import { eq } from 'drizzle-orm';

import { getDb } from '@/lib/db/client';
import { organization } from '@/lib/db/schema/auth';
import {
  parseOrgMetadata,
  serializeOrgMetadata,
  type WorkspacePosition,
} from '@/lib/features';

/**
 * The workspace's venue position: where the club sails from. A new series
 * starts with a copy of it, and it places the club on the public directory's
 * map and in its schema.org description. Kept in `organization.metadata`,
 * beside the directory entry.
 */

async function readMetadata(workspaceId: string) {
  const [row] = await getDb()
    .select({ metadata: organization.metadata, slug: organization.slug })
    .from(organization)
    .where(eq(organization.id, workspaceId))
    .limit(1);
  return parseOrgMetadata(row?.metadata ?? null, row?.slug);
}

export async function readWorkspacePosition(
  workspaceId: string,
): Promise<WorkspacePosition | null> {
  return (await readMetadata(workspaceId)).position ?? null;
}

/** Store the position, or clear it with null. The caller refreshes the
 *  public pages that show it. */
export async function writeWorkspacePosition(
  workspaceId: string,
  position: WorkspacePosition | null,
): Promise<void> {
  const meta = { ...(await readMetadata(workspaceId)), position: position ?? undefined };
  await getDb()
    .update(organization)
    .set({ metadata: serializeOrgMetadata(meta) })
    .where(eq(organization.id, workspaceId));
}
