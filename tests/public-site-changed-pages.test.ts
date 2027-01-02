import { describe, expect, test } from 'vitest';

import { changedPageUrls } from '@/lib/public-site/changed-pages';
import type { SiteListing, SiteNav } from '@/lib/public-site/format';
import type { SitemapSource } from '@/lib/public-site/sitemap';

const ORIGIN = 'https://app.example';
const BASE = `${ORIGIN}/p/hyc`;
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 1);

interface Pub {
  slug: string;
  /** Sub-path → its content's hash, or null for a page that has none. */
  pages: Record<string, string | null>;
  publishedAt?: number;
  category?: boolean;
}

/** A snapshot of a workspace with these publications, all in 2026. */
function snapshot(pubs: Pub[], workspaceSlug = 'hyc'): SitemapSource {
  const at = (p: Pub) => p.publishedAt ?? NOW - 30 * DAY;
  const nav: SiteNav = {
    version: 1,
    digests: { site: '', people: '' },
    workspace: { id: 'w', slug: workspaceSlug, name: 'HYC', logo: '', features: [], listed: true },
    folderMeta: [],
    seasonRows: {
      publications: pubs.map((p) => ({
        slug: p.slug, seriesName: p.slug, publishedAt: at(p), startDate: '2026-05-01',
      })),
      defined: [],
    },
    categories: [
      { id: 'c', name: 'Opens', slug: 'opens', formerSlugs: [], displayOrder: 0, publishedCount: 1 },
    ],
    redirects: {},
    groups: Object.fromEntries(pubs.map((p) => [p.slug, { name: p.slug, hash: 'x' }])),
    listing: null,
    indexRows: null,
    competitorsLink: false,
    competitorIndex: null,
    rankings: [],
    retired: {},
  };
  return {
    nav,
    rows: pubs.map((p) => ({
      slug: p.slug,
      seriesName: p.slug,
      pages: Object.entries(p.pages).map(([subPath, contentHash]) => ({
        fleetName: subPath, subPath, ...(contentHash ? { contentHash } : {}),
      })),
      dataSubPath: 'data.sailscoring.json',
      summary: null,
      publishedAt: at(p),
      categoryId: p.category ? 'c' : null,
    })),
    listing: pubs.map((p) => ({
      slug: p.slug, title: p.slug, publishedAt: at(p), fleetCount: 1, season: '2026',
      categoryName: p.category ? 'Opens' : null, categoryOrder: 0, seriesOrder: 0,
      contributors: [],
    })) as unknown as SiteListing,
  };
}

const changed = (before: SitemapSource | null, after: SitemapSource) =>
  changedPageUrls(before, after, ORIGIN, NOW - DAY).sort();

const league: Pub = { slug: 'league', pages: { irc: 'a', echo: 'b' } };

describe('what a publish changed', () => {
  test('nothing, when the pages are the same', () => {
    expect(changed(snapshot([league]), snapshot([league]))).toEqual([]);
  });

  test('a page with new results, and neither its siblings nor the indexes', () => {
    const after = snapshot([{ ...league, pages: { irc: 'a2', echo: 'b' }, publishedAt: NOW }]);
    expect(changed(snapshot([league]), after)).toEqual([`${BASE}/league/irc`]);
  });

  test('a page with no hash goes by when it was published', () => {
    const old = { slug: '2019', pages: { 'cup/one': null, 'cup/two': null } };
    expect(changed(snapshot([old]), snapshot([{ ...old, publishedAt: NOW }]))).toEqual([
      `${BASE}/2019/cup/one`,
      `${BASE}/2019/cup/two`,
    ]);
  });

  test('a new event, with every index above it', () => {
    const cup: Pub = { slug: 'cup', pages: { 'gold/one': 'z' }, category: true };
    expect(changed(snapshot([league]), snapshot([league, cup]))).toEqual(
      [
        BASE,
        `${BASE}/-/opens`,
        `${BASE}/2026`,
        `${BASE}/cup`,
        `${BASE}/cup/gold`,
        `${BASE}/cup/gold/one`,
      ].sort(),
    );
  });

  test('an unpublished page, with the indexes that named it', () => {
    const after = snapshot([{ ...league, pages: { irc: 'a' } }]);
    expect(changed(snapshot([league]), after)).toEqual(
      [BASE, `${BASE}/2026`, `${BASE}/league`, `${BASE}/league/echo`].sort(),
    );
  });

  test('the last event unpublished', () => {
    expect(changed(snapshot([league]), snapshot([]))).toEqual(
      [BASE, `${BASE}/2026`, `${BASE}/league`, `${BASE}/league/echo`, `${BASE}/league/irc`].sort(),
    );
  });

  test('a workspace at a new address, both where it was and where it is', () => {
    const urls = changed(snapshot([league]), snapshot([league], 'howth'));
    expect(urls).toContain(`${BASE}/league/irc`);
    expect(urls).toContain(`${ORIGIN}/p/howth/league/irc`);
  });
});

test('a first publish is new, and so is only what is recent when there is no snapshot', () => {
  const fresh: Pub = { slug: 'cup', pages: { one: 'z' }, publishedAt: NOW };
  expect(changed(snapshot([]), snapshot([league]))).toContain(`${BASE}/league/irc`);
  const urls = changed(null, snapshot([league, fresh]));
  expect(urls).toContain(`${BASE}/cup/one`);
  expect(urls).toContain(BASE);
  expect(urls.filter((u) => u.includes('league'))).toEqual([]);
});
