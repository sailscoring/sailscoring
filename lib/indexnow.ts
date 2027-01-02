/**
 * IndexNow (indexnow.org): telling search engines which public pages a
 * publish changed, rather than waiting for them to look. Bing takes part, and
 * passes what it is sent to the other engines that do; Google doesn't.
 *
 * On where `INDEXNOW_KEY` is set. The key is public: it is served at
 * `/p/{key}.txt`, which is how an engine knows that whoever sent the
 * addresses runs the site. A key served there speaks for the addresses below
 * `/p/` and no others, so the directory at `/p` itself is never sent.
 *
 * Addresses are sent once, with no retry: the sitemaps carry the same pages
 * for an engine that missed them.
 */

import { withTimeLimit } from './time-limits';

const ENDPOINT = 'https://api.indexnow.org/indexnow';

/** The most addresses one request may carry. */
export const MAX_URLS_PER_REQUEST = 10_000;

const REQUEST_LIMIT_MS = 10_000;

/** What the protocol allows in a key. */
const KEY_RE = /^[A-Za-z0-9-]{8,128}$/;

/** The configured key, or null when there is none or it isn't a valid one. */
export function indexNowKey(): string | null {
  const key = process.env.INDEXNOW_KEY?.trim() ?? '';
  return KEY_RE.test(key) ? key : null;
}

/** The name of the key's file under `/p/`. It has a dot in it, which no
 *  workspace slug can. */
export function keyFileName(key: string): string {
  return `${key}.txt`;
}

export interface IndexNowSite {
  /** The public origin, with no trailing slash. */
  origin: string;
  key: string;
}

/** Where to send from, or null anywhere but production: a preview or a
 *  developer's machine has pages of its own that no engine should be told of. */
export function indexNowSite(): IndexNowSite | null {
  if (process.env.VERCEL_ENV !== 'production') return null;
  const key = indexNowKey();
  const origin = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/+$/, '');
  return key && origin ? { origin, key } : null;
}

/** Send the addresses, throwing when they aren't accepted. */
export async function submitToIndexNow(
  { origin, key }: IndexNowSite,
  urls: readonly string[],
): Promise<void> {
  for (let i = 0; i < urls.length; i += MAX_URLS_PER_REQUEST) {
    await withTimeLimit(REQUEST_LIMIT_MS, 'sending addresses to IndexNow', async (signal) => {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          host: new URL(origin).host,
          key,
          keyLocation: `${origin}/p/${keyFileName(key)}`,
          urlList: urls.slice(i, i + MAX_URLS_PER_REQUEST),
        }),
        cache: 'no-store',
        signal,
      });
      // 202 is accepted too: the engine has yet to fetch the key file.
      if (res.status !== 200 && res.status !== 202) {
        const said = (await res.text().catch(() => '')).slice(0, 300);
        throw new Error(`IndexNow answered ${res.status}${said ? `: ${said}` : ''}`);
      }
    });
  }
}
