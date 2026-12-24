/**
 * One-off: copy the published results API's files from the public Blob store,
 * where the app used to keep them, to the private one, where it does now. How
 * and when to run it is in DEPLOY.md, *Moving to the private Blob store*.
 *
 *   pnpm api-files:copy:prod           # say what would be done, change nothing
 *   pnpm api-files:copy:prod --apply   # do it
 *
 * The public site snapshot is not copied: `pnpm public-site:refresh:prod --all`
 * builds it afresh from the database. These files can't all be: a page a scorer
 * left out of the last publish is shown as it was published before.
 *
 * It is meant to be run at least twice, before the app that uses the private
 * store is deployed and after, because what is published or unpublished in
 * between changes the public store only. So each run brings the private store
 * into line with the public one and the database, publication by publication:
 *
 *  - Published, and changed in the public store since it was copied: copied
 *    again, and what it no longer has is deleted from the private store.
 *  - Copied, and unpublished since: deleted from the private store.
 *  - Written by the app in the private store: left alone. The script marks each
 *    view it copies (`StoredView.copied`), and the app's next write drops the
 *    mark, so the two are never confused.
 *
 * Copying changes and deletes nothing in the public store. It also lists what
 * is in the public store and shouldn't be, which is what reading an
 * out-of-date copy while publishing would have left there.
 *
 *   pnpm api-files:copy:prod --delete-old           # say what would be deleted
 *   pnpm api-files:copy:prod --delete-old --apply   # delete it
 *
 * The last step of the move: delete the files the app no longer reads from the
 * public store, the public site snapshot's (`site/v1/`) as well as the API's
 * (`api/v1/`). It can't be undone, and deletes nothing at all unless the
 * private store has everything it should. Published pages, their data files
 * and logos stay where they are.
 *
 * Exits 0 when there is nothing more to do, 1 when something needs another run
 * or a person.
 */

import { BlobServiceRateLimited, del, get, list, type ListBlobResultBlob } from '@vercel/blob';
import { eq } from 'drizzle-orm';

import {
  deletePublishedObject,
  paceObjectWrites,
  putPublishedObject,
  readPublishedObject,
} from '@/lib/blob-storage';
import { privateBlobToken, publicBlobToken } from '@/lib/blob-tokens';
import { mapWithConcurrency } from '@/lib/concurrency';
import { getDb, getDbClient } from '@/lib/db/client';
import { organization } from '@/lib/db/schema/auth';
import { publishedSeries, series } from '@/lib/db/schema/series';
import { pace } from '@/lib/pace';
import { prune, publishedPageKey, type PublishedViewState } from '@/lib/public-api/published-view';
import {
  publishedResourceKey,
  publishedViewKey,
  resourceHash,
  type StoredView,
} from '@/lib/public-api/store';
import { navKey } from '@/lib/public-site/format';
import { publicWorkspaceIds } from '@/lib/public-site/refresh';
import { BLOB_LIMIT_MS, isUnavailable, withTimeLimit } from '@/lib/time-limits';

/** Well under what Blob allows on our plan (75 writes and 120 reads a second),
 *  which the running app shares. */
const WRITES_PER_SECOND = 30;
const READS_PER_SECOND = 60;
const AT_ONCE = 8;
/** Longer than any publish can take, so a file this old with nothing in the
 *  database to explain it is not one still being published. */
const IN_PROGRESS_MS = 10 * 60 * 1000;

/** What the app keeps in the private store, and used to keep in the public one. */
const MOVED = ['api/v1/', 'site/v1/'];
/** Files deleted by one request. Each counts as a write to Blob. */
const DELETE_BATCH = 40;
/** The public store must have gone this long without a write to `MOVED`: a
 *  newer one means that some deployment still uses it. */
const QUIET_MS = 30 * 60 * 1000;

/** Storage key → when it was written. */
type Listing = Map<string, Date>;

const read = pace(READS_PER_SECOND, () => 1);

async function listBlobs(token: string, prefix: string): Promise<ListBlobResultBlob[]> {
  const found: ListBlobResultBlob[] = [];
  let cursor: string | undefined;
  do {
    const page = await read(() =>
      withTimeLimit(BLOB_LIMIT_MS, `listing ${prefix}`, (abortSignal) =>
        list({ token, prefix, cursor, limit: 1000, abortSignal }),
      ),
    );
    found.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return found;
}

async function listStore(token: string, prefix: string): Promise<Listing> {
  return new Map((await listBlobs(token, prefix)).map((blob) => [blob.pathname, blob.uploadedAt]));
}

function readPublic(key: string): Promise<string | null> {
  return read(() =>
    withTimeLimit(BLOB_LIMIT_MS, `reading ${key}`, async (abortSignal) => {
      const res = await get(key, { access: 'public', token: publicBlobToken()!, abortSignal });
      return res?.statusCode === 200 ? new Response(res.stream).text() : null;
    }),
  );
}

const readPrivate = (key: string) => read(() => readPublishedObject(key));

/** `api/v1/{id}/…` keys by publication. */
function byPublication(files: Listing): Map<string, string[]> {
  const ids = new Map<string, string[]>();
  for (const key of files.keys()) {
    const id = key.split('/')[2]!;
    ids.set(id, [...(ids.get(id) ?? []), key]);
  }
  return ids;
}

function parseView(text: string | null): StoredView | null {
  if (text === null) return null;
  const view = JSON.parse(text) as StoredView;
  if (view.version !== 1) throw new Error(`a stored view of version ${String(view.version)}`);
  return view;
}

/** The keys of the resources a view names. */
function namedKeys(id: string, view: StoredView | null): Set<string> {
  return new Set(Object.keys(view?.hashes ?? {}).map((path) => publishedResourceKey(id, path)));
}

/** When each thing a view shows was published. */
function partTimes(view: PublishedViewState): Map<string, number> {
  return new Map([
    ...Object.entries(view.tables).map(([k, p]) => [`table ${k}`, p.publishedAt] as const),
    ...Object.entries(view.raceFleets).map(([k, p]) => [`race ${k}`, p.publishedAt] as const),
    ...(view.competitors ? [['competitors', view.competitors.publishedAt] as const] : []),
    ...(view.schedule ? [['schedule', view.schedule.publishedAt] as const] : []),
  ]);
}

/** Whether `theirs` shows something of the live pages that `ours` has only an
 *  older version of, or not at all. */
function hasNewer(theirs: StoredView, ours: StoredView, livePages: ReadonlySet<string>): boolean {
  const have = partTimes(ours.view);
  return [...partTimes(prune(theirs.view, livePages))].some(([k, at]) => at > (have.get(k) ?? 0));
}

type Row = Awaited<ReturnType<typeof readPublications>>[number];

function readPublications(id?: string) {
  return getDb()
    .select({
      id: publishedSeries.id,
      pages: publishedSeries.pages,
      publishedAt: publishedSeries.publishedAt,
      apiView: publishedSeries.apiView,
      slug: publishedSeries.slug,
      workspaceSlug: organization.slug,
      seriesName: series.name,
    })
    .from(publishedSeries)
    .innerJoin(organization, eq(publishedSeries.workspaceId, organization.id))
    .leftJoin(series, eq(publishedSeries.seriesId, series.id))
    .where(id === undefined ? undefined : eq(publishedSeries.id, id));
}

const nameOf = (row: Row) =>
  `${row.workspaceSlug}/${row.slug}${row.seriesName ? ` (${row.seriesName})` : ''} ${row.id}`;

type Outcome =
  /** In the private store already, as the public one has it. */
  | { kind: 'current' }
  /** The app has written it to the private store, so that is the one that counts. */
  | { kind: 'app' }
  /** Copied, or would be. `problems` are what is wrong with the public copy. */
  | { kind: 'copied'; written: number; deleted: number; problems: string[] }
  /** Unpublished while it was being copied. */
  | { kind: 'gone' }
  /** The app has written it to the private store without what an earlier
   *  publish had put in the public one only. */
  | { kind: 'incomplete' }
  /** In neither store, or in the public one without a view to go by. */
  | { kind: 'nowhere' };

async function copyPublication(
  row: Row,
  inPublic: readonly string[],
  inPrivate: readonly string[],
  apply: boolean,
): Promise<Outcome> {
  const viewKey = publishedViewKey(row.id);
  const [publicText, privateText] = await Promise.all([
    inPublic.length > 0 ? readPublic(viewKey) : null,
    readPrivate(viewKey),
  ]);
  const theirs = parseView(publicText);
  const ours = parseView(privateText);
  const livePages = new Set(row.pages.map(publishedPageKey));

  if (ours && !ours.copied) {
    return { kind: theirs && hasNewer(theirs, ours, livePages) ? 'incomplete' : 'app' };
  }
  if (!theirs || publicText === null) return { kind: 'nowhere' };

  const from = resourceHash(publicText);
  const have = new Set(inPrivate);
  if (ours?.copied?.from === from && ours.copied.complete) {
    if ([...namedKeys(row.id, ours)].every((key) => have.has(key))) return { kind: 'current' };
  }

  const problems: string[] = [];
  if (theirs.facts.publishedAt !== row.publishedAt.toISOString()) {
    problems.push(`its view is from ${theirs.facts.publishedAt}, but it was published ${row.publishedAt.toISOString()}`);
  }
  const takenDown = Object.keys(theirs.view.pages).filter((page) => !livePages.has(page));
  if (takenDown.length > 0) {
    problems.push(`it still shows ${takenDown.length} page(s) that have been taken down`);
  }

  // What each file really holds goes in the copied view, so that the next
  // publish sees a file that isn't what the view says and writes it again.
  const hashes: Record<string, string> = {};
  let written = 0;
  await mapWithConcurrency(Object.entries(theirs.hashes), AT_ONCE, async ([path, hash]) => {
    const key = publishedResourceKey(row.id, path);
    if (ours?.copied && ours.hashes[path] === hash && have.has(key)) {
      hashes[path] = hash;
      return;
    }
    const text = await readPublic(key);
    if (text === null) {
      problems.push(`${key} is missing`);
      return;
    }
    hashes[path] = resourceHash(text);
    if (hashes[path] !== hash) problems.push(`${key} is not what its view says it is`);
    if (apply) await putPublishedObject(key, text);
    written++;
  });

  const view: StoredView = {
    ...theirs,
    hashes,
    copied: { from, complete: problems.length === 0 },
  };
  const stale = inPrivate.filter((key) => key !== viewKey && !namedKeys(row.id, view).has(key));
  if (apply) {
    // The app may have published it in the meantime; its view then stands.
    if ((await readPrivate(viewKey)) !== privateText) return { kind: 'incomplete' };
    await mapWithConcurrency(stale, AT_ONCE, deletePublishedObject);
    await putPublishedObject(viewKey, JSON.stringify(view));
    if ((await readPublications(row.id)).length === 0) {
      await remove(row.id, [...namedKeys(row.id, view), viewKey]);
      return { kind: 'gone' };
    }
  }
  return { kind: 'copied', written: written + 1, deleted: stale.length, problems };
}

/** Delete a publication's files from the private store, its view last, so
 *  that a run cut short is picked up by the next. */
async function remove(id: string, keys: readonly string[]): Promise<void> {
  const viewKey = publishedViewKey(id);
  await mapWithConcurrency(keys.filter((k) => k !== viewKey), AT_ONCE, deletePublishedObject);
  await deletePublishedObject(viewKey);
}

/** Whether what the private store holds is what its view says: false where the
 *  app published it at the moment this script was copying it. */
async function isConsistent(id: string): Promise<boolean> {
  const view = parseView(await readPrivate(publishedViewKey(id)));
  if (!view || view.copied) return true;
  const right = await mapWithConcurrency(Object.entries(view.hashes), AT_ONCE, async ([path, hash]) => {
    const text = await readPrivate(publishedResourceKey(id, path));
    return text !== null && resourceHash(text) === hash;
  });
  return right.every(Boolean);
}

function section(title: string, lines: readonly string[]): void {
  if (lines.length === 0) return;
  console.log(`\n${title}`);
  for (const line of lines) console.log(`  ${line}`);
}

export async function runCli(argv: string[]): Promise<number> {
  const unknown = argv.filter((a) => a !== '--apply' && a !== '--delete-old');
  if (unknown.length > 0) {
    console.error('usage: api-files:copy [--delete-old] [--apply]');
    return 2;
  }
  const apply = argv.includes('--apply');
  const publicToken = publicBlobToken();
  const privateToken = privateBlobToken();
  if (!publicToken || !privateToken) {
    console.log('No Blob stores are configured, so these files are in Postgres: there is nothing to copy.');
    return 0;
  }
  if (argv.includes('--delete-old')) return deleteOld(publicToken, privateToken, apply);
  paceObjectWrites(WRITES_PER_SECOND);
  console.log(
    apply
      ? 'Copying to the private store. The public store is only read.'
      : 'Dry run: nothing will be written. Run with --apply to copy.',
  );

  // The database is read after the stores, so that a publication in a store
  // and not in the database was unpublished, not published in between.
  const startedAt = Date.now();
  const [publicFiles, privateFiles] = await Promise.all([
    listStore(publicToken, 'api/v1/'),
    listStore(privateToken, 'api/v1/'),
  ]);
  const inPublic = byPublication(publicFiles);
  const inPrivate = byPublication(privateFiles);
  const rows = await readPublications();
  const published = new Map(rows.map((r) => [r.id, r]));
  console.log(
    `${rows.length} publications in the database; ${publicFiles.size} API files of ${inPublic.size} in the ` +
      `public store, ${privateFiles.size} of ${inPrivate.size} in the private one.`,
  );
  const known = [...inPublic.keys()].filter((id) => published.has(id)).length;
  if (known < inPublic.size / 2) {
    console.error(
      `Only ${known} of the ${inPublic.size} publications in the public store are in this database. ` +
        'Is it the right one? Nothing was done.',
    );
    return 1;
  }

  // Publications in the database.
  const count = { current: 0, app: 0, copied: 0, gone: 0 };
  let written = 0;
  let deleted = 0;
  const problems: string[] = [];
  const incomplete: string[] = [];
  const nowhere: string[] = [];
  const failed: string[] = [];
  const copied: Row[] = [];
  await mapWithConcurrency(rows, AT_ONCE, async (row) => {
    const files = inPublic.get(row.id) ?? [];
    const mine = inPrivate.get(row.id) ?? [];
    if (files.length === 0 && mine.length === 0) {
      // Not flagged as having any, or published since the stores were listed.
      if (row.apiView && row.publishedAt.getTime() < startedAt - IN_PROGRESS_MS) nowhere.push(nameOf(row));
      return;
    }
    let outcome: Outcome;
    try {
      outcome = await copyPublication(row, files, mine, apply);
    } catch (err) {
      failed.push(`${nameOf(row)}: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (outcome.kind === 'incomplete') incomplete.push(nameOf(row));
    else if (outcome.kind === 'nowhere') nowhere.push(nameOf(row));
    else count[outcome.kind]++;
    if (outcome.kind === 'copied') {
      copied.push(row);
      written += outcome.written;
      deleted += outcome.deleted;
      if (outcome.problems.length > 0) problems.push(`${nameOf(row)}: ${outcome.problems.join('; ')}`);
    }
  });

  // Files in the private store of publications that are not in the database.
  let removed = 0;
  const unexplained: string[] = [];
  for (const [id, keys] of inPrivate) {
    if (published.has(id)) continue;
    const view = parseView(await readPrivate(publishedViewKey(id)));
    const newest = Math.max(...keys.map((key) => privateFiles.get(key)!.getTime()));
    // Without a view it is what a copy cut short left, unless it is new: a
    // publish writes the view last, and the database after that.
    if (!view?.copied && (view || newest > startedAt - IN_PROGRESS_MS)) {
      if (newest <= startedAt - IN_PROGRESS_MS) unexplained.push(`${id} (${keys.length} files): written by the app`);
      else unexplained.push(`${id} (${keys.length} files): written in the last ten minutes; run this again later`);
      continue;
    }
    if (apply) {
      if ((await readPublications(id)).length > 0) continue;
      await remove(id, keys);
    }
    removed++;
    deleted += keys.length;
  }

  if (apply) {
    await mapWithConcurrency(copied, AT_ONCE, async (row) => {
      if (!(await isConsistent(row.id))) incomplete.push(nameOf(row));
    });
  }

  const done = (did: string, would: string) => (apply ? did : would);
  section('Published results API', [
    `${done('copied', 'would copy')} ${count.copied} publications`,
    `already copied: ${count.current}`,
    `written by the app since, so left alone: ${count.app}`,
    `${done('deleted', 'would delete')} from the private store, as unpublished since copied: ${removed + count.gone}`,
    `private store: ${done('wrote', 'would write')} ${written} files, ${done('deleted', 'would delete')} ${deleted}`,
    'public store: nothing written, nothing deleted',
  ]);
  section('Failed; run this again:', failed);
  section(
    'Published again by the app before their last change was copied, so something may be missing from the ' +
      'API. For each, unpublish one of its pages, then publish every page again:',
    incomplete,
  );
  section(
    `${done('Copied', 'Would be copied')} as they are, but not right in the public store. If this run came within two ` +
      'minutes of a publish, run it again; otherwise the API shows something out of date until each is next published:',
    problems,
  );
  section('Said to have API files, but in neither store; they come back when each is next published:', nowhere);
  section('In the private store but not in the database, and left there:', unexplained);

  // What the public store has and shouldn't.
  const leftovers: string[] = [];
  for (const [id, keys] of inPublic) {
    const row = published.get(id);
    const text = keys.includes(publishedViewKey(id)) ? await readPublic(publishedViewKey(id)) : null;
    const view = parseView(text);
    if (!row) {
      leftovers.push(
        view
          ? `${id} (${keys.length} files): “${view.facts.name}”, published ${view.facts.publishedAt}, is not in the ` +
              'database. Deleting a workspace leaves these too.'
          : `${id} (${keys.length} files): unpublished, but these were not deleted: ${keys.join(' ')}`,
      );
      continue;
    }
    const named = namedKeys(id, view);
    const extra = keys.filter((key) => key !== publishedViewKey(id) && !named.has(key));
    if (extra.length > 0) leftovers.push(`${nameOf(row)}: no longer shown, but not deleted: ${extra.join(' ')}`);
  }
  section(`API files in the public store that no publication should have: ${leftovers.length || 'none'}`, [
    ...leftovers,
    ...(leftovers.length > 0
      ? [
          'None of these are copied. Once the app uses the private store, whatever it unpublishes is listed here ' +
            'too, so go by what this said before that.',
        ]
      : ['Every file there belongs to a publication.']),
  ]);
  const snapshotsMissing = await compareTimelines(publicToken, privateToken);

  const again = failed.length + incomplete.length + problems.length + unexplained.length + snapshotsMissing > 0;
  console.log(again ? '\nNot finished: see above.' : apply ? '\nDone.' : '\nDry run finished.');
  return again ? 1 : 0;
}

/** Why the public copy of a publication is still needed, or null. */
async function stillNeeded(row: Row, inPublic: readonly string[], inPrivate: Listing): Promise<string | null> {
  const viewKey = publishedViewKey(row.id);
  const [publicText, privateText] = await Promise.all([
    inPublic.includes(viewKey) ? readPublic(viewKey) : null,
    readPrivate(viewKey),
  ]);
  const ours = parseView(privateText);
  if (!ours) return 'not in the private store';
  const missing = [...namedKeys(row.id, ours)].filter((key) => !inPrivate.has(key));
  if (missing.length > 0) return `missing from the private store: ${missing.join(' ')}`;
  const theirs = parseView(publicText);
  if (!theirs || publicText === null) return null;
  const behind = ours.copied
    ? ours.copied.from !== resourceHash(publicText)
    : hasNewer(theirs, ours, new Set(row.pages.map(publishedPageKey)));
  return behind ? 'published to the public store since it was copied' : null;
}

/** Delete from the public store what the app now keeps in the private one. */
async function deleteOld(publicToken: string, privateToken: string, apply: boolean): Promise<number> {
  // The database first, so that whatever it has was written to the stores
  // before they are listed.
  const [rows, workspaces] = await Promise.all([readPublications(), publicWorkspaceIds()]);
  const [inPublic, inPrivate] = await Promise.all([listBlobs(publicToken, ''), listBlobs(privateToken, '')]);
  // The private store has files under the same names, so be sure which is which.
  if (
    inPublic.some((blob) => !new URL(blob.url).hostname.endsWith('.public.blob.vercel-storage.com')) ||
    inPrivate.some((blob) => !new URL(blob.url).hostname.endsWith('.private.blob.vercel-storage.com'))
  ) {
    console.error('BLOB_READ_WRITE_TOKEN is not a public store\'s, or the other not a private one\'s. Nothing was deleted.');
    return 1;
  }
  const isOld = (blob: ListBlobResultBlob) => MOVED.some((prefix) => blob.pathname.startsWith(prefix));
  const old = inPublic.filter(isOld);
  const kept = new Map<string, number>();
  for (const blob of inPublic) {
    if (isOld(blob)) continue;
    const top = blob.pathname.includes('/') ? `${blob.pathname.split('/')[0]}/` : blob.pathname;
    kept.set(top, (kept.get(top) ?? 0) + 1);
  }
  const newest = Math.max(0, ...old.map((blob) => blob.uploadedAt.getTime()));

  section('Public store', [
    ...MOVED.map(
      (prefix) => `${apply ? 'to delete' : 'would delete'}: ${old.filter((b) => b.pathname.startsWith(prefix)).length} files under ${prefix}`,
    ),
    ...(old.length > 0 ? [`the newest of them was written ${new Date(newest).toISOString()}`] : []),
    ...[...kept].map(([top, n]) => `not touched: ${n} files under ${top}`),
  ]);
  if (old.length === 0) {
    console.log('\nDone: there is nothing to delete.');
    return 0;
  }

  const files: Listing = new Map(inPrivate.map((blob) => [blob.pathname, blob.uploadedAt]));
  const publicIds = byPublication(
    new Map(old.filter((b) => b.pathname.startsWith('api/v1/')).map((b) => [b.pathname, b.uploadedAt])),
  );
  const wrong: string[] = [];
  if (rows.length === 0) wrong.push('there are no publications in this database: is it the right one?');
  if (newest > Date.now() - QUIET_MS) {
    wrong.push('files were written there in the last half hour, so a deployment may still be using it');
  }
  for (const id of workspaces) {
    if (!files.has(navKey(id))) wrong.push(`workspace ${id} has no public site snapshot in the private store`);
  }
  await mapWithConcurrency(rows, AT_ONCE, async (row) => {
    const mine = publicIds.get(row.id);
    const why = mine && (await stillNeeded(row, mine, files));
    if (why) wrong.push(`${nameOf(row)}: ${why}`);
  });
  if (wrong.length > 0) {
    section('Still needed, so nothing was deleted:', wrong);
    return 1;
  }
  console.log(
    `\nThe private store has the ${rows.filter((r) => publicIds.has(r.id)).length} publications these files are of, ` +
      `and the snapshots of all ${workspaces.length} public workspaces.`,
  );
  if (!apply) {
    console.log('\nDry run finished: nothing was deleted. Run with --apply to delete them. It can\'t be undone.');
    return 0;
  }

  const inTurn = pace(WRITES_PER_SECOND / DELETE_BATCH, (err) => {
    if (err instanceof BlobServiceRateLimited) return err.retryAfter;
    return isUnavailable(err) ? 0 : null;
  });
  for (let i = 0; i < old.length; i += DELETE_BATCH) {
    const urls = old.slice(i, i + DELETE_BATCH).map((blob) => blob.url);
    await inTurn(() =>
      withTimeLimit(BLOB_LIMIT_MS, 'deleting old files', (abortSignal) =>
        del(urls, { token: publicToken, abortSignal }),
      ),
    );
    const done = i + urls.length;
    if (done % 2000 === 0) console.log(`deleted ${done} of ${old.length}`);
  }
  const left = (await Promise.all(MOVED.map((prefix) => listBlobs(publicToken, prefix)))).flat().length;
  console.log(left > 0 ? `\nNot finished: ${left} files are still there. Run this again.` : `\nDone: deleted ${old.length} files.`);
  return left > 0 ? 1 : 0;
}

/**
 * List the competitor timelines in the public store that no public competitor
 * should have: those the private store's snapshot, built afresh from the
 * database, doesn't. Returns how many workspaces have no snapshot there yet.
 */
async function compareTimelines(publicToken: string, privateToken: string): Promise<number> {
  const [before, now, workspaces] = await Promise.all([
    listStore(publicToken, 'site/v1/'),
    listStore(privateToken, 'site/v1/'),
    publicWorkspaceIds(),
  ]);
  const isPublic = new Set(workspaces);
  const missing = workspaces.filter((id) => !now.has(navKey(id)));
  const leftovers: string[] = [];
  let unknown = 0;
  for (const key of before.keys()) {
    const [, , workspaceId = '', kind] = key.split('/');
    if (kind !== 'competitor' || now.has(key)) continue;
    if (isPublic.has(workspaceId) && !now.has(navKey(workspaceId))) unknown++;
    else leftovers.push(isPublic.has(workspaceId) ? key : `${key} (nothing in this workspace is public)`);
  }
  section(`Competitor timelines in the public store that no public competitor should have: ${leftovers.length || 'none'}`, [
    ...leftovers,
    'Found by comparison with the private store, so right only just after `public-site:refresh --all`.',
    ...(unknown > 0 ? [`${unknown} more can't be judged until their workspaces' snapshots are built.`] : []),
  ]);
  section(
    `Public site snapshot: in the private store for ${workspaces.length - missing.length} of ` +
      `${workspaces.length} public workspaces.${missing.length > 0 ? ' Build the rest with `public-site:refresh`:' : ''}`,
    missing.length > 0 ? missing : ['None missing.'],
  );
  return missing.length;
}

// "main module" check: importing this from a test does not run it.
if (require.main === module) {
  void (async () => {
    let code = 1;
    try {
      code = await runCli(process.argv.slice(2));
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
    }
    await getDbClient().end();
    process.exit(code);
  })();
}
