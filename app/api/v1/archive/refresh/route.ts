import { refreshPublicSite } from '@/lib/public-site/refresh';
import { workspaceRoute } from '../../_lib/handler';

export const dynamic = 'force-dynamic';

// Bring the workspace's public site up to date once an archive run that
// pushed with `?refresh=0` is done: one rebuild for the run, not one per
// document. Rebuilds only what changed, so a run that changed nothing costs
// a few digest queries.
export const POST = workspaceRoute<Record<string, never>, unknown>(
  async (_req, { workspace }) => {
    await refreshPublicSite(workspace.workspaceId);
  },
  { requires: 'archive-ingest' },
);
