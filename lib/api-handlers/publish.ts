import 'server-only';

import { BadRequestError, NotFoundError } from '@/app/api/v1/_lib/handler';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';
import { deletePublishedHtml, putPublishedHtml } from '@/lib/blob-storage';
import { mapWithConcurrency } from '@/lib/concurrency';
import { recordActivity } from '@/lib/activity-log';
import { createRepos } from '@/lib/postgres-repository';
import { captureRevision, sealOpenRevisions } from '@/lib/revision-log';
import {
  contentHash,
  deriveSeriesSlug,
  kebab,
  publicationSubPath,
  publishedBlobKey,
  relativeSubPath,
} from '@/lib/publishing';
import {
  deletePublished,
  getPublishedById,
  getPublishedBySeries,
  getPublishedGroupByWorkspaceSlug,
  getPublishedPlacings,
  getPublishedSeasonTree,
  getSeriesName,
  keepPublicationCheck,
  listPublishedForWorkspace,
  pinPublishedFolderLabelIfAbsent,
  savePublished,
  upsertPublishedFolder,
} from '@/lib/published-repository';
import { eventFolderOf, seasonLikeSlug } from '@/lib/published-tree';
import { groupApplies, producesPage, resolvePublishingGroups } from '@/lib/publishing-groups';
import { coverageOf, followPages, groupCoverage } from '@/lib/published-placings';
import { CHAMPIONSHIP_PAGE, RACE_RESULTS_PAGE, SCORING_NOTES_PAGE } from '@/lib/publish-pages';
import { unpublishedChanges } from '@/lib/publish-rows';
import { isAuxiliaryPage } from '@/lib/published-index';
import { readCourseBackground } from '@/lib/course-cards/backgrounds-server';
import { buildFleetHtmlFiles, type FleetHtmlBuild, type FleetHtmlFile } from '@/lib/results-export';
import type { FtpUploader } from '@/lib/scupper';
import { publishToFtp } from './publish-ftp';
import { pageContentHash } from '@/lib/publish-page-hash';
import type { UnscorableRace } from '@/lib/results-export';
import type { ExportRepos } from '@/lib/public-export';
import { publicationFacts } from '@/lib/public-api/facts';
import { withPublicationLock } from '@/lib/publication-lock';
import { deleteReplacedFiles } from '@/lib/replaced-files';
import { publishedPageKey } from '@/lib/public-api/published-view';
import { deletePublishedView, writePublishedView } from '@/lib/public-api/store';
import type {
  Fleet,
  LeftOutPage,
  PageStates,
  PublicationStatus,
  PublishResult,
  PublishedListItem,
  PublishedPageState,
  PublishedSeries,
  PublishedSeriesPage,
  PublishPageStatus,
  Series,
  UnscoredRaceNote,
} from '@/lib/types';
import type { MovePageInput, PublishInput } from '@/lib/validation/publish';

const MAX_SLUG_LENGTH = 60;

// Pages upload (and superseded blobs delete) concurrently rather than one
// round-trip at a time — a 40+ page season otherwise takes tens of seconds.
// Capped well under Vercel Blob's per-second advanced-operation budget (Pro:
// 75/s) so several scorers publishing at once share the limit comfortably; on
// the Hobby plan (15/s) a large or concurrent publish can still 429, which is
// why production publishing assumes Pro (see DEPLOY.md).
const PUBLISH_BLOB_CONCURRENCY = 16;

/** A slug or sub-path: lowercase alphanumerics in hyphen-separated runs, no
 *  leading/trailing/double hyphens, capped length. Shared by the series slug,
 *  the per-fleet sub-path overrides, and ranking slugs — same character set,
 *  same limit. */
export function isValidSlugSegment(value: string): boolean {
  return value.length <= MAX_SLUG_LENGTH && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function appBase(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '');
}

function toResult(
  workspaceSlug: string,
  published: PublishedSeries,
): PublishResult {
  const base = `${appBase()}/p/${workspaceSlug}/${published.slug}`;
  return {
    slug: published.slug,
    publishedAt: published.publishedAt,
    publishedVersion: published.publishedVersion,
    pages: published.pages.map((p) => ({
      fleetName: p.fleetName,
      ...(p.subSeriesName ? { subSeriesName: p.subSeriesName } : {}),
      url: `${base}/${p.subPath}`,
    })),
    ...(published.dataSubPath
      ? { dataUrl: `${base}/${published.dataSubPath}` }
      : {}),
  };
}

/** Display names of the other publications sharing a slug, for the
 *  `slug-shared` confirmation. An orphan (its series deleted) has no live name,
 *  so it reads as a leftover snapshot. */
async function contributorNames(others: PublishedSeries[]): Promise<string[]> {
  const names: string[] = [];
  for (const p of others) {
    const name = p.seriesId ? await getSeriesName(p.seriesId) : null;
    names.push(name ?? '(deleted series)');
  }
  return names;
}

export function exportReposFor(workspaceId: string): ExportRepos {
  const repos = createRepos({ workspaceId });
  return {
    seriesRepo: repos.series,
    competitorRepo: repos.competitors,
    raceRepo: repos.races,
    fleetRepo: repos.fleets,
    subSeriesRepo: repos.subSeries,
    finishRepo: repos.finishes,
    raceStartRepo: repos.raceStarts,
    raceRatingOverrideRepo: repos.raceRatingOverrides,
    logoRepo: repos.logos,
    splitFleets: {
      async get(seriesId: string) {
        const config = await repos.splitRounds.getConfig(seriesId);
        if (!config) return null;
        return { config, rounds: await repos.splitRounds.listBySeries(seriesId) };
      },
    },
  };
}

/**
 * How a publish runs, beyond what the request body says.
 *
 * `rebuildOnly` re-renders a publication's live pages exactly as they stand
 * and nothing else — the operator re-publish pass, which brings pages
 * published by an older renderer up to date without waiting for the scorer.
 * The page set is taken from the publication rather than the request, and
 * the build must reproduce it key for key: a page the current build would
 * add (a feature enabled since) or no longer produces is rejected with
 * `page-set-changed` instead of quietly changing what is public. The pages
 * keep the original publish's "provisional as of" stamp and the publication
 * keeps its published-at time, since neither the results nor the act of
 * publishing them is new. No revision is pinned either — the content is what
 * the scorer's last deliberate publish already captured, so a second
 * `publish` milestone would attribute to them a change they did not make.
 */
export interface PublishOptions {
  rebuildOnly?: boolean;
  /** Stand-ins for the scupper relay and the pause between attempts, for
   *  tests of the upload to a club's own site. */
  ftpUpload?: FtpUploader;
  ftpSleep?: (ms: number) => Promise<void>;
}

/** Pages are identified by (sub-series, fleet) — a series with blocks
 *  publishes one page per block per fleet; a blockless one per fleet. */
function pageKey(p: { fleetName: string; subSeriesName?: string }): string {
  return `${p.subSeriesName ?? ''}\u0000${p.fleetName}`;
}

function leftOutPage(p: LeftOutPage): LeftOutPage {
  return {
    fleetName: p.fleetName,
    ...(p.subSeriesName ? { subSeriesName: p.subSeriesName } : {}),
  };
}

/** Where a publish lands, resolved before anything is built: the series, its
 *  current publication, the publication's id and slug, the folder its pages'
 *  breadcrumb climbs to, and the other publications sharing the slug. */
interface PublicationTarget {
  series: Series;
  existing: PublishedSeries | null;
  id: string;
  slug: string;
  breadcrumbFolder: string | null;
  others: PublishedSeries[];
}

async function resolvePublicationTarget(
  workspace: WorkspaceContext,
  seriesId: string,
  input: PublishInput,
  opts: PublishOptions,
  // Off for a question about the pages rather than a publish: before the
  // first publish the Season and Folder decide the slug, not the name.
  { validateSlug = true }: { validateSlug?: boolean } = {},
): Promise<PublicationTarget> {
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  const series = await repos.series.get(seriesId);
  if (!series) throw new NotFoundError('series');

  const existing = await getPublishedBySeries(seriesId);
  if (opts.rebuildOnly && !existing) {
    throw new BadRequestError('series is not published', { code: 'not-published' });
  }

  // Resolve the slug up front — it depends only on the series name, the existing
  // publication, and the requested slug, not on the rendered HTML. Doing it
  // before the build lets each fleet page carry a `← {series}` breadcrumb up to
  // its series index `/p/{ws}/{slug}` (the slug is frozen, so the link is stable
  // across re-publishes and doesn't perturb the content hash).
  let id: string;
  let slug: string;
  if (existing) {
    // Re-publish: slug is frozen.
    id = existing.id;
    slug = existing.slug;
  } else {
    // First publish: derive or accept a slug.
    const requested = input.slug?.trim();
    slug = requested ? requested : deriveSeriesSlug(series.name);
    if (validateSlug && !isValidSlugSegment(slug)) {
      throw new BadRequestError('invalid slug', { code: 'invalid-slug' });
    }
    id = crypto.randomUUID();
  }

  // The breadcrumb on every page climbs to the publication's own index: its
  // event folder when it has exactly one (ADR-011), else the bare slug. On
  // first publish the folder comes from the request; on re-publish it derives
  // from the frozen pages, so the breadcrumb never moves.
  const breadcrumbFolder = existing
    ? eventFolderOf(existing.pages)
    : (input.folder?.trim() || null);

  // Other publications sharing this slug (the slug is a shared namespace), with
  // this series' own row excluded. Drives the join confirmation and the
  // sub-path collision guard — both apply to first publish and re-publish.
  const others = (
    await getPublishedGroupByWorkspaceSlug(workspace.workspaceId, slug)
  ).filter((p) => p.seriesId !== seriesId);


  return { series, existing, id, slug, breadcrumbFolder, others };
}

/**
 * Everything a publish yields before anything is stored: each page's path,
 * the built pages (the Schedule page rendered again with links to the results
 * pages it will sit beside), which of them this publish rebuilds and which
 * live pages it carries or retracts. Uploads nothing, so the page-state
 * request can ask exactly what a publish would build.
 */
interface PublicationPlan {
  subPathFor: (file: { fleetName: string; isDefault: boolean; subSeriesName?: string; isPrizes?: boolean; isEntryList?: boolean; isSchedule?: boolean }) => string;
  raceResults: boolean;
  dataSubPath: string;
  /** The time the pages say their results are provisional as of. */
  generatedAt: Date;
  build: FleetHtmlBuild;
  buildPages: (hrefs: { raceResultsHref?: string; scoringNotesHref?: string }) => Promise<FleetHtmlBuild | null>;
  scoringNotesLive: boolean;
  toBuild: FleetHtmlFile[];
  retracted: PublishedSeriesPage[];
  carried: PublishedSeriesPage[];
  fleetRows: Fleet[];
  renderSchedule?: (hrefFor: (target: string) => string) => string;
}

async function planPublication(
  workspace: WorkspaceContext,
  target: PublicationTarget,
  input: PublishInput,
  opts: PublishOptions,
): Promise<PublicationPlan> {
  const { series, existing, slug, breadcrumbFolder, others } = target;
  const seriesId = series.id;

  // Sub-paths are frozen per page: a fleet that was already published keeps its
  // existing path, so a publication's URLs never shift when another series later
  // joins (or leaves) the slug — or when the scorer overrides a sibling's path.
  // Resolution order: frozen (immutable once published) → caller override (only
  // for a not-yet-frozen fleet) → derived default. Only genuinely new fleets get
  // a fresh path, and only those accept an override. Sub-series pages live one
  // segment down — `kebab(block)/{leaf}` — so each block reads as its own
  // little series under the slug.
  //
  // All of this resolves before the build: a split-fleet championship page
  // writes deep links into its per-race results page at render time, so both
  // pages' final locations have to be known first.
  const frozen = new Map(
    (existing?.pages ?? []).map((p) => [pageKey(p), p.subPath]),
  );
  const shared = others.length > 0;
  const seriesSlug = deriveSeriesSlug(series.name);
  // A single-race event's lone page is a race result, not standings (#347):
  // it is served at `results` and labelled as such. Only newly derived paths
  // are affected — a page published before the setting was flipped keeps the
  // frozen path it announced.
  const raceResults = series.publishDetail === 'races';
  const overrides = input.subPaths ?? {};
  // The lone default page is overridden via `defaultSubPath` (keyed by
  // `isDefault`), since its fleet name can be synthetic and unknown to the
  // client; named fleets use `subPaths[fleetName]`.
  const defaultOverride = input.defaultSubPath?.trim();
  // The event folder derived pages land under (see below). `breadcrumbFolder`
  // is caller input on first publish, so it only prefixes paths when it is a
  // valid segment of its own.
  const derivedFolder =
    breadcrumbFolder && isValidSlugSegment(breadcrumbFolder) ? breadcrumbFolder : null;
  const subPathFor = (file: { fleetName: string; isDefault: boolean; subSeriesName?: string; isPrizes?: boolean; isEntryList?: boolean; isSchedule?: boolean }): string => {
    const existingPath = frozen.get(pageKey(file));
    if (existingPath !== undefined) return existingPath;
    const override = file.isDefault ? defaultOverride : overrides[file.fleetName]?.trim();
    let leaf: string;
    if (override) {
      // An override may carry a folder prefix (`spring-regatta/irc`,
      // ADR-011) — one extra segment, and never on a sub-series page, whose
      // block segment already takes that slot.
      const segments = override.split('/');
      const ok =
        segments.every(isValidSlugSegment) &&
        segments.length <= (file.subSeriesName ? 1 : 2);
      if (!ok) {
        throw new BadRequestError('invalid fleet sub-path', {
          code: 'invalid-subpath',
          fleetName: file.fleetName,
        });
      }
      leaf = override;
    } else if (file.isPrizes) {
      // The prize sheet mirrors the default fleet's convention: the clean
      // `prizes` path for a sole contributor, disambiguated by the series'
      // own slug when co-publishing so two prize sheets never both claim it.
      leaf = shared ? `${seriesSlug}-prizes` : 'prizes';
      if (derivedFolder) leaf = `${derivedFolder}/${leaf}`;
    } else if (file.isEntryList) {
      // The competitor list follows the prize sheet's convention exactly.
      leaf = shared ? `${seriesSlug}-entries` : 'entries';
      if (derivedFolder) leaf = `${derivedFolder}/${leaf}`;
    } else if (file.isSchedule) {
      // And so does the schedule.
      leaf = shared ? `${seriesSlug}-schedule` : 'schedule';
      if (derivedFolder) leaf = `${derivedFolder}/${leaf}`;
    } else {
      leaf = publicationSubPath(file.fleetName, file.isDefault, seriesSlug, shared, raceResults);
      // A derived page lands in the publication's event folder like every
      // overridden one (ADR-011: a publication's pages share one folder).
      // This is how server-built pages the dialog cannot enumerate — a
      // split-fleet series' championship, race-results and fleet-assignments
      // pages — stay inside the folder the scorer chose. A sub-series page's
      // block segment already takes the extra path slot.
      if (derivedFolder && !file.subSeriesName) leaf = `${derivedFolder}/${leaf}`;
    }
    return file.subSeriesName ? `${kebab(file.subSeriesName)}/${leaf}` : leaf;
  };

  // Where the split-fleet per-race results page will be served, relative to
  // the championship standings page — the deep-link target the build writes
  // into the standings HTML. Resolvable for any series (the two page shapes
  // are fixed), and simply unused by a non-split one.
  const raceResultsHref = relativeSubPath(
    subPathFor({ fleetName: 'Championship', isDefault: true }),
    subPathFor({ fleetName: 'Race results', isDefault: false }),
  );
  // The Scoring notes page, on the same terms — linked only when it will be
  // live once this publish lands, so a publish that leaves it out never
  // points the standings at a page that isn't there.
  const scoringNotesLive =
    (existing?.pages ?? []).some((p) => p.fleetName === SCORING_NOTES_PAGE) ||
    (opts.rebuildOnly
      ? false
      : (!input.fleets || input.fleets.includes(SCORING_NOTES_PAGE)) &&
        !(input.skipPages ?? []).includes(SCORING_NOTES_PAGE));
  const scoringNotesHref = scoringNotesLive
    ? relativeSubPath(
        subPathFor({ fleetName: CHAMPIONSHIP_PAGE, isDefault: true }),
        subPathFor({ fleetName: SCORING_NOTES_PAGE, isDefault: false }),
      )
    : undefined;

  // Where the publication's data file (ADR-012) will be served. Resolved
  // before the build so the pages can reference it instead of embedding the
  // payload. The name is frozen at first assignment, like page sub-paths, so
  // the URL never shifts on re-publish; a fresh one derives from the series
  // name and only another data file can collide with it (page sub-paths are
  // kebab-cased and carry no dots). Passed to the build unconditionally —
  // whether a data file actually exists is the build's answer
  // (`exportJson`), and a build that makes no export ignores the path.
  let dataSubPath = existing?.dataSubPath ?? null;
  if (!dataSubPath) {
    const takenData = new Set(
      others.flatMap((p) => (p.dataSubPath ? [p.dataSubPath] : [])),
    );
    const base = kebab(series.name);
    let candidate = `${base}.sailscoring.json`;
    for (let i = 2; takenData.has(candidate); i++) {
      candidate = `${base}-${i}.sailscoring.json`;
    }
    dataSubPath = candidate;
  }
  const dataPath = `/p/${workspace.workspaceSlug}/${slug}/${dataSubPath}`;

  // A rebuild says what the publish it re-renders said: the results are
  // provisional as of when the scorer published them, not as of now. Pinned
  // either way, so the club-site copy of a championship, built again with
  // its own links, says the same as the page published here.
  const generatedAt = opts.rebuildOnly ? new Date(existing!.publishedAt) : new Date();
  const buildPages = (hrefs: { raceResultsHref?: string; scoringNotesHref?: string }) =>
    buildFleetHtmlFiles(
      exportReposFor(workspace.workspaceId),
      seriesId,
      `${appBase()}/p/${workspace.workspaceSlug}/${slug}${breadcrumbFolder ? `/${breadcrumbFolder}` : ''}`,
      // The prize sheet (#240) publishes only for workspaces with the feature
      // on; a prize list imported into an ungated workspace stays unpublished.
      {
        includePrizes: workspace.features.includes('prizes'),
        includeEntryList: workspace.features.includes('entry-list'),
        includeSchedule: workspace.features.includes('schedule-page'),
        includeTrackData: workspace.features.includes('racesense-import'),
        includePageNotes: workspace.features.includes('page-notes'),
        includePlacings: true,
        ...hrefs,
        dataPath,
        generatedAt,
        // The charts published courses are drawn on, read off disk: this is
        // the one place pages are built on the server.
        loadCourseBackground: readCourseBackground,
      },
    );
  const build = await buildPages({
    raceResultsHref,
    ...(scoringNotesHref ? { scoringNotesHref } : {}),
  });
  if (!build) throw new NotFoundError('series has no publishable results');
  const allFiles = build.files;
  const exportJson = build.exportJson ?? null;

  // Selective publishing: `fleets` is the set to publish/update *now* (omit for
  // all). It is not "the publication is exactly this set" — a fleet left out is
  // simply skipped this round, so an already-published one keeps its current
  // live page untouched (work-in-progress on one fleet shouldn't disturb the
  // others, or quietly retract them). Removing a page is what Unpublish is for
  // — with the one exception of pages retracted by suppression below.
  // A rebuild ticks exactly the live pages: nothing new is built, and the
  // set check below then confirms nothing live went missing either.
  const ticked = opts.rebuildOnly
    ? new Set(existing!.pages.map((p) => p.fleetName))
    : input.fleets
      ? new Set(input.fleets)
      : null;
  // `input.prizes === false` skips the prize sheet without naming any fleet —
  // the single-page dialog's escape hatch (its lone fleet page has no
  // client-known name). Same semantics as an unticked fleet: not rebuilt this
  // round, and a live prizes page carries over untouched.
  const skipPrizes = input.prizes === false;
  // `defaultPage: false` leaves the lone default page out this round — the
  // scorer publishing only an entry list before the first race, say. Flagged
  // rather than named, because the dialog often cannot name that page.
  const skipDefault = input.defaultPage === false;
  // `skipPages` names pages to leave out this round — the same escape hatch as
  // `prizes: false`, for a single-fleet series' extra pages (#390), which have
  // names while its lone results page does not.
  const skipped = new Set(input.skipPages ?? []);
  const tickedHas = (name: string): boolean => !ticked || ticked.has(name);
  const included = (p: { fleetName: string; isPrizes?: boolean; isDefault?: boolean }): boolean =>
    tickedHas(p.fleetName) &&
    !(skipPrizes && p.isPrizes) &&
    !(skipDefault && p.isDefault) &&
    !skipped.has(p.fleetName);
  const toBuild = allFiles.filter(included);
  const carriedAll = (existing?.pages ?? []).filter((p) => !included(p));

  // With individual fleet pages switched off (#255), the published output is
  // exactly the combined pages. The build above emits no standalone fleet
  // files; here, a *previously published* fleet page is retracted — removed
  // from the publication and its blob deleted — rather than carried, which
  // would leave it permanently stale with no per-page unpublish to remove
  // it. The guard: a view's fleet pages only retract once a combined page is
  // live in that view after this publish (built now, or carried from a
  // previous one) — pages never come down before something replaces the
  // view's output, e.g. when a freshly-defined group is still unticked. On a
  // block series both sides carry the block: a (block, fleet) page retracts
  // only when a (same block, group) page is live — groups apply within each
  // block, never across them.
  const fleetRows = await createRepos({ workspaceId: workspace.workspaceId }).fleets.listBySeries(seriesId);
  let retracted: PublishedSeriesPage[] = [];
  if (series.publishIndividualFleetPages === false) {
    const liveKeys = new Set([...toBuild.map(pageKey), ...carriedAll.map(pageKey)]);
    const groupNames = resolvePublishingGroups(series.publishingGroups, fleetRows)
      .filter(({ group }) => groupApplies(group, fleetRows.length > 1))
      .filter(producesPage)
      .map((r) => r.group.name.trim());
    const fleetNames = new Set(fleetRows.map((f) => f.name));
    retracted = (existing?.pages ?? []).filter(
      (p) =>
        fleetNames.has(p.fleetName) &&
        groupNames.some((g) =>
          liveKeys.has(
            pageKey({
              fleetName: g,
              ...(p.subSeriesName ? { subSeriesName: p.subSeriesName } : {}),
            }),
          ),
        ),
    );
  }

  // Pages for fleets we're not rebuilding carry over verbatim — same sub-path,
  // same (content-addressed) blob. Retracted pages never carry.
  const retractedUrls = new Set(retracted.map((p) => p.blobUrl));
  const carried = carriedAll.filter((p) => !retractedUrls.has(p.blobUrl));

  // The Schedule page links each sailed race to its results, which only now
  // are known: the results pages live once this publish lands, built now or
  // carried. It is rendered again here with the links, before the hash, so a
  // schedule whose links changed is a changed page.
  const scheduleFile = toBuild.find((f) => f.isSchedule && f.schedule);
  // Kept for the club's site, whose copy links each race to the results'
  // copy there instead.
  let renderSchedule: ((hrefFor: (target: string) => string) => string) | undefined;
  if (scheduleFile?.schedule) {
    const liveResults = new Map<string, string>();
    for (const p of carried) {
      if (!isAuxiliaryPage(p) && !liveResults.has(p.fleetName)) liveResults.set(p.fleetName, p.subPath);
    }
    for (const f of toBuild) {
      if (!isAuxiliaryPage(f) && !liveResults.has(f.fleetName)) liveResults.set(f.fleetName, subPathFor(f));
    }
    const schedulePath = subPathFor(scheduleFile);
    const resultsPath = (fleetNames: string[]): string | undefined => {
      const raceResults = liveResults.get(RACE_RESULTS_PAGE) ?? liveResults.get(CHAMPIONSHIP_PAGE);
      if (raceResults) return raceResults;
      const pagesOfRace = new Set(fleetNames.flatMap((n) => (liveResults.has(n) ? [liveResults.get(n)!] : [])));
      if (pagesOfRace.size === 1) return [...pagesOfRace][0];
      if (liveResults.size === 1) return [...liveResults.values()][0];
      return undefined;
    };
    const base = `${appBase()}/p/${workspace.workspaceSlug}/${slug}`;
    // A race whose fleets' results are on several pages links to the
    // publication's own page, which lists them all.
    const landing = `${base}${breadcrumbFolder ? `/${breadcrumbFolder}` : ''}`;
    const schedule = scheduleFile.schedule;
    renderSchedule = (hrefFor) =>
      schedule.render(
        schedule.rows.map((row) => {
          if (!row.sailed) return row;
          const target = resultsPath(row.starts.flatMap((st) => st.fleetNames));
          return { ...row, resultsHref: target ? hrefFor(target) : landing };
        }),
      );
    scheduleFile.html = renderSchedule((target) => relativeSubPath(schedulePath, target));
    if (scheduleFile.view?.kind === 'schedule') {
      scheduleFile.view = {
        kind: 'schedule',
        races: scheduleFile.view.races.map((race) => {
          if (!race.sailed) return { ...race, results: null };
          const target = resultsPath(race.starts.flatMap((st) => st.fleetNames));
          return { ...race, results: target ? `${base}/${target}` : landing };
        }),
      };
    }
  }


  return {
    subPathFor,
    raceResults,
    dataSubPath,
    generatedAt,
    build,
    buildPages,
    scoringNotesLive,
    toBuild,
    retracted,
    carried,
    fleetRows,
    ...(renderSchedule ? { renderSchedule } : {}),
  };
}

/**
 * Publish a series' current results (ADR-008 Phase 9/10). Renders each fleet to
 * static HTML, stores it under `/p/{workspaceSlug}/{slug}/{subPath}`, and
 * records it in `published_series`. Explicit, point-in-time: re-publishing
 * overwrites; editing the series afterwards does not.
 *
 * A slug is a *shared namespace*: several series can publish into the same
 * `(workspace, slug)` and the public read path unions their fleet pages (e.g.
 * "Lambay Races Cruisers" + "Lambay Races One Designs" → `/p/{ws}/2026-lambay-races`).
 *
 * - **First publish:** the slug is `deriveSeriesSlug(name)` unless the caller
 *   supplied one. If other series (or an orphaned snapshot) already publish at
 *   that slug, the caller must confirm with `join: true`; otherwise it's
 *   rejected with `slug-shared` (carrying the existing contributor names).
 * - **Re-publish:** the slug is frozen — any supplied slug is ignored. Unchanged
 *   content (same hash) is a no-op.
 *
 * Either way, each contributor's fleet sub-paths must stay unique within the
 * slug (so every fleet URL resolves to one publication); a clash is rejected
 * with `subpath-collision` naming the offending fleet.
 *
 * `input.fleets` selects which fleets to publish/update now (omit for all); it
 * is not "the publication is exactly this set" — a fleet left out is skipped, so
 * an already-published one keeps its current live page (Unpublish removes pages).
 * `input.subPaths` overrides a not-yet-published fleet's URL sub-path (a
 * published fleet's path is frozen like the slug); a bad override is rejected
 * with `invalid-subpath`.
 */
export async function publishSeries(
  workspace: WorkspaceContext,
  seriesId: string,
  input: PublishInput,
  opts: PublishOptions = {},
): Promise<PublishResult> {
  const { result, uploadToFtp } = await withPublicationLock(seriesId, () =>
    updatePublication(workspace, seriesId, input, opts),
  );
  // Not under the lock: an upload can take minutes, and the next publish of
  // the series needn't wait for it.
  const ftp = await uploadToFtp();
  return ftp ? { ...result, ftp } : result;
}

/** A publish that has been saved, and the upload to the club's own site that
 *  is still to make. */
interface SavedPublish {
  result: PublishResult;
  uploadToFtp: () => Promise<PublishResult['ftp']>;
}

/** The part of {@link publishSeries} that reads the publication and writes it
 *  back, for the holder of its lock. */
async function updatePublication(
  workspace: WorkspaceContext,
  seriesId: string,
  input: PublishInput,
  opts: PublishOptions,
): Promise<SavedPublish> {
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  const target = await resolvePublicationTarget(workspace, seriesId, input, opts);
  const { series, existing, id, slug, others } = target;

  // First publish into an occupied slug needs explicit confirmation, so two
  // unrelated events never merge by accident. Publishing into a *season*
  // folder is the intended sharing (ADR-011) — a season-like slug, or one
  // matching a workspace season, joins without ceremony.
  if (!existing && others.length > 0 && !input.join) {
    const seasonSegments = new Set(
      (await getPublishedSeasonTree(workspace.workspaceId)).seasons.map(
        (s) => s.segment,
      ),
    );
    if (!seasonLikeSlug(slug) && !seasonSegments.has(slug)) {
      throw new BadRequestError('slug already in use by other series', {
        code: 'slug-shared',
        sharedWith: await contributorNames(others),
      });
    }
  }

  const plan = await planPublication(workspace, target, input, opts);
  const {
    subPathFor, raceResults, dataSubPath, generatedAt, build, buildPages, scoringNotesLive,
    toBuild, retracted, carried, fleetRows, renderSchedule,
  } = plan;
  const allFiles = build.files;
  const exportJson = build.exportJson ?? null;

  // A race whose fleet couldn't score it goes out as a column of blanks under
  // that fleet's rating system — the one outward-facing, irreversible step is
  // the wrong place to discover it. A fleet's own page is refused when that
  // fleet has a gap, and a combined page when one of the fleets it carries
  // does: an ECHO overall page has nothing to answer for when an ORC fleet's
  // start is missing its course, and holding it back publishes nothing while
  // fixing nothing. The prize sheet is allocated from every fleet's standings,
  // so any gap reaches it. Pages that aren't scored at all — the entry list,
  // the fleet assignments — go out regardless.
  // `allowUnscorable` waives the refusal — the scorer has been told which race
  // is unscored and has chosen to publish the ones that are scored. It changes
  // nothing about what goes out: the race is already out of the standings, and
  // the page already says it is waiting for its course.
  const unscorable = input.allowUnscorable ? [] : (build.unscorable ?? []);
  if (unscorable.length > 0) {
    // Only the races that hold a page being published now are reported: a gap
    // on a fleet nobody ticked is not what this publish is waiting for, and
    // naming it sends the scorer looking for a course that isn't in the way.
    const blocking = new Set<UnscorableRace>();
    for (const f of toBuild) {
      if (f.isEntryList || f.isAuxiliary) continue;
      const answersFor = (u: UnscorableRace): boolean =>
        f.isPrizes || f.isNamedPage || (f.memberFleetNames ?? [f.fleetName]).includes(u.fleetName);
      for (const u of unscorable) if (answersFor(u)) blocking.add(u);
    }
    if (blocking.size > 0) {
      throw new BadRequestError('a race cannot be scored under its fleet\'s option', {
        code: 'unscorable-race',
        races: unscorable.filter((u) => blocking.has(u)),
      });
    }
  }

  if (opts.rebuildOnly) {
    // Compared against everything the build produced, not just what was
    // ticked: a page the build would add is exactly what ticking only the
    // live pages filtered out of `toBuild`.
    const live = new Set(existing!.pages.map(pageKey));
    const builtKeys = new Set(allFiles.map(pageKey));
    const added = allFiles.filter((f) => !live.has(pageKey(f))).map((f) => f.fleetName);
    const removed = existing!.pages
      .filter((p) => !builtKeys.has(pageKey(p)))
      .map((p) => p.fleetName);
    if (added.length > 0 || removed.length > 0) {
      throw new BadRequestError('rebuild would change the page set', {
        code: 'page-set-changed',
        added,
        removed,
      });
    }
  }

  if (toBuild.length === 0 && carried.length === 0) {
    throw new BadRequestError('no fleets selected to publish', {
      code: 'no-fleets-selected',
    });
  }

  // The pages built now go to the club's own site too, where the series has
  // FTP paths — after the publication is saved, which stands whatever the
  // upload does. Not on a rebuild: the operator re-render is not the scorer
  // sending results anywhere.
  const saved = (result: PublishResult, livePages: PublishedSeriesPage[]): SavedPublish => ({
    result,
    uploadToFtp: async () => {
      if (opts.rebuildOnly) return undefined;
      return publishToFtp({
        workspace,
        series,
        files: toBuild,
        publicationBase: `${appBase()}/p/${workspace.workspaceSlug}/${slug}`,
        livePageAt: new Map(livePages.map((p) => [p.subPath, p.fleetName])),
        ...(build.summary?.splitFleet
          ? {
              championship: {
                raceResults: subPathFor({ fleetName: RACE_RESULTS_PAGE, isDefault: false }),
                ...(scoringNotesLive
                  ? { scoringNotes: subPathFor({ fleetName: SCORING_NOTES_PAGE, isDefault: false }) }
                  : {}),
                rebuild: async (hrefs) => (await buildPages(hrefs))?.files ?? [],
              },
            }
          : {}),
        ...(renderSchedule ? { renderSchedule } : {}),
        ...(opts.ftpUpload ? { upload: opts.ftpUpload } : {}),
        ...(opts.ftpSleep ? { sleep: opts.ftpSleep } : {}),
      });
    },
  });

  // Hash over exactly what this publish yields: freshly-rendered pages for the
  // built fleets, the data file's JSON, plus each carried page's blob URL as a
  // stable proxy for its unchanged content. Identical input ⇒ same hash ⇒ no-op.
  const hash = await contentHash([
    ...toBuild.map((f) => f.html),
    ...(exportJson ? [exportJson] : []),
    ...carried.map((p) => p.blobUrl),
  ]);

  // The built pages this publish leaves off, so that a page added later can
  // be told from one the scorer unticked. One left out before that builds
  // nothing just now stays recorded. A rebuild ticks nothing of its own.
  const builtKeys = new Set(allFiles.map(pageKey));
  const liveKeys = new Set([...toBuild, ...carried].map(pageKey));
  const leftOut: LeftOutPage[] | null = opts.rebuildOnly
    ? (existing!.leftOut ?? null)
    : [
        ...allFiles.map(leftOutPage),
        ...(existing?.leftOut ?? []).filter((p) => !builtKeys.has(pageKey(p))),
      ].filter((p) => !liveKeys.has(pageKey(p)));

  // Blobs the previous publication held that we're about to replace; deleted
  // after the row points at the new (content-addressed) objects. Carried pages
  // keep their blob, so only the rebuilt fleets' old blobs are superseded —
  // plus any page retracted by suppression, whose blob has no successor.
  let supersededPages: PublishedSeriesPage[] = [];
  if (existing) {
    // Unchanged on Sail Scoring, but the club's site still gets the pages:
    // publishing again is how a scorer retries an upload that failed.
    if (existing.contentHash === hash) {
      if (JSON.stringify(leftOut) !== JSON.stringify(existing.leftOut ?? null)) {
        await savePublished({ ...existing, leftOut });
      }
      return saved(toResult(workspace.workspaceSlug, existing), existing.pages);
    }
    // Superseded = the pages being rebuilt this round; a page that carries
    // keeps its blob.
    const carriedKeys = new Set(carried.map(pageKey));
    supersededPages = existing.pages.filter((p) => !carriedKeys.has(pageKey(p)));
    const supersededUrls = new Set(supersededPages.map((p) => p.blobUrl));
    supersededPages.push(...retracted.filter((p) => !supersededUrls.has(p.blobUrl)));
  }

  // Resolve each built page's path once, then guard uniqueness on two fronts:
  // no two of this series' own live pages may share a path (overrides — and
  // carried pages — make that possible), and none may collide with another
  // contributor publishing into the same slug. Carried pages already occupy
  // their paths, so seed `mine` with them.
  // Data files occupy their paths too (a page override could otherwise claim
  // one — derived sub-paths never can, kebab-casing strips the dots).
  const taken = new Set([
    ...others.flatMap((p) => p.pages.map((pg) => pg.subPath)),
    ...others.flatMap((p) => (p.dataSubPath ? [p.dataSubPath] : [])),
    dataSubPath,
  ]);
  const subPaths = new Map<string, string>();
  const mine = new Set<string>(carried.map((p) => p.subPath));
  for (const file of toBuild) {
    const subPath = subPathFor(file);
    if (taken.has(subPath) || mine.has(subPath)) {
      throw new BadRequestError('fleet URL collides with another fleet', {
        code: 'subpath-collision',
        fleetName: file.fleetName,
      });
    }
    mine.add(subPath);
    subPaths.set(pageKey(file), subPath);
  }

  const built = await mapWithConcurrency(
    toBuild,
    PUBLISH_BLOB_CONCURRENCY,
    async (file) => {
      const subPath = subPaths.get(pageKey(file))!;
      const key = publishedBlobKey(workspace.workspaceSlug, slug, subPath, hash);
      const blobUrl = await putPublishedHtml(key, file.html);
      const page: PublishedSeriesPage = {
        fleetName: file.fleetName,
        ...(file.subSeriesName ? { subSeriesName: file.subSeriesName } : {}),
        ...(file.isPrizes ? { isPrizes: true } : {}),
        ...(file.isEntryList ? { isEntryList: true } : {}),
        ...(file.isSchedule ? { isSchedule: true } : {}),
        ...(file.isDefault ? { isDefault: true } : {}),
        ...(file.isAuxiliary ? { isAuxiliary: true } : {}),
        ...(file.isNamedPage ? { isNamedPage: true } : {}),
        ...(raceResults && !file.isPrizes && !file.isEntryList && !file.isAuxiliary
          ? { isRaceResults: true }
          : {}),
        subPath,
        blobUrl,
        contentHash: await pageContentHash(file.html, generatedAt),
      };
      return [pageKey(file), page] as const;
    },
  );
  const builtByKey = new Map(built);

  // Store the data file the pages reference (resolved above), content-
  // addressed by the same hash as the pages and superseded on re-publish. A
  // series that opts out of the JSON export (or builds none — a split-fleet
  // championship) publishes with both fields null, and any previous data
  // blob is dropped below.
  let dataBlobUrl: string | null = null;
  if (exportJson) {
    const dataKey = publishedBlobKey(workspace.workspaceSlug, slug, dataSubPath, hash);
    dataBlobUrl = await putPublishedHtml(dataKey, exportJson, 'application/json; charset=utf-8');
  }

  // Merge built and carried pages, ordered as built (block order, then the
  // series' fleet order); any carried page whose (block, fleet) no longer
  // exists — a deleted fleet's leftover page, or a page from before the
  // series gained blocks — is kept at the end rather than silently dropped.
  const carriedByKey = new Map(carried.map((p) => [pageKey(p), p]));
  const pages: PublishedSeriesPage[] = [];
  for (const file of allFiles) {
    const page = builtByKey.get(pageKey(file)) ?? carriedByKey.get(pageKey(file));
    if (page) pages.push(page);
  }
  const known = new Set(allFiles.map((f) => pageKey(f)));
  for (const page of carried) {
    if (!known.has(pageKey(page))) pages.push(page);
  }

  const published: PublishedSeries = {
    id,
    workspaceId: workspace.workspaceId,
    seriesId,
    slug,
    pages,
    dataSubPath: exportJson ? dataSubPath : null,
    dataBlobUrl,
    contentHash: hash,
    // A rebuild is not a new publish: it keeps the scorer's time.
    publishedAt: opts.rebuildOnly ? existing!.publishedAt : Date.now(),
    publishedVersion: series.version ?? 1,
    summary: build.summary ?? null,
    // Written just below, before the row.
    apiView: true,
    leftOut,
  };

  // The published results API's view of the publication (ADR-015) follows
  // the pages: the pages built now replace what they show, and a page no
  // longer live takes what only it showed with it. Written before the row,
  // so a failure here fails the publish while a retry can still run — after
  // the row is saved, an identical retry would short-circuit on the hash and
  // never write it.
  await writePublishedView({
    publicationId: id,
    workspaceSlug: workspace.workspaceSlug,
    seriesId,
    contributions: toBuild.flatMap((f) =>
      f.view ? [{ pageKey: publishedPageKey(f), view: f.view }] : [],
    ),
    livePages: new Set(pages.map(publishedPageKey)),
    facts: await publicationFacts({
      workspaceSlug: workspace.workspaceSlug,
      slug,
      seriesId,
      name: series.name,
      kind: build.summary?.splitFleet ? 'championship' : 'series',
      status: series.resultsStatus === 'final' ? 'final' : 'provisional',
      pages,
      dataSubPath: published.dataSubPath ?? null,
      summary: published.summary ?? null,
      publishedAt: published.publishedAt,
      season: existing ? null : (input.season?.trim() || null),
      sponsors: series.sponsors,
    }),
    publishedAt: published.publishedAt,
  });

  // Where each competitor placed, for the public ranking and competitor
  // pages. They follow the pages a fleet at a time, as the view above does: a
  // fleet whose page this publish built takes its placings from this build,
  // one whose live page was left unticked keeps what it had, and one with no
  // live page has none — so a fleet still being worked on never reaches the
  // ranking ahead of its page.
  const groups = groupCoverage(series.publishingGroups, fleetRows);
  const placings = followPages(
    existing ? await getPublishedPlacings(existing.id) : [],
    build.placings ?? [],
    coverageOf(toBuild, groups),
    coverageOf(pages, groups),
  );

  await savePublished(published, placings);

  // File the publication under its season and name its event folder
  // (ADR-011), both pinned at first publish. The season pin is what groups a
  // block series' own top-level folder into its season; the label pin gives
  // the event folder the series' name (first publisher wins, so a series
  // joining an existing folder never renames it).
  const season = input.season?.trim();
  if (!existing && season) {
    await upsertPublishedFolder(workspace.workspaceId, slug, { season });
  }
  const folder = input.folder?.trim();
  if (!existing && folder) {
    // A sole contributor's folder is the event named by the series; once a
    // second series joins, no one series' name fits and the label resets so
    // the folder reads by its (humanised) segment instead.
    const folderShared = others.some((p) =>
      p.pages.some((pg) => pg.subPath.startsWith(`${folder}/`)),
    );
    if (folderShared) {
      await upsertPublishedFolder(workspace.workspaceId, `${slug}/${folder}`, {
        label: null,
      });
    } else {
      await pinPublishedFolderLabelIfAbsent(
        workspace.workspaceId,
        `${slug}/${folder}`,
        series.name,
      );
    }
  }

  // Now that the row resolves to the fresh blobs, drop the superseded ones,
  // except any still in use: keys are content-addressed, so a page built
  // exactly as it was, minutes after a sibling came down, has the same blob.
  // Best-effort: a failed delete leaks a blob but never serves stale results.
  const inUse = new Set(pages.map((p) => p.blobUrl));
  const replaced = supersededPages.map((p) => p.blobUrl).filter((url) => !inUse.has(url));
  // Same for the previous data file — replaced by this publish's own, or
  // withdrawn entirely when the series stopped producing an export.
  if (existing?.dataBlobUrl && existing.dataBlobUrl !== dataBlobUrl) {
    replaced.push(existing.dataBlobUrl);
  }
  await deleteReplacedFiles(replaced);

  // Split-fleet series (#328): the publish carried the rolling assignments
  // page, so stamp each not-yet-published round — the Split Fleets page can
  // then show which assignments are public. Best-effort, like the revision
  // below.
  const splitRoundsNow = await repos.splitRounds.listBySeries(seriesId);
  for (const round of splitRoundsNow) {
    if (!round.publishedAt) {
      await repos.splitRounds.setPublishedAt(round.id, Date.now());
    }
  }

  // Revision milestone (#166): seal the open session and pin a `publish`
  // revision capturing exactly what went public — a clean "restore to what I
  // published" point and an audit anchor. Best-effort; never fails the publish.
  //
  // The activity entry rides along here for the same reasons: both sit past
  // the unchanged-content short-circuit, so a re-publish that changes nothing
  // records nothing, and neither runs for a `rebuildOnly` pass — the operator
  // re-publish is not an act of the scorer it would be attributed to.
  if (!opts.rebuildOnly) {
    const actor = { workspaceId: workspace.workspaceId, userId: workspace.userId };
    const where = `/p/${workspace.workspaceSlug}/${slug}`;
    const activityEntryId = await recordActivity(workspace, {
      action: 'publish.published',
      seriesId,
      summary: `Published to ${where}`,
    });
    await sealOpenRevisions(workspace.workspaceId, seriesId);
    await captureRevision(actor, seriesId, {
      kind: 'publish',
      label: `Published to ${where}`,
      // The revision claims the entry it belongs to. Unclaimed, the History
      // tab reads it as a change nothing snapshotted and stands it beside the
      // very revision that did.
      activityEntryId: activityEntryId ?? undefined,
    });
  }

  return saved(toResult(workspace.workspaceSlug, published), pages);
}

/**
 * The publish dialog's view of a series on open: the workspace slug (for the
 * URL preview), the default slug for first publish, and the current publication
 * if any. Workspace-scoped — a series the caller can't see is a 404.
 */
export async function getPublication(
  workspace: WorkspaceContext,
  seriesId: string,
): Promise<PublicationStatus> {
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  const series = await repos.series.get(seriesId);
  if (!series) throw new NotFoundError('series');
  const existing = await getPublishedBySeries(seriesId);

  // The Season control's options (ADR-011): the workspace's seasons plus the
  // series' own start-date season, which may not have anything published yet.
  const tree = await getPublishedSeasonTree(workspace.workspaceId);
  const yearMatch = /^(\d{4})/.exec(series.startDate ?? '');
  // An undated series still needs a season to publish under (the dialog has
  // no other shape, ADR-011): the current year is the honest default.
  const suggestedSeason = yearMatch
    ? yearMatch[1]
    : String(new Date().getFullYear());
  const seasons = tree.seasons.map((s) => ({
    label: s.label,
    current: s.current,
  }));
  if (suggestedSeason && !seasons.some((s) => s.label === suggestedSeason)) {
    seasons.unshift({ label: suggestedSeason, current: false });
    seasons.sort((a, b) => b.label.localeCompare(a.label));
  }

  return {
    workspaceSlug: workspace.workspaceSlug,
    suggestedSlug: deriveSeriesSlug(series.name),
    published: existing ? toResult(workspace.workspaceSlug, existing) : null,
    seasons,
    suggestedSeason,
    seriesVersion: series.version ?? 1,
    checked:
      existing?.checked && existing.checked.contentHash === existing.contentHash
        ? { version: existing.checked.version, result: existing.checked.result }
        : null,
  };
}

/**
 * Every page of a series and where it stands: each page a publish would build
 * now, with whether publishing would change it, and each live page it would
 * not, which publishing leaves up unchanged (or, for fleet pages while
 * individual fleet pages are off, takes down). The Publishing tab and the
 * Publish dialog list the pages from it.
 *
 * Answered by planning a publish of every page (`planPublication`) and
 * hashing what it builds, not by comparing the series' configuration: only
 * the build knows every page it produces (the fleetless "Unknown" page
 * appears from the competitor rows, and a configured page can render
 * nothing), and whether a page differs from its live copy is a question about
 * its HTML. Pages are matched on the same (block, page) key the publish merge
 * uses. Nothing is uploaded.
 *
 * Each page also lists the races holding it, matched the way a publish
 * matches them, so the dialog can say so whichever tab it was opened from.
 *
 * Whether there is anything to publish is kept with the publication, so that
 * it isn't worked out again until something changes.
 */
export async function getPageStates(
  workspace: WorkspaceContext,
  seriesId: string,
): Promise<PageStates> {
  const { publication, ...states } = await buildPageStates(workspace, seriesId);
  if (!publication) return states;
  if (await keepPublicationCheck(publication, states.version, unpublishedChanges(states.pages))) return states;
  // Published, or a page unpublished or moved, while the pages were being
  // built: they were compared with ones no longer live, so ask again.
  const { publication: current, ...again } = await buildPageStates(workspace, seriesId);
  if (current) await keepPublicationCheck(current, again.version, unpublishedChanges(again.pages));
  return again;
}

async function buildPageStates(
  workspace: WorkspaceContext,
  seriesId: string,
): Promise<PageStates & { publication: PublishedSeries | null }> {
  const target = await resolvePublicationTarget(workspace, seriesId, {}, {}, { validateSlug: false });
  const { existing, slug } = target;
  // Read before anything the pages are built from. An edit moves the version
  // once it is written, so one that lands meanwhile has a later version, and
  // this answer isn't taken for it.
  const about = {
    version: target.series.version ?? 1,
    publishedAt: existing?.publishedAt ?? null,
    publication: existing,
  };
  let plan: PublicationPlan;
  try {
    plan = await planPublication(workspace, target, {}, {});
  } catch (e) {
    // A series with no entries builds no pages yet: an answer, not a failure.
    if (!existing && e instanceof NotFoundError) return { ...about, pages: [] };
    throw e;
  }
  const base = `${appBase()}/p/${workspace.workspaceSlug}/${slug}`;
  const live = new Map((existing?.pages ?? []).map((p) => [pageKey(p), p]));
  const unscorable = plan.build.unscorable ?? [];
  const held = (f: FleetHtmlFile): UnscoredRaceNote[] => {
    if (f.isEntryList || f.isAuxiliary) return [];
    return unscorable
      .filter((u) => f.isPrizes || f.isNamedPage || (f.memberFleetNames ?? [f.fleetName]).includes(u.fleetName))
      .map((u) => ({
        fleetId: u.fleetId,
        fleetName: u.fleetName,
        raceLabel: `Race ${u.raceNumber}${u.raceName ? ` (${u.raceName})` : ''}`,
        ...(u.option ? { option: u.option } : {}),
        ...(u.startTime ? { startTime: u.startTime } : {}),
      }));
  };
  const flags = (p: Partial<PublishedSeriesPage>) => ({
    ...(p.subSeriesName ? { subSeriesName: p.subSeriesName } : {}),
    ...(p.isDefault ? { isDefault: true } : {}),
    ...(p.isPrizes ? { isPrizes: true } : {}),
    ...(p.isEntryList ? { isEntryList: true } : {}),
    ...(p.isSchedule ? { isSchedule: true } : {}),
    ...(p.isAuxiliary ? { isAuxiliary: true } : {}),
    ...(p.isNamedPage ? { isNamedPage: true } : {}),
  });

  const pages: PublishPageStatus[] = [];
  const built = new Set<string>();
  for (const file of plan.build.files) {
    const key = pageKey(file);
    built.add(key);
    const page = live.get(key);
    let state: PublishedPageState;
    if (!page) state = 'not-published';
    else if (!page.contentHash) state = 'unknown';
    else {
      state =
        (await pageContentHash(file.html, plan.generatedAt)) === page.contentHash
          ? 'up-to-date'
          : 'changed';
    }
    pages.push({
      fleetName: file.fleetName,
      ...flags(file),
      url: page ? `${base}/${page.subPath}` : existing ? `${base}/${plan.subPathFor(file)}` : null,
      state,
      // A publication from before left-out pages were recorded can't say
      // which of its missing pages are new, so none is offered as new.
      ...(!page && existing && (existing.leftOut?.some((p) => pageKey(p) === key) ?? true) ? { leftOut: true } : {}),
      held: held(file),
    });
  }
  const retracting = new Set(plan.retracted.map(pageKey));
  for (const page of existing?.pages ?? []) {
    const key = pageKey(page);
    if (built.has(key)) continue;
    pages.push({
      fleetName: page.fleetName,
      ...flags(page),
      url: `${base}/${page.subPath}`,
      state: retracting.has(key) ? 'retracting' : 'leftover',
      held: [],
    });
  }
  return { ...about, pages };
}

/**
 * Every publication in the workspace for the management page (#164), newest
 * first, each with the public URL of its own pages — its event folder when it
 * shares its slug, so a series in a season isn't shown at the season's
 * address. Includes orphans — snapshots whose series was deleted — which this
 * page is the only place to manage.
 */
export async function listPublished(
  workspace: WorkspaceContext,
): Promise<PublishedListItem[]> {
  const rows = await listPublishedForWorkspace(workspace.workspaceId);
  return rows.map((r) => ({
    ...r,
    url: `${appBase()}/p/${workspace.workspaceSlug}/${r.path}`,
  }));
}

/**
 * Take a publication down: delete its stored HTML blobs, then drop the row. The
 * public page 404s and the `(workspace, slug)` frees for reuse. The two listing
 * pages (#162) are rendered live from `published_series`, so there is no index
 * blob to regenerate here.
 */
async function unpublish(
  workspace: WorkspaceContext,
  published: PublishedSeries,
): Promise<void> {
  for (const page of published.pages) {
    await deletePublishedHtml(page.blobUrl);
  }
  // The data file goes down with the pages (ADR-012): unpublishing withdraws
  // the public copy; a copy someone already downloaded keeps working.
  if (published.dataBlobUrl) {
    await deletePublishedHtml(published.dataBlobUrl);
  }
  // And so does everything the published results API serves of it.
  await deletePublishedView(published.id);
  await deletePublished(published.id);
  // Split-fleet series (#328): publishing stamps each round so the Split
  // Fleets page can badge which assignments are public. Taking the pages down
  // has to clear the stamp, or a round reads "Published" with nothing behind
  // it. Display state only — nothing is frozen by it. An orphaned publication
  // (series deleted) has no rounds left to clear.
  if (published.seriesId) {
    const splitRounds = createRepos({ workspaceId: published.workspaceId }).splitRounds;
    for (const round of await splitRounds.listBySeries(published.seriesId)) {
      if (round.publishedAt) await splitRounds.setPublishedAt(round.id, null);
    }
  }
  // Taking results down is as much a publishing act as putting them up, and
  // the one the feed is asked about after the fact ("the page is gone — who
  // took it?"). An orphan's entry carries no seriesId, so it lands at
  // workspace level like a deleted series' does; the slug says which page it
  // was either way.
  await recordActivity(workspace, {
    action: 'publish.unpublished',
    seriesId: published.seriesId,
    summary: `Unpublished /p/${workspace.workspaceSlug}/${published.slug}`,
  });
}

/** Unpublish by publication id — the management page's canonical path, the only
 *  one that can reach an orphan. Scoped to the caller's workspace. */
export async function unpublishById(
  workspace: WorkspaceContext,
  id: string,
): Promise<void> {
  const mine = async () => {
    const published = await getPublishedById(id);
    if (!published || published.workspaceId !== workspace.workspaceId) {
      throw new NotFoundError('publication');
    }
    return published;
  };
  const { seriesId } = await mine();
  // Read again under the lock: a publish may have replaced its pages.
  await withPublicationLock(seriesId ?? id, async () => unpublish(workspace, await mine()));
}

/** Unpublish a live series' publication — the publish dialog's convenience
 *  path. A series with no publication is a no-op (already unpublished). */
export async function unpublishBySeries(
  workspace: WorkspaceContext,
  seriesId: string,
): Promise<void> {
  await withPublicationLock(seriesId, async () => {
    const published = await getPublishedBySeries(seriesId);
    if (!published) return;
    if (published.workspaceId !== workspace.workspaceId) {
      throw new NotFoundError('publication');
    }
    await unpublish(workspace, published);
  });
}

/**
 * Take one page of a live publication down, leaving every other page of it
 * untouched.
 *
 * The page leaves the row first and its blob is deleted after, so the row never
 * points at an object that has gone. Nothing else needs rebuilding: the
 * navigation cascade, the folder and season indexes and the workspace listing
 * are all rendered at serve time from this row, so they stop offering the page
 * the moment it leaves.
 *
 * The last remaining page is refused rather than cascaded into a full
 * unpublish. Dropping the row also frees the `(workspace, slug)` for reuse,
 * deletes the data file, clears the split-fleet round stamps and turns the next
 * publish back into a first publish — a much larger act than the one being
 * asked for, and one that already has a name. The caller is told to use it.
 */
export async function retractPage(
  workspace: WorkspaceContext,
  seriesId: string,
  subPath: string,
): Promise<void> {
  await withPublicationLock(seriesId, () => removePage(workspace, seriesId, subPath));
}

/** {@link retractPage}, for the holder of the publication's lock. */
async function removePage(
  workspace: WorkspaceContext,
  seriesId: string,
  subPath: string,
): Promise<void> {
  const published = await getPublishedBySeries(seriesId);
  if (!published || published.workspaceId !== workspace.workspaceId) {
    throw new NotFoundError('publication');
  }
  const page = published.pages.find((p) => p.subPath === subPath);
  if (!page) throw new NotFoundError('published page');
  if (published.pages.length === 1) {
    throw new BadRequestError('cannot retract the only page of a publication', {
      code: 'last-page',
    });
  }

  const remainingPages = published.pages.filter((p) => p.subPath !== subPath);
  // A fleet whose standings only this page showed leaves the public ranking
  // and competitor pages with it.
  const repos = createRepos({ workspaceId: workspace.workspaceId });
  const [series, fleetRows] = await Promise.all([
    repos.series.get(seriesId),
    repos.fleets.listBySeries(seriesId),
  ]);
  const placings = followPages(
    await getPublishedPlacings(published.id),
    [],
    new Set(),
    coverageOf(remainingPages, groupCoverage(series?.publishingGroups, fleetRows)),
  );
  await savePublished({
    ...published,
    pages: remainingPages,
    // The content hash is invalidated, and deliberately not by recomputing it
    // over what remains. Publishing this page again can land on exactly the
    // hash the publication carried before the retraction — the same pages
    // rendering the same HTML — and the unchanged-re-publish short-circuit
    // would then read that publish as a no-op, leaving the page retracted
    // while the dialog reported success. A hash shaped like nothing a publish
    // computes cannot collide with one.
    contentHash: `retracted:${subPath}:${published.contentHash}`,
    // Unpublishing a page is as much leaving it out as unticking it, so
    // nothing offers to publish it again unasked. Recorded only where the
    // rest are: a lone key would make every other missing page look new.
    leftOut: published.leftOut ? [...published.leftOut, leftOutPage(page)] : null,
  }, placings);
  // Unreferenced now. Best-effort, as on publish: a failed delete leaks a blob
  // but never serves a page the publication no longer lists.
  await deleteReplacedFiles([page.blobUrl]);
  // What only this page showed leaves the published results API with it.
  // The row already says the page is gone, so a failure here is logged
  // rather than reported as a failed retraction; the next publish of the
  // series prunes the view again.
  const remaining = remainingPages;
  try {
    await writePublishedView({
      publicationId: published.id,
      workspaceSlug: workspace.workspaceSlug,
      seriesId,
      contributions: [],
      livePages: new Set(remaining.map(publishedPageKey)),
      publishedAt: published.publishedAt,
    });
  } catch (err) {
    console.error('published view prune after retraction failed (non-fatal):', err);
  }
  await recordActivity(workspace, {
    action: 'publish.page-retracted',
    seriesId,
    summary: `Retracted /p/${workspace.workspaceSlug}/${published.slug}/${subPath}`,
  });
}

/**
 * Move one live page to a new URL, straight away: `segment` replaces the last
 * segment of its path, so it stays in the publication's folder (or its
 * sub-series). The page itself is untouched — the same stored HTML, served at
 * the new path — and its old path stops resolving.
 *
 * Every index and menu is drawn from the row, so they follow at once. A page
 * whose own HTML links to the moved one (the Schedule, a championship's
 * standings) keeps the old link until it is next published, and its state
 * says changed.
 */
export async function movePage(
  workspace: WorkspaceContext,
  seriesId: string,
  subPath: string,
  input: MovePageInput,
): Promise<PublishResult> {
  return withPublicationLock(seriesId, () => changePagePath(workspace, seriesId, subPath, input));
}

/** {@link movePage}, for the holder of the publication's lock. */
async function changePagePath(
  workspace: WorkspaceContext,
  seriesId: string,
  subPath: string,
  input: MovePageInput,
): Promise<PublishResult> {
  const published = await getPublishedBySeries(seriesId);
  if (!published || published.workspaceId !== workspace.workspaceId) {
    throw new NotFoundError('publication');
  }
  const page = published.pages.find((p) => p.subPath === subPath);
  if (!page) throw new NotFoundError('published page');
  const segment = input.segment.trim();
  if (!isValidSlugSegment(segment)) {
    throw new BadRequestError('invalid page URL', { code: 'invalid-subpath', fleetName: page.fleetName });
  }
  const moved = [...subPath.split('/').slice(0, -1), segment].join('/');
  if (moved === subPath) return toResult(workspace.workspaceSlug, published);

  const others = (
    await getPublishedGroupByWorkspaceSlug(workspace.workspaceId, published.slug)
  ).filter((p) => p.id !== published.id);
  if ([published, ...others].some((p) => p.pages.some((pg) => pg.subPath === moved))) {
    throw new BadRequestError('page URL already in use', {
      code: 'subpath-collision',
      fleetName: page.fleetName,
    });
  }

  const pages = published.pages.map((p) => (p === page ? { ...p, subPath: moved } : p));
  const next: PublishedSeries = {
    ...published,
    pages,
    // As after a retraction: the stored hash no longer describes what is
    // live, so the next publish always runs.
    contentHash: `moved:${subPath}:${published.contentHash}`,
  };
  await savePublished(next);

  // The published results API gives the publication's own address, which is
  // its only page's when it has one. Non-fatal, like the prune in
  // `retractPage`: the page has moved, and the next publish writes it again.
  try {
    const series = await createRepos({ workspaceId: workspace.workspaceId }).series.get(seriesId);
    if (series) {
      await writePublishedView({
        publicationId: published.id,
        workspaceSlug: workspace.workspaceSlug,
        seriesId,
        contributions: [],
        livePages: new Set(pages.map(publishedPageKey)),
        facts: await publicationFacts({
          workspaceSlug: workspace.workspaceSlug,
          slug: published.slug,
          seriesId,
          name: series.name,
          kind: published.summary?.splitFleet ? 'championship' : 'series',
          status: series.resultsStatus === 'final' ? 'final' : 'provisional',
          pages,
          dataSubPath: published.dataSubPath ?? null,
          summary: published.summary ?? null,
          publishedAt: published.publishedAt,
          sponsors: series.sponsors,
        }),
        publishedAt: published.publishedAt,
      });
    }
  } catch (err) {
    console.error('published view update after a page moved failed (non-fatal):', err);
  }
  const base = `/p/${workspace.workspaceSlug}/${published.slug}`;
  await recordActivity(workspace, {
    action: 'publish.page-moved',
    seriesId,
    summary: `Moved ${base}/${subPath} to ${base}/${moved}`,
  });
  return toResult(workspace.workspaceSlug, next);
}
