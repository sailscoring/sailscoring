/**
 * The pages of a series as the Publishing tab and the Publish dialog list
 * them: one row per page, whatever kind of page it is and whether or not it
 * is live, with where it stands and whether it starts ticked. Pure, so the
 * rule for the ticks is tested on its own.
 *
 * Three sources meet here. The series' configuration (`PublishPage`s) says
 * which pages there are, at once. The publication says which are live and
 * where. The page states, which the server builds every page to answer, say
 * whether publishing would change each one — and name any page the
 * configuration can't: a competitor in no fleet makes an "Unknown" page.
 */

import { type PublishPage } from './publish-pages';
import type {
  PublishedPageState,
  PublishPageStatus,
  PublishResult,
  UnpublishedChanges,
  UnscoredRaceNote,
} from './types';

/** The key of the lone default page's row. Its name can be synthetic
 *  ("Default", "Unknown"), so it is known by its place instead. */
export const DEFAULT_PAGE_KEY = '@default';

/** Where a row's page stands: the server's state for it, or `empty` for a
 *  page that builds nothing yet. */
export type PageRowState = PublishedPageState | 'empty';

/** Which of several pages under one row (one per sub-series) it reads as:
 *  the one that most needs a publish. */
const STATE_PRIORITY: PublishedPageState[] = ['changed', 'unknown', 'not-published', 'up-to-date'];

export interface PageRow {
  /** Identity in the list: the page's name, or `DEFAULT_PAGE_KEY`. */
  key: string;
  /** What the row is called. */
  label: string;
  /** The page as configured; undefined for one only the server knows of. */
  page?: PublishPage;
  /** The name the server publishes it under — null when the page is to be
   *  asked for as the default page instead. */
  name: string | null;
  /** The live page's URL; null while it isn't live, and for a row standing
   *  for one page per sub-series. */
  url: string | null;
  live: boolean;
  /** Undefined until the states have been answered. */
  state?: PageRowState;
  /** Not published because the scorer left it out. */
  leftOut: boolean;
  /** Where the server would put a page not yet live, when it has said. */
  suggestedUrl: string | null;
  /** The races holding the page. */
  held: UnscoredRaceNote[];
  /** How many pages the row stands for. */
  pageCount: number;
}

export interface PageRowsInput {
  /** The pages the series is configured to publish. */
  pages: PublishPage[];
  /** What the lone default page is called. */
  defaultLabel: string;
  /** The live pages, or null before the first publish. */
  published: PublishResult['pages'] | null;
  /** Every page and where it stands, once answered. */
  states: PublishPageStatus[] | null;
  /** The states describe the series as it is now, so a page they don't name
   *  builds nothing. False while they are being asked for again. */
  statesCurrent: boolean;
  /** One page per sub-series under each row. */
  hasBlocks: boolean;
  /** The names of pages that are nobody's results. */
  extraPages: ReadonlySet<string>;
}

/** Whether a state is one a publish builds the page for. */
function builds(s: PublishPageStatus): boolean {
  return s.state !== 'leftover' && s.state !== 'retracting';
}

export function buildPageRows(input: PageRowsInput): PageRow[] {
  const { pages, defaultLabel, published, states, statesCurrent, hasBlocks, extraPages } = input;
  const built = (states ?? []).filter(builds);
  const gone = new Set((states ?? []).filter((s) => !builds(s)).flatMap((s) => (s.url ? [s.url] : [])));
  const livePages = (published ?? []).filter((p) => !gone.has(p.url));

  const rowFor = (
    base: Pick<PageRow, 'key' | 'label' | 'name'> & { page?: PublishPage },
    mine: PublishPageStatus[],
    live: PublishResult['pages'],
  ): PageRow => {
    const missing = mine.filter((m) => m.state === 'not-published');
    let state: PageRowState | undefined = STATE_PRIORITY.find((s) => mine.some((m) => m.state === s));
    if (states !== null && statesCurrent && mine.length === 0) state = 'empty';
    return {
      ...base,
      live: live.length > 0,
      url: hasBlocks ? null : (live[0]?.url ?? null),
      ...(state ? { state } : {}),
      leftOut: missing.length > 0 && missing.every((m) => m.leftOut === true),
      suggestedUrl: missing[0]?.url ?? null,
      held: mine.flatMap((m) => m.held),
      pageCount: Math.max(1, mine.length),
    };
  };

  const rows = pages.map((page): PageRow => {
    if (!page.isDefault) {
      return rowFor(
        { key: page.name, label: page.name, name: page.name, page },
        built.filter((s) => s.fleetName === page.name),
        livePages.filter((p) => p.fleetName === page.name),
      );
    }
    const asDefault = built.filter((s) => s.isDefault);
    // With a competitor in no fleet, the server has two results pages and no
    // default among them, so this one goes by its name.
    const byName = asDefault.length === 0 ? built.filter((s) => s.fleetName === page.name) : [];
    const mine = asDefault.length > 0 ? asDefault : byName;
    const urls = new Set(mine.flatMap((s) => (s.url ? [s.url] : [])));
    const live =
      states === null
        ? livePages.filter((p) => !extraPages.has(p.fleetName))
        : livePages.filter((p) => urls.has(p.url));
    return rowFor(
      { key: DEFAULT_PAGE_KEY, label: defaultLabel, name: byName.length > 0 ? page.name : null, page },
      mine,
      live,
    );
  });

  // Pages only the server knows of. Listed beside a lone results page, where
  // a publish includes them; a series with several fleets publishes by name.
  const loneRow = rows.findIndex((r) => r.key === DEFAULT_PAGE_KEY);
  if (loneRow >= 0) {
    const listed = new Set([
      ...pages.map((p) => p.name),
      ...built.filter((s) => s.isDefault).map((s) => s.fleetName),
    ]);
    const unlisted = [...new Set(built.map((s) => s.fleetName))].filter((n) => !listed.has(n));
    rows.splice(
      loneRow + 1,
      0,
      ...unlisted.map((name) =>
        rowFor(
          { key: name, label: name, name },
          built.filter((s) => s.fleetName === name),
          livePages.filter((p) => p.fleetName === name),
        ),
      ),
    );
  }
  return rows;
}

/**
 * Whether a row starts ticked: its page is new, or publishing would change
 * it. One that is up to date has nothing to publish, and one the scorer left
 * out stays out until it is ticked. A live page the server can't answer for
 * goes out, as does every page of a first publish.
 */
export function startsTicked(
  row: PageRow,
  ctx: { isPublished: boolean; states: 'loading' | 'ready' | 'failed' },
): boolean {
  if (row.state === 'empty') return false;
  if (!ctx.isPublished) return true;
  if (ctx.states === 'loading') return false;
  if (ctx.states === 'failed') return row.live;
  if (row.state === 'changed' || row.state === 'unknown') return true;
  if (row.state === 'up-to-date') return false;
  if (row.state === 'not-published') return !row.leftOut;
  // Just added, and the server hasn't been asked about it yet.
  return !row.live;
}

/**
 * Whether a published series has something new to publish: a page publishing
 * would change, put up for the first time or take down. A page the scorer
 * left out isn't counted, being off on purpose. Pages this can't be said of
 * leave it unsure: one published before its content hash was kept, and one the
 * series no longer has, which stays online as it was.
 */
export function unpublishedChanges(pages: Pick<PublishPageStatus, 'state' | 'leftOut'>[]): UnpublishedChanges {
  const due = pages.some(
    (p) => p.state === 'changed' || p.state === 'retracting' || (p.state === 'not-published' && !p.leftOut),
  );
  if (due) return 'changes';
  return pages.some((p) => p.state === 'unknown' || p.state === 'leftover') ? 'unsure' : 'none';
}

/** Said of a live page whose results have changed and weren't published. */
export const CHANGES_NOT_PUBLISHED = 'Changes not published';

/** A page as a publish left it. */
export interface PageAfterPublish {
  key: string;
  label: string;
  /** What the page says when this publish didn't include it; absent when it
   *  did. */
  note?: string;
  /** Publishing the page would put up something new. */
  due: boolean;
}

/**
 * What a publish that has just worked did with a page, given the row as it
 * stood when Publish was pressed. A page left unticked keeps what it had, so
 * a live one is still online, with older results if it had changed.
 */
export function pageAfterPublish(
  row: Pick<PageRow, 'key' | 'label' | 'live' | 'state'> & { ticked: boolean },
): PageAfterPublish {
  const { key, label, live, state, ticked } = row;
  if (ticked) return { key, label, due: false };
  if (!live || state === 'not-published') return { key, label, note: 'Not published', due: false };
  if (state === 'up-to-date') return { key, label, note: 'Up to date', due: false };
  if (state === 'changed') return { key, label, note: CHANGES_NOT_PUBLISHED, due: true };
  return { key, label, note: 'Not published this time', due: true };
}

/** The settings every page shares, as far as the series has them: one left
 *  out isn't mentioned. */
export interface PageSettings {
  /** The note on every page; '' for none. */
  note?: string;
  racesOnly?: boolean;
  fleetPages?: boolean;
  dataExport: boolean;
  trackData?: boolean;
  ratingCalculations?: boolean;
  perRaceRatings?: boolean;
}

/** What the settings are, in a line: values, not headings. */
export function describePageSettings(s: PageSettings): string {
  const note = s.note?.trim();
  const parts = [
    ...(s.note === undefined ? [] : [note ? `note “${note.length > 60 ? `${note.slice(0, 57).trimEnd()}…` : note}”` : 'no note']),
    ...(s.racesOnly === undefined ? [] : [s.racesOnly ? 'race results only' : 'standings and race results']),
    ...(s.fleetPages === undefined ? [] : [s.fleetPages ? 'a page for each fleet' : 'no fleet pages']),
    s.dataExport ? 'data export' : 'no data export',
    ...(s.trackData ? ['RaceSense track data'] : []),
    ...(s.ratingCalculations ? ['rating calculations'] : []),
    ...(s.perRaceRatings ? ['each race’s rating'] : []),
  ];
  const line = parts.join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}
