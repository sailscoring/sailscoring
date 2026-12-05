import { applyArchiveIdentities } from '@/lib/api-handlers/archive';
import { deferPublicSiteRefresh } from '@/lib/public-site/refresh';
import { workspaceRoute } from '../../_lib/handler';

export const dynamic = 'force-dynamic';

// Apply the archive repo's identity manifest + the scoped auto-pass
// (ADR-010, #283). Idempotent; archivist credential's jurisdiction.
// `?refresh=0` leaves the public site to a POST to /api/v1/archive/refresh.
export const POST = workspaceRoute<Record<string, never>, unknown>(
  async (req, { workspace }) => {
    if (new URL(req.url).searchParams.get('refresh') === '0') deferPublicSiteRefresh();
    return applyArchiveIdentities(workspace, await req.json());
  },
  { requires: 'archive-ingest' },
);
