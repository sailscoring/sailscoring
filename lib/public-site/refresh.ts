import 'server-only';

import { AsyncLocalStorage } from 'node:async_hooks';

import { mapWithConcurrency } from '../concurrency';
import { LOCK_POLL_MS, tryWithLock, withLock } from '../db/advisory-lock';
import { getDb } from '../db/client';
import { UnavailableError } from '../time-limits';
import { sql } from 'drizzle-orm';
import { after } from 'next/server';
import { purgeDirectoryCache, purgePublishedCache } from '../published-cache';
import {
  getPublicWorkspace,
  seriesHasPublication,
  workspaceHasPublished,
} from '../published-repository';
import { indexNowSite, submitToIndexNow } from '../indexnow';
import { buildInstancePart, buildPeoplePart, buildSitePart, publicSlugOf } from './build';
import { changedPageUrls } from './changed-pages';
import { instanceDigest, peopleDigest, siteDigest } from './digest';
import {
  competitorKey,
  contentKey,
  directoryKey,
  navKey,
  peopleKey,
  SITE_FORMAT_VERSION,
  workspacesKey,
  type ContentRef,
  type SiteCompetitor,
  type SiteDirectory,
  type SiteIndexRows,
  type SiteListing,
  type SiteNav,
  type SitePeople,
  type SiteWorkspaces,
} from './format';
import type { SitemapSource } from './sitemap';
import { deleteKey, hashOf, putJson, readContent, readCurrent } from './store';

/**
 * Keeping the public site snapshot current (#792).
 *
 * Every write that changes what `/p` shows calls one of the `refreshPublic*`
 * functions after it commits — never inside its transaction, or a reader
 * could rebuild from the state before it. Each rebuilds what the write
 * changed, writes it, and only then drops the CDN's copies, so the next
 * reader is served the new snapshot rather than re-caching the old one.
 *
 * A failure is logged, not thrown: the write it follows has succeeded. The
 * refresh is tried once more after the response, and the daily rebuild repairs
 * what that leaves behind. Only {@link refreshPublicSiteOrThrow}, for a caller
 * whose whole request is the refresh, reports it.
 */

/** How many times a rebuild goes round when writes keep landing under it. */
const ROUNDS = 3;
/** How long an instance rebuild keeps going round while writes keep moving
 *  its digest, before leaving the rest to the next refresh or the daily
 *  rebuild. */
const INSTANCE_SETTLE_MS = 60_000;
/** How long a refresh waits for a rebuild already running: of its workspace,
 *  or of the instance where it can't leave its write to it. A forced rebuild
 *  waits for {@link INSTANCE_SETTLE_MS} instead, either way. */
const HOLDER_WAIT_MS = 15_000;
/** How long an object the nav stopped naming is kept for readers that
 *  fetched the previous nav. */
const RETIRE_AFTER_MS = 24 * 60 * 60 * 1000;
const WRITE_CONCURRENCY = 16;
/** How recently a publication went out to be new to search engines, where
 *  there is no earlier snapshot to tell by. */
const NEWLY_PUBLISHED_MS = 24 * 60 * 60 * 1000;
/** A refresh that takes longer than this logs what took the time. */
const SLOW_REFRESH_MS = 10_000;

/**
 * Writes made while handling one API request, refreshed once when it is done.
 * A request can make several writes that each refresh — an archive ingest
 * files a folder, pins its season and saves the publication — and rebuilding
 * a large workspace's snapshot for each would be wasted: the last rebuild
 * sees them all.
 */
interface Pending {
  workspaces: Set<string>;
  directory: boolean;
  deferred: boolean;
}
const pending = new AsyncLocalStorage<Pending>();

/**
 * Run `fn`, holding back the refreshes its writes ask for until it is done,
 * then making each once — before returning, so a reader that hears the write
 * succeed is served the new snapshot. The API's request wrappers run every
 * handler through this. Nested calls join the outermost.
 */
export async function withPublicSiteRefresh<T>(fn: () => Promise<T>): Promise<T> {
  if (pending.getStore()) return fn();
  const batch: Pending = { workspaces: new Set(), directory: false, deferred: false };
  try {
    return await pending.run(batch, fn);
  } finally {
    if (!batch.deferred) {
      for (const workspaceId of batch.workspaces) await refreshNow(workspaceId);
      // A workspace's refresh rebuilds the directory too, but doesn't wait
      // for a change to it to show.
      if (batch.directory) await refreshDirectoryNow();
    }
  }
}

/**
 * Skip the refreshes the current request's writes ask for: the caller has
 * said it will ask for one itself when a run of requests is done. An archive
 * ingest pushes hundreds of series one request at a time, and rebuilding the
 * whole workspace after each makes the run quadratic in its size. Outside a
 * request's batch there is nothing to hold back, so it does nothing.
 */
export function deferPublicSiteRefresh(): void {
  const batch = pending.getStore();
  if (batch) batch.deferred = true;
}

/** Rebuild what changed in a workspace's snapshot and the instance's, then
 *  drop its pages from the CDN. */
export async function refreshPublicSite(workspaceId: string): Promise<void> {
  const batch = pending.getStore();
  if (batch) {
    batch.workspaces.add(workspaceId);
    return;
  }
  await refreshNow(workspaceId);
}

/**
 * {@link refreshPublicSite}, there and then, throwing if it fails: for a
 * request that is nothing but the refresh, whose caller tries it again.
 */
export async function refreshPublicSiteOrThrow(workspaceId: string): Promise<void> {
  try {
    await refreshWorkspace(workspaceId);
  } catch (err) {
    throw new UnavailableError('the public site could not be brought up to date', { cause: err });
  }
}

function refreshNow(workspaceId: string): Promise<void> {
  return tryTwice(() => refreshWorkspace(workspaceId));
}

function refreshWorkspace(workspaceId: string): Promise<void> {
  return inStages(workspaceId, {
    rebuilds: [
      ['workspace', () => rebuildWorkspace(workspaceId)],
      ['instance', () => rebuildInstance({ until: () => isMapped(workspaceId) })],
    ],
    purge: () => purgePublishedCache(workspaceId),
  });
}

/**
 * Run a refresh, and if it fails, once more after the response, so that the
 * writer waits out one failure at most. Its error is already logged.
 */
async function tryTwice(refresh: () => Promise<void>): Promise<void> {
  try {
    return await refresh();
  } catch {
    const again = () =>
      refresh().catch(() => {
        console.error('public site refresh failed twice; the daily rebuild will repair it');
      });
    await afterResponse(again);
  }
}

/** Run a task once the response has gone, or there and then when there is no
 *  request to run after: a script, or a test calling a handler. */
async function afterResponse(task: () => Promise<void>): Promise<void> {
  try {
    after(task);
  } catch {
    await task();
  }
}

/**
 * Run a refresh's stages in order. When one fails the rest are skipped, except
 * the purge: what was written before the failure is only seen once the CDN's
 * copies are gone. The first failure is logged with its stage, then thrown. A
 * refresh that succeeds slowly is logged too.
 */
async function inStages(
  what: string,
  stages: { rebuilds: [name: string, run: () => Promise<unknown>][]; purge: () => Promise<boolean> },
): Promise<void> {
  const startedAt = Date.now();
  const took: string[] = [];
  let failed: { at: string; err: unknown } | null = null;
  const run = async (name: string, stage: () => Promise<unknown>) => {
    const stageAt = Date.now();
    try {
      await stage();
    } catch (err) {
      failed ??= { at: name, err };
    }
    took.push(`${name} ${((Date.now() - stageAt) / 1000).toFixed(1)}s`);
  };
  for (const [name, rebuild] of stages.rebuilds) {
    if (!failed) await run(name, rebuild);
  }
  await run('purge', async () => {
    // It has logged why itself.
    if (!(await stages.purge())) throw new UnavailableError('the CDN was not purged');
  });

  // TypeScript doesn't see the assignment inside `run`.
  const failure = failed as { at: string; err: unknown } | null;
  if (failure) {
    console.error(
      `public site refresh for ${what} failed at the ${failure.at} stage (${took.join(', ')}):`,
      failure.err,
    );
    throw failure.err;
  }
  if (Date.now() - startedAt > SLOW_REFRESH_MS) {
    console.warn(`public site refresh for ${what} was slow (${took.join(', ')})`);
  }
}

/** {@link refreshPublicSite}, for a write to a series: only a published
 *  series is on `/p`. The write has been made, so not finding out whether it
 *  is published mustn't fail the request: it is taken to be. */
export async function refreshPublicSiteForSeries(
  workspaceId: string,
  seriesId: string,
): Promise<void> {
  if (await orAssumeSo(seriesHasPublication(seriesId))) await refreshPublicSite(workspaceId);
}

/** {@link refreshPublicSite}, for a workspace-wide write: only a workspace
 *  that has published is on `/p`. */
export async function refreshPublicSiteIfPublished(workspaceId: string): Promise<void> {
  if (await orAssumeSo(workspaceHasPublished(workspaceId))) await refreshPublicSite(workspaceId);
}

async function orAssumeSo(check: Promise<boolean>): Promise<boolean> {
  try {
    return await check;
  } catch (err) {
    console.error('could not tell whether anything is published, so refreshing:', err);
    return true;
  }
}

/** For a change to how a workspace is listed in the directory rather than
 *  to what it publishes. */
export async function refreshPublicDirectory(): Promise<void> {
  const batch = pending.getStore();
  if (batch) {
    batch.directory = true;
    return;
  }
  await refreshDirectoryNow();
}

function refreshDirectoryNow(): Promise<void> {
  return tryTwice(() =>
    inStages('the directory', {
      rebuilds: [['instance', () => rebuildInstance({ until: rebuiltFromNow() })]],
      purge: purgeDirectoryCache,
    }),
  );
}

/**
 * Rebuild every snapshot from scratch, ignoring the digests: the daily
 * backstop for a writer that missed its refresh, or an input a digest misses.
 * Only objects whose content changed are written, and only workspaces whose
 * snapshot changed are purged. Returns the workspaces that changed, and what
 * could not be rebuilt, which is logged.
 */
export async function rebuildAllPublicSites(): Promise<{ changed: string[]; failed: string[] }> {
  const changed: string[] = [];
  const failed: string[] = [];
  const rebuildQuietly = async (rebuild: () => Promise<boolean>, what: string) => {
    try {
      return await rebuild();
    } catch (err) {
      console.error(`public site rebuild failed for ${what} (non-fatal):`, err);
      failed.push(what);
      return false;
    }
  };
  for (const id of await publicWorkspaceIds()) {
    if (await rebuildQuietly(() => rebuildWorkspace(id, { force: true }), id)) {
      changed.push(id);
      await purgePublishedCache(id);
    }
  }
  if (await rebuildQuietly(() => rebuildInstance({ force: true }), 'instance')) {
    await purgeDirectoryCache();
  }
  return { changed, failed };
}

/** Every workspace with something public, and so with a snapshot. */
async function publicWorkspaceIds(): Promise<string[]> {
  const rows = await getDb().execute<{ id: string }>(sql`
    select id from organization o
    where exists (select 1 from published_series p where p.workspace_id = o.id)
       or exists (select 1 from rankings k where k.workspace_id = o.id and k.published_at is not null)
       or exists (select 1 from as_published_rankings a where a.workspace_id = o.id)`);
  return rows.map((r) => r.id);
}

/**
 * Rebuild a workspace's snapshot where its digests say it changed (every
 * part when `force`). Returns whether anything was written.
 *
 * One rebuild of a workspace runs at a time, and another waits its turn. Each
 * works from the nav and the timeline manifest the last one wrote: two at once
 * could leave an older timeline in place that the manifest says is the newer,
 * or one that nothing names any more and so nothing deletes.
 *
 * After writing, the digests are taken again, and if they moved while this
 * rebuild ran it goes round again. So a refresh that gave up waiting for this
 * one has had its write dealt with: it was committed before the wait began.
 */
export async function rebuildWorkspace(
  workspaceId: string,
  opts: { force?: boolean } = {},
): Promise<boolean> {
  const force = opts.force === true;
  return withLock(
    `public-site:workspace:${workspaceId}`,
    force ? INSTANCE_SETTLE_MS : HOLDER_WAIT_MS,
    () => rebuildWorkspaceAlone(workspaceId, force),
  );
}

/** {@link rebuildWorkspace}, for the holder of the workspace's lock. */
async function rebuildWorkspaceAlone(workspaceId: string, force: boolean): Promise<boolean> {
  let wrote = false;
  for (let round = 0; round < ROUNDS; round++) {
    const [workspace, prev, site, people] = await Promise.all([
      getPublicWorkspace(workspaceId),
      readCurrent<SiteNav>(navKey(workspaceId)),
      siteDigest(workspaceId),
      peopleDigest(workspaceId),
    ]);
    const current = prev?.version === SITE_FORMAT_VERSION ? prev : null;
    if (!workspace) {
      if (current) await removeWorkspace(workspaceId, current);
      return current !== null;
    }
    const needSite = force || !current || current.digests.site !== site;
    const needPeople = force || !current || current.digests.people !== people;
    if (!needSite && !needPeople) return wrote;

    const written = new Set([...namedKeys(workspaceId, current), ...Object.keys(current?.retired ?? {})]);
    /** Write a content object unless the nav already has this version. */
    const write = async (name: string, body: unknown): Promise<ContentRef> => {
      const text = JSON.stringify(body);
      const ref = { name, hash: hashOf(text) };
      const key = contentKey(workspaceId, name, ref.hash);
      if (!written.has(key)) await putJson(key, text);
      written.add(key);
      return ref;
    };

    const next: SiteNav = current
      ? { ...current, workspace, digests: { site, people } }
      : {
          version: SITE_FORMAT_VERSION,
          digests: { site, people },
          workspace,
          folderMeta: [],
          seasonRows: { publications: [], defined: [] },
          categories: [],
          redirects: {},
          groups: {},
          listing: null,
          indexRows: null,
          competitorsLink: false,
          competitorIndex: null,
          rankings: [],
          retired: {},
        };

    if (needSite) {
      const part = await buildSitePart(workspace);
      const groups = await mapWithConcurrency(
        [...part.groups],
        WRITE_CONCURRENCY,
        async ([slug, members]) => [slug, await write(`group/${slug}`, members)] as const,
      );
      Object.assign(next, {
        folderMeta: part.folderMeta,
        seasonRows: part.seasonRows,
        categories: part.categories,
        redirects: part.redirects,
        groups: Object.fromEntries(groups),
        listing: part.listing ? await write('listing', part.listing) : null,
        indexRows: part.indexRows ? await write('index-rows', part.indexRows) : null,
      });
    }

    if (needPeople) {
      const part = await buildPeoplePart(workspace);
      await writeTimelines(workspaceId, part.timelines);
      next.competitorsLink = part.competitorsLink;
      next.competitorIndex = part.competitorIndex
        ? await write('competitors', part.competitorIndex)
        : null;
      next.rankings = [];
      for (const r of part.rankings) {
        const ref = await write(`ranking/${r.slug}`, r.body);
        next.rankings.push({ ...ref, slug: r.slug, title: r.title, kind: r.body.kind });
      }
    }

    // Objects the new nav stops naming are kept a day, then deleted.
    const now = Date.now();
    const named = new Set(namedKeys(workspaceId, next));
    const retired: Record<string, number> = { ...(current?.retired ?? {}) };
    for (const key of namedKeys(workspaceId, current)) {
      if (!named.has(key)) retired[key] ??= now;
    }
    for (const key of named) delete retired[key];
    const expired = Object.keys(retired).filter((k) => now - retired[k]! > RETIRE_AFTER_MS);
    for (const key of expired) delete retired[key];
    next.retired = retired;

    const text = JSON.stringify(next);
    if (current === null || text !== JSON.stringify(current)) {
      await putJson(navKey(workspaceId), text);
      wrote = true;
      await tellSearchEngines(current, next);
    }
    await mapWithConcurrency(expired, WRITE_CONCURRENCY, deleteKey);

    force = false;
    const [siteAfter, peopleAfter] = await Promise.all([
      siteDigest(workspaceId),
      peopleDigest(workspaceId),
    ]);
    if (siteAfter === site && peopleAfter === people) return wrote;
  }
  console.warn(`public site rebuild for ${workspaceId} did not settle in ${ROUNDS} rounds`);
  return wrote;
}

/**
 * Send search engines the pages that differ between two snapshots of a
 * workspace, once the response has gone. By then the refresh has dropped the
 * CDN's copies, so an engine that comes at once is served the new pages.
 *
 * Done from the snapshots rather than by each publish, so that an archive run
 * that pushes hundreds of series and refreshes once at the end is sent as one
 * batch, and a change whose own refresh failed is sent by whichever rebuild
 * repairs it. Nothing waits for it and a failure is only logged: the sitemap
 * has the same pages.
 */
async function tellSearchEngines(before: SiteNav | null, after: SiteNav): Promise<void> {
  const site = indexNowSite();
  if (!site || !after.workspace.listed) return;
  // The index rows hold every published page with its content's hash.
  if (
    before?.indexRows?.hash === after.indexRows?.hash &&
    before?.workspace.slug === after.workspace.slug
  ) {
    return;
  }
  const since = Date.now() - NEWLY_PUBLISHED_MS;
  await afterResponse(async () => {
    try {
      const [was, is] = await Promise.all([before && sitemapSource(before), sitemapSource(after)]);
      const urls = changedPageUrls(was, is, site.origin, since);
      if (urls.length === 0) return;
      await submitToIndexNow(site, urls);
      console.log(`indexnow: sent ${urls.length} address(es) for ${after.workspace.slug}`);
    } catch (err) {
      console.error(`indexnow: not sent for ${after.workspace.slug} (non-fatal):`, err);
    }
  });
}

/** What a nav's sitemap is built from. The objects a superseded nav names are
 *  kept for a day, so the one just replaced can still be read. */
async function sitemapSource(nav: SiteNav): Promise<SitemapSource> {
  const read = async <T>(ref: ContentRef): Promise<T> => {
    const key = contentKey(nav.workspace.id, ref.name, ref.hash);
    const value = await readContent<T>(key);
    if (value === null) throw new Error(`${key} is missing`);
    return value;
  };
  const [rows, listing] = await Promise.all([
    nav.indexRows ? read<SiteIndexRows>(nav.indexRows) : [],
    nav.listing ? read<SiteListing>(nav.listing) : [],
  ]);
  return { nav, rows, listing };
}

/** Every content key a nav names. */
function namedKeys(workspaceId: string, nav: SiteNav | null): string[] {
  if (!nav) return [];
  const refs: (ContentRef | null)[] = [
    ...Object.values(nav.groups),
    nav.listing,
    nav.indexRows,
    nav.competitorIndex,
    ...nav.rankings,
  ];
  return refs.flatMap((r) => (r ? [contentKey(workspaceId, r.name, r.hash)] : []));
}

/**
 * Write each public timeline at its fixed key, and remove those no longer
 * public. A timeline is under its identity's slug; its id, which old links
 * name, holds where to find it (or the timeline itself, for an identity with
 * no slug yet). The manifest of what was written lets a rebuild write only
 * the timelines that changed — a workspace can have thousands.
 */
async function writeTimelines(
  workspaceId: string,
  timelines: Map<string, import('../career-arc').CareerArc>,
): Promise<void> {
  const prevPeople = await readCurrent<SitePeople>(peopleKey(workspaceId));
  const prev = prevPeople?.version === SITE_FORMAT_VERSION ? prevPeople.timelines : {};
  const next: SitePeople['timelines'] = {};
  const writes: { key: string; text: string }[] = [];
  for (const [id, arc] of timelines) {
    const body: SiteCompetitor = { kind: 'timeline', arc };
    const text = JSON.stringify(body);
    const hash = hashOf(text);
    const refs = arc.slug ? [arc.slug, id] : [id];
    next[id] = { refs, hash };
    if (prev[id]?.hash === hash && prev[id]!.refs.join() === refs.join()) continue;
    writes.push({ key: competitorKey(workspaceId, refs[0]!), text });
    if (arc.slug) {
      const alias: SiteCompetitor = { kind: 'alias', slug: arc.slug };
      writes.push({ key: competitorKey(workspaceId, id), text: JSON.stringify(alias) });
    }
  }
  const stillNamed = new Set(Object.values(next).flatMap((t) => t.refs));
  const removed = Object.values(prev)
    .flatMap((t) => t.refs)
    .filter((ref) => !stillNamed.has(ref));
  await mapWithConcurrency(writes, WRITE_CONCURRENCY, ({ key, text }) => putJson(key, text));
  await mapWithConcurrency(removed, WRITE_CONCURRENCY, (ref) =>
    deleteKey(competitorKey(workspaceId, ref)),
  );
  if (writes.length > 0 || removed.length > 0 || !prevPeople) {
    const manifest: SitePeople = { version: SITE_FORMAT_VERSION, timelines: next };
    await putJson(peopleKey(workspaceId), JSON.stringify(manifest));
  }
}

/** A workspace that no longer exists: remove what its snapshot names. */
async function removeWorkspace(workspaceId: string, nav: SiteNav): Promise<void> {
  const people = await readCurrent<SitePeople>(peopleKey(workspaceId));
  const keys = [
    ...namedKeys(workspaceId, nav),
    ...Object.keys(nav.retired),
    ...Object.values(people?.timelines ?? {}).flatMap((t) =>
      t.refs.map((ref) => competitorKey(workspaceId, ref)),
    ),
    peopleKey(workspaceId),
  ];
  await mapWithConcurrency(keys, WRITE_CONCURRENCY, deleteKey);
  await deleteKey(navKey(workspaceId));
}

/**
 * Rebuild the workspace map and the directory if their digest moved (or
 * `force`). Returns whether anything was written. With `wait` (implied by
 * `force`), wait for a rebuild already running rather than leave the work
 * to it.
 *
 * The instance digest covers every workspace's publications, so writes in
 * different workspaces land under each other's instance rebuilds. One
 * rebuild runs at a time, under a Postgres advisory lock. A refresh that
 * finds the lock taken leaves its write to the holder, which, once it lets
 * go, takes the digest again: a write whose refresh found the lock taken
 * committed before that refresh tried it, so it moved the digest, and the
 * holder goes round. The daily rebuild waits, since a holder would skip what
 * the digest misses, and so does a read that finds no snapshot to serve.
 *
 * With `until`, a refresh that finds the lock taken doesn't return until it
 * holds: for a write whose own result would look undone in the meantime. It
 * throws if that takes too long.
 *
 * Either kind of wait tries for the lock again rather than queue for it, as
 * {@link withLock} does and for the same reasons.
 */
export async function rebuildInstance(
  opts: { force?: boolean; wait?: boolean; until?: () => Promise<boolean> } = {},
): Promise<boolean> {
  let force = opts.force === true;
  const wait = force || opts.wait === true;
  let wrote = false;
  /** Whether a rebuild made here has covered the caller's write. */
  let covered = false;
  const startedAt = Date.now();
  const giveUpAt = startedAt + INSTANCE_SETTLE_MS;
  for (;;) {
    const attempt = await tryWithLock('public-site:instance', () => rebuildInstanceOnce(force));
    if (!attempt.ran) {
      if (covered) return wrote;
      if (wait) {
        if (Date.now() > giveUpAt) {
          throw new UnavailableError(
            `another instance rebuild kept the lock for ${INSTANCE_SETTLE_MS / 1000}s`,
          );
        }
        await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
        continue;
      }
      if (!opts.until || (await opts.until())) return wrote;
      if (Date.now() - startedAt > HOLDER_WAIT_MS) {
        throw new UnavailableError(
          `another instance rebuild has not shown this change after ${HOLDER_WAIT_MS / 1000}s`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
      continue;
    }
    covered = true;
    wrote ||= attempt.value.wrote;
    force = false;
    if ((await instanceDigest()) === attempt.value.digest) return wrote;
    if (Date.now() > giveUpAt) {
      console.warn(`public site instance rebuild did not settle in ${INSTANCE_SETTLE_MS / 1000}s`);
      return wrote;
    }
  }
}

/**
 * Whether the map has a workspace at its current address, or has no reason
 * to: it has nothing public. Until the map has it — on its first publish, or
 * at a new slug — every one of its pages is a 404, the one just published
 * included.
 */
async function isMapped(workspaceId: string): Promise<boolean> {
  const [slug, map] = await Promise.all([
    publicSlugOf(workspaceId),
    readCurrent<SiteWorkspaces>(workspacesKey()),
  ]);
  return slug === null || map?.bySlug[slug] === workspaceId;
}

/**
 * Whether an instance rebuild that began after the first call has finished.
 * The first to finish after it may have read the database before the caller's
 * write; the second can't have, since rebuilds run one at a time. Each that a
 * holder goes round for gives the map a new digest.
 */
function rebuiltFromNow(): () => Promise<boolean> {
  const seen = new Set<string | undefined>();
  return async () => {
    seen.add((await readCurrent<SiteWorkspaces>(workspacesKey()))?.digest);
    return seen.size > 2;
  };
}

/** One instance rebuild: the digest it started from, and whether it wrote. */
async function rebuildInstanceOnce(force: boolean): Promise<{ digest: string; wrote: boolean }> {
  const [digest, prev, prevDirectory] = await Promise.all([
    instanceDigest(),
    readCurrent<SiteWorkspaces>(workspacesKey()),
    readCurrent<SiteDirectory>(directoryKey()),
  ]);
  const current = prev?.version === SITE_FORMAT_VERSION ? prev : null;
  if (!force && current?.digest === digest && prevDirectory?.version === SITE_FORMAT_VERSION) {
    return { digest, wrote: false };
  }
  let wrote = false;
  const part = await buildInstancePart();
  const directoryText = JSON.stringify(part.directory);
  const directory: SiteDirectory = {
    version: SITE_FORMAT_VERSION,
    directory: part.directory,
    hash: hashOf(directoryText),
  };
  if (prevDirectory?.hash !== directory.hash || prevDirectory.version !== SITE_FORMAT_VERSION) {
    await putJson(directoryKey(), JSON.stringify(directory));
    wrote = true;
  }
  const workspaces: SiteWorkspaces = { version: SITE_FORMAT_VERSION, digest, bySlug: part.bySlug };
  if (JSON.stringify(workspaces) !== JSON.stringify(current)) {
    await putJson(workspacesKey(), JSON.stringify(workspaces));
    wrote = true;
  }
  return { digest, wrote };
}
