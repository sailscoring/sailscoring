import { listPublishedFiles } from '@/lib/api-handlers/published-files';
import type { PublishedFilesItem } from '@/lib/validation/published-files';
import { workspaceRoute } from '../../_lib/handler';

export const dynamic = 'force-dynamic';

// Every publication in the workspace with its stored pages and data file —
// what a mirror of the workspace's publications reads (an archive repo's
// scheduled copy). Orphans included; each file is fetched from its `url`.
export const GET = workspaceRoute<Record<string, never>, PublishedFilesItem[]>(
  async (_req, { workspace }) => listPublishedFiles(workspace),
);
