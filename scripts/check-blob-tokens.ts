/**
 * Fail a build that would deploy an app unable to read its own files: one with
 * the public Blob store's token and not the private one's. Every `/p` page and
 * every publish would then fail, so it is better that the deployment does and
 * the one before it stays up. Runs first in `vercel-build`, before the
 * migrations. A build with neither token (a preview) passes.
 */
import { blobTokenProblem } from '../lib/blob-tokens';

const problem = blobTokenProblem();
if (problem) {
  console.error(problem);
  process.exit(1);
}
