// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { renderSitemapIndex, renderUrlset } from '@/lib/published-sitemap';
import { main } from '@/scripts/submit-indexnow';

const ORIGIN = 'https://app.example';
const KEY = 'test-key-0123';

let served: string;
let sent: string[][];

beforeEach(() => {
  served = KEY;
  sent = [];
  vi.stubEnv('INDEXNOW_KEY', KEY);
  vi.stubEnv('NEXT_PUBLIC_APP_URL', ORIGIN);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const locs = (...paths: string[]) => paths.map((p) => ({ loc: `${ORIGIN}/p/${p}` }));
  const site: Record<string, () => string> = {
    [`${ORIGIN}/p/sitemap.xml`]: () =>
      renderSitemapIndex(locs('hyc/sitemap.xml', 'rcyc/sitemap.xml')),
    [`${ORIGIN}/p/hyc/sitemap.xml`]: () => renderUrlset(locs('hyc', 'hyc/2026')),
    [`${ORIGIN}/p/rcyc/sitemap.xml`]: () => renderUrlset(locs('rcyc')),
    [`${ORIGIN}/p/${KEY}.txt`]: () => served,
  };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      sent.push((JSON.parse(init.body as string) as { urlList: string[] }).urlList);
      return new Response('', { status: 200 });
    }
    return site[url] ? new Response(site[url]()) : new Response('', { status: 404 });
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('sends nothing until told to', async () => {
  expect(await main([])).toBe(0);
  expect(sent).toEqual([]);
});

test('sends every page the sitemaps name, or those of the workspaces given', async () => {
  expect(await main(['--send'])).toBe(0);
  expect(await main(['--send', 'rcyc'])).toBe(0);
  expect(sent).toEqual([
    [`${ORIGIN}/p/hyc`, `${ORIGIN}/p/hyc/2026`, `${ORIGIN}/p/rcyc`],
    [`${ORIGIN}/p/rcyc`],
  ]);
});

test('refuses a workspace the sitemaps leave out, and a key the site does not serve', async () => {
  expect(await main(['--send', 'unlisted'])).toBe(1);
  served = 'another-key';
  expect(await main(['--send'])).toBe(1);
  expect(sent).toEqual([]);
});
