import { getPageStates } from '@/lib/api-handlers/publish';
import type { PageStates } from '@/lib/types';
import { workspaceRoute } from '../../../../_lib/handler';

export const dynamic = 'force-dynamic';

type Params = { id: string };

// Every page of this series and whether publishing would change it — what the
// Publishing tab and the Publish dialog list, and what the line in the series
// header is drawn from. Its own request rather than part of the publication
// status, because answering it means building the series' pages, and none of
// them should wait on that to show what it already knows.
export const GET = workspaceRoute<Params, PageStates>(
  async (_req, { workspace, params }) => getPageStates(workspace, params.id),
);
