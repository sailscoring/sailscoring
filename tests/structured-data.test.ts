import { describe, expect, test } from 'vitest';

import { renderAsPublishedFleetHtml } from '@/lib/archive-kit/render';
import { renderCategoryIndexHtml } from '@/lib/published-category';
import { renderSeriesIndexHtml, renderWorkspaceIndexHtml } from '@/lib/published-index';
import { renderFolderIndexHtml, renderSeasonIndexHtml } from '@/lib/published-tree';
import { renderScheduleHtml, renderSeriesHtml } from '@/lib/results-renderer';
import type { SeriesResultsData } from '@/lib/results-view';
import {
  completeJsonLd,
  jsonLdScript,
  raceDateRange,
  sportsEventLd,
} from '@/lib/structured-data';

/** Every JSON-LD block in a page, parsed. */
function jsonLd(html: string): Record<string, unknown>[] {
  return [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(
    (m) => JSON.parse(m[1]),
  );
}

const series = {
  name: 'Autumn League',
  venue: 'Howth Yacht Club',
  startDate: '2026-09-05',
  endDate: '2026-10-17',
  venuePosition: { lat: 53.39, lng: -6.07 },
};

const results: SeriesResultsData = {
  series,
  fleetName: 'Class 1',
  leftUrl: 'https://hyc.ie',
  generatedAt: new Date('2026-10-17T18:00:00Z'),
  enabledCompetitorFields: [],
  races: [],
  standings: [],
};

const served = {
  origin: 'https://app.example',
  pathname: '/p/hyc/autumn/class-1',
  workspace: { slug: 'hyc', name: 'Howth YC' },
};

describe('results pages', () => {
  test('a fleet page describes the event as part of its series', () => {
    expect(jsonLd(renderSeriesHtml(results))).toEqual([
      {
        '@context': 'https://schema.org',
        '@type': 'SportsEvent',
        name: 'Autumn League — Class 1',
        sport: 'Sailing',
        startDate: '2026-09-05',
        endDate: '2026-10-17',
        location: {
          '@type': 'Place',
          name: 'Howth Yacht Club',
          url: 'https://hyc.ie',
          geo: { '@type': 'GeoCoordinates', latitude: 53.39, longitude: -6.07 },
        },
        superEvent: { '@type': 'SportsEvent', name: 'Autumn League', sport: 'Sailing' },
      },
    ]);
  });

  test('a series-wide page describes the series, not an event named for the page', () => {
    const [event] = jsonLd(renderScheduleHtml({ series }, []));
    expect(event.name).toBe('Autumn League');
    expect(event).not.toHaveProperty('superEvent');
  });

  test('unknown dates and venue are left out', () => {
    const event = sportsEventLd({ seriesName: 'Frostbites', venue: '', startDate: '', endDate: '' });
    expect(Object.keys(event)).toEqual(['@context', '@type', 'name', 'sport']);
  });

  test('a position with no venue name is still a location', () => {
    const event = sportsEventLd({ seriesName: 'Frostbites', venuePosition: { lat: 53.39, lng: -6.07 } });
    expect(event.location).toEqual({
      '@type': 'Place',
      geo: { '@type': 'GeoCoordinates', latitude: 53.39, longitude: -6.07 },
    });
  });

  test('a one-day event ends on the day it starts', () => {
    const event = sportsEventLd({ seriesName: 'Lambay Race', startDate: '2026-06-13', endDate: '' });
    expect(event).toMatchObject({ startDate: '2026-06-13', endDate: '2026-06-13' });
  });

  test('an as-published page carries the dates its source knows', () => {
    const html = renderAsPublishedFleetHtml(
      { seriesName: 'Nationals', startDate: '2019', fleetName: 'Gold' },
      { caption: '', leadColumns: [], raceHeaders: [], summaryColumns: [], rows: [] },
    );
    expect(jsonLd(html)[0]).toMatchObject({ name: 'Nationals — Gold', startDate: '2019' });
  });

  test('a block of races runs from its first dated race to its last', () => {
    expect(raceDateRange(['2026-05-10', '', '2026-04-05'])).toEqual({
      startDate: '2026-04-05',
      endDate: '2026-05-10',
    });
    expect(raceDateRange([])).toEqual({ startDate: '', endDate: '' });
  });

  test('a name cannot close the script element', () => {
    const name = '</script><script>alert(1)</script>';
    const block = jsonLdScript(sportsEventLd({ seriesName: name }));
    expect(block.match(/<\/script>/g)).toHaveLength(1);
    expect(jsonLd(block)[0].name).toBe(name);
  });
});

describe('completeJsonLd', () => {
  test('adds the served url and the organising club', () => {
    const [event] = jsonLd(completeJsonLd(renderSeriesHtml(results), served));
    expect(event.url).toBe('https://app.example/p/hyc/autumn/class-1');
    expect(event.organizer).toEqual({
      '@type': 'SportsOrganization',
      name: 'Howth YC',
      url: 'https://app.example/p/hyc',
    });
  });

  test('names no organiser for a personal workspace', () => {
    const [event] = jsonLd(
      completeJsonLd(renderSeriesHtml(results), {
        ...served,
        workspace: { slug: 'u-0123456789abcdef', name: 'Pat Murphy' },
      }),
    );
    expect(event).not.toHaveProperty('organizer');
  });

  test('leaves a page published without the block unchanged', () => {
    const html = '<html><head></head><body></body></html>';
    expect(completeJsonLd(html, served)).toBe(html);
  });
});

describe('listing pages', () => {
  test('the workspace page describes the club', () => {
    const html = completeJsonLd(renderWorkspaceIndexHtml('hyc', 'Howth YC', []), served);
    expect(jsonLd(html)).toEqual([
      {
        '@context': 'https://schema.org',
        '@type': 'SportsOrganization',
        name: 'Howth YC',
        url: 'https://app.example/p/hyc',
      },
    ]);
  });

  test('a club that has said where it is, is described there', () => {
    const [club] = jsonLd(
      renderWorkspaceIndexHtml('hyc', 'Howth YC', [], '', { position: { lat: 53.39, lng: -6.07 } }),
    );
    expect(club.location).toEqual({
      '@type': 'Place',
      name: 'Howth YC',
      geo: { '@type': 'GeoCoordinates', latitude: 53.39, longitude: -6.07 },
    });
  });

  test('a personal workspace page describes nobody', () => {
    const position = { lat: 53.39, lng: -6.07 };
    expect(
      jsonLd(renderWorkspaceIndexHtml('u-0123456789abcdef', 'Pat Murphy', [], '', { position })),
    ).toEqual([]);
  });

  const listItem = (name: string, path: string) => [
    { '@type': 'ListItem', position: 1, name, url: `https://app.example${path}` },
  ];
  const items = (html: string) => jsonLd(completeJsonLd(html, served))[0].itemListElement;

  test('a season page lists its events', () => {
    const html = renderSeasonIndexHtml({
      workspaceSlug: 'hyc',
      workspaceName: 'Howth YC',
      season: '2026',
      folders: [{ slug: 'autumn', label: 'Autumn League' } as never],
    });
    expect(items(html)).toEqual(listItem('Autumn League', '/p/hyc/autumn'));
  });

  test('a category page lists its events', () => {
    const html = renderCategoryIndexHtml({
      workspaceSlug: 'hyc',
      workspaceName: 'Howth YC',
      categoryName: 'Leagues',
      events: [
        {
          key: 'autumn',
          label: 'Autumn League',
          href: '/p/hyc/autumn',
          categoryName: 'Leagues',
          categoryOrder: 0,
          seriesOrder: null,
          publishedAt: 0,
          season: '2026',
          pages: [],
        },
      ],
    });
    expect(items(html)).toEqual(listItem('Autumn League', '/p/hyc/autumn'));
  });

  test('a series page lists its pages', () => {
    const html = renderSeriesIndexHtml('hyc', 'Howth YC', 'autumn', 'Autumn League', [
      { seriesName: 'Autumn League', pages: [{ fleetName: 'Class 1', subPath: 'class-1' }] },
    ]);
    expect(items(html)).toEqual(listItem('Standings', '/p/hyc/autumn/class-1'));
  });

  test('a series page names and orders its list as it shows it', () => {
    const html = renderSeriesIndexHtml('hyc', 'Howth YC', 'league', 'League', [
      {
        seriesName: 'League',
        pages: [
          { fleetName: 'Default', subSeriesName: 'Spring', subPath: 'spring/standings' },
          { fleetName: 'Prizes', isPrizes: true, subPath: 'prizes' },
        ],
      },
    ]);
    expect(
      (items(html) as { name: string }[]).map((item) => item.name),
    ).toEqual(['Prizes', 'Spring — Standings']);
  });

  test('a folder page lists its pages', () => {
    const html = renderFolderIndexHtml({
      workspaceSlug: 'hyc',
      workspaceName: 'Howth YC',
      slug: '2026',
      folder: { segment: 'autumn', label: 'Autumn League' } as never,
      pages: [
        { fleetName: 'Class 1', subPath: 'autumn/class-1', ownerName: 'Autumn', ownerSingle: false },
      ],
      soleContributor: true,
      slugTitle: '2026',
    });
    expect(items(html)).toEqual(listItem('Class 1', '/p/hyc/2026/autumn/class-1'));
  });
});
