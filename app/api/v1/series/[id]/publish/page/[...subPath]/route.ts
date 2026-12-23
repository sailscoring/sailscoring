import { movePage, retractPage } from '@/lib/api-handlers/publish';
import type { PublishResult } from '@/lib/types';
import { movePageInputSchema } from '@/lib/validation/publish';
import { readJson, workspaceRoute } from '../../../../../_lib/handler';

export const dynamic = 'force-dynamic';

type Params = { id: string; subPath: string[] };

// Move one live page to a new URL. Body: `{ segment }`, the new last segment
// of its path; the old URL stops working.
export const PATCH = workspaceRoute<Params, PublishResult>(
  async (req, { workspace, params }) => {
    const input = await readJson(req, movePageInputSchema);
    return movePage(workspace, params.id, params.subPath.join('/'), input);
  },
  { requires: 'score' },
);

// Retract one page of this series' publication, leaving the rest of it live.
//
// Its own route rather than a parameter on the publication's DELETE: a dropped
// or mistyped parameter there would mean "unpublish everything", and the two
// requests should not be one keystroke apart. The target is a path rather than
// a query string because a sub-series page's sub-path carries a slash
// (`{block}/{leaf}`).
export const DELETE = workspaceRoute<Params, void>(
  async (_req, { workspace, params }) => {
    await retractPage(workspace, params.id, params.subPath.join('/'));
  },
  { requires: 'score' },
);
