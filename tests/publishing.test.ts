import { describe, it, expect } from 'vitest';

import {
  contentHash,
  deriveSeriesSlug,
  fleetSubPath,
  humanizeSlug,
  kebab,
  publicationSubPath,
  publishedBlobKey,
  suggestFolder,
} from '@/lib/publishing';

// Pure helpers for the in-app publishing path (ADR-008 Phase 9/10, #153). The
// publish handler and the /p/{ws}/{series}/{fleet} route are covered end-to-end
// by e2e/publishing.spec.ts.

describe('kebab / deriveSeriesSlug', () => {
  it('lowercases and hyphenates', () => {
    expect(deriveSeriesSlug('HYC Autumn League 2026')).toBe('hyc-autumn-league-2026');
  });

  it('collapses punctuation and trims stray hyphens', () => {
    expect(deriveSeriesSlug('M15 Westerns — Lough Derg!')).toBe('m15-westerns-lough-derg');
  });

  it('falls back to "series" when nothing usable remains', () => {
    expect(deriveSeriesSlug('!!!')).toBe('series');
  });

  it('is deterministic — no random suffix (workspace namespaces it)', () => {
    expect(deriveSeriesSlug('Spring Series')).toBe(deriveSeriesSlug('Spring Series'));
  });
});

describe('suggestFolder', () => {
  it('leaves out the season the folder sits under, wherever it falls', () => {
    expect(suggestFolder('2026-autumn-league', '2026')).toBe('autumn-league');
    expect(suggestFolder('autumn-league-2026', '2026')).toBe('autumn-league');
    expect(suggestFolder('autumn-2026-league', '2026')).toBe('autumn-league');
  });

  it('leaves out a season spanning two years, or either year alone', () => {
    expect(suggestFolder('winter-league-2025-26', '2025-26')).toBe('winter-league');
    expect(suggestFolder('winter-league-2025-2026', '2025-26')).toBe('winter-league');
    expect(suggestFolder('winter-league-2025', '2025-26')).toBe('winter-league');
    expect(suggestFolder('winter-league-2026', '2025-26')).toBe('winter-league');
    expect(suggestFolder('winter-league-2025-26', '2025-2026')).toBe('winter-league');
  });

  it('reads the year out of a season label with words around it', () => {
    expect(suggestFolder('summer-series-2026', 'Summer 2026')).toBe('summer-series');
    expect(suggestFolder('frostbites-2025-26', 'Winter 2025-26')).toBe('frostbites');
  });

  it('keeps a name that is only the season', () => {
    expect(suggestFolder('2026', '2026')).toBe('2026');
    expect(suggestFolder('2025-26', '2025-26')).toBe('2025-26');
  });

  it('removes whole segments only, and only the chosen season', () => {
    expect(suggestFolder('autumn-league-20260', '2026')).toBe('autumn-league-20260');
    expect(suggestFolder('hyc-autumn-league-2026', '2025')).toBe('hyc-autumn-league-2026');
    expect(suggestFolder('winter-league-26', '2025-26')).toBe('winter-league-26');
    expect(suggestFolder('spring-regatta', '2026')).toBe('spring-regatta');
  });

  it('suggests the whole slug with no season chosen', () => {
    expect(suggestFolder('autumn-league-2026', '')).toBe('autumn-league-2026');
  });
});

describe('humanizeSlug', () => {
  it('title-cases a shared-slug listing title', () => {
    expect(humanizeSlug('2026-lambay-races')).toBe('2026 Lambay Races');
  });

  it('drops empty segments from stray hyphens', () => {
    expect(humanizeSlug('spring--series-')).toBe('Spring Series');
  });
});

describe('fleetSubPath', () => {
  it('serves a single (default) fleet at "standings"', () => {
    expect(fleetSubPath('Default', true)).toBe('standings');
    expect(fleetSubPath('IRC', true)).toBe('standings');
  });

  it('uses the kebab fleet name for named fleets', () => {
    expect(fleetSubPath('IRC One', false)).toBe('irc-one');
    expect(fleetSubPath('Echo', false)).toBe('echo');
  });
});

describe('a single-race event\'s lone page (#347)', () => {
  it('is served at "results" rather than "standings"', () => {
    expect(fleetSubPath('Default', true, true)).toBe('results');
    expect(publicationSubPath('Default', true, 'lambay-race-2026', false, true)).toBe('results');
  });

  it('leaves named fleets alone — they are served at their own name either way', () => {
    expect(fleetSubPath('Class 1', false, true)).toBe('class-1');
    expect(publicationSubPath('Class 1', false, 'lambay-race-2026', false, true)).toBe('class-1');
  });

  it('still falls back to the series slug on a shared slug', () => {
    // The synthetic single fleet can't claim `results` any more than it could
    // claim `standings` when several series publish into one folder.
    expect(publicationSubPath('Default', true, 'lambay-race-2026', true, true)).toBe(
      'lambay-race-2026',
    );
  });
});

describe('publicationSubPath', () => {
  it('keeps the clean "standings" path for a sole contributor', () => {
    expect(publicationSubPath('Default', true, 'lambay-races-cruisers', false)).toBe(
      'standings',
    );
  });

  it('serves a *synthetic* default fleet at the series slug when co-publishing', () => {
    // Two single-fleet series whose only fleet is the synthetic "Default" must
    // not both claim "standings", so they fall back to the series slug.
    expect(publicationSubPath('Default', true, 'lambay-races-cruisers', true)).toBe(
      'lambay-races-cruisers',
    );
    expect(
      publicationSubPath('Default', true, 'lambay-races-one-designs', true),
    ).toBe('lambay-races-one-designs');
  });

  it('uses the kebab fleet name for a meaningfully-named lone fleet when co-publishing', () => {
    // A single fleet with a real name (e.g. IODAI's Regatta fleets) is a named
    // fleet that happens to be alone — it gets its own clean path, not the long
    // series slug.
    expect(
      publicationSubPath('Regatta Racing', true, 'iodai-munsters-2025-regatta-racing', true),
    ).toBe('regatta-racing');
    expect(
      publicationSubPath('Regatta', true, 'iodai-connachts-2021-regatta', true),
    ).toBe('regatta');
  });

  it('uses the kebab fleet name for named fleets, shared or not', () => {
    expect(publicationSubPath('IRC One', false, 'x', false)).toBe('irc-one');
    expect(publicationSubPath('IRC One', false, 'x', true)).toBe('irc-one');
  });
});

describe('publishedBlobKey', () => {
  it('mirrors the public URL path with the content hash appended', () => {
    expect(publishedBlobKey('hyc', 'autumn-league-2026', 'standings', 'abc123')).toBe(
      'p/hyc/autumn-league-2026/standings-abc123',
    );
    expect(publishedBlobKey('u-abc123', 'westerns', 'irc-1', 'deadbeef')).toBe(
      'p/u-abc123/westerns/irc-1-deadbeef',
    );
  });

  it('gives a fresh key when the content hash changes, stable otherwise', () => {
    const a = publishedBlobKey('hyc', 'autumn-league-2026', 'standings', 'hash-a');
    const b = publishedBlobKey('hyc', 'autumn-league-2026', 'standings', 'hash-b');
    expect(a).not.toBe(b);
    expect(publishedBlobKey('hyc', 'autumn-league-2026', 'standings', 'hash-a')).toBe(a);
  });
});

describe('contentHash', () => {
  it('is a stable 64-char sha-256 hex digest', async () => {
    const h = await contentHash(['<html>a</html>', '<html>b</html>']);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await contentHash(['<html>a</html>', '<html>b</html>'])).toBe(h);
  });

  it('changes when any page content changes', async () => {
    const base = await contentHash(['<html>a</html>']);
    expect(await contentHash(['<html>A</html>'])).not.toBe(base);
  });

  it('distinguishes page boundaries', async () => {
    expect(await contentHash(['ab', 'c'])).not.toBe(await contentHash(['a', 'bc']));
  });
});

describe('kebab (direct)', () => {
  it('is exported for reuse and handles empties', () => {
    expect(kebab('A B')).toBe('a-b');
    expect(kebab('')).toBe('series');
  });
});
