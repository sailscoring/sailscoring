'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/hooks/query-keys';
import { usePublicationStatus } from '@/hooks/use-published';
import { ValidationApiError } from '@/lib/api-client';
import {
  getPageStates,
  getPublication,
  movePublishedPage,
  publishSeries,
  retractPublishedPage,
  unpublishSeries,
} from '@/lib/api-repository';
import { defaultPageSlug, fleetSubPath, kebab, suggestFolder } from '@/lib/publishing';
import { sharedFolderSegment } from '@/lib/published-tree';
import { groupApplies, resolvePublishingGroups } from '@/lib/publishing-groups';
import { isExtraPage, resolvePublishPages, PRIZES_PAGE, type PublishPage } from '@/lib/publish-pages';
import {
  buildPageRows,
  DEFAULT_PAGE_KEY,
  pageAfterPublish,
  startsTicked,
  type PageAfterPublish,
  type PageRow,
} from '@/lib/publish-rows';
import { orphanedPageNotes, withPageNote, type NotePageRef } from '@/lib/page-note';
import { useSubSeriesBySeries } from '@/hooks/use-sub-series';
import { useSplitFleetState } from '@/hooks/use-split-fleets';
import { useRacesBySeries } from '@/hooks/use-races';
import { settleSeriesSaves, useUpdateSeriesNotes } from '@/hooks/use-series';
import { useConfirm } from '@/components/confirm-dialog';
import { useFeatures } from '@/components/features-provider';
import { configuredFtpPaths, resolveFtpServerId } from '@/lib/ftp-publish';
import { useFtpServers } from '@/hooks/use-ftp-servers';
import { useFtpPaths } from './use-ftp-paths';
import type {
  Fleet,
  FtpPublishOutcome,
  PublicationStatus,
  PageStates,
  PublishingGroup,
  PublishPageStatus,
  PublishResult,
  Series,
} from '@/lib/types';
import {
  describePublishFailure,
  formatNameList,
  lastSegment,
  plural,
  subPathOf,
} from './publish-format';

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '');

/** A row of the page list, as the scorer works on it. */
export interface PublicationRow extends PageRow {
  /** Whether the next publish updates the page. */
  ticked: boolean;
  /** The last segment of its URL: the live page's, or where it would go. */
  path: string;
  /** The page's identity for its note. */
  noteRef: NotePageRef;
  /** The definition behind an added page. */
  group?: PublishingGroup;
}

/** A fleet with no page of its own while fleet pages are off. */
export interface SuppressedFleet {
  name: string;
  /** The added pages the fleet is on; empty when it is on none. */
  groupNames: string[];
  /** Its page is still live, and the next publish takes it down. */
  retracting: PublishResult['pages'][number] | null;
}

/** What the last publish from here put out, until something else changes. */
export interface JustPublished {
  title: string;
  /** The URL to send people: the one page's, or the event's. */
  url: string;
  /** Every page there was to publish, as it was listed, and whether it went. */
  pages: PageAfterPublish[];
}

export interface UsePublicationInput {
  series: Series;
  fleets: Fleet[];
  /** Whether the publication is in front of the scorer: each time this turns
   *  true the publication is loaded afresh and the ticks start over. */
  open: boolean;
  /** Whether the scorer can see the club's FTP servers (feature-gated +
   *  manage-workspace), so the website note can name the one in use. */
  canFtp: boolean;
  /** Whether the viewer may publish (`score`). Without it the list is read
   *  only: the pages, their states, their URLs and Preview. */
  canPublish?: boolean;
  /** Whether the viewer may add and define pages here: `combined-pages`, and
   *  `manage-series` on a series that is neither archived nor final. */
  canEditPages?: boolean;
}

/**
 * A series' publication as the scorer works on it: what is live, the pages
 * the series publishes and where each stands, which of them the next publish
 * updates, and the publish, change URL and unpublish actions. Shared by the
 * Publish dialog and the Publishing tab, which read the same publication and
 * page states, so what one does the other shows.
 *
 * Publish is explicit and point-in-time. New and changed pages start ticked
 * (`startsTicked`), and a tick the scorer makes or clears stands until the
 * next publish. A page left unticked keeps what it has: a live one stays as
 * it is, and one not published stays off.
 */
export function usePublication({
  series,
  fleets,
  open,
  canFtp,
  canPublish = true,
  canEditPages = false,
}: UsePublicationInput) {
  const queryClient = useQueryClient();
  const updateNotes = useUpdateSeriesNotes();
  const confirm = useConfirm();
  const { has } = useFeatures();
  const seriesId = series.id;
  const statusKey = queryKeys.published.status(seriesId);
  const statesKey = queryKeys.published.pageStates(seriesId);

  // Sub-series publish one page per (block, fleet) with server-derived
  // `{block}/{leaf}` paths, so a page's URL isn't the scorer's to set.
  const { data: subSeriesList } = useSubSeriesBySeries(seriesId);
  const hasBlocks = (subSeriesList?.length ?? 0) > 0;
  // A championship publishes its own pages rather than its round fleets' —
  // the same condition the build applies, a committed round rather than a
  // configured format. Asked for only where it can exist: a workspace
  // without the gate has no championship.
  const { data: splitState } = useSplitFleetState(seriesId, { enabled: has('split-fleets') });
  const isChampionship = (splitState?.rounds?.length ?? 0) > 0;
  // Before race one a championship publishes only its fleet assignments and
  // the entry list.
  const { data: races } = useRacesBySeries(seriesId);
  const beforeFirstRace = races !== undefined && races.length === 0;

  // What this series publishes — the one derivation, shared with the build.
  const pages = resolvePublishPages({
    series,
    fleets,
    splitFleets: isChampionship,
    beforeFirstRace,
    features: { prizes: has('prizes'), entryList: has('entry-list'), schedule: has('schedule-page') },
  });
  const defaultPage = pages.find((p) => p.isDefault) ?? null;
  // A single-race event's lone page is its race result (#347), so it is named
  // and served as one. A championship's lone page is its standings whatever
  // the setting says — the setting has no say over a tiered table.
  const raceResults = series.publishDetail === 'races' && !isChampionship;
  // What the lone page is called. A page that names itself ("Championship")
  // says so; a fleet's page is labelled generically, because the fleet behind
  // it is often the synthetic "Default" the series was created with.
  const defaultLabel =
    defaultPage && defaultPage.kind !== 'fleet' ? defaultPage.name : raceResults ? 'Results' : 'Standings';

  // ---- What is live, and where each page stands ----

  // The publication is loaded afresh each time it is opened: someone else may
  // have published since. Until then nothing is shown rather than what was
  // true last time, which is what the ticks would be made from.
  const { data: status } = usePublicationStatus(open ? seriesId : null);
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const [allowUnscored, setAllowUnscored] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ftpOutcome, setFtpOutcome] = useState<FtpPublishOutcome | null>(null);
  const [justPublished, setJustPublished] = useState<JustPublished | null>(null);
  // The ticks the scorer has made or cleared, by row; every other row's tick
  // follows its page.
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  // Where the first publish goes: the season (null while it follows the
  // suggestion), the folder within it likewise, and the last URL segments
  // set by hand, by row.
  const [seasonInput, setSeasonInput] = useState<string | null>(null);
  const [folderInput, setFolderInput] = useState<string | null>(null);
  const [pathEdits, setPathEdits] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<'idle' | 'publishing' | 'working'>('idle');

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setOpenedAt(null);
    setError(null);
    setFtpOutcome(null);
    setJustPublished(null);
    setAllowUnscored(false);
    setChoices({});
    setPathEdits({});
    setSeasonInput(null);
    setFolderInput(null);
    const now = Date.now();
    void queryClient
      .fetchQuery({ queryKey: statusKey, queryFn: () => getPublication(seriesId), staleTime: 0 })
      .catch(() => {})
      .then(() => {
        if (!cancelled) setOpenedAt(now);
      });
    void queryClient.invalidateQueries({ queryKey: statesKey });
    return () => {
      cancelled = true;
    };
    // Once per open per series.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, seriesId]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Every page and whether publishing would change it. Asked for on its own,
  // because the server builds every page to answer.
  const statesQuery = useQuery<PageStates>({
    queryKey: statesKey,
    queryFn: () => getPageStates(seriesId),
    enabled: open,
    staleTime: Infinity,
    retry: 1,
  });
  const answered = openedAt !== null && statesQuery.data !== undefined && statesQuery.dataUpdatedAt >= openedAt;
  const states = answered ? statesQuery.data!.pages : null;
  const statesPhase: 'loading' | 'ready' | 'failed' = answered
    ? 'ready'
    : statesQuery.isError && !statesQuery.isFetching
      ? 'failed'
      : 'loading';
  const refreshStates = useCallback(
    () => queryClient.invalidateQueries({ queryKey: queryKeys.published.pageStates(seriesId) }),
    [queryClient, seriesId],
  );
  /** Say at once what an action did to the pages, then ask the server.
   *  `publishedAt` is the publication's time when the action changed it. */
  const patchStates = useCallback(
    async (patch: (pages: PublishPageStatus[]) => PublishPageStatus[], publishedAt?: number | null) => {
      const key = queryKeys.published.pageStates(seriesId);
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<PageStates>(key, (prev) =>
        prev
          ? { ...prev, pages: patch(prev.pages), ...(publishedAt === undefined ? {} : { publishedAt }) }
          : prev,
      );
      void refreshStates();
    },
    [queryClient, seriesId, refreshStates],
  );
  const setPublished = useCallback(
    (published: PublishResult | null) =>
      queryClient.setQueryData<PublicationStatus>(queryKeys.published.status(seriesId), (s) =>
        // An answer about the publication as it was is no answer now.
        s ? { ...s, published, checked: null } : s,
      ),
    [queryClient, seriesId],
  );

  // An edit — a note written here, a result entered on another tab — can
  // change what a publish would build, so the states are asked for again.
  const version = series.version ?? 1;
  const [askedVersion, setAskedVersion] = useState(version);
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (askedVersion === version) return;
    setAskedVersion(version);
    if (open) void refreshStates();
  }, [askedVersion, version, open, refreshStates]);
  /* eslint-enable react-hooks/set-state-in-effect */
  // Whether the states answer for the series as it stands here, so that a
  // page they don't name builds nothing rather than being too new to know.
  const saving = useIsMutating() > 0;
  const statesCurrent =
    answered && !statesQuery.isFetching && !statesQuery.isError && !saving && askedVersion === version;

  const isLoading = openedAt === null || races === undefined || status === undefined;
  const published = status?.published ?? null;
  const isPublished = published !== null;
  const workspaceSlug = status?.workspaceSlug ?? '';

  // ---- Where the pages go (ADR-011) ----

  const season = seasonInput ?? status?.suggestedSeason ?? '';
  // The folder follows the suggestion until it is set: the series name less
  // the season it already sits under. A block series' folder is a top-level
  // slug of its own, so it keeps the whole name: there the year is what tells
  // one season's event from another's.
  const suggestedFolderFor = (label: string): string =>
    status ? (hasBlocks ? status.suggestedSlug : suggestFolder(status.suggestedSlug, label)) : '';
  const folder = folderInput ?? suggestedFolderFor(season);
  // The slug a first publish will use: the season's URL form, with pages
  // under the event folder — except a block series, whose `{block}/{page}`
  // pages already use both path segments: its folder becomes its own
  // top-level slug, filed under the season via the folder's season pin.
  // Frozen once published.
  const slugFor = (label: string, name: string) => (hasBlocks ? name : kebab(label));
  const effectiveSlug = published ? published.slug : slugFor(season, folder);
  // The folder pages land under; once published it derives from the frozen
  // page URLs, so a page added later lands inside it.
  const publishedFolder = useMemo(
    () => (published ? sharedFolderSegment(published.pages.map((p) => subPathOf(p.url))) : null),
    [published],
  );
  const folderPrefix = hasBlocks ? '' : published ? (publishedFolder ?? '') : folder;
  const addressOf = (slug: string, prefix: string) =>
    `${APP_URL}/p/${workspaceSlug}/${slug || '…'}${prefix ? `/${prefix}` : ''}`;
  /** The event's own URL, which lists its pages. */
  const eventUrl = addressOf(effectiveSlug, folderPrefix);
  /** What the event's URL would be under another season and folder. */
  const previewEventUrl = (label: string, name: string) =>
    addressOf(slugFor(label, name), hasBlocks ? '' : name);

  // ---- The pages ----

  // Derived default for a page not yet live: `standings` (or `results`) for
  // the lone default page, `prizes` / `entries` / `schedule` for those, and
  // the page's own name otherwise — mirroring the server.
  const defaultPathFor = (row: PageRow): string => {
    if (row.key === DEFAULT_PAGE_KEY) return defaultPageSlug(raceResults);
    const kind = row.page?.kind;
    return kind === 'prizes' || kind === 'entries' || kind === 'schedule' ? kind : fleetSubPath(row.label, false);
  };
  const groupById = new Map((series.publishingGroups ?? []).map((g) => [g.id, g]));

  const rows: PublicationRow[] = buildPageRows({
    pages,
    defaultLabel,
    published: published?.pages ?? null,
    states,
    statesCurrent,
    hasBlocks,
    extraPages: new Set(pages.filter(isExtraPage).map((p) => p.name)),
  }).map((row) => ({
    ...row,
    ticked:
      row.state !== 'empty' &&
      (choices[row.key] ?? startsTicked(row, { isPublished, states: statesPhase })),
    path: row.url
      ? lastSegment(row.url)
      : (pathEdits[row.key] ??
        // Outside a folder the server may have to tell the page apart from
        // another series', and says where it would go.
        (published && !folderPrefix && row.suggestedUrl ? lastSegment(row.suggestedUrl) : defaultPathFor(row))),
    noteRef:
      row.key === DEFAULT_PAGE_KEY
        ? { fleetName: row.label, isDefault: true }
        : { fleetName: row.name ?? row.label },
    ...(row.page?.groupId ? { group: groupById.get(row.page.groupId) } : {}),
  }));
  const tickedRows = rows.filter((r) => r.ticked);
  const tickable = rows.filter((r) => r.state !== 'empty');
  const pageCountOf = (list: PageRow[]) => list.reduce((n, r) => n + r.pageCount, 0);

  // Live pages a publish never updates again: left by a deleted page, or a
  // renamed fleet or page.
  const leftovers = (states ?? []).filter((p) => p.state === 'leftover' && p.url);
  // Live fleet pages the next publish takes down, fleet pages being off.
  const retracting = (states ?? []).filter((p) => p.state === 'retracting' && p.url);

  // Fleets while fleet pages are off: listed so that none reads as having
  // vanished. A championship's round fleets are internal, and aren't.
  const resolvedGroups = resolvePublishingGroups(series.publishingGroups, fleets);
  const suppressed: SuppressedFleet[] = (() => {
    if (isChampionship) return [];
    const withPage = new Set(pages.filter((p) => p.kind === 'fleet').map((p) => p.fleetId));
    const onPage = new Set(pages.flatMap((p) => (p.groupId ? [p.groupId] : [])));
    return fleets
      .filter((f) => !withPage.has(f.id))
      .map((f) => {
        const live = retracting.find((p) => p.fleetName === f.name);
        return {
          name: f.name,
          groupNames: resolvedGroups
            .filter((r) => onPage.has(r.group.id) && r.fleets.some((m) => m.id === f.id))
            .map((r) => r.group.name.trim()),
          retracting: live ? { fleetName: live.fleetName, url: live.url! } : null,
        };
      });
  })();
  // Added pages that make no page: every fleet on them has been deleted.
  const groupsWithPage = new Set(pages.flatMap((p) => (p.groupId ? [p.groupId] : [])));
  const incomplete = isChampionship
    ? []
    : (series.publishingGroups ?? []).filter(
        (g) => !groupsWithPage.has(g.id) && groupApplies(g, fleets.length > 1),
      );

  // ---- The URL to give out ----

  // A series with one page gives that page's own URL; with several, the
  // event's, which lists them.
  const address = (() => {
    if (justPublished) return justPublished.url;
    if (hasBlocks) return eventUrl;
    if (published) return published.pages.length === 1 ? published.pages[0].url : eventUrl;
    return tickable.length === 1 ? `${eventUrl}/${tickable[0].path}` : eventUrl;
  })();

  // ---- Ticks ----

  const settle = () => {
    setError(null);
    setJustPublished(null);
    setFtpOutcome(null);
  };
  function toggle(key: string) {
    settle();
    const row = rows.find((r) => r.key === key);
    if (row) setChoices((prev) => ({ ...prev, [key]: !row.ticked }));
  }
  const allTicked = tickable.length > 0 && tickable.every((r) => r.ticked);
  function toggleAll() {
    settle();
    setChoices(Object.fromEntries(tickable.map((r) => [r.key, !allTicked])));
  }
  /** Tick a page that has just been defined, whatever its name was before. */
  function tickPage(name: string) {
    settle();
    setChoices((prev) => ({ ...prev, [name]: true }));
  }

  /** The races holding the ticked pages — a gap on a page left unticked is
   *  not holding this publish up. */
  const heldNow = [
    ...new Map(
      tickedRows.flatMap((r) => r.held).map((race) => [`${race.fleetId}\u0000${race.raceLabel}`, race] as const),
    ).values(),
  ];

  // ---- Notes (#511) ----
  //
  // A block series' rows each stand for several pages, so none names the page
  // a note would land on. Preview shows them one at a time, and is where a
  // block series' notes are written.
  const canNote = has('page-notes') && !hasBlocks && canPublish;
  /** Save a page's note. `was` is the page under the name it had, when it is
   *  being given another: its note goes with it. */
  function savePageNote(page: NotePageRef, text: string, was?: NotePageRef) {
    updateNotes.mutate({
      id: seriesId,
      notes: (s) => ({
        pageNotes: withPageNote(was ? withPageNote(s.pageNotes, was, '') : s.pageNotes, page, text),
      }),
    });
  }
  function saveSeriesNote(text: string) {
    updateNotes.mutate({ id: seriesId, notes: () => ({ seriesNote: text }) });
  }
  // Notes left by a page that has since been renamed or deleted. Kept in the
  // file rather than dropped, and listed so they can be cleared.
  const orphanNotes = has('page-notes') && !hasBlocks
    ? orphanedPageNotes(series.pageNotes, rows.map((r) => r.noteRef))
    : [];
  function removeNote(key: string) {
    updateNotes.mutate({
      id: seriesId,
      notes: (s) => ({ pageNotes: (s.pageNotes ?? []).filter((n) => n.page !== key) }),
    });
  }

  // ---- The club's own website ----

  // Pages with an FTP path go to the club's site when published. Said to
  // everyone who can publish, since publishing is what sends them; set only
  // by those who can see the server.
  const ftpPaths = has('ftp-upload') ? configuredFtpPaths(pages, series) : {};
  const labelOfPage = (p: PublishPage) => (p.isDefault ? defaultLabel : p.name);
  const mapped = pages.filter((p) => ftpPaths[p.key]);
  /** The ticked pages that go to the club's site too. */
  const ftpPageNames = mapped
    .filter((p) => tickedRows.some((row) => row.key === (p.isDefault ? DEFAULT_PAGE_KEY : p.name)))
    .map(labelOfPage);
  const { data: ftpServers } = useFtpServers({ enabled: canFtp && mapped.length > 0 });
  const ftp = useFtpPaths(series, pages, canFtp && has('ftp-upload'));
  const ftpServer = ftpServers?.find((s) => s.id === resolveFtpServerId(ftpServers, series));
  const ftpHostLabel = ftpServer?.host || series.ftpHost || 'your website';
  const ftpServerMissing = ftpServers !== undefined && !ftpServer;
  /** A page as the FTP outcome names it: the lone page by its label here, a
   *  block's page with its block. */
  const outcomeLabel = (p: { fleetName: string; subSeriesName?: string }): string => {
    const name = p.fleetName === defaultPage?.name && defaultPage.kind === 'fleet' ? defaultLabel : p.fleetName;
    return p.subSeriesName ? `${p.subSeriesName} · ${name}` : name;
  };

  // ---- Publish ----

  /** Why the server refused, where it said. */
  function refusal(e: unknown): string | null {
    if (!(e instanceof ValidationApiError)) return null;
    const issues = e.issues as
      | {
          code?: string;
          sharedWith?: string[];
          fleetName?: string;
          races?: { fleetName: string; raceNumber: number; raceName?: string; option?: string }[];
        }
      | undefined;
    const pageName = issues?.fleetName ? outcomeLabel({ fleetName: issues.fleetName }) : null;
    switch (issues?.code) {
      case 'unscorable-race': {
        const list = (issues.races ?? []).map(
          (r) =>
            `${r.fleetName} Race ${r.raceNumber}${r.raceName ? ` (${r.raceName})` : ''}${
              r.option === 'CC' ? ' — the start has no course' : ' — the start records no course distance'
            }`,
        );
        return `Couldn’t publish. ${formatNameList(list)} cannot be scored under the fleet’s ORC option. Enter the course on the race’s start, or change the race’s scoring option.`;
      }
      case 'slug-shared':
        // Publishing into a season joins silently; this fires when the
        // top-level URL (a block series' folder, or a season's URL form)
        // collides with an unrelated existing slug.
        return `Couldn’t publish. ${formatNameList(issues.sharedWith ?? [])} already uses that URL. Change the ${hasBlocks ? 'folder' : 'season'}.`;
      case 'subpath-collision':
        return `Couldn’t publish. Another page already has the URL${pageName ? ` for ${pageName}` : ''}. Change it and try again.`;
      case 'invalid-subpath':
        return `Couldn’t publish. The URL${pageName ? ` for ${pageName}` : ''} isn’t valid. Change it and try again.`;
      case 'no-fleets-selected':
        return 'Couldn’t publish. Tick at least one page.';
      case 'invalid-slug':
        return 'Couldn’t publish. The folder can have only lowercase letters, numbers and hyphens.';
      default:
        return null;
    }
  }

  async function handlePublish() {
    const going = tickedRows;
    setPhase('publishing');
    settle();
    try {
      // Which pages, and where the new ones go. A series with several fleets
      // names what to publish; one with a lone results page, which it often
      // can't name, says what to leave out. Under a folder every new page is
      // sent its path, so it lands exactly where the list says.
      const byName = defaultPage === null;
      const named = (list: PublicationRow[]) => list.flatMap((r) => (r.name === null ? [] : [r.name]));
      const loneRow = rows.find((r) => r.key === DEFAULT_PAGE_KEY && r.name === null);
      const subPaths: Record<string, string> = {};
      let defaultSubPath: string | undefined;
      for (const r of going) {
        if (hasBlocks || r.live) continue;
        if (!folderPrefix && pathEdits[r.key] === undefined) continue;
        const path = folderPrefix ? `${folderPrefix}/${r.path}` : r.path;
        if (r.name === null) defaultSubPath = path;
        else subPaths[r.name] = path;
      }
      const skipPages = byName ? [] : named(rows.filter((r) => !r.ticked));
      // The server builds the pages from the saved series, so a note or a
      // setting still being saved has to land first.
      await settleSeriesSaves(queryClient);
      const { ftp: outcome, ...result } = await publishSeries(seriesId, {
        ...(isPublished
          ? {}
          : { slug: effectiveSlug, season, ...(folderPrefix ? { folder: folderPrefix } : {}) }),
        ...(byName ? { fleets: named(going) } : {}),
        ...(skipPages.includes(PRIZES_PAGE) ? { prizes: false } : {}),
        ...(skipPages.length > 0 ? { skipPages } : {}),
        ...(loneRow && !loneRow.ticked ? { defaultPage: false } : {}),
        ...(Object.keys(subPaths).length > 0 ? { subPaths } : {}),
        ...(defaultSubPath !== undefined ? { defaultSubPath } : {}),
        ...(allowUnscored ? { allowUnscorable: true } : {}),
      });
      setPublished(result);
      const goingKeys = new Set(going.map((r) => r.key));
      const rowKeyOf = (p: { fleetName: string; isDefault?: boolean }) =>
        rows.some((r) => r.key === p.fleetName) ? p.fleetName : DEFAULT_PAGE_KEY;
      await patchStates((prev) =>
        prev
          .filter((p) => p.state !== 'retracting')
          .map((p) =>
            p.state === 'leftover'
              ? p
              : goingKeys.has(rowKeyOf(p))
                ? { ...p, state: 'up-to-date' as const, leftOut: false }
                : p.state === 'not-published'
                  ? { ...p, leftOut: true }
                  : p,
          ),
        result.publishedAt,
      );
      // Every tick starts over, except on a page the club's site missed:
      // publishing it again is the retry.
      const missed = outcome ? [...(outcome.failed ? [outcome.failed] : []), ...outcome.notAttempted] : [];
      setChoices(Object.fromEntries(missed.map((p) => [rowKeyOf(p), true])));
      setPathEdits((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !goingKeys.has(key))));
      setFtpOutcome(outcome ?? null);
      setJustPublished({
        ...describePublished(going, result),
        pages: rows.filter((r) => r.state !== 'empty').map(pageAfterPublish),
      });
    } catch (e) {
      // A second series in the same folder finds `standings` taken: offer the
      // series' own name instead.
      const code = e instanceof ValidationApiError ? (e.issues as { code?: string } | undefined)?.code : undefined;
      const lone = going.find((r) => r.key === DEFAULT_PAGE_KEY);
      if (code === 'subpath-collision' && lone && !lone.live && lone.path === 'standings' && status?.suggestedSlug) {
        const name = status.suggestedSlug;
        setPathEdits((prev) => ({ ...prev, [DEFAULT_PAGE_KEY]: name }));
        setError(
          `Couldn’t publish. Another page already has that URL, so ${lone.label} will go to /${name} instead. Publish again, or change its URL.`,
        );
        return;
      }
      setError(refusal(e) ?? describePublishFailure('publish', e));
    } finally {
      setPhase('idle');
    }
  }

  /** What to say of a publish that has just worked, and which URL it is
   *  about: the page itself when only one went out. */
  function describePublished(going: PublicationRow[], result: PublishResult): Omit<JustPublished, 'pages'> {
    const count = pageCountOf(going);
    const prefix = hasBlocks ? '' : (sharedFolderSegment(result.pages.map((p) => subPathOf(p.url))) ?? '');
    const all = result.pages.length === 1 && !hasBlocks ? result.pages[0].url : addressOf(result.slug, prefix);
    if (count === 0) return { title: `Unpublished ${plural(retracting.length, 'page')}`, url: all };
    const [only] = going;
    if (count > 1 || hasBlocks || result.pages.length === 1) {
      return { title: `Published ${plural(count, 'page')}`, url: all };
    }
    const own = only.url ?? result.pages.find((p) => lastSegment(p.url) === only.path)?.url;
    return { title: `Published ${only.label}`, url: own ?? all };
  }

  // ---- One page's URL ----

  /** Why a URL segment can't be this page's, or null when it can. */
  function pathProblem(key: string, segment: string): string | null {
    if (!segment) return 'Enter a URL for the page.';
    if (kebab(segment) !== segment) return 'Use lowercase letters, numbers and single hyphens.';
    if (rows.some((r) => r.key !== key && r.path === segment)) return 'Another page already has that URL.';
    return null;
  }

  /** Give a page another URL: at once for a live page, whose old one stops
   *  working, or for when it is first published. Returns what went wrong. */
  async function changePageUrl(row: PublicationRow, segment: string): Promise<string | null> {
    const problem = pathProblem(row.key, segment);
    if (problem) return problem;
    if (segment === row.path) return null;
    settle();
    if (!row.url) {
      setPathEdits((prev) => ({ ...prev, [row.key]: segment }));
      return null;
    }
    const from = row.url;
    try {
      const result = await movePublishedPage(seriesId, subPathOf(from), segment);
      const to = result.pages.find((p) => p.fleetName === (published?.pages.find((q) => q.url === from)?.fleetName))?.url;
      setPublished(result);
      await patchStates((prev) => prev.map((p) => (p.url === from && to ? { ...p, url: to } : p)));
      return null;
    } catch (e) {
      const code = e instanceof ValidationApiError ? (e.issues as { code?: string } | undefined)?.code : undefined;
      if (code === 'subpath-collision') return 'Another page already has that URL.';
      if (code === 'invalid-subpath') return 'Use lowercase letters, numbers and single hyphens.';
      return describePublishFailure('change the URL', e);
    }
  }

  /** Where a first publish goes. The folder keeps following the suggestion
   *  while it is what the suggestion says. */
  function changeLocation(label: string, name: string) {
    settle();
    setSeasonInput(label);
    setFolderInput(name === suggestedFolderFor(label) ? null : name);
  }

  // ---- Unpublish ----

  /** Unpublish one live page, leaving the others up. The series' only live
   *  page is the publication, so that unpublishes the series. */
  async function handleUnpublishPage(label: string, url: string, key?: string) {
    const ok = await confirm({
      title: `Unpublish ${label}?`,
      description: 'Its link will stop working.',
      confirmLabel: 'Unpublish page',
      destructive: true,
    });
    if (!ok || !published) return;
    settle();
    setPhase('working');
    try {
      if (published.pages.length === 1) {
        await unpublishSeries(seriesId);
        startOver();
      } else {
        await retractPublishedPage(seriesId, subPathOf(url));
        setPublished({ ...published, pages: published.pages.filter((p) => p.url !== url) });
        // It stays off until it is ticked, and goes back where it was.
        if (key !== undefined) {
          setPathEdits((prev) => ({ ...prev, [key]: lastSegment(url) }));
          setChoices((prev) => ({ ...prev, [key]: false }));
        }
        await patchStates((prev) =>
          prev.flatMap((p) =>
            p.url !== url
              ? [p]
              : p.state === 'leftover' || p.state === 'retracting'
                ? []
                : [{ ...p, state: 'not-published' as const, leftOut: true }],
          ),
        );
      }
    } catch (e) {
      setError(describePublishFailure(`unpublish ${label}`, e));
    } finally {
      setPhase('idle');
    }
  }

  /** Back to before the first publish: everything ticked, nothing live. */
  function startOver() {
    setPublished(null);
    setChoices({});
    setPathEdits({});
    void patchStates(() => [], null);
  }

  async function handleUnpublishSeries() {
    const count = published?.pages.length ?? 0;
    const ok = await confirm({
      title: `Unpublish ${series.name}?`,
      description: count === 1 ? 'Its link will stop working.' : `The links to all ${count} pages will stop working.`,
      confirmLabel: 'Unpublish series',
      destructive: true,
    });
    if (!ok) return;
    settle();
    setPhase('working');
    try {
      await unpublishSeries(seriesId);
      startOver();
    } catch (e) {
      setError(describePublishFailure('unpublish', e));
    } finally {
      setPhase('idle');
    }
  }

  const isPublishing = phase === 'publishing';
  const busy = phase !== 'idle';
  const publishCount = pageCountOf(tickedRows);
  // A publish with nothing ticked still takes down the fleet pages that are
  // to come down.
  const hasWork = publishCount > 0 || retracting.length > 0;
  const publishBlocked = isLoading || busy || !hasWork || (heldNow.length > 0 && !allowUnscored);

  return {
    series,
    fleets,
    canPublish,
    canEditPages,
    canFtp,
    has,
    isLoading,
    isPublished,
    isPublishing,
    busy,
    published,
    justPublished,
    error,
    statesPhase,
    hasBlocks,

    rows,
    suppressed,
    leftovers,
    incomplete,
    retracting,
    allTicked,
    someTicked: tickedRows.length > 0,
    toggle,
    toggleAll,
    tickPage,

    publishCount,
    hasWork,
    publishBlocked,
    handlePublish,
    heldNow,
    allowUnscored,
    setAllowUnscored,

    address,
    eventUrl,
    season,
    folder,
    seasons: status?.seasons ?? [],
    suggestedFolderFor,
    previewEventUrl,
    changeLocation,
    changePageUrl,
    handleUnpublishPage,
    handleUnpublishSeries,

    canNote,
    savePageNote,
    saveSeriesNote,
    orphanNotes,
    removeNote,

    ftp,
    ftpHostLabel,
    ftpOutcome,
    ftpPageNames,
    ftpServerMissing,
    outcomeLabel,
    pages,
    labelOfPage,
  };
}

export type Publication = ReturnType<typeof usePublication>;
