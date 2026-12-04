import 'server-only';

import { createHash } from 'node:crypto';

import {
  deletePublishedObject,
  putPublishedHtml,
  readPublishedObject,
  readPublishedObjectIfChanged,
} from '../blob-storage';

/**
 * Reading and writing the public site snapshot's objects (#792), through the
 * same store as the published pages: Vercel Blob in production, the
 * `published_blobs` table where no Blob token is configured (local
 * development, CI, e2e).
 */

const JSON_TYPE = 'application/json; charset=utf-8';

export function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

export async function putJson(key: string, text: string): Promise<void> {
  await putPublishedHtml(key, text, JSON_TYPE);
}

export async function deleteKey(key: string): Promise<void> {
  await deletePublishedObject(key);
}

/** An object as it stands now, read past every cache. For a rebuild, which
 *  must see what the last rebuild wrote. */
export async function readCurrent<T>(key: string): Promise<T | null> {
  const text = await readPublishedObject(key);
  return text === null ? null : (JSON.parse(text) as T);
}

/**
 * What this instance last read of each object that changes in place — the
 * navs, the workspace map, the directory — with the store's ETag for it. A
 * Fluid instance serves many requests, so a page asks the store only whether
 * the object changed, and transfers it only when it has.
 */
const held = new Map<string, { etag: string; value: unknown }>();

/** An object that changes in place, current as of this request, with an
 *  ETag that changes whenever it does. Null when nothing is stored. */
export async function readFresh<T>(key: string): Promise<{ value: T; etag: string } | null> {
  const mine = held.get(key);
  const res = await readPublishedObjectIfChanged(key, mine?.etag);
  if (res === null) {
    held.delete(key);
    return null;
  }
  if (res.unchanged && mine) return { value: mine.value as T, etag: mine.etag };
  if (res.unchanged) return readFresh<T>(key);
  const value = JSON.parse(res.text) as T;
  held.set(key, { etag: res.etag, value });
  return { value, etag: res.etag };
}

/**
 * Content objects never change once written, so an instance keeps the most
 * recently read few: a crawler walking one season's pages reads the same
 * slug group for each of them.
 */
const CONTENT_HELD = 32;
const content = new Map<string, unknown>();

/** A content object, which never changes once written. Null when missing. */
export async function readContent<T>(key: string): Promise<T | null> {
  if (content.has(key)) {
    const value = content.get(key);
    // Re-inserting moves it to the back: the map's order is recency.
    content.delete(key);
    content.set(key, value);
    return value as T;
  }
  const text = await readPublishedObject(key, { immutable: true });
  if (text === null) return null;
  const value = JSON.parse(text) as T;
  content.set(key, value);
  if (content.size > CONTENT_HELD) content.delete(content.keys().next().value!);
  return value;
}

/** Forget what this instance holds — for tests that rewrite the store. */
export function forgetHeldObjects(): void {
  held.clear();
  content.clear();
}
