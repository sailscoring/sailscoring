import { describe, it, expect } from 'vitest';

import type { CareerArc, CareerArcEntry } from '@/lib/career-arc';
import { renderCareerArcHtml } from '@/lib/career-arc-render';

function arcEntry(over: Partial<CareerArcEntry>): CareerArcEntry {
  return {
    competitorId: 'c',
    seriesId: 's',
    seriesName: 'IODAI Leinsters 2018',
    venue: '',
    startDate: '2018-05-01',
    year: 2018,
    sailNumber: 'IRL1200',
    club: '',
    age: null,
    role: 'primary',
    sailedWith: '',
    asPublished: false,
    rank: null,
    fleetSize: null,
    fleetName: null,
    publishedPath: null,
    ...over,
  };
}

function arc(entries: CareerArcEntry[]): CareerArc {
  return {
    rankingEntries: [],
    id: 'id',
    slug: 'aoife-murphy-ab12',
    label: 'Aoife Murphy',
    sailNumber: 'IRL1200',
    club: 'RCYC',
    nationality: null,
    managedBy: 'app',
    reviewedAt: null,
    firstYear: entries[0]?.year ?? null,
    lastYear: entries[entries.length - 1]?.year ?? null,
    entries,
  };
}

describe('renderCareerArcHtml deep-links', () => {
  it('links a published entry to its results page', () => {
    const html = renderCareerArcHtml(
      'iodai',
      'IODAI',
      arc([arcEntry({ publishedPath: 'leinsters-2018' })]),
    );
    expect(html).toContain(
      '<a href="/p/iodai/leinsters-2018">IODAI Leinsters 2018</a>',
    );
  });

  it('leaves an unpublished entry as plain text', () => {
    const html = renderCareerArcHtml(
      'iodai',
      'IODAI',
      arc([arcEntry({ seriesName: 'IODAI Munsters 2019', publishedPath: null })]),
    );
    expect(html).toContain('IODAI Munsters 2019');
    // No anchor wrapping the event name.
    expect(html).not.toContain('>IODAI Munsters 2019</a>');
  });

  it('backlinks to the competitor index, not the workspace listing', () => {
    const html = renderCareerArcHtml('iodai', 'IODAI', arc([arcEntry({})]));
    expect(html).toContain('href="/p/iodai/competitors"');
  });

  it('is kept out of search: it gathers one person across years', () => {
    expect(renderCareerArcHtml('iodai', 'IODAI', arc([arcEntry({})]))).toContain(
      '<meta name="robots" content="noindex">',
    );
    expect(renderCareerArcHtml('iodai', 'IODAI', arc([]))).toContain(
      '<meta name="robots" content="noindex">',
    );
  });

  it('renders season-ranking achievements, including for a ranking-only sailor', () => {
    const rankingOnly: CareerArc = {
      ...arc([]),
      rankingEntries: [
        {
          rankingId: 'r1',
          name: 'IODAI National Ranking 2006',
          slug: 'national-ranking-2006',
          season: 2006,
          fleetLabel: null,
          rank: 12,
          rankLabel: '12th',
          rankedCount: 51,
        },
      ],
    };
    const html = renderCareerArcHtml('iodai', 'IODAI', rankingOnly);
    expect(html).toContain('Ranked 12th of 51');
    expect(html).toContain('href="/p/iodai/ranking/national-ranking-2006"');
    expect(html).not.toContain('No series recorded yet');
  });

  it("interleaves each season's ranking after that year's series entries", () => {
    const combined: CareerArc = {
      ...arc([
        arcEntry({ seriesName: 'Leinsters 2018', year: 2018 }),
        arcEntry({ seriesName: 'Nationals 2018', year: 2018 }),
        arcEntry({ seriesName: 'Leinsters 2019', year: 2019 }),
      ]),
      rankingEntries: [
        {
          rankingId: 'r18',
          name: 'National Ranking 2018',
          slug: 'national-ranking-2018',
          season: 2018,
          fleetLabel: null,
          rank: 4,
          rankLabel: '4th',
          rankedCount: 60,
        },
      ],
    };
    const html = renderCareerArcHtml('iodai', 'IODAI', combined);
    const order = [
      html.indexOf('Leinsters 2018'),
      html.indexOf('Nationals 2018'),
      html.indexOf('National Ranking 2018'),
      html.indexOf('Leinsters 2019'),
    ];
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe('crewing appearances (#348)', () => {
  it('marks a crewing entry and says whose boat it was', () => {
    const html = renderCareerArcHtml('ksc', 'Killaloe SC', arc([
      arcEntry({
        seriesName: 'Autumn Series 2024',
        year: 2024,
        role: 'crew',
        sailedWith: 'Frank Larkin',
        rank: 3,
        fleetSize: 12,
      }),
    ]));
    expect(html).toContain('Crew');
    expect(html).toContain('with Frank Larkin');
  });

  it('leaves a helming entry unmarked', () => {
    const html = renderCareerArcHtml('ksc', 'Killaloe SC', arc([
      arcEntry({
        seriesName: 'Autumn Series 2024',
        year: 2024,
        // A primary entry carries no crewmate even if the field is populated.
        sailedWith: 'Frank Larkin',
      }),
    ]));
    expect(html).not.toContain('<span class="crew">');
    expect(html).not.toContain('Frank Larkin');
  });

  it('escapes a crewmate name and keeps the separator intact', () => {
    const html = renderCareerArcHtml('ksc', 'Killaloe SC', arc([
      arcEntry({
        venue: 'Lough Derg',
        role: 'crew',
        sailedWith: 'Ann <b>Ryan</b>',
      }),
    ]));
    expect(html).toContain('Lough Derg &middot; with Ann &lt;b&gt;Ryan&lt;/b&gt;');
    expect(html).not.toContain('<b>Ryan</b>');
  });
});
