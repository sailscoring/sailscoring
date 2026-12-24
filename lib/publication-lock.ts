import 'server-only';

import { withLock } from './db/advisory-lock';
import { withPublicSiteRefresh } from './public-site/refresh';

/** How long a change to a publication waits for one already being made. */
const PUBLICATION_WAIT_MS = 60_000;

/**
 * Run `fn`, which reads a series' publication and writes it back changed, with
 * no other such change to the same publication running.
 *
 * Every publish, page removal, page move and unpublish goes through this. Each
 * carries over what it doesn't change, in the row and in the published results
 * API's stored view, and deletes the files it replaces. Two that overlapped
 * would each carry over what the other was replacing, leaving the older of the
 * two in place, or a page whose file has gone. So `fn` must do its reading
 * inside.
 *
 * `key` is the series' id, since a first publish has no publication to name
 * yet, or the publication's own id once its series has been deleted. The
 * public site refresh is made after the lock is let go: it doesn't need it,
 * and the next publish shouldn't wait for it.
 */
export function withPublicationLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  return withPublicSiteRefresh(() => withLock(`publication:${key}`, PUBLICATION_WAIT_MS, fn));
}
