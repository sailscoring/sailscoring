import { refreshPublicSiteOrThrow } from '@/lib/public-site/refresh';
import { workspaceRoute } from '../../_lib/handler';

export const dynamic = 'force-dynamic';

// Bring the workspace's public site up to date once an archive run that
// pushed with `?refresh=0` is done: one rebuild for the run, not one per
// document. Rebuilds only what changed, so a run that changed nothing costs
// a few digest queries. A refresh that fails is a 503, not a success with the
// pages missing: the CLI tries it again.
export const POST = workspaceRoute<Record<string, never>, unknown>(
  async (_req, { workspace }) => {
    await refreshPublicSiteOrThrow(workspace.workspaceId);
  },
  { requires: 'archive-ingest' },
);
