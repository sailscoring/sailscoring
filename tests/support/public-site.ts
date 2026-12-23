import { rebuildInstance } from '@/lib/public-site/refresh';

/**
 * Wait until `/p` shows the writes made so far.
 *
 * The map of public workspaces and the directory are shared by every
 * workspace in the database, and one rebuild of them runs at a time. A write
 * that finds one running leaves its change to that rebuild and returns, so
 * while other test files publish into the same database, `/p` can be a moment
 * behind a write that has returned. A workspace's first publish and a change
 * to its directory settings do wait to show, but rows a test inserts itself,
 * or a workspace it rebuilds itself, do not. Call this between the write and
 * the read that expects it.
 */
export async function settlePublicSite(): Promise<void> {
  await rebuildInstance({ wait: true });
}
