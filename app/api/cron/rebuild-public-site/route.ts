import { rebuildAllPublicSites } from '@/lib/public-site/refresh';

export const dynamic = 'force-dynamic';

/**
 * Daily Vercel cron that rebuilds every workspace's public site snapshot from
 * scratch, the `/p` pages' only source. Every writer the app knows of
 * refreshes the snapshot itself; this catches the one that doesn't — a
 * migration, a script run without a Blob token, a write path added later —
 * so a page left stale by a missed refresh is put right within a day. Only
 * the workspaces whose snapshot actually changed are purged from the CDN.
 *
 * Schedule lives in `vercel.json`. Vercel injects
 * `Authorization: Bearer ${CRON_SECRET}`; any other caller is rejected.
 */
export async function GET(req: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ error: 'cron-secret-missing' }, { status: 503 });
  }
  if (req.headers.get('authorization') !== `Bearer ${secret}`) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  const { changed } = await rebuildAllPublicSites();
  if (changed.length > 0) {
    // A forced rebuild that changes anything means some writer missed its
    // refresh: worth seeing in the logs.
    console.warn(`public site rebuild: ${changed.length} workspace(s) were stale`, changed);
  }
  return Response.json({ changed });
}
