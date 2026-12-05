import 'server-only';

import {
  competitorKey,
  contentKey,
  directoryKey,
  navKey,
  SITE_FORMAT_VERSION,
  workspacesKey,
  type ContentRef,
  type SiteCompetitor,
  type SiteDirectory,
  type SiteNav,
  type SiteWorkspaces,
} from './format';
import type { CareerArc } from '../career-arc';
import { readContent, readCurrent, readFresh } from './store';

/**
 * Reading the public site snapshot (#792) — the only thing the `/p` route
 * reads. No query: a workspace's pages come from its nav and the content
 * objects the nav names.
 *
 * The one exception is a snapshot that isn't there at all: the first request
 * after the deploy that introduced it, or a new format version, before the
 * rebuild has run. That builds it from Postgres there and then, and says so
 * in the log; in steady state it never happens.
 */

/** A workspace's nav, with an ETag that changes whenever the nav does. */
export interface NavRead {
  nav: SiteNav;
  etag: string;
}

/** The nav of the workspace at a public slug, or null when no workspace
 *  there has anything public. */
export async function readWorkspaceNav(workspaceSlug: string): Promise<NavRead | null> {
  const workspaces = await readCurrentFormat<SiteWorkspaces>(workspacesKey(), async () => {
    await (await import('./refresh')).rebuildInstance({ wait: true });
  });
  const id = workspaces?.value.bySlug[workspaceSlug];
  if (!id) return null;
  const nav = await readCurrentFormat<SiteNav>(navKey(id), async () => {
    await (await import('./refresh')).rebuildWorkspace(id);
  });
  return nav ? { nav: nav.value, etag: nav.etag } : null;
}

/** The directory of workspaces. */
export async function readDirectorySnapshot(): Promise<SiteDirectory | null> {
  const read = await readCurrentFormat<SiteDirectory>(directoryKey(), async () => {
    await (await import('./refresh')).rebuildInstance({ wait: true });
  });
  return read?.value ?? null;
}

/** A content object a nav names. Null only if it is missing, which a nav
 *  never leaves it: logged, and the page is a 404. */
export async function readNamed<T>(nav: SiteNav, ref: ContentRef): Promise<T | null> {
  const key = contentKey(nav.workspace.id, ref.name, ref.hash);
  const value = await readContent<T>(key);
  if (value === null) console.error(`public site: ${key} is named but missing`);
  return value;
}

/** A slug or an id: anything else names no one. */
const HANDLE = /^[A-Za-z0-9-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A competitor's timeline by the handle its URL names: the identity's slug,
 * or — for links made before slugs — its id. Null when the handle names no
 * one with anything public.
 */
export async function readTimeline(
  nav: SiteNav,
  ref: string,
): Promise<{ arc: CareerArc } | null> {
  if (!HANDLE.test(ref)) return null;
  const workspaceId = nav.workspace.id;
  // Read past the instance's memory: a crawler walks thousands of these, and
  // each is read once.
  const read = (handle: string) => readCurrent<SiteCompetitor>(competitorKey(workspaceId, handle));
  let found = await read(ref);
  if (!found && UUID.test(ref) && ref !== ref.toLowerCase()) found = await read(ref.toLowerCase());
  if (found?.kind === 'alias') found = await read(found.slug);
  return found?.kind === 'timeline' ? { arc: found.arc } : null;
}

async function readCurrentFormat<T extends { version: number }>(
  key: string,
  build: () => Promise<void>,
): Promise<{ value: T; etag: string } | null> {
  const read = await readFresh<T>(key);
  if (read && read.value.version === SITE_FORMAT_VERSION) return read;
  console.warn(`public site: ${key} not built yet; building it on read`);
  await build();
  return readFresh<T>(key);
}
