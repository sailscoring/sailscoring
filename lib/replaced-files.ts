import 'server-only';

import { deletePublishedHtml } from './blob-storage';
import { mapWithConcurrency } from './concurrency';

const DELETE_CONCURRENCY = 16;

/**
 * Delete published files that nothing refers to any more, by the locators
 * their writes returned. For after the publication's row is saved: the change
 * is already live, so a file that can't be deleted is logged and left behind
 * rather than failing it. The log names the file, since no record of it
 * remains anywhere else.
 *
 * Not for unpublishing, which deletes its files before the row that lists
 * them, and has to fail so that trying again can finish the job.
 */
export async function deleteReplacedFiles(locators: readonly string[]): Promise<void> {
  await mapWithConcurrency(locators, DELETE_CONCURRENCY, async (locator) => {
    try {
      await deletePublishedHtml(locator);
    } catch (err) {
      console.error(`could not delete ${locator}, which is no longer used (non-fatal):`, err);
    }
  });
}
