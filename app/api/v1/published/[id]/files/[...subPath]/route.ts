import { readPublishedFile } from '@/lib/api-handlers/published-files';
import { workspaceRoute } from '../../../../_lib/handler';

export const dynamic = 'force-dynamic';

type Params = { id: string; subPath: string[] };

// One stored file of a publication — a page's HTML or its data file — as it
// was published: without the navigation or footer the public page adds.
export const GET = workspaceRoute<Params, Response>(
  async (_req, { workspace, params }) =>
    readPublishedFile(workspace, params.id, params.subPath.join('/')),
);
