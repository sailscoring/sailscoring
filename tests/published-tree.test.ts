import { describe, it, expect } from 'vitest';

import {
  buildTreeNav,
  folderSegmentOf,
  injectAfterBodyTag,
  injectBeforeBodyEnd,
  injectBeforeHeadEnd,
  leafLabel,
  pagesInFolder,
  publicationPath,
  renderFolderIndexHtml,
  renderSeasonIndexHtml,
  renderTreeNav,
  rootPages,
  eventFolderOf,
  sharedFolderSegment,
  slugFolders,
  type TreePage,
} from '@/lib/published-tree';

// The publication tree (ADR-011): folders derived from the (slug, subPath)
// data publications already carry, and the navigation cascade rendered from
// them. Route wiring is covered by e2e/publishing.spec.ts.

// The archive shape: a year slug shared by several series, each publishing
// event/class pages beneath it.
const archivePages: TreePage[] = [
  { fleetName: 'Class 1 IRC', subPath: 'autumn-league/class-1-irc', ownerName: 'Autumn League 2025' },
  { fleetName: 'Class 2 IRC', subPath: 'autumn-league/class-2-irc', ownerName: 'Autumn League 2025' },
  { fleetName: 'Optimist', subPath: 'dinghy-regatta/optimist', ownerName: 'Dinghy Regatta 2025' },
];

// A live sub-series publication: block pages carry their sub-series name.
const blockPages: TreePage[] = [
  { fleetName: 'Squibs', subSeriesName: 'Spring', subPath: 'spring/squibs', ownerName: 'Club Series' },
  { fleetName: 'Puppeteers', subSeriesName: 'Spring', subPath: 'spring/puppeteers', ownerName: 'Club Series' },
  { fleetName: 'Squibs', subSeriesName: 'Summer', subPath: 'summer/squibs', ownerName: 'Club Series' },
];

describe('tree derivation', () => {
  it('splits folder segments from sub-paths', () => {
    expect(folderSegmentOf('autumn-league/class-1')).toBe('autumn-league');
    expect(folderSegmentOf('standings')).toBeNull();
  });

  it('derives folders in first-appearance order, humanising archive segments', () => {
    expect(slugFolders(archivePages)).toEqual([
      { segment: 'autumn-league', label: 'Autumn League' },
      { segment: 'dinghy-regatta', label: 'Dinghy Regatta' },
    ]);
  });

  it('labels a folder by its block name when the pages agree on one', () => {
    expect(slugFolders(blockPages)).toEqual([
      { segment: 'spring', label: 'Spring' },
      { segment: 'summer', label: 'Summer' },
    ]);
  });

  it('finds the one folder a publication lives in, for the breadcrumb', () => {
    expect(
      sharedFolderSegment(['ilca-masters/ilca-7', 'ilca-masters/ilca-6']),
    ).toBe('ilca-masters');
    // Block series span folders; single-page publications may sit at root.
    expect(sharedFolderSegment(['winter/standings', 'spring/standings'])).toBeNull();
    expect(sharedFolderSegment(['standings'])).toBeNull();
    expect(sharedFolderSegment(['a/b', 'standings'])).toBeNull();
  });

  it('does not take a lone sub-series for the event folder', () => {
    expect(eventFolderOf([{ subPath: 'masters/ilca-7' }, { subPath: 'masters/ilca-6' }])).toBe('masters');
    expect(eventFolderOf([{ subPath: 'winter/ilca-7', subSeriesName: 'Winter' }])).toBeNull();
    expect(eventFolderOf([{ subPath: 'winter/ilca-7', subSeriesName: 'Winter' }, { subPath: 'entries' }])).toBeNull();
  });

  it('partitions root pages from folder pages', () => {
    const mixed: TreePage[] = [
      { fleetName: 'Default', subPath: 'summer-regatta' },
      { fleetName: 'Gold Fleet', subPath: 'gp14-munsters/gold-fleet' },
    ];
    expect(rootPages(mixed).map((p) => p.subPath)).toEqual(['summer-regatta']);
    expect(pagesInFolder(mixed, 'gp14-munsters').map((p) => p.subPath)).toEqual([
      'gp14-munsters/gold-fleet',
    ]);
  });
});

describe('publicationPath', () => {
  const munsters: TreePage[] = [
    { fleetName: 'Overall', subPath: 'gp14-munsters/overall' },
    { fleetName: 'Gold Fleet', subPath: 'gp14-munsters/gold-fleet' },
  ];

  it('is the bare slug while the publication owns it', () => {
    // The default first-publish shape: the slug names this event, so its own
    // listing is the event's index — descending would skip past it.
    expect(publicationPath('leinsters-2018', [{ fleetName: 'Default', subPath: 'standings' }], false))
      .toBe('leinsters-2018');
    expect(publicationPath('ilca-masters', munsters, false)).toBe('ilca-masters');
  });

  it('descends to the event when the slug holds several publications', () => {
    // The archive shape: `/p/ksc/2024` lists the whole season, so a link
    // naming one event has to reach its folder or its lone page.
    expect(publicationPath('2024', munsters, true)).toBe('2024/gp14-munsters');
    expect(
      publicationPath('2024', [{ fleetName: 'Default', subPath: 'warmer-series' }], true),
    ).toBe('2024/warmer-series');
  });

  it('stays at the slug for a publication spanning folders', () => {
    // A block series owns no single address below the slug.
    expect(
      publicationPath(
        '2024',
        [
          { fleetName: 'Squibs', subPath: 'spring/squibs' },
          { fleetName: 'Squibs', subPath: 'summer/squibs' },
        ],
        true,
      ),
    ).toBe('2024');
    // Several root pages are likewise several addresses, not one.
    expect(
      publicationPath(
        '2024',
        [
          { fleetName: 'RS200', subPath: 'rs200-fleet' },
          { fleetName: 'RS400', subPath: 'rs400-fleet' },
        ],
        true,
      ),
    ).toBe('2024');
  });

  it('ignores the prize sheet when choosing the address', () => {
    // Prizes published at the slug root beside a foldered event shouldn't
    // demote the link to the season listing.
    expect(
      publicationPath(
        '2024',
        [...munsters, { fleetName: 'Prizes', isPrizes: true, subPath: 'prizes' }],
        true,
      ),
    ).toBe('2024/gp14-munsters');
  });
});

describe('leafLabel', () => {
  it('keeps the prize sheet name and block-free fleet names', () => {
    const pages: TreePage[] = [
      { fleetName: 'IRC', subPath: 'irc' },
      { fleetName: 'Cruiser', subPath: 'cruiser' },
      { fleetName: 'Prizes', isPrizes: true, subPath: 'prizes' },
    ];
    expect(leafLabel(pages[0], pages, true)).toBe('IRC');
    expect(leafLabel(pages[2], pages, true)).toBe('Prizes');
  });

  it('reads a lone named fleet as "Standings" too, prizes aside', () => {
    // Mirrors the series-index rule: a sole contributor's only results page
    // is the standings, whatever its fleet is called.
    const pages: TreePage[] = [
      { fleetName: 'IRC', subPath: 'irc', ownerSingle: true },
      { fleetName: 'Prizes', isPrizes: true, subPath: 'prizes', ownerSingle: true },
    ];
    expect(leafLabel(pages[0], pages, true)).toBe('Standings');
  });

  it('reads a sole contributor\'s lone results page as "Standings"', () => {
    const pages: TreePage[] = [
      { fleetName: 'Unknown', subPath: 'standings', ownerSingle: true },
      { fleetName: 'Prizes', isPrizes: true, subPath: 'prizes', ownerSingle: true },
    ];
    expect(leafLabel(pages[0], pages, true)).toBe('Standings');
  });

  it('keeps both names on a championship publication', () => {
    // The two halves have to hold together. The assignments page must not be
    // read as the results (it is auxiliary), and the championship page must
    // not be relabelled "Standings" for being the only results page left —
    // "Championship" is what the publish dialog and Preview both call it.
    const pages: TreePage[] = [
      { fleetName: 'Championship', isNamedPage: true, subPath: 'standings', ownerSingle: true },
      { fleetName: 'Fleet assignments', isAuxiliary: true, subPath: 'fleet-assignments', ownerSingle: true },
    ];
    expect(leafLabel(pages[0], pages, true)).toBe('Championship');
    expect(leafLabel(pages[1], pages, true)).toBe('Fleet assignments');
  });

  it('keeps the fleet-assignments name when it is the only page left', () => {
    // A championship whose scorer withheld the standings publishes its
    // assignments page and its entry list. Neither is a fleet's results, so
    // neither may be relabelled "Standings" — and the assignments page has no
    // flag of its own, which is what `isAuxiliary` is for.
    const pages: TreePage[] = [
      { fleetName: 'Fleet assignments', isAuxiliary: true, subPath: 'fleet-assignments', ownerSingle: true },
      { fleetName: 'Entries', isEntryList: true, subPath: 'entries', ownerSingle: true },
    ];
    expect(leafLabel(pages[0], pages, true)).toBe('Fleet assignments');
    expect(leafLabel(pages[1], pages, true)).toBe('Entries');
  });

  it('reads a single-race event\'s lone page as "Results" (#347)', () => {
    const pages: TreePage[] = [
      { fleetName: 'Default', subPath: 'results', isRaceResults: true, ownerSingle: true },
    ];
    expect(leafLabel(pages[0], pages, true)).toBe('Results');
  });

  it('names a shared-slug synthetic single page after its series', () => {
    const pages: TreePage[] = [
      { fleetName: 'Unknown', subPath: 'standings', ownerName: 'Lambay Races Cruisers', ownerSingle: true },
      { fleetName: 'Default', subPath: 'one-designs', ownerName: 'Lambay Races One Designs', ownerSingle: true },
    ];
    expect(leafLabel(pages[0], pages, false)).toBe('Lambay Races Cruisers');
    expect(leafLabel(pages[1], pages, false)).toBe('Lambay Races One Designs');
  });

  it('keeps a meaningful lone-fleet name on a shared slug', () => {
    // The IODAI event shape: each contributing series publishes one page for
    // a real fleet — the fleet name reads better than the long series name.
    const pages: TreePage[] = [
      { fleetName: 'Regatta Racing', subPath: 'regatta-racing', ownerName: 'Munsters 2025 Regatta Racing', ownerSingle: true },
      { fleetName: 'Senior', subPath: 'senior', ownerName: 'Munsters 2025' },
      { fleetName: 'Junior', subPath: 'junior', ownerName: 'Munsters 2025' },
    ];
    expect(leafLabel(pages[0], pages, false)).toBe('Regatta Racing');
  });

  it('a shared fleet name yields to the series name alone', () => {
    // The every-class-in-one-folder shape: each series contributes one page
    // and they all carry the folder's own name as their fleet name — the
    // series is the whole signal, the fleet name pure repetition.
    const pages: TreePage[] = [
      { fleetName: 'Saturday Overall', subPath: 'sat/beneteau-211', ownerName: 'Beneteau 211 Echo (Sat) 2025' },
      { fleetName: 'Saturday Overall', subPath: 'sat/cruisers-1', ownerName: 'Cruisers 1 IRC 2025' },
    ];
    expect(leafLabel(pages[0], pages, false)).toBe('Beneteau 211 Echo (Sat) 2025');
    expect(leafLabel(pages[1], pages, false)).toBe('Cruisers 1 IRC 2025');
  });

  it('keeps the fleet-name suffix when a series has several pages in the set', () => {
    // Two series each publishing IRC + Cruiser pages: the series name alone
    // would collide with its own sibling, so the fleet name stays.
    const pages: TreePage[] = [
      { fleetName: 'IRC', subPath: 'irc', ownerName: 'Spring League' },
      { fleetName: 'Cruiser', subPath: 'cruiser', ownerName: 'Spring League' },
      { fleetName: 'IRC', subPath: 'irc-2', ownerName: 'Summer League' },
      { fleetName: 'Cruiser', subPath: 'cruiser-2', ownerName: 'Summer League' },
    ];
    expect(leafLabel(pages[0], pages, false)).toBe('Spring League — IRC');
    expect(leafLabel(pages[3], pages, false)).toBe('Summer League — Cruiser');
  });

  it('never prefixes block names — the folder level carries them', () => {
    const siblings = pagesInFolder(blockPages, 'spring');
    expect(leafLabel(siblings[0], siblings, true)).toBe('Squibs');
  });
});

/** The archive shape: one season per year, the year slug its own folder. */
const archiveSeasonTree = {
  seasons: [
    {
      label: '2025',
      segment: '2025',
      current: true,
      folders: [{ slug: '2025', label: '2025' }],
    },
    {
      label: '2024',
      segment: '2024',
      current: false,
      folders: [{ slug: '2024', label: '2024' }],
    },
  ],
  undated: [],
};

/** The live shape: per-event slugs grouped under a derived season. */
const liveSeasonTree = {
  seasons: [
    {
      label: '2026',
      segment: '2026',
      current: true,
      folders: [
        { slug: '2026-westerns', label: '2026 Westerns' },
        { slug: '2026-lambay-races', label: '2026 Lambay Races' },
      ],
    },
    {
      label: '2025',
      segment: '2025',
      current: false,
      folders: [{ slug: '2025-westerns', label: '2025 Westerns' }],
    },
  ],
  undated: [],
};

describe('buildTreeNav', () => {
  it('series index (archive shape): season menu plus a jump menu over the events', () => {
    const { selects, leaf } = buildTreeNav({
      workspaceSlug: 'hyc',
      seasonTree: archiveSeasonTree,
      currentSlug: '2025',
      pages: archivePages,
      soleContributor: false,
    });
    expect(leaf).toBeNull();
    expect(selects).toHaveLength(2);
    expect(selects[0].aria).toBe('Season');
    expect(selects[0].options).toEqual([
      { label: '2025', href: '/p/hyc/2025', current: true },
      { label: '2024', href: '/p/hyc/2024', current: false },
    ]);
    expect(selects[1].placeholder).toBe('Go to results…');
    expect(selects[1].options.map((o) => o.href)).toEqual([
      '/p/hyc/2025/autumn-league',
      '/p/hyc/2025/dinghy-regatta',
    ]);
  });

  it('names a root-page event in the season\'s event menu by its series', () => {
    const { selects } = buildTreeNav({
      workspaceSlug: 'hyc',
      seasonTree: archiveSeasonTree,
      currentSlug: '2025',
      pages: [
        ...archivePages,
        { fleetName: 'Overall', subPath: 'nationals', ownerName: 'Nationals 2025', ownerSingle: true },
      ],
      soleContributor: false,
    });
    expect(selects[1].options.map((o) => o.label)).toEqual([
      'Autumn League',
      'Dinghy Regatta',
      'Nationals 2025',
    ]);
  });

  it('legacy event slug: the season level leads, the slug sits at the event level', () => {
    const { selects, leaf } = buildTreeNav({
      workspaceSlug: 'm15',
      seasonTree: liveSeasonTree,
      currentSlug: '2026-westerns',
      pages: [{ fleetName: 'Unknown', subPath: 'standings', ownerSingle: true }],
      soleContributor: true,
    });
    expect(leaf).toBeNull();
    expect(selects).toHaveLength(2);
    expect(selects[0].options.map((o) => o.href)).toEqual([
      '/p/m15/2026',
      '/p/m15/2025',
    ]);
    expect(selects[0].options[0].current).toBe(true);
    expect(selects[1].options).toEqual([
      { label: '2026 Westerns', href: '/p/m15/2026-westerns', current: true },
      { label: '2026 Lambay Races', href: '/p/m15/2026-lambay-races', current: false },
    ]);
  });

  it('season index: seasons plus a jump menu over the season\'s folders', () => {
    const { selects, leaf } = buildTreeNav({
      workspaceSlug: 'm15',
      seasonTree: liveSeasonTree,
      currentSeason: '2026',
      pages: [],
      soleContributor: true,
    });
    expect(leaf).toBeNull();
    expect(selects).toHaveLength(2);
    expect(selects[0].options[0]).toEqual({
      label: '2026',
      href: '/p/m15/2026',
      current: true,
    });
    expect(selects[1].placeholder).toBe('Go to results…');
    expect(selects[1].options.map((o) => o.href)).toEqual([
      '/p/m15/2026-westerns',
      '/p/m15/2026-lambay-races',
    ]);
  });

  it('folder index: the folder menu marks the current folder, no leaf', () => {
    const { selects, leaf } = buildTreeNav({
      workspaceSlug: 'hyc',
      seasonTree: archiveSeasonTree,
      currentSlug: '2025',
      pages: archivePages,
      soleContributor: false,
      currentFolder: 'autumn-league',
    });
    expect(leaf).toBeNull();
    expect(selects[1].options.find((o) => o.current)?.href).toBe(
      '/p/hyc/2025/autumn-league',
    );
  });

  it('fleet page in a folder: ancestor menus plus sibling-page leaf', () => {
    const { selects, leaf } = buildTreeNav({
      workspaceSlug: 'hyc',
      seasonTree: archiveSeasonTree,
      currentSlug: '2025',
      pages: archivePages,
      soleContributor: false,
      currentFolder: 'autumn-league',
      currentSubPath: 'autumn-league/class-2-irc',
    });
    expect(selects).toHaveLength(2);
    expect(leaf?.options).toEqual([
      {
        label: 'Class 1 IRC',
        href: '/p/hyc/2025/autumn-league/class-1-irc',
        current: false,
      },
      {
        label: 'Class 2 IRC',
        href: '/p/hyc/2025/autumn-league/class-2-irc',
        current: true,
      },
    ]);
  });

  it('event folder of a shared season slug: a lone contributor reads as its standings', () => {
    // Several series publish into the season slug, one per event folder; the
    // folder already names the event, so the synthetic fleet reads as
    // "Standings" rather than as the series' name.
    const pages: TreePage[] = [
      { fleetName: 'Unknown', subPath: 'northerns/standings', ownerName: '2026 Northerns', ownerSingle: true },
      { fleetName: 'Unknown', subPath: 'september-sprint/standings', ownerName: 'M15 September Sprint 2026', ownerSingle: true },
      { fleetName: 'Entries', subPath: 'september-sprint/entries', ownerName: 'M15 September Sprint 2026', ownerSingle: true, isEntryList: true },
    ];
    const { leaf } = buildTreeNav({
      workspaceSlug: 'm15',
      seasonTree: liveSeasonTree,
      currentSlug: '2026',
      pages,
      soleContributor: false,
      currentFolder: 'september-sprint',
      currentSubPath: 'september-sprint/standings',
    });
    expect(leaf?.options.map((o) => o.label)).toEqual(['Standings', 'Entries']);
  });

  it('event folder shared by several series keeps telling their pages apart', () => {
    const pages: TreePage[] = [
      { fleetName: 'Unknown', subPath: 'regatta/cruisers', ownerName: 'Cruisers', ownerSingle: true },
      { fleetName: 'Unknown', subPath: 'regatta/one-designs', ownerName: 'One Designs', ownerSingle: true },
    ];
    const { leaf } = buildTreeNav({
      workspaceSlug: 'm15',
      seasonTree: liveSeasonTree,
      currentSlug: '2026',
      pages,
      soleContributor: false,
      currentFolder: 'regatta',
      currentSubPath: 'regatta/cruisers',
    });
    expect(leaf?.options.map((o) => o.label)).toEqual(['Cruisers', 'One Designs']);
  });

  it('root-level page: the slug children are the sibling set', () => {
    const pages: TreePage[] = [
      { fleetName: 'Unknown', subPath: 'standings', ownerName: 'Cruisers', ownerSingle: true },
      { fleetName: 'Unknown', subPath: 'one-designs', ownerName: 'One Designs', ownerSingle: true },
    ];
    const { selects, leaf } = buildTreeNav({
      workspaceSlug: 'm15',
      seasonTree: {
        seasons: [
          {
            label: '2026',
            segment: '2026',
            current: true,
            folders: [{ slug: '2026-lambay-races', label: '2026 Lambay Races' }],
          },
        ],
        undated: [],
      },
      currentSlug: '2026-lambay-races',
      pages,
      soleContributor: false,
      currentSubPath: 'standings',
    });
    // One season, one folder in it → both ancestor levels degenerate.
    expect(selects).toHaveLength(0);
    expect(leaf?.options).toEqual([
      { label: 'Cruisers', href: '/p/m15/2026-lambay-races/standings', current: true },
      { label: 'One Designs', href: '/p/m15/2026-lambay-races/one-designs', current: false },
    ]);
  });

  it('drops every degenerate level', () => {
    const { selects, leaf } = buildTreeNav({
      workspaceSlug: 'm15',
      seasonTree: {
        seasons: [
          {
            label: '2026',
            segment: '2026',
            current: true,
            folders: [{ slug: 'a', label: 'A' }],
          },
        ],
        undated: [],
      },
      currentSlug: 'a',
      pages: [{ fleetName: 'Default', subPath: 'standings' }],
      soleContributor: true,
      currentSubPath: 'standings',
    });
    expect(selects).toHaveLength(0);
    expect(leaf).toBeNull();
  });
});

describe('renderTreeNav', () => {
  const position = {
    workspaceSlug: 'hyc',
    seasonTree: archiveSeasonTree,
    currentSlug: '2025',
    pages: archivePages,
    soleContributor: false,
    currentFolder: 'autumn-league',
    currentSubPath: 'autumn-league/class-2-irc',
  };

  it('renders ancestor link-menus and few sibling pages as inline links', () => {
    const html = renderTreeNav(position, 'float');
    expect(html).toContain('sstreenav-float');
    // Never a select that navigates on change — each level is a menu of
    // links, summarised by the current position.
    expect(html).not.toContain('<select');
    expect(html).toContain('<summary aria-label="Season">2025</summary>');
    expect(html).toContain('href="/p/hyc/2024"');
    expect(html).toContain(
      '<summary aria-label="Event or series">Autumn League</summary>',
    );
    expect(html).toContain('href="/p/hyc/2025/dinghy-regatta"');
    expect(html).toContain('href="/p/hyc/2025/autumn-league/class-1-irc"');
    expect(html).toContain('<span class="sstreenav-current">Class 2 IRC</span>');
  });

  it('switches the leaf to a menu beyond four sibling pages', () => {
    const many: TreePage[] = [1, 2, 3, 4, 5].map((n) => ({
      fleetName: `Class ${n}`,
      subPath: `autumn-league/class-${n}`,
    }));
    const html = renderTreeNav(
      { ...position, pages: many, currentSubPath: 'autumn-league/class-4' },
      'float',
    );
    expect(html).toContain('<summary aria-label="Results page">Class 4</summary>');
    expect(html).toContain('href="/p/hyc/2025/autumn-league/class-1"');
    expect(html).toContain('<span class="sstreenav-current">Class 4</span>');
  });

  it('renders nothing when every level is degenerate', () => {
    expect(
      renderTreeNav(
        {
          workspaceSlug: 'm15',
          seasonTree: {
            seasons: [
              {
                label: '2026',
                segment: '2026',
                current: true,
                folders: [{ slug: 'a', label: 'A' }],
              },
            ],
            undated: [],
          },
          currentSlug: 'a',
          pages: [{ fleetName: 'Default', subPath: 'standings' }],
          soleContributor: true,
          currentSubPath: 'standings',
        },
        'float',
      ),
    ).toBe('');
  });

  it('escapes labels and hides from print', () => {
    const html = renderTreeNav(
      {
        ...position,
        pages: [
          { fleetName: 'A & B <Cruisers>', subPath: 'autumn-league/a-b' },
          { fleetName: 'Other', subPath: 'autumn-league/other' },
        ],
        currentSubPath: 'autumn-league/other',
      },
      'float',
    );
    expect(html).toContain('A &amp; B &lt;Cruisers&gt;');
    expect(html).not.toContain('<Cruisers>');
    expect(html).toContain('@media print { .sstreenav { display: none; } }');
  });
});

describe('renderFolderIndexHtml', () => {
  it('lists the folder pages with leaf labels and links back to the slug', () => {
    const html = renderFolderIndexHtml({
      workspaceSlug: 'hyc',
      workspaceName: 'Howth Yacht Club',
      slug: '2025',
      folder: { segment: 'autumn-league', label: 'Autumn League' },
      pages: pagesInFolder(archivePages, 'autumn-league'),
      soleContributor: false,
      slugTitle: '2025',
    });
    expect(html).toContain('<h1>Autumn League</h1>');
    expect(html).toContain('href="/p/hyc/2025/autumn-league/class-1-irc"');
    expect(html).toContain('>Class 1 IRC<');
    expect(html).toContain('href="/p/hyc/2025/autumn-league/class-2-irc"');
    expect(html).toContain('<a href="/p/hyc/2025">&larr; 2025</a>');
    expect(html).toContain('<title>Autumn League — 2025</title>');
  });

  it('labels a lone contributor\'s synthetic page "Standings" on a shared slug', () => {
    const html = renderFolderIndexHtml({
      workspaceSlug: 'm15',
      workspaceName: 'M15 Class',
      slug: '2026',
      folder: { segment: 'september-sprint', label: 'September Sprint' },
      pages: [
        { fleetName: 'Unknown', subPath: 'september-sprint/standings', ownerName: 'M15 September Sprint 2026', ownerSingle: true },
        { fleetName: 'Entries', subPath: 'september-sprint/entries', ownerName: 'M15 September Sprint 2026', ownerSingle: true, isEntryList: true },
      ],
      soleContributor: false,
      slugTitle: '2026',
    });
    expect(html).toContain('>Standings<');
    expect(html).not.toContain('>M15 September Sprint 2026<');
  });

  it('escapes folder labels and page labels', () => {
    const html = renderFolderIndexHtml({
      workspaceSlug: 'hyc',
      workspaceName: 'Howth Yacht Club',
      slug: '2025',
      folder: { segment: 'x', label: 'A & B <Event>' },
      pages: [{ fleetName: 'C & D', subPath: 'x/c-d' }, { fleetName: 'E', subPath: 'x/e' }],
      soleContributor: false,
      slugTitle: '2025',
    });
    expect(html).toContain('A &amp; B &lt;Event&gt;');
    expect(html).toContain('C &amp; D');
    expect(html).not.toContain('<Event>');
  });
});

describe('renderSeasonIndexHtml', () => {
  it('lists the season\'s folders and links back to the workspace', () => {
    const html = renderSeasonIndexHtml({
      workspaceSlug: 'm15',
      workspaceName: 'M15 Class',
      season: '2026',
      folders: [
        { slug: '2026-westerns', label: '2026 Westerns' },
        { slug: '2026-lambay-races', label: '2026 Lambay Races' },
      ],
    });
    expect(html).toContain('<h1>2026</h1>');
    expect(html).toContain('href="/p/m15/2026-westerns"');
    expect(html).toContain('>2026 Westerns<');
    expect(html).toContain('<a href="/p/m15">&larr; M15 Class &mdash; published results</a>');
    expect(html).toContain('<title>2026 — M15 Class</title>');
  });
});

describe('injectAfterBodyTag', () => {
  it('inserts the fragment right after the opening body tag', () => {
    const html = '<html><body class="x"><p>hi</p></body></html>';
    expect(injectAfterBodyTag(html, '<nav/>')).toBe(
      '<html><body class="x"><nav/><p>hi</p></body></html>',
    );
  });

  it('leaves a document without a body tag unchanged', () => {
    expect(injectAfterBodyTag('<p>bare</p>', '<nav/>')).toBe('<p>bare</p>');
  });
});

describe('injectBeforeBodyEnd', () => {
  it('inserts the fragment right before the closing body tag', () => {
    const html = '<html><body class="x"><p>hi</p></body></html>';
    expect(injectBeforeBodyEnd(html, '<footer/>')).toBe(
      '<html><body class="x"><p>hi</p><footer/></body></html>',
    );
  });

  it('uses the last closing body tag', () => {
    // A results page can quote the string inside escaped sample markup; the
    // real document end is the last one.
    const html = '<html><body><code>&lt;/body&gt;</code></body></html>';
    expect(injectBeforeBodyEnd(html, '<footer/>')).toBe(
      '<html><body><code>&lt;/body&gt;</code><footer/></body></html>',
    );
  });

  it('leaves a document without a body tag unchanged', () => {
    expect(injectBeforeBodyEnd('<p>bare</p>', '<footer/>')).toBe('<p>bare</p>');
  });
});

describe('injectBeforeHeadEnd', () => {
  it('inserts the fragment right before the closing head tag', () => {
    const html = '<html><head><title>t</title></HEAD><body></body></html>';
    expect(injectBeforeHeadEnd(html, '<link rel="canonical" href="/x">')).toBe(
      '<html><head><title>t</title><link rel="canonical" href="/x"></HEAD><body></body></html>',
    );
  });

  it('leaves a document without a head tag unchanged', () => {
    expect(injectBeforeHeadEnd('<p>bare</p>', '<link>')).toBe('<p>bare</p>');
  });
});
