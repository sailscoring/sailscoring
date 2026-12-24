import 'server-only';
import { createHash } from 'node:crypto';
import { BlobServiceRateLimited, del, get, put } from '@vercel/blob';
import { eq } from 'drizzle-orm';

import { privateBlobToken, publicBlobToken } from './blob-tokens';
import { getDb } from './db/client';
import * as schema from './db/schema';
import { pace, type Pace } from './pace';
import { BLOB_LIMIT_MS, isUnavailable, withTimeLimit } from './time-limits';

/**
 * Storage for what publishing writes (ADR-008 Phase 9). Two kinds of file:
 *
 *   - Published files: results pages and their data files. Each publish writes
 *     new keys that are never overwritten, and a file is found by the locator
 *     its write returned, which `published_series` stores. `readPublishedHtml`
 *     and its siblings.
 *   - Published objects: the public site snapshot (`site/v1/`) and the
 *     published results API's resources (`api/v1/`). Each is found by its key
 *     alone, and most are overwritten in place, so a read must see the last
 *     write. `readPublishedObject` and its siblings.
 *
 * And two places for them, so the publish flow is identical everywhere:
 *
 *   - Production (`BLOB_READ_WRITE_TOKEN` set): Vercel Blob. Published files go
 *     in the public store, where the locator is the absolute blob URL.
 *     Published objects go in a private store of their own
 *     (`BLOB_PRIVATE_READ_WRITE_TOKEN`): only a private store has a read that
 *     is sure to return the latest content. A read of a public file can come
 *     from Blob's cache, a minute or more out of date, whatever `useCache`
 *     says.
 *   - Local dev / CI / e2e (no token): the `published_blobs` Postgres table,
 *     for both kinds. The locator is `db:{key}`, read back through the same DB.
 *
 * `readPublishedHtml` dispatches on the locator's shape, so the `/p/{slug}`
 * route needn't know which backend produced a publication, and local
 * development stays free of external services (the ADR's stated goal).
 *
 * Every call to Blob has a time limit, after which it is aborted and throws.
 * A write given up on may still land, if Blob already had all of it. Every
 * call also passes its store's token rather than leave Blob's client to find
 * one: it can pick another credential, and so another store, from the
 * environment.
 */

const DB_PREFIX = 'db:';
const OBJECT_TYPE = 'application/json; charset=utf-8';

/** Store `body` at `key`, overwriting any previous content. Returns a locator.
 *  Pages are HTML (the default); the publication's `.sailscoring.json` data
 *  file (ADR-012) goes through the same store with its own content type. */
export async function putPublishedHtml(
  key: string,
  body: string,
  contentType = 'text/html; charset=utf-8',
): Promise<string> {
  const token = publicBlobToken();
  if (token) return writeToBlob(key, body, { access: 'public', token, contentType });
  await writeFallback(key, body);
  return `${DB_PREFIX}${key}`;
}

/**
 * Read the HTML for a locator returned by `putPublishedHtml`, or null.
 *
 * No cache-busting is needed: each publish writes a content-addressed blob key
 * (see `publishedBlobKey`), so a locator always names an immutable object that
 * is never overwritten. `cache: 'no-store'` keeps Next.js from caching the
 * fetch; the `/p/...` route applies its own `Cache-Control`/ETag to the served
 * response. The Postgres fallback reads its row directly.
 */
export async function readPublishedHtml(
  locator: string,
): Promise<string | null> {
  if (locator.startsWith(DB_PREFIX)) {
    return readFallback(locator.slice(DB_PREFIX.length));
  }

  return withTimeLimit(BLOB_LIMIT_MS, `reading ${locator}`, async (signal) => {
    const res = await fetch(locator, { cache: 'no-store', signal });
    return res.ok ? res.text() : null;
  });
}

/**
 * Delete the stored HTML for a locator returned by `putPublishedHtml`. The
 * unpublish path (#164) calls this for each of a publication's pages before
 * dropping the row. Dispatches on the locator like `readPublishedHtml`: a
 * `db:` locator deletes the fallback row; a Blob URL is removed from the store.
 * Idempotent — `del` no-ops on a missing object.
 */
export async function deletePublishedHtml(locator: string): Promise<void> {
  if (locator.startsWith(DB_PREFIX)) {
    await deleteFallback(locator.slice(DB_PREFIX.length));
    return;
  }
  await deleteFromBlob(locator, publicBlobToken() ?? undefined);
}

let objectWrites: Pace = (call) => call();

/**
 * Write and delete published objects no faster than `perSecond` from here on,
 * waiting and trying again when Blob refuses one. For a script that writes
 * thousands of them: Blob allows 75 writes a second on our plan, deletes
 * included, the app's own among them, and its client doesn't try again
 * when it is refused for going over.
 */
export function paceObjectWrites(perSecond: number): void {
  objectWrites = pace(perSecond, (err) => {
    if (err instanceof BlobServiceRateLimited) return err.retryAfter;
    return isUnavailable(err) ? 0 : null;
  });
}

/** Store `text` at `key`, overwriting any previous content. */
export async function putPublishedObject(key: string, text: string): Promise<void> {
  const token = privateBlobToken();
  if (token) {
    await objectWrites(() =>
      writeToBlob(key, text, { access: 'private', token, contentType: OBJECT_TYPE }),
    );
    return;
  }
  await writeFallback(key, text);
}

/**
 * Read the object stored at `key`, or null: as it is now, even if it was
 * written a moment ago. In a private store `useCache: false` guarantees that.
 * An object that is never overwritten (`immutable`) can come from Blob's
 * cache, which is quicker: no version of it can be out of date.
 */
export async function readPublishedObject(
  key: string,
  opts: { immutable?: boolean } = {},
): Promise<string | null> {
  const token = privateBlobToken();
  if (!token) return readFallback(key);
  return withTimeLimit(BLOB_LIMIT_MS, `reading ${key} from Blob`, async (abortSignal) => {
    const result = await get(key, {
      access: 'private',
      token,
      useCache: opts.immutable === true,
      abortSignal,
    });
    if (!result || result.statusCode !== 200) return null;
    return new Response(result.stream).text();
  });
}

/**
 * Read the object at `key` unless it still has the ETag `etag`: for a reader
 * that holds a copy and wants it only if it changed. Like
 * {@link readPublishedObject}, never an out-of-date copy. Null when nothing is
 * stored at `key`.
 */
export async function readPublishedObjectIfChanged(
  key: string,
  etag?: string,
): Promise<{ unchanged: true } | { unchanged: false; text: string; etag: string } | null> {
  const token = privateBlobToken();
  if (!token) {
    const text = await readFallback(key);
    if (text === null) return null;
    const tag = createHash('md5').update(text).digest('hex');
    return tag === etag ? { unchanged: true } : { unchanged: false, text, etag: tag };
  }
  return withTimeLimit(BLOB_LIMIT_MS, `reading ${key} from Blob`, async (abortSignal) => {
    const result = await get(key, {
      access: 'private',
      token,
      useCache: false,
      abortSignal,
      ...(etag ? { ifNoneMatch: etag } : {}),
    });
    if (!result) return null;
    if (result.statusCode === 304) return { unchanged: true };
    return {
      unchanged: false,
      text: await new Response(result.stream).text(),
      etag: result.blob.etag,
    };
  });
}

/** Delete the object at `key`. Idempotent. */
export async function deletePublishedObject(key: string): Promise<void> {
  const token = privateBlobToken();
  if (token) await objectWrites(() => deleteFromBlob(key, token));
  else await deleteFallback(key);
}

async function writeToBlob(
  key: string,
  body: string,
  opts: { access: 'public' | 'private'; token: string; contentType: string },
): Promise<string> {
  const blob = await withTimeLimit(BLOB_LIMIT_MS, `writing ${key} to Blob`, (abortSignal) =>
    put(key, body, { ...opts, addRandomSuffix: false, allowOverwrite: true, abortSignal }),
  );
  return blob.url;
}

function deleteFromBlob(urlOrKey: string, token: string | undefined): Promise<void> {
  return withTimeLimit(BLOB_LIMIT_MS, `deleting ${urlOrKey} from Blob`, (abortSignal) =>
    del(urlOrKey, { token, abortSignal }),
  );
}

async function writeFallback(key: string, body: string): Promise<void> {
  await getDb()
    .insert(schema.publishedBlobs)
    .values({ key, html: body, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: schema.publishedBlobs.key,
      set: { html: body, updatedAt: new Date() },
    });
}

async function readFallback(key: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ html: schema.publishedBlobs.html })
    .from(schema.publishedBlobs)
    .where(eq(schema.publishedBlobs.key, key))
    .limit(1);
  return row?.html ?? null;
}

async function deleteFallback(key: string): Promise<void> {
  await getDb().delete(schema.publishedBlobs).where(eq(schema.publishedBlobs.key, key));
}
