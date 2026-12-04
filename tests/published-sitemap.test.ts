import { describe, expect, it } from 'vitest';

import type { PublicIndexInputRow } from '@/lib/published-index-json';
import {
  renderSitemapIndex,
  renderUrlset,
  sitemapIndexEntries,
  workspaceSitemapEntries,
} from '@/lib/published-sitemap';

const ORIGIN = 'https://app.example';
const T1 = Date.UTC(2026, 5, 1, 12, 0, 0);
const T2 = Date.UTC(2026, 6, 15, 9, 30, 0);

function pub(slug: string, subPaths: string[], publishedAt: number): PublicIndexInputRow {
  return {
    slug,
    seriesName: slug,
    pages: subPaths.map((subPath) => ({ fleetName: subPath, subPath })),
    dataSubPath: 'data.sailscoring.json',
    summary: null,
    publishedAt,
  };
}

function locs(entries: { loc: string }[]): string[] {
  return entries.map((e) => e.loc);
}

describe('workspaceSitemapEntries', () => {
  const base = {
    origin: ORIGIN,
    workspaceSlug: 'rcyc',
    seasonSegments: [] as string[],
    categorySlugs: [] as string[],
    rankingSlugs: [] as string[],
  };

  it('lists the workspace, each slug and each results page', () => {
    const entries = workspaceSitemapEntries({
      ...base,
      publications: [pub('2026', ['irc-1', 'irc-2'], T1)],
    });
    expect(locs(entries)).toEqual([
      'https://app.example/p/rcyc',
      'https://app.example/p/rcyc/2026',
      'https://app.example/p/rcyc/2026/irc-1',
      'https://app.example/p/rcyc/2026/irc-2',
    ]);
  });

  it('never lists the data file', () => {
    const entries = workspaceSitemapEntries({
      ...base,
      publications: [pub('2026', ['irc-1'], T1)],
    });
    expect(locs(entries).some((l) => l.endsWith('.sailscoring.json'))).toBe(false);
  });

  it('lists a folder once, beside the pages inside it', () => {
    const entries = workspaceSitemapEntries({
      ...base,
      publications: [pub('2026', ['cork-week/irc-1', 'cork-week/irc-2'], T1)],
    });
    expect(locs(entries)).toEqual([
      'https://app.example/p/rcyc',
      'https://app.example/p/rcyc/2026',
      'https://app.example/p/rcyc/2026/cork-week',
      'https://app.example/p/rcyc/2026/cork-week/irc-1',
      'https://app.example/p/rcyc/2026/cork-week/irc-2',
    ]);
  });

  it('dates a page by its publish, and a shared slug and the workspace by the newest', () => {
    const entries = workspaceSitemapEntries({
      ...base,
      publications: [pub('2026', ['laser'], T1), pub('2026', ['420'], T2)],
    });
    const at = new Map(entries.map((e) => [e.loc, e.lastmod]));
    expect(at.get('https://app.example/p/rcyc')).toBe(T2);
    expect(at.get('https://app.example/p/rcyc/2026')).toBe(T2);
    expect(at.get('https://app.example/p/rcyc/2026/laser')).toBe(T1);
    expect(at.get('https://app.example/p/rcyc/2026/420')).toBe(T2);
  });

  it('adds season, category and ranking pages', () => {
    const entries = workspaceSitemapEntries({
      ...base,
      publications: [pub('spring', ['standings'], T1)],
      seasonSegments: ['2026'],
      categorySlugs: ['dinghies'],
      rankingSlugs: ['optimist-2026'],
    });
    expect(locs(entries)).toEqual(
      expect.arrayContaining([
        'https://app.example/p/rcyc/2026',
        'https://app.example/p/rcyc/-/dinghies',
        'https://app.example/p/rcyc/rankings',
        'https://app.example/p/rcyc/ranking/optimist-2026',
      ]),
    );
  });

  it('never lists the competitor index or a timeline', () => {
    const entries = workspaceSitemapEntries({
      ...base,
      publications: [pub('2026', ['irc-1'], T1)],
      rankingSlugs: ['league'],
    });
    expect(locs(entries).some((l) => /\/competitors?(\/|$)/.test(l))).toBe(false);
  });

  it('is empty when nothing is published', () => {
    expect(workspaceSitemapEntries({ ...base, publications: [] })).toEqual([]);
  });

  it('escapes path segments', () => {
    const entries = workspaceSitemapEntries({
      ...base,
      publications: [pub('2026', ['a b'], T1)],
    });
    expect(locs(entries)).toContain('https://app.example/p/rcyc/2026/a%20b');
  });
});

describe('sitemap XML', () => {
  it('renders a urlset with W3C dates', () => {
    const xml = renderUrlset([
      { loc: 'https://app.example/p/rcyc', lastmod: T1 },
      { loc: 'https://app.example/p/rcyc/-/dinghies' },
    ]);
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
    expect(xml).toContain(
      '<url><loc>https://app.example/p/rcyc</loc><lastmod>2026-06-01T12:00:00Z</lastmod></url>',
    );
    expect(xml).toContain('<url><loc>https://app.example/p/rcyc/-/dinghies</loc></url>');
  });

  it('renders a sitemap index naming each workspace sitemap', () => {
    const xml = renderSitemapIndex(
      sitemapIndexEntries(ORIGIN, [{ slug: 'rcyc', lastPublishedAt: T2 }]),
    );
    expect(xml).toContain('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml).toContain(
      '<sitemap><loc>https://app.example/p/rcyc/sitemap.xml</loc><lastmod>2026-07-15T09:30:00Z</lastmod></sitemap>',
    );
  });
});
