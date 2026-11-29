'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/hooks/query-keys';
import { ValidationApiError } from '@/lib/api-client';
import {
  getPageStates,
  getPublication,
  publishSeries,
  retractPublishedPage,
  unpublishSeries,
} from '@/lib/api-repository';
import { defaultPageSlug, fleetSubPath, kebab, suggestFolder } from '@/lib/publishing';
import { sharedFolderSegment } from '@/lib/published-tree';
import {
  describeGroupMembers,
  describeGroupSections,
  resolvePublishingGroups,
} from '@/lib/publishing-groups';
import {
  isExtraPage,
  resolvePublishPages,
  PRIZES_PAGE,
  type PublishPage,
} from '@/lib/publish-pages';
import {
  orphanedPageNotes,
  withPageNote,
  type NotePageRef,
} from '@/lib/page-note';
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
  PublishedPageState,
  PublishPageStatus,
  Series,
  UnscoredRaceNote,
} from '@/lib/types';
import { formatNameList, lastSegment, leftoverPagesOf, subPathOf } from './publish-format';

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '');

/** Which state a row standing for several pages reads as: the one that most
 *  needs a publish. */
const STATE_PRIORITY: PublishedPageState[] = ['changed', 'unknown', 'not-published', 'up-to-date'];

/** One page row's state in the dialog — a fleet, or a combined page (its
 *  name-keyed publishing group). A page already published is *frozen*: its
 *  sub-path is fixed (like the slug) and shown read-only. A not-yet-published
 *  page is editable, seeded with the derived default sub-path. */
interface FleetRow {
  name: string;
  frozen: boolean;
  /** Frozen pages only: the live page URL, for the link + Copy. */
  publishedUrl: string | null;
  /** Combined pages only: membership + detail summary, e.g.
   *  `all fleets · standings only`. */
  caption?: string;
}

/** A fleet listed while individual fleet pages are switched off — shown so
 *  nothing reads as vanished, but not selectable or path-editable. */
interface SuppressedRow {
  name: string;
  /** Combined page(s) the fleet appears on; empty = on none (not published). */
  groupNames: string[];
}

export interface UsePublicationInput {
  series: Series;
  fleets: Fleet[];
  /** Whether the publication is in front of the scorer: each time this turns
   *  true the publication is loaded and the selection seeded from it. */
  open: boolean;
  /** Whether the scorer can see the club's FTP servers (feature-gated +
   *  manage-workspace), so the website note can name the one in use. */
  canFtp: boolean;
  /** Where the publication is shown. The Publishing tab labels each row with
   *  its state and offers Preview; the dialog does neither. */
  context?: 'dialog' | 'tab';
  /** Whether the viewer may publish (`score`). Without it the rows are read
   *  only: the pages, their states, their URLs and Preview. */
  canPublish?: boolean;
  /** Open Preview on one page — the lone default page when `isDefault`. */
  onPreview?: (page: { fleetName: string; isDefault?: boolean }) => void;
  /** Leaving for another tab — the dialog closes itself on the way. */
  onLeave?: () => void;
  /** Whether the viewer may define extra pages here: `combined-pages`, and
   *  `manage-series` on a series that is neither archived nor final. */
  canEditPages?: boolean;
}

/**
 * A series' publication as the scorer works on it (ADR-008 Phase 9/10): what
 * is live, which pages the series publishes, which of them the next publish
 * updates and at what URLs, and the publish, Change URL, Take down and
 * Unpublish actions. Shared by the Publish dialog and the Publishing tab.
 *
 * Publish is explicit and point-in-time. The slug is editable at first
 * publish and frozen after. Per page, the scorer can choose whether to
 * publish/update it now (untick a work-in-progress fleet to skip it — an
 * already-published one keeps its current live page), and edit its URL
 * sub-path while it's unpublished (a published page's sub-path is frozen).
 * This lets a clean fleet name ("Puppeteers HPH") point at a disambiguated
 * URL segment ("tuesday-puppeteers-hph") when several series share one slug.
 */
export function usePublication({
  series,
  fleets,
  open,
  canFtp,
  context = 'dialog',
  canPublish = true,
  onPreview,
  canEditPages = false,
  onLeave,
}: UsePublicationInput) {
  const queryClient = useQueryClient();
  const updateNotes = useUpdateSeriesNotes();
  const confirm = useConfirm();
  const { has } = useFeatures();
  // Sub-series publish one page per (block, fleet) with server-derived
  // `{block}/{leaf}` paths, so the per-fleet URL editors don't apply.
  const { data: subSeriesList } = useSubSeriesBySeries(series.id);
  const hasBlocks = (subSeriesList?.length ?? 0) > 0;
  // A championship publishes its own pages rather than its round fleets' —
  // the same condition the build applies, a committed round rather than a
  // configured format. Asked for only where it can exist: a workspace
  // without the gate has no championship.
  const { data: splitState } = useSplitFleetState(series.id, {
    enabled: has('split-fleets'),
  });
  const isChampionship = (splitState?.rounds?.length ?? 0) > 0;
  // Before race one a championship publishes only its fleet assignments and
  // the entry list, so the dialog offers only those. The page list is seeded
  // once per open, so seeding waits for the races to be known.
  const { data: races } = useRacesBySeries(series.id);
  const racesKnown = races !== undefined;
  const beforeFirstRace = racesKnown && races.length === 0;
  // What this series publishes — the one derivation, shared with the build
  // and with the FTP pane below, so a destination can never offer a set of
  // pages the other doesn't. Combined pages (#255, #390) are defined on the
  // Settings tab and *reflected* here; the prize sheet (#240) and the entry
  // list (#423) arrive with their workspace features.
  const pages = resolvePublishPages({
    series,
    fleets,
    splitFleets: isChampionship,
    beforeFirstRace,
    features: { prizes: has('prizes'), entryList: has('entry-list'), schedule: has('schedule-page') },
  });
  // The lone default page, when there is one: a single-fleet series' results,
  // or a championship's standings. Its name can be synthetic ("Default",
  // "Unknown"), which is why the server takes it by flag rather than by name
  // — and why the dialog labels it generically unless the page names itself.
  const defaultPage = pages.find((p) => p.isDefault) ?? null;
  // The pages that carry a name the scorer would recognise, each with its own
  // row: everything except that lone page.
  const namedPages = pages.filter((p) => !p.isDefault);
  const pageNames = namedPages.map((p) => p.name);
  // The pages that are not a fleet's results: the prize sheet, the entry
  // list, and a championship's race-results and assignments pages. They ride
  // the publish machinery like any other page, but none of them counts when
  // asking whether a publication has results — or which live page the lone
  // results row should preview.
  const extraPageSet = new Set(pages.filter(isExtraPage).map((p) => p.name));
  // Combined-page detail, for the row captions — the group behind each page.
  const resolvedGroups = resolvePublishingGroups(series.publishingGroups, fleets);
  const [status, setStatus] = useState<PublicationStatus | null>(null);
  const [slug, setSlug] = useState('');
  // Where a first publish lands (ADR-011): a season folder — "Season: 2026,
  // Folder: spring-regatta". The season derives from the series' start date
  // (the current year for an undated series); there is no custom-slug shape,
  // only the tree.
  const [season, setSeason] = useState('');
  // What the scorer typed in Folder; null until they type, while the field
  // follows the suggestion: the series name less the chosen season, which the
  // folder already sits under, so changing the season suggests again. A block
  // series' folder is a top-level slug of its own, so it keeps the whole name:
  // there the year is what tells one season's event from another's.
  const [folderInput, setFolder] = useState<string | null>(null);
  const folder =
    folderInput ??
    (status
      ? hasBlocks
        ? status.suggestedSlug
        : suggestFolder(status.suggestedSlug, season)
      : '');
  // Selected fleet names (the set to publish) and per-fleet editable sub-paths.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [subPaths, setSubPaths] = useState<Record<string, string>>({});
  // The lone default page's editable sub-path (single-fleet series). Kept
  // separate from `subPaths` because that page's fleet name can be synthetic
  // ("Unknown") and isn't a reliable key; the server applies it by `isDefault`.
  const [singlePath, setSinglePath] = useState('standings');
  // Whether the lone default page publishes this round. Its own state because
  // it is not in `pageNames` — the dialog often cannot name it (its fleet may
  // be the synthetic "Default"/"Unknown"), which is why the server skips it by
  // flag rather than by name.
  const [loneSelected, setLoneSelected] = useState(true);
  // The scorer's explicit "publish the races that are scored" — off every time
  // the dialog opens, because it is a decision about the state of the results
  // in front of them now, not a setting.
  const [allowUnscored, setAllowUnscored] = useState(false);
  const [phase, setPhase] = useState<
    'loading' | 'idle' | 'publishing' | 'unpublishing' | 'retracting'
  >('loading');
  const [error, setError] = useState<string | null>(null);
  // How the last publish fared on the club's own site, when it went there.
  const [ftpOutcome, setFtpOutcome] = useState<FtpPublishOutcome | null>(null);
  // Which note is open in the editor, by note key — `SERIES_NOTE` for the one
  // that goes on every page. Writing a note here is a series edit like any
  // other, so the "N edits since" line above lights up the moment it is
  // saved, which is exactly the prompt to re-publish.
  const [openNote, setOpenNote] = useState<string | null>(null);
  // Which extra page's definition is open on its row, by group id.
  const [openEditor, setOpenEditor] = useState<string | null>(null);
  // Every page and whether publishing would change it, including the live
  // pages a publish no longer rebuilds — left behind by a deleted extra page
  // or a renamed fleet. Asked for separately once the publication has loaded,
  // because the server builds the series' pages to answer it; null until it
  // answers.
  const [pageStates, setPageStates] = useState<PublishPageStatus[] | null>(null);
  const leftovers = useMemo(() => leftoverPagesOf(pageStates ?? []), [pageStates]);
  /** Ask again where each page stands — after anything that changes what is
   *  live, or what a publish would build. Best-effort: without the states the
   *  rows are what they were before. */
  const refreshStates = useCallback(() => {
    getPageStates(series.id).then(setPageStates).catch(() => {});
  }, [series.id]);

  const published = status?.published ?? null;
  const isPublished = published !== null;
  const workspaceSlug = status?.workspaceSlug ?? '';

  // A single-race event's lone page is its race result (#347), so it is named
  // and served as one. A championship's lone page is its standings whatever
  // the setting says — the setting has no say over a tiered table.
  const raceResults = series.publishDetail === 'races' && !isChampionship;
  // What the lone page is called. A page that names itself ("Championship")
  // says so; a fleet's page is labelled generically, because the fleet behind
  // it is often the synthetic "Default" the series was created with.
  const lonePageLabel =
    defaultPage && defaultPage.kind !== 'fleet'
      ? defaultPage.name
      : raceResults
        ? 'Results'
        : 'Standings';

  // Derived default sub-path for an unpublished page: `standings` (or
  // `results`) for the lone default page, `prizes` / `entries` for those two
  // regardless of the fleet count (when co-publishing the server
  // disambiguates to `{series-slug}-prizes`), otherwise the kebab-cased name
  // — mirroring the server. Every other page is served at its own name, the
  // lone page's slug being the lone page's.
  const defaultSubPathFor = (page: PublishPage): string =>
    page.kind === 'prizes'
      ? 'prizes'
      : page.kind === 'entries'
        ? 'entries'
        : page.kind === 'schedule'
          ? 'schedule'
          : page.isDefault
          ? defaultPageSlug(raceResults)
          : fleetSubPath(page.name, false);
  const pageByName = new Map(pages.map((p) => [p.name, p]));
  const defaultSubPath = (name: string): string => {
    const page = pageByName.get(name);
    return page ? defaultSubPathFor(page) : fleetSubPath(name, false);
  };

  // Load publication state each time the dialog opens, and seed the per-fleet
  // selection + sub-paths from it. Syncing with the external open signal, so the
  // state writes here are expected.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    setPhase('loading');
    if (!racesKnown) return;
    let cancelled = false;
    setError(null);
    setAllowUnscored(false);
    setPageStates(null);
    getPublication(series.id)
      .then((s) => {
        if (cancelled) return;
        const pub = s.published;
        getPageStates(series.id)
          .then((pages) => {
            if (!cancelled) setPageStates(pages);
          })
          .catch(() => {});
        const publishedByName = new Map(
          (pub?.pages ?? []).map((p) => [p.fleetName, p.url]),
        );
        const initSelected = new Set<string>();
        const initSubPaths: Record<string, string> = {};
        // The dialog ticks a published series' pages from their states, once
        // they arrive (below), so it starts with none: a tick made before
        // then is the scorer's, and stays.
        const fromStates = context === 'dialog' && !!pub;
        for (const name of pageNames) {
          const isPub = publishedByName.has(name);
          // First publish: everything ticked. Re-publish: only what's already
          // live, so re-publishing never silently adds a newly-created page.
          if ((!pub || isPub) && !fromStates) initSelected.add(name);
          // Editable sub-path only for not-yet-published pages.
          if (!isPub) initSubPaths[name] = defaultSubPath(name);
        }
        setStatus(s);
        queryClient.setQueryData(queryKeys.published.status(series.id), s);
        ticked.current = false;
        setSlug(pub?.slug ?? s.suggestedSlug);
        setSeason(s.suggestedSeason);
        setFolder(null);
        setSelected(initSelected);
        setSubPaths(initSubPaths);
        setSinglePath('standings');
        // Same rule as the named pages: everything on a first publish, only
        // what is already live on a re-publish, so re-publishing never
        // silently puts out a page the scorer had left back.
        setLoneSelected(
          !fromStates &&
            (!pub || (pub.pages ?? []).some((pg) => !extraPageSet.has(pg.fleetName))),
        );
        setPhase('idle');
      })
      .catch(() => {
        if (!cancelled) setPhase('idle');
      });
    return () => {
      cancelled = true;
    };
    // Seeds once per open per series; `fleets`/`defaultSubPath` are stable for a
    // given series, and listing them would re-seed (wiping edits) on every
    // parent re-render that hands us a fresh array identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, series.id, racesKnown]);

  // Every open starts with no news from an earlier publish.
  useEffect(() => {
    if (!open) return;
    setFtpOutcome(null);
  }, [open]);
  /* eslint-enable react-hooks/set-state-in-effect */

  /** What each non-fleet page is, for the row's caption — shared by the
   *  multi-fleet row list and the extra-page rows of a single-fleet series. */
  const captionByName = (() => {
    const captions = new Map(
      resolvedGroups.map((r) => [
        r.group.name.trim(),
        r.group.sectionAxisId != null
          ? `${describeGroupSections(r.group, series.subdivisionAxes ?? [])} · standings only`
          : `${describeGroupMembers(r)} · ${r.group.detail === 'standings' ? 'standings only' : 'full detail'}${
              r.group.detail !== 'standings' && r.group.raceGrid ? ' · race grid' : ''
            }`,
      ]),
    );
    if (pages.some((p) => p.kind === 'prizes')) {
      const prizeCount = series.prizes?.length ?? 0;
      captions.set('Prizes', `prize list · ${prizeCount} prize${prizeCount === 1 ? '' : 's'}`);
    }
    return captions;
  })();

  /** The unscored races each page would carry, by page name — from the page
  *  states, which match them to pages the way a publish does: a fleet page
  *  answers for its own fleet, a combined page for the fleets it carries,
  *  and the prize sheet for every fleet. A series with sub-series has a page
  *  per block under one name, so their races are gathered once. */
  const unscoredByPage = useMemo(() => {
    const byPage = new Map<string, UnscoredRaceNote[]>();
    for (const p of pageStates ?? []) {
      if (p.held.length === 0) continue;
      const held = byPage.get(p.fleetName) ?? [];
      for (const race of p.held) {
        if (!held.some((h) => h.fleetId === race.fleetId && h.raceLabel === race.raceLabel)) held.push(race);
      }
      byPage.set(p.fleetName, held);
    }
    return byPage;
  }, [pageStates]);
  /** The unscored races held by the pages going out this round — what the
   *  dialog has to say something about, and nothing more: a gap on a page the
   *  scorer left unticked is not holding this publish up. The lone default
   *  page of a single-fleet series is not in `pageNames`, so it is asked about
   *  through its own selection flag, exactly as the publish call reports it. */
  const heldNow = [
    ...new Map(
      [...unscoredByPage]
        .filter(([name]) => (pageNames.includes(name) ? selected.has(name) : loneSelected))
        .flatMap(([, held]) => held)
        .map((race) => [`${race.fleetId}\u0000${race.raceLabel}`, race] as const),
    ).values(),
  ];
  const heldSelected = heldNow.length > 0;

  const rows: FleetRow[] = (() => {
    const publishedByName = new Map(
      (published?.pages ?? []).map((p) => [p.fleetName, p.url]),
    );
    return pageNames.map((name) => ({
      name,
      frozen: publishedByName.has(name),
      publishedUrl: publishedByName.get(name) ?? null,
      ...(captionByName.has(name) ? { caption: captionByName.get(name)! } : {}),
    }));
  })();

  // Fleets while individual pages are off: listed dimmed so the scorer sees
  // where each fleet went — its combined page(s), or a warning when no
  // combined page covers it (it isn't published at all).
  const suppressedRows: SuppressedRow[] = (() => {
    // A championship's round fleets are internal — they are not fleets whose
    // page went missing, so they are not listed as such.
    if (isChampionship) return [];
    const published = new Set(
      pages.filter((p) => p.kind === 'fleet').map((p) => p.fleetId),
    );
    const combinedIds = new Set(pages.filter((p) => p.kind === 'combined').map((p) => p.groupId));
    return fleets
      .filter((f) => !published.has(f.id))
      .map((f) => ({
        name: f.name,
        groupNames: resolvedGroups
          .filter((r) => combinedIds.has(r.group.id) && r.fleets.some((m) => m.id === f.id))
          .map((r) => r.group.name.trim()),
      }));
  })();

  // The sub-path each row resolves to (frozen path, or the editable value).
  const segmentFor = (row: FleetRow): string =>
    row.frozen ? lastSegment(row.publishedUrl ?? '') : (subPaths[row.name] ?? '');

  // The slug a first publish will use: the season's URL form, with pages
  // under the event folder — except a block series, whose `{block}/{page}`
  // pages already use both path segments: its folder becomes its own
  // top-level slug, filed under the season via the folder's season pin.
  // Frozen once published.
  const seasonMode = !isPublished;
  const effectiveSlug = isPublished ? slug : hasBlocks ? folder.trim() : kebab(season);
  // The folder prefix pages land under. Before first publish it's the Folder
  // field; once published it derives from the frozen page URLs, so the
  // preview names the folder and a later-added page lands inside it.
  // Sub-series pages already use their block segment, so a block series
  // publishes its `{block}/{fleet}` pages directly under its slug.
  const publishedFolder = useMemo(() => {
    if (!published) return null;
    return sharedFolderSegment(published.pages.map((p) => subPathOf(p.url)));
  }, [published]);
  const folderPrefix = hasBlocks
    ? ''
    : isPublished
      ? (publishedFolder ?? '')
      : folder.trim();
  const urlPrefix = `${APP_URL}/p/${workspaceSlug}/${effectiveSlug || '…'}`;
  const pagesPrefix = `${urlPrefix}${folderPrefix ? `/${folderPrefix}` : ''}`;

  // A single-fleet series has one default page. Its sub-path is editable before
  // first publish (seeded `standings`) and frozen after — the same lifecycle as a
  // multi-fleet row, just without the per-fleet selection. Sending it explicitly
  // keeps the URL WYSIWYG: the server no longer silently renames it to the series
  // slug when the page co-publishes into a shared slug.
  const multiFleet = defaultPage === null;

  // Leftover pages are listed in a section of their own, so the lone results
  // row never previews one or offers to re-path it.
  const leftoverUrls = new Set(leftovers.map((p) => p.url));

  // The publication's live results pages when there are several in single-page
  // mode (a championship's standings + race-results + assignments); null means
  // one page and the `singlePreview` link renders alone. Blocks link their
  // index instead, and the prizes page keeps its dedicated row.
  const publishedResultPages = (() => {
    if (hasBlocks) return null;
    const live = (published?.pages ?? []).filter(
      (p) => !extraPageSet.has(p.fleetName) && !leftoverUrls.has(p.url),
    );
    return live.length > 1 ? live : null;
  })();

  // The single default page once published — the server's actual live page, used
  // for the frozen read-only link + Copy.
  const singlePreview = (() => {
    // The prize sheet and the competitor list have their own rows below — the
    // preview is the results page. A publication that is *only* those (an
    // entry list published before race one) has no results page to preview,
    // and the lone row is left out rather than repeating a row below it.
    const page = published?.pages.find(
      (p) => !extraPageSet.has(p.fleetName) && !leftoverUrls.has(p.url),
    );
    if (published && !page) return null;
    return {
      fleetName: page?.fleetName ?? fleets[0]?.name ?? 'Standings',
      // With sub-series there are several pages; link the series index that
      // lists them all rather than one block's page. In season mode the lone
      // page lives at the folder itself.
      url: hasBlocks
        ? urlPrefix
        : (page?.url ??
          `${urlPrefix}/${folderPrefix ? `${folderPrefix}/` : ''}${singlePath || 'standings'}`),
    };
  })();


  // Client-side guard so the button reflects what the server would reject. The
  // single default page needs a non-empty sub-path while it's still editable
  // (unpublished); once published its path is frozen and always valid. For the
  // multi-fleet UI, the pages that will be live afterwards are the ticked ones
  // plus any already-published fleet (which stays live even when unticked) — we
  // need at least one, with distinct sub-paths.
  const prizesFrozen = (published?.pages ?? []).some((p) => p.fleetName === PRIZES_PAGE);

  /** Whether a page of this name is already live (its URL frozen). */
  const frozenPage = (name: string) =>
    (published?.pages ?? []).some((p) => p.fleetName === name);

  // Pages listed beneath the lone results page of a single-fleet series: the
  // extra pages defined for it (#390) and the prize sheet. A multi-fleet
  // series lists all of these as ordinary rows above instead.
  const extraPageNames = multiFleet ? [] : pageNames;

  const validation = useMemo(() => {
    if (seasonMode) {
      if (!season) return 'Choose a season.';
      if (!folder.trim()) return 'Give the event a folder.';
    }
    if (!multiFleet) {
      // The prize sheet and any axis-sectioned page make even a single-fleet
      // series multi-page: each needs an (editable) sub-path of its own,
      // present and distinct from the results page and from each other.
      const ticked = extraPageNames.filter(
        (name) => selected.has(name) && !frozenPage(name),
      );
      for (const name of ticked) {
        if (!(subPaths[name] ?? '')) {
          return name === PRIZES_PAGE ? 'Give the prize list a URL.' : `Give “${name}” a URL.`;
        }
      }
      // Something has to go out. A page already live counts: leaving it
      // unticked keeps it up rather than taking it down.
      const liveAfter =
        (loneSelected || (isPublished && singlePreview !== null)) ||
        extraPageNames.some((name) => selected.has(name) || frozenPage(name));
      if (!liveAfter) return 'Select at least one page to publish.';
      if (isPublished || hasBlocks) return null;
      if (!loneSelected) return null;
      if (!singlePath) return 'Give the page a URL.';
      const seenExtra = new Set([singlePath]);
      for (const name of ticked) {
        const seg = subPaths[name];
        if (seenExtra.has(seg)) {
          return name === PRIZES_PAGE && seg === singlePath
            ? 'The prize list and the results page share a URL. Make them unique.'
            : `Two pages share the URL “${seg}”. Make them unique.`;
        }
        seenExtra.add(seg);
      }
      return null;
    }
    const live = rows.filter((r) => r.frozen || selected.has(r.name));
    if (live.length === 0) return 'Select at least one fleet to publish.';
    if (hasBlocks) return null; // paths are server-derived per block
    const seen = new Set<string>();
    for (const r of live) {
      const seg = segmentFor(r);
      if (!seg) return `Give “${r.name}” a URL.`;
      if (seen.has(seg)) return `Two fleets share the URL “${seg}”. Make them unique.`;
      seen.add(seg);
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiFleet, isPublished, hasBlocks, singlePath, rows, selected, subPaths, published, seasonMode, season, folder, loneSelected, extraPageNames, singlePreview]);

  const pendingEdits = published
    ? Math.max(0, (series.version ?? 1) - published.publishedVersion)
    : 0;

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.name));

  // Whether the scorer has changed the ticks since the publication loaded:
  // the dialog's ticks follow the page states when they arrive, but never
  // over a choice already made.
  const ticked = useRef(false);

  /** Tick or untick the lone default page, as the scorer does it. */
  function tickLone(on: boolean) {
    ticked.current = true;
    setLoneSelected(on);
  }

  function toggle(name: string) {
    ticked.current = true;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function toggleAll() {
    ticked.current = true;
    setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.name)));
  }

  // ---- Notes (#511) ----
  //
  // A block series is left out: this dialog lists one row per fleet across
  // every sub-series ("one page per sub-series"), so no row here names the
  // page a note would land on. Preview enumerates them, and is where a block
  // series' notes are written.
  const canNote = has('page-notes') && !hasBlocks;
  const SERIES_NOTE = '@every-page';

  function saveNote(page: NotePageRef | null, text: string) {
    updateNotes.mutate({
      id: series.id,
      notes:
        page === null
          ? () => ({ seriesNote: text })
          : (s) => ({ pageNotes: withPageNote(s.pageNotes, page, text) }),
    });
    setOpenNote(null);
  }

  /** The lone results page's note identity — keyed by `isDefault`, since its
   *  fleet name here may be the synthetic "Default" or "Unknown". */
  const lonePageRef: NotePageRef = { fleetName: lonePageLabel, isDefault: true };

  // Notes filed against pages this series no longer builds — a renamed fleet
  // leaves one behind. Kept in the file rather than dropped, and surfaced
  // here once so they can be cleared.
  const orphanNotes = canNote
    ? orphanedPageNotes(series.pageNotes, [
        ...pageNames.map((name) => ({ fleetName: name })),
        ...(multiFleet ? [] : [lonePageRef]),
      ])
    : [];

  // The pages that go to the club's own site when published: those with an
  // FTP path. Shown to everyone who can publish, since publishing is what
  // sends them; only the FTP tab, for those who can see the server, sets them.
  const ftpPaths = has('ftp-upload') ? configuredFtpPaths(pages, series) : {};
  const ftpPageNames = pages.filter((p) => ftpPaths[p.key]).map((p) =>
    p.isDefault && p.kind === 'fleet' ? lonePageLabel : p.name,
  );
  // The server they go to, by name where the viewer can see the list; else
  // the one the series last uploaded to.
  const { data: ftpServers } = useFtpServers({ enabled: canFtp && ftpPageNames.length > 0 });
  // Where each page goes on the club's site, set on the Publishing tab's
  // rows by those who can see the server.
  const ftp = useFtpPaths(series, pages, context === 'tab' && canFtp && has('ftp-upload'));
  const ftpServer = ftpServers?.find((s) => s.id === resolveFtpServerId(ftpServers, series));
  const ftpHostLabel = ftpServer?.host || series.ftpHost || 'your website';
  const ftpServerMissing = ftpServers !== undefined && !ftpServer;
  /** A page as the FTP outcome names it: the lone page by the dialog's label
   *  for it, a block's page with its block. */
  const outcomeLabel = (p: { fleetName: string; subSeriesName?: string }): string => {
    const name = p.fleetName === defaultPage?.name && defaultPage.kind === 'fleet' ? lonePageLabel : p.fleetName;
    return p.subSeriesName ? `${p.subSeriesName} · ${name}` : name;
  };

  async function handlePublish() {
    setPhase('publishing');
    setError(null);
    setFtpOutcome(null);
    try {
      // Multi-fleet: send the selection, plus sub-path overrides for the editable
      // (unfrozen) fleets in it. Only send a path the scorer actually changed —
      // leaving the default lets the server derive it. Single-fleet first publish:
      // send the lone page's sub-path explicitly so its URL is exactly what the
      // dialog shows, never the server's silent shared-slug rename. Re-publish
      // sends neither (the path is frozen). The slug is honoured only on first publish.
      // Whether the server needs telling where the lone results page goes:
      // it is going out, and has no frozen path to reuse — a first publish, or
      // a page held back until now.
      const needsDefaultPath =
        !multiFleet && !hasBlocks && loneSelected && (!isPublished || singlePreview === null);
      let selection: {
        fleets?: string[];
        subPaths?: Record<string, string>;
        defaultSubPath?: string;
        defaultPage?: boolean;
      } = {};
      if (multiFleet) {
        const fleetNames = rows.filter((r) => selected.has(r.name)).map((r) => r.name);
        const overrides: Record<string, string> = {};
        if (!hasBlocks) {
          for (const r of rows) {
            if (r.frozen || !selected.has(r.name)) continue;
            const seg = segmentFor(r);
            if (seg !== defaultSubPath(r.name)) overrides[r.name] = seg;
          }
        }
        selection = { fleets: fleetNames, subPaths: overrides };
      } else if (extraPageNames.length > 0) {
        // A prize sheet or an axis-sectioned page makes a single-fleet series
        // multi-page. The lone fleet page's name can be synthetic and unknown
        // here, so it can't go
        // in `fleets` — name what to leave out instead (`prizes: false` for the
        // prize sheet, `skipPages` for the rest), and pass each extra page's
        // sub-path override when edited.
        const overrides: Record<string, string> = {};
        const skipPages: string[] = [];
        for (const name of extraPageNames) {
          if (!selected.has(name)) {
            skipPages.push(name);
            continue;
          }
          const seg = subPaths[name] ?? '';
          if (!frozenPage(name) && seg !== defaultSubPath(name)) overrides[name] = seg;
        }
        selection = {
          ...(skipPages.includes(PRIZES_PAGE) ? { prizes: false } : {}),
          ...(skipPages.some((n) => n !== PRIZES_PAGE)
            ? { skipPages: skipPages.filter((n) => n !== PRIZES_PAGE) }
            : {}),
          ...(Object.keys(overrides).length > 0 ? { subPaths: overrides } : {}),
          ...(!isPublished && !hasBlocks ? { defaultSubPath: singlePath } : {}),
        };
      } else if (!isPublished && !hasBlocks) {
        selection = { defaultSubPath: singlePath };
      }
      // Unticking the lone results page leaves it out this round; a live one
      // carries over untouched, exactly as an unticked fleet does.
      if (!multiFleet && !loneSelected) {
        selection = { ...selection, defaultPage: false };
        delete selection.defaultSubPath;
      } else if (needsDefaultPath) {
        // Ticked, but never published: the server has no frozen path to reuse,
        // so say where it goes. (First publish already set this above.)
        selection = { ...selection, defaultSubPath: singlePath };
      }
      // Season mode (ADR-011): pages land under the event folder — every
      // editable page gets an explicit prefixed override, and a lone results
      // page lives at the folder itself.
      if (folderPrefix) {
        if (multiFleet) {
          const overrides: Record<string, string> = {};
          for (const r of rows) {
            if (r.frozen || !selected.has(r.name)) continue;
            overrides[r.name] = `${folderPrefix}/${segmentFor(r)}`;
          }
          selection = { ...selection, subPaths: overrides };
        } else {
          if (needsDefaultPath) {
            // `standings` (or whatever the scorer typed) under the folder.
            selection.defaultSubPath = `${folderPrefix}/${singlePath}`;
          }
          for (const name of extraPageNames) {
            if (!selected.has(name) || frozenPage(name)) continue;
            selection.subPaths = {
              ...(selection.subPaths ?? {}),
              [name]: `${folderPrefix}/${subPaths[name] || defaultSubPath(name)}`,
            };
          }
        }
      }
      // The server builds the pages from the saved series, so a note or a
      // setting still being saved has to land first.
      await settleSeriesSaves(queryClient);
      const result = await publishSeries(series.id, {
        ...(isPublished
          ? {}
          : {
              slug: effectiveSlug,
              season,
              ...(folderPrefix ? { folder: folderPrefix } : {}),
            }),
        ...selection,
        ...(allowUnscored ? { allowUnscorable: true } : {}),
      });
      // The server freezes the slug it actually used — the season, in season
      // mode — which is not the name-derived suggestion this state was seeded
      // with. Adopt it, or the published preview reads the suggestion back as
      // the top-level segment.
      setSlug(result.slug);
      // The outcome is news about this publish, not part of the publication.
      const { ftp, ...publication } = result;
      setStatus((s) => {
        const next = s ? { ...s, published: publication } : s;
        if (next) queryClient.setQueryData(queryKeys.published.status(series.id), next);
        return next;
      });
      setFtpOutcome(ftp ?? null);
      setPhase('idle');
      // A publish that rebuilds a leftover page's slot drops it, so ask again.
      refreshStates();
    } catch (e) {
      setPhase('idle');
      if (e instanceof ValidationApiError) {
        const issues = e.issues as
          | {
              code?: string;
              sharedWith?: string[];
              fleetName?: string;
              races?: { fleetName: string; raceNumber: number; raceName?: string; option?: string }[];
            }
          | undefined;
        if (issues?.code === 'unscorable-race') {
          const list = (issues.races ?? []).map(
            (r) =>
              `${r.fleetName} Race ${r.raceNumber}${r.raceName ? ` (${r.raceName})` : ''}${
                r.option === 'CC' ? ' — the start has no course' : ' — the start records no course distance'
              }`,
          );
          setError(
            `Not published: ${formatNameList(list)} cannot be scored under the fleet's ORC option, so nobody in ${
              list.length === 1 ? 'it' : 'them'
            } is scored. Enter the course on the race's start, or change the race's scoring option.`,
          );
          return;
        }
        if (issues?.code === 'slug-shared') {
          // Publishing into a season joins silently; this fires when the
          // top-level URL (a block series' folder, or a season's URL form)
          // collides with an unrelated existing slug.
          setError(
            `That URL is already used by ${formatNameList(issues.sharedWith ?? [])}. Pick a different ${hasBlocks ? 'folder' : 'season label'}.`,
          );
          return;
        }
        if (issues?.code === 'subpath-collision') {
          // Same disambiguation seed for the single default page if it still
          // carries the bare `standings` default that just collided.
          if (!multiFleet && singlePath === 'standings' && status?.suggestedSlug) {
            setSinglePath(status.suggestedSlug);
          }
          setError(
            issues.fleetName
              ? `The URL for “${issues.fleetName}” clashes with another fleet at this slug. Change it, then try again.`
              : 'A fleet URL clashes with another at this slug. Change it, then try again.',
          );
          return;
        }
        if (issues?.code === 'invalid-subpath') {
          setError(
            issues.fleetName
              ? `The URL for “${issues.fleetName}” is invalid — use lowercase letters and numbers, separated by hyphens.`
              : 'A fleet URL is invalid — use lowercase letters and numbers, separated by hyphens.',
          );
          return;
        }
        if (issues?.code === 'no-fleets-selected') {
          setError('Select at least one fleet to publish.');
          return;
        }
        if (issues?.code === 'invalid-slug') {
          setError('Use lowercase letters and numbers, separated by hyphens.');
          return;
        }
      }
      setError(e instanceof Error ? e.message : 'Publish failed.');
    }
  }

  /**
   * Change a live page's URL. The sub-path is frozen for as long as the page is
   * live, so this takes that one page down — the rest of the publication stays
   * up — and hands its old segment back to the editor it has just unfrozen. The
   * page returns, at whatever the scorer types, on the next publish.
   */
  async function handleChangeUrl(
    label: string,
    url: string,
    reseed: (segment: string) => void,
  ) {
    if (!published) return;
    // The only live page is the publication: taking it down frees the slug,
    // withdraws the data file and puts the dialog back to a first publish.
    // That is Unpublish, and it is the next button along.
    const onlyPage = `“${label}” is the only published page, so changing its URL means taking the whole publication down. Use Unpublish, then publish again at the new URL.`;
    if (published.pages.length === 1) {
      setError(onlyPage);
      return;
    }
    const ok = await confirm({
      title: `Change the URL for “${label}”?`,
      description:
        'The page goes offline now and comes back at its new URL when you publish again. Every other page stays live throughout.',
      confirmLabel: 'Take the page down',
      destructive: true,
    });
    if (!ok) return;
    setPhase('retracting');
    setError(null);
    try {
      await retractPublishedPage(series.id, subPathOf(url));
      setStatus((s) =>
        s?.published
          ? {
              ...s,
              published: {
                ...s.published,
                pages: s.published.pages.filter((p) => p.url !== url),
              },
            }
          : s,
      );
      refreshStates();
      // Seed the now-editable field with the segment the page just had: the
      // scorer is shortening a URL, not composing one from nothing.
      reseed(lastSegment(url));
      setPhase('idle');
    } catch (e) {
      setPhase('idle');
      if (
        e instanceof ValidationApiError &&
        (e.issues as { code?: string } | undefined)?.code === 'last-page'
      ) {
        setError(onlyPage);
        return;
      }
      setError(e instanceof Error ? e.message : 'Taking the page down failed.');
    }
  }

  /**
   * Take down one live page, leaving the rest of the publication up.
   *
   * A page the series no longer builds (no `reseed`) is gone for good:
   * publishing never updates it again, so nothing brings it back. A page the
   * series still builds becomes a page not yet published — unticked, so the
   * next publish leaves it down, with its old URL seeded in case it is ticked
   * again — which is `reseed`'s job.
   */
  async function handleTakeDown(label: string, url: string, reseed?: (segment: string) => void) {
    if (!published) return;
    const onlyPage = `“${label}” is the only published page, so taking it down means taking the whole publication down. Use Unpublish.`;
    if (published.pages.length === 1) {
      setError(onlyPage);
      return;
    }
    const ok = await confirm({
      title: `Take “${label}” down?`,
      description: reseed
        ? 'The page goes offline now and is removed from the links on the other pages. It stays down until you tick it and publish again.'
        : 'The page goes offline now and is removed from the links on the other pages. Publishing will not bring it back.',
      confirmLabel: 'Take the page down',
      destructive: true,
    });
    if (!ok) return;
    setPhase('retracting');
    setError(null);
    try {
      await retractPublishedPage(series.id, subPathOf(url));
      setStatus((s) =>
        s?.published
          ? {
              ...s,
              published: {
                ...s.published,
                pages: s.published.pages.filter((p) => p.url !== url),
              },
            }
          : s,
      );
      reseed?.(lastSegment(url));
      refreshStates();
      setPhase('idle');
    } catch (e) {
      setPhase('idle');
      if (
        e instanceof ValidationApiError &&
        (e.issues as { code?: string } | undefined)?.code === 'last-page'
      ) {
        setError(onlyPage);
        return;
      }
      setError(e instanceof Error ? e.message : 'Taking the page down failed.');
    }
  }

  async function handleUnpublish() {
    const ok = await confirm({
      title: `Unpublish “${series.name}”?`,
      description: 'The public page stops working and its URL frees up.',
      confirmLabel: 'Unpublish',
      destructive: true,
    });
    if (!ok) return;
    setPhase('unpublishing');
    setError(null);
    try {
      await unpublishSeries(series.id);
      // Back to the first-publish state: the slug input returns, pre-filled
      // with the suggestion, and every page ticked again.
      setStatus((s) => {
        const next = s ? { ...s, published: null } : s;
        if (next) queryClient.setQueryData(queryKeys.published.status(series.id), next);
        return next;
      });
      setSlug(status?.suggestedSlug ?? '');
      setSelected(new Set(pageNames));
      setSubPaths(
        Object.fromEntries(pageNames.map((name) => [name, defaultSubPath(name)])),
      );
      setSinglePath('standings');
      refreshStates();
      setPhase('idle');
    } catch (e) {
      setPhase('idle');
      setError(e instanceof Error ? e.message : 'Unpublish failed.');
    }
  }

  const loaded = phase !== 'loading';

  // A page that appears while the publication is open — an extra page added
  // or renamed on the tab — gets the URL a page of its name would have, and
  // is ticked when nothing is published yet, as every page is on a first
  // publish. Once published it waits to be ticked, like any new page.
  const seededNames = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!loaded) {
      seededNames.current = null;
      return;
    }
    if (seededNames.current === null) {
      seededNames.current = new Set(pageNames);
      return;
    }
    const fresh = pageNames.filter((name) => !seededNames.current!.has(name));
    if (fresh.length === 0) return;
    for (const name of fresh) seededNames.current.add(name);
    const live = new Set((published?.pages ?? []).map((p) => p.fleetName));
    const unpublished = fresh.filter((name) => !live.has(name));
    setSubPaths((prev) => ({
      ...Object.fromEntries(unpublished.map((name) => [name, defaultSubPath(name)])),
      ...prev,
    }));
    if (!isPublished) {
      setSelected((prev) => new Set([...prev, ...unpublished]));
    }
    // Keyed on the page names: the rest is read as it stands when they change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, pageNames.join('\u0000')]);

  // An edit — a note written here, a result entered on another tab — can
  // change what a publish would build, so the states are asked for again.
  // Only once loaded: the open itself asks.
  const version = series.version ?? 1;
  useEffect(() => {
    if (open && loaded) refreshStates();
    // Keyed on the version alone: a load or a publish asks for itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  // In the dialog, a published series' ticks follow the page states once they
  // arrive: the pages publishing would change, and those published before
  // changes were tracked, go out; a page that is up to date keeps its
  // "provisional as of" time, and a page not yet published waits for the
  // Publishing tab. Once per load, and not over a choice already made.
  const statesApplied = useRef(false);
  useEffect(() => {
    if (!loaded) statesApplied.current = false;
  }, [loaded]);
  useEffect(() => {
    if (context !== 'dialog' || !isPublished || !pageStates || statesApplied.current) return;
    statesApplied.current = true;
    if (ticked.current) return;
    const due = (s: PublishedPageState | undefined) => s === 'changed' || s === 'unknown';
    setSelected(new Set(pageNames.filter((name) => due(stateOf(name)))));
    setLoneSelected(due(stateOf(null)));
    // Applied when the states arrive; the rest is read as it stands then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageStates, loaded]);

  /** Where a row's page stands: `null` names the lone default page. A row
   *  stands for several pages on a series with sub-series (one per block), so
   *  it reads as its most pressing one. Undefined until the states arrive,
   *  and for a row the series builds no page for yet. */
  function stateOf(name: string | null): PublishedPageState | undefined {
    const states = (pageStates ?? []).filter(
      (p) =>
        p.state !== 'leftover' &&
        p.state !== 'retracting' &&
        (name === null ? p.isDefault : p.fleetName === name),
    );
    for (const s of STATE_PRIORITY) if (states.some((p) => p.state === s)) return s;
    return undefined;
  }

  const isLoading = phase === 'loading';
  const isPublishing = phase === 'publishing';
  const isUnpublishing = phase === 'unpublishing';
  const isRetracting = phase === 'retracting';

  // Publish can't be pressed while anything is in flight, while a first
  // publish has nowhere to go, or while a ticked page is held and the scorer
  // hasn't said to publish without the race. Unticking the held page clears
  // that as surely as the checkbox does — both are the decision the server
  // would otherwise make for them at the worst moment to hear it.
  const publishBlocked =
    isLoading ||
    isPublishing ||
    isUnpublishing ||
    isRetracting ||
    (!isPublished && !season) ||
    (heldSelected && !allowUnscored) ||
    validation !== null;

  return {
    series,
    context,
    canPublish,
    onPreview,
    canEditPages,
    canFtp,
    tickLone,
    onLeave,
    ftp,
    openEditor,
    setOpenEditor,
    publishBlocked,
    fleets,
    SERIES_NOTE,
    allSelected,
    allowUnscored,
    beforeFirstRace,
    canNote,
    captionByName,
    defaultPage,
    defaultSubPath,
    defaultSubPathFor,
    effectiveSlug,
    error,
    extraPageNames,
    extraPageSet,
    folder,
    folderPrefix,
    frozenPage,
    ftpHostLabel,
    ftpOutcome,
    ftpPageNames,
    ftpPaths,
    ftpServer,
    ftpServerMissing,
    ftpServers,
    handleChangeUrl,
    handlePublish,
    handleTakeDown,
    handleUnpublish,
    has,
    hasBlocks,
    heldNow,
    heldSelected,
    isChampionship,
    isLoading,
    isPublished,
    isPublishing,
    isRetracting,
    isUnpublishing,
    leftoverUrls,
    leftovers,
    lonePageLabel,
    lonePageRef,
    loneSelected,
    multiFleet,
    namedPages,
    openNote,
    orphanNotes,
    outcomeLabel,
    pageByName,
    pageNames,
    pages,
    pagesPrefix,
    pendingEdits,
    phase,
    prizesFrozen,
    published,
    publishedFolder,
    publishedResultPages,
    raceResults,
    races,
    racesKnown,
    resolvedGroups,
    rows,
    saveNote,
    season,
    seasonMode,
    segmentFor,
    selected,
    setAllowUnscored,
    setError,
    setFolder,
    setFtpOutcome,
    pageStates,
    refreshStates,
    stateOf,
    setLoneSelected,
    setOpenNote,
    setPhase,
    setSeason,
    setSelected,
    setSinglePath,
    setSlug,
    setStatus,
    setSubPaths,
    singlePath,
    singlePreview,
    slug,
    splitState,
    status,
    subPaths,
    subSeriesList,
    suppressedRows,
    toggle,
    toggleAll,
    unscoredByPage,
    updateNotes,
    urlPrefix,
    validation,
    workspaceSlug,
  };
}

export type Publication = ReturnType<typeof usePublication>;
