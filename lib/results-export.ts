import {
  calculateRaceScores,
  calculateHandicapRaceScores,
  buildRaceFleetExclusionMap,
  UNKNOWN_FLEET_ID,
  computeOrcCourseRace,
  finishesScoredFor,
  orcCertificateTodContext,
  orcStartHasCourse,
  startKeyResolver,
  ratingFieldTcf,
  staticRatingField,
  discardRuleOf,
  getDiscardCount,
  subSeriesDiscardsOf,
  type FleetStandingsResult,
  type TodCorrectionContext,
} from './scoring';
import { seriesCodeTable } from './scoring-codes';
import { scoreSeriesSnapshot, scoreSubSeriesSnapshot } from './scoring-series';
import { placingsOf, type PublishedPlacing } from './published-placings';
import { scoringCodeNotes } from './scoring-codes-text';
import { discardCaption, subSeriesDiscardsNote } from './discard-rules';
import { highPointRaceCaption, pointsSystemNote } from './high-point';
import { raceTablePoints } from './race-scoring-options';
import {
  renderSeriesHtml,
  renderCombinedSeriesHtml,
  renderPrizesHtml,
  renderCompetitorListHtml,
  renderScheduleHtml,
  type SectionDetail,
} from './results-renderer';
import {
  assembleSeriesResultsData,
  type ScheduleRow,
  type SeriesResultsData,
  type CompetitorListRow,
  type CompetitorListGroup,
} from './results-view';
import { allocatePrizes } from './prizes';
import { competitorRatingFor, ratingSystemLabel, ratingUnitLabel, standingsRating, standingsRatingLabel } from './competitor-ratings';
import { drawnRaceStartCourse, seriesChartSet } from './course-geometry';
import { groupFleets } from './fleet-groups';
import { orcCurveOption, orcPcsRatable, orcProfileRating, orcRaceProfile } from './orc-certificate';
import {
  resolvePublishingGroups,
  fleetPagesSuppressed,
  groupApplies,
  producesPage,
  subdivisionSections,
} from './publishing-groups';
import {
  CHAMPIONSHIP_PAGE,
  ENTRIES_PAGE,
  FLEET_ASSIGNMENTS_PAGE,
  PRIZES_PAGE,
  RACE_RESULTS_PAGE,
  resolvePublishPages,
  SCHEDULE_PAGE,
  SCORING_NOTES_PAGE,
  type PublishPage,
  type PublishPageKind,
} from './publish-pages';
import {
  buildPublicExportFromSnapshot,
  resolveSeriesLogoDefaults,
  type ExportRepos,
} from './public-export';
import { loadSeriesSnapshot, type SeriesSnapshot } from './series-snapshot';
import { summariseSnapshot } from './publication-summary';
import { fleetOwnRaces } from './race-membership';
import { boatsOutOfFleet, withRaceFleets } from './race-fleets';
import { overrideRatingValue } from './race-ratings';
import { championshipRacesView, championshipStandingsView } from './public-api/championship-view';
import type { PageView } from './public-api/published-view';
import {
  renderSplitFleetAssignmentsPage,
  renderSplitFleetRaceResultsPage,
  renderSplitFleetScoringNotesPage,
  renderSplitFleetStandingsPage,
} from './split-fleets-render';
import {
  competitorFleets,
  defaultEnabledCompetitorFields,
  DEFAULT_PRIMARY_PERSON_LABEL,
  helmOrPrimaryNamer,
} from './competitor-fields';
import { scoringColumnShown } from './results-columns';
import { pageNoteFor, type NotePageRef } from './page-note';
import { isSyntheticFleetName } from './publishing';
import { buildSchedule } from './schedule';
import { buildStartersChecklist } from './starters-checklist';
import { buildSignInOutSheet } from './sign-in-out-sheet';
import { seriesSlug } from './series-name';
import { raceDateRange } from './structured-data';
import type { Competitor, DiscardRule, DiscardThreshold, FinishTrackData, Fleet, OrcRaceCalc, PublicationSummary, RaceStart, ResultCode, PenaltyCode, Series, Standing } from './types';
import type { CourseBackground } from '@sailscoring/course-cards';

/**
 * The captured charts a series' published courses are drawn on: the one
 * under each course placed on the water by its anchor — almost always one
 * chart for the series, since `seriesSet` is preferred wherever it covers a
 * course. Undefined when nothing can be loaded, which leaves every course on
 * plain ground.
 */
async function loadCourseCharts(
  raceStarts: RaceStart[],
  seriesSet: string | undefined,
  load: ((set: string) => Promise<CourseBackground | undefined>) | undefined,
): Promise<ReadonlyMap<string, CourseBackground> | undefined> {
  if (!load) return undefined;
  const sets = new Set<string>();
  for (const start of raceStarts) {
    const drawn = drawnRaceStartCourse(start.course, start.courseLegs, seriesSet);
    if (drawn?.set) sets.add(drawn.set);
  }
  if (sets.size === 0) return undefined;
  const loaded = await Promise.all([...sets].map(async (set) => [set, await load(set)] as const));
  const charts = new Map<string, CourseBackground>();
  for (const [set, chart] of loaded) if (chart) charts.set(set, chart);
  return charts.size > 0 ? charts : undefined;
}

/**
 * Builds one fleet's page data. `section` replaces the standings with a slice
 * of them under its own heading — how an axis-sectioned page (#390) renders
 * the same fleet once per subdivision value.
 */
type SectionAssembler = (
  anchorPrefix?: string,
  section?: { name: string; standings: Standing[]; axisId: string },
) => SeriesResultsData;

export { seriesSlug };

/** Derive a per-fleet bilge slug from the bundle prefix. */
export function fleetBilgeSlug(prefix: string, fleetName: string, isSingleDefault: boolean): string {
  if (isSingleDefault) return `${prefix}/standings`;
  return `${prefix}/standings-${seriesSlug(fleetName)}`;
}

/** One entry of `buildFleetHtmlFiles`' output: a fleet's page, a (sub-series,
 *  fleet) page, or — `isCombined` — a combined page carrying several fleets'
 *  results under a publishing group's name. */
export interface FleetHtmlFile {
  fleetName: string;
  isDefault: boolean;
  subSeriesName?: string;
  /** Set on a publishing group's combined page; `fleetName` is then the
   *  group name (pages are name-keyed alongside fleet pages). */
  isCombined?: boolean;
  /** Combined pages: the fleets whose standings the page carries. What makes
   *  a gap in one fleet answerable for this page — and, just as much, what
   *  keeps an unrelated fleet's gap off it. */
  memberFleetNames?: string[];
  /** Set on the prize-sheet page (#240); `fleetName` is then "Prizes". The
   *  publish handler special-cases its default sub-path. */
  isPrizes?: boolean;
  /** Set on the competitor-list page (#423); `fleetName` is then "Entries".
   *  The only page a series with no races yet can publish. */
  isEntryList?: boolean;
  /** Set on a supporting page that is not a fleet's results and has no flag of
   *  its own — a split-fleet series' fleet assignments. Keeps listings from
   *  labelling it as the publication's standings. */
  isAuxiliary?: boolean;
  /** Set on a results page whose name is its own rather than a fleet's — a
   *  championship's standings page. Keeps listings from relabelling it. */
  isNamedPage?: boolean;
  /** Set on the Schedule page (ADR-014, Decision 4); `fleetName` is then
   *  "Schedule". Also `isAuxiliary`, which is how listings treat it. */
  isSchedule?: boolean;
  html: string;
  /** What the page shows, for the published results API's published view
   *  (ADR-015). Absent on a page the API has nothing to say about. */
  view?: PageView;
  /** The Schedule page's races and a way to render it again with links to
   *  their results: only the publish handler knows where those will be
   *  served, so it renders the published page itself. */
  schedule?: { rows: ScheduleRow[]; render(rows: ScheduleRow[]): string };
}

/** Everything one build of a series' publishable output yields: the pages,
 *  and the public JSON export they were rendered from. `exportJson` is the
 *  serialized `PublicSeriesExport` — the same bytes the pages embed in their
 *  "Open in Sail Scoring" link — so the publish handler can store the
 *  publication's `.sailscoring.json` data file (ADR-012) byte-identical to
 *  what the pages carry. Absent when the series opts out
 *  (`includeJsonExport`) or the build produces no export (an entry-list-only
 *  build, which has no results to export). */
export interface FleetHtmlBuild {
  files: FleetHtmlFile[];
  exportJson?: string;
  /** What the publication holds, counted from the snapshot the pages were
   *  built from — stored with it for the public indexes. */
  summary?: PublicationSummary;
  /** Every competitor's whole-series placing, from the standings these
   *  pages were built from — what the public ranking and competitor pages
   *  read once the series is published. Only built when asked for. */
  placings?: PublishedPlacing[];
  /** Races a fleet can't score under the ORC option they resolved to — the
   *  start carries no course to correct over, so nobody in them is scored.
   *  A download says so on the page; publishing refuses. Absent on the
   *  split-fleet path, which builds its pages separately. */
  unscorable?: UnscorableRace[];
}

/** One fleet's race that went unscored, named the way a scorer reads it. */
export interface UnscorableRace {
  fleetId: string;
  fleetName: string;
  raceNumber: number;
  raceName?: string;
  /** The ORC scoring option the race resolved to. */
  option?: string;
  /** The gun time of the start the fleet sailed in, naming the start to open. */
  startTime?: string;
}

/**
 * The IRC listing a fleet's ratings were read off, if they agree on one.
 *
 * Derived from the certificates recorded on the boats when Update Handicaps
 * applied them, so it states only what actually happened. Boats rated by hand
 * carry nothing, and a fleet whose boats disagree about the source — a
 * re-rated boat picked up from a later listing, say — says nothing rather
 * than picking one of them, since a single line cannot honestly cover both.
 */
function ircRatingSourceOf(
  competitors: readonly Competitor[],
): { source: string; updatedAt?: string } | undefined {
  const seen = new Set<string>();
  let found: { source: string; updatedAt?: string } | undefined;
  for (const c of competitors) {
    const cert = c.ircCert;
    if (!cert?.source) continue;
    const key = `${cert.source}|${cert.sourceUpdatedAt ?? ''}`;
    seen.add(key);
    found ??= {
      source: cert.source,
      ...(cert.sourceUpdatedAt ? { updatedAt: cert.sourceUpdatedAt } : {}),
    };
  }
  return seen.size === 1 ? found : undefined;
}

/**
 * The two footer links a page carries over its own data: "Open in Sail
 * Scoring", and the data file itself.
 *
 * A page with a published data file behind it references it (ADR-012) — the
 * `/open` route reads the file into a read-only view of the series that needs
 * no account (#475), since a published page's reader is nearly always signed
 * out and being asked to sign in to look at results they were already looking
 * at is the wrong first move. Saving a copy is still an import, and still
 * asks. Everything else — a download, an FTP push of a series that was never
 * published — embeds the payload instead, which is what lets a downloaded
 * copy outlive an unpublish.
 *
 * No export, or no `NEXT_PUBLIC_APP_URL` to point at, means no links: the
 * footer falls back to the plain credit line.
 */
function footerDataLinks(
  publicExportJson: string | null,
  dataPath: string | undefined,
): { openInAppUrl?: string; dataFileUrl?: string } {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!publicExportJson || !appUrl) return {};
  if (dataPath) {
    return {
      openInAppUrl: `${appUrl}/open?from=${encodeURIComponent(dataPath)}`,
      dataFileUrl: `${appUrl}${dataPath}`,
    };
  }
  const bytes = new TextEncoder().encode(publicExportJson);
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  const b64 = btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return { openInAppUrl: `${appUrl}/import#data=${b64}` };
}

/**
 * The scorer's notes for one page (#511), as `DocumentChrome` takes them: the
 * publication-wide note, and this page's own. Empty keys are left out, so a
 * series with nothing to say adds nothing to any chrome.
 */
function noteChrome(
  series: Pick<Series, 'seriesNote' | 'pageNotes'>,
  page: NotePageRef,
  enabled: boolean | undefined,
): { seriesNote?: string; pageNote?: string } {
  if (!enabled) return {};
  const pageNote = pageNoteFor(series.pageNotes, page);
  return {
    ...(series.seriesNote?.trim() ? { seriesNote: series.seriesNote } : {}),
    ...(pageNote ? { pageNote } : {}),
  };
}

/**
 * The Schedule page (ADR-014, Decision 4): every race of the series, sailed
 * or not, with each start's gun and fleets. Built from the full snapshot —
 * the one output that is — and needing no entries, so the schedule can go up
 * as soon as the season's races are generated. Its page names the fleets a
 * reader would recognise: the app's own `Default` and `Unknown` are left
 * out.
 */
async function buildScheduleFile(
  full: SeriesSnapshot,
  repos: ExportRepos,
  seriesIndexUrl: string | undefined,
  includePageNotes?: boolean,
): Promise<FleetHtmlFile> {
  const series = await resolveSeriesLogoDefaults(full.series, repos.logoRepo);
  const sailed = new Set(full.finishes.map((f) => f.raceId));
  const schedule = buildSchedule({
    races: full.races,
    raceStarts: full.raceStarts,
    fleets: full.fleets.filter((f) => !isSyntheticFleetName(f.name)),
    sailedRaceIds: sailed,
  });
  const rows: ScheduleRow[] = schedule.map((r) => ({
    race: r.race,
    name: r.name,
    date: r.date,
    starts: r.starts,
    sailed: r.sailed,
  }));
  const render = (withLinks: ScheduleRow[]) =>
    renderScheduleHtml(
      {
        series: { name: series.name, venue: series.venue, startDate: series.startDate, endDate: series.endDate, venuePosition: series.venuePosition },
        leftLogoUrl: series.venueLogoUrl || undefined,
        rightLogoUrl: series.eventLogoUrl || undefined,
        leftUrl: series.venueUrl || undefined,
        rightUrl: series.eventUrl || undefined,
        ...(series.sponsors?.length ? { sponsors: series.sponsors } : {}),
        ...(seriesIndexUrl ? { seriesIndexUrl } : {}),
        ...noteChrome(series, { fleetName: SCHEDULE_PAGE }, includePageNotes),
      },
      withLinks,
    );
  return {
    fleetName: SCHEDULE_PAGE,
    isDefault: false,
    isAuxiliary: true,
    isSchedule: true,
    html: render(rows),
    view: { kind: 'schedule', races: schedule.map((r) => ({ ...r, results: null })) },
    schedule: { rows, render },
  };
}

/**
 * The competitor-list page (#423) — the entry list, buildable with no races
 * sailed. Kept separate from the per-fleet build below because it shares none
 * of its machinery: no standings, no scoring, no JSON export, nothing that
 * needs a race to exist.
 */
async function buildCompetitorListFile(
  snapshot: SeriesSnapshot,
  seriesIndexUrl: string | undefined,
  generatedAt: Date,
  includePageNotes?: boolean,
): Promise<FleetHtmlFile> {
  const { series, competitors, fleets } = snapshot;
  const fleetById = new Map(fleets.map((f) => [f.id, f]));

  /**
   * The fleets worth naming beside a boat on a public entry list.
   *
   * Two things have to be filtered out. `Default` and `Unknown` are the app's
   * own names, never a scorer's. And a split-fleet series mints a fresh set of
   * fleets per assignment round, reusing the same labels — round 2's Blue is a
   * different row to round 1's Blue — while membership is appended rather than
   * replaced, so a boat two rounds in is in `[Default, Yellow, Blue]`. Listing
   * those verbatim reads as though the boat is in two fleets at once, and says
   * nothing about which one it is actually racing in.
   *
   * So round fleets collapse to the latest one the boat holds — the fleet it
   * races in now, which is what a competitor reading the list wants — while
   * ordinary fleets, which a boat can genuinely be scored in several of, are
   * all kept. Rounds mint their fleets with an increasing `displayOrder`, so
   * that is the ordering.
   *
   * `displayOrder` also decides what comes first, rather than the order this
   * boat's membership happened to be written in: two boats in the same pair
   * of fleets must read the same way on a page competitors read.
   */
  const displayFleets = (c: Competitor): Fleet[] => {
    const own = competitorFleets(c.fleetIds, fleetById)
      .filter((f) => !isSyntheticFleetName(f.name));
    const rounds = own.filter((f) => f.splitRoundId);
    const latestRound = rounds.reduce<Fleet | null>(
      (best, f) => (best === null || f.displayOrder > best.displayOrder ? f : best),
      null,
    );
    return own.filter((f) => !f.splitRoundId || f.id === latestRound?.id);
  };
  const enabledCompetitorFields =
    series.enabledCompetitorFields ?? defaultEnabledCompetitorFields();
  const flagSvgByCode =
    enabledCompetitorFields.includes('nationality') && competitors.some((c) => c.nationality)
      ? (await import('./nationality/flags')).NATIONAL_FLAGS
      : undefined;

  // Fleet display order, then sail number. The snapshot already sorts
  // competitors by sail number, so a stable sort on fleet order is enough.
  const fleetOrder = new Map(fleets.map((f, i) => [f.id, i]));
  const firstFleetOrder = (c: Competitor): number =>
    Math.min(...c.fleetIds.map((id) => fleetOrder.get(id) ?? Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
  const ordered = [...competitors].sort((a, b) => firstFleetOrder(a) - firstFleetOrder(b));

  // The starters checklist rides on the page, printable from it: one table
  // per start, each boat once. The boat name and class go on it only when
  // the series records them, like every other optional column here; the
  // helm, by the sign in/out sheet's rule, always.
  const primaryPersonLabel = series.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL;
  const { personOf } = helmOrPrimaryNamer({ competitors, primaryPersonLabel, enabledCompetitorFields });
  const checklist = buildStartersChecklist({
    fleets,
    competitors: competitors.map((c) => {
      const person = personOf(c);
      return {
        sailNumber: c.sailNumber,
        fleetIds: c.fleetIds,
        ...(enabledCompetitorFields.includes('boatName') && c.boatName ? { boatName: c.boatName } : {}),
        ...(enabledCompetitorFields.includes('boatClass') && c.boatClass ? { boatClass: c.boatClass } : {}),
        ...(person ? { person } : {}),
      };
    }),
    startGroups: series.defaultStartSequence,
  });

  // The sign in/out sheet rides on it too: the register the office prints
  // for helms to sign before launching and, at some clubs, on coming back.
  const signInOut = buildSignInOutSheet({
    fleets,
    competitors,
    primaryPersonLabel,
    enabledCompetitorFields,
  });

  // The classes the page is tabled by, and which fleets each is scored under
  // (#534). Worked out from the fleets themselves — nothing on a fleet says
  // which class it belongs to — over the fleets the page actually displays,
  // so a championship's per-round fleets are grouped as they are shown.
  const displayed = new Map(competitors.map((c) => [c.id, displayFleets(c)]));
  const displayedFleets = fleets.filter((f) =>
    competitors.some((c) => displayed.get(c.id)!.some((df) => df.id === f.id)),
  );
  const entered = (c: Competitor, fleetId: string): boolean =>
    displayed.get(c.id)!.some((f) => f.id === fleetId);
  const membersByFleetId = new Map(
    displayedFleets.map((f) => [
      f.id,
      new Set(competitors.filter((c) => entered(c, f.id)).map((c) => c.id)),
    ]),
  );
  const groups = groupFleets(displayedFleets, membersByFleetId);

  /**
   * Whether to table the page by class at all.
   *
   * It earns its place only where some class is scored under more than one
   * fleet — that is the shape a single table reads badly for. A championship
   * dealing Yellow and Blue fleets, or a one-design series, groups into a
   * table per fleet and gains nothing from it, so those keep the one table
   * and its Fleet column.
   *
   * And a boat entered in no fleet the page displays has no table to sit in;
   * publishing an entry list that quietly omits a boat is worse than
   * publishing a flat one, so its presence keeps the page flat too.
   */
  const tabled =
    groups.some((g) => g.fleets.length > 1) &&
    competitors.every((c) => displayed.get(c.id)!.length > 0);

  const rowFor = (c: Competitor): CompetitorListRow => ({
    competitorId: c.id,
    sailNumber: c.sailNumber,
    ...(c.bowNumber ? { bowNumber: c.bowNumber } : {}),
    ...(c.entryNumber ? { entryNumber: c.entryNumber } : {}),
    ...(c.tallyNumber ? { tallyNumber: c.tallyNumber } : {}),
    ...(c.boatName ? { boatName: c.boatName } : {}),
    ...(c.boatClass ? { boatClass: c.boatClass } : {}),
    names: c.names,
    ...(c.owners?.length ? { owners: c.owners } : {}),
    ...(c.helms?.length ? { helms: c.helms } : {}),
    ...(c.crewNames?.length ? { crewNames: c.crewNames } : {}),
    ...(c.clubs.length ? { clubs: c.clubs } : {}),
    ...(c.nationality ? { nationality: c.nationality } : {}),
    ...(c.worldSailingId ? { worldSailingId: c.worldSailingId } : {}),
    ...(c.subdivisions && Object.keys(c.subdivisions).length > 0
      ? { subdivisions: c.subdivisions }
      : {}),
    ...(c.customFields && Object.keys(c.customFields).length > 0
      ? { customFields: c.customFields }
      : {}),
    ...(c.gender ? { gender: c.gender } : {}),
    ...(c.age != null ? { age: c.age } : {}),
    fleetNames: displayed.get(c.id)!.map((f) => f.name),
  });

  /**
   * One table's columns and rows.
   *
   * A class scored under two systems gets a rating column per fleet, headed
   * by what tells the fleets apart — `IRC`, `HPH` — so a boat is one row and
   * which fleets it is in is said by which ratings it carries. Where nothing
   * tells them apart the column takes the name the certificate and the
   * results tables use for the number: `TCC`, `TCF`, `Starting H`.
   *
   * A fleet scored on line honours has no rating to print, so its column
   * marks the entry instead — but only where the class holds more than one
   * fleet and the column is the only thing that would say a boat is in it.
   *
   * Rows lead with the boats entered under every one of the class's fleets,
   * so the fully rated boats are read together rather than interleaved with
   * the ones racing under a single system.
   */
  const buildGroup = (group: (typeof groups)[number]): CompetitorListGroup => {
    const columns = group.fleets
      .map((gf) => {
        const fleet = fleetById.get(gf.id)!;
        const label =
          gf.label ?? ratingUnitLabel(fleet) ?? (group.fleets.length > 1 ? fleet.name : null);
        return label === null ? null : { fleet, label };
      })
      .filter((c): c is { fleet: Fleet; label: string } => c !== null);
    const rank = (c: Competitor): [number, number] => {
      const indices = group.fleets
        .map((gf, i) => (entered(c, gf.id) ? i : -1))
        .filter((i) => i >= 0);
      return [-indices.length, indices[0] ?? group.fleets.length];
    };
    const members = ordered.filter((c) => group.fleets.some((gf) => entered(c, gf.id)));
    const sorted = [...members].sort((a, b) => {
      const [ac, ai] = rank(a);
      const [bc, bi] = rank(b);
      return ac - bc || ai - bi;
    });
    return {
      heading: group.name,
      ratingColumns: columns.map((c) => c.label),
      rows: sorted.map((c) => ({
        ...rowFor(c),
        ratings: columns.map(({ fleet }) => {
          if (!entered(c, fleet.id)) return null;
          if (fleet.scoringSystem === 'scratch') return '\u2713';
          return competitorRatingFor(c, fleet) ?? '';
        }),
      })),
    };
  };

  const listGroups: CompetitorListGroup[] = tabled
    ? groups.map(buildGroup)
    : [{ ratingColumns: [], rows: ordered.map(rowFor) }];

  return {
    fleetName: ENTRIES_PAGE,
    isDefault: false,
    isEntryList: true,
    view: {
      kind: 'entries',
      groups: listGroups,
      count: competitors.length,
      display: {
        enabledCompetitorFields,
        primaryPersonLabel: series.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL,
        ...(series.multiPersonFields ? { multiPersonFields: series.multiPersonFields } : {}),
        subdivisionAxes: series.subdivisionAxes ?? [],
        ...(series.customFields?.length ? { customFields: series.customFields } : {}),
        ...(series.resultsColumns ? { resultsColumns: series.resultsColumns } : {}),
      },
    },
    html: renderCompetitorListHtml(
      {
        series: { name: series.name, venue: series.venue, startDate: series.startDate, endDate: series.endDate, venuePosition: series.venuePosition },
        leftLogoUrl: series.venueLogoUrl || undefined,
        rightLogoUrl: series.eventLogoUrl || undefined,
        leftUrl: series.venueUrl || undefined,
        rightUrl: series.eventUrl || undefined,
        ...(series.sponsors?.length ? { sponsors: series.sponsors } : {}),
        generatedAt,
        ...(seriesIndexUrl ? { seriesIndexUrl } : {}),
        ...noteChrome(series, { fleetName: ENTRIES_PAGE }, includePageNotes),
      },
      listGroups,
      {
        enabledCompetitorFields,
        subdivisionAxes: series.subdivisionAxes ?? [],
        ...(series.customFields?.length ? { customFields: series.customFields } : {}),
        ...(series.resultsColumns ? { resultsColumns: series.resultsColumns } : {}),
        primaryPersonLabel: series.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL,
        ...(series.multiPersonFields ? { multiPersonFields: series.multiPersonFields } : {}),
        // The column earns its place only when the roster is actually
        // split across fleets a reader would recognise — counting the
        // synthetic ones would show a column of blanks. A page tabled by
        // class has no use for it: each table is one class already.
        multiFleet: !tabled && new Set(displayedFleets.map((f) => f.name)).size > 1,
        entryCount: competitors.length,
        ...(flagSvgByCode ? { flagSvgByCode } : {}),
        checklist,
        signInOut,
      },
    ),
  };
}

/** Build one HTML string per page: per fleet (or per (sub-series, fleet) when
 *  the series has blocks) — plus, for a multi-fleet series, one combined page
 *  per publishing group, leading its view's cluster. On a block series a
 *  group applies within each block (one combined page per (block, group)).
 *  With `series.publishIndividualFleetPages` off, a view that has a combined
 *  page emits no standalone fleet entries — its output is exactly its
 *  combined pages. */
/**
 * A race nobody has sailed: not one boat has a row in it — no finisher, no
 * code a scorer entered by hand, not even a start-area check-in. It is a slot
 * in the schedule, not a result.
 *
 * A gun time is not evidence: it can be the scheduled start typed in from the
 * sailing instructions when the schedule was set up, and on a two-race day it
 * can be race two's real gun, fired while race one's results are still being
 * entered — publishing then puts a column of DNCs on the page for the race
 * the fleet is out sailing. What makes a race publishable is a boat row. The
 * race that was started and then abandoned, or that everyone retired from,
 * keeps its column on the strength of its check-ins (`startPresent`, which
 * the engine already counts as a starter) and the codes a scorer recorded —
 * all of them finish rows.
 *
 * Such a race is dropped from everything this module builds: the summary
 * table would otherwise carry a column of DNCs against every boat that adds
 * up to nothing, which reads to a competitor as a scoring error against a
 * race that has not happened. The scoring engine already treats it as
 * unsailed — it counts toward no total and no discard threshold — so nothing
 * about the standings changes but the column going away. The data file
 * published beside the pages is built from the same snapshot and so agrees
 * with them.
 *
 * This is a publishing decision, not a data one: the race stays in the
 * series, on the Races tab and in a saved `.sailscoring` file.
 */
/**
 * Every competitor's whole-series placing in a series as its pages are built:
 * the races sailed so far, scored as the series' settings say. `standings`
 * passes the scoring a caller has already done.
 */
function placingsOfSnapshot(
  snapshot: SeriesSnapshot,
  standings: Pick<FleetStandingsResult, 'fleetStandings'> = scoreSeriesSnapshot(snapshot),
): PublishedPlacing[] {
  return placingsOf(standings, {
    hasRaces: snapshot.races.length > 0,
    multiFleet: snapshot.fleets.length > 1,
  });
}

/** The placings a publish of the series would capture now, without building
 *  its pages — for capturing them for publications made before placings
 *  were. Null when the series doesn't exist. */
export async function currentPlacings(
  repos: ExportRepos,
  seriesId: string,
): Promise<PublishedPlacing[] | null> {
  const snapshot = dropUnsailedRaces(await loadSeriesSnapshot(repos, seriesId));
  return snapshot ? placingsOfSnapshot(snapshot) : null;
}

function dropUnsailedRaces(snapshot: SeriesSnapshot | null): SeriesSnapshot | null {
  if (!snapshot) return null;
  const hasBoatRow = new Set(snapshot.finishes.map((f) => f.raceId));
  const sailed = snapshot.races.filter((r) => hasBoatRow.has(r.id));
  if (sailed.length === snapshot.races.length) return snapshot;
  const keep = new Set(sailed.map((r) => r.id));
  return {
    ...snapshot,
    races: sailed,
    raceStarts: snapshot.raceStarts.filter((rs) => keep.has(rs.raceId)),
    ratingOverrides: snapshot.ratingOverrides.filter((o) => keep.has(o.raceId)),
  };
}

/**
 * A standing cut down to some of its races: every per-race array keeps the
 * entries at `indices`, in that order. The totals stand as scored — a page
 * only drops races that counted for nothing — so nothing is recomputed.
 */
function standingOverRaces(s: Standing, indices: readonly number[]): Standing {
  const pick = <T,>(xs: readonly T[]): T[] => indices.map((i) => xs[i]);
  return {
    ...s,
    racePoints: pick(s.racePoints),
    raceRanks: pick(s.raceRanks),
    raceCodes: pick(s.raceCodes),
    racePenaltyCodes: pick(s.racePenaltyCodes),
    racePenaltyOverrides: pick(s.racePenaltyOverrides),
    ...(s.racePenaltyLabels ? { racePenaltyLabels: pick(s.racePenaltyLabels) } : {}),
    ...(s.racePenaltyInPoints ? { racePenaltyInPoints: pick(s.racePenaltyInPoints) } : {}),
    raceDiscards: pick(s.raceDiscards),
    raceNonDiscardable: pick(s.raceNonDiscardable),
    raceRedressFlags: pick(s.raceRedressFlags),
    raceExcluded: pick(s.raceExcluded),
    ...(s.raceNotScored ? { raceNotScored: pick(s.raceNotScored) } : {}),
    ...(s.raceNotInFleet ? { raceNotInFleet: pick(s.raceNotInFleet) } : {}),
  };
}

export async function buildFleetHtmlFiles(
  // Only the six read repos are needed (same surface as `buildPublicExport`),
  // so this accepts the narrower `ExportRepos` — that lets the server publish
  // handler build it directly from `createRepos()` without the file-only
  // `listSeriesNames` / `deleteSeriesChildren` members.
  repos: ExportRepos,
  seriesId: string,
  // Series-index URL (`/p/{ws}/{slug}`) for the in-app publish path. When given,
  // each fleet page gets a `← {series name}` breadcrumb up to its listing. Left
  // undefined for downloads, FTP uploads, and previews, which have no `/p/`
  // parent — see `SeriesResultsData.seriesIndexUrl`.
  seriesIndexUrl?: string,
  // Append the prize-sheet page (#240) when the series has prizes. Opt-in:
  // the publish path and preview pass the workspace's `prizes` feature state;
  // the FTP path never asks (its per-fleet path mapping has no slot for a
  // non-fleet page).
  // `includeEntryList` appends the competitor-list page (#423), gated on the
  // workspace's `entry-list` feature by the publish path and preview. It is
  // also the one page a series with no races can publish at all.
  // `raceResultsHref` is the split-fleet per-race results page's URL relative
  // to the championship standings page; only the publish handler knows where
  // both will be served, so only it passes one — preview, download and FTP
  // leave the championship's race columns unlinked.
  // `scoringNotesHref` is the championship's Scoring notes page relative to
  // its standings, on the same terms. Where it is known the standings link to
  // it and leave the format and the data links to it; where it is not, the
  // standings keep the format folded at their foot.
  // `includeTrackData` says the workspace's `racesense-import` feature is on;
  // the columns still need the series' own `publishTrackData` opt-in, and
  // each renders only where a boat carries the value.
  // `includePageNotes` says the workspace's `page-notes` feature is on (#511).
  // Same contract as the prize sheet: notes that arrive on an imported series
  // are kept but stay off the pages until the workspace enables the feature.
  // `dataPath` is the site-relative path the publication's data file will be
  // served at (`/p/{ws}/{slug}/{name}.sailscoring.json`, ADR-012). Passed
  // when the output has a published data file behind it — the publish
  // handler always, the FTP path when the series is also published. When
  // set, pages reference the data instead of embedding it: "Open in Sail
  // Scoring" becomes `/import?from={dataPath}` (path + query survive
  // sign-in, unlike a fragment), the footer links the file itself, and the
  // head declares it as the page's JSON alternate. Downloads and FTP of a
  // never-published series leave it unset and keep the self-contained
  // embedded payload — that is what lets a downloaded copy outlive an
  // unpublish.
  // `generatedAt` is the time the pages say the results are provisional as
  // of. Now, by default; a rebuild of an existing publication passes the
  // time of the publish it is re-rendering, so old results are not restamped
  // as fresh.
  // `includePlacings` returns every competitor's placing with the pages, for
  // the publish handler to store (`published_placings`).
  opts?: {
    includePlacings?: boolean;
    includePrizes?: boolean;
    includeEntryList?: boolean;
    includeTrackData?: boolean;
    includePageNotes?: boolean;
    raceResultsHref?: string;
    scoringNotesHref?: string;
    dataPath?: string;
    generatedAt?: Date;
    /** Append the Schedule page (ADR-014, Decision 4), gated on the
     *  workspace's `schedule-page` feature by the publish path and preview.
     *  It is the one page a series with no entries yet can publish. */
    includeSchedule?: boolean;
    /** How to read a course-cards data set's captured chart, so a published
     *  constructed course can be drawn on the club's own water. Passed in
     *  rather than imported: the dialogs fetch it from the app's origin and
     *  the publish route reads it off disk. Omit it and courses draw on plain
     *  ground, as they did before there were charts. */
    loadCourseBackground?: (set: string) => Promise<CourseBackground | undefined>;
  },
): Promise<FleetHtmlBuild | null> {
  // The schedule is the one output built from every race, sailed or not;
  // everything else publishes only what has been sailed.
  const full = await loadSeriesSnapshot(repos, seriesId);
  const snapshot = dropUnsailedRaces(full);
  if (!full || !snapshot) return null;
  const generatedAt = opts?.generatedAt ?? new Date();
  const scheduleFiles = opts?.includeSchedule
    ? [await buildScheduleFile(full, repos, seriesIndexUrl, opts?.includePageNotes)]
    : [];
  // A series with no entries has no results page to publish, but its
  // schedule can go up as soon as the season's races are in.
  if (snapshot.competitors.length === 0) {
    return scheduleFiles.length > 0
      ? { files: scheduleFiles, summary: summariseSnapshot(snapshot, false) }
      : null;
  }
  // The charts this series' courses sit on, which for all but a rare series
  // is one: where more than one chart covers a course, the one that holds the
  // most of the series' courses.
  const courseBackgroundSet = seriesChartSet(snapshot.raceStarts);
  const courseBackgrounds = await loadCourseCharts(
    snapshot.raceStarts,
    courseBackgroundSet,
    opts?.loadCourseBackground,
  );
  // Split-fleet series (#328): the published output is the championship
  // standings page (tiered, fleet-tinted, cut line), the per-race results
  // page (every stage race, one table per fleet), and the rolling
  // fleet-assignments page — the per-round fleets never get standings pages
  // of their own. Shared by preview, download, and publish, like the
  // per-fleet path below.
  const splitFleets = await repos.splitFleets?.get(seriesId);
  const isChampionship = !!splitFleets && splitFleets.rounds.length > 0;
  const summary = summariseSnapshot(snapshot, isChampionship);
  // Before race one a fleet page publishes as a placeholder — its entrants,
  // unranked — so the results link can go live with the event rather than
  // after the first race. A championship has no such page: its standings are
  // tiered by a split that has not happened, so it publishes its fleet
  // assignments and the entry list, and nothing scored.
  const noRacesSailed = snapshot.races.length === 0;
  // What this series publishes, from the one function that answers that —
  // the same list the publish dialog renders its rows from, for either
  // destination. Which of these actually render is decided below: a page
  // with nothing in it is dropped rather than published empty.
  const pages = resolvePublishPages({
    series: snapshot.series,
    fleets: snapshot.fleets,
    splitFleets: isChampionship,
    beforeFirstRace: noRacesSailed,
    features: {
      prizes: !!opts?.includePrizes,
      entryList: !!opts?.includeEntryList,
      schedule: !!opts?.includeSchedule,
    },
  });
  const publishes = (kind: PublishPageKind): boolean => pages.some((p) => p.kind === kind);
  // Empty venue/event logo slots inherit the workspace defaults, so the
  // rendered header and the embedded JSON both carry them. Ahead of the
  // split-fleet branch: a championship's pages take the same header as
  // everything else, so they need the same resolution.
  snapshot.series = await resolveSeriesLogoDefaults(snapshot.series, repos.logoRepo);
  if (isChampionship && splitFleets) {
    // Same on-demand flag loading as the per-fleet path below: the ~2.5 MB
    // SVG payload is pulled only when the Nat column will actually render.
    const enabledCompetitorFields =
      snapshot.series.enabledCompetitorFields ?? defaultEnabledCompetitorFields();
    const wantsFlags =
      enabledCompetitorFields.includes('nationality') &&
      snapshot.competitors.some((c) => c.nationality);
    const splitChrome = {
      venue: snapshot.series.venue,
      startDate: snapshot.series.startDate,
      endDate: snapshot.series.endDate,
      venuePosition: snapshot.series.venuePosition,
      ...(snapshot.series.venueLogoUrl ? { leftLogoUrl: snapshot.series.venueLogoUrl } : {}),
      ...(snapshot.series.eventLogoUrl ? { rightLogoUrl: snapshot.series.eventLogoUrl } : {}),
      ...(snapshot.series.venueUrl ? { leftUrl: snapshot.series.venueUrl } : {}),
      ...(snapshot.series.eventUrl ? { rightUrl: snapshot.series.eventUrl } : {}),
      ...(snapshot.series.sponsors?.length ? { sponsors: snapshot.series.sponsors } : {}),
      generatedAt,
      ...(snapshot.series.resultsStatus === 'final'
        ? {
            resultsFinal: true,
            ...(snapshot.series.finalisedAt
              ? { finalisedAt: new Date(snapshot.series.finalisedAt) }
              : {}),
          }
        : {}),
      ...(seriesIndexUrl ? { seriesIndexUrl } : {}),
      // Officials are named non-competitors, so the standing team reaches
      // these pages only on the series' opt-in — the same decision, made in
      // the same place, as the per-fleet path below.
      ...(snapshot.series.publishOfficials && snapshot.series.officials?.length
        ? { officials: snapshot.series.officials }
        : {}),
    };
    const input = {
      seriesName: snapshot.series.name,
      config: splitFleets.config,
      rounds: splitFleets.rounds,
      fleets: snapshot.fleets,
      competitors: snapshot.competitors,
      races: snapshot.races,
      raceStarts: snapshot.raceStarts,
      finishes: snapshot.finishes,
      dnfScoring: snapshot.series.dnfScoring,
      scoringCodes: snapshot.series.scoringCodes,
      enabledCompetitorFields,
      ...(snapshot.series.resultsColumns ? { resultsColumns: snapshot.series.resultsColumns } : {}),
      ...(opts?.includeTrackData && snapshot.series.publishTrackData
        ? { showTrackData: true }
        : {}),
      // Lets the race-results page name each race's own team. Conditions need
      // no flag: they describe the racing, not a person.
      ...(snapshot.series.publishOfficials ? { publishOfficials: true } : {}),
      ...(wantsFlags
        ? { flagSvgByCode: (await import('./nationality/flags')).NATIONAL_FLAGS }
        : {}),
    };
    // The championship's own data file. The export carries the config and
    // rounds behind these pages, so a reader who opens it gets the standings
    // they were looking at rather than a series of unexplainable round
    // fleets. Built here rather than by the per-fleet path below, which this
    // branch returns ahead of.
    const splitExport = (snapshot.series.includeJsonExport ?? true)
      ? buildPublicExportFromSnapshot(snapshot, {
          exportedAt: generatedAt,
          splitFleets,
        })
      : null;
    const splitExportJson = splitExport ? JSON.stringify(splitExport) : null;
    const splitLinks = footerDataLinks(splitExportJson, opts?.dataPath);
    const splitPageChrome = {
      ...splitChrome,
      ...splitLinks,
      ...(opts?.scoringNotesHref ? { scoringNotesHref: opts.scoringNotesHref } : {}),
    };
    // Each of the three carries its own note: the assignments page is the one
    // most likely to need a sentence saying it does not reconcile with the
    // standings, and that sentence has no business on the standings.
    const splitNote = (fleetName: string, isDefault = false) =>
      noteChrome(snapshot.series, { fleetName, isDefault }, opts?.includePageNotes);
    const assignmentsFile = {
      fleetName: FLEET_ASSIGNMENTS_PAGE,
      isDefault: false,
      isAuxiliary: true,
      html: renderSplitFleetAssignmentsPage(input, {
        ...splitPageChrome,
        ...splitNote(FLEET_ASSIGNMENTS_PAGE),
      }),
    };
    // The entry list rides along here too. This branch returns early, so
    // the append at the end of the per-fleet path below never runs for a
    // championship — and a championship is the regime most likely to want
    // its entry list published.
    const entryListFiles = publishes('entries')
      ? [await buildCompetitorListFile(snapshot, seriesIndexUrl, generatedAt, opts?.includePageNotes)]
      : [];
    // Nothing scored yet, so no export either: just who sails in which fleet.
    const placings = opts?.includePlacings
      ? placingsOfSnapshot(snapshot)
      : undefined;
    if (noRacesSailed) {
      return {
        files: [assignmentsFile, ...entryListFiles, ...scheduleFiles],
        summary,
        ...(placings ? { placings } : {}),
      };
    }
    // Null while no stage race has sheet rows — the championship page then
    // has nothing to link to either.
    const raceResultsHtml = renderSplitFleetRaceResultsPage(input, {
      ...splitPageChrome,
      ...splitNote(RACE_RESULTS_PAGE),
    });
    const primaryLabel = snapshot.series.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL;
    return { summary, ...(placings ? { placings } : {}), files: [
      {
        fleetName: CHAMPIONSHIP_PAGE,
        isDefault: true,
        isNamedPage: true,
        view: championshipStandingsView(input, primaryLabel),
        html: renderSplitFleetStandingsPage(input, {
          ...splitPageChrome,
          ...splitNote(CHAMPIONSHIP_PAGE, true),
          ...(raceResultsHtml && opts?.raceResultsHref
            ? { raceResultsHref: opts.raceResultsHref }
            : {}),
        }),
      },
      ...(raceResultsHtml
        ? [
            {
              fleetName: RACE_RESULTS_PAGE,
              isDefault: false,
              isNamedPage: true,
              view: championshipRacesView(input, primaryLabel),
              html: raceResultsHtml,
            },
          ]
        : []),
      assignmentsFile,
      {
        fleetName: SCORING_NOTES_PAGE,
        isDefault: false,
        isAuxiliary: true,
        html: renderSplitFleetScoringNotesPage(input, {
          ...splitPageChrome,
          ...splitNote(SCORING_NOTES_PAGE),
        }),
      },
      ...entryListFiles,
      ...scheduleFiles,
    ], ...(splitExportJson ? { exportJson: splitExportJson } : {}) };
  }
  const {
    series,
    competitors,
    fleets,
    races,
    subSeries,
    finishes: allFinishes,
    raceStarts: allRaceStarts,
    ratingOverrides: allRatingOverrides,
  } = snapshot;
  const seriesStruckByFleet = buildRaceFleetExclusionMap(series.raceFleetExclusions);
  const { fleetStandings: fleetResults } = scoreSeriesSnapshot(snapshot);

  // Races no fleet could score. Reported off the whole-series scoring rather
  // than per view: a race a fleet can't score is unscorable in every block
  // that holds it, and the scorer fixes it once. Only the ORC gap belongs
  // here: it leaves the race a column of blanks, which is what publishing
  // refuses over. A fleet missing from a race's start still scores the race,
  // on finishing order — wrong, and worth the Standings tab saying so, but
  // not a page of nothing, so it doesn't hold the publish.
  const raceByIdForGaps = new Map(races.map((r) => [r.id, r]));
  const unscorable: UnscorableRace[] = fleetResults.flatMap(({ fleet, raceGaps }) =>
    raceGaps.filter((gap) => gap.reason === 'orc_course_missing').map((gap) => {
      const race = raceByIdForGaps.get(gap.raceId);
      const start = allRaceStarts.find((st) => st.raceId === gap.raceId && st.fleetIds.includes(fleet.id));
      return {
        fleetId: fleet.id,
        fleetName: fleet.name,
        raceNumber: race?.raceNumber ?? 0,
        ...(race?.name ? { raceName: race.name } : {}),
        ...(gap.option ? { option: gap.option } : {}),
        ...(start?.startTime ? { startTime: start.startTime } : {}),
      };
    }),
  );

  const isSingleDefault = fleets.length <= 1;

  // A single-race event publishes its race tables alone (#347) — every page
  // this path builds, per-fleet and combined alike. Split-fleet series never
  // reach here: their pages are built above, and a championship's tiered
  // standings are not a presentation this setting has any say over.
  const pageDetail: SectionDetail = series.publishDetail === 'races' ? 'races' : 'full';

  // Build the JSON export once for the whole series (embedded in every
  // fleet's HTML) from the snapshot and standings already in hand, so the
  // data is loaded and scored exactly once per export.
  const publicExport = (series.includeJsonExport ?? true)
    ? buildPublicExportFromSnapshot(snapshot, { fleetStandings: fleetResults, exportedAt: generatedAt })
    : null;
  // Serialized once: the same bytes feed the embedded link below and the
  // publication's stored data file, so the two can never drift.
  const publicExportJson = publicExport ? JSON.stringify(publicExport) : null;

  // Pull the inline flag SVG payload only when this export actually references
  // nationality codes. Dynamic import keeps the ~2.5 MB module out of the
  // standings-page bundle — it loads on demand the first time a scorer
  // triggers HTML export / publish / FTP upload.
  const flagsEnabled = (series.enabledCompetitorFields ?? defaultEnabledCompetitorFields()).includes('nationality');
  const anyNationality = competitors.some((c) => c.nationality);
  const flagSvgByCode = flagsEnabled && anyNationality
    ? (await import('./nationality/flags')).NATIONAL_FLAGS
    : undefined;

  const seriesInfo = { name: series.name, venue: series.venue, startDate: series.startDate, endDate: series.endDate, venueLogoUrl: series.venueLogoUrl, eventLogoUrl: series.eventLogoUrl, venueUrl: series.venueUrl, eventUrl: series.eventUrl, sponsors: series.sponsors, venuePosition: series.venuePosition };

  // The "Open in Sail Scoring" import URL is series-wide (the JSON covers
  // every fleet), so derive it once for all pages.
  const { openInAppUrl, dataFileUrl } = footerDataLinks(publicExportJson, opts?.dataPath);

  const results: FleetHtmlFile[] = [];

  // The discard rule a view scored with: the series' own, unless a
  // sub-series has one of its own, which its pages also state in full.
  interface ViewDiscards {
    thresholds: DiscardThreshold[];
    rule: DiscardRule | undefined;
    note?: string;
  }
  const seriesDiscards: ViewDiscards = {
    thresholds: series.discardThresholds ?? [],
    rule: discardRuleOf(series),
  };

  // Render one HTML page per fleet of a view: the whole series, or one
  // sub-series scored independently. Block pages renumber their races 1..n
  // within the block ("Spring Race 3", not the series-wide race number) and
  // carry the block name in the page title. Fleets in `skipFleetIds` get no
  // standalone page (they publish through a combined page instead). Returns
  // each fleet's data assembler so the caller can render combined pages from
  // the same scored inputs. `struckByFleet` is the view's own per-fleet race
  // strikes: a fleet's page leaves those races out, along with the ones it
  // had no start in.
  const renderView = (
    viewFleetResults: typeof fleetResults,
    viewRaces: typeof races,
    struckByFleet: Map<string, Set<string>> | undefined,
    subSeriesName?: string,
    skipFleetIds?: Set<string>,
    /** The discard rule the view scored with, and a sub-series' own rule as
     *  its pages state it. */
    discards: ViewDiscards = seriesDiscards,
  ): Map<string, SectionAssembler> => {
  const assemblerByFleetId = new Map<string, SectionAssembler>();
  const viewSeriesInfo = subSeriesName
    ? {
        ...seriesInfo,
        name: `${seriesInfo.name} — ${subSeriesName}`,
        // A block runs over its own races, not the whole series' dates.
        ...raceDateRange(viewRaces.map((r) => r.date)),
      }
    : seriesInfo;
  for (const { fleet, standings, nhcRaceScoresByRaceId, nhcAggregatesByRaceId, echoRaceScoresByRaceId, echoAggregatesByRaceId } of viewFleetResults) {
    const fleetCompetitorIds = new Set(standings.map((s) => s.competitor.id));
    // The races this fleet's page shows. The standings still carry a column
    // for every race in the view; `overOwnRaces` cuts each one down to match.
    // The Unknown bucket is no fleet, so no start can name it — it keeps the
    // whole view.
    const ownRaces = fleet.id === UNKNOWN_FLEET_ID
      ? viewRaces
      : fleetOwnRaces(fleet.id, viewRaces, allRaceStarts, struckByFleet?.get(fleet.id));
    const ownIndices = ownRaces.map((r) => viewRaces.indexOf(r));
    // How many races count, over the races the engine counted for this
    // fleet: those not excluded for it, which every boat in it shares.
    const sailedCount = standings[0]
      ? standings[0].raceExcluded.filter((excluded) => !excluded).length
      : ownRaces.length;
    const discardsCaption = sailedCount > 0
      ? `${discardCaption(
          sailedCount,
          Math.min(getDiscardCount(sailedCount, discards.thresholds, discards.rule), sailedCount),
          discards.rule,
        )}.`
      : undefined;
    const sailedEveryRace = ownRaces.length === viewRaces.length;
    const overOwnRaces = (rows: Standing[]): Standing[] =>
      sailedEveryRace ? rows : rows.map((s) => standingOverRaces(s, ownIndices));
    // A fleet that sat races out numbers the ones it sailed for itself: its
    // third race is its R3, the way the sailing instructions count a class's
    // races, not the series' R4. `order` keeps the series position, which is
    // what lines the race up with other fleets' on a combined page.
    const pageRaces = ownRaces.map((r, i) => ({
      ...r,
      order: r.raceNumber,
      raceNumber: sailedEveryRace ? r.raceNumber : i + 1,
    }));

    // Per-fleet race score maps (only this fleet's competitors)
    const isHandicap = fleet.scoringSystem !== 'scratch';
    const isNhc = fleet.scoringSystem === 'nhc';
    const isEcho = fleet.scoringSystem === 'echo';
    const raceStartByRaceId = new Map(
      allRaceStarts
        .filter((rs) => rs.fleetIds.includes(fleet.id))
        .map((rs) => [rs.raceId, rs]),
    );
    type RaceScoreCellForRender = {
      points: number;
      place: number | null;
      rank: number | null;
      resultCode: ResultCode | null;
      penaltyCode: PenaltyCode | null;
      penaltyOverride: number | null;
      penaltyInPoints?: boolean;
      penaltyLabel?: string;
      finishTime: string | null;
      elapsedSecs?: number | null;
      trackData?: FinishTrackData | null;
      tcfApplied?: number | null;
      tccOverride?: boolean;
      certificate?: 'secondary';
      newTcf?: number | null;
      elapsedTime?: number | null;
      courseElapsedTime?: number;
      laps?: number;
      correctedTime?: number | null;
      orc?: OrcRaceCalc;
      nhc?: { fairTcf: number; compScore: number; isExtreme: boolean; extremeDirection?: 'fast' | 'slow'; alphaApplied: number; provisionalTcf: number; adjustment: number };
      echo?: { ctRatio: number; fairTcf: number; adjustment: number; alphaApplied: number };
    };
    const codeTable = seriesCodeTable(series);
    const raceScoresByRaceId = new Map<string, Map<string, RaceScoreCellForRender>>(
      viewRaces.map((race) => {
        const fleetCompetitors = competitors.filter((c) => fleetCompetitorIds.has(c.id));
        // A boat out of this fleet for the race is not in its race table: its
        // finish is shown in the fleets it sailed the race in. The fleet that
        // boats in no fleet are scored under is no boat's, so it leaves no
        // one out.
        const outOfFleet = fleet.id === UNKNOWN_FLEET_ID
          ? new Set<string>()
          : boatsOutOfFleet(fleetCompetitors, fleet.id, race);
        // An ORC fleet's times as it was scored on them, so the finish and
        // elapsed columns show the second the corrected time was worked from.
        const finishesForRace = finishesScoredFor(
          fleet,
          allFinishes.filter((f) => f.raceId === race.id && !(f.competitorId && outOfFleet.has(f.competitorId))),
        );
        const finishByCompetitorId = new Map(
          finishesForRace
            .filter((f): f is typeof f & { competitorId: string } => f.competitorId !== null)
            .map((f) => [f.competitorId, f]),
        );
        const raceStart = raceStartByRaceId.get(race.id);

        // Per-race tables list only competitors with an explicit Finish row
        // for this race; implicit DNCs (no Finish row) still appear in the
        // summary table via standings but not in the individual race table.
        // See #130.
        const hasExplicitFinish = (id: string) => finishByCompetitorId.has(id);

        // A progressive fleet's races are scored once, by the engine, with the
        // running rating chain — there is nothing to recompute here, only to
        // read. A race absent from the map falls through to the scoring below
        // rather than rendering as an empty table: the summary is showing
        // points for it either way, and a page that prints points it won't
        // break down reads as detail gone missing.
        const nhcScores = isNhc ? nhcRaceScoresByRaceId?.get(race.id) : undefined;
        if (nhcScores) {
          const scoreMap = new Map<string, RaceScoreCellForRender>(
            [...nhcScores.entries()]
              .filter(([id]) => hasExplicitFinish(id))
              .map(([id, s]) => [
                id,
                {
                  points: s.points,
                  place: s.place,
                  rank: s.rank,
                  resultCode: s.resultCode,
                  penaltyCode: finishByCompetitorId.get(id)?.penaltyCode ?? null,
                  penaltyOverride: finishByCompetitorId.get(id)?.penaltyOverride ?? null,
                  ...(finishByCompetitorId.get(id)?.penaltyInPoints ? { penaltyInPoints: true } : {}),
                  ...(finishByCompetitorId.get(id)?.penaltyLabel
                    ? { penaltyLabel: finishByCompetitorId.get(id)!.penaltyLabel }
                    : {}),
                  finishTime: finishByCompetitorId.get(id)?.finishTime ?? null,
                  elapsedSecs: finishByCompetitorId.get(id)?.elapsedSecs ?? null,
                  trackData: finishByCompetitorId.get(id)?.trackData ?? null,
                  tcfApplied: s.tcfApplied,
                  newTcf: s.newTcf,
                  ...(s.laps != null ? { laps: s.laps } : {}),
                  ...(s.courseElapsedTime != null ? { courseElapsedTime: s.courseElapsedTime } : {}),
                  ...(s.nhc ? { nhc: s.nhc } : {}),
                },
              ]),
          );
          return [race.id, scoreMap] as const;
        }

        const echoScores = isEcho ? echoRaceScoresByRaceId?.get(race.id) : undefined;
        if (echoScores) {
          const scoreMap = new Map<string, RaceScoreCellForRender>(
            [...echoScores.entries()]
              .filter(([id]) => hasExplicitFinish(id))
              .map(([id, s]) => [
                id,
                {
                  points: s.points,
                  place: s.place,
                  rank: s.rank,
                  resultCode: s.resultCode,
                  penaltyCode: finishByCompetitorId.get(id)?.penaltyCode ?? null,
                  penaltyOverride: finishByCompetitorId.get(id)?.penaltyOverride ?? null,
                  ...(finishByCompetitorId.get(id)?.penaltyInPoints ? { penaltyInPoints: true } : {}),
                  ...(finishByCompetitorId.get(id)?.penaltyLabel
                    ? { penaltyLabel: finishByCompetitorId.get(id)!.penaltyLabel }
                    : {}),
                  finishTime: finishByCompetitorId.get(id)?.finishTime ?? null,
                  elapsedSecs: finishByCompetitorId.get(id)?.elapsedSecs ?? null,
                  trackData: finishByCompetitorId.get(id)?.trackData ?? null,
                  tcfApplied: s.tcfApplied,
                  newTcf: s.newTcf,
                  ...(s.laps != null ? { laps: s.laps } : {}),
                  ...(s.courseElapsedTime != null ? { courseElapsedTime: s.courseElapsedTime } : {}),
                  ...(s.echo ? { echo: s.echo } : {}),
                },
              ]),
          );
          return [race.id, scoreMap] as const;
        }

        let scores;
        // ORC audit blocks for this race's cells (every scored ORC race).
        let orcCalcByComp: Map<string, OrcRaceCalc> | undefined;
        // Per-race static-rating overrides (mid-series rating change) for this
        // fleet's system, keyed by competitor.
        const overrideField = staticRatingField(fleet.scoringSystem);
        const overrideByComp = new Map<string, number>();
        // Boats declared on their secondary certificate for this race: their
        // rating is the certificate's, not a typed number.
        const secondaryComp = new Set<string>();
        if (overrideField) {
          const competitorById = new Map(fleetCompetitors.map((c) => [c.id, c]));
          for (const o of allRatingOverrides) {
            if (o.raceId === race.id && o.field === overrideField) {
              overrideByComp.set(o.competitorId, overrideRatingValue(o, competitorById.get(o.competitorId)));
              if (o.certificate === 'secondary') secondaryComp.add(o.competitorId);
            }
          }
        }
        // ORC scoring options resolve per race: the start's option (else the
        // fleet default) decides the method — a certificate single number, a
        // wind band, or performance curves. A race resolved to
        // time-on-distance or PCS needs the start's course as well as a gun;
        // without one it falls back to scratch, the same way the engine
        // scores it.
        const orcProfile = fleet.scoringSystem === 'orc' && raceStart
          ? orcRaceProfile(fleet, raceStart)
          : null;
        const isOrcTod = orcProfile?.kind === 'tod';
        const isOrcCurve = orcProfile != null && orcCurveOption(orcProfile.option);
        // Progressive fleets are excluded here on purpose. Their ratings come
        // from the engine's chain, so this path builds no rating for them and
        // would score nobody — a race that reached it (the map above had no
        // entry) belongs on crossing order, the way the engine scored it,
        // not in a table of blanks.
        if (isHandicap && !isNhc && !isEcho && raceStart && orcStartHasCourse(orcProfile, raceStart)) {
          // Applied-TCF map from each competitor's static rating, honouring any
          // per-race override (static systems only — a progressive fleet's
          // rating is the chain's, read above).
          let tcfMap = new Map<string, number>();
          for (const c of fleetCompetitors) {
            if (overrideField) {
              const value = overrideByComp.get(c.id) ?? c[overrideField];
              const tcf = value != null ? ratingFieldTcf(overrideField, value) : null;
              if (tcf != null) tcfMap.set(c.id, tcf);
            } else if (orcProfile) {
              const rating = isOrcCurve
                ? (orcPcsRatable(c) ? 1 : null)
                : orcProfileRating(c, orcProfile);
              if (rating != null) tcfMap.set(c.id, rating);
            }
          }
          let ratedFleetCompetitors = fleetCompetitors.filter((c) => tcfMap.has(c.id));
          let todContext: TodCorrectionContext | undefined = isOrcTod && !isOrcCurve
            ? orcCertificateTodContext(raceStart, finishesForRace, tcfMap)
            : undefined;
          if (isOrcCurve) {
            const computed = computeOrcCourseRace(
              ratedFleetCompetitors,
              raceStart,
              finishesForRace,
              orcProfile!,
            );
            if (computed) {
              tcfMap = computed.ratingByCompetitorId;
              todContext = computed.todContext;
              orcCalcByComp = computed.calcByCompetitorId;
              ratedFleetCompetitors = ratedFleetCompetitors.filter((c) => tcfMap.has(c.id));
            } else {
              tcfMap = new Map();
              ratedFleetCompetitors = [];
            }
          } else if (orcProfile) {
            const ctx = todContext;
            const option = orcProfile.option;
            orcCalcByComp = new Map(
              [...tcfMap.entries()].map(([cid, rating]) => [
                cid,
                ctx
                  ? { option, todApplied: rating, scratchTod: ctx.scratchTod, distanceNm: ctx.distanceNm }
                  : { option },
              ]),
            );
          }
          scores = calculateHandicapRaceScores(finishesForRace, ratedFleetCompetitors, raceStart, tcfMap, seriesCodeTable(series), todContext).scores;
        } else {
          scores = calculateRaceScores(
            finishesForRace,
            fleetCompetitors,
            seriesCodeTable(series),
            fleet.id,
            startKeyResolver(withRaceFleets(fleetCompetitors, race), allRaceStarts.filter((rs) => rs.raceId === race.id)),
          );
        }
        const scoreMap = new Map<string, RaceScoreCellForRender>(
          [...scores.entries()]
            .filter(([id]) => hasExplicitFinish(id))
            .map(([id, s]) => [
              id,
              {
                points: s.points,
                place: s.place,
                rank: s.rank,
                resultCode: s.resultCode,
                penaltyCode: finishByCompetitorId.get(id)?.penaltyCode ?? null,
                penaltyOverride: finishByCompetitorId.get(id)?.penaltyOverride ?? null,
                ...(finishByCompetitorId.get(id)?.penaltyInPoints ? { penaltyInPoints: true } : {}),
                ...(finishByCompetitorId.get(id)?.penaltyLabel
                  ? { penaltyLabel: finishByCompetitorId.get(id)!.penaltyLabel }
                  : {}),
                finishTime: finishByCompetitorId.get(id)?.finishTime ?? null,
                elapsedSecs: finishByCompetitorId.get(id)?.elapsedSecs ?? null,
                trackData: finishByCompetitorId.get(id)?.trackData ?? null,
                ...('tcfApplied' in s ? { tcfApplied: (s as { tcfApplied: number | null }).tcfApplied } : {}),
                // Engine times, preferred by the renderer over its ET × TCF
                // recompute — required for time-on-distance corrected times.
                ...('elapsedTime' in s ? { elapsedTime: (s as { elapsedTime: number | null }).elapsedTime } : {}),
                ...('correctedTime' in s ? { correctedTime: (s as { correctedTime: number | null }).correctedTime } : {}),
                ...('laps' in s && s.laps != null ? { laps: s.laps as number } : {}),
                ...(orcCalcByComp?.has(id) ? { orc: orcCalcByComp.get(id) } : {}),
                ...(secondaryComp.has(id)
                  ? { certificate: 'secondary' as const }
                  : overrideByComp.has(id) ? { tccOverride: true } : {}),
              },
            ]),
        );
        return [race.id, scoreMap] as const;
      }),
    );

    // High point: a race table shows each boat's score as it counts,
    // weighted and rounded, under a caption giving the fleet size and weight
    // it was scored from — n being the boats whose result counts toward it.
    const highPointCaptionByRaceId = new Map<string, string>();
    if (codeTable.highPoint) {
      for (const race of viewRaces) {
        const cells = raceScoresByRaceId.get(race.id);
        if (!cells) continue;
        let fleetSize = 0;
        for (const [id, cell] of cells) {
          if (cell.resultCode === null || codeTable.countsInFleetSize(cell.resultCode)) fleetSize++;
          cells.set(id, { ...cell, points: raceTablePoints(cell.points, race.pointsMultiplier, true) });
        }
        if (fleetSize > 0) highPointCaptionByRaceId.set(race.id, highPointRaceCaption(fleetSize, race.pointsMultiplier));
      }
    }

    const competitorsById = new Map(competitors.map((c) => [c.id, c]));
    const fleetName = isSingleDefault ? undefined : fleet.name;

    // Build NHC / ECHO aggregates header maps iff publishing toggle is on
    // The Publishing card's toggles under automatic columns; the series' own
    // columns, when it has them.
    const publishRatingCalcs = scoringColumnShown(series, 'ratingCalculations');
    const showPerRaceRatings = scoringColumnShown(series, 'perRaceRatings');
    // Build seed-rating map for NHC/ECHO fleets — populated from the
    // competitor's initial TCF/H. Restricted to this fleet's competitors.
    const seedRatingByCompetitorId = (isNhc || isEcho)
      ? new Map<string, number>(
          competitors
            .filter((c) => fleetCompetitorIds.has(c.id))
            .map((c) => [c.id, isNhc ? c.nhcStartingTcf : c.echoStartingTcf] as const)
            .filter((entry): entry is [string, number] => entry[1] != null),
        )
      : undefined;
    // Each boat's own rating in a fixed-handicap fleet, beside its name in
    // the standings — the handicap a reader is looking for before the races.
    const standingsRatingHeading = scoringColumnShown(series, 'boatRating') ? standingsRatingLabel(fleet) : null;
    const standingsRatingData = standingsRatingHeading
      ? {
          label: standingsRatingHeading,
          byCompetitorId: new Map(
            competitors
              .filter((c) => fleetCompetitorIds.has(c.id))
              .flatMap((c) => {
                const rating = standingsRating(c, fleet);
                return rating ? [[c.id, rating] as const] : [];
              }),
          ),
        }
      : undefined;
    const nhcAggregatesForRender = isNhc && publishRatingCalcs && nhcAggregatesByRaceId
      ? new Map([...nhcAggregatesByRaceId.entries()].map(([raceId, agg]) => [raceId, {
          finisherCount: agg.finisherCount,
          ctAvgSecs: agg.ctAvg,
          meanTcf: agg.meanTcf,
          p50: agg.p50,
          w51: agg.w51,
          sMean: agg.sMean,
          sStdev: agg.sStdev,
          sHi: agg.sHi,
          sLo: agg.sLo,
          extremeCount: agg.extremeCount,
          realignmentFactor: agg.realignmentFactor,
          updateSuppressed: agg.updateSuppressed,
        }]))
      : undefined;
    const echoAggregatesForRender = isEcho && publishRatingCalcs && echoAggregatesByRaceId
      ? new Map([...echoAggregatesByRaceId.entries()].map(([raceId, agg]) => [raceId, {
          alpha: agg.alpha,
          finisherCount: agg.finisherCount,
          sumH: agg.sumH,
          sumReciprocalEt: agg.sumReciprocalEt,
          updateSuppressed: agg.updateSuppressed,
        }]))
      : undefined;

    // `section` overrides what the page shows without re-scoring anything: an
    // axis-sectioned page (#390) renders the same fleet several times over,
    // once per subdivision value, each with its own heading and its own 1..n
    // ranks. Everything else — race scores, discards, chrome — is the fleet's.
    const codeNotes = scoringCodeNotes(series.dnfScoring ?? 'seriesEntries', series.scoringCodes, codeTable.highPoint);
    const assemble = (
      anchorPrefix?: string,
      section?: { name: string; standings: typeof standings; axisId: string },
    ): SeriesResultsData => {
      const data = assembleSeriesResultsData(
        viewSeriesInfo,
        pageRaces,
        overOwnRaces(section ? section.standings : standings),
        raceScoresByRaceId,
        competitorsById,
        series.enabledCompetitorFields ?? defaultEnabledCompetitorFields(),
        generatedAt,
        section ? section.name : fleetName,
        {
          raceStarts: allRaceStarts,
          fleetId: fleet.id,
          scoringSystem: fleet.scoringSystem,
          ...(fleet.scoringSystem === 'tcf' ? { ratingColumnLabel: ratingSystemLabel(fleet) } : {}),
          primaryPersonLabel: series.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL,
          multiPersonFields: series.multiPersonFields ?? [],
          // The section heading already names the value, so the axis it was
          // cut on drops its column; any other axis keeps one.
          subdivisionAxes: (series.subdivisionAxes ?? []).filter(
            (axis) => axis.id !== section?.axisId,
          ),
          ...(series.customFields?.length ? { customFields: series.customFields } : {}),
          ...(series.resultsColumns ? { resultsColumns: series.resultsColumns } : {}),
          ...(nhcAggregatesForRender ? { nhcAggregatesByRaceId: nhcAggregatesForRender } : {}),
          ...(echoAggregatesForRender ? { echoAggregatesByRaceId: echoAggregatesForRender } : {}),
          showPerRaceRatings,
          ...(seedRatingByCompetitorId ? { seedRatingByCompetitorId } : {}),
          ...(standingsRatingData ? { standingsRating: standingsRatingData } : {}),
          ...(anchorPrefix ? { anchorPrefix } : {}),
          ...(series.resultsStatus === 'final'
            ? {
                resultsFinal: true,
                ...(series.finalisedAt ? { finalisedAt: new Date(series.finalisedAt) } : {}),
              }
            : {}),
          // Officials are named non-competitors, so nothing about the race
          // management team reaches a page unless the series opted in. Passing
          // the flag through keeps that decision in one place — the assembler
          // — rather than in every renderer that touches a race.
          ...(series.publishOfficials
            ? { publishOfficials: true, ...(series.officials?.length ? { officials: series.officials } : {}) }
            : {}),
          ...(opts?.includeTrackData && series.publishTrackData ? { showTrackData: true } : {}),
          // So a race subheading reads "5-Band All Purpose L/M · time-on-time"
          // rather than IRL_5B_AP_LM_TOT (#602).
          ...(series.orcScoringOptions ? { orcScoringOptions: series.orcScoringOptions } : {}),
          ...(courseBackgrounds ? { courseBackgrounds } : {}),
          ...(courseBackgroundSet ? { courseBackgroundSet } : {}),
        },
      );
      if (openInAppUrl) data.openInAppUrl = openInAppUrl;
      if (dataFileUrl) data.dataFileUrl = dataFileUrl;
      if (flagSvgByCode) data.flagSvgByCode = flagSvgByCode;
      if (seriesIndexUrl) data.seriesIndexUrl = seriesIndexUrl;
      // Where this fleet's IRC ratings came from (#615). Read off the boats
      // themselves rather than configured: the answer is only as good as what
      // was actually applied, and a fleet whose ratings were typed in states
      // nothing rather than claiming a list it never used.
      const ircSource = ircRatingSourceOf(competitors.filter((c) => fleetCompetitorIds.has(c.id)));
      if (ircSource) data.ircRatingSource = ircSource;
      // The series' codes that differ from the RRS, so the page can say what
      // a TLE in a cell is, or that a DNC is scored from the starting area.
      if (codeNotes.length > 0) data.scoringCodeNotes = codeNotes;
      if (discardsCaption) data.discardsCaption = discardsCaption;
      if (discards.note) data.discardsNote = discards.note;
      if (codeTable.highPoint) {
        data.pointsNote = pointsSystemNote(codeTable.highPoint);
        data.highPoint = codeTable.highPoint;
        for (const r of data.races) {
          const caption = r.raceId ? highPointCaptionByRaceId.get(r.raceId) : undefined;
          if (caption) r.highPointCaption = caption;
        }
      }
      return data;
    };
    // The whole fleet, unsectioned, is wanted twice — its own page, and the
    // published view of any combined page it sits on — so it is built once.
    let whole: SeriesResultsData | undefined;
    const assembleOnce: SectionAssembler = (anchorPrefix, section) =>
      anchorPrefix === undefined && section === undefined
        ? (whole ??= assemble())
        : assemble(anchorPrefix, section);
    assemblerByFleetId.set(fleet.id, assembleOnce);

    if (!skipFleetIds?.has(fleet.id)) {
      const data = assembleOnce();
      results.push({
        fleetName: fleet.name,
        isDefault: isSingleDefault,
        ...(subSeriesName ? { subSeriesName } : {}),
        view: {
          kind: 'results',
          sections: [{
            fleetName: fleet.name,
            ...(subSeriesName ? { subSeriesName } : {}),
            scoringSystem: fleet.scoringSystem,
            data,
          }],
        },
        html: renderSeriesHtml(
          {
            ...data,
            // Not inside `assemble`: its output is also a combined page's
            // section, and a fleet's note there would print under a heading
            // that is not the fleet's.
            ...noteChrome(
              series,
              {
                fleetName: fleet.name,
                isDefault: isSingleDefault,
                ...(subSeriesName ? { subSeriesName } : {}),
              },
              opts?.includePageNotes,
            ),
          },
          { detail: pageDetail },
        ),
      });
    }
  }
  return assemblerByFleetId;
  };

  // Render one view — the whole series, or one block — with its extra pages
  // (#255, #390) leading the view's page cluster. Groups compose sections
  // over ONE race set, so on a block series a group applies *within each
  // block*: membership and suppression both resolve against the fleets the
  // view actually scores (block fleet-scoping bounds both), and each block
  // gets its own page. A single-fleet series has nothing to combine, but can
  // still section one fleet by a subdivision axis.
  const renderViewWithGroups = (
    viewFleetResults: typeof fleetResults,
    viewRaces: typeof races,
    struckByFleet: Map<string, Set<string>> | undefined,
    subSeriesName?: string,
    discards: ViewDiscards = seriesDiscards,
  ) => {
    const viewFleets = viewFleetResults.map((fr) => fr.fleet);
    const standingsByFleetId = new Map(
      viewFleetResults.map((fr) => [fr.fleet.id, fr.standings]),
    );
    // Resolved per view, not taken from the series-level page list above: a
    // block scores its own fleets, so a group can cover fleets in one block
    // and none in another. The page list holds one entry per group and per
    // fleet however many blocks they render in — which is what the publish
    // dialog offers a row for, and what the publish API ticks.
    const resolvedGroups = resolvePublishingGroups(series.publishingGroups, viewFleets)
      .filter(({ group }) => groupApplies(group, !isSingleDefault))
      .filter(producesPage);
    // With individual fleet pages off, this view's output is exactly its
    // combined pages (inert while the view has none — see fleetPagesSuppressed).
    const suppressed = fleetPagesSuppressed(series.publishIndividualFleetPages, resolvedGroups)
      ? new Set(viewFleets.map((f) => f.id))
      : undefined;

    const clusterStart = results.length;
    const assemblerByFleetId = renderView(viewFleetResults, viewRaces, struckByFleet, subSeriesName, suppressed, discards);

    // Extra pages lead the cluster — the series index and preview show them
    // first, ahead of the per-fleet pages they draw on.
    const combined: FleetHtmlFile[] = [];
    for (const { group, fleets: members } of resolvedGroups) {
      const axisId = group.sectionAxisId;
      const sections = axisId
        ? members.flatMap((f) =>
            subdivisionSections(standingsByFleetId.get(f.id) ?? [], axisId).map(
              (section) =>
                assemblerByFleetId.get(f.id)!(`${seriesSlug(f.name)}-`, {
                  // A page covering several fleets keeps them apart in the
                  // headings: division ranks are never compared across fleets.
                  name: members.length > 1 ? `${f.name} — ${section.value}` : section.value,
                  standings: section.standings,
                  axisId,
                }),
            ),
          )
        : members.map((f) =>
            // Per-section anchor prefix so `#r1` links stay unambiguous when
            // several fleets' race tables share the document.
            assemblerByFleetId.get(f.id)!(`${seriesSlug(f.name)}-`),
          );
      // No competitor carries a value for the axis — publish nothing rather
      // than a page of chrome around an empty document.
      if (sections.length === 0) continue;
      combined.push({
        fleetName: group.name,
        isDefault: false,
        isCombined: true,
        memberFleetNames: members.map((f) => f.name),
        ...(subSeriesName ? { subSeriesName } : {}),
        // Each member fleet whole, keyed by fleet as the API keys them: an
        // axis-sectioned page cuts the same rows into divisions with ranks of
        // their own, which is the page's presentation, not the fleet's.
        view: {
          kind: 'results',
          sections: members.map((f) => ({
            fleetName: f.name,
            ...(subSeriesName ? { subSeriesName } : {}),
            scoringSystem: f.scoringSystem,
            data: assemblerByFleetId.get(f.id)!(),
          })),
        },
        html: renderCombinedSeriesHtml(sections, {
          pageName: group.name,
          // An axis-sectioned page is standings-only whatever else is set:
          // its sections share one race set, so any race detail would print
          // the same tables once per division. Otherwise a race-results
          // series overrides the group's own detail — a standings-only
          // combined page of a single-race event is exactly the table #347
          // exists to suppress.
          detail: axisId
            ? 'standings'
            : pageDetail === 'races'
              ? 'races'
              : group.detail === 'standings'
                ? 'standings'
                : 'full',
          // The race-detail limit (#372) is a full-detail concern; the
          // renderer ignores it at the other detail levels.
          ...(group.recentRaces != null ? { recentRaces: group.recentRaces } : {}),
          // Likewise the race grid (#604): only a full-detail page has race
          // tables to choose between, and an axis-sectioned one never does.
          ...(group.raceGrid && !axisId && pageDetail !== 'races' && group.detail !== 'standings'
            ? { raceGrid: true }
            : {}),
          ...noteChrome(
            series,
            { fleetName: group.name, ...(subSeriesName ? { subSeriesName } : {}) },
            opts?.includePageNotes,
          ),
        }),
      });
    }
    results.splice(clusterStart, 0, ...combined);
  };

  if (subSeries.length > 0) {
    const blockResults = scoreSubSeriesSnapshot(snapshot);
    // With nothing sailed, no block has a race to its name and each would be
    // skipped; the placeholder is the whole series' entrants instead.
    if (noRacesSailed) renderViewWithGroups(fleetResults, races, seriesStruckByFleet);
    for (const block of blockResults) {
      if (block.races.length === 0) continue;
      const renumbered = block.races.map((r, i) => ({ ...r, raceNumber: i + 1 }));
      renderViewWithGroups(
        block.fleetStandings,
        renumbered,
        buildRaceFleetExclusionMap(block.subSeries.raceFleetExclusions),
        block.subSeries.name,
        {
          ...subSeriesDiscardsOf(block.subSeries, seriesDiscards.thresholds, seriesDiscards.rule),
          ...(block.subSeries.discards ? { note: subSeriesDiscardsNote(block.subSeries.discards) } : {}),
        },
      );
    }
  } else {
    renderViewWithGroups(fleetResults, races, seriesStruckByFleet);
  }

  // The prize sheet (#240) closes the page list: one series-wide page,
  // allocated from the whole-series standings (also on a block series).
  // Nobody has won anything before a race is sailed; allocating off an
  // all-zero table would name arbitrary boats as prizewinners.
  if (publishes('prizes') && !noRacesSailed) {
    const axes = series.subdivisionAxes ?? [];
    const allocations = allocatePrizes(series.prizes!, fleetResults, axes);
    results.push({
      fleetName: PRIZES_PAGE,
      isDefault: false,
      isPrizes: true,
      html: renderPrizesHtml(
        {
          series: seriesInfo,
          leftLogoUrl: series.venueLogoUrl || undefined,
          rightLogoUrl: series.eventLogoUrl || undefined,
          leftUrl: series.venueUrl || undefined,
          rightUrl: series.eventUrl || undefined,
          ...(series.sponsors?.length ? { sponsors: series.sponsors } : {}),
          generatedAt,
          ...(series.resultsStatus === 'final'
            ? {
                resultsFinal: true,
                ...(series.finalisedAt ? { finalisedAt: new Date(series.finalisedAt) } : {}),
              }
            : {}),
          ...(seriesIndexUrl ? { seriesIndexUrl } : {}),
          ...(openInAppUrl ? { openInAppUrl } : {}),
          ...(dataFileUrl ? { dataFileUrl } : {}),
          ...noteChrome(series, { fleetName: PRIZES_PAGE }, opts?.includePageNotes),
        },
        allocations,
        {
          fleets,
          axes,
          multiFleet: !isSingleDefault,
          primaryPersonLabel: series.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL,
          enabledCompetitorFields: series.enabledCompetitorFields ?? defaultEnabledCompetitorFields(),
        },
      ),
    });
  }

  // The competitor list (#423) closes the page list: series-wide, and the
  // only page here that owes nothing to a race having been sailed.
  if (publishes('entries')) {
    results.push(await buildCompetitorListFile(snapshot, seriesIndexUrl, generatedAt, opts?.includePageNotes));
  }
  results.push(...scheduleFiles);

  return results.length > 0
    ? {
        files: results,
        summary,
        ...(opts?.includePlacings
          ? {
              placings: placingsOfSnapshot(snapshot, { fleetStandings: fleetResults }),
            }
          : {}),
        ...(publicExportJson ? { exportJson: publicExportJson } : {}),
        ...(unscorable.length > 0 ? { unscorable } : {}),
      }
    : null;
}

/** Browser-only: download an HTML string as a file via a transient anchor. */
export function triggerDownload(filename: string, html: string) {
  triggerBlobDownload(filename, new Blob([html], { type: 'text/html; charset=utf-8' }));
}

/** Browser-only: download raw bytes (a file in an encoding the browser
 *  shouldn't touch, such as a windows-1252 Sailwave `.blw`). */
export function triggerBytesDownload(filename: string, bytes: Uint8Array) {
  triggerBlobDownload(filename, new Blob([bytes as BlobPart], { type: 'application/octet-stream' }));
}

/** Browser-only: download a blob under the given name. */
export function triggerBlobDownload(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Download filename for one fleet's HTML, e.g. `my-series.html` (single/default
 *  fleet) or `my-series-junior.html` (named fleet in a multi-fleet series).
 *  Sub-series pages carry the block name: `my-series-winter[-junior].html`. */
export function fleetHtmlFilename(
  seriesName: string,
  file: { fleetName: string; isDefault: boolean; subSeriesName?: string },
): string {
  const block = file.subSeriesName ? '-' + seriesSlug(file.subSeriesName) : '';
  const suffix = file.isDefault ? '' : '-' + seriesSlug(file.fleetName);
  return seriesSlug(seriesName) + block + suffix + '.html';
}

/** Human-readable document title for one fleet's results, e.g. `Autumn League
 *  2026` (single/default fleet) or `Autumn League 2026 - Junior` (named fleet),
 *  with the sub-series block first when present (`… - Winter - Junior`). Set as
 *  the page title before printing the preview so the browser's print-to-PDF
 *  dialog suggests this as the filename instead of the app title. Mirrors
 *  `fleetHtmlFilename`'s ordering but stays human-readable. */
export function fleetPdfTitle(
  seriesName: string,
  file: { fleetName: string; isDefault: boolean; subSeriesName?: string },
): string {
  const parts = [seriesName];
  if (file.subSeriesName) parts.push(file.subSeriesName);
  if (!file.isDefault) parts.push(file.fleetName);
  return parts.join(' - ');
}
