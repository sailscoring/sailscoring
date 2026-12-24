import 'server-only';
import { createHash } from 'node:crypto';
import { del, get, put } from '@vercel/blob';
import { eq } from 'drizzle-orm';

import { getDb } from './db/client';
import * as schema from './db/schema';
import { BLOB_LIMIT_MS, withTimeLimit } from './time-limits';

/**
 * Storage for published results HTML (ADR-008 Phase 9). Two backends behind one
 * surface so the publish flow is identical everywhere:
 *
 *   - Production (`BLOB_READ_WRITE_TOKEN` set): Vercel Blob, public access. The
 *     locator is the absolute blob URL.
 *   - Local dev / CI / e2e (no token): the `published_blobs` Postgres table.
 *     The locator is `db:{key}`, read back through the same DB.
 *
 * `pages[].blobUrl` in `published_series` stores whichever locator was used;
 * `readPublishedHtml` dispatches on its shape. This keeps local development
 * free of external services (the ADR's stated goal) without the `/p/{slug}`
 * route having to know which backend produced a publication.
 *
 * Every call to Blob has a time limit, after which it is aborted and throws.
 * A write given up on may still land, if Blob already had all of it.
 */

const DB_PREFIX = 'db:';

/** The store's token, passed on every call rather than left for Blob's client
 *  to find: with none given, it can pick another credential, and so another
 *  store, from the environment. */
function blobToken(): string | undefined {
  return process.env.BLOB_READ_WRITE_TOKEN || undefined;
}

/** Store `body` at `key`, overwriting any previous content. Returns a locator.
 *  Pages are HTML (the default); the publication's `.sailscoring.json` data
 *  file (ADR-012) goes through the same store with its own content type. */
export async function putPublishedHtml(
  key: string,
  body: string,
  contentType = 'text/html; charset=utf-8',
): Promise<string> {
  const token = blobToken();
  if (token) {
    const blob = await withTimeLimit(BLOB_LIMIT_MS, `writing ${key} to Blob`, (abortSignal) =>
      put(key, body, {
        access: 'public',
        token,
        contentType,
        addRandomSuffix: false,
        allowOverwrite: true,
        abortSignal,
      }),
    );
    return blob.url;
  }

  await getDb()
    .insert(schema.publishedBlobs)
    .values({ key, html: body, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: schema.publishedBlobs.key,
      set: { html: body, updatedAt: new Date() },
    });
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
    const key = locator.slice(DB_PREFIX.length);
    const [row] = await getDb()
      .select({ html: schema.publishedBlobs.html })
      .from(schema.publishedBlobs)
      .where(eq(schema.publishedBlobs.key, key))
      .limit(1);
    return row?.html ?? null;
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
    const key = locator.slice(DB_PREFIX.length);
    await getDb()
      .delete(schema.publishedBlobs)
      .where(eq(schema.publishedBlobs.key, key));
    return;
  }
  await deleteFromBlob(locator);
}

/**
 * Read the object stored at `key`, or null. For objects kept at a fixed key
 * and overwritten in place — the published results API's resources — which a
 * reader finds from the key alone, with no row to look its locator up in.
 *
 * `useCache: false` reads Blob's origin rather than its edge cache: an
 * overwritten object can stay cached at the edge after it changes, and the
 * API's own CDN purge would otherwise re-cache the old content. Each read
 * already sits behind that CDN, so the origin sees one read per resource per
 * cache period, not one per request.
 */
export async function readPublishedObject(
  key: string,
  opts: { immutable?: boolean } = {},
): Promise<string | null> {
  const token = blobToken();
  if (!token) return readFallbackObject(key);
  // An object written once at a content-addressed key and never overwritten
  // can come from Blob's edge cache: no version of it can be stale.
  return withTimeLimit(BLOB_LIMIT_MS, `reading ${key} from Blob`, async (abortSignal) => {
    const result = await get(key, {
      access: 'public',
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
 * {@link readPublishedObject}, from Blob's origin rather than its edge cache.
 * Null when nothing is stored at `key`.
 */
export async function readPublishedObjectIfChanged(
  key: string,
  etag?: string,
): Promise<{ unchanged: true } | { unchanged: false; text: string; etag: string } | null> {
  const token = blobToken();
  if (!token) {
    const text = await readFallbackObject(key);
    if (text === null) return null;
    const tag = createHash('md5').update(text).digest('hex');
    return tag === etag ? { unchanged: true } : { unchanged: false, text, etag: tag };
  }
  return withTimeLimit(BLOB_LIMIT_MS, `reading ${key} from Blob`, async (abortSignal) => {
    const result = await get(key, {
      access: 'public',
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

async function readFallbackObject(key: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ html: schema.publishedBlobs.html })
    .from(schema.publishedBlobs)
    .where(eq(schema.publishedBlobs.key, key))
    .limit(1);
  return row?.html ?? null;
}

/** Delete the object at `key`, as stored by `putPublishedHtml`. Idempotent. */
export async function deletePublishedObject(key: string): Promise<void> {
  if (!blobToken()) {
    await getDb().delete(schema.publishedBlobs).where(eq(schema.publishedBlobs.key, key));
    return;
  }
  await deleteFromBlob(key);
}

function deleteFromBlob(urlOrKey: string): Promise<void> {
  return withTimeLimit(BLOB_LIMIT_MS, `deleting ${urlOrKey} from Blob`, (abortSignal) =>
    del(urlOrKey, { token: blobToken(), abortSignal }),
  );
}
