import { describe, expect, test } from 'vitest';

import { buildDirectory, renderDirectoryHtml } from '@/lib/published-directory';
import {
  categoryDescription,
  eventDescription,
  rankingDescription,
  rankingIndexDescription,
  seasonDescription,
  workspaceDescription,
} from '@/lib/published-description';
import { renderSeriesIndexHtml, renderWorkspaceIndexHtml } from '@/lib/published-index';
import { renderPublicShell } from '@/lib/published-shell';
import { renderFolderIndexHtml } from '@/lib/published-tree';

const CLUB = 'Royal Cork Yacht Club';

function described(html: string): string | undefined {
  return /<meta name="description" content="([^"]*)">/.exec(html)?.[1];
}

describe('the text', () => {
  test('a workspace uses its own line, or its name', () => {
    expect(workspaceDescription(CLUB, ' Racing in Cork\nHarbour ')).toBe('Racing in Cork Harbour');
    expect(workspaceDescription(CLUB)).toBe(`Sailing results published by ${CLUB}.`);
    expect(workspaceDescription(CLUB, '  ')).toBe(`Sailing results published by ${CLUB}.`);
  });

  test('an event names its season once', () => {
    expect(eventDescription(CLUB, 'Winter League', '2026', ['Spinnaker IRC', 'White Sail ECHO'])).toBe(
      `Results for Winter League 2026 from ${CLUB}: Spinnaker IRC, White Sail ECHO.`,
    );
    expect(eventDescription(CLUB, 'Winter League 2026', '2026', [])).toBe(
      `Results for Winter League 2026 from ${CLUB}.`,
    );
    expect(eventDescription(CLUB, 'Frostbites 2025', '2025-26', [])).toBe(
      `Results for Frostbites 2025 from ${CLUB}.`,
    );
    expect(eventDescription(CLUB, 'Winter League', null, [])).toBe(
      `Results for Winter League from ${CLUB}.`,
    );
  });

  test('labels that name nothing, and repeats, are left out', () => {
    expect(eventDescription(CLUB, 'League', '2026', ['Standings'])).toBe(
      `Results for League 2026 from ${CLUB}.`,
    );
    expect(eventDescription(CLUB, 'League', '2026', ['IRC', 'ECHO', 'IRC'])).toBe(
      `Results for League 2026 from ${CLUB}: IRC, ECHO.`,
    );
  });

  test('a long list is cut at a whole name, saying how many more', () => {
    const events = Array.from({ length: 40 }, (_, i) => `Evening Series ${i + 1}`);
    const text = seasonDescription(CLUB, '2026', events);
    expect(text.length).toBeLessThanOrEqual(160);
    expect(text).toMatch(/^Sailing results for 2026 from .+: Evening Series 1, .+ and \d+ more\.$/);
    const shown = text.match(/Evening Series/g)!.length;
    expect(text).toContain(`and ${40 - shown} more.`);
  });

  test('a category says which seasons it spans', () => {
    expect(categoryDescription(CLUB, 'Cork Week', ['2026', '2004', null], ['Cork Week'])).toBe(
      `Cork Week results from ${CLUB}, 2004 to 2026: Cork Week.`,
    );
    expect(categoryDescription(CLUB, 'Cork Week', ['2026'], [])).toBe(
      `Cork Week results from ${CLUB}, 2026.`,
    );
    expect(categoryDescription(CLUB, 'Cork Week', ['Winter', '2026'], [])).toBe(
      `Cork Week results from ${CLUB}.`,
    );
  });

  test('rankings name the events they count', () => {
    expect(rankingIndexDescription('IODAI', ['Senior 2026', 'Junior 2026'])).toBe(
      'Sailing rankings from IODAI: Senior 2026, Junior 2026.',
    );
    expect(rankingDescription('IODAI', 'Senior', '2026', ['Ulsters', 'Leinsters'])).toBe(
      'Senior 2026, a sailing ranking from IODAI: Ulsters, Leinsters.',
    );
  });
});

describe('on the pages', () => {
  test('the shell escapes it, and leaves it out when there is none', () => {
    const html = renderPublicShell('T', '', '', '', '', { description: 'A "B" <C> & D' });
    expect(html).toContain('<meta name="description" content="A &quot;B&quot; &lt;C&gt; &amp; D">');
    expect(described(renderPublicShell('T', '', ''))).toBeUndefined();
  });

  test('the directory and a workspace have one even when empty', () => {
    const empty = buildDirectory(
      { workspaces: [], publications: [], folders: [], seasons: [] },
      new Map(),
    );
    expect(described(renderDirectoryHtml(empty))).toMatch(/^Clubs, classes and events/);
    expect(described(renderWorkspaceIndexHtml('rcyc', CLUB, []))).toContain(CLUB);
  });

  test('a series index names its fleets, not its prizes or a placeholder fleet', () => {
    const page = (fleetName: string, extra = {}) => ({ fleetName, subPath: fleetName, ...extra });
    const index = (pages: ReturnType<typeof page>[]) =>
      described(
        renderSeriesIndexHtml('rcyc', CLUB, 'wl', 'Winter League',
          [{ seriesName: 'Winter League', pages }], '', '', '', '2026'),
      );
    expect(index([page('IRC'), page('ECHO'), page('Prizes', { isPrizes: true })])).toBe(
      `Results for Winter League 2026 from ${CLUB}: IRC, ECHO.`,
    );
    expect(index([page('Default')])).toBe(`Results for Winter League 2026 from ${CLUB}.`);
  });

  test('a slug that is a season names the series in it', () => {
    const html = renderSeriesIndexHtml('rcyc', CLUB, '2026', '2026',
      [
        { seriesName: 'Winter League', pages: [{ fleetName: 'IRC', subPath: 'wl/irc' }] },
        { seriesName: 'Cork Week', pages: [{ fleetName: 'IRC', subPath: 'cw/irc' }] },
      ], '', '', '', '2026');
    expect(described(html)).toBe(`Sailing results for 2026 from ${CLUB}: Winter League, Cork Week.`);
  });

  test('a folder is an event under a season, and part of one under an event', () => {
    const folder = (slugTitle: string) =>
      described(
        renderFolderIndexHtml({
          workspaceSlug: 'rcyc',
          workspaceName: CLUB,
          slug: 's',
          folder: { segment: 'f', label: 'June Series' },
          pages: [{ fleetName: 'IRC', subPath: 'f/irc' }, { fleetName: 'ECHO', subPath: 'f/echo' }],
          soleContributor: true,
          slugTitle,
          season: '2026',
        }),
      );
    expect(folder('2026')).toBe(`Results for June Series 2026 from ${CLUB}: IRC, ECHO.`);
    expect(folder('Keelboat League')).toBe(
      `Results for Keelboat League — June Series 2026 from ${CLUB}: IRC, ECHO.`,
    );
  });
});
