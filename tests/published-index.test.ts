import { describe, it, expect } from 'vitest';

import {
  renderWorkspaceIndexHtml,
  renderSeriesIndexHtml,
} from '@/lib/published-index';

// Pure renderers for the public listing pages (ADR-008 Phase 9/10, #162). The
// route wiring + freshness are covered by e2e/publishing.spec.ts.

describe('renderWorkspaceIndexHtml', () => {
  const items = [
    { slug: 'autumn-26', title: 'HYC Autumn League 2026', publishedAt: Date.UTC(2026, 4, 20), fleetCount: 3 },
    { slug: 'spring-26', title: 'Spring Series', publishedAt: Date.UTC(2026, 2, 1), fleetCount: 1 },
  ];

  it('lists each publication with a link to its series index', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'Howth Yacht Club', items);
    expect(html).toContain('href="/p/hyc/autumn-26"');
    expect(html).toContain('HYC Autumn League 2026');
    expect(html).toContain('href="/p/hyc/spring-26"');
    expect(html).toContain('Howth Yacht Club');
  });

  it('links each event\'s pages directly from its row (ADR-011)', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'HYC', [
      {
        slug: 'autumn-26',
        title: 'Autumn League',
        publishedAt: 2,
        fleetCount: 2,
        contributors: [
          {
            title: 'Autumn League',
            pages: [
              { fleetName: 'IRC', subPath: 'irc' },
              { fleetName: 'Cruiser', subPath: 'cruiser' },
            ],
          },
        ],
      },
      { slug: 'spring-26', title: 'Spring League', publishedAt: 1, fleetCount: 1 },
    ]);
    expect(html).toContain(
      '<span class="pages"><a href="/p/hyc/autumn-26/irc">IRC</a> &middot; <a href="/p/hyc/autumn-26/cruiser">Cruiser</a></span>',
    );
  });

  it('preserves the caller-supplied order', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'HYC', items);
    expect(html.indexOf('autumn-26')).toBeLessThan(html.indexOf('spring-26'));
  });

  it('links to the competitor index only when asked', () => {
    const off = renderWorkspaceIndexHtml('hyc', 'HYC', items);
    expect(off).not.toContain('/p/hyc/competitors');
    const on = renderWorkspaceIndexHtml('hyc', 'HYC', items, '', {
      competitorsLink: true,
    });
    expect(on).toContain('href="/p/hyc/competitors"');
    expect(on).toContain('Browse competitors');
  });

  it('shows the workspace logo in the hero when given, on a white chip', () => {
    const html = renderWorkspaceIndexHtml(
      'hyc',
      'HYC',
      items,
      'https://logos.sailscoring.ie/hyc.png',
    );
    expect(html).toContain('class="wslogo"');
    expect(html).toContain('src="https://logos.sailscoring.ie/hyc.png"');
  });

  it('omits the logo chip when the workspace has no logo', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'HYC', items);
    expect(html).not.toContain('class="wslogo"');
  });

  it('renders an empty-state message when nothing is published', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'HYC', []);
    expect(html).toContain('No published results yet');
    expect(html).not.toContain('<ul');
  });

  it('escapes titles and workspace names', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'A & B <Club>', [
      { slug: 's', title: 'Race <1> & "2"', publishedAt: Date.UTC(2026, 0, 1), fleetCount: 1 },
    ]);
    expect(html).toContain('Race &lt;1&gt; &amp; &quot;2&quot;');
    expect(html).toContain('A &amp; B &lt;Club&gt;');
    expect(html).not.toMatch(/<Club>/);
  });

  it('carries the Sail Scoring footer', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'HYC', items);
    expect(html).toContain('sailscoring.ie');
  });
});

describe('renderWorkspaceIndexHtml quick-jump picker (#320)', () => {
  const twoSeries = [
    {
      slug: 'tue-1',
      title: 'Tuesday Series 1',
      publishedAt: Date.UTC(2026, 4, 20),
      fleetCount: 2,
      categoryName: 'Tuesday',
      categoryOrder: 0,
      year: 2026,
      season: '2026',
      contributors: [
        {
          title: 'Tuesday Series 1',
          year: 2026,
          categoryName: 'Tuesday',
          pages: [
            { fleetName: 'Squibs', subPath: 'squibs' },
            { fleetName: 'Puppeteers', subPath: 'puppeteers' },
          ],
        },
      ],
    },
    {
      slug: 'wed-1',
      title: 'Wednesday Series 1',
      publishedAt: Date.UTC(2026, 4, 21),
      fleetCount: 1,
      categoryName: 'Wednesday',
      categoryOrder: 1,
      year: 2025,
      season: '2025',
      contributors: [
        {
          title: 'Wednesday Series 1',
          year: 2025,
          categoryName: 'Wednesday',
          pages: [{ fleetName: 'Default', subPath: 'standings' }],
        },
      ],
    },
  ];

  it('renders the hidden picker controls and behaviour script for two or more events', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'HYC', twoSeries);
    expect(html).toContain('<div class="picker" hidden>');
    expect(html).toContain('id="picker-series"');
    // No page select: the selects only filter, the rows carry the links.
    expect(html).not.toContain('id="picker-fleet"');
    expect(html).toContain('id="picker-data"');
    // Rows carry the event key the script filters on; sections are wrapped so
    // an emptied one can hide, heading and all.
    expect(html).toContain('data-event="tue-1"');
    expect(html).toContain('<section class="lgroup">');
  });

  it('renders no picker for a single publication', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'HYC', [twoSeries[0]]);
    expect(html).not.toContain('class="picker"');
    expect(html).not.toContain('id="picker-data"');
  });

  it('links each event\'s pages inline in its row', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'HYC', twoSeries);
    expect(html).toContain('<a href="/p/hyc/tue-1/squibs">Squibs</a>');
    // A single-page publication's lone page reads as "Standings".
    expect(html).toContain('<a href="/p/hyc/wed-1/standings">Standings</a>');
  });

  it('renders the season and category selects only when the dimension has two values', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'HYC', twoSeries);
    expect(html).toContain('id="picker-year"');
    expect(html).toContain('<option value="2026">2026</option>');
    expect(html).toContain('id="picker-cat"');
    expect(html).toContain('<option value="Tuesday">Tuesday</option>');

    const sameSeasonAndCat = renderWorkspaceIndexHtml('hyc', 'HYC', [
      { ...twoSeries[0] },
      {
        ...twoSeries[1],
        year: 2026,
        season: '2026',
        categoryName: 'Tuesday',
        contributors: [
          { ...twoSeries[1].contributors[0], year: 2026, categoryName: 'Tuesday' },
        ],
      },
    ]);
    expect(sameSeasonAndCat).not.toContain('id="picker-year"');
    expect(sameSeasonAndCat).not.toContain('id="picker-cat"');
    expect(sameSeasonAndCat).toContain('id="picker-series"');
  });

  it('escapes < in the embedded JSON so titles cannot close the script tag', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'HYC', [
      { ...twoSeries[0], title: 'Race </script><b>' },
      twoSeries[1],
    ]);
    expect(html).not.toContain('</script><b>');
    expect(html).toContain('\\u003c/script>');
  });

  it('explodes a season slug into event rows (archive year buckets, ADR-011)', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'HYC', [
      {
        slug: '2025',
        title: '2025',
        publishedAt: Date.UTC(2025, 9, 1),
        fleetCount: 4,
        categoryName: '2025',
        categoryOrder: 0,
        year: 2025,
        season: '2025',
        contributors: [
          {
            title: 'Tuesday Series 1 2025',
            year: 2025,
            categoryName: '2025',
            pages: [
              { fleetName: 'Squibs', subPath: 'tuesday-series-1/squibs' },
              { fleetName: 'Puppeteers', subPath: 'tuesday-series-1/puppeteers' },
            ],
          },
          {
            title: 'Wednesday Series 1 2025',
            year: 2025,
            categoryName: '2025',
            pages: [
              { fleetName: 'Class 1', subPath: 'wednesday-series-1/class-1' },
              { fleetName: 'Class 2', subPath: 'wednesday-series-1/class-2' },
            ],
          },
        ],
      },
    ]);
    // The season's slug never renders as a card of its own: each interior
    // folder is an event row, with its pages linked directly.
    expect(html).toContain('data-event="2025/tuesday-series-1"');
    expect(html).toContain('<a class="evt" href="/p/hyc/2025/tuesday-series-1">Tuesday Series 1</a>');
    expect(html).toContain('<a href="/p/hyc/2025/tuesday-series-1/puppeteers">Puppeteers</a>');
    expect(html).toContain('<a class="evt" href="/p/hyc/2025/wednesday-series-1">Wednesday Series 1</a>');
    // Two events justify the picker even with one listing slug.
    expect(html).toContain('id="picker-data"');
    expect(html).toContain('"label":"Tuesday Series 1"');
  });

  it('names a root-page event row by its series, not its page', () => {
    const html = renderWorkspaceIndexHtml('m15', 'M15', [
      {
        slug: '2026',
        title: '2026',
        publishedAt: Date.UTC(2026, 8, 1),
        fleetCount: 3,
        season: '2026',
        contributors: [
          {
            title: 'Melges 15 Irish National Championships 2026',
            pages: [{ fleetName: 'Overall', subPath: 'nationals' }],
          },
          {
            title: 'Junior Champions Cup 2026',
            pages: [{ fleetName: 'Standings', subPath: 'junior-champions-cup' }],
          },
          {
            title: 'Westerns 2026',
            pages: [
              { fleetName: 'Gold', subPath: 'westerns-gold' },
              { fleetName: 'Silver', subPath: 'westerns-silver' },
            ],
          },
        ],
      },
    ]);
    expect(html).toContain(
      '<a class="evt" href="/p/m15/2026/nationals">Melges 15 Irish National Championships 2026</a>',
    );
    expect(html).toContain(
      '<a class="evt" href="/p/m15/2026/junior-champions-cup">Junior Champions Cup 2026</a>',
    );
    expect(html).toContain(
      '<a class="evt" href="/p/m15/2026/westerns-gold">Westerns 2026 — Gold</a>',
    );
    expect(html).not.toContain('>Overall</a>');
  });

  it('collapses prior seasons and excludes season-echo categories from the picker', () => {
    const html = renderWorkspaceIndexHtml('hyc', 'HYC', [
      twoSeries[0],
      {
        ...twoSeries[1],
        // The archive filing hack: category named after the season.
        categoryName: '2025',
        contributors: [
          { ...twoSeries[1].contributors[0], categoryName: '2025' },
        ],
      },
    ]);
    expect(html).toContain('<details class="season"><summary>2025</summary>');
    // The season select still offers both seasons, but the season-echo
    // category leaves only one real category → no category select.
    expect(html).toContain('id="picker-year"');
    expect(html).not.toContain('id="picker-cat"');
  });
});

describe('renderSeriesIndexHtml', () => {
  it('renders a single-fleet publication as a one-item "Standings" listing', () => {
    const html = renderSeriesIndexHtml('hyc', 'Howth Yacht Club', 'spring-26', 'Spring Series', [
      { seriesName: 'Spring Series', pages: [{ fleetName: 'Cruisers', subPath: 'standings' }] },
    ]);
    expect(html).toContain('href="/p/hyc/spring-26/standings"');
    expect(html).toContain('>Standings<');
    // The bare fleet name is not used as the link label for a single fleet.
    expect(html).not.toContain('>Cruisers<');
    expect(html).toContain('Spring Series');
  });

  it('shows the workspace logo in the hero when given', () => {
    const html = renderSeriesIndexHtml(
      'hyc',
      'HYC',
      'spring-26',
      'Spring Series',
      [{ seriesName: 'Spring Series', pages: [{ fleetName: 'Cruisers', subPath: 'standings' }] }],
      '/logos/abc',
    );
    expect(html).toContain('class="wslogo"');
    expect(html).toContain('src="/logos/abc"');
  });

  it('links back up to the workspace index above the listing', () => {
    const html = renderSeriesIndexHtml('hyc', 'Howth Yacht Club', 'spring-26', 'Spring Series', [
      { seriesName: 'Spring Series', pages: [{ fleetName: 'Cruisers', subPath: 'standings' }] },
    ]);
    expect(html).toContain('href="/p/hyc"');
    expect(html).toContain('Howth Yacht Club &mdash; published results');
    // The back-link sits above the listing content.
    expect(html.indexOf('href="/p/hyc"')).toBeLessThan(html.indexOf('<ul'));
  });

  it('lists each named fleet for a multi-fleet publication', () => {
    const html = renderSeriesIndexHtml('hyc', 'HYC', 'autumn-26', 'HYC Autumn League 2026', [
      {
        seriesName: 'HYC Autumn League 2026',
        pages: [
          { fleetName: 'IRC One', subPath: 'irc-one' },
          { fleetName: 'Echo', subPath: 'echo' },
        ],
      },
    ]);
    expect(html).toContain('href="/p/hyc/autumn-26/irc-one"');
    expect(html).toContain('>IRC One<');
    expect(html).toContain('href="/p/hyc/autumn-26/echo"');
    expect(html).toContain('>Echo<');
    // A single contributor is flat — no per-series sub-heading.
    expect(html).not.toContain('<h2');
  });

  it('sub-heads each contributing series when a slug is shared', () => {
    const html = renderSeriesIndexHtml('hyc', 'HYC', '2026-lambay-races', '2026 Lambay Races', [
      {
        seriesName: 'Lambay Races Cruisers',
        pages: [
          { fleetName: 'Cruisers 1', subPath: 'cruisers-1' },
          { fleetName: 'Cruisers 2', subPath: 'cruisers-2' },
        ],
      },
      {
        seriesName: 'Lambay Races One Designs',
        pages: [{ fleetName: 'Squibs', subPath: 'squibs' }],
      },
    ]);
    expect(html).toContain('<h1>2026 Lambay Races</h1>');
    expect(html).toContain('>Lambay Races Cruisers<');
    expect(html).toContain('>Lambay Races One Designs<');
    expect(html).toContain('href="/p/hyc/2026-lambay-races/cruisers-1"');
    expect(html).toContain('href="/p/hyc/2026-lambay-races/squibs"');
    // The Cruisers heading sorts before its own fleets and before One Designs.
    // The head names the series too, in the page's description.
    const body = html.slice(html.indexOf('<body>'));
    expect(body.indexOf('Lambay Races Cruisers')).toBeLessThan(
      body.indexOf('cruisers-1'),
    );
    expect(body.indexOf('cruisers-2')).toBeLessThan(
      body.indexOf('Lambay Races One Designs'),
    );
  });

  it('links a sub-series block heading to its folder index (ADR-011)', () => {
    const html = renderSeriesIndexHtml('hyc', 'HYC', 'club-26', 'Club Series 2026', [
      {
        seriesName: 'Club Series 2026',
        pages: [
          { fleetName: 'Squibs', subSeriesName: 'Spring', subPath: 'spring/squibs' },
          { fleetName: 'Puppeteers', subSeriesName: 'Spring', subPath: 'spring/puppeteers' },
        ],
      },
    ]);
    expect(html).toContain(
      '<h3 class="subseries"><a href="/p/hyc/club-26/spring">Spring</a></h3>',
    );
  });

  it('escapes the title, fleet labels and slug', () => {
    const html = renderSeriesIndexHtml('hyc', 'Club & Co <X>', 'x', 'Title <&>', [
      {
        seriesName: 'S',
        pages: [
          { fleetName: 'A & B', subPath: 'a-b' },
          { fleetName: 'C', subPath: 'c' },
        ],
      },
    ]);
    expect(html).toContain('Title &lt;&amp;&gt;');
    expect(html).toContain('A &amp; B');
    // The back-link's workspace name is escaped too.
    expect(html).toContain('Club &amp; Co &lt;X&gt;');
    expect(html).not.toMatch(/<X>/);
  });
});
