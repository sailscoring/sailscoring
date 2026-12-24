import { getWorkspacePosition, setWorkspacePosition } from '@/lib/api-handlers/workspace';
import { workspaceRoute } from '../../_lib/handler';

export const dynamic = 'force-dynamic';

// The active workspace's venue position: `{ position: { lat, lng } | null }`.
// Any member can read it, since a series' settings offer it.
export const GET = workspaceRoute<Record<string, never>, unknown>(
  async (_req, { workspace }) => getWorkspacePosition(workspace),
);

export const PUT = workspaceRoute<Record<string, never>, unknown>(
  async (req, { workspace }) => setWorkspacePosition(workspace, await req.json()),
  { requires: 'manage-workspace' },
);
