import { getPageStates } from '@/lib/api-handlers/publish';
import type { PublishPageStatus } from '@/lib/types';
import { workspaceRoute } from '../../../../_lib/handler';

export const dynamic = 'force-dynamic';

type Params = { id: string };

// Every page of this series and whether publishing would change it — what the
// Publishing tab and the Publish dialog list. Its own request rather than part
// of the publication status, because answering it means building the series'
// pages, and neither should wait on that to show what it already knows.
export const GET = workspaceRoute<Params, PublishPageStatus[]>(
  async (_req, { workspace, params }) => getPageStates(workspace, params.id),
);
