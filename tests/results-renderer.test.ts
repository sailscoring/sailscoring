import { REPEATED_LOGO_CSS, repeatedLogoStyle } from '@/lib/header-logos';
import { describe, it, expect } from 'vitest';
import {
  renderSeriesHtml,
  renderCombinedSeriesHtml,
  renderPrizesHtml,
  renderCompetitorListHtml,
} from '@/lib/results-renderer';
import {
  assembleSeriesResultsData,
  formatTimeBehind,
  type SeriesResultsData,
  type RaceData,
  type StandingRowData,
  type CompetitorListRow,
  type CompetitorListGroup,
} from '@/lib/results-view';
import type { CompetitorFieldKey, ResultCode } from '@/lib/types';
import type { PrizeAllocation } from '@/lib/prizes';
import type { SignInOutSheet } from '@/lib/sign-in-out-sheet';

// ---- Fixtures ----

function makeStanding(
  rank: number,
  sail: string,
  helm: string,
  scores: Array<{ points: number; resultCode?: ResultCode; podiumRank?: 1 | 2 | 3 }>,
): StandingRowData {
  const totalPoints = scores.reduce((s, r) => s + r.points, 0);
  return {
    rank,
    sailNumber: sail,
    helm: [helm],
    raceScores: scores.map((s) => ({
      points: s.points,
      resultCode: s.resultCode ?? null,
      isDiscard: false,
      podiumRank: s.podiumRank ?? null,
      penaltyCode: null,
      penaltyOverride: null,
      isRedress: false,
    })),
    totalPoints,
    netPoints: totalPoints,
  };
}

function makeRace(n: number, results: Array<[string, string, number, ResultCode | null]>): RaceData {
  return {
    raceNumber: n,
    date: `2025-06-0${n}`,
    label: `R${n}`,
    anchorId: `r${n}`,
    results: results.map(([sail, helm, points, code], i) => ({
      rank: i + 1,
      sailNumber: sail,
      helm: [helm],
      place: code === null ? points : null,
      points,
      resultCode: code,
      penaltyCode: null,
      penaltyOverride: null,
    })),
  };
}

const MINIMAL: SeriesResultsData = {
  series: { name: 'Test Series', venue: 'Test Venue' },
  enabledCompetitorFields: ['club'],
  races: [
    makeRace(1, [['42', 'Alice', 1, null], ['99', 'Bob', 2, null]]),
    makeRace(2, [['99', 'Bob', 1, null], ['42', 'Alice', 2, null]]),
  ],
  standings: [
    makeStanding(1, '42', 'Alice', [
      { points: 1, podiumRank: 1 },
      { points: 2, podiumRank: 2 },
    ]),
    makeStanding(2, '99', 'Bob', [
      { points: 2, podiumRank: 2 },
      { points: 1, podiumRank: 1 },
    ]),
  ],
};

// ---- renderSeriesHtml ----

describe('renderSeriesHtml', () => {
  it('produces a complete HTML document', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('</html>');
  });

  it('carries share-card tags naming the event, not "sail scoring results"', () => {
    // A results link is shared by being pasted into a WhatsApp group. Without
    // these the card is bare, and the previewer goes looking for a favicon.
    const html = renderSeriesHtml(MINIMAL);
    expect(html).toContain(
      '<meta property="og:title" content="Results for Test Series at Test Venue">',
    );
    expect(html).toContain(
      '<meta property="og:description" content="Provisional results for Test Series at Test Venue.">',
    );
    expect(html).toContain('<meta property="og:site_name" content="Sail Scoring">');
    expect(html).toContain('<meta property="og:type" content="website">');
    expect(html).not.toContain('content="sail scoring results"');
    // No og:url: the same file is uploaded to club servers over FTP, where the
    // app's own origin would be the wrong answer.
    expect(html).not.toContain('og:url');
  });

  it('points the share card at the app\u2019s own image when it knows the origin', () => {
    const previous = process.env.NEXT_PUBLIC_APP_URL;
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.sailscoring.ie/';
    try {
      const html = renderSeriesHtml(MINIMAL);
      expect(html).toContain(
        '<meta property="og:image" content="https://app.sailscoring.ie/opengraph-image.png">',
      );
      expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
    } finally {
      process.env.NEXT_PUBLIC_APP_URL = previous;
    }
  });

  it('falls back to a card with no image when no origin is configured', () => {
    const previous = process.env.NEXT_PUBLIC_APP_URL;
    process.env.NEXT_PUBLIC_APP_URL = '';
    try {
      const html = renderSeriesHtml(MINIMAL);
      expect(html).not.toContain('og:image');
      expect(html).toContain('<meta name="twitter:card" content="summary">');
    } finally {
      process.env.NEXT_PUBLIC_APP_URL = previous;
    }
  });

  it('carries no sponsor recognition', () => {
    // The published artifact is the scorer's output and the club's record.
    // The same HTML goes to blob storage, to a club's own web host over FTP,
    // and into a downloaded archive, so a burgee baked in here would be one
    // we could never take back out. Recognition is injected by the `/p/...`
    // route on the pages we serve instead (see lib/sponsors.ts).
    expect(renderSeriesHtml(MINIMAL)).not.toContain('ss-sponsors');
  });

  it('includes a print stylesheet, and leaves printing to the browser', () => {
    const html = renderSeriesHtml(MINIMAL);
    // @media print block tuned for a clean printout (#207).
    expect(html).toContain('@media print');
    expect(html).toContain('print-color-adjust: exact');
    // The browser's own Print gives the same result, so the page carries no
    // button of its own for it.
    expect(html).not.toContain('window.print()');
    expect(html).not.toContain('Save as PDF');
  });

  it('closes on one credit line naming Sail Scoring', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).toMatch(/<p class="credit credit-inline"><a href="https:\/\/sailscoring.ie"[^>]*><svg[^]*<\/svg>Sail Scoring<\/a><\/p>/);
  });

  it('includes the column-sorter script and its indicator styles', () => {
    const html = renderSeriesHtml(MINIMAL);
    // The inline sorter wires every summary and race table; the sort state
    // lives in aria-sort, which the stylesheet turns into indicator arrows.
    expect(html).toContain("querySelectorAll('table.summarytable,table.racetable')");
    expect(html).toContain('aria-sort');
    expect(html).toContain('th[aria-sort="ascending"]::after');
    expect(html).toContain('th[aria-sort="descending"]::after');
    // The served rows stay in rank order — sorting is view state applied by
    // the viewer's browser, never baked into the file.
    expect(html).not.toContain('<th aria-sort');
  });

  it('includes series name in title and heading', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).toContain('Test Series');
    expect(html).toContain('<h1>Test Series</h1>');
  });

  it('includes venue in h2', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).toContain('<h2>Test Venue</h2>');
  });

  it('omits h2 when venue is empty', () => {
    const html = renderSeriesHtml({ ...MINIMAL, series: { name: 'X', venue: '' } });
    expect(html).not.toContain('<h2>');
  });

  it('omits the series-index breadcrumb when no seriesIndexUrl is set', () => {
    // Downloads / FTP / preview have no `/p/` parent, so no breadcrumb.
    const html = renderSeriesHtml(MINIMAL);
    expect(html).not.toContain('class="breadcrumb"');
  });

  it('renders a back breadcrumb to the series index when seriesIndexUrl is set', () => {
    const html = renderSeriesHtml({
      ...MINIMAL,
      seriesIndexUrl: '/p/hyc/test-series',
    });
    expect(html).toContain('class="breadcrumb"');
    expect(html).toContain('href="/p/hyc/test-series"');
    expect(html).toContain('&larr; Test Series');
    // The breadcrumb sits above the header table / heading.
    expect(html.indexOf('class="breadcrumb"')).toBeLessThan(
      html.indexOf('<h1>Test Series</h1>'),
    );
  });

  it('renders summary table with correct ordinal ranks', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).toContain('1st');
    expect(html).toContain('2nd');
  });

  it('renders race column headers as links to anchors', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).toContain('<a class="racelink" href="#r1">R1</a>');
    expect(html).toContain('<a class="racelink" href="#r2">R2</a>');
  });

  it('renders race detail sections with correct anchor ids', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).toContain('id="r1"');
    expect(html).toContain('id="r2"');
  });

  it('applies rank1/rank2/rank3 CSS classes for podium scores', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).toContain('class="rank1"');
    expect(html).toContain('class="rank2"');
  });

  it('does not apply rank classes to result-code cells', () => {
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: ['club'],
      races: [makeRace(1, [['1', 'A', 1, null], ['2', 'B', 2, 'DNC']])],
      standings: [
        makeStanding(1, '1', 'A', [{ points: 1, podiumRank: 1 }]),
        makeStanding(2, '2', 'B', [{ points: 2, resultCode: 'DNC' }]),
      ],
    };
    const html = renderSeriesHtml(data);
    // DNC cell should not get a rank class
    expect(html).not.toMatch(/class="rank\d"[^>]*>2\.0 DNC/);
  });

  it('wraps discarded scores in parentheses and applies discard class', () => {
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: ['club'],
      races: [
        makeRace(1, [['1', 'A', 1, null]]),
        makeRace(2, [['1', 'A', 4, 'DNC']]),
      ],
      standings: [
        {
          rank: 1,
          sailNumber: '1',
          helm: ['A'],
          raceScores: [
            { points: 1, resultCode: null, isDiscard: false, podiumRank: 1, penaltyCode: null, penaltyOverride: null, isRedress: false },
            { points: 4, resultCode: 'DNC', isDiscard: true, podiumRank: null, penaltyCode: null, penaltyOverride: null, isRedress: false },
          ],
          totalPoints: 5,
          netPoints: 1,
        },
      ],
    };
    const html = renderSeriesHtml(data);
    expect(html).toContain('(4.0 DNC)');
    expect(html).toContain('class="discard"');
    // Nett column appears when hasDiscards
    expect(html).toContain('<th>Nett</th>');
  });

  it('omits Nett column when no discards', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).not.toContain('<th>Nett</th>');
  });

  it('renders Age and Gender columns when enabled and populated', () => {
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: ['age', 'gender'],
      races: [makeRace(1, [['1', 'Alice', 1, null], ['2', 'Bob', 2, null]])],
      standings: [
        { ...makeStanding(1, '1', 'Alice', [{ points: 1, podiumRank: 1 }]), age: 15, gender: 'F' },
        { ...makeStanding(2, '2', 'Bob', [{ points: 2, podiumRank: 2 }]), age: 12, gender: 'M' },
      ],
    };
    const html = renderSeriesHtml(data);
    expect(html).toContain('<th>Age</th>');
    expect(html).toContain('<th>Gender</th>');
    // Summary cells carry the integer age and the raw M/F code.
    expect(html).toContain('<td>15</td>');
    expect(html).toContain('<td>F</td>');
    expect(html).toContain('<td>M</td>');
  });

  it('links the World Sailing ID column to the sailor biography', () => {
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: ['worldSailingId'],
      races: [makeRace(1, [['1', 'Alice', 1, null]])],
      standings: [
        { ...makeStanding(1, '1', 'Alice', [{ points: 1, podiumRank: 1 }]), worldSailingId: 'IRLMM1' },
      ],
    };
    const html = renderSeriesHtml(data);
    expect(html).toContain('<th>World Sailing ID</th>');
    expect(html).toContain('href="https://www.sailing.org/sailor/?ref=IRLMM1"');
    expect(html).toContain('>IRLMM1</a>');
  });

  it('links the helm name to the sailor biography when the WS ID column is not shown', () => {
    // ID on file but the field switched off → no column. The name carries the
    // bio link instead, so the profile stays one click away.
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: [],
      races: [makeRace(1, [['1', 'Alice', 1, null]])],
      standings: [
        { ...makeStanding(1, '1', 'Alice', [{ points: 1, podiumRank: 1 }]), worldSailingId: 'IRLMM1' },
      ],
    };
    const html = renderSeriesHtml(data);
    expect(html).not.toContain('<th>World Sailing ID</th>');
    expect(html).toMatch(/<a href="https:\/\/www\.sailing\.org\/sailor\/\?ref=IRLMM1"[^>]*>Alice<\/a>/);
  });

  it('keeps the helm name plain while the WS ID column carries the link', () => {
    // A row never links to the profile twice.
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: ['worldSailingId'],
      races: [makeRace(1, [['1', 'Alice', 1, null]])],
      standings: [
        { ...makeStanding(1, '1', 'Alice', [{ points: 1, podiumRank: 1 }]), worldSailingId: 'IRLMM1' },
      ],
    };
    const html = renderSeriesHtml(data);
    expect(html).toContain('<th>World Sailing ID</th>');
    expect(html).toContain('<td>Alice</td>');
    expect(html).not.toMatch(/>Alice<\/a>/);
  });

  it('suppresses the World Sailing ID column when enabled but nobody has one', () => {
    // Same treatment as Club and Nat: a club series that switches the field on
    // shouldn't publish a dead column.
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: ['worldSailingId'],
      races: [makeRace(1, [['1', 'Alice', 1, null]])],
      standings: [makeStanding(1, '1', 'Alice', [{ points: 1, podiumRank: 1 }])],
    };
    expect(renderSeriesHtml(data)).not.toContain('<th>World Sailing ID</th>');
  });

  it('publishes the identifier numbers a boat carries besides its sail number', () => {
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: ['bowNumber', 'entryNumber', 'tallyNumber'],
      races: [makeRace(1, [['1', 'Alice', 1, null]])],
      standings: [
        {
          ...makeStanding(1, '1', 'Alice', [{ points: 1, podiumRank: 1 }]),
          bowNumber: '14',
          entryNumber: '108',
          tallyNumber: 'T0042',
        },
      ],
    };
    const html = renderSeriesHtml(data);
    expect(html).toContain('<th>Bow</th>');
    expect(html).toContain('<th>Entry</th>');
    expect(html).toContain('<th>Tally</th>');
    expect(html).toContain('<td>T0042</td>');
    // Immediately after the sail number, ahead of everything descriptive.
    expect(html).toMatch(/<th>Sail No<\/th>\s*<th>Bow<\/th>\s*<th>Entry<\/th>\s*<th>Tally<\/th>/);
  });

  it('carries the identifier numbers into the per-race tables too', () => {
    const race = makeRace(1, [['1', 'Alice', 1, null]]);
    race.results[0].tallyNumber = 'T0042';
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: ['tallyNumber'],
      races: [race],
      standings: [
        { ...makeStanding(1, '1', 'Alice', [{ points: 1, podiumRank: 1 }]), tallyNumber: 'T0042' },
      ],
    };
    const html = renderSeriesHtml(data);
    // Once in the summary table, once in the race table.
    expect(html.match(/<th>Tally<\/th>/g)).toHaveLength(2);
  });

  it('suppresses an identifier column when enabled but nobody has a value', () => {
    // Same treatment as Club, Nat and World Sailing ID.
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: ['bowNumber', 'entryNumber', 'tallyNumber'],
      races: [makeRace(1, [['1', 'Alice', 1, null]])],
      standings: [makeStanding(1, '1', 'Alice', [{ points: 1, podiumRank: 1 }])],
    };
    const html = renderSeriesHtml(data);
    expect(html).not.toContain('<th>Bow</th>');
    expect(html).not.toContain('<th>Entry</th>');
    expect(html).not.toContain('<th>Tally</th>');
  });

  it('suppresses Age and Gender columns when enabled but no competitor has a value', () => {
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: ['age', 'gender'],
      races: [makeRace(1, [['1', 'Alice', 1, null]])],
      standings: [makeStanding(1, '1', 'Alice', [{ points: 1, podiumRank: 1 }])],
    };
    const html = renderSeriesHtml(data);
    expect(html).not.toContain('<th>Age</th>');
    expect(html).not.toContain('<th>Gender</th>');
  });

  it('omits Age and Gender columns when the fields are not enabled', () => {
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: ['club'],
      races: [makeRace(1, [['1', 'Alice', 1, null]])],
      standings: [{ ...makeStanding(1, '1', 'Alice', [{ points: 1, podiumRank: 1 }]), age: 15, gender: 'F' }],
    };
    const html = renderSeriesHtml(data);
    expect(html).not.toContain('<th>Age</th>');
    expect(html).not.toContain('<th>Gender</th>');
  });

  it('includes provisional timestamp when generatedAt is set', () => {
    const html = renderSeriesHtml({
      ...MINIMAL,
      generatedAt: new Date(2025, 5, 14, 19, 30),
    });
    expect(html).toContain('Results are provisional as of');
    expect(html).toContain('2025');
  });

  it('omits provisional line when generatedAt is absent', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).not.toContain('provisional');
  });

  it('renders the final stamp instead of the provisional line when results are final', () => {
    const html = renderSeriesHtml({
      ...MINIMAL,
      generatedAt: new Date(2025, 5, 14, 19, 30),
      resultsFinal: true,
      finalisedAt: new Date(2025, 5, 15, 12, 0),
    });
    expect(html).toContain('Final results');
    expect(html).toContain('declared');
    expect(html).not.toContain('provisional');
  });

  it('renders an undated final stamp when finalisedAt is unknown', () => {
    const html = renderSeriesHtml({
      ...MINIMAL,
      generatedAt: new Date(2025, 5, 14, 19, 30),
      resultsFinal: true,
    });
    expect(html).toContain('Final results');
    expect(html).not.toContain('declared');
  });

  it('renders the provisional timestamp in the deployment timezone with a zone label', () => {
    // 22:22 UTC is 23:22 IST (Irish summer time) — the default Europe/Dublin zone.
    const html = renderSeriesHtml({
      ...MINIMAL,
      generatedAt: new Date('2026-05-30T22:22:00Z'),
    });
    expect(html).toContain('23:22 IST');
    expect(html).not.toContain('22:22');
  });

  it('honours NEXT_PUBLIC_DEFAULT_TIMEZONE override', () => {
    const prev = process.env.NEXT_PUBLIC_DEFAULT_TIMEZONE;
    process.env.NEXT_PUBLIC_DEFAULT_TIMEZONE = 'America/New_York';
    try {
      // 22:22 UTC is 18:22 EDT on this date.
      const html = renderSeriesHtml({
        ...MINIMAL,
        generatedAt: new Date('2026-05-30T22:22:00Z'),
      });
      expect(html).toContain('18:22');
    } finally {
      if (prev === undefined) delete process.env.NEXT_PUBLIC_DEFAULT_TIMEZONE;
      else process.env.NEXT_PUBLIC_DEFAULT_TIMEZONE = prev;
    }
  });

  it('falls back to the default timezone when the override is invalid', () => {
    const prev = process.env.NEXT_PUBLIC_DEFAULT_TIMEZONE;
    process.env.NEXT_PUBLIC_DEFAULT_TIMEZONE = 'Not/AZone';
    try {
      const html = renderSeriesHtml({
        ...MINIMAL,
        generatedAt: new Date('2026-05-30T22:22:00Z'),
      });
      expect(html).toContain('23:22 IST');
    } finally {
      if (prev === undefined) delete process.env.NEXT_PUBLIC_DEFAULT_TIMEZONE;
      else process.env.NEXT_PUBLIC_DEFAULT_TIMEZONE = prev;
    }
  });

  it('includes left logo img when leftLogoUrl is set', () => {
    const html = renderSeriesHtml({ ...MINIMAL, leftLogoUrl: 'https://example.com/logo.png' });
    expect(html).toContain('src="https://example.com/logo.png"');
  });

  it('leaves header logos unwrapped when no link URL is set', () => {
    const html = renderSeriesHtml({
      ...MINIMAL,
      leftLogoUrl: 'https://example.com/venue.png',
      rightLogoUrl: 'https://example.com/event.png',
    });
    // The img tags are present but not inside an anchor.
    expect(html).not.toContain('<a href="https://venue.example.com"');
    expect(html).toContain('src="https://example.com/venue.png"');
  });

  it('hides the second of two identical logos on a phone, and only then', () => {
    const logos = (left: string, right?: string) =>
      renderSeriesHtml({ ...MINIMAL, leftLogoUrl: left, rightLogoUrl: right });
    const a = 'https://example.com/a.png?v=1&s=2';
    const same = logos(a, a);
    expect(same).toContain(REPEATED_LOGO_CSS);
    expect(same.match(/<img class="headerlogo/g)).toHaveLength(2);
    expect(logos(a, 'https://example.com/b.png')).not.toContain(REPEATED_LOGO_CSS);
    expect(logos(a)).not.toContain(REPEATED_LOGO_CSS);

    // A page published before the renderer did this is given the same style
    // when it is served; one that has it already is left alone.
    expect(repeatedLogoStyle(same)).toBe('');
    expect(repeatedLogoStyle(same.replace(REPEATED_LOGO_CSS, ''))).toContain(REPEATED_LOGO_CSS);
    expect(repeatedLogoStyle(logos(a, 'https://example.com/b.png'))).toBe('');
    expect(repeatedLogoStyle(logos(a))).toBe('');
    expect(repeatedLogoStyle(logos(''))).toBe('');
  });

  it('wraps the venue logo in a link when leftUrl is set', () => {
    const html = renderSeriesHtml({
      ...MINIMAL,
      leftLogoUrl: 'https://example.com/venue.png',
      leftUrl: 'https://venue.example.com',
    });
    expect(html).toContain(
      '<a href="https://venue.example.com" target="_top" rel="noopener"><img',
    );
  });

  it('wraps the event logo in a link when rightUrl is set', () => {
    const html = renderSeriesHtml({
      ...MINIMAL,
      rightLogoUrl: 'https://example.com/event.png',
      rightUrl: 'https://event.example.com',
    });
    expect(html).toContain(
      '<a href="https://event.example.com" target="_top" rel="noopener"><img',
    );
  });

  it('links the header names to the websites when there is no logo to carry them', () => {
    const html = renderSeriesHtml({
      ...MINIMAL,
      leftUrl: 'https://venue.example.com',
      rightUrl: 'https://event.example.com',
    });
    expect(html).toContain('<h1><a href="https://event.example.com" target="_top" rel="noopener">Test Series</a></h1>');
    expect(html).toContain('<h2><a href="https://venue.example.com" target="_top" rel="noopener">Test Venue</a></h2>');
  });

  it('links each website once, from the logo where there is one', () => {
    const html = renderSeriesHtml({
      ...MINIMAL,
      leftLogoUrl: 'https://example.com/venue.png',
      rightLogoUrl: 'https://example.com/event.png',
      leftUrl: 'https://venue.example.com',
      rightUrl: 'https://event.example.com',
    });
    expect(html.match(/href="https:\/\/venue.example.com"/g)).toHaveLength(1);
    expect(html.match(/href="https:\/\/event.example.com"/g)).toHaveLength(1);
    expect(html).toContain('<h1>Test Series</h1>');
    // The footer no longer repeats them.
    expect(html).not.toContain('hardleft');
    expect(html).not.toContain('hardright');
  });

  it('leaves the header names plain when no website URLs are set', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).toContain('<h1>Test Series</h1>');
    expect(html).toContain('<h2>Test Venue</h2>');
  });

  it('prefixes https:// on scheme-less link URLs (as imported from Sailwave)', () => {
    const html = renderSeriesHtml({
      ...MINIMAL,
      series: { name: 'Test Series', venue: '' },
      leftLogoUrl: 'https://example.com/venue.png',
      leftUrl: 'www.hyc.ie',
      rightUrl: 'ilcaireland.com/event/masters-championships/',
    });
    // The header logo link and the series-name link both get the scheme.
    expect(html).toContain('<a href="https://www.hyc.ie" target="_top" rel="noopener"><img');
    expect(html).toContain('href="https://ilcaireland.com/event/masters-championships/"');
  });

  it('leaves already-absolute and protocol-relative link URLs unchanged', () => {
    const httpsHtml = renderSeriesHtml({ ...MINIMAL, series: { name: 'S', venue: '' }, rightUrl: 'https://already.example' });
    expect(httpsHtml).toContain('href="https://already.example"');
    // http:// is a scheme too — don't force https.
    const httpHtml = renderSeriesHtml({ ...MINIMAL, series: { name: 'S', venue: '' }, rightUrl: 'http://plain.example' });
    expect(httpHtml).toContain('href="http://plain.example"');
    // Protocol-relative URLs are already absolute.
    const protoRel = renderSeriesHtml({ ...MINIMAL, series: { name: 'S', venue: '' }, rightUrl: '//cdn.example/x' });
    expect(protoRel).toContain('href="//cdn.example/x"');
  });

  it('escapes HTML special characters in names', () => {
    const data: SeriesResultsData = {
      ...MINIMAL,
      series: { name: 'A & B <Series>', venue: '' },
    };
    const html = renderSeriesHtml(data);
    expect(html).toContain('A &amp; B &lt;Series&gt;');
    expect(html).not.toContain('A & B <Series>');
  });

  it('includes Sail Scoring footer link', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).toContain('sailscoring.ie');
  });

  describe('enabledCompetitorFields column visibility', () => {
    // A race with a boat name and crew name set on the only competitor, so we
    // can confirm visibility is driven by the setting and not auto-detected
    // from whether data exists.
    const withBoatAndCrew: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: [],
      races: [
        {
          raceNumber: 1,
          date: '2025-06-01',
          label: 'R1',
          anchorId: 'r1',
          results: [
            {
              sailNumber: '1',
              boatName: 'Windchaser',
              helm: ['Alice'],
              crewNames: ['Mark'],
              place: 1,
              rank: 1,
              points: 1,
              resultCode: null,
              penaltyCode: null,
              penaltyOverride: null,
            },
          ],
        },
      ],
      standings: [
        {
          rank: 1,
          sailNumber: '1',
          boatName: 'Windchaser',
          helm: ['Alice'],
          crewNames: ['Mark'],
          raceScores: [
            { points: 1, resultCode: null, penaltyCode: null, penaltyOverride: null, isDiscard: false, isRedress: false, podiumRank: 1 },
          ],
          totalPoints: 1,
          netPoints: 1,
        },
      ],
    };

    it('hides Boat column when boatName is not enabled, even if data exists', () => {
      const html = renderSeriesHtml({ ...withBoatAndCrew, enabledCompetitorFields: [] });
      expect(html).not.toContain('<th>Boat</th>');
      expect(html).not.toContain('Windchaser');
    });

    it('shows Boat column when boatName is enabled', () => {
      const html = renderSeriesHtml({ ...withBoatAndCrew, enabledCompetitorFields: ['boatName'] });
      expect(html).toContain('<th>Boat</th>');
      expect(html).toContain('Windchaser');
    });

    it('renders a plain primary header when crewName is not enabled', () => {
      const html = renderSeriesHtml({ ...withBoatAndCrew, enabledCompetitorFields: [], primaryPersonLabel: 'helm' });
      expect(html).toContain('<th>Helm</th>');
      expect(html).not.toContain('Helm / Crew');
      // Crew name must not leak into the output
      expect(html).not.toContain('Mark');
    });

    it('renders "Primary / Crew" header and combined cell when crewName is enabled', () => {
      const html = renderSeriesHtml({ ...withBoatAndCrew, enabledCompetitorFields: ['crewName'], primaryPersonLabel: 'helm' });
      expect(html).toContain('<th>Helm / Crew</th>');
      expect(html).toContain('Alice / Mark');
    });

    it('gives crew their own column when a separate Helm column is shown', () => {
      const team: SeriesResultsData = {
        ...withBoatAndCrew,
        enabledCompetitorFields: ['helm', 'crewName'],
        primaryPersonLabel: 'competitor',
        standings: [{ ...withBoatAndCrew.standings[0], helm: ['Jack & Mike'], helmRole: ['Jack'], crewNames: ['Mike'] }],
        races: [
          {
            ...withBoatAndCrew.races[0],
            results: [{ ...withBoatAndCrew.races[0].results[0], helm: ['Jack & Mike'], helmRole: ['Jack'], crewNames: ['Mike'] }],
          },
        ],
      };
      const html = renderSeriesHtml(team);
      expect(html).not.toContain('Competitor / Crew');
      // Summary and race table alike: Competitor, then Helm, then Crew.
      const headerRuns = html.match(/<th>Competitor<\/th>\s*<th>Helm<\/th>\s*<th>Crew<\/th>/g) ?? [];
      expect(headerRuns).toHaveLength(2);
      const cellRuns = html.match(/<td>Jack &amp; Mike<\/td>\s*<td>Jack<\/td>\s*<td>Mike<\/td>/g) ?? [];
      expect(cellRuns).toHaveLength(2);
    });

    it('falls back to primary-only when crewName is enabled but no crew is set', () => {
      const noCrew: SeriesResultsData = {
        ...withBoatAndCrew,
        enabledCompetitorFields: ['crewName'],
        primaryPersonLabel: 'helm',
        standings: [{ ...withBoatAndCrew.standings[0], crewNames: undefined }],
        races: [
          {
            ...withBoatAndCrew.races[0],
            results: [{ ...withBoatAndCrew.races[0].results[0], crewNames: undefined }],
          },
        ],
      };
      const html = renderSeriesHtml(noCrew);
      // Header is still "Helm / Crew" (the scorer chose to show it), but a
      // single-hander row just shows the primary name.
      expect(html).toContain('<th>Helm / Crew</th>');
      expect(html).not.toContain('Alice /');
      expect(html).toContain('>Alice<');
    });

    it('stacks a multi-person primary, with crew below, one name per line', () => {
      const syndicate: SeriesResultsData = {
        ...withBoatAndCrew,
        enabledCompetitorFields: ['crewName'],
        primaryPersonLabel: 'owner',
        standings: [{ ...withBoatAndCrew.standings[0], helm: ['J. Murphy', 'M. Murphy'], crewNames: ['Mark'] }],
        races: [
          {
            ...withBoatAndCrew.races[0],
            results: [{ ...withBoatAndCrew.races[0].results[0], helm: ['J. Murphy', 'M. Murphy'], crewNames: ['Mark'] }],
          },
        ],
      };
      const html = renderSeriesHtml(syndicate);
      expect(html).toContain('J. Murphy<br>M. Murphy<br>Mark');
      expect(html).not.toContain('J. Murphy / ');
    });

    it('stacks a multi-person crew one name per line under the helm', () => {
      const multiCrew: SeriesResultsData = {
        ...withBoatAndCrew,
        enabledCompetitorFields: ['crewName'],
        primaryPersonLabel: 'helm',
        standings: [{ ...withBoatAndCrew.standings[0], crewNames: ['Mark', 'Niamh & Co', 'Órla'] }],
        races: [
          {
            ...withBoatAndCrew.races[0],
            results: [{ ...withBoatAndCrew.races[0].results[0], crewNames: ['Mark', 'Niamh & Co', 'Órla'] }],
          },
        ],
      };
      const html = renderSeriesHtml(multiCrew);
      // Stacked lines in one cell, each name escaped individually.
      expect(html).toContain('Alice<br>Mark<br>Niamh &amp; Co<br>Órla');
      expect(html).not.toContain('Alice / Mark');
    });

    it('defaults to "Competitor" as the primary header when primaryPersonLabel is unset', () => {
      const html = renderSeriesHtml({ ...withBoatAndCrew, enabledCompetitorFields: [] });
      expect(html).toContain('<th>Competitor</th>');
    });

    it('uses the configured primary label (Owner) in the header', () => {
      const html = renderSeriesHtml({ ...withBoatAndCrew, enabledCompetitorFields: [], primaryPersonLabel: 'owner' });
      expect(html).toContain('<th>Owner</th>');
      expect(html).not.toContain('<th>Helm</th>');
    });

    it('pluralises the primary header when the primary slot takes several names', () => {
      const html = renderSeriesHtml({
        ...withBoatAndCrew,
        enabledCompetitorFields: [],
        primaryPersonLabel: 'owner',
        multiPersonFields: ['primary'],
      });
      expect(html).toContain('<th>Owners</th>');
    });

    it('pluralises a role header only when that field takes several names', () => {
      const html = renderSeriesHtml({
        ...withBoatAndCrew,
        enabledCompetitorFields: ['owner', 'helm'],
        primaryPersonLabel: 'competitor',
        multiPersonFields: ['owner'],
      });
      expect(html).toContain('<th>Owners</th>');
      expect(html).toContain('<th>Helm</th>');
      expect(html).toContain('<th>Competitor</th>');
    });
  });

  describe('subdivision columns', () => {
    // Subdivisions show in both the summary and per-race tables, so set them on
    // standings and race results alike. One "Category" axis here.
    const AX = 'ax-cat';
    const withSubdivision: SeriesResultsData = {
      ...MINIMAL,
      enabledCompetitorFields: ['subdivision'],
      subdivisionAxes: [{ id: AX, label: 'Category' }],
      standings: [
        { ...MINIMAL.standings[0], subdivisions: { [AX]: 'Gold' } },
        { ...MINIMAL.standings[1], subdivisions: { [AX]: 'Silver' } },
      ],
      races: MINIMAL.races.map((r) => ({
        ...r,
        results: r.results.map((res) => ({
          ...res,
          subdivisions: { [AX]: res.sailNumber === '42' ? 'Gold' : 'Silver' },
        })),
      })),
    };

    it('renders the column under the axis label with each value', () => {
      const html = renderSeriesHtml(withSubdivision);
      expect(html).toContain('<th>Category</th>');
      expect(html).toContain('>Gold<');
      expect(html).toContain('>Silver<');
    });

    it('defaults the header to "Division" when the axis label is blank', () => {
      const html = renderSeriesHtml({ ...withSubdivision, subdivisionAxes: [{ id: AX, label: '' }] });
      expect(html).toContain('<th>Division</th>');
    });

    it('renders the column in the per-race tables too', () => {
      const html = renderSeriesHtml(withSubdivision);
      // Summary table + two race tables each carry the header.
      const headerCount = html.split('<th>Category</th>').length - 1;
      expect(headerCount).toBe(3);
    });

    it('renders one column per axis', () => {
      const DIV = 'ax-div';
      const html = renderSeriesHtml({
        ...withSubdivision,
        subdivisionAxes: [{ id: AX, label: 'Category' }, { id: DIV, label: 'Division' }],
        standings: [
          { ...MINIMAL.standings[0], subdivisions: { [AX]: 'Master', [DIV]: 'Gold' } },
          { ...MINIMAL.standings[1], subdivisions: { [AX]: 'Youth', [DIV]: 'Silver' } },
        ],
      });
      expect(html).toContain('<th>Category</th>');
      expect(html).toContain('<th>Division</th>');
      expect(html).toContain('>Master<');
      expect(html).toContain('>Gold<');
    });

    it('suppresses an axis with no values', () => {
      const html = renderSeriesHtml({
        ...withSubdivision,
        standings: MINIMAL.standings, // no subdivision values
        races: MINIMAL.races,
      });
      expect(html).not.toContain('<th>Category</th>');
    });

    it('omits the columns entirely when the field is not enabled', () => {
      const html = renderSeriesHtml({ ...withSubdivision, enabledCompetitorFields: [] });
      expect(html).not.toContain('<th>Category</th>');
    });
  });

  describe('class column', () => {
    const withClass = (classes: [string, string]): SeriesResultsData => ({
      ...MINIMAL,
      enabledCompetitorFields: ['boatClass'],
      standings: MINIMAL.standings.map((s, i) => ({ ...s, boatClass: classes[i] })),
      races: MINIMAL.races.map((r) => ({
        ...r,
        results: r.results.map((res) => ({ ...res, boatClass: classes[res.sailNumber === '42' ? 0 : 1] })),
      })),
    });

    it('shows the column in every table when the boats are of different classes', () => {
      const html = renderSeriesHtml(withClass(['Finn', 'RS Aero 6']));
      // Summary table + two race tables.
      expect(html.split('<th>Class</th>').length - 1).toBe(3);
      expect(html).toContain('<td>RS Aero 6</td>');
    });

    it('drops the column when every boat is the same class', () => {
      const html = renderSeriesHtml(withClass(['ILCA 7', 'ILCA 7']));
      expect(html).not.toContain('<th>Class</th>');
      expect(html).not.toContain('<td>ILCA 7</td>');
    });

    it('decides per fleet on a page carrying several', () => {
      const html = renderCombinedSeriesHtml([
        { ...withClass(['Finn', 'RS Aero 6']), fleetName: 'PY Fleet' },
        { ...withClass(['ILCA 7', 'ILCA 7']), fleetName: 'ILCA 7' },
      ], { pageName: 'ILCA and PY' });
      expect(html.split('<th>Class</th>').length - 1).toBe(3);
      expect(html).not.toContain('<td>ILCA 7</td>');
    });
  });

  describe('club column', () => {
    // Club appears in both the summary and per-race tables, so set it on
    // standings and race results alike.
    const withClub: SeriesResultsData = {
      ...MINIMAL,
      enabledCompetitorFields: ['club'],
      standings: [
        { ...MINIMAL.standings[0], clubs: ['HYC'] },
        { ...MINIMAL.standings[1], clubs: ['RStGYC'] },
      ],
      races: MINIMAL.races.map((r) => ({
        ...r,
        results: r.results.map((res) => ({
          ...res,
          clubs: res.sailNumber === '42' ? ['HYC'] : ['RStGYC'],
        })),
      })),
    };

    it('renders the Club column header and values in the summary table', () => {
      const html = renderSeriesHtml(withClub);
      expect(html).toContain('<th>Club</th>');
      expect(html).toContain('>HYC<');
      expect(html).toContain('>RStGYC<');
    });

    it('renders the Club column in the per-race tables too', () => {
      const html = renderSeriesHtml(withClub);
      // Summary table + two race tables each carry the header.
      const headerCount = html.split('<th>Club</th>').length - 1;
      expect(headerCount).toBe(3);
    });

    it('publishes every club an entry lists, stacked as the role columns are', () => {
      const html = renderSeriesHtml({
        ...withClub,
        standings: [
          { ...withClub.standings[0], clubs: ['HYC', 'RIYC'] },
          withClub.standings[1],
        ],
      });
      expect(html).toContain('<td>HYC<br>RIYC</td>');
    });

    it('suppresses the column when enabled but no competitor has a value', () => {
      const html = renderSeriesHtml({
        ...withClub,
        standings: MINIMAL.standings, // no club values
        races: MINIMAL.races,
      });
      expect(html).not.toContain('<th>Club</th>');
    });

    it('omits the column entirely when the field is not enabled', () => {
      const html = renderSeriesHtml({ ...withClub, enabledCompetitorFields: [] });
      expect(html).not.toContain('<th>Club</th>');
    });
  });
});

// ---- Per-race table excludes implicit DNCs (#130) ----

describe('renderSeriesHtml per-race table (#130)', () => {
  // Extract the body of the racetable for race N — used to assert that an
  // implicit DNC competitor is absent from the per-race rows even when their
  // sail number appears elsewhere (e.g. summary table).
  function raceTableBody(html: string, anchorId: string): string {
    const idx = html.indexOf(`id="${anchorId}"`);
    expect(idx).toBeGreaterThanOrEqual(0);
    const after = html.slice(idx);
    const tableStart = after.indexOf('<table class="racetable"');
    const tableEnd = after.indexOf('</table>', tableStart);
    return after.slice(tableStart, tableEnd);
  }

  it('keeps explicit non-finisher codes in the per-race table', () => {
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: [],
      races: [makeRace(1, [['1', 'A', 1, null], ['2', 'B', 5, 'DNC']])],
      standings: [
        makeStanding(1, '1', 'A', [{ points: 1, podiumRank: 1 }]),
        makeStanding(2, '2', 'B', [{ points: 5, resultCode: 'DNC' }]),
      ],
    };
    const html = renderSeriesHtml(data);
    const body = raceTableBody(html, 'r1');
    expect(body).toContain('>1<');
    expect(body).toContain('>2<');
    expect(body).toContain('5.0 DNC');
  });

  it('omits implicit DNCs (absent from RaceData.results) from the per-race table while the summary table still shows them', () => {
    // The caller (lib/results-export.ts) filters its score map down to
    // competitors with an explicit Finish row before assembly, so an implicit
    // DNC never appears in race.results — only as a DNC cell in standings.
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: [],
      races: [makeRace(1, [['1', 'A', 1, null]])],
      standings: [
        makeStanding(1, '1', 'A', [{ points: 1, podiumRank: 1 }]),
        makeStanding(2, '99', 'Ghost', [{ points: 3, resultCode: 'DNC' }]),
      ],
    };
    const html = renderSeriesHtml(data);
    // Implicit DNC competitor visible in the summary
    expect(html).toContain('Ghost');
    expect(html).toContain('3.0 DNC');
    // …but not in the per-race table
    const body = raceTableBody(html, 'r1');
    expect(body).not.toContain('Ghost');
    expect(body).not.toContain('>99<');
  });

  it('says a race is not scored yet rather than leaving it an unexplained dash', () => {
    // The same em-dash a race nobody finished leaves, and the reader sailed
    // this one: the page has to say which of the two it is looking at.
    const notScored = (points: number) => ({
      points, resultCode: null, isDiscard: false, isRedress: false,
      penaltyCode: null, penaltyOverride: null, podiumRank: null,
      isExcluded: true, isNotScored: true,
    });
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: [],
      races: [makeRace(1, [['1', 'A', 1, null]]), makeRace(2, [['1', 'A', 1, null]])],
      standings: [
        {
          ...makeStanding(1, '1', 'A', [{ points: 1, podiumRank: 1 }]),
          raceScores: [
            { points: 1, resultCode: null, isDiscard: false, isRedress: false, penaltyCode: null, penaltyOverride: null, podiumRank: 1 },
            notScored(0),
          ],
        },
      ],
    };
    const html = renderSeriesHtml(data);
    expect(html).toContain('Not scored yet — this race is waiting for the course');
    expect(html).not.toContain('No finishers in this race');
    expect(html).toContain('R2 is not scored yet — waiting for the course');
  });

  it('omits the race section entirely when no competitor has an explicit Finish for that race', () => {
    // Race 2 has zero results (every competitor in the series was an implicit
    // DNC). Per #129 this race is also excluded from scoring; per #130 the
    // race section should disappear from the HTML.
    const data: SeriesResultsData = {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: [],
      races: [
        makeRace(1, [['1', 'A', 1, null]]),
        { raceNumber: 2, date: '2025-06-08', label: 'R2', anchorId: 'r2', results: [] },
      ],
      standings: [
        makeStanding(1, '1', 'A', [
          { points: 1, podiumRank: 1 },
          { points: 3, resultCode: 'DNC' },
        ]),
      ],
    };
    const html = renderSeriesHtml(data);
    // R1 still renders normally with anchor + table
    expect(html).toContain('id="r1"');
    expect(html).toContain('<a class="racelink" href="#r1">R1</a>');
    // R2 has no detail section: no anchor heading, no race table
    expect(html).not.toContain('id="r2"');
    expect(html).not.toMatch(/<h3 class="racetitle"[^>]*>R2/);
    // Summary header for R2 is plain text, not an anchor link
    expect(html).not.toContain('href="#r2"');
    expect(html).toMatch(/<th>R2<span class="racedate">/);
  });
});

// ---- assembleSeriesResultsData ----

describe('assembleSeriesResultsData', () => {
  const series = { name: 'Test', venue: 'HYC' };
  const races = [
    { id: 'r1', raceNumber: 1, date: '2025-06-01' },
    { id: 'r2', raceNumber: 2, date: '2025-06-08' },
  ];
  const competitors = [
    { id: 'c1', sailNumber: '42', names: ['Alice'] },
    { id: 'c2', sailNumber: '99', names: ['Bob'] },
  ];
  const competitorsById = new Map(competitors.map((c) => [c.id, c]));

  const standings = [
    {
      rank: 1,
      competitor: { id: 'c1', sailNumber: '42', names: ['Alice'] },
      racePoints: [1, 2],
      raceCodes: [null, null] as (ResultCode | null)[],
      totalPoints: 3,
      netPoints: 3,
      raceDiscards: [false, false],
    },
    {
      rank: 2,
      competitor: { id: 'c2', sailNumber: '99', names: ['Bob'] },
      racePoints: [2, 1],
      raceCodes: [null, null] as (ResultCode | null)[],
      totalPoints: 3,
      netPoints: 3,
      raceDiscards: [false, false],
    },
  ];

  const raceScoresByRaceId = new Map([
    ['r1', new Map([
      ['c1', { points: 1, place: 1, rank: 1, resultCode: null as ResultCode | null }],
      ['c2', { points: 2, place: 2, rank: 2, resultCode: null as ResultCode | null }],
    ])],
    ['r2', new Map([
      ['c1', { points: 2, place: 2, rank: 2, resultCode: null as ResultCode | null }],
      ['c2', { points: 1, place: 1, rank: 1, resultCode: null as ResultCode | null }],
    ])],
  ]);

  const now = new Date(2025, 5, 14, 19, 0);

  it('produces correct series metadata', () => {
    const data = assembleSeriesResultsData(series, races, standings, raceScoresByRaceId, competitorsById, ['club'], now);
    expect(data.series.name).toBe('Test');
    expect(data.series.venue).toBe('HYC');
    expect(data.generatedAt).toBe(now);
  });

  it('produces correct number of races and standings', () => {
    const data = assembleSeriesResultsData(series, races, standings, raceScoresByRaceId, competitorsById, ['club'], now);
    expect(data.races).toHaveLength(2);
    expect(data.standings).toHaveLength(2);
  });

  it('carries a race name into the column tooltip and section heading, keeping Rn as the label', () => {
    const namedRaces = [
      { id: 'r1', raceNumber: 1, name: 'Round the Island', date: '2025-06-01' },
      { id: 'r2', raceNumber: 2, name: null, date: '2025-06-08' },
    ];
    const data = assembleSeriesResultsData(series, namedRaces, standings, raceScoresByRaceId, competitorsById, ['club'], now);
    expect(data.races[0].name).toBe('Round the Island');
    expect(data.races[0].label).toBe('R1');
    expect(data.races[1].name).toBeUndefined();

    const html = renderSeriesHtml(data);
    // Compact column header stays "R1" but carries the name as a tooltip.
    expect(html).toContain('title="Round the Island"');
    // The race section heading shows the name alongside R1.
    expect(html).toMatch(/R1[^<]*Round the Island/);
    // The unnamed race gets no tooltip.
    expect(html).not.toContain('title="null"');
  });

  it('assigns podiumRank correctly', () => {
    const data = assembleSeriesResultsData(series, races, standings, raceScoresByRaceId, competitorsById, ['club'], now);
    // Alice: R1=1st, R2=2nd
    expect(data.standings[0].raceScores[0].podiumRank).toBe(1);
    expect(data.standings[0].raceScores[1].podiumRank).toBe(2);
    // Bob: R1=2nd, R2=1st
    expect(data.standings[1].raceScores[0].podiumRank).toBe(2);
    expect(data.standings[1].raceScores[1].podiumRank).toBe(1);
  });

  it('sets isDiscard=false and netPoints=totalPoints for all scores', () => {
    const data = assembleSeriesResultsData(series, races, standings, raceScoresByRaceId, competitorsById, ['club'], now);
    for (const s of data.standings) {
      expect(s.netPoints).toBe(s.totalPoints);
      for (const score of s.raceScores) {
        expect(score.isDiscard).toBe(false);
      }
    }
  });

  it('race results are sorted by points ascending', () => {
    const data = assembleSeriesResultsData(series, races, standings, raceScoresByRaceId, competitorsById, ['club'], now);
    const r1 = data.races[0].results;
    expect(r1[0].sailNumber).toBe('42'); // Alice 1pt
    expect(r1[1].sailNumber).toBe('99'); // Bob 2pt
  });

  it('threads club through to standings and race results', () => {
    const data = assembleSeriesResultsData(
      series,
      races,
      [
        { ...standings[0], competitor: { ...standings[0].competitor, clubs: ['HYC'] } },
        { ...standings[1], competitor: { ...standings[1].competitor, clubs: ['RStGYC'] } },
      ],
      raceScoresByRaceId,
      new Map([
        ['c1', { id: 'c1', sailNumber: '42', names: ['Alice'], clubs: ['HYC'] }],
        ['c2', { id: 'c2', sailNumber: '99', names: ['Bob'], clubs: ['RStGYC'] }],
      ]),
      ['club'],
      now,
    );
    expect(data.standings[0].clubs).toEqual(['HYC']);
    expect(data.standings[1].clubs).toEqual(['RStGYC']);
    expect(data.races[0].results.find((r) => r.sailNumber === '42')?.clubs).toEqual(['HYC']);
    expect(data.races[0].results.find((r) => r.sailNumber === '99')?.clubs).toEqual(['RStGYC']);
  });

  it('publishes each boat class in the summary table, before any race is sailed', () => {
    const data = assembleSeriesResultsData(
      series,
      [],
      [
        { ...standings[0], competitor: { ...standings[0].competitor, boatClass: 'Finn' }, racePoints: [], raceCodes: [], raceDiscards: [], totalPoints: 0, netPoints: 0 },
        { ...standings[1], competitor: { ...standings[1].competitor, boatClass: 'RS Aero 6' }, racePoints: [], raceCodes: [], raceDiscards: [], totalPoints: 0, netPoints: 0 },
      ],
      new Map(),
      competitorsById,
      ['boatClass'],
      now,
    );
    expect(data.standings.map((s) => s.boatClass)).toEqual(['Finn', 'RS Aero 6']);
    const html = renderSeriesHtml(data);
    expect(html).toContain('<th>Class</th>');
    expect(html).toContain('<td>Finn</td>');
    expect(html).toContain('<td>RS Aero 6</td>');
  });
});

// ---- NHC viewer toggle ----

function nhcFixture(withExplain = true): SeriesResultsData {
  const nhcHeader = {
    finisherCount: 2, ctAvgSecs: 3600, meanTcf: 1.0,
    p50: 0.999, w51: null, sMean: 1.0, sStdev: 0.03,
    sHi: 1.045, sLo: 0.97, extremeCount: 0,
    realignmentFactor: 1.0, updateSuppressed: false,
  };
  const race: RaceData = {
    raceNumber: 1,
    date: '2025-06-01',
    label: 'R1',
    anchorId: 'r1',
    isNhc: true,
    ...(withExplain ? { nhcHeader } : {}),
    results: [
      {
        rank: 1, sailNumber: '42', helm: ['Alice'],
        place: 1, points: 1, resultCode: null, penaltyCode: null, penaltyOverride: null,
        tcc: 1.0, finishTime: '14:58:20',
        elapsedTimeSecs: 3500, correctedTimeSecs: 3500,
        // newTcf flows through to the always-visible column even when the
        // calc-detail fields are suppressed.
        nhc: withExplain
          ? { tcfApplied: 1.0, newTcf: 1.014, fairTcf: 1.029, compScore: 1.029, isExtreme: false, alphaApplied: 0.3, provisionalTcf: 1.014, adjustment: 0.014, isFinisher: true }
          : { tcfApplied: 1.0, newTcf: 1.014, isFinisher: true },
      },
      {
        rank: 2, sailNumber: '99', helm: ['Bob'],
        place: 2, points: 2, resultCode: null, penaltyCode: null, penaltyOverride: null,
        tcc: 1.0, finishTime: '15:01:40',
        elapsedTimeSecs: 3700, correctedTimeSecs: 3700,
        nhc: withExplain
          ? { tcfApplied: 1.0, newTcf: 0.986, fairTcf: 0.973, compScore: 0.973, isExtreme: false, alphaApplied: 0.15, provisionalTcf: 0.996, adjustment: -0.014, isFinisher: true }
          : { tcfApplied: 1.0, newTcf: 0.986, isFinisher: true },
      },
    ],
  };
  return {
    series: { name: 'NHC Series', venue: 'HYC' },
    enabledCompetitorFields: [],
    races: [race],
    standings: [
      makeStanding(1, '42', 'Alice', [{ points: 1, podiumRank: 1 }]),
      makeStanding(2, '99', 'Bob', [{ points: 2, podiumRank: 2 }]),
    ],
  };
}

describe('renderSeriesHtml suppressed rating update', () => {
  function suppressedFixture(minFinishers?: number): SeriesResultsData {
    const base = nhcFixture();
    const race = base.races[0];
    return {
      ...base,
      races: [{
        ...race,
        nhcHeader: {
          ...race.nhcHeader!,
          updateSuppressed: true,
          ...(minFinishers != null ? { minFinishers } : {}),
        },
      }],
    };
  }

  it('names the fleet\'s own MinFin rather than the default', () => {
    expect(renderSeriesHtml(suppressedFixture(5))).toContain(
      'Rating update suppressed (fewer than 5 finishers)',
    );
    expect(renderSeriesHtml(suppressedFixture(3))).toContain(
      'Rating update suppressed (fewer than 3 finishers)',
    );
  });

  it('states no threshold on an export written before it was recorded', () => {
    const html = renderSeriesHtml(suppressedFixture());
    expect(html).toContain('Rating update suppressed (too few finishers)');
    expect(html).not.toContain('fewer than');
  });
});

describe('renderSeriesHtml rating column label', () => {
  function fixedTcfFixture(ratingColumnLabel?: string): SeriesResultsData {
    return {
      series: { name: 'Autumn League', venue: 'HYC' },
      enabledCompetitorFields: [],
      races: [{
        raceNumber: 1,
        date: '2026-09-05',
        label: 'R1',
        anchorId: 'r1',
        ...(ratingColumnLabel ? { ratingColumnLabel } : {}),
        results: [{
          rank: 1, sailNumber: '1405', helm: ['Alice'],
          place: 1, points: 1, resultCode: null, penaltyCode: null, penaltyOverride: null,
          tcc: 0.865, finishTime: '13:05:00',
          elapsedTimeSecs: 6000, correctedTimeSecs: 5190,
        }],
      }],
      standings: [makeStanding(1, '1405', 'Alice', [{ points: 1, podiumRank: 1 }])],
    };
  }

  it('heads the rating column with the club name for the handicap', () => {
    const html = renderSeriesHtml(fixedTcfFixture('HPH'));
    expect(html).toContain('<th>HPH</th>');
    expect(html).not.toContain('<th>TCC</th>');
  });

  it('falls back to the static-handicap label when the fleet names nothing', () => {
    const html = renderSeriesHtml(fixedTcfFixture());
    expect(html).toContain('<th>TCC</th>');
  });
});

describe('renderSeriesHtml NHC viewer toggle', () => {
  it('emits the checkbox, body class, and script on NHC fleets', () => {
    const html = renderSeriesHtml(nhcFixture());
    expect(html).toContain('id="nhc-detail-toggle"');
    expect(html).toContain('Show NHC rating calculations');
    expect(html).toContain('<body class="hide-nhc-detail">');
    expect(html).toContain('body.hide-nhc-detail .nhc-detail { display: none; }');
    expect(html).toContain("sailscoring:nhc-explain-visible");
  });

  it('tags only the rating-calculation columns with nhc-detail', () => {
    const html = renderSeriesHtml(nhcFixture());
    // Only the SWNHC2015 calculation columns hide under the toggle
    expect(html).toContain('<th class="nhc-detail">Q</th>');
    expect(html).toContain('<th class="nhc-detail">S</th>');
    expect(html).toContain('<th class="nhc-detail">α</th>');
    expect(html).toContain('<th class="nhc-detail">Z</th>');
    expect(html).toContain('<th class="nhc-detail">Adjustment</th>');
    // New TCF stays always-visible (no nhc-detail class)
    expect(html).not.toContain('<th class="nhc-detail">New TCF</th>');
    expect(html).not.toContain('<col class="newtcf nhc-detail" />');
    // <col> elements
    expect(html).toContain('<col class="fairtcf nhc-detail" />');
    expect(html).toContain('<col class="compscore nhc-detail" />');
    // Fleet-header <p>
    expect(html).toContain('class="nhc-fleet-header nhc-detail"');
  });

  it('keeps rating, finish, elapsed, corrected time, and New TCF columns always visible for NHC fleets', () => {
    const html = renderSeriesHtml(nhcFixture());
    // TCF column uses the "TCF" label (not "TCC") and is not nhc-detail
    expect(html).toContain('<th>TCF</th>');
    expect(html).toContain('<th>Finish</th>');
    expect(html).toContain('<th>ET</th>');
    expect(html).toContain('<th>CT</th>');
    expect(html).toContain('<th>New TCF</th>');
    expect(html).toContain('<col class="newtcf" />');
    expect(html).not.toContain('<th class="nhc-detail">TCF</th>');
    expect(html).not.toContain('<th class="nhc-detail">ET</th>');
    expect(html).not.toContain('<th class="nhc-detail">CT</th>');
    expect(html).not.toContain('<th class="nhc-detail">Finish</th>');
    expect(html).not.toContain('<th class="nhc-detail">New TCF</th>');
    // Rating value renders without nhc-detail class
    expect(html).toMatch(/<td class="mono">1\.000<\/td>/);
    // New TCF value renders without nhc-detail class
    expect(html).toMatch(/<td class="mono">1\.014<\/td>/);
  });

  it('renders rating, finish, ET, CT, and New TCF for NHC fleets even when explainability is hidden', () => {
    const html = renderSeriesHtml(nhcFixture(false));
    // Base columns still appear without the explainability block
    expect(html).toContain('<th>TCF</th>');
    expect(html).toContain('<th>Finish</th>');
    expect(html).toContain('<th>ET</th>');
    expect(html).toContain('<th>CT</th>');
    // New TCF stays visible — it's the headline output of progressive scoring,
    // useful even when the scorer has opted out of publishing the math.
    expect(html).toContain('<th>New TCF</th>');
    expect(html).toContain('<col class="newtcf" />');
    expect(html).toMatch(/<td class="mono">1\.014<\/td>/);
    expect(html).toMatch(/<td class="mono">0\.986<\/td>/);
    // The fleet-header line and calc-detail columns are absent
    expect(html).not.toContain('Rating system: NHC1');
    expect(html).not.toContain('<th class="nhc-detail">Q</th>');
    expect(html).not.toContain('<th class="nhc-detail">New TCF</th>');
  });

  it('omits toggle, body class, and script on non-NHC fleets', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).not.toContain('nhc-detail-toggle');
    expect(html).not.toContain('hide-nhc-detail');
    expect(html).not.toContain('sailscoring:nhc-explain-visible');
    expect(html).toContain('<body>');
  });

  it('emits the NHC prose explainer with the nhc-detail class when explainability is published', () => {
    const html = renderSeriesHtml(nhcFixture());
    expect(html).toContain('class="nhc-explainer nhc-detail"');
    expect(html).toContain('SWNHC2015');
    expect(html).toContain('Q = O &times; P50');
    expect(html).toContain('Non-finishers carry their TCF unchanged');
  });

  it('omits the NHC explainer when explainability is not published', () => {
    const html = renderSeriesHtml(nhcFixture(false));
    expect(html).not.toContain('nhc-explainer');
  });

  it('omits the NHC explainer on non-NHC fleets', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).not.toContain('nhc-explainer');
  });
});

// ---- ECHO viewer toggle ----

function echoFixture(withExplain = true): SeriesResultsData {
  const echoHeader = {
    alpha: 0.1,
    finisherCount: 3,
    sumH: 3.0,
    sumReciprocalEt: 0.0008,
    updateSuppressed: false,
  };
  const race: RaceData = {
    raceNumber: 1,
    date: '2025-06-01',
    label: 'R1',
    anchorId: 'r1',
    isEcho: true,
    ...(withExplain ? { echoHeader } : {}),
    results: [
      {
        rank: 1, sailNumber: '42', helm: ['Alice'],
        place: 1, points: 1, resultCode: null, penaltyCode: null, penaltyOverride: null,
        tcc: 1.0, finishTime: '14:58:20',
        elapsedTimeSecs: 3500, correctedTimeSecs: 3500,
        ...(withExplain ? {
          echo: { startingH: 1.0, newH: 1.012, reciprocalEt: 0.000286, pi: 1.071, adjustment: 0.0071, isFinisher: true },
        } : {}),
      },
    ],
  };
  return {
    series: { name: 'ECHO Series', venue: 'HYC' },
    enabledCompetitorFields: [],
    races: [race],
    standings: [
      makeStanding(1, '42', 'Alice', [{ points: 1, podiumRank: 1 }]),
    ],
  };
}

describe('renderSeriesHtml ECHO viewer toggle', () => {
  it('emits the ECHO prose explainer with the echo-detail class when explainability is published', () => {
    const html = renderSeriesHtml(echoFixture());
    expect(html).toContain('class="echo-explainer echo-detail"');
    expect(html).toContain('New H = H + &alpha;');
    expect(html).toContain('Performance Index');
    expect(html).toContain('Non-finishers carry their H unchanged');
  });

  it('omits the ECHO explainer when explainability is not published', () => {
    const html = renderSeriesHtml(echoFixture(false));
    expect(html).not.toContain('echo-explainer');
  });

  it('omits the ECHO explainer on non-ECHO fleets', () => {
    const html = renderSeriesHtml(MINIMAL);
    expect(html).not.toContain('echo-explainer');
  });
});

// ---- Per-race ratings in summary (#140) ----

describe('renderSeriesHtml — per-race ratings in summary', () => {
  function summaryFixture(
    system: 'nhc' | 'echo' | undefined,
    showPerRaceRatings: boolean,
    opts?: { withSeed?: boolean; r2DiscardForAlice?: boolean },
  ): SeriesResultsData {
    const withSeed = opts?.withSeed ?? true;
    const r2DiscardForAlice = opts?.r2DiscardForAlice ?? false;
    const aliceStanding: StandingRowData = {
      rank: 1,
      sailNumber: '42',
      helm: ['Alice'],
      ...(withSeed ? { seedRating: 1.350 } : {}),
      raceScores: [
        { points: 1, resultCode: null, isDiscard: false, podiumRank: 1, penaltyCode: null, penaltyOverride: null, isRedress: false },
        { points: 2, resultCode: null, isDiscard: r2DiscardForAlice, podiumRank: 2, penaltyCode: null, penaltyOverride: null, isRedress: false, appliedRating: 1.365 },
      ],
      totalPoints: 3,
      netPoints: 3,
    };
    const bobStanding: StandingRowData = {
      rank: 2,
      sailNumber: '99',
      helm: ['Bob'],
      ...(withSeed ? { seedRating: 1.200 } : {}),
      raceScores: [
        { points: 2, resultCode: null, isDiscard: false, podiumRank: 2, penaltyCode: null, penaltyOverride: null, isRedress: false },
        { points: 1, resultCode: null, isDiscard: false, podiumRank: 1, penaltyCode: null, penaltyOverride: null, isRedress: false, appliedRating: 1.220 },
      ],
      totalPoints: 3,
      netPoints: 3,
    };
    return {
      series: { name: 'Progressive Series', venue: 'HYC' },
      enabledCompetitorFields: ['club'],
      races: [
        makeRace(1, [['42', 'Alice', 1, null], ['99', 'Bob', 2, null]]),
        makeRace(2, [['99', 'Bob', 1, null], ['42', 'Alice', 2, null]]),
      ],
      standings: [aliceStanding, bobStanding],
      ...(system ? { progressiveScoringSystem: system } : {}),
      ...(showPerRaceRatings ? { showPerRaceRatings: true } : {}),
    };
  }

  it('renders an NHC1 seed column and applied-rating sub-text for NHC fleets when the toggle is on', () => {
    const html = renderSeriesHtml(summaryFixture('nhc', true));
    expect(html).toContain('<th>NHC1</th>');
    expect(html).toContain('<td class="seedrating">1.350</td>');
    expect(html).toContain('<td class="seedrating">1.200</td>');
    expect(html).toContain('<span class="rating">1.365</span>');
    expect(html).toContain('<span class="rating">1.220</span>');
  });

  it('renders an ECHO seed column header for ECHO fleets', () => {
    const html = renderSeriesHtml(summaryFixture('echo', true));
    expect(html).toContain('<th>ECHO</th>');
  });

  it('suppresses applied-rating sub-text in R1 (the seed column carries it)', () => {
    const html = renderSeriesHtml(summaryFixture('nhc', true));
    // R1 score cell for Alice — match the first td in the R1 row position
    // by checking that no <span class="rating"> appears immediately around
    // a "1" or "2" before R2's content.
    const summaryMatch = html.match(/<table class="summarytable"[\s\S]*?<\/table>/);
    expect(summaryMatch).not.toBeNull();
    const summary = summaryMatch![0];
    // Two appliedRating spans only (one per row, R2 only).
    expect((summary.match(/<span class="rating">/g) ?? []).length).toBe(2);
  });

  it('omits the seed column and rating sub-text when the toggle is off, even on NHC', () => {
    const html = renderSeriesHtml(summaryFixture('nhc', false));
    expect(html).not.toContain('<th>NHC1</th>');
    expect(html).not.toContain('class="seedrating"');
    expect(html).not.toContain('<span class="rating">');
  });

  it('omits the seed column on non-progressive fleets even when the toggle is on', () => {
    const html = renderSeriesHtml(summaryFixture(undefined, true));
    expect(html).not.toContain('<th>NHC1</th>');
    expect(html).not.toContain('<th>ECHO</th>');
    expect(html).not.toContain('class="seedrating"');
    expect(html).not.toContain('<span class="rating">');
  });

  it('still renders the applied-rating sub-text inside discard cells', () => {
    const html = renderSeriesHtml(summaryFixture('nhc', true, { r2DiscardForAlice: true }));
    expect(html).toMatch(/<td class="discard[^"]*">[\s\S]*?<span class="rating">1\.365<\/span>/);
  });
});

describe('assembleSeriesResultsData — per-race ratings wiring', () => {
  const series = { name: 'Progressive', venue: 'HYC' };
  const races = [
    { id: 'r1', raceNumber: 1, date: '2025-06-01' },
    { id: 'r2', raceNumber: 2, date: '2025-06-08' },
  ];
  const competitors = [
    { id: 'c1', sailNumber: '42', names: ['Alice'], nhcStartingTcf: 1.350 },
    { id: 'c2', sailNumber: '99', names: ['Bob'], nhcStartingTcf: 1.200 },
  ];
  const competitorsById = new Map(competitors.map((c) => [c.id, c]));
  const standings = [
    {
      rank: 1,
      competitor: { id: 'c1', sailNumber: '42', names: ['Alice'] },
      racePoints: [1, 2],
      raceCodes: [null, null] as (ResultCode | null)[],
      totalPoints: 3,
      netPoints: 3,
      raceDiscards: [false, false],
    },
    {
      rank: 2,
      competitor: { id: 'c2', sailNumber: '99', names: ['Bob'] },
      racePoints: [2, 1],
      raceCodes: [null, null] as (ResultCode | null)[],
      totalPoints: 3,
      netPoints: 3,
      raceDiscards: [false, false],
    },
  ];
  const raceScoresByRaceId = new Map([
    ['r1', new Map([
      ['c1', { points: 1, place: 1, rank: 1, resultCode: null as ResultCode | null, tcfApplied: 1.350, newTcf: 1.365 }],
      ['c2', { points: 2, place: 2, rank: 2, resultCode: null as ResultCode | null, tcfApplied: 1.200, newTcf: 1.220 }],
    ])],
    ['r2', new Map([
      ['c1', { points: 2, place: 2, rank: 2, resultCode: null as ResultCode | null, tcfApplied: 1.365, newTcf: 1.378 }],
      ['c2', { points: 1, place: 1, rank: 1, resultCode: null as ResultCode | null, tcfApplied: 1.220, newTcf: 1.235 }],
    ])],
  ]);
  const seedRatingByCompetitorId = new Map([['c1', 1.350], ['c2', 1.200]]);
  const now = new Date(2025, 5, 14, 19, 0);

  it('populates seedRating and R2 appliedRating but not R1 appliedRating', () => {
    const data = assembleSeriesResultsData(
      series, races, standings, raceScoresByRaceId, competitorsById, ['club'], now,
      undefined,
      { scoringSystem: 'nhc', showPerRaceRatings: true, seedRatingByCompetitorId },
    );
    expect(data.progressiveScoringSystem).toBe('nhc');
    expect(data.showPerRaceRatings).toBe(true);
    expect(data.standings[0].seedRating).toBe(1.350);
    expect(data.standings[1].seedRating).toBe(1.200);
    expect(data.standings[0].raceScores[0].appliedRating).toBeUndefined();
    expect(data.standings[0].raceScores[1].appliedRating).toBe(1.365);
    expect(data.standings[1].raceScores[1].appliedRating).toBe(1.220);
  });

  it('does not populate per-race ratings when the toggle is off', () => {
    const data = assembleSeriesResultsData(
      series, races, standings, raceScoresByRaceId, competitorsById, ['club'], now,
      undefined,
      { scoringSystem: 'nhc', showPerRaceRatings: false, seedRatingByCompetitorId },
    );
    expect(data.showPerRaceRatings).toBeUndefined();
    expect(data.standings[0].raceScores[1].appliedRating).toBeUndefined();
  });

  it('does not surface a progressive scoring system for non-progressive fleets', () => {
    const data = assembleSeriesResultsData(
      series, races, standings, raceScoresByRaceId, competitorsById, ['club'], now,
      undefined,
      { scoringSystem: 'scratch', showPerRaceRatings: true },
    );
    expect(data.progressiveScoringSystem).toBeUndefined();
    expect(data.standings[0].seedRating).toBeUndefined();
  });
});

// ---- Nationality column ----

describe('renderSeriesHtml — nationality', () => {
  // Two boats, both IRL, so we can prove dedup; one race with both finishing.
  const irlFlag = { viewBox: '0 0 1200 600', inner: '<path fill="#169b62"/>' };
  const gbrFlag = { viewBox: '0 0 60 30', inner: '<path fill="#012169"/>' };
  const withNationality: SeriesResultsData = {
    series: { name: 'Test Series', venue: 'HYC' },
    enabledCompetitorFields: ['nationality'],
    races: [
      {
        ...makeRace(1, [['42', 'Alice', 1, null], ['99', 'Bob', 2, null], ['7', 'Charlie', 3, null]]),
        results: [
          { rank: 1, sailNumber: '42', helm: ['Alice'], place: 1, points: 1, resultCode: null, penaltyCode: null, penaltyOverride: null, nationality: 'IRL' },
          { rank: 2, sailNumber: '99', helm: ['Bob'], place: 2, points: 2, resultCode: null, penaltyCode: null, penaltyOverride: null, nationality: 'IRL' },
          { rank: 3, sailNumber: '7', helm: ['Charlie'], place: 3, points: 3, resultCode: null, penaltyCode: null, penaltyOverride: null, nationality: 'GBR' },
        ],
      },
    ],
    standings: [
      { ...makeStanding(1, '42', 'Alice', [{ points: 1, podiumRank: 1 }]), nationality: 'IRL' },
      { ...makeStanding(2, '99', 'Bob', [{ points: 2, podiumRank: 2 }]), nationality: 'IRL' },
      { ...makeStanding(3, '7', 'Charlie', [{ points: 3, podiumRank: 3 }]), nationality: 'GBR' },
    ],
    flagSvgByCode: { IRL: irlFlag, GBR: gbrFlag, FRA: { viewBox: '0 0 3 2', inner: '<rect/>' } },
  };

  it('renders a Nat column in the summary and per-race tables', () => {
    const html = renderSeriesHtml(withNationality);
    // Summary table column header
    expect(html).toContain('<th>Nationality</th>');
    // Two same-code competitors and one different — the column must show codes
    // alongside a <use> referencing the flag symbol. Two standings rows + two
    // race rows for IRL = 4 cells.
    const irlCellRe = /<td class="nat">.*?<use href="#flag-IRL"[^>]*\/>.*?IRL<\/span><\/td>/g;
    expect(html.match(irlCellRe)?.length).toBe(4);
    // And one GBR cell each in standings + race.
    const gbrCellRe = /<td class="nat">.*?<use href="#flag-GBR"[^>]*\/>.*?GBR<\/span><\/td>/g;
    expect(html.match(gbrCellRe)?.length).toBe(2);
  });

  it('emits one <symbol> per referenced code (deduped) — and none for codes not referenced', () => {
    const html = renderSeriesHtml(withNationality);
    // IRL referenced twice in standings + twice in race results — still one symbol.
    expect(html.match(/<symbol id="flag-IRL"/g)?.length).toBe(1);
    expect(html.match(/<symbol id="flag-GBR"/g)?.length).toBe(1);
    // FRA is in the flag payload but no row references it — no symbol emitted.
    expect(html).not.toContain('symbol id="flag-FRA"');
  });

  it('emits a rasterized flag as a symbol wrapping one <image>, referenced like any other', () => {
    const espFlag = {
      viewBox: '0 0 80 53',
      raster: { src: 'data:image/webp;base64,UklGRgAAAABXRUJQ', width: 80, height: 53 },
    };
    const html = renderSeriesHtml({
      ...withNationality,
      standings: [{ ...withNationality.standings[0], nationality: 'ESP' }],
      races: withNationality.races.map((r) => ({ ...r, results: [{ ...r.results[0], nationality: 'ESP' }] })),
      flagSvgByCode: { IRL: irlFlag, ESP: espFlag },
    });
    expect(html).toContain(
      '<symbol id="flag-ESP" viewBox="0 0 80 53"><image href="data:image/webp;base64,UklGRgAAAABXRUJQ" width="80" height="53"/></symbol>',
    );
    expect(html.match(/<symbol id="flag-ESP"/g)?.length).toBe(1);
    // The cell is the same <use> as a vector flag gets — the row doesn't know.
    const espCellRe = /<td class="nat">.*?<use href="#flag-ESP"[^>]*\/>.*?ESP<\/span><\/td>/g;
    expect(html.match(espCellRe)?.length).toBe(2);
    expect(html).not.toContain('symbol id="flag-IRL"');
  });

  it('falls back to code-only when a code is referenced but not in flagSvgByCode', () => {
    const html = renderSeriesHtml({
      ...withNationality,
      flagSvgByCode: { GBR: gbrFlag }, // IRL flag missing
    });
    expect(html).not.toContain('use href="#flag-IRL"');
    // IRL code still appears in the cell.
    expect(html).toContain('<td class="nat"><span class="nattext">IRL</span></td>');
  });

  it('omits the Nat column when nationality is enabled but no row carries a value', () => {
    const html = renderSeriesHtml({
      ...withNationality,
      standings: withNationality.standings.map((s) => ({ ...s, nationality: undefined })),
      races: withNationality.races.map((r) => ({
        ...r,
        results: r.results.map((x) => ({ ...x, nationality: undefined })),
      })),
    });
    expect(html).not.toContain('<th>Nationality</th>');
  });

  it('omits flag defs when flagSvgByCode is undefined', () => {
    const { flagSvgByCode: _flag, ...rest } = withNationality;
    void _flag;
    const html = renderSeriesHtml(rest);
    // No <symbol> block at all.
    expect(html).not.toContain('<symbol');
    // Codes still render as text in the cell.
    expect(html).toContain('<td class="nat"><span class="nattext">IRL</span></td>');
    expect(html).toContain('<td class="nat"><span class="nattext">GBR</span></td>');
  });
});

// ---- renderSeriesHtml: race-results detail (#347) ----

describe('renderSeriesHtml with detail: races', () => {
  const singleRace: SeriesResultsData = {
    ...MINIMAL,
    races: [makeRace(1, [['42', 'Alice', 1, null], ['99', 'Bob', 2, null]])],
    standings: [
      makeStanding(1, '42', 'Alice', [{ points: 1, podiumRank: 1 }]),
      makeStanding(2, '99', 'Bob', [{ points: 2, podiumRank: 2 }]),
    ],
  };

  it('publishes the race table alone — no summary, total, or nett', () => {
    const html = renderSeriesHtml(singleRace, { detail: 'races' });
    expect(html).not.toContain('class="summarytable"');
    expect(html).toContain('class="racetable"');
    expect(html).not.toContain('<th>Total</th>');
    expect(html).not.toContain('<th>Nett</th>');
    // The competitors are still there — this is a presentation change only.
    expect(html).toContain('Alice');
    expect(html).toContain('Bob');
  });

  it('drops the "Race 1" prefix when the section has a single race', () => {
    const html = renderSeriesHtml(singleRace, { detail: 'races' });
    expect(html).not.toContain('R1&nbsp;&mdash;&nbsp;');
    // The date still heads the table, and the anchor is unchanged.
    expect(html).toContain('<h3 class="racetitle" id="r1">1 Jun 2025</h3>');
  });

  it('keeps the race labels when several races share the page', () => {
    const html = renderSeriesHtml(MINIMAL, { detail: 'races' });
    expect(html.match(/class="racetable"/g)).toHaveLength(2);
    expect(html).toContain('R1&nbsp;&mdash;&nbsp;');
    expect(html).toContain('R2&nbsp;&mdash;&nbsp;');
  });

  it('falls back to the summary rather than publishing a blank page', () => {
    const noFinishers: SeriesResultsData = {
      ...MINIMAL,
      races: [makeRace(1, []), makeRace(2, [])],
    };
    const html = renderSeriesHtml(noFinishers, { detail: 'races' });
    expect(html).toContain('class="summarytable"');
  });

  it('defaults to full detail', () => {
    expect(renderSeriesHtml(MINIMAL)).toContain('class="summarytable"');
  });
});

// ---- renderCombinedSeriesHtml ----

describe('renderCombinedSeriesHtml', () => {
  const fleetA: SeriesResultsData = { ...MINIMAL, fleetName: 'IRC 1' };
  const fleetB: SeriesResultsData = {
    ...MINIMAL,
    fleetName: 'IRC 2',
    races: [makeRace(1, [['7', 'Carol', 1, null]])],
    standings: [makeStanding(1, '7', 'Carol', [{ points: 1, podiumRank: 1 }])],
  };

  it('renders one document with a section per fleet, headed by the page name', () => {
    const html = renderCombinedSeriesHtml([fleetA, fleetB], { pageName: 'Overall' });
    expect(html).toContain('<!doctype html>');
    // One document: a single <html> open/close pair.
    expect(html.match(/<\/html>/g)).toHaveLength(1);
    // Page heading is the combined page's name; each section keeps its fleet heading.
    expect(html).toContain('<title>Results for Test Series at Test Venue — Overall</title>');
    expect(html).toContain('<h2>Overall</h2>');
    expect(html).toContain('<h2>IRC 1</h2>');
    expect(html).toContain('<h2>IRC 2</h2>');
    // Both fleets' standings tables are present, in section order.
    expect(html.match(/class="summarytable"/g)).toHaveLength(2);
    expect(html.indexOf('<h2>IRC 1</h2>')).toBeLessThan(html.indexOf('<h2>IRC 2</h2>'));
    expect(html).toContain('Alice');
    expect(html).toContain('Carol');
  });

  it('full detail keeps every section race tables and linked race headers', () => {
    const html = renderCombinedSeriesHtml([fleetA, fleetB], { pageName: 'Overall' });
    // 2 races from IRC 1 + 1 race from IRC 2.
    expect(html.match(/class="racetable"/g)).toHaveLength(3);
    expect(html).toContain('class="racelink"');
  });

  it("detail 'standings' drops the race tables and unlinks the race headers", () => {
    const html = renderCombinedSeriesHtml([fleetA, fleetB], {
      pageName: 'Overall',
      detail: 'standings',
    });
    expect(html).not.toContain('class="racetable"');
    expect(html).not.toContain('class="racelink"');
    // The per-race score columns stay in the summary tables.
    expect(html.match(/class="summarytable"/g)).toHaveLength(2);
  });

  it("detail 'standings' keeps the per-race summary columns", () => {
    const html = renderCombinedSeriesHtml([fleetA], { pageName: 'Overall', detail: 'standings' });
    // R1/R2 column headers still present as plain text.
    expect(html).toMatch(/<th>R1<span class="racedate">/);
    expect(html).toMatch(/<th>R2<span class="racedate">/);
  });

  it("detail 'races' drops every section's summary, keeping the race tables", () => {
    const html = renderCombinedSeriesHtml([fleetA, fleetB], {
      pageName: 'Overall',
      detail: 'races',
    });
    expect(html).not.toContain('class="summarytable"');
    // 2 races from IRC 1 + 1 from IRC 2, each still under its fleet heading.
    expect(html.match(/class="racetable"/g)).toHaveLength(3);
    expect(html).toContain('<h2>IRC 1</h2>');
    expect(html).toContain('<h2>IRC 2</h2>');
  });

  it('chrome comes from the sections: breadcrumb and provisional stamp render once', () => {
    const stamped: SeriesResultsData = {
      ...fleetA,
      generatedAt: new Date('2026-07-01T12:00:00Z'),
      seriesIndexUrl: '/p/hyc/test-series',
    };
    const html = renderCombinedSeriesHtml([stamped, { ...fleetB, generatedAt: stamped.generatedAt, seriesIndexUrl: stamped.seriesIndexUrl }], { pageName: 'Overall' });
    expect(html.match(/class="breadcrumb"/g)).toHaveLength(1);
    expect(html.match(/Results are provisional/g)).toHaveLength(1);
  });

  it('throws on an empty section list', () => {
    expect(() => renderCombinedSeriesHtml([], { pageName: 'Overall' })).toThrow();
  });

  describe('race grid (#604)', () => {
    // The combined path prefixes each section's race anchors with its fleet
    // slug, so `#r1` stays unambiguous when several fleets share a document.
    const prefixed = (data: SeriesResultsData, prefix: string): SeriesResultsData => ({
      ...data,
      races: data.races.map((r) => ({ ...r, anchorId: `${prefix}${r.anchorId}` })),
    });
    const gridA = prefixed(fleetA, 'irc-1-');
    const gridB = prefixed(fleetB, 'irc-2-');
    const grid = () =>
      renderCombinedSeriesHtml([gridA, gridB], { pageName: 'Overall', raceGrid: true });

    it('draws a row per fleet, a Standings cell, and a column per race number', () => {
      const html = grid();
      expect(html).toContain('class="racegrid"');
      // IRC 1 sailed R1 and R2, IRC 2 only R1 — three columns all told:
      // Standings, R1, R2.
      expect(html).toContain('<th>Standings</th>');
      expect(html).toContain('<th>R1</th>');
      expect(html).toContain('<th>R2</th>');
      // The fleet IRC 2 never sailed gets a marked empty cell, not a blank one.
      expect(html).toContain('class="racegrid-none"');
    });

    it('publishes every table — the grid chooses, it does not drop', () => {
      const html = grid();
      expect(html.match(/class="summarytable"/g)).toHaveLength(2);
      expect(html.match(/class="racetable"/g)).toHaveLength(3);
    });

    it('anchors every cell at the top of the document, not beside its table', () => {
      const html = grid();
      // The race heading gives up its id so the top anchor can hold it.
      expect(html).not.toContain('<h3 class="racetitle" id=');
      expect(html).toContain('class="racegrid-a" id="irc-1-r1"');
      // Every cell's href resolves to an anchor the page actually carries.
      for (const [, href] of html.matchAll(/<a href="#([^"]+)">/g)) {
        expect(html).toContain(`id="${href}"`);
      }
      // A big enough scroll margin clamps the jump to the top of the page, so
      // the grid stays in view when a cell is followed.
      expect(html).toContain('scroll-margin-top: 9999px');
    });

    it('hides only inside an @supports guard, so no :has() means the long page', () => {
      const html = grid();
      const guard = html.indexOf('@supports selector(:has(*))');
      expect(guard).toBeGreaterThan(-1);
      // The rule that hides the sections must sit after the guard opens.
      expect(html.indexOf('.gsec, .gblock { display: none; }')).toBeGreaterThan(guard);
    });

    it('prints in full and drops the grid from the printed page', () => {
      const html = grid();
      expect(html).toContain('.gsec, .gblock { display: block !important; }');
      expect(html).toContain('table.racegrid, p.racegridall { display: none; }');
    });

    it('declines to draw for a single fleet — nothing to navigate', () => {
      const html = renderCombinedSeriesHtml([fleetA], { pageName: 'Overall', raceGrid: true });
      expect(html).not.toContain('class="racegrid"');
      // And the page renders exactly as it would without the flag.
      expect(html).toBe(renderCombinedSeriesHtml([fleetA], { pageName: 'Overall' }));
    });

    it('is ignored at standings detail — there are no race tables to choose', () => {
      const html = renderCombinedSeriesHtml([gridA, gridB], {
        pageName: 'Overall',
        detail: 'standings',
        raceGrid: true,
      });
      expect(html).not.toContain('class="racegrid"');
    });
  });
});

describe('assembleSeriesResultsData — anchorPrefix', () => {
  const races = [{ id: 'race-1', raceNumber: 1, date: '2025-06-01' }];
  const scores = new Map([
    ['race-1', new Map([['c1', { points: 1, place: 1, rank: 1, resultCode: null }]])],
  ]);
  const competitors = new Map([[
    'c1',
    { sailNumber: '42', names: ['Alice'] },
  ]]);
  const standings = [
    {
      rank: 1,
      competitor: { id: 'c1', sailNumber: '42', names: ['Alice'] },
      racePoints: [1],
      raceCodes: [null],
      totalPoints: 1,
      netPoints: 1,
      raceDiscards: [false],
    },
  ];

  it('prefixes race anchors when set', () => {
    const data = assembleSeriesResultsData(
      { name: 'S', venue: '' },
      races,
      standings,
      scores,
      competitors,
      ['club'],
      new Date(),
      'IRC 1',
      { anchorPrefix: 'irc-1-' },
    );
    expect(data.races[0].anchorId).toBe('irc-1-r1');
    expect(data.races[0].label).toBe('R1');
  });

  it('keeps bare anchors when unset', () => {
    const data = assembleSeriesResultsData(
      { name: 'S', venue: '' },
      races,
      standings,
      scores,
      competitors,
      ['club'],
      new Date(),
    );
    expect(data.races[0].anchorId).toBe('r1');
  });
});

describe('renderPrizesHtml', () => {
  const fleet = { id: 'fl-1', name: 'ILCA 6' };
  const axes = [{ id: 'axis-div', label: 'Division' }];

  function recipient(position: number, rank: number, sailNumber: string, name: string) {
    return {
      position,
      fleet: { id: 'fl-1', seriesId: 's1', name: 'ILCA 6', displayOrder: 0, scoringSystem: 'scratch' as const },
      standing: {
        rank,
        competitor: {
          id: `c-${sailNumber}`, seriesId: 's1', fleetIds: ['fl-1'], sailNumber,
          names: [name], clubs: [], gender: '' as const, age: null, createdAt: 0,
        },
        racePoints: [], raceRanks: [], raceCodes: [], racePenaltyCodes: [],
        racePenaltyOverrides: [], raceRedressFlags: [], totalPoints: rank,
        netPoints: rank, raceDiscards: [], raceNonDiscardable: [], raceExcluded: [],
      },
    };
  }

  const allocation = {
    prize: {
      id: 'p1',
      name: 'Gold Fleet 1st, 2nd & 3rd',
      recipientCount: 3,
      clauses: [{ kind: 'axis' as const, axisId: 'axis-div', value: 'Gold' }],
    },
    recipients: [
      recipient(1, 1, '218401', 'Alice <A>'),
      recipient(2, 4, '218402', 'Bob'),
      recipient(3, 7, '218403', 'Carol'),
    ],
    eligibleCount: 3,
    skipped: [],
    warnings: [],
  };

  it('renders each prize with its eligibility line and ordinal places', () => {
    const html = renderPrizesHtml(
      { series: { name: 'ILCA Leinsters', venue: 'Sligo YC' }, generatedAt: new Date() },
      [allocation],
      { fleets: [fleet], axes, multiFleet: false, primaryPersonLabel: 'helm' },
    );
    expect(html).toContain('Gold Fleet 1st, 2nd &amp; 3rd');
    expect(html).toContain('Division is Gold');
    expect(html).toContain('<td class="rank1">1st</td>');
    expect(html).toContain('<td class="rank2">2nd</td>');
    expect(html).toContain('<td class="rank3">3rd</td>');
    expect(html).toContain('Alice &lt;A&gt;'); // competitor names are escaped
    expect(html).toContain('<th>Helm</th>');
    expect(html).not.toContain('<th>Fleet</th>'); // single-fleet: no fleet column
    expect(html).toContain('<h2>Prizes</h2>'); // page heading slot
  });

  it('shows a fleet column when the series has several fleets, and a not-awarded note for an empty prize', () => {
    const html = renderPrizesHtml(
      { series: { name: 'ILCA Leinsters', venue: '' } },
      [{ ...allocation, recipients: [], eligibleCount: 0 }],
      { fleets: [fleet], axes, multiFleet: true },
    );
    expect(html).toContain('Not yet awarded.');
    const multi = renderPrizesHtml(
      { series: { name: 'ILCA Leinsters', venue: '' } },
      [allocation],
      { fleets: [fleet], axes, multiFleet: true },
    );
    expect(multi).toContain('<th>Fleet</th>');
    expect(multi).toContain('<td>ILCA 6</td>');
  });

  it('names the prize a not-awarded condition excludes the winners of', () => {
    const silver = {
      ...allocation,
      prize: {
        id: 'p2',
        name: 'Silver Fleet 1st',
        recipientCount: 1,
        clauses: [{ kind: 'not-awarded' as const, prizeId: 'p1' }],
      },
    };
    const html = renderPrizesHtml(
      { series: { name: 'ILCA Leinsters', venue: '' } },
      [allocation, silver],
      { fleets: [fleet], axes, multiFleet: false },
    );
    expect(html).toContain('Not a prize-winner in Gold Fleet 1st, 2nd &amp; 3rd');
  });

  describe('the prize-giving sheet', () => {
    const series = { name: 'ILCA Leinsters', venue: 'Sligo YC' };
    const withBoat = (r: ReturnType<typeof recipient>, boatName: string, clubs: string[]) => ({
      ...r,
      standing: { ...r.standing, competitor: { ...r.standing.competitor, boatName, clubs } },
    });
    const gold = {
      ...allocation,
      recipients: [
        withBoat(recipient(1, 1, '218401', 'Alice <A>'), 'Checkmate', ['HYC', 'RStGYC']),
        recipient(2, 4, '218402', 'Bob'),
        recipient(3, 7, '218403', 'Carol'),
      ],
    };
    const lady = {
      prize: { id: 'p2', name: 'Lady 1st', recipientCount: 1, clauses: [] },
      recipients: [withBoat(recipient(1, 1, '218401', 'Alice <A>'), 'Checkmate', ['HYC', 'RStGYC'])],
      eligibleCount: 1,
      skipped: [],
      warnings: [],
    };
    const silver = {
      prize: { id: 'p3', name: 'Silver 1st', recipientCount: 1, clauses: [] },
      recipients: [],
      eligibleCount: 0,
      skipped: [{ ...recipient(1, 4, '218402', 'Bob'), prizeId: 'p1', place: 2 }],
      warnings: [],
    };
    const render = (allocations: PrizeAllocation[], fields: CompetitorFieldKey[] = ['boatName', 'club'], chrome = {}) =>
      renderPrizesHtml({ series, generatedAt: new Date('2026-09-12T16:30:00Z'), ...chrome }, allocations, {
        fleets: [fleet],
        axes,
        multiFleet: false,
        primaryPersonLabel: 'helm',
        enabledCompetitorFields: fields,
      });

    it('is a view of the prize page with its own address', () => {
      const html = render([gold]);
      expect(html).toContain('<div class="prizesheet">');
      expect(html).toContain('<div class="pgsheet">');
      expect(html).toContain('<p class="pgnav"><a class="pglink" href="#prize-giving">Prize-giving sheet</a><a class="pgback" href="#prizes">Back to the prizes</a></p>');
      expect(html).toContain('body.prizegiving .prizesheet');
      expect(html).toContain('<style id="prizegiving-page" media="not all"');
      const script = html.slice(html.indexOf("getElementById('prizegiving-page')"));
      expect(script).toContain("location.hash==='#prize-giving'");
      expect(script).toContain("classList.toggle('prizegiving',on)");
      expect(script).not.toContain('window.print');
    });

    it('lists each prize in order, places as published, with a box to tick', () => {
      const html = render([gold, lady]);
      const running = html.slice(html.indexOf('Running order'), html.indexOf('By boat'));
      expect(running.indexOf('Gold Fleet 1st, 2nd &amp; 3rd')).toBeLessThan(running.indexOf('Lady 1st'));
      expect(running).toContain('<tr><td class="tick"></td><td class="place">1st</td><td class="name">Alice &lt;A&gt;<span class="pgboat">Checkmate</span></td><td class="sail">218401</td><td class="club">HYC, RStGYC</td></tr>');
      expect(running.indexOf('<td class="place">1st</td>')).toBeLessThan(running.indexOf('<td class="place">3rd</td>'));
    });

    it('names a boat and a club only where the results publish them', () => {
      const html = render([gold], []);
      expect(html).toContain('<td class="name">Alice &lt;A&gt;</td><td class="sail">218401</td></tr>');
      expect(html).not.toContain('Checkmate');
      expect(html).not.toContain('<td class="club">');
    });

    it('calls the crew up with their helm where the results publish them', () => {
      const withCrew = (r: ReturnType<typeof recipient>, crewNames: string[]) => ({
        ...r,
        standing: { ...r.standing, competitor: { ...r.standing.competitor, crewNames } },
      });
      const crewed = {
        ...allocation,
        recipients: [
          withCrew(recipient(1, 1, '218401', 'Alice'), ['Dan']),
          withCrew(recipient(2, 4, '218402', 'Bob'), ['Eve', 'Fred']),
          recipient(3, 7, '218403', 'Carol'),
        ],
      };
      const html = render([crewed], ['crewName']);
      const running = html.slice(html.indexOf('Running order'), html.indexOf('By boat'));
      expect(running).toContain('<td class="name">Alice / Dan</td>');
      expect(running).toContain('<td class="name">Bob<br>Eve<br>Fred</td>');
      expect(running).toContain('<td class="name">Carol</td>');
      expect(html.slice(html.indexOf('By boat'))).toContain('<th>Helm / Crew</th>');
      // The prize page's own table pairs them too.
      const page = html.slice(html.indexOf('<div class="prizesheet">'), html.indexOf('<div class="pgsheet">'));
      expect(page).toContain('<th>Helm / Crew</th>');
      expect(page).toContain('<td>Alice / Dan</td>');

      const unpublished = render([crewed], []);
      expect(unpublished).not.toContain('Dan');
      expect(unpublished).not.toContain('Helm / Crew');
      // Crew recorded for nobody who won anything: the heading stays plain.
      expect(render([gold], ['crewName'])).not.toContain('Helm / Crew');
    });

    it('says when a prize is not awarded, and who was passed over', () => {
      const html = render([gold, silver]);
      expect(html).toContain('<h3 class="pghead">Silver 1st</h3>\n<p class="pgnone">Not awarded — no boat is eligible.</p>');
      expect(html).toContain('<p class="pgskip">Passed over: Bob (218402), 2nd in Gold Fleet 1st, 2nd &amp; 3rd</p>');
    });

    it('lists each prize-winning boat once, with all its prizes', () => {
      const html = render([gold, lady]);
      const byBoat = html.slice(html.indexOf('By boat'));
      expect(byBoat.match(/<td class="sail">218401<\/td>/g)).toHaveLength(1);
      expect(byBoat).toContain('<td class="awards"><span>1st — Gold Fleet 1st, 2nd &amp; 3rd</span><span>1st — Lady 1st</span></td>');
      expect(byBoat).toContain('<th>Helm</th>');
    });

    it('says whether the results are final', () => {
      expect(render([gold])).toContain('<span class="pgstatus">Provisional results as of');
      expect(render([gold], [], { resultsFinal: true })).toContain('<span class="pgstatus">Final results</span>');
    });

    it('is left out when nobody has won anything', () => {
      const html = render([silver]);
      expect(html).not.toContain('pgsheet');
      expect(html).not.toContain('#prize-giving');
    });
  });
});

// ---- renderCompetitorListHtml (#423) ----

describe('renderCompetitorListHtml', () => {
  const chrome = {
    series: { name: 'Worlds', venue: 'Dun Laoghaire' },
    generatedAt: new Date('2026-08-20T10:00:00Z'),
  };
  const row = (over: Partial<CompetitorListRow> = {}): CompetitorListRow => ({
    sailNumber: 'IRL 215',
    names: ['Mark McLoughlin'],
    fleetNames: ['Red'],
    ...over,
  });
  /** The page as one ungrouped table — what it is on a series whose fleets
   *  are nothing to do with each other, and on one with no fleets at all. */
  const flat = (rows: CompetitorListRow[]): CompetitorListGroup[] => [{ ratingColumns: [], rows }];

  it('lists the entries with no results columns on it', () => {
    const html = renderCompetitorListHtml(chrome, flat([row(), row({ sailNumber: 'GBR 41', names: ['Hannah Mills'] })]), {
      enabledCompetitorFields: [],
      multiFleet: false,
    });
    expect(html).toContain('<th>Sail No</th>');
    expect(html).toContain('IRL 215');
    expect(html).toContain('Entries: 2');
    // Nothing derived from racing belongs here.
    expect(html).not.toContain('<th>Rank</th>');
    expect(html).not.toContain('<th>Points</th>');
    expect(html).not.toContain('<th>Total</th>');
    expect(html).not.toContain('Sailed:');
  });

  it('titles the page as the competitor list', () => {
    const html = renderCompetitorListHtml(chrome, flat([row()]), {
      enabledCompetitorFields: [],
      multiFleet: false,
    });
    expect(html).toContain('Competitor List');
  });

  it('shows the Fleet column only on a multi-fleet series', () => {
    const opts = { enabledCompetitorFields: [] as never[], multiFleet: false };
    expect(renderCompetitorListHtml(chrome, flat([row()]), opts)).not.toContain('<th>Fleet</th>');
    expect(
      renderCompetitorListHtml(chrome, flat([row()]), { ...opts, multiFleet: true }),
    ).toContain('<th>Fleet</th>');
  });

  it('carries the enabled competitor fields, tally number included', () => {
    const html = renderCompetitorListHtml(
      chrome,
      flat([row({ tallyNumber: 'T0001', clubs: ['HYC'] })]),
      { enabledCompetitorFields: ['tallyNumber', 'club'], multiFleet: false },
    );
    expect(html).toContain('<th>Tally</th>');
    expect(html).toContain('<td>T0001</td>');
    expect(html).toContain('<th>Club</th>');
  });

  it('shows the Class column only when the entries are not all one class', () => {
    const opts = { enabledCompetitorFields: ['boatClass'] as CompetitorFieldKey[], multiFleet: false };
    const mixed = renderCompetitorListHtml(
      chrome,
      flat([row({ boatClass: 'Finn' }), row({ sailNumber: 'IRL 99', boatClass: '49er' })]),
      opts,
    );
    expect(mixed).toContain('<th>Class</th>');
    expect(mixed).toContain('<td>49er</td>');
    const oneDesign = renderCompetitorListHtml(
      chrome,
      flat([row({ boatClass: 'Melges 15' }), row({ sailNumber: 'IRL 806', boatClass: 'Melges 15' })]),
      opts,
    );
    expect(oneDesign).not.toContain('<th>Class</th>');
  });

  it('suppresses an enabled field no entry fills', () => {
    const html = renderCompetitorListHtml(chrome, flat([row()]), {
      enabledCompetitorFields: ['tallyNumber', 'club', 'boatName'],
      multiFleet: false,
    });
    expect(html).not.toContain('<th>Tally</th>');
    expect(html).not.toContain('<th>Club</th>');
    expect(html).not.toContain('<th>Boat</th>');
  });

  it('says so rather than rendering an empty table when there are no entries', () => {
    const html = renderCompetitorListHtml(chrome, flat([]), {
      enabledCompetitorFields: [],
      multiFleet: false,
    });
    expect(html).toContain('No entries yet.');
    expect(html).not.toContain('<th>Sail No</th>');
  });

  describe('the starters checklist', () => {
    const rows = [row(), row({ sailNumber: 'IRL 1234', names: ['A Boat'] })];
    const checklist = [
      { heading: 'Class 1', boats: [{ sailNumber: '4' }, { sailNumber: 'IRL 1234', boatName: 'Checkmate' }] },
      { heading: 'Class 2', boats: [{ sailNumber: '2001' }] },
    ];

    it('is rendered into the page, hidden on screen, one table per start', () => {
      const html = renderCompetitorListHtml(chrome, flat(rows), {
        enabledCompetitorFields: [],
        multiFleet: true,
        checklist,
      });
      expect(html).toContain('<div class="starterslist starters-d0">');
      expect(html).toContain('<th class="startershead" colspan="4">Class 1</th>');
      expect(html).toContain('<th class="startershead" colspan="3">Class 2</th>');
      expect(html).toContain('<td class="sail">2001</td>');
      expect(html).toContain('.starterslist { display: none; }');
      expect(html).toContain('body.starters .starterslist { display: block;');
    });

    it('carries the boat name only on a table where some boat has one', () => {
      const html = renderCompetitorListHtml(chrome, flat(rows), {
        enabledCompetitorFields: [],
        multiFleet: true,
        checklist,
      });
      // The box leads the row, then the number against the name; the space
      // to write in ends every row, named or not.
      expect(html).toContain('<td class="tick"></td><td class="sail">IRL 1234</td><td class="boat"><span>Checkmate</span></td><td class="write"></td>');
      expect(html).toContain('<td class="tick"></td><td class="sail">4</td><td class="boat"><span></span></td><td class="write"></td>');
      expect(html).toContain('<td class="tick"></td><td class="sail">2001</td><td class="write"></td></tr>');
    });

    it('is a view with its own address, reachable from the footer', () => {
      const html = renderCompetitorListHtml(chrome, flat(rows), {
        enabledCompetitorFields: [],
        multiFleet: true,
        checklist,
      });
      expect(html).toContain('<a class="starterslink" href="#starters">Starters checklist</a>');
      // A page action on its own line, not part of the credit the sponsor
      // strip joins on the pages we serve.
      expect(html).toContain('<p class="startersnav"><a class="starterslink"');
      expect(html).not.toMatch(/<p class="credit[^"]*">(?:(?!<\/p>)[\s\S])*starterslink/);
      expect(html).toContain('<a class="startersback" href="#entries">Back to the entry list</a>');
      // The class is set from the fragment, on navigation — nothing about
      // the sheet depends on a print event firing.
      const script = html.slice(html.indexOf('var pageCss=document.getElementById(\'starters-page\')'));
      expect(script).toContain("location.hash==='#starters'");
      expect(script).toContain("window.addEventListener('hashchange',apply)");
      expect(script).not.toContain('afterprint');
      expect(script).not.toContain('window.print');
      expect(html).not.toContain('starters-print');
    });

    it('shows the sheet on screen, not only on paper', () => {
      const html = renderCompetitorListHtml(chrome, flat(rows), {
        enabledCompetitorFields: [],
        multiFleet: true,
        checklist,
      });
      const printBlock = html.slice(html.indexOf('@media print {\n  body.starters .credit'));
      // What the sheet looks like applies in both media; only pagination and
      // hiding the footer are print's business.
      expect(printBlock).not.toContain('table.starterstable td.tick::before');
      expect(html).toContain('body.starters .starterslist { display: block;');
      expect(html).toContain('table.starterstable td.tick::before');
    });

    it('lays the sheet out as planned, a page of two columns at a time', () => {
      // Five classes of twenty: more than a page however it is set.
      const big = Array.from({ length: 5 }, (_, i) => ({
        heading: `Class ${i + 1}`,
        boats: Array.from({ length: 20 }, (_, j) => ({ sailNumber: String(i * 100 + j) })),
      }));
      const html = renderCompetitorListHtml(chrome, flat(rows), {
        enabledCompetitorFields: [],
        multiFleet: true,
        checklist: big,
      });
      const pages = html.split('<div class="starterspage">').slice(1);
      expect(pages).toHaveLength(2);
      // The series line heads the first page only.
      expect(pages[0]).toContain('<div class="startersident">');
      expect(pages[1]).not.toContain('<div class="startersident">');
      // Every class on one page or the other, never both.
      for (const t of big) {
        const on = pages.filter((p) => p.includes(`>${t.heading}</th>`));
        expect(on).toHaveLength(1);
      }
      expect(html).toContain('.starterspage + .starterspage { break-before: page; }');
    });

    it('prints at the size and row heights it was planned for', () => {
      const html = renderCompetitorListHtml(chrome, flat(rows), {
        enabledCompetitorFields: [],
        multiFleet: true,
        checklist,
      });
      expect(html).toContain('@page { size: A4; margin: 8mm; }');
      expect(html).toContain('.starters-d0 table.starterstable td { height: calc(7.6mm - 1px); }');
      expect(html).not.toContain('column-count');
    });

    it('sets the number beside its box on a table with no boat names', () => {
      const html = renderCompetitorListHtml(chrome, flat(rows), {
        enabledCompetitorFields: [],
        multiFleet: true,
        checklist,
      });
      // The write-in space takes the rest of the row, not the number's cell.
      expect(html).toContain('<table class="starterstable noboat"');
      expect(html).toContain('table.starterstable.noboat td.write { width: auto; }');
    });

    it('carries the class on a table of mixed boats, and only there', () => {
      // HYC's Frostbite: the PY Fleet is Finns, IDRA 14s and an RS 600 among
      // others; the ILCA 7s are all ILCA 7s.
      const html = renderCompetitorListHtml(chrome, flat(rows), {
        enabledCompetitorFields: [],
        multiFleet: true,
        checklist: [
          { heading: 'ILCA 7', boats: [{ sailNumber: '181204', boatClass: 'ILCA 7' }, { sailNumber: '183109', boatClass: 'ILCA 7' }] },
          {
            heading: 'PY Fleet',
            boats: [
              { sailNumber: '6', boatClass: 'Finn' },
              { sailNumber: '38', boatClass: 'IDRA 14', boatName: 'Wasp' },
              { sailNumber: '798', boatClass: 'RS 600' },
            ],
          },
        ],
      });
      expect(html).toContain('<td class="tick"></td><td class="sail">181204</td><td class="write"></td>');
      expect(html).toContain('<th class="startershead" colspan="3">ILCA 7</th>');
      expect(html).toContain('<td class="sail">6</td><td class="boat"><span><b class="boatclass">Finn</b></span></td>');
      // The class and the name share the one cell, class first.
      expect(html).toContain('<td class="sail">38</td><td class="boat"><span><b class="boatclass">IDRA 14</b> · Wasp</span></td>');
      expect(html).toContain('<th class="startershead" colspan="4">PY Fleet</th>');
    });

    it('names the helm last in the row, in its own smaller, greyer type', () => {
      const html = renderCompetitorListHtml(chrome, flat(rows), {
        enabledCompetitorFields: [],
        multiFleet: true,
        checklist: [
          {
            heading: 'ILCA 7',
            boats: [{ sailNumber: '43', boatClass: 'ILCA 7', person: 'Conor Murphy' }, { sailNumber: '90', boatClass: 'ILCA 7' }],
          },
          {
            heading: 'PY Fleet',
            boats: [
              { sailNumber: '6', boatClass: 'Finn', person: 'Harry Dunne' },
              { sailNumber: '38', boatClass: 'IDRA 14', boatName: 'Wasp', person: 'A & B Smith' },
            ],
          },
        ],
      });
      // A one-design table gains the cell for the name alone; a boat with no
      // name recorded leaves it empty.
      expect(html).toContain('<td class="sail">43</td><td class="boat"><span><span class="person">Conor Murphy</span></span></td><td class="write"></td>');
      expect(html).toContain('<td class="sail">90</td><td class="boat"><span></span></td>');
      expect(html).toContain('<th class="startershead" colspan="4">ILCA 7</th>');
      expect(html).not.toContain('starterstable noboat');
      // After the class and boat name, on the same line.
      expect(html).toContain('<td class="sail">6</td><td class="boat"><span><b class="boatclass">Finn</b> <span class="person">Harry Dunne</span></span></td>');
      expect(html).toContain('<b class="boatclass">IDRA 14</b> · Wasp <span class="person">A &amp; B Smith</span>');
      expect(html).toContain('table.starterstable td.boat span.person { font-size: 8pt; color: #6b6b6b; }');
    });

    it('keeps a sheet with names to the pages it takes without them', () => {
      // HYC's Dinghy Frostbite 2026: 51 boats in five starts, one sheet.
      const sizes: [string, number][] = [['ILCA 7', 15], ['ILCA 6', 12], ['ILCA 4', 6], ['Melges 15', 8], ['PY Fleet', 10]];
      const sheet = (named: boolean) =>
        sizes.map(([heading, n], i) => ({
          heading,
          boats: Array.from({ length: n }, (_, j) => ({
            sailNumber: String(i * 1000 + j),
            ...(named ? { person: 'Christopher Fitzgerald-Montgomery' } : {}),
          })),
        }));
      const pagesOf = (html: string) => html.split('<div class="starterspage">').length - 1;
      const plain = renderCompetitorListHtml(chrome, flat(rows), { enabledCompetitorFields: [], multiFleet: true, checklist: sheet(false) });
      const named = renderCompetitorListHtml(chrome, flat(rows), { enabledCompetitorFields: [], multiFleet: true, checklist: sheet(true) });
      expect(pagesOf(named)).toBe(1);
      expect(pagesOf(named)).toBe(pagesOf(plain));
      expect(named.match(/starterslist starters-d\d/)![0]).toBe(plain.match(/starterslist starters-d\d/)![0]);
      // A long name is cut to the row's one line rather than wrapping onto two.
      expect(named).toContain('table.starterstable td.boat > span { display: block; width: 0; min-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }');
    });

    it('heads no table on a series with a single start', () => {
      const html = renderCompetitorListHtml(chrome, flat(rows), {
        enabledCompetitorFields: [],
        multiFleet: false,
        checklist: [{ heading: null, boats: [{ sailNumber: '4' }] }],
      });
      expect(html).toContain('<div class="starterslist starters-d0">');
      expect(html).not.toContain('<th class="startershead"');
    });

    it('leaves the page as it was when there is nothing to list', () => {
      for (const empty of [undefined, [], [{ heading: 'Class 1', boats: [] }]]) {
        const html = renderCompetitorListHtml(chrome, flat(rows), {
          enabledCompetitorFields: [],
          multiFleet: true,
          checklist: empty,
        });
        expect(html).not.toContain('starterslist');
        expect(html).not.toContain('#starters');
      }
    });
  });

  describe('the sign in/out sheet', () => {
    const rows = [row(), row({ sailNumber: '43', names: ['Conor Murphy'] })];
    const signInOut: SignInOutSheet = {
      personHeader: 'Helm',
      showClass: true,
      tables: [
        { heading: 'ILCA 7', rows: [{ sailNumber: '43', boatClass: 'ILCA 7', person: 'Conor Murphy' }] },
        { heading: 'PY Fleet', rows: [{ sailNumber: '38', boatClass: 'IDRA 14', person: 'Alan Carr & Orla Connolly' }] },
      ],
    };
    const render = (sheet: SignInOutSheet = signInOut) =>
      renderCompetitorListHtml(chrome, flat(rows), { enabledCompetitorFields: [], multiFleet: true, signInOut: sheet });

    it('is one table, the column headings once across the top and a heading row per fleet', () => {
      const html = render();
      expect(html).toContain('<div class="signsheet">');
      expect(html.match(/<table class="signtable"/g)).toHaveLength(1);
      expect(html).toContain(
        '<thead>\n<tr><th class="signsail">Sail No</th><th class="signclass">Class</th><th class="signperson">Helm</th><th class="signsig">Signature</th></tr>\n</thead>',
      );
      expect(html.match(/<tbody class="keep">/g)).toHaveLength(2);
      expect(html).toContain('<tr class="signfleet"><th colspan="4">ILCA 7</th></tr>');
      expect(html).toContain('<tr class="signfleet"><th colspan="4">PY Fleet</th></tr>');
      expect(html).toContain(
        '<tr><td class="signsail">38</td><td class="signclass">IDRA 14</td><td class="signperson">Alan Carr &amp; Orla Connolly</td><td class="signsig"></td></tr>',
      );
    });

    it('drops the class column, and heads no fleet, when there is nothing to put there', () => {
      const html = render({
        personHeader: 'Owner',
        showClass: false,
        tables: [{ heading: null, rows: [{ sailNumber: '43', person: 'An Owner' }] }],
      });
      expect(html).not.toContain('<th class="signclass">');
      expect(html).not.toContain('<tr class="signfleet">');
      expect(html).toContain('<th class="signperson">Owner</th>');
      expect(html).toContain('<tr><td class="signsail">43</td><td class="signperson">An Owner</td><td class="signsig"></td></tr>');
    });

    it('lets a long fleet break across pages, and keeps a short one whole', () => {
      const long = Array.from({ length: 13 }, (_, i) => ({ sailNumber: String(i + 1), person: `Helm ${i + 1}` }));
      const html = render({ personHeader: 'Helm', showClass: false, tables: [{ heading: 'PY Fleet', rows: long }] });
      expect(html).toContain('<tbody>\n<tr class="signfleet">');
      expect(html).not.toContain('<tbody class="keep">');
    });

    it('carries a box to tick for out and for in, and a blank for the date', () => {
      const html = render();
      expect(html).toContain('<span class="signtitle">Sign in/out sheet</span>');
      expect(html).toContain('<span class="signfor">Worlds — Dun Laoghaire</span>');
      expect(html).toContain('<span class="signbox">Out</span><span class="signbox">In</span><span class="signdate">Date <i></i></span>');
    });

    it('is a view with its own address, reachable from the footer', () => {
      const html = render();
      expect(html).toContain('<p class="signnav"><a class="signlink" href="#sign-in-out">Sign in/out sheet</a><a class="signback" href="#entries">Back to the entry list</a></p>');
      expect(html).not.toMatch(/<p class="credit[^"]*">(?:(?!<\/p>)[\s\S])*signlink/);
      const script = html.slice(html.indexOf("var pageCss=document.getElementById('signinout-page')"));
      expect(script).toContain("location.hash==='#sign-in-out'");
      expect(script).toContain("document.body.classList.toggle('signinout',on)");
      expect(html).toContain('<style id="signinout-page" media="not all" type="text/css">@page { size: A4 portrait; margin: 8mm; }</style>');
    });

    it('replaces the entry list and page header in its view, on screen as well as paper', () => {
      const html = render();
      expect(html).toContain('.signsheet { display: none; }');
      expect(html).toContain('body.signinout .signsheet { display: block;');
      expect(html).toContain('body.signinout table.headertable');
      expect(html).toContain('body.signinout .tablewrap');
      // Each sheet's view hides the other's link, so the footer offers only
      // the way back.
      expect(html).toContain('body.signinout .startersnav');
      expect(html).toContain('body.starters .signnav');
    });

    it('leaves the page as it was when there is nothing to list', () => {
      for (const empty of [undefined, { personHeader: 'Helm', showClass: false, tables: [{ heading: 'ILCA 7', rows: [] }] }]) {
        const html = renderCompetitorListHtml(chrome, flat(rows), {
          enabledCompetitorFields: [],
          multiFleet: true,
          signInOut: empty,
        });
        expect(html).not.toContain('signsheet');
        expect(html).not.toContain('#sign-in-out');
      }
    });
  });
});

// ---- Named DPI penalties (#424) ----

const chromeForNotes = { series: { name: 'Worlds', venue: 'Dun Laoghaire' } };

describe('the scorer’s note on a page (#511)', () => {
  it('leaves no block on a page when nothing was written', () => {
    expect(renderSeriesHtml(MINIMAL)).not.toContain('class="pagenotes"');
  });

  it('sits above the results, below the page heading', () => {
    const html = renderSeriesHtml({
      ...MINIMAL,
      fleetName: 'Fleet assignments',
      pageNote: 'Assigned from Q1 as posted, before the retirement was applied.',
    });
    const heading = html.indexOf('<h2>Fleet assignments</h2>');
    const note = html.indexOf('class="pagenotes"');
    const table = html.indexOf('<table class="summarytable"');
    expect(heading).toBeGreaterThan(-1);
    expect(note).toBeGreaterThan(heading);
    expect(note).toBeLessThan(table);
    expect(html).toContain('<p>Assigned from Q1 as posted, before the retirement was applied.</p>');
  });

  it('renders the series note first, and both in one block', () => {
    const html = renderSeriesHtml({
      ...MINIMAL,
      seriesNote: 'Corrected 16:40.',
      pageNote: 'See [the originals](https://results.hyc.ie/x).',
    });
    expect(html).toContain('<p class="seriesnote">Corrected 16:40.</p>');
    expect(html).toContain('<a href="https://results.hyc.ie/x" target="_top" rel="noopener">the originals</a>');
    expect(html.match(/class="pagenotes"/g)).toHaveLength(1);
    expect(html.indexOf('Corrected 16:40.')).toBeLessThan(html.indexOf('the originals'));
  });

  it('prints with the results', () => {
    const html = renderSeriesHtml({ ...MINIMAL, seriesNote: 'Corrected 16:40.' });
    // The print stylesheet hides the chrome a printout doesn't want. The note
    // is not on that list, because it is what explains the figures.
    const printBlock = html.slice(html.indexOf('@media print'));
    expect(printBlock.slice(0, printBlock.indexOf('}'))).not.toContain('.pagenotes');
  });

  it('is out of the way in the starters checklist, which is not about results', () => {
    const html = renderCompetitorListHtml(
      { ...chromeForNotes, seriesNote: 'Corrected 16:40.' },
      [{ ratingColumns: [], rows: [{ sailNumber: 'IRL 215', names: ['A Sailor'], fleetNames: ['Red'] }] }],
      {
        enabledCompetitorFields: [],
        multiFleet: false,
        checklist: [{ heading: 'Class 1', boats: [{ sailNumber: 'IRL 215' }] }],
      },
    );
    expect(html).toContain('<div class="pagenotes">');
    expect(html).toContain('body.starters .pagenotes');
  });
});

describe('a scorer-named DPI penalty', () => {
  function withPenalty(label?: string): SeriesResultsData {
    const race = makeRace(1, [['1', 'Alice', 3, null]]);
    race.results[0].penaltyCode = 'DPI';
    race.results[0].penaltyOverride = 2;
    if (label) race.results[0].penaltyLabel = label;
    const standing = makeStanding(1, '1', 'Alice', [{ points: 3 }]);
    standing.raceScores[0].penaltyCode = 'DPI';
    standing.raceScores[0].penaltyOverride = 2;
    if (label) standing.raceScores[0].penaltyLabel = label;
    return {
      series: { name: 'S', venue: '' },
      enabledCompetitorFields: [],
      races: [race],
      standings: [standing],
    };
  }

  it('shows the scorer\'s name in place of the code, keeping the points', () => {
    const html = renderSeriesHtml(withPenalty('TPO'));
    expect(html).toContain('TPO(2pts)');
    expect(html).not.toContain('DPI(2pts)');
  });

  it('explains what the name means beneath the table', () => {
    const html = renderSeriesHtml(withPenalty('TPO'));
    expect(html).toContain('TPO: discretionary points penalty (DPI), the points as shown.');
  });

  it('falls back to DPI when the scorer named nothing, with no legend', () => {
    const html = renderSeriesHtml(withPenalty());
    expect(html).toContain('DPI(2pts)');
    expect(html).not.toContain('discretionary points penalty (DPI)');
  });

  it('escapes a label rather than letting it reach the page as markup', () => {
    const html = renderSeriesHtml(withPenalty('<b>x'));
    expect(html).not.toContain('<b>x');
    expect(html).toContain('&lt;b&gt;x');
  });
});

// ---- elapsed and corrected time columns ----

describe('handicap time columns', () => {
  const series = { name: 'Test', venue: 'HYC' };
  const races = [{ id: 'r1', raceNumber: 1, date: '2025-06-01' }];
  const competitorsById = new Map([
    ['c1', { id: 'c1', sailNumber: '42', names: ['Alice'], ircTcc: 1.0 }],
    ['c2', { id: 'c2', sailNumber: '99', names: ['Bob'], ircTcc: 0.9 }],
  ]);
  const standings = [
    {
      rank: 1,
      competitor: { id: 'c1', sailNumber: '42', names: ['Alice'] },
      racePoints: [1], raceCodes: [null] as (ResultCode | null)[],
      totalPoints: 1, netPoints: 1, raceDiscards: [false],
    },
    {
      rank: 2,
      competitor: { id: 'c2', sailNumber: '99', names: ['Bob'] },
      racePoints: [2], raceCodes: [null] as (ResultCode | null)[],
      totalPoints: 2, netPoints: 2, raceDiscards: [false],
    },
  ];
  const now = new Date(2025, 5, 14, 19, 0);

  function html(rows: Array<[string, { elapsedSecs: number; tcfApplied: number }]>) {
    const scores = new Map([
      ['r1', new Map(rows.map(([id, row], i) => [id, {
        points: i + 1, place: i + 1, rank: i + 1, resultCode: null as ResultCode | null,
        finishTime: null, elapsedSecs: row.elapsedSecs, tcfApplied: row.tcfApplied,
      }]))],
    ]);
    return renderSeriesHtml(assembleSeriesResultsData(
      series, races, standings, scores, competitorsById, [], now, undefined,
      {
        scoringSystem: 'irc',
        raceStarts: [{ raceId: 'r1', fleetIds: ['f1'], startTime: '14:00:00' }],
        fleetId: 'f1',
      },
    ));
  }

  it('prints whole seconds for a race timed off a clock', () => {
    const out = html([
      ['c1', { elapsedSecs: 2751, tcfApplied: 1.0 }],
      ['c2', { elapsedSecs: 3057, tcfApplied: 0.9 }],
    ]);
    // Elapsed 45:51 and 50:57; both correct to 45:51, which is the tie the
    // second is entitled to when the second is all that was recorded.
    expect(out).toContain('>45:51</td>');
    expect(out).toContain('>50:57</td>');
    expect(out).not.toContain('45:51.');
  });

  it('prints the fraction for a race timed to the millisecond', () => {
    const out = html([
      ['c1', { elapsedSecs: 2751.31, tcfApplied: 1.0 }],
      ['c2', { elapsedSecs: 3056.4, tcfApplied: 0.9 }],
    ]);
    // Elapsed as recorded, and the corrected times the half-second between
    // the two boats survives into: 2751.31 against 2750.76.
    expect(out).toContain('>45:51.31</td>');
    expect(out).toContain('>50:56.4</td>');
    expect(out).toContain('>45:50.76</td>');
  });
});

// ---- track-data columns on the ordinary race tables ----

describe('track-data columns', () => {
  const series = { name: 'Test', venue: 'HYC' };
  const races = [{ id: 'r1', raceNumber: 1, date: '2025-06-01' }];
  const competitorsById = new Map([
    ['c1', { id: 'c1', sailNumber: '42', names: ['Alice'] }],
    ['c2', { id: 'c2', sailNumber: '99', names: ['Bob'] }],
  ]);
  const standings = [
    {
      rank: 1,
      competitor: { id: 'c1', sailNumber: '42', names: ['Alice'] },
      racePoints: [1],
      raceCodes: [null] as (ResultCode | null)[],
      totalPoints: 1,
      netPoints: 1,
      raceDiscards: [false],
    },
    {
      rank: 2,
      competitor: { id: 'c2', sailNumber: '99', names: ['Bob'] },
      racePoints: [2],
      raceCodes: [null] as (ResultCode | null)[],
      totalPoints: 2,
      netPoints: 2,
      raceDiscards: [false],
    },
  ];
  const trackData = { dtlAtStartM: 8.45, distanceKm: 2.73, maxSpeedKts: 14.6 };
  const scores = new Map([
    ['r1', new Map([
      ['c1', { points: 1, place: 1, rank: 1, resultCode: null as ResultCode | null, finishTime: '11:45:20', elapsedSecs: 3600, trackData }],
      ['c2', { points: 2, place: 2, rank: 2, resultCode: null as ResultCode | null, finishTime: '11:46:20', elapsedSecs: null, trackData: null }],
    ])],
  ]);
  const now = new Date(2025, 5, 14, 19, 0);

  it('renders the columns for a scratch fleet when the assembler attaches the data', () => {
    const data = assembleSeriesResultsData(series, races, standings, scores, competitorsById, ['club'], now, undefined, {
      showTrackData: true,
    });
    const html = renderSeriesHtml(data);
    for (const header of ['Finish time', 'Elapsed', 'Distance (km)', 'Avg speed (kn)', 'Max speed (kn)', 'DTL (m)']) {
      expect(html).toContain(`>${header}</th>`);
    }
    // Values as stored; the average is derived — 2.73 km in an hour is 1.47 kn
    // — and the boat without data gets empty cells, not a dropped column.
    expect(html).toContain('>11:45:20</td>');
    expect(html).toContain('>1:00:00</td>');
    expect(html).toContain('>2.73</td>');
    expect(html).toContain('>1.47</td>');
    expect(html).toContain('>8.45</td>');
  });

  it('withholds the times of the boat the device measured, and publishes the other', () => {
    const data = assembleSeriesResultsData(series, races, standings, scores, competitorsById, ['club'], now);
    const html = renderSeriesHtml(data);
    // Nothing RaceSense recorded reaches the page.
    expect(html).not.toContain('>DTL (m)</th>');
    expect(html).not.toContain('>Distance (km)</th>');
    expect(html).not.toContain('11:45:20');
    // Bob was hand-timed, so his crossing is published — the column carries
    // the boats it may and blanks the rest.
    expect(html).toContain('>Finish time</th>');
    expect(html).toContain('>11:46:20</td>');
  });

  it('renders no time column at all when no boat has a time to publish', () => {
    const untimed = new Map([
      ['r1', new Map([
        ['c1', { points: 1, place: 1, rank: 1, resultCode: null as ResultCode | null, finishTime: '11:45:20', elapsedSecs: 3600, trackData }],
      ])],
    ]);
    const data = assembleSeriesResultsData(series, races, standings, untimed, competitorsById, ['club'], now);
    const html = renderSeriesHtml(data);
    expect(html).not.toContain('>Finish time</th>');
    expect(html).not.toContain('>Elapsed</th>');
  });

  it('works a scratch fleet\u2019s elapsed times out from its gun', () => {
    const data = assembleSeriesResultsData(series, races, standings, scores, competitorsById, ['club'], now, undefined, {
      raceStarts: [{ raceId: 'r1', fleetIds: ['f1'], startTime: '11:00:00' }],
      fleetId: 'f1',
    });
    const html = renderSeriesHtml(data);
    // Bob crossed at 11:46:20 off an 11:00:00 gun. Alice is withheld with the
    // rest of her device's record.
    expect(html).toContain('>46:20</td>');
    expect(html).not.toContain('>45:20</td>');
  });

  it('drops a column no boat has, keeping the rest', () => {
    const partial = new Map([
      ['r1', new Map([
        ['c1', { points: 1, place: 1, rank: 1, resultCode: null as ResultCode | null, finishTime: null, elapsedSecs: 3600, trackData: { distanceKm: 2.73 } }],
        ['c2', { points: 2, place: 2, rank: 2, resultCode: null as ResultCode | null, finishTime: null, elapsedSecs: null, trackData: null }],
      ])],
    ]);
    const data = assembleSeriesResultsData(series, races, standings, partial, competitorsById, ['club'], now, undefined, {
      showTrackData: true,
    });
    const html = renderSeriesHtml(data);
    expect(html).not.toContain('>Finish time</th>');
    expect(html).not.toContain('>Max speed (kn)</th>');
    expect(html).not.toContain('>DTL (m)</th>');
    expect(html).toContain('>Elapsed</th>');
    expect(html).toContain('>Distance (km)</th>');
    expect(html).toContain('>Avg speed (kn)</th>');
  });
});

// ---- Time behind the winner ----

describe('renderSeriesHtml Delta column', () => {
  function handicapRow(
    sail: string, rank: number | null, ctSecs: number | undefined,
    extra: Partial<RaceData['results'][number]> = {},
  ): RaceData['results'][number] {
    return {
      rank, sailNumber: sail, helm: [`Helm ${sail}`],
      place: rank, points: rank ?? 6, resultCode: null, penaltyCode: null, penaltyOverride: null,
      tcc: 1.0,
      ...(ctSecs != null ? { elapsedTimeSecs: ctSecs, correctedTimeSecs: ctSecs } : {}),
      ...extra,
    };
  }

  function fixture(results: RaceData['results']): SeriesResultsData {
    return {
      series: { name: 'IRC Series', venue: 'HYC' },
      enabledCompetitorFields: [],
      races: [{ raceNumber: 1, date: '2026-09-01', label: 'R1', anchorId: 'r1', results }],
      standings: results.map((r, i) => makeStanding(i + 1, r.sailNumber, r.helm[0], [{ points: r.points }])),
    };
  }

  /** The CT and Delta cells of the row for `sail`, in order. */
  function ctAndDelta(html: string, sail: string): [string, string] {
    const row = html.split('<tr').find((r) => r.includes('racerow') && r.includes(`<td>${sail}</td>`))!;
    const cells = [...row.matchAll(/<td class="mono">([^<]*)<\/td>/g)].map((m) => m[1]);
    // Finish, ET, rating, CT, Delta
    return [cells[3], cells[4]];
  }

  it('heads a column after CT and measures each finisher from the winner', () => {
    const html = renderSeriesHtml(fixture([
      handicapRow('1', 1, 3500),
      handicapRow('2', 2, 3700),
      handicapRow('3', 3, 3712.5),
      handicapRow('4', 3, 3712.5),
      handicapRow('5', 5, 7300),
    ]));
    expect(html).toContain('<th>CT</th>\n<th title="Corrected time behind the winner">Delta</th>');
    expect(html).toContain('<col class="ct" />\n<col class="delta" />');
    expect(ctAndDelta(html, '1')).toEqual(['58:20', '0:00:00']);
    expect(ctAndDelta(html, '2')).toEqual(['1:01:40', '0:03:20']);
    // Equal corrected times show equal gaps.
    expect(ctAndDelta(html, '3')).toEqual(['1:01:52.5', '0:03:32.5']);
    expect(ctAndDelta(html, '4')).toEqual(['1:01:52.5', '0:03:32.5']);
    expect(ctAndDelta(html, '5')).toEqual(['2:01:40', '1:03:20']);
  });

  it('leaves a coded boat blank, even one whose recorded finish gives it a CT', () => {
    const html = renderSeriesHtml(fixture([
      handicapRow('1', 1, 3500),
      // Disqualified after crossing ahead of the winner on corrected time:
      // out of the ranking, so it neither sets the mark nor gets a gap.
      handicapRow('2', null, 3400, { resultCode: 'DSQ' }),
      handicapRow('3', null, undefined, { resultCode: 'DNF' }),
    ]));
    expect(ctAndDelta(html, '1')).toEqual(['58:20', '0:00:00']);
    expect(ctAndDelta(html, '2')).toEqual(['56:40', '']);
    expect(ctAndDelta(html, '3')).toEqual(['', '']);
  });

  it('sorts by a gap timed to a fraction of a second', () => {
    const html = renderSeriesHtml(fixture([
      handicapRow('1', 1, 3500),
      handicapRow('2', 2, 3712.5),
      handicapRow('3', 3, 3600.25),
    ]));
    document.body.innerHTML = html.slice(html.indexOf('<body'), html.indexOf('</body>'));
    const script = [...document.querySelectorAll('script')].find((s) => s.textContent?.includes('function keyOf'))!;
    new Function(script.textContent!)();
    const table = document.querySelector('table.racetable')!;
    const deltaHead = [...table.querySelectorAll('th')].find((th) => th.textContent === 'Delta')!;
    deltaHead.click();
    const sails = [...table.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[1].textContent);
    expect(sails).toEqual(['1', '3', '2']);
  });

  it('adds no column to a table without corrected times', () => {
    const html = renderSeriesHtml(fixture([
      { ...handicapRow('1', 1, undefined), tcc: undefined },
      { ...handicapRow('2', 2, undefined), tcc: undefined },
    ]));
    expect(html).not.toContain('>Delta</th>');
  });
});

describe('formatTimeBehind', () => {
  it('always shows hours', () => {
    expect(formatTimeBehind(0)).toBe('0:00:00');
    expect(formatTimeBehind(192)).toBe('0:03:12');
    expect(formatTimeBehind(3792)).toBe('1:03:12');
  });

  it('keeps a fraction to the millisecond without float noise', () => {
    expect(formatTimeBehind(3712.5 - 3500)).toBe('0:03:32.5');
    expect(formatTimeBehind(0.1 + 0.2)).toBe('0:00:00.3');
    expect(formatTimeBehind(12.3456)).toBe('0:00:12.346');
  });
});
