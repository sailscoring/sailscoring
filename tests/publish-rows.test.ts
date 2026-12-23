import { describe, expect, it } from 'vitest';
import { describePublished } from '@/components/publishing/publish-format';
import type { PublishPage } from '@/lib/publish-pages';
import {
  buildPageRows,
  DEFAULT_PAGE_KEY,
  describePageSettings,
  pageAfterPublish,
  startsTicked,
  unpublishedChanges,
  type PageRow,
  type PageRowsInput,
} from '@/lib/publish-rows';
import type { PublishPageStatus } from '@/lib/types';

const BASE = 'https://x.test/p/club/2026/event';

const page = (name: string, extra: Partial<PublishPage> = {}): PublishPage =>
  ({ key: name, name, kind: 'fleet', ...extra }) as PublishPage;
const status = (
  fleetName: string,
  state: PublishPageStatus['state'],
  extra: Partial<PublishPageStatus> = {},
): PublishPageStatus =>
  ({ fleetName, isDefault: false, state, held: [], url: `${BASE}/${fleetName.toLowerCase()}`, ...extra }) as PublishPageStatus;

const rowsOf = (input: Partial<PageRowsInput>): PageRow[] =>
  buildPageRows({
    pages: [],
    defaultLabel: 'Standings',
    published: null,
    states: null,
    statesCurrent: false,
    hasBlocks: false,
    extraPages: new Set(['Entries']),
    ...input,
  });

const LONE = [page('Default', { isDefault: true }), page('Entries', { kind: 'entries' } as Partial<PublishPage>)];

describe('buildPageRows', () => {
  it('lists the configured pages before anything else is known', () => {
    const rows = rowsOf({ pages: [page('IRC'), page('ECHO')] });
    expect(rows.map((r) => [r.key, r.live, r.state])).toEqual([
      ['IRC', false, undefined],
      ['ECHO', false, undefined],
    ]);
  });

  it('knows the lone results page by its place, whatever its fleet is called', () => {
    const [row] = rowsOf({
      pages: LONE,
      published: [
        { fleetName: 'Default', url: `${BASE}/standings` },
        { fleetName: 'Entries', url: `${BASE}/entries` },
      ],
      states: [
        status('Default', 'changed', { isDefault: true, url: `${BASE}/standings` }),
        status('Entries', 'up-to-date'),
      ],
    });
    expect(row).toMatchObject({
      key: DEFAULT_PAGE_KEY, label: 'Standings', name: null, state: 'changed', url: `${BASE}/standings`,
    });
  });

  it('finds the live lone page while the states are still being asked for', () => {
    const rows = rowsOf({
      pages: LONE,
      published: [
        { fleetName: 'Entries', url: `${BASE}/entries` },
        { fleetName: 'Unknown', url: `${BASE}/standings` },
      ],
    });
    expect(rows.map((r) => r.url)).toEqual([`${BASE}/standings`, `${BASE}/entries`]);
  });

  it('lists a page only the server knows of beside the lone one', () => {
    const rows = rowsOf({
      pages: LONE,
      states: [status('Default', 'not-published'), status('Unknown', 'not-published'), status('Entries', 'not-published')],
      statesCurrent: true,
    });
    expect(rows.map((r) => r.label)).toEqual(['Standings', 'Unknown', 'Entries']);
    expect(rows[0].name).toBe('Default');
  });

  it('does not take a page about to come down, or one left behind, for a live one', () => {
    const rows = rowsOf({
      pages: [page('Overall')],
      published: [{ fleetName: 'Overall', url: `${BASE}/old` }],
      states: [status('Overall', 'leftover', { url: `${BASE}/old` }), status('Overall', 'not-published')],
    });
    expect(rows[0]).toMatchObject({ live: false, url: null, state: 'not-published' });
  });

  it('says a page the build made nothing for is empty, once the answer is current', () => {
    const input = { pages: [page('IRC'), page('ECHO')], states: [status('IRC', 'not-published')] };
    expect(rowsOf({ ...input, statesCurrent: true })[1].state).toBe('empty');
    expect(rowsOf({ ...input, statesCurrent: false })[1].state).toBeUndefined();
  });

  it('counts a page per sub-series, and reads as the one that most needs publishing', () => {
    const [row] = rowsOf({
      pages: [page('IRC')],
      hasBlocks: true,
      states: [
        status('IRC', 'up-to-date', { subSeriesName: 'Spring' }),
        status('IRC', 'changed', { subSeriesName: 'Summer' }),
      ],
    });
    expect(row).toMatchObject({ state: 'changed', pageCount: 2, url: null });
  });
});

describe('startsTicked', () => {
  const row = (over: Partial<PageRow>): PageRow => ({
    key: 'IRC', label: 'IRC', name: 'IRC', url: null, live: false, leftOut: false,
    suggestedUrl: null, held: [], pageCount: 1, ...over,
  });
  const ready = { isPublished: true, states: 'ready' } as const;

  it('ticks every page of a first publish but an empty one', () => {
    const first = { isPublished: false, states: 'loading' } as const;
    expect(startsTicked(row({}), first)).toBe(true);
    expect(startsTicked(row({ state: 'empty' }), first)).toBe(false);
  });

  it('ticks what is new or changed, and not what is up to date or was left out', () => {
    expect(startsTicked(row({ live: true, state: 'changed' }), ready)).toBe(true);
    expect(startsTicked(row({ live: true, state: 'unknown' }), ready)).toBe(true);
    expect(startsTicked(row({ live: true, state: 'up-to-date' }), ready)).toBe(false);
    expect(startsTicked(row({ state: 'not-published' }), ready)).toBe(true);
    expect(startsTicked(row({ state: 'not-published', leftOut: true }), ready)).toBe(false);
  });

  it('waits for the answer, and publishes the live pages when there is none', () => {
    expect(startsTicked(row({ live: true }), { isPublished: true, states: 'loading' })).toBe(false);
    expect(startsTicked(row({ live: true }), { isPublished: true, states: 'failed' })).toBe(true);
    expect(startsTicked(row({ live: false }), { isPublished: true, states: 'failed' })).toBe(false);
  });
});

describe('unpublishedChanges', () => {
  const upToDate = status('IRC', 'up-to-date');

  it('counts a page that changed, is new, or is to come down', () => {
    expect(unpublishedChanges([upToDate, status('ECHO', 'changed')])).toBe('changes');
    expect(unpublishedChanges([upToDate, status('ECHO', 'not-published')])).toBe('changes');
    expect(unpublishedChanges([upToDate, status('ECHO', 'retracting')])).toBe('changes');
    expect(unpublishedChanges([status('ECHO', 'unknown'), status('IRC', 'changed')])).toBe('changes');
  });

  it('leaves out a page the scorer left out', () => {
    expect(unpublishedChanges([upToDate, status('ECHO', 'not-published', { leftOut: true })])).toBe('none');
    expect(unpublishedChanges([upToDate])).toBe('none');
  });

  it("is unsure of a page it can't compare, and of one that stays online as it was", () => {
    expect(unpublishedChanges([upToDate, status('ECHO', 'unknown')])).toBe('unsure');
    expect(unpublishedChanges([upToDate, status('Old', 'leftover')])).toBe('unsure');
  });

  it('says there are changes exactly when the dialog starts with a page ticked', () => {
    const states: PublishPageStatus['state'][] = ['changed', 'up-to-date', 'not-published'];
    for (const state of states) {
      for (const leftOut of [true, false]) {
        const s = status('IRC', state, state === 'not-published' ? { leftOut } : {});
        const [row] = rowsOf({ pages: [page('IRC')], states: [s], statesCurrent: true, published: [] });
        expect(startsTicked(row, { isPublished: true, states: 'ready' })).toBe(unpublishedChanges([s]) === 'changes');
      }
    }
  });
});

describe('pageAfterPublish', () => {
  const after = (over: Partial<Parameters<typeof pageAfterPublish>[0]>) =>
    pageAfterPublish({ key: 'IRC', label: 'IRC', live: true, ticked: false, ...over });

  it('has nothing to add about a page that was published, whatever it was before', () => {
    expect(after({ ticked: true, state: 'changed' })).toEqual({ key: 'IRC', label: 'IRC', due: false });
    expect(after({ ticked: true, live: false, state: 'not-published' }).note).toBeUndefined();
  });

  it('tells a page held back with older results online from one that isn’t online', () => {
    expect(after({ state: 'changed' })).toMatchObject({ note: 'Changes not published', due: true });
    expect(after({ live: false, state: 'not-published' })).toMatchObject({ note: 'Not published', due: false });
    expect(after({ live: false })).toMatchObject({ note: 'Not published' });
  });

  it('says a page left alone is up to date', () => {
    expect(after({ state: 'up-to-date' })).toMatchObject({ note: 'Up to date', due: false });
  });

  it('claims no more than it knows of a page that can’t say whether it changed', () => {
    expect(after({ state: 'unknown' }).note).toBe('Not published this time');
    expect(after({}).note).toBe('Not published this time');
  });
});

describe('describePublished', () => {
  const pages = [
    { key: 'A', label: 'Class 1', due: false },
    { key: 'B', label: 'Class 2', note: 'Changes not published', due: true },
    { key: 'C', label: 'Class 3', note: 'Changes not published', due: true },
    { key: 'D', label: 'Entries', note: 'Up to date', due: false },
  ];

  it('says what was published, and which changes weren’t', () => {
    expect(describePublished('Published Class 1', pages)).toBe(
      'Published Class 1. Changes not published: Class 2 and Class 3.',
    );
    expect(describePublished('Published 1 page', pages.slice(0, 1))).toBe('Published 1 page.');
  });
});

describe('describePageSettings', () => {
  it('names each setting’s value, leaving out the ones that don’t apply', () => {
    expect(describePageSettings({ dataExport: false })).toBe('No data export');
    expect(
      describePageSettings({ note: ' ', racesOnly: false, fleetPages: false, dataExport: true, ratingCalculations: true }),
    ).toBe('No note, standings and race results, no fleet pages, data export, rating calculations');
  });

  it('quotes the note, cut short when it is long', () => {
    expect(describePageSettings({ note: 'Corrected at 16:40', dataExport: true })).toBe(
      'Note “Corrected at 16:40”, data export',
    );
    const line = describePageSettings({ note: 'x'.repeat(200), dataExport: true });
    expect(line).toContain('x…”');
    expect(line.length).toBeLessThan(90);
  });
});
