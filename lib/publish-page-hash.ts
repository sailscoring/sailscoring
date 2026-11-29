import { contentHash } from './publishing';
import { provisionalAsOf } from './results-renderer';

/** What a page's "provisional as of" time is replaced by before hashing. */
const AS_OF_PLACEHOLDER = '\u0000as-of\u0000';

/**
 * A published page's content hash: SHA-256 over its HTML with the
 * "provisional as of" time it was built with replaced by a fixed string.
 *
 * Stored with each page when it is published, and compared against the hash
 * of the page built now to say whether publishing would change it. Two builds
 * of the same results minutes apart differ only in that time, and a page
 * whose only change is the time it was built has not changed.
 */
export function pageContentHash(html: string, generatedAt: Date): Promise<string> {
  return contentHash([html.split(provisionalAsOf(generatedAt)).join(AS_OF_PLACEHOLDER)]);
}
