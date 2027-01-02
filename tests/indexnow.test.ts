// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';

import { indexNowKey, indexNowSite, submitToIndexNow } from '@/lib/indexnow';
import {
  renderSitemapIndex,
  renderUrlset,
  sitemapLocations,
} from '@/lib/published-sitemap';

const KEY = 'test-key-0123';
const SITE = { origin: 'https://app.example', key: KEY };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function answer(status: number, body = '') {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(body, { status }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

test('only a key the protocol allows is one', () => {
  for (const bad of ['', 'short', 'has space 123', 'a/../b-123456', 'x'.repeat(129)]) {
    vi.stubEnv('INDEXNOW_KEY', bad);
    expect(indexNowKey(), bad).toBeNull();
  }
  vi.stubEnv('INDEXNOW_KEY', ` ${KEY}\n`);
  expect(indexNowKey()).toBe(KEY);
});

test('nothing is sent from anywhere but production, or without a key', () => {
  vi.stubEnv('INDEXNOW_KEY', KEY);
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example/');
  vi.stubEnv('VERCEL_ENV', 'preview');
  expect(indexNowSite()).toBeNull();
  vi.stubEnv('VERCEL_ENV', 'production');
  expect(indexNowSite()).toEqual(SITE);
  vi.stubEnv('INDEXNOW_KEY', '');
  expect(indexNowSite()).toBeNull();
});

describe('submitting', () => {
  test('names the host, and the key file under /p/', async () => {
    const fetch = answer(200);
    await submitToIndexNow(SITE, ['https://app.example/p/hyc']);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.indexnow.org/indexnow');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      host: 'app.example',
      key: KEY,
      keyLocation: `https://app.example/p/${KEY}.txt`,
      urlList: ['https://app.example/p/hyc'],
    });
  });

  test('splits at 10,000 addresses, and sends nothing for none', async () => {
    const fetch = answer(202);
    await submitToIndexNow(SITE, []);
    expect(fetch).not.toHaveBeenCalled();
    await submitToIndexNow(SITE, Array.from({ length: 10_001 }, (_, i) => `https://app.example/p/${i}`));
    const sizes = fetch.mock.calls.map(
      ([, init]) => (JSON.parse(init.body as string) as { urlList: string[] }).urlList.length,
    );
    expect(sizes).toEqual([10_000, 1]);
  });

  test('a refusal is an error that says what was answered', async () => {
    answer(403, 'key not found');
    await expect(submitToIndexNow(SITE, ['https://app.example/p/hyc'])).rejects.toThrow(
      'IndexNow answered 403: key not found',
    );
  });
});

test('the addresses in our sitemaps read back as they were', () => {
  const locs = ['https://app.example/p/a', `https://app.example/p/x?a=1&b="2"'<3>`];
  const entries = locs.map((loc) => ({ loc, lastmod: 0 }));
  expect(sitemapLocations(renderUrlset(entries))).toEqual(locs);
  expect(sitemapLocations(renderSitemapIndex(entries))).toEqual(locs);
});
