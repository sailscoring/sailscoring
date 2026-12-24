export interface DiscardThreshold {
  minRaces: number;     // apply this rule when races.length >= minRaces
  discardCount: number; // number of worst scores to drop
}

/** A discard allowance stated as a proportion — "one third of the results are
 *  discarded", "one discard for every three races sailed" — rather than as a
 *  table of step-ups. Club long-series sailing instructions word it this way;
 *  hand-expanding it into thresholds produces a list of numbers that no longer
 *  resembles the rule it came from.
 *
 *  Resolves to `sailed < firstAt ? 0 : 1 + floor((sailed - firstAt) / everyRaces)`,
 *  rounded down, counted against races *sailed* (excluded races earn no credit,
 *  as for thresholds). With `firstAt === everyRaces` that is exactly
 *  `floor(sailed / everyRaces)`. */
export interface ProportionalDiscard {
  firstAt: number;      // races sailed at which the first discard applies
  everyRaces: number;   // one further discard per this many races after that
}

/** A discard allowance stated as the number of races that count — "the best 5
 *  results out of all sailed races", Sailwave's `s-5`. Each fleet discards
 *  `max(0, sailed - countBest)`: with fewer than `countBest` races sailed,
 *  every race counts. Stated this way the rule stays right when the organiser
 *  adds a race the schedule didn't have, which a threshold list does not. */
export interface CountBestDiscard {
  countBest: number;
}

/** A discard rule in place of the threshold list: one of the two alternative
 *  ways a series can state its allowance. `discardRuleOf` reads it off a
 *  series. */
export type DiscardRule = ProportionalDiscard | CountBestDiscard;

/** A sub-series' own discard rule, in place of the series'. One tagged value
 *  rather than the series' three optional fields, so which rule applies can't
 *  be contradicted: no discards at all, the best N races, a threshold list, or
 *  a proportional allowance. `subSeriesDiscardsOf` in lib/scoring.ts resolves
 *  it against the series' rule. */
export type SubSeriesDiscards =
  | { kind: 'none' }
  | { kind: 'countBest'; countBest: number }
  | { kind: 'steps'; thresholds: DiscardThreshold[] }
  | { kind: 'proportional'; firstAt: number; everyRaces: number };

/** Optional competitor fields that can be shown or hidden per series.
 *  Sail number and the primary person slot (`Competitor.name`, labelled per
 *  `Series.primaryPersonLabel`) are always shown and are not configurable.
 *  `helm` and `owner` are optional *role* fields: when the primary label is a
 *  role, the matching key is disabled to avoid duplication with the primary. */
export type CompetitorFieldKey =
  | 'bowNumber'
  | 'alternativeSailNumbers'
  | 'entryNumber'
  | 'tallyNumber'
  | 'seed'
  | 'initialFleet'
  | 'worldSailingId'
  | 'boatName'
  | 'boatClass'
  | 'helm'
  | 'owner'
  | 'crewName'
  | 'club'
  | 'nationality'
  | 'gender'
  | 'age'
  | 'subdivision';

/** How the primary person slot (`Competitor.name`) is labelled throughout the
 *  UI and exports. "competitor" and "entrant" are generic; "helm" and "owner"
 *  are roles. This is a display concept only — it does not change which slot
 *  stores the primary name. Optional fields `helm` and `owner` let scorers
 *  record the other role separately; the matching role is disabled here when
 *  the primary label already carries it. */
export type PrimaryPersonLabel = 'competitor' | 'entrant' | 'helm' | 'owner';

/** Person fields whose entry affordances can be opened to multiple names per
 *  entry (`Series.multiPersonFields`, gated by the `multi-person-fields`
 *  feature). `primary` is the primary slot; the rest match their
 *  `CompetitorFieldKey`. Entry-side only — stored lists render regardless. */
export type MultiPersonFieldKey = 'primary' | 'owner' | 'helm' | 'crewName';

export interface StartGroup {
  fleetIds: string[];       // fleets sharing this starting signal
  intervalMinutes: number;  // minutes after the previous start (0 for the first group)
}

/**
 * A named subdivision axis: one independent way of sub-grouping competitors for
 * prize-giving/filtering (not scoring), e.g. a "Division" axis (Gold/Silver) and
 * an "Age category" axis (Youth/Master) coexisting on the same series. A
 * competitor carries at most one value per axis, keyed by `id` in
 * `Competitor.subdivisions`. Array position in `Series.subdivisionAxes` is the
 * display order. `id` is stable so renaming `label` never orphans values.
 */
export interface SubdivisionAxis {
  id: string;
  label: string;  // display, e.g. "Division", "Age category"; bounded by SUBDIVISION_LABEL_MAX_LENGTH
}

/**
 * A custom field: a text field the scorer adds to a series and names ("Rig",
 * "Sponsor"), holding one value per competitor in `Competitor.customFields`.
 * It is not used for scoring, prizes or grouping — subdivision axes do that —
 * and is published only as a results column.
 */
export interface CustomField {
  id: string;
  label: string;  // bounded by CUSTOM_FIELD_LABEL_MAX_LENGTH
}

/** The three kinds of table a competitor column can appear on. */
export type ResultsTable = 'standings' | 'races' | 'entries';

/**
 * One column of a series' own results columns (`Series.resultsColumns`).
 *
 * A competitor column (`sailNumber`, `club`, `subdivision:<axisId>`,
 * `field:<customFieldId>`, `rank` …) appears in list order on the tables it
 * names. A scoring column (`boatRating`, `total`, `nett`, `perRaceRatings`
 * in the standings; `finish`, `elapsed`, `rating`, `corrected` … in race results)
 * keeps its place in the table and may only be hidden or retitled. See
 * lib/results-columns.ts for the keys.
 */
export interface ResultsColumn {
  key: string;
  /** The column's own title, plain text, up to two lines (split on "\n").
   *  Absent = the default title. */
  title?: string;
  /** Competitor columns: the tables it appears on. Absent = all three. */
  tables?: ResultsTable[];
  /** Scoring columns: left off every table. */
  hidden?: boolean;
  /** Competitor columns: printed even on a table where no boat has a value. */
  showWhenEmpty?: boolean;
  /** Person columns: several names on one line, joined with " & ", rather
   *  than one per line. */
  joinNames?: boolean;
  /** The crew column: in the primary column, after the primary name
   *  ("Helm / Crew"), rather than in a column of its own. */
  inPrimary?: boolean;
}

/**
 * Scorer-defined series category (#154). Per-workspace, scorer-editable.
 * Workspace scope is implicit in the API surface, so it isn't carried here.
 * The synthetic "Uncategorized" bucket is *not* a Category — it's
 * `Series.categoryId == null`.
 */
export interface Category {
  id: string;
  name: string;
  displayOrder: number;
  /** The last segment of the category's public page, `/p/{ws}/-/{slug}`. */
  slug: string;
  /** The public page's path, while anything in the category is published;
   *  null while nothing is (the page 404s then). Set by the list endpoint
   *  only — create and rename leave it out. */
  publicPath?: string | null;
}

/** Where a series originally came from. Currently only Sailwave imports are
 *  tagged; `.sailscoring` opens and hand-built series leave `source` unset. */
export type SeriesSource = 'sailwave';

/**
 * An extra published page assembled from sections. Two section sources:
 *
 *  - **Fleets** (the default): several fleets' results rendered as sections of
 *    one page instead of (or as well as) their standalone per-fleet pages.
 *    Covers both the "Overall" page (every fleet's standings on one page,
 *    typically without the per-race detail) and the multi-method class page
 *    (e.g. one "Puppeteer" page carrying the Scratch and HPH fleets in full,
 *    with no individual pages — see `Series.publishIndividualFleetPages`).
 *  - **A subdivision axis** (`sectionAxisId`): one section per value of that
 *    axis — a Gold/Silver/Bronze page beside the overall standings, which is
 *    the same racing presented the way a division prize-giving reads it.
 *
 * Either way the sections are declared groupings, never ad-hoc competitor
 * filters.
 */
export interface PublishingGroup {
  id: string;
  /** Page title and the published sub-path seed (`kebab(name)`). Pages are
   *  keyed by name alongside fleet pages, so a group name may not equal a
   *  fleet name (enforced in the editor). */
  name: string;
  /** 'all' includes every fleet — a live mode, not a snapshot, so a fleet
   *  added later joins the page automatically. 'chosen' uses `fleetIds`. */
  fleetMode: 'all' | 'chosen';
  /** Member fleets when `fleetMode === 'chosen'`; ignored (and kept empty)
   *  for 'all'. Sections render in fleet displayOrder either way. With
   *  `sectionAxisId` set these still choose the page's competitor pool — the
   *  sections are then cut from within each member fleet. */
  fleetIds: string[];
  /** A `SubdivisionAxis.id`: section the page by that axis's values rather
   *  than by fleet. Absent = fleet sections, the original behaviour. Each
   *  section renumbers 1..n from its fleet's standings order (so overall ties
   *  stay tied), and competitors carrying no value for the axis appear in no
   *  section. Standings only — see `detail`. */
  sectionAxisId?: string;
  /** 'full' keeps each section's per-race detail tables; 'standings' renders
   *  only the summary standings tables. Ignored on an axis-sectioned page:
   *  its sections share one race set, so full detail would print the same
   *  race tables once per division. */
  detail: 'standings' | 'full';
  /** Show a grid of fleets and races above the results, each cell opening one
   *  fleet's table for one race while the rest stay folded away. The whole
   *  document is still published — the grid only chooses what is on screen —
   *  so printing and a browser without `:has()` both get the long page.
   *  Only meaningful at `detail: 'full'`: a standings-only page has no race
   *  tables to choose between. */
  raceGrid?: boolean;
  /** Publish per-race detail for the last N races only; absent means all of
   *  them. For pages embedded in a fixed-height frame, where a long series
   *  overruns the space — the race tables are where the height is. The
   *  standings are always the full series: a summary trimmed to match would
   *  publish totals that visibly don't add up. Only meaningful at
   *  `detail: 'full'`. */
  recentRaces?: number;
}

/**
 * One conjunct of a prize's eligibility predicate: prizes AND together a small
 * set of typed clauses rather than a string DSL. All but `rank` are equality
 * tests; `rank` is the one ordering test the NoR shapes need ("Overall 1st,
 * 2nd, 3rd" = rank ≤ 3). Fleet ids are remapped on file import like every
 * other fleet reference; axis ids are stable and travel verbatim; the
 * remaining kinds compare intrinsic competitor fields — gender for "Lady 1st,
 * 2nd, 3rd", nationality for restricted titles ("first IRL is national
 * champion"), club for the local-boat variant, boat class for "first ILCA
 * 4" in a mixed handicap fleet. `boatClass` matches ignoring case, class
 * names being typed by hand. `club` is a membership test
 * rather than an equality one: an entry affiliated to several clubs is a
 * member of each, so a home-club trophy still finds a boat that also lists a
 * visiting club.
 *
 * `not-awarded` is the one clause that reads other prizes rather than the
 * competitor: a boat already placed in the named prize (or, with no
 * `prizeId`, in any prize listed above this one) is skipped and the places
 * move down — "a boat winning a prize under IRC shall not be eligible for
 * the ECHO prize". `places` narrows it to the top N of that prize (1 = only
 * its winner); absent means any place. A named prize is awarded before the
 * prizes that name it, wherever the two sit in the list.
 */
export type PrizeClause =
  | { kind: 'fleet'; fleetId: string }
  | { kind: 'axis'; axisId: string; value: string }
  | { kind: 'rank'; max: number }
  | { kind: 'gender'; value: 'M' | 'F' }
  | { kind: 'nationality'; value: string }
  | { kind: 'club'; value: string }
  | { kind: 'boatClass'; value: string }
  | { kind: 'not-awarded'; prizeId?: string; places?: number };

/**
 * A named award: the top `recipientCount` eligible competitors ranked by
 * series standing (the only ranking rule so far — a `ranking` field can join
 * additively if a derived-metric rule ever lands). Eligibility is the AND of
 * `clauses`; an empty list means every scored competitor is eligible.
 * Array position in `Series.prizes` is the prize-list display order.
 */
export interface Prize {
  id: string;
  name: string;           // display, e.g. "Gold Fleet 1st, 2nd, 3rd"; bounded by PRIZE_NAME_MAX_LENGTH
  recipientCount: number; // how many places this award covers (1 = winner only)
  clauses: PrizeClause[];
}

/**
 * Pushing the competitor list to a racingrulesofsailing.org event via its
 * competitor-import API: the settings remembered from the last push so a
 * re-push needs no re-configuration. The event UUID doubles as the write
 * credential for the rrs.org event, so this is carried in the `.sailscoring`
 * file but excluded from the public JSON export.
 */
export interface RrsOrgPushConfig {
  /** The rrs.org event UUID, from the Event Panel. */
  eventUuid: string;
  /** What feeds rrs.org's single `division` slot: nothing, the competitor's
   *  fleet name, or one subdivision axis's value. */
  divisionSource: 'none' | 'fleet' | 'axis';
  /** The subdivision axis feeding `division`; set iff divisionSource is
   *  'axis'. Axis ids are stable across file round-trips (unlike fleet ids),
   *  so no remap is needed on import. */
  divisionAxisId?: string;
}

/** How boats that did not finish are scored (RRS Appendix A5).
 *  - `seriesEntries` — A5.2: penalty = series entries + 1.
 *  - `startingArea` — A5.3: came-but-didn't-finish codes (DNF/RET/OCS/…) =
 *    boats that came to the start + 1; DNC stays at entries + 1.
 *  A sailing instruction that changes either — DBSC's SI A13.2 scores a DNC
 *  from the boats that came too — is a changed code (`scoringCodes`). */
export type DnfScoring = 'seriesEntries' | 'startingArea';

/** How a series turns race results into points.
 *  - `lowPoint` — RRS Appendix A: 1st scores 1, 2nd 2, …, and the lowest
 *    total wins. What a series without the field scores.
 *  - `highPoint` — a boat scores for the boats she beats, a race she misses
 *    scores 0, and the highest total wins. `HighPointFormula` says how. */
export type PointsSystem = 'lowPoint' | 'highPoint';

/** How a high-point series scores a place, per race and fleet, with n the
 *  boats in that fleet's race that count toward the fleet size.
 *  - `boatsBeaten` — 1 point for finishing and 1 for each boat beaten:
 *    n + 1 − place. HalSail's high point, Sailwave's `r-p+1`, US Sailing's
 *    race score.
 *  - `chips3` — Chipstead SC's CHIPS3 (ISORA): a win scores 86 to 100
 *    whatever the fleet size, the rest spreading down towards 5. */
export type HighPointFormula = 'boatsBeaten' | 'chips3';

/** What a "place after … + N" scoring-code rule counts, per race and fleet:
 *  the boats entered, those that came to the starting area, or those that
 *  finished. */
export type PlaceBase = 'entries' | 'startingArea' | 'finishers';

/** How a series' own scoring code, or its change to a built-in, scores. */
export type SeriesCodeRule =
  | { type: 'placeAfter'; base: PlaceBase; plus: number }
  | { type: 'sameAs'; code: string }
  | { type: 'fixedPoints'; points: number }
  | { type: 'addPoints'; points: number }
  | { type: 'addPercent'; percent: number }
  // High point only: the boat loses this share of her own points for the
  // race ("a 30% point reduction"). Low point has no such penalty — a share
  // of a low score would reward the boats that finished well.
  | { type: 'reducePercent'; percent: number };

/**
 * A scoring code as a series writes it (custom scoring codes): a change to a
 * built-in RRS code — same `code`, same kind — or a code of the series' own.
 * The engine merges these over the built-ins (`buildCodeTable`).
 */
export interface SeriesScoringCode {
  code: string;
  /** Printed under the results. Required for a series' own code; a changed
   *  built-in keeps its RRS name. */
  description?: string;
  /** 'replace' scores in place of the boat's result; 'add' is a penalty on
   *  a boat that finished, making her score worse and leaving other boats'
   *  scores unchanged (RRS 44.3(c)). */
  kind: 'replace' | 'add';
  rule: SeriesCodeRule;
  /** A replacing code's points are never more than DNF's. */
  capAtDnf?: boolean;
  discardable: boolean;
  /** High point only: whether a boat scored with this code is one of the n
   *  boats in the race, so the boats placed ahead of her beat her. Absent, a
   *  changed built-in takes its formula's default and a series' own code
   *  counts. */
  countsInFleetSize?: boolean;
}

/** The protest / request-for-redress time limit stated in the SIs, used to
 *  compute a concrete limit time from a race's last finisher. `basis` picks
 *  what the clock runs from: each race's own last finisher (the RRS 60.3(b)
 *  default — two hours after the last boat in the race finishes) or the last
 *  finisher across all races sharing the race's date (the common club SI:
 *  "N minutes after the last boat finishes the last race of the day"). */
export interface ProtestTimeLimit {
  minutes: number;
  basis: 'race' | 'day';
}

/**
 * A race management role, in World Sailing's terms.
 *
 * The vocabulary is the Race Management Manual's, not the rulebook's: the RRS
 * names only bodies (race committee, protest committee), never individuals, so
 * the individual titles have to come from the manual. Deliberately fixed
 * rather than workspace-configurable — a club saying "OOD" means a Race
 * Officer, and one list makes two names for one job unrepresentable instead of
 * merely discouraged.
 *
 * Race management only. The jury and protest-committee titles (Umpire, Judge,
 * Classifier) are a different body and are not modelled here.
 */
export type OfficialRole =
  | 'principalRaceOfficer'
  | 'raceOfficer'
  | 'deputyRaceOfficer'
  | 'assistantRaceOfficer'
  | 'recorder'
  | 'timekeeper'
  | 'markLayer'
  | 'safetyOfficer'
  | 'equipmentInspector'
  | 'eventMeasurer'
  | 'technicalDelegate'
  /** The escape hatch: a role the scorer writes out in `customRole`. The
   *  manual's titles above cover race management, but a club's record often
   *  names someone outside it — a beach master, a rescue coordinator. */
  | 'other';

/** One named member of a race management team. Array position is the display
 *  order; `id` keeps a row stable while the list is edited. */
export interface RaceOfficial {
  id: string;
  role: OfficialRole;
  name: string;
  /** The written-out role, read only when `role` is 'other'. Absent, or blank,
   *  means the person is listed by name alone. */
  customRole?: string;
}

/** A point of the compass, 16-point. Wind direction is recorded as a point
 *  rather than degrees because that is what a race officer reports. */
export type CompassPoint =
  | 'N' | 'NNE' | 'NE' | 'ENE'
  | 'E' | 'ESE' | 'SE' | 'SSE'
  | 'S' | 'SSW' | 'SW' | 'WSW'
  | 'W' | 'WNW' | 'NW' | 'NNW';

/**
 * The conditions a race was sailed in, and the course used.
 *
 * More than provenance: wind speed and course are required inputs for ORC
 * performance-curve scoring, which picks a boat's rating from the conditions
 * on the course sailed. Recorded as a *range* because that is what a race
 * officer stipulates, and because ORC's triple-number scheme keys off the
 * average of the two.
 *
 * Every field is optional and the whole block is sparse — a race carries it
 * only once someone records something.
 */
export interface RaceConditions {
  windSpeedMin?: number;          // knots
  windSpeedMax?: number;          // knots
  windDirection?: CompassPoint;
  /** Free text: the course sailed, the tide, anything else worth the record.
   *  Bounded by RACE_NOTES_MAX_LENGTH. */
  notes?: string;
}

/**
 * An explanatory note on one published page (#511).
 *
 * `page` is the key from `pageNoteKey` — the same name-handle publishing uses
 * for the page, so the note follows the page it prints on. `updatedAt` is
 * shown to the scorer when they reopen the note, which is how a note written
 * three days ago is caught before it goes out again.
 */
export interface PageNote {
  page: string;
  text: string;
  updatedAt: number;   // Date.now() when the text was last written
}

/** What a series names someone for: backing the series, or giving the trophy
 *  it is sailed for. Published on separate lines ("Sponsored by …", "Trophy
 *  presented by …"), since a family that gave a cup is not a sponsor. */
export type SeriesSponsorKind = 'sponsor' | 'donor';

/** A sponsor or trophy donor named on a series' published pages. Array
 *  position is the display order within its kind. */
export interface SeriesSponsor {
  name: string;
  kind: SeriesSponsorKind;
  /** A logo shown in place of the name, set like the venue and event logos:
   *  a URL, or a logo-library pick (`/logos/{id}`). Absent = name only. */
  logoUrl?: string;
  /** The sponsor's website, which the logo or name links to. */
  url?: string;
}

export interface Series {
  id: string;
  name: string;
  venue: string;
  startDate: string;   // ISO date string, e.g. "2025-06-14"
  endDate: string;     // ISO date string; empty string if single-day or unknown
  venueLogoUrl: string;
  eventLogoUrl: string;
  venueUrl: string;    // website the venue logo/name links to in exports (empty if unset)
  // Where the racing is. Published pages give it to search engines as the
  // event's location, and a course that has no marks to place it — a pasted leg
  // table — takes its magnetic variation from it. A new series starts with a
  // copy of the workspace's; absent when neither has set one.
  venuePosition?: { lat: number; lng: number };
  eventUrl: string;    // website the event logo/name links to in exports (empty if unset)
  // Sponsors and trophy donors named under the title of every published page.
  // Sparse; absent/empty means none.
  sponsors?: SeriesSponsor[];
  createdAt: number;   // Date.now()
  // File tracking
  lastSavedAt: number | null;     // Date.now() of last Save to File
  lastModifiedAt: number;         // Date.now() of last data change
  // Scoring configuration
  scoringMode: 'scratch' | 'handicap';  // series-level fork; locked after first race has finishes
  defaultStartSequence?: StartGroup[];  // default start groups and offsets for race creation
  // Scoring rules
  discardThresholds: DiscardThreshold[];
  // A proportional discard allowance. When set it *replaces* discardThresholds
  // for scoring; the thresholds are kept so switching back in the editor loses
  // nothing. Absent is the common case.
  proportionalDiscard?: ProportionalDiscard;
  // The number of races that count ("best 5 results"): each fleet discards
  // (races sailed − countBest). When set it replaces both discardThresholds
  // and proportionalDiscard for scoring, which are kept so switching back in
  // the editor loses nothing. Absent is the common case.
  countBest?: number;
  dnfScoring: DnfScoring;  // A5.2 or A5.3
  // Low point (RRS Appendix A) or high point. Absent means low point. In high
  // point `dnfScoring` is not read: the code table says what each code scores.
  pointsSystem?: PointsSystem;
  // The high-point formula; present only in high point.
  highPointFormula?: HighPointFormula;
  // Boats beaten only: a point for every boat that came to the start, which
  // makes the place after the last score 1 (HalSail's "HP scoring").
  pointForComingToStart?: boolean;
  // Treat a boat with no result other than DNC across the series as not
  // entered: off the standings and out of the A5.2 entry count, exactly as
  // if the scorer had excluded it (Sailwave's "mark all un-sailed competitors
  // as excluded", HalSail's "exclude boats with only DNC"). Also the default a
  // new sub-series' own flag starts from. Sparse; absent means off.
  excludeDncOnlyCompetitors?: boolean;
  // Custom scoring codes: the series' changes to the built-in RRS codes and
  // its own codes (see SeriesScoringCode). Sparse — absent/empty is the
  // common case, scoring every code as RRS Appendix A sets out.
  scoringCodes?: SeriesScoringCode[];
  // Per-fleet race exclusions applied to the whole-series standings (see
  // RaceFleetExclusion). Sparse — present only for the rare heat struck for one
  // fleet (e.g. a single-boat race). A struck race scores nothing for that
  // fleet and earns no discard credit, exactly as within a sub-series, but
  // still counts for every other fleet. Absent/empty is the common case.
  raceFleetExclusions?: RaceFleetExclusion[];
  // Publishing
  ftpServerId?: string;  // the workspace FTP server this series uploads to, remembered as soon as it is picked; absent on a series that has never had one chosen (or one imported from another workspace, where the id means nothing — `ftpHost` is the fallback)
  ftpHost: string;   // host of that server, kept alongside the id so a series carried between workspaces can still be matched by host (empty if not yet published)
  ftpPath: string;   // legacy single path; the lone default page falls back here when ftpPaths has no entry for it (series uploaded before per-page paths landed)
  ftpPaths: Record<string, string>;  // remote path per published page, keyed by PublishPage.key ('fleet:{id}', 'group:{id}', 'prizes', …) — publishing a page uploads it here; blank = not uploaded. Entries keyed by a bare fleetId are the pre-page form and are still read
  ftpPagesExcluded?: string[];  // no longer read: the pages left unticked on an FTP-only upload, from before FTP rode along with publishing. Kept so stored files round-trip
  publishMode?: 'sailscoring' | 'ftp';  // no longer read: which destination the Publish dialog opened in, from before FTP rode along with publishing. Kept so stored files round-trip
  ftpLastUploadedAt?: number;   // epoch ms of the last successful FTP upload (absent = never uploaded)
  ftpUploadedVersion?: number;  // series version reflected by that upload (bookkeeping; the publication's own version drives the "N edits since" indicator)
  includeJsonExport: boolean;  // embed public JSON export in exported HTML (default true)
  publishRatingCalculations?: boolean;  // NHC/ECHO progressive rating-calculation explainability columns/header (default true)
  showPerRaceRatingsInSummary?: boolean;  // NHC/ECHO: render applied rating beneath each score in the summary table and add a seed-rating column (default true)
  // Combined published pages (#255). Sparse — absent/empty is the common
  // case. On a block series each sub-series gets its own combined page per
  // group. Gated by the `combined-pages` feature.
  publishingGroups?: PublishingGroup[];
  // Whether fleets also publish their own standalone pages (default true).
  // When false, the published output is exactly the combined pages: no
  // per-fleet pages are built, and previously-published ones are retracted
  // once a combined page is live in their view. Only meaningful while at
  // least one combined page is configured — with none, fleet pages always
  // publish (a page-less publication is never constructed).
  publishIndividualFleetPages?: boolean;
  // How much of each published page to render (#347). 'races' publishes the
  // per-race tables alone — the single-race-event presentation, where a series
  // summary would be one race column, a total equal to that race's score, and
  // discard columns that mean nothing. Absent = 'full' (summary + race
  // tables); an explicit setting, never inferred from race count, since a
  // league in its first week legitimately has one race and is still a series.
  publishDetail?: 'full' | 'races';
  // rrs.org competitor push: remembered from the last push. Sparse — absent
  // until the series is first pushed. Carried in the .sailscoring file (the
  // config should follow the series between workspaces) but excluded from the
  // public JSON export (the UUID is a write-credential).
  rrsOrgPush?: RrsOrgPushConfig;
  // Prize list (#240). Sparse — absent/empty is the common case. Array order
  // is the prize-sheet display order. Gated by the `prizes` feature.
  prizes?: Prize[];
  // Results lifecycle. Provisional until the scorer marks the series final —
  // an RRS-grounded assertion that the scores are settled (RRS 90.3(e)'s
  // window for score changes runs from the last race of the event). While
  // final the write surface rejects edits, until the series is reopened as
  // provisional. Absent = provisional.
  resultsStatus?: 'provisional' | 'final';
  finalisedAt?: number;  // Date.now() when marked final; cleared on reopen
  // Protest time limit per the SIs; feeds each race's computed limit time and
  // the finalise checklist. Absent = no stated limit tracked — finality is
  // scorer judgement once the protest committee is silent.
  protestTimeLimit?: ProtestTimeLimit;
  // The standing race management team for the event — what a regatta fills in.
  // Kept separate from each race's own team (Race.officials): neither inherits
  // from nor overrides the other, so a series that fills in both shows both.
  // Sparse — absent/empty is the common case.
  officials?: RaceOfficial[];
  // Whether the race management team appears on published pages. Officials are
  // named non-competitors, so publication is opt-in: absent = not published.
  // Governs the public JSON export too, which is embedded in every published
  // page and is therefore published output itself.
  publishOfficials?: boolean;
  // Whether RaceSense track data (finish and elapsed times, distance sailed,
  // speeds, distance to line) appears as columns on published per-race
  // tables. Opt-in, absent = not published: the data is captured for race
  // management, so putting it on public pages is a deliberate choice. Governs
  // the public JSON export too, same as publishOfficials.
  publishTrackData?: boolean;
  // What ORC calls each of its rating fields, as the certificates' own
  // ScoringOptions catalog names them — "5-Band All Purpose L/M" for
  // IRL_5B_AP_LM_TOT. Stored per series, saved once when certificates are
  // imported, keyed by field name.
  //
  // Two problems it solves. The pickers used to show a scorer the raw JSON
  // field name, which is not what the printed certificate calls it, not what
  // the race committee announces, and not what anyone would look for. And
  // they discovered the options by scanning the stored records, so an Irish
  // certificate — which carries every other country's national fields too —
  // offered 243 of them, of which 76 were Irish or international and the
  // rest belonged to offices on other continents.
  //
  // Stored rather than fetched so the names reach the server-rendered
  // published pages, and stored rather than vendored so a national office
  // adding an option needs no release here. Sparse: a series whose
  // certificates predate this shows field names, as it always did.
  orcScoringOptions?: OrcScoringOptionCatalog;
  // An explanatory note carried by every published page of this series
  // (#511) — "corrected 16:40 — Q1 finish order revised". Plain text with
  // links; see lib/page-note.ts. Sparse; absent/empty means no note. Distinct
  // from RaceConditions.notes, which is the scorer's own record and is never
  // published.
  seriesNote?: string;
  // Notes carried by one published page each, keyed the way publishing keys
  // pages. Rendered under the series note. Sparse; absent/empty is the common
  // case.
  pageNotes?: PageNote[];
  // Display
  enabledCompetitorFields: CompetitorFieldKey[];  // which optional competitor fields are shown
  multiPersonFields?: MultiPersonFieldKey[];  // person fields opened to multiple names per entry (gated by the multi-person-fields feature); sparse — absent = all single
  primaryPersonLabel: PrimaryPersonLabel;  // label for Competitor.name (display only)
  subdivisionAxes: SubdivisionAxis[];  // independent subdivision/category axes; each labels a Competitor.subdivisions entry. Empty = no axes configured. Shown only when 'subdivision' is in enabledCompetitorFields.
  // Custom fields: text fields the scorer adds and names, each holding one
  // value per competitor (Competitor.customFields). Sparse; absent = none.
  customFields?: CustomField[];
  // The series' own results columns, in order. Absent = automatic columns,
  // chosen from the fields switched on. When set it is the whole list — it
  // replaces the automatic choice rather than adjusting it, so a column the
  // app adds later is not added here (see docs/design/results-columns.md).
  resultsColumns?: ResultsColumn[];
  // Series-list organisation (#154). Workspace-local: excluded from the
  // .sailscoring file format and public JSON export, and reset by copySeries.
  categoryId?: string | null;  // category assignment; null/absent = synthetic "Uncategorized" bucket
  archived?: boolean;          // read-only + collapsed out of the active list; subsumes the horizon "lock" concept
  asPublished?: boolean;       // ADR-010: results ingested as originally published; display-only, archive-ingest-managed. Server-set; excluded from the .sailscoring file format
  // Import provenance. Set when the series originated from a Sailwave import;
  // gates the "Update from Sailwave file" affordance (only a Sailwave-born
  // series can be re-imported in place). Workspace-local like categoryId: not
  // carried in the .sailscoring file format or public JSON export.
  source?: SeriesSource;
  // Lineage: the series this one was created as a follow-on of (competitors
  // and starting handicaps carried forward). Workspace-local like categoryId;
  // set once at creation and immutable thereafter. Null/absent for series
  // with no predecessor or whose predecessor was permanently deleted.
  previousSeriesId?: string | null;
  // Manual sort position within the active list. Server-seeded (new
  // series append to the end) and rewritten by drag-reorder; always present on
  // the server read path, optional in the type like `version` so file-built
  // Series objects needn't carry it.
  displayOrder?: number;
  // Server-side concurrency token (ADR-008 Phase 4). Populated by the
  // Postgres-backed read path; absent in local-mode (Dexie) and stripped
  // from the .sailscoring file format and public JSON export.
  version?: number;
}

/**
 * One ORC certificate's `rms` record as served by the ORC database, stored
 * verbatim — the certificate is the rating, and modelling every field would
 * only lose information. Only the identity and headline-rating fields the
 * app reads are typed; the rest (hull data, the ~250 national scoring-option
 * fields, the time-allowance matrix) rides along untouched and is read by
 * field name where needed (see lib/orc-certificate.ts).
 */
export interface OrcRmsRecord {
  RefNo?: string;
  NatAuth?: string;
  CertNo?: string;
  SailNo?: string;
  YachtName?: string;
  Class?: string;
  Builder?: string;
  Designer?: string;
  /** Certificate type: INTL / CLUB (standard), NSIN / NSCL, DHIN / DHCL. */
  C_Type?: string;
  /** Certificate family: 'ORC' (standard), 'NS', or 'DH'. */
  Family?: string;
  IssueDate?: string;
  LOA?: number;
  CDL?: number;
  GPH?: number;
  APHD?: number;
  APHT?: number;
  OSN?: number;
  ILCWA?: number;
  TMF_Inshore?: number;
  TMF_Offshore?: number;
  Allowances?: OrcAllowances;
  [key: string]: unknown;
}

/**
 * The certificate's time-allowance matrix: seconds per nautical mile at each
 * tabulated true wind speed, per true wind angle column (`R52` … `R150`),
 * plus optimum beat/run VMG allowances and their angles, and the
 * pre-composed course rows (windward/leeward, circular random, ocean).
 * Every array is indexed by `WindSpeeds`.
 */
export interface OrcAllowances {
  WindSpeeds?: number[];
  WindAngles?: number[];
  Beat?: number[];
  Run?: number[];
  BeatAngle?: number[];
  GybeAngle?: number[];
  WL?: number[];
  CR?: number[];
  OC?: number[];
  [key: string]: unknown;
}

/** An ORC certificate as stored on a competitor: the verbatim record plus
 *  the index fields only the database's `activecerts` feed carries. */
export interface OrcCertData {
  record: OrcRmsRecord;
  /** ISO date the certificate expires (normally 31 Dec of the VPP year). */
  expiryDate?: string;
  vppYear?: number;
  /** When the scorer imported it (epoch ms). */
  importedAt: number;
}

/**
 * How an ORC fleet is scored: which certificate-published rating field
 * applies (by its JSON field name, e.g. 'APHT' or 'IRL_5B_WL_M_TOT') and
 * how — time-on-time (CT = rating × ET) or time-on-distance
 * (CT = ET − Δrating × distance). Absent means the default: 'APHT'
 * time-on-time, the all-purpose single number.
 *
 * kind 'pcs' is Performance Curve Scoring (rule 402): `option` then names
 * the course model — 'WL', 'CR' (all-purpose), or 'OC' (coastal) — and the
 * per-race allowance is computed from the certificate's matrix at the
 * race's scoring wind rather than read from a field.
 *
 * The 'CC_TOT' and 'CC_TOD' options are also computed from the matrix, over
 * the start's constructed course, but at the wind the race committee
 * recorded on each leg rather than one derived from the finish times. Their
 * kind is the correction they apply, so a certificate field and a computed
 * allowance reach the engine the same way.
 */
export interface OrcProfile {
  option: string;
  kind: 'tot' | 'tod' | 'pcs';
}

/**
 * Per-boat ORC scoring audit for one race — the transparency payload behind
 * a PCS (or ToD) corrected time: what allowance was applied, against which
 * scratch allowance, over what distance, and — for PCS — the boat's implied
 * wind and the race's scoring wind (with its source).
 */
export interface OrcRaceCalc {
  /** The certificate rating field applied this race — set when it isn't the
   *  fleet's default (a per-start wind-band selection), and always for ToD. */
  option?: string;
  /** ToD/PCS: the applied allowance in s/NM (equals tcfApplied). */
  todApplied?: number;
  /** ToD/PCS: the scratch boat's allowance the fleet corrected against. */
  scratchTod?: number;
  /** ToD/PCS: the course length corrected over. */
  distanceNm?: number;
  /** The time-on-time rating applied (600 / todApplied) — set only where a
   *  computed course allowance was applied time-on-time, which is the one
   *  case the applied rating and the allowance behind it differ. */
  totApplied?: number;
  /** PCS only: this boat's implied wind (finishers). */
  impliedWind?: number;
  /** PCS only: the wind corrected times were computed at. */
  scoringWind?: number;
  /** PCS only: true when the race committee overrode the scoring wind. */
  scoringWindOverridden?: boolean;
  /** The scoring wind is the wind the race committee recorded on the legs
   *  (distance-weighted), not one derived from the finish times — so no
   *  boat has an implied wind and nothing was inferred from how they
   *  sailed. */
  windRecorded?: boolean;
  /** PCS only: the course model the curves were built over. */
  courseModel?: string;
}

/** A fleet's non-standard certificate choice — see {@link Fleet.ratingVariant}.
 *  `double-handed` is an ORC certificate family only. */
export type FleetRatingVariant = 'non-spin' | 'double-handed';

export interface Fleet {
  id: string;
  seriesId: string;
  name: string;
  displayOrder: number;
  scoringSystem: 'scratch' | 'irc' | 'py' | 'nhc' | 'echo' | 'vprs' | 'orc' | 'tcf' | 'ytc';
  // What the club calls the number a fixed-TCF fleet is scored on — Howth's
  // autumn league calls it "HPH". Present iff scoringSystem === 'tcf' AND the
  // club has named it; absent means the rating is headed "TCF".
  ratingLabel?: string;
  echoAlpha?: number; // present iff scoringSystem === 'echo'; default 0.25 (75/25 club racing)
  // Inline (unshared) NHC profile override. Present iff scoringSystem === 'nhc'
  // AND the scorer has customised the parameters away from the SWNHC2015
  // defaults. Absent means "use DEFAULT_NHC_PROFILE", which is the stock
  // SWNHC2015 / Sailwave behaviour every existing NHC fleet relies on. A future
  // milestone will hoist these into a named `Series.nhcProfiles[]` registry
  // (see docs/design/horizon.md); the inline shape is forward-compatible with
  // that migration.
  nhcProfile?: NhcProfile;
  // ORC scoring configuration. Present iff scoringSystem === 'orc' AND the
  // scorer has picked a rating option other than the default (APHT
  // time-on-time). See OrcProfile.
  orcProfile?: OrcProfile;
  // Which certificate a rating list rates this fleet's boats on, when it isn't
  // the standard one: the non-spinnaker TCC for an IRC or VPRS fleet, the
  // white-sail number for a YTC fleet, the non-spinnaker or double-handed
  // certificate family for an ORC fleet. Read
  // by Update handicaps to preselect each fleet's choice, and written back
  // when the scorer applies with a different one. Scoring never reads it —
  // the rating it chose is already on the competitor. Absent means standard.
  ratingVariant?: FleetRatingVariant;
  // The split round that created this fleet (round-scoped identity: a
  // round-1 "Yellow" is a different fleet from a round-2 "Yellow").
  // Round-owned fleets are filtered from general-purpose fleet pickers —
  // their membership is managed by the Split Fleets ceremonies.
  splitRoundId?: string;
  // The colour the fleet is drawn in — CSS hex, as the ceremony that created
  // it chose. Set by the split-fleet round commit; absent on every other
  // fleet, which nothing tints.
  color?: string;
  // The competitor importer's grouping-column values that have fed this fleet
  // ("Cruiser 1"). Written when an import creates or joins the fleet, and read
  // on the next one to rejoin it — a binding, so a fleet renamed to whatever a
  // club calls it ("Cruiser 1 (IRC)", "IRC 1") is still recognised as that
  // group's fleet. Case is preserved as the file wrote it; matching is
  // case-insensitive. Sparse: absent on fleets no import has touched.
  importGroups?: string[];
  version?: number;   // server-side concurrency token (see Series.version)
}

/**
 * One leg of a constructed course (ORC rule 402.5): its length, bearing,
 * and the wind direction on the leg — a leg is split into sub-legs
 * by entering separate rows when the wind shifts mid-leg. Current is
 * optional per leg.
 *
 * The wind speed is what separates the two constructed-course methods.
 * Performance Curve Scoring derives the wind from the finish times, so the
 * legs carry no speed. The recorded-wind options score the course at the
 * wind the race committee measured, which is per leg for the same reason
 * the direction is: a leg is split where the wind changed along it.
 *
 * Every bearing and direction the app stores is in degrees true — this one,
 * the legs a start's course gave, a start's wind. Magnetic is how they
 * are shown and entered, converted at the race's place and date
 * (`lib/bearings.ts`); stored, a magnetic figure would carry a date in it.
 * The one exception is a start whose course says `north: 'magnetic'` (see
 * RaceStartCourse): there was nowhere to read the variation at, so its legs
 * are kept as the race committee gave them.
 */
export interface OrcCourseLeg {
  distanceNm: number;
  bearingDeg: number;
  windDirectionDeg: number;
  /** True wind speed on the leg (kt), for the recorded-wind options. */
  windSpeedKts?: number;
  currentSpeedKts?: number;
  /** Where the current flows to (its set), as ORC's module reads it. */
  currentDirectionDeg?: number;
  /** The leg as the race committee labels it ("Start – 1"), where the
   *  course arrived with one. Printed with the leg; never scored. */
  name?: string;
}

/**
 * One leg of the course a start sailed, as the course gave it: how far, and
 * on what bearing (true, unless the course says `north` is magnetic). There
 * is no position behind it and no wind on it — the wind belongs to the race,
 * not the course (see RaceStart.courseLegs).
 */
export interface RaceStartCourseLeg {
  distanceNm: number;
  bearingDeg: number;
}

/**
 * The course a start sailed (ORC constructed courses), where it came as one:
 * an imported ORC constructed course, or one picked from the course library
 * that earlier versions kept. `courseLegs` is what is scored and stays the
 * interchange floor; this is where those legs came from — the course's name,
 * the legs it gave, where the first of them starts, the wind the scorer
 * entered for the whole course, and whether the legs were then edited by
 * hand — so the published page can draw the course and name it.
 */
export interface RaceStartCourse {
  name: string;
  /** The legs the course gave. What the course gave, where `courseLegs` is
   *  what was scored: the two differ once the scorer edits a leg, which is
   *  how `legsEdited` is worked out. Absent on a course edited before it
   *  was kept, which reads as edited for good. */
  legs?: RaceStartCourseLeg[];
  /** Where the first leg starts, where the course said. The only recorded
   *  position on a course: every other point follows from the legs, so it
   *  places the drawing on a chart and the variation, and nothing else is
   *  stored. */
  anchor?: { lat: number; lng: number };
  /** The start's directions are magnetic rather than true: every leg's
   *  bearing, wind and current, and the course wind here. Set on a course
   *  imported in magnetic with nowhere to read the variation at — no anchor,
   *  and no venue position for the series — so the figures are kept as the
   *  document gave them rather than converted at a guess. ORC scores a leg
   *  on its wind and current relative to its course, so it scores the same
   *  in either north; what changes is how the figures are labelled and
   *  drawn. Absent, they are true. */
  north?: 'magnetic';
  windDirectionDeg?: number;  // true, like every stored direction, unless `north` says otherwise
  /** The wind speed (kt) the scorer gave for the whole course, where the
   *  option scores at the recorded wind: spread over every leg while the
   *  legs are the course's own. */
  windSpeedKts?: number;
  legsEdited?: boolean;  // courseLegs are no longer the legs the course gave
}

export interface RaceStart {
  id: string;
  raceId: string;
  fleetIds: string[];   // all fleets sharing this gun time
  // Gun time, "HH:MM:SS". Optional: a start may declare fleet participation
  // with no time — a membership-only start that scopes which fleets (and thus
  // competitors) are in the race without providing a gun. Handicap scoring
  // needs a time, so a timeless start falls back to scratch for that race.
  startTime?: string;
  // Split-fleet series: which stage race this start's fleets are sailing.
  // Per start, not per race — a race is one start sequence, and the fleets in
  // a sequence may be a race out of step (Gold F2 + Silver F2 + Bronze F1).
  // Absent on standard series. `repechage` marks a race of the repêchage,
  // which hangs off the medal cut and scores nothing in the championship.
  stage?: 'qualifying' | 'final' | 'medal' | 'repechage';
  stageRaceNumber?: number;
  // Companion "last race": this start's first finisher scores offset + 1
  // (e.g. the non-medal race scored from 11 when the medal fleet is 10).
  firstPlaceOffset?: number;
  // Course length in nautical miles for this start's fleets — a required
  // scoring input for time-on-distance correction (ORC records it to
  // 0.01 NM), not descriptive metadata. Per start, not per race: fleets
  // sharing a gun but sailing different courses split into two same-time
  // starts. A ToD-scored race with no distance falls back to scratch, the
  // way a timeless start does.
  distanceNm?: number;
  // ORC PCS: the race committee's scoring wind (kt), replacing the winner's
  // implied wind when the implied value doesn't fairly represent the race
  // (rule 402.12). Per start, like the distance, so each fleet group carries
  // its own. Sparse — normally unset.
  orcScoringWind?: number;
  // The constructed course this start's fleets sailed (ORC rule 402.5): one
  // entry per leg, in sailing order. When present, the course distance is
  // the legs' sum and `distanceNm` is ignored for PCS. Course facts are
  // published — this is the record competitors check their tracks against.
  courseLegs?: OrcCourseLeg[];
  // Where those legs came from, where they came as a course (see
  // RaceStartCourse). Sparse — absent on a start whose legs were typed in by
  // hand, and everywhere outside ORC.
  course?: RaceStartCourse;
  // ORC wind-band selection: a certificate rating field overriding the
  // fleet's configured option for this start's races — the race committee's
  // per-race band choice (announced by VHF in the DBSC pattern, changeable
  // if conditions materially changed). Must apply the same way (ToT/ToD) as
  // the fleet's option; a mismatched field is ignored. Sparse.
  orcOption?: string;
  version?: number;     // server-side concurrency token (see Series.version)
}

/** A static-rating field that can be overridden per race. */
export type RatingField = 'ircTcc' | 'pyNumber' | 'vprsTcc' | 'fixedTcf' | 'ytcNumber';

/**
 * Per-race override of a competitor's static rating (mid-series rating change,
 * e.g. a new IRC certificate). The competitor keeps its *current* rating; an
 * override pins a *past* race to the value in effect then. Sparse — present
 * only for re-rated boats. Applies to static fleets only (irc/vprs/py/tcf/ytc);
 * progressive systems (nhc/echo) recompute ratings per race and ignore
 * overrides. See docs/design/horizon.md.
 */
export interface RaceRatingOverride {
  id: string;
  raceId: string;
  competitorId: string;
  field: RatingField;
  value: number;     // in the field's own units (a TCC or TCF, or a PY or YTC number)
  // Which of the boat's certificates the race scores on, where it is a choice
  // rather than a typed number: 'secondary' reads the competitor's
  // `ircSecondaryTcc` when the race is scored, so a re-issued secondary
  // reaches every race declared on it, and `value` keeps the number it last
  // resolved to. Absent, `value` is the rating — a one-off typed number.
  // IRC only. See `overrideRatingValue` in lib/race-ratings.ts.
  certificate?: 'secondary';
  version?: number;  // server-side concurrency token (see Series.version)
}

export interface Competitor {
  id: string;
  seriesId: string;
  fleetIds: string[];
  sailNumber: string;
  bowNumber?: string; // bow number, when it differs from the registered sail number (e.g. a borrowed hull); optional, used for finish-entry matching
  alternativeSailNumbers?: string[]; // other sail numbers this boat may show — a replacement or borrowed sail mid-event. Lookup keys for finish entry and for rating-list matching only: the boat is still identified, displayed, and published under `sailNumber`. Sparse.
  fleetSailNumbers?: Record<string, string>; // split-fleet boat assignments at supplied-boat events: fleetId → the boat this entry sails in that fleet (drawn per stage, so it changes as the entry moves fleet, and two fleets may share a boat). Wins over `sailNumber` in any race that fleet sails; `sailNumber` is then the entry's own number (an entry or bib number). Sparse
  entryNumber?: string; // the OA's registration/admin number on the entry list (split-fleet championships); distinct from bowNumber, often coincident — leave unset when they match
  tallyNumber?: string; // the safety tally token issued at registration and handed over when launching (e.g. "T0001", or a bare "17"); free text, stored verbatim
  seed?: number;      // OA seeding rank for split-fleet initial assignment (Sailwave's "Seeding" column); not derivable from entry order/sail/nationality
  initialFleet?: string; // the qualifying fleet the seeding committee assigned this boat to, as they wrote it ("Yellow"); matched against the split-fleet config's labels when Round 1 is assigned from it. Distinct from `seed`: an assignment already made, not an order to deal
  worldSailingId?: string; // World Sailing Sailor ID of the primary sailor (see lib/world-sailing.ts); the join key for an OA's seed ranking
  boatName?: string;  // name of the vessel, e.g. "The Big Picture"
  boatClass?: string; // boat class, e.g. "Laser", "Firefly" — relevant for PY fleets
  names: string[];    // primary identifying person(s), min one (labelled per Series.primaryPersonLabel); several for co-owned/co-helmed entries, joined " & " in one-line contexts
  owners?: string[];  // owner(s), when recorded separately from the primary (e.g. helm-primary series); sparse
  helms?: string[];   // helm(s), when recorded separately from the primary (e.g. owner-primary series); sparse
  crewNames?: string[]; // crew names in listed order — one for a two-person dinghy, several for a keelboat crew; sparse (absent when no crew recorded)
  clubs: string[];    // the clubs this entry is affiliated to, in the order the entry list writes them — primary first, then any second affiliation ("Club" and "Other Club" on the standard OA sheet). Empty when none is stated
  nationality?: string;  // 3-letter national-letters code (RRS Appendix G / IOC), e.g. "IRL"
  gender: 'M' | 'F' | '';
  age: number | null;
  subdivisions?: Record<string, string>;  // subdivision/category values for prize-giving/filtering, not scoring (e.g. {<divisionAxisId>: "Silver", <categoryAxisId>: "Master"}). Keyed by Series.subdivisionAxes[].id; sparse
  customFields?: Record<string, string>;  // custom field values, keyed by Series.customFields[].id (e.g. {<rigFieldId>: "7.7"}); sparse, never scored
  createdAt: number;
  ircTcc?: number;    // IRC Time Correction Coefficient, e.g. 0.972
  // A handicap the club assigns and holds for the series, applied time-on-time
  // exactly as a TCC is. Named by the fleet (Howth's "HPH"); required for
  // fixed-TCF competitors.
  fixedTcf?: number;
  vprsTcc?: number;   // VPRS Time Correction Coefficient, e.g. 0.992 (single applied value; the spin/non-spin pair lives in the rating-source layer, like IRC)
  pyNumber?: number;  // RYA Portsmouth Yardstick number, e.g. 1034
  ytcNumber?: number; // RYA YTC (Yacht Time Correction) number off this boat's own certificate, e.g. 941; TCF = 1000 / ytcNumber, as for PY (single applied value; the spinnaker / white-sail pair lives in the rating-source layer, like IRC)
  nhcStartingTcf?: number;  // initial TCF for NHC fleets; required for NHC competitors
  echoStartingTcf?: number; // initial TCF for ECHO fleets; required for ECHO competitors
  // Where this boat's IRC rating came from: the certificate the Update
  // Handicaps dialog matched, recorded at the moment it was applied.
  //
  // `ircTcc` on its own is a bare number, so a competitor asking why their
  // boat was rated as it was had nobody who could answer — not even the
  // scorer, whose only record was a moment in a dialog. A boat once took a
  // rating belonging to a different boat of the same name on the other side
  // of the Irish Sea, and it took a competitor noticing the published figure
  // was slower than a J/24 to find it. This is the answer, kept beside the
  // number: which certificate, for which boat, off which list and when. A
  // later run can re-verify it — "stored certificate 2951 is for GBR9608
  // ALCHEMY; this boat is IRL3154" — instead of the mismatch being something
  // that happened once and left no trace.
  //
  // Sparse and advisory: absent means the rating was typed in, imported, or
  // applied before this was recorded, and scoring never reads it.
  ircCert?: IrcCertRecord;
  // The boat's secondary IRC certificate — the other configuration it may
  // declare race by race (ISORA NoR 6.2: offshore and inshore, crewed and
  // two-handed). `ircTcc` stays the primary, which every race scores on
  // unless the race's rating override says 'secondary'. Sparse; written by
  // Update handicaps or typed in, and its record advisory like `ircCert`.
  ircSecondaryTcc?: number;
  ircSecondaryCert?: IrcCertRecord;
  // The boat's ORC certificate, stored verbatim as imported from the ORC
  // database; required for ORC competitors. Scoring reads rating fields off
  // the record per the fleet's OrcProfile. Kept out of the public JSON
  // export (only a summary travels — see lib/public-export.ts).
  orcCert?: OrcCertData;
  // Excluded from the series: the boat is on the list but is not an entrant.
  // It is scored nowhere, counts toward no entry total (so DNC/DNF points are
  // based on the boats that are entered), and appears on no published page or
  // finish sheet — the record exists; the entry does not. Sailwave's per-
  // competitor "Exclude" flag, kept for a roster of potential entries most of
  // which never turn up. Sparse: absent means entered.
  excluded?: boolean;
  version?: number;         // server-side concurrency token (see Series.version)
}

/**
 * The IRC certificate a boat's stored TCC came from, as the rating list
 * stated it. Written when Update Handicaps applies an IRC rating; never read
 * by scoring, which uses the applied `ircTcc` alone.
 *
 * The certificate's own sail number and boat name are kept deliberately, not
 * the competitor's: side by side with the entry they are what shows a match
 * landed on the wrong boat. So are the hull dimensions — a boat 8.56 m by
 * 2.82 m is not an Elan 31, and that is the discrepancy a competitor spotted
 * in seconds when nothing in the app had.
 */
export interface IrcCertRecord {
  /** Certificate number, e.g. "2951". */
  certNumber?: string;
  /** The sail number *the certificate* carries, e.g. "GBR9608". */
  sailNumber?: string;
  /** The boat name *the certificate* carries, e.g. "ALCHEMY". */
  boatName?: string;
  /** The certificate's issue date and year, as the listing states them. */
  issueDate?: string;
  certYear?: string;
  /** The TCC pair on the certificate, and which of them was applied. */
  tcc?: number;
  nonSpinTcc?: number;
  variantApplied?: 'spin' | 'non-spin';
  /** Hull length, beam and crew number — the shape of the boat, for telling
   *  one ALCHEMY from another. */
  hullLength?: number;
  beam?: number;
  crew?: number;
  /** Which list it came from and when that list was published, so a reader of
   *  the results can go and look. */
  source?: string;
  sourceUpdatedAt?: string;
  /** How the competitor was matched to it — an exact sail number, a sail
   *  number without its country code, one of its alternative sail numbers,
   *  or the boat name. */
  matchedBy?: 'exact-sail' | 'sail-no-country' | 'sail-and-name' | 'alternative-sail' | 'name';
  /** When this was recorded (epoch ms). */
  appliedAt: number;
}

/**
 * What one ORC rating field is called and how it is applied, from the
 * certificates' own catalog. `countryId` is the issuing scope — the
 * international set says `ORC`, a national option says its country — and is
 * what lets the pickers group the options the way the printed certificate
 * does, under "Custom scoring options for Ireland".
 */
export interface OrcScoringOptionEntry {
  name: string;
  kind: 'tot' | 'tod' | 'pcs';
  countryId?: string;
}

/** The scoring-option catalog for a series, keyed by certificate field name
 *  (`IRL_5B_AP_LM_TOT`). Field names are globally unique, so a series mixing
 *  certificates from two offices merges both catalogs without collision. */
export type OrcScoringOptionCatalog = Record<string, OrcScoringOptionEntry>;

/**
 * A scorer's per-boat answer to "is this competitor entered here?", pinned
 * against one scope (today a sub-series). It beats both the competitor's own
 * `excluded` flag and the automatic all-DNC rule: 'included' keeps a boat that
 * never sailed the block on its table and in its entry count (it entered, so
 * everyone else's DNC counts it); 'excluded' drops a boat from this block
 * alone while it is scored normally everywhere else.
 */
export interface CompetitorEntryOverride {
  competitorId: string;
  status: 'included' | 'excluded';
}

/**
 * Cross-series competitor identity (#212): the workspace-scoped recurring
 * competitor that per-series Competitor rows link up to via the DB-only
 * `competitors.identity_id` column (deliberately not a field on Competitor —
 * it's workspace-local and excluded from the file format and public export).
 * For IODAI the recurring identity is a person; the fields mirror a
 * Competitor's so a boat-centric campaign reads correctly too. Denormalised
 * fields are a display snapshot; `label` is the canonical display name.
 */
export interface CompetitorIdentity {
  id: string;
  workspaceId: string;
  label: string;           // canonical display name, editable; seeds from first-linked competitor
  slug?: string;           // vanity slug — public URL handle + manifest key (#217); minted once, stable across rename
  sailNumber: string;      // representative sail number (denormalised display/match snapshot)
  boatName?: string;
  club?: string;
  nationality?: string;    // 3-letter national-letters code
  createdAt: number;
  version?: number;        // server-side concurrency token (see Series.version)
}

/**
 * Where a sub-series' progressive-handicap (NHC/ECHO) chain seeds from when it
 * is scored: 'base' (class / series-start numbers) or 'continue' (the
 * end-of-chain handicaps of `continueFromSubSeriesId`). See the handicap-scoring
 * design doc, "Shared progressive chain across overlapping series".
 */
export type StartingHandicapSource = 'base' | 'continue';

/**
 * One race struck from one fleet's scoring within a scope — "race R doesn't
 * count for fleet F here". Scope-neutral: the same shape strikes a race for a
 * fleet across a whole series (`Series.raceFleetExclusions`) or within one
 * sub-series (`SubSeries.raceFleetExclusions`), where the race stays a member
 * for every other fleet and counts normally in any other sub-series it belongs
 * to. Models a single-competitor heat struck for one fleet, or an abandoned
 * heat dropped from one fleet's Overall (DBSC CLARIFICATIONS Q1/Q3/Q5).
 */
export interface RaceFleetExclusion {
  raceId: string;
  fleetId: string;
}

/**
 * A named selection of races inside a series, scored independently over those
 * races: its own standings, discards, and (for NHC/ECHO) its own progressive
 * handicap chain. It is HalSail's "tandem series". Sub-series may overlap and a
 * race may belong to several; continuity between them is the explicit
 * `startingHandicapSource` carry.
 */
export interface SubSeries {
  id: string;
  seriesId: string;
  name: string;
  displayOrder: number;
  // The races this sub-series selects (many-to-many; races may belong to
  // several sub-series). Scoring orders them by raceNumber regardless.
  raceIds: string[];
  // The fleets this sub-series scores. Absent (the common case) means all the
  // series' fleets — ordinary blocks stay fleet-agnostic and one-gesture. When
  // present, only these fleets get standings and a published page for this
  // sub-series; competitors outside them are not scored here.
  fleetIds?: string[];
  // Per-fleet race exclusions (see RaceFleetExclusion). Sparse — present
  // only for the rare struck/abandoned heats.
  raceFleetExclusions?: RaceFleetExclusion[];
  // Seed source for this sub-series' progressive chain (default 'base').
  startingHandicapSource?: StartingHandicapSource;
  continueFromSubSeriesId?: string | null;
  // Whether to drop competitors that are all-DNC across this sub-series (and
  // exclude them from the entry count its DNC penalty is based on). Overrides
  // the series-level default passed to scoring. A whole-season "Overall" tandem
  // lists the full entry list (false); a race-subset block typically ranks only
  // boats that took part (true). See calculateSubSeriesFleetStandings.
  excludeDncOnlyCompetitors?: boolean;
  // The scorer's per-boat answers for this sub-series alone — a boat included
  // although it never sailed the block (it entered, so it counts), or excluded
  // from this block while scored everywhere else. Beat both the competitor's
  // own `excluded` flag and `excludeDncOnlyCompetitors`. Sparse.
  competitorOverrides?: CompetitorEntryOverride[];
  // The sub-series' own discard rule — ISORA's coastal series count their
  // best 3 inside a season counting its best 5, and a points trophy counts
  // every race. Absent (the common case) means the series' rule, applied to
  // the sub-series' own races.
  discards?: SubSeriesDiscards;
  version?: number;    // server-side concurrency token (see Series.version)
}

/** How a race's finishes were taken down. See `Race.finishRecording`. */
export type FinishRecording = 'clock' | 'elapsed';

export interface Race {
  id: string;
  seriesId: string;
  raceNumber: number;
  name: string | null; // optional human label distinct from the number ("Round the Island")
  date: string;        // ISO date string
  // How this race's finishes were recorded. Absent means 'clock' — a time of
  // day per boat, the way a committee boat working off the ship's clock takes
  // them. 'elapsed' is the stopwatch sheet: a duration per boat and no time of
  // day at all. Per race because it is a property of the piece of paper being
  // transcribed (ADR-007), not of a fleet or a series — the same committee can
  // work off the clock one weekend and a stopwatch the next.
  finishRecording?: FinishRecording;
  // Time of day the last boat finished, "HH:MM:SS" — the anchor for protest /
  // redress time limits. Manual fallback for races whose finishes carry no
  // times: when any finish has a `finishTime` the sheet is authoritative and
  // this field is ignored (see effectiveLastFinisherTime in lib/race-status.ts).
  lastFinisherTime?: string;
  // How this race behaves when the series allows discards. Absent means
  // 'normal'. A single field rather than two flags because "must count" and
  // "discard first" are contradictory — one field makes that unrepresentable.
  // Distinct from StandingsRow.raceNonDiscardable, which is the *code*-level
  // protection (a DNE cannot be excluded whatever race it was scored in).
  discardPolicy?: RaceDiscardPolicy;
  // Points multiplier for this race — a NoR making one race count for more
  // than the others ("2" doubles it: 1st scores 2, 2nd 4). Absent means 1.
  // Applied to the final race score, penalties and redress included, and the
  // weighted score is what discard selection and the A8 tie-break compare.
  // Weighting a race up does not on its own protect it from discard; an SI
  // that wants both states both, and so does the scorer.
  pointsMultiplier?: number;
  // What this race was sailed in, and the course used. Sparse — absent until
  // recorded. A prerequisite for ORC performance-curve scoring, which reads
  // the wind off the race rather than treating it as a display note.
  conditions?: RaceConditions;
  // Who ran this particular race — what a club series with a rotating duty
  // fills in. Independent of the series-level standing team
  // (Series.officials): no inheritance, no override. Sparse.
  officials?: RaceOfficial[];
  // Which RaceSense races this race's finishes were imported from, one per
  // export division that landed here — a split-fleet race carries several.
  // Written by the RaceSense import, which reads it back to match the same
  // RaceSense race to the same series race next time. Sparse.
  raceSenseLinks?: RaceSenseLink[];
  // The boats whose fleets in this race differ from their series fleets: a
  // boat sailing one race crewed is out of the two-handed fleet for it, and
  // a boat re-classed mid-season moves class from that race on. Sparse —
  // one entry per boat with a change. See `RaceFleetChange`.
  fleetChanges?: RaceFleetChange[];
  createdAt: number;
  version?: number;    // server-side concurrency token (see Series.version)
}

/**
 * How one boat's fleets in one race differ from its series fleets
 * (`Competitor.fleetIds`): the fleets it is out of for this race, and the
 * ones it sails in for this race only. Its fleets in the race are
 * `(fleetIds − drop) ∪ add`; see `lib/race-fleets.ts`.
 *
 * Out of a fleet for a race, a boat is not in that fleet's race at all — no
 * place, not counted in the fleet's numbers — and it scores that race in the
 * fleet as not sailed in it. Its finish is entered once and scores in every
 * fleet it was in.
 */
export interface RaceFleetChange {
  competitorId: string;
  /** Fleets the boat sails in for this race only. */
  add?: string[];
  /** Series fleets the boat is out of for this race. */
  drop?: string[];
}

/**
 * One RaceSense race, as a series race remembers having imported it.
 *
 * A RaceSense race is named by its regatta, its division and its number, and
 * both import sources — the committee's workbook and the player — spell all
 * three the same way. The regatta goes by its id where the source carries
 * one; the club-series workbook predates the `Regatta ID` row, so the name is
 * kept too and stands in for the id when there is none.
 */
export interface RaceSenseLink {
  regattaId: string | null;
  regatta: string | null;
  division: string | null;
  raceNumber: number;
  /** The fleet the division was imported as; `null` for every race of a
   *  series with no fleets to choose between. */
  fleetId: string | null;
}

/**
 * Per-race discard behaviour.
 * - `normal` — discarded if it is a competitor's worst (the default).
 * - `mustCount` — never discarded, even when it is the worst. A series NoR
 *   designating its centrepiece race this way is common.
 * - `discardFirst` — taken before any other race when discards are selected,
 *   whatever the points. Reorders the selection; it does not guarantee the
 *   race is dropped, since the series allowance may not reach it.
 */
export type RaceDiscardPolicy = 'normal' | 'mustCount' | 'discardFirst';

/** A result code: one of the RRS codes below, or one of the series' own
 *  codes that replaces the result (`Series.scoringCodes`). */
export type ResultCode = BuiltInResultCode | (string & {});

/** The RRS Appendix A result codes. */
export type BuiltInResultCode =
  // Position-replacing codes (replace finish; boat receives penalty score)
  | 'DNC'   // Did Not Come to start area — always entries+1
  | 'DNS'   // Did Not Start
  | 'OCS'   // On Course Side
  | 'NSC'   // Did Not Sail the Course
  | 'DNF'   // Did Not Finish
  | 'RET'   // Retired
  | 'DSQ'   // Disqualified (excludable)
  | 'DNE'   // Disqualification Not Excludable — cannot be discarded
  | 'UFD'   // U Flag Disqualification (rule 30.3) — discardable
  | 'BFD'   // Black Flag Disqualification (rule 30.4) — cannot be discarded
  // Redress (replaces score with A9 average; Phase 3)
  | 'RDG';  // Redress Given — score replaced by A9 average

/** An additive penalty code: one of the RRS codes below, or one of the
 *  series' own codes that adds to the finishing place. */
export type PenaltyCode = BuiltInPenaltyCode | (string & {});

/** The RRS additive penalty codes. */
export type BuiltInPenaltyCode =
  // Additive penalty codes (applied on top of finish; RRS 44.3(c): other scores unchanged)
  | 'ZFP'   // Z Flag Penalty (rule 30.2) — adds 20% of DNF score (formula per 44.3(c))
  | 'SCP'   // Scoring Penalty — adds specified % of DNF score (default 20%)
  | 'DPI';  // Discretionary Points Increase — adds stated number of points

/** How a boat sailed one race, as captured by electronic race management
 *  (the RaceSense import). Import-only and display-only: nothing here is
 *  scored or hand-entered, and a boat the device didn't capture simply has
 *  none. Every field is sparse — the export omits each race by race.
 *
 *  Elapsed time is deliberately not here: it is a recording of the finish,
 *  hand-enterable and scored, so it lives on the finish row itself. Average
 *  speed is derived from that and `distanceKm` at render, never stored. */
export interface FinishTrackData {
  /** Distance to the line at the starting signal, metres. Sign convention is
   *  the device's own; stored verbatim. */
  dtlAtStartM?: number;
  /** Distance sailed over the race, km — the unit the export uses. */
  distanceKm?: number;
  maxSpeedKts?: number;
}

export interface Finish {
  id: string;
  raceId: string;
  competitorId: string | null;    // null for unresolved unknown finishes
  unknownSailNumber?: string;     // set when competitorId is null
  // How this row was identified, when it was not by the competitor's
  // registered sail number: `bow` for a bow number, `alternative` for one of
  // the competitor's alternative sail numbers. `enteredSailNumber` is the text
  // that actually matched — so a boat that raced under a replacement sail is
  // recorded as having done so, even though the row displays the registered
  // number. Both record how the row was entered, not a current fact: they may
  // go stale if the competitor's numbers are later edited.
  matchedOn?: 'bow' | 'alternative';
  enteredSailNumber?: string;
  sortOrder: number | null;       // crossing-order index in the unified finish sheet; null for coded finishes (except RDG: may be set alongside RDG)
  // Per ADR-008 Phase 6 (#111): explicit tie marker. The scoring engine
  // treats a finisher with `tiedWithPrevious === true` as sharing the
  // immediately-prior row's place (RRS A7 averaged points; A8 is the
  // separate matter of a series tie). Stored separately from sortOrder so
  // the visible row order stays stable — sortOrders remain monotonically
  // increasing per race.
  //
  // It is the answer on an untimed sheet, where row order is all there is.
  // A race that recorded times is read off the times instead, so a tie there
  // needs no flag: see `finishedTogether` in `lib/scoring.ts`.
  tiedWithPrevious: boolean;
  finishTime?: string;            // "HH:MM:SS" — time of day the boat crossed the line; ET = finishTime − startTime
  // The boat's elapsed time in seconds, when that is what was recorded: a
  // stopwatch on the finish boat, or an electronic export whose elapsed
  // figure is the measurement and whose time of day is a rendering of it.
  // The fractional part is kept as recorded; the engine rounds half-up to
  // whole seconds, the convention it applies to every other elapsed time.
  // When a row carries both this and `finishTime`, this wins — it is the
  // measurement, and the time of day is derived from it.
  elapsedSecs?: number;
  // How many laps of the course the boat sailed, when its fleet did not all
  // sail the same number — a slow boat sent round once while the rest go
  // round twice. Absent means the full course. The full course is the most
  // laps any boat ranked alongside this one sailed, and a boat on fewer has
  // its elapsed time scaled up to it before correction.
  // A boat that finishes a lap down has an ordinary finish, not a code.
  laps?: number;
  trackData?: FinishTrackData;    // how the boat sailed the race (RaceSense import); display-only, never scored
  resultCode: ResultCode | null;  // null if sortOrder is set (RDG may coexist with sortOrder)
  startPresent: boolean | null;   // true if observed in starting area; null if not recorded
  penaltyCode: PenaltyCode | null;    // additive penalty (ZFP/SCP/DPI); only for finishers
  penaltyOverride: number | null;     // SCP: explicit % (or points, see below); DPI: explicit points; null = use default
  // SCP only: `penaltyOverride` (and `penaltyOverrideByFleet`) is a stated
  // number of points rather than a percentage of the DNF score. RRS 44.3(c)
  // makes the points the NoR or SIs state the main form ("a Scoring Penalty
  // of 2 points") and 20% of DNF the fallback when none is stated. Still
  // capped at the DNF score. Absent means a percentage.
  penaltyInPoints?: boolean;
  // What a DPI was given for, in the scorer's own words ("TPO", "Safety
  // briefing"). Published in place of the code, with a legend beneath the
  // table saying it is a discretionary points penalty. Purely a label: the
  // points come from penaltyOverride and nothing here reaches the engine.
  // DPI only — ZFP and SCP are RRS codes whose meaning is already fixed.
  penaltyLabel?: string;
  // Per-fleet points for a DPI, or an SCP stated in points, on a boat scored in
  // more than one fleet. When present (non-empty) the boat is in per-fleet
  // mode: each key is a fleetId → added points for that fleet, and a fleet
  // absent from the map is a gap (no penalty applied, surfaced via a scoring
  // rejection). `penaltyOverride` is the uniform value used when this map is
  // absent (and an SCP percentage either way — a percentage of DNF is already
  // per-fleet).
  penaltyOverrideByFleet?: Record<string, number>;
  // Redress (RDG) — all null unless resultCode === 'RDG'.
  //   all_races          — RRS A9(a): mean of all other races (incl. DNC etc.)
  //   all_races_excl_dnc — mean of all other races, excluding DNC results up to
  //                        the series discard allowance (HalSail RDG type 2)
  //   races_before       — mean of races before this one
  //   stated             — scorer-entered points
  redressMethod: 'all_races' | 'all_races_excl_dnc' | 'races_before' | 'stated' | null;
  redressExcludeRaceIds: string[] | null; // exclude-mode: remove these races (by id) from method-default pool
  redressIncludeRaceIds: string[] | null; // include-mode: use only these races (by id; overrides method default)
  redressIncludeAllLater: boolean;      // include-mode: also include all races sailed after the latest included race
  redressPoints: number | null;         // stated-method: scorer-entered points value
  // Per-fleet stated points for a boat scored in more than one fleet. When
  // present (non-empty) the boat is in per-fleet mode: each key is a fleetId →
  // stated points for that fleet, and a fleet absent from the map is a gap
  // (scored as the A9(a) average pending a value, surfaced via a scoring
  // rejection). `redressPoints` is the uniform value used when this map is
  // absent. Only meaningful when redressMethod === 'stated'.
  redressPointsByFleet?: Record<string, number>;
  version?: number;                     // server-side concurrency token (see Series.version)
}

/** Where a finish sheet submission stands with the scorer. A new revision of
 *  an applied or dismissed submission is pending again: it's a correction
 *  the scorer hasn't seen. */
export type FinishSubmissionStatus = 'pending' | 'applied' | 'dismissed';

/** A start time taken on the water, for one of the race's starts. */
export interface SubmittedStart {
  startId: string;
  startTime: string;               // "HH:MM:SS", local, on the race's date
}

/** One row of a submitted finish sheet. Row order is crossing order. A row
 *  names its boat by `competitorId` where the recorder knew the entry, else
 *  by the `sailNumber` written down, which the scorer's review matches as an
 *  imported sheet's would be. A boat that didn't finish carries a
 *  `resultCode` and no time. */
export interface SubmittedFinish {
  id: string;
  competitorId: string | null;
  sailNumber: string | null;
  finishTime: string | null;       // "HH:MM:SS"
  elapsedSecs: number | null;
  // Laps of the course sailed, for a fleet in which slow boats go round fewer
  // times. Absent on a submission stored before laps could be submitted.
  laps?: number | null;
  resultCode: string | null;
}

/**
 * A finish sheet submission: a recording of one race's finishes, made by
 * someone who may not be the scorer, held beside the race until a scorer
 * applies it into the finish sheet or dismisses it. Each upload replaces the
 * whole recording at a higher `revision`. Working data, like the activity
 * log: never part of the `.sailscoring` file, and gone with its race.
 */
export interface FinishSubmission {
  id: string;
  raceId: string;
  seriesId: string;
  revision: number;
  /** A label for the device or the person, as the recorder gave it. */
  recordedBy: string | null;
  starts: SubmittedStart[];
  finishes: SubmittedFinish[];
  /** False while the recorder is still taking finishes down. */
  complete: boolean;
  status: FinishSubmissionStatus;
  submittedBy: { id: string; name: string | null } | null;
  /** The outside app it came through, when it did. */
  via: { clientId: string; name: string } | null;
  createdAt: number;
  /** When the current revision arrived. */
  submittedAt: number;
  reviewedBy: { id: string; name: string | null } | null;
  reviewedAt: number | null;
  /** The revision the last review was of. */
  reviewedRevision: number | null;
}

// Calculated, not stored
export interface RaceScore {
  competitorId: string;
  points: number;
  place: number | null;   // raw cross-fleet finish position; null for coded finishes
  rank: number | null;    // within-fleet finish rank (base, before averaging); null for coded finishes
  resultCode: ResultCode | null;
}

// Calculated, not stored — extends RaceScore with handicap time fields
export interface HandicapRaceScore extends RaceScore {
  elapsedTime: number | null;    // seconds; null for coded finishes or missing start time
  // Mixed laps: present on every finisher of a fleet whose boats sailed
  // different numbers of laps — the laps this boat sailed.
  laps?: number;
  // The elapsed time scaled up to the full course, for a boat that sailed
  // fewer laps than the most in its fleet. What the corrected time and the
  // progressive handicaps are worked out from; `elapsedTime` stays as sailed.
  courseElapsedTime?: number;
  correctedTime: number | null;  // integer seconds, rounded half-up; null for coded finishes or missing rating
  tcfApplied: number | null;     // TCF used this race (TCC, 1000/PY, or NHC race-N TCF); null if no rating
  newTcf: number | null;         // TCF for race N+1; null for static systems (IRC/PY) or no rating
  nhc?: NhcRaceCalc;             // present iff fleet.scoringSystem === 'nhc' AND finisher
  echo?: EchoRaceCalc;           // present iff fleet.scoringSystem === 'echo' AND finisher
  orc?: OrcRaceCalc;             // present on ORC time-on-distance/PCS fleets
}

// NHC per-finisher intermediate calculations (for explainability).
// Surfaces the SWNHC2015 intermediates a competitor needs to verify their
// rating update: Q_i (fair TCF), S_i (comparative score), extreme flag, the
// per-boat α actually applied, the pre-realignment blend Z_i, and the
// final signed adjustment.
export interface NhcRaceCalc {
  fairTcf: number;          // Q_i = O_i × P50    (Family-B / IS-PI form)
  compScore: number;        // S_i = Q_i / TCF_i
  isExtreme: boolean;       // S_i outside [μ(S)−1·σ, μ(S)+1.5·σ]
  extremeDirection?: 'fast' | 'slow';  // populated iff isExtreme
  alphaApplied: number;     // one of alphaP / alphaN / alphaPX / alphaNX
  provisionalTcf: number;   // Z_i — blended, pre-realignment
  adjustment: number;       // signed: newTcf − tcfApplied (post-realign)
}

// NHC fleet-race-level aggregates (for the explainability fleet header).
// Exposes every fleet-level constant the SWNHC2015 algorithm uses so a
// scorer with the published table can reproduce every finisher's New TCF.
export interface NhcRaceAggregates {
  finisherCount: number;
  ctAvg: number;             // seconds — mean of corrected times across finishers
  meanTcf: number;           // mean of tcfApplied across finishers
  p50: number;               // mean(L) / mean(O)
  w51: number | null;        // mean(L_non-ext) / mean(O_non-ext); null if non-ext is empty (falls back to p50)
  sMean: number;             // μ(S) across finishers
  sStdev: number;            // σ(S) — population
  sHi: number;               // sMean + sdOver·sStdev   (default sdOver = 1.5)
  sLo: number;               // sMean − sdUnder·sStdev  (default sdUnder = 1.0)
  extremeCount: number;
  realignmentFactor: number; // Z51 = ΣL / ΣZ over finishers
  updateSuppressed: boolean; // true when finisherCount < minFinishers
  minFinishers: number;      // the profile's MinFin this race was gated on
}

// ECHO per-finisher intermediate calculations (for explainability).
// Same shape as NhcRaceCalc — kept as a separate type so the renderer
// dispatches on the populated field, and so future ECHO-specific fields
// (e.g. Standard TCF clamp markers) can be added without disturbing NHC.
export interface EchoRaceCalc {
  ctRatio: number;       // CT_avg / CT_i  (= PI_i / H_i)
  fairTcf: number;       // PI_i  (= ΣH_S / (T_E_i × Σ(1/T_E)))
  adjustment: number;    // signed: α × (PI_i − H_i)
  alphaApplied: number;  // α actually used this race
}

// ECHO fleet-race-level aggregates (for the IS-notation fleet header).
// Adds sumH (ΣH_S) and sumReciprocalEt (Σ(1/T_E)) so a scorer can
// reproduce PI_i = ΣH_S / (T_E_i × Σ(1/T_E)) directly from the
// published table — no algebraic substitutions required.
export interface EchoRaceAggregates {
  alpha: number;
  finisherCount: number;
  ctAvg: number;            // seconds — mean of corrected times across finishers
  meanTcf: number;          // mean of tcfApplied across finishers (== ΣH_S / N)
  sumH: number;             // ΣH_S — sum of starting handicaps across finishers
  sumReciprocalEt: number;  // Σ(1/T_E) — seconds⁻¹
  updateSuppressed: boolean; // true when finisherCount < minFinishers (≤2 for ECHO)
  minFinishers: number;      // the threshold this race was gated on
}

// Per-finisher intermediates produced by the handicap-adjustment phase.
// Engine-internal union: NHC and ECHO emit structurally-different shapes.
// The orchestrator dispatches by `isNhc`/`isEcho` (derived from the same
// config) and stores the result on the per-system display field.
export type ProgressiveRaceCalc = NhcRaceCalc | EchoRaceCalc;

// Fleet-race-level aggregates from the handicap-adjustment phase.
// Engine-internal union — see ProgressiveRaceCalc.
export type ProgressiveRaceAggregates = NhcRaceAggregates | EchoRaceAggregates;

// Configuration profile that drives the handicap-adjustment phase. One profile
// per progressive system (NHC1, ECHO, SWNHC2015, RYA NHC 2015). See
// docs/design/handicap-scoring.md for the per-system parameter table.
export interface ProgressiveHandicapConfig {
  // Blend rates. Setting alphaUp === alphaDown gives symmetric adjustment.
  alphaUp: number;                 // applied when Q_i > H_i (boat over-performed)
  alphaDown: number;               // applied when Q_i ≤ H_i

  outlier:
    | { strategy: 'none' }
    | {
        // RYA NHC 2015: clamp the boat's effective corrected time to ±k SDs
        // of fleet T_C, then recompute Q_i from the clamped value.
        strategy: 'cap-input';
        sdThresholdFast: number;
        sdThresholdSlow: number;
      }
    | {
        // SWNHC2015: keep T_E, but reduce α for boats whose Q/H ratio is far
        // from fleet mean. The non-extreme branch optionally recomputes P50
        // from the non-extreme subset (W51) before blending.
        strategy: 'reduce-alpha';
        sdThresholdUp: number;
        sdThresholdDown: number;
        alphaUpReduced: number;
        alphaDownReduced: number;
        recomputeP50ForNonExtreme: boolean;  // SWNHC2015 sets true
      };

  realignment:
    | { target: 'none' }
    | { target: 'prior-mean';   minFinishers: number; includeDNC: boolean }
    | { target: 'base-numbers'; includeDNC: boolean };

  minFinishers: number;            // skip the update entirely if fewer than this finished

  // How to compute the per-boat fair handicap Q_i. Algebraically equivalent
  // for tightly-clustered fleets; diverges for diverse fleets. ECHO and
  // NHC1 (= SWNHC2015) both use 'is-pi' (the IS 2022 guide / P50 form) so
  // the published intermediates reproduce Q_i exactly.
  formulaForm: 'ct-mean' | 'is-pi';
}

// User-facing NHC parameter set. Stored inline on `Fleet.nhcProfile` when the
// scorer customises away from the SWNHC2015 defaults; absent means "use
// DEFAULT_NHC_PROFILE". A future milestone will surface these as named
// profiles per series and per workspace (see docs/design/horizon.md); the
// inline shape is forward-compatible with that migration.
export interface NhcProfile {
  name: string;
  alphaP: number;    // non-extreme over-performer blend rate
  alphaN: number;    // non-extreme under-performer blend rate
  alphaPX: number;   // extreme over-performer blend rate
  alphaNX: number;   // extreme under-performer blend rate
  sdOver: number;    // extreme threshold above μ(S), in SDs
  sdUnder: number;   // extreme threshold below μ(S), in SDs
  minFin: number;    // minimum finishers; below this no rating updates
}

// Persistent per-(race, competitor, fleet) TCF snapshot. Derived state — rebuilt
// by the scoring engine on every recompute, persisted so file/JSON imports render
// without re-scoring and so non-finishers (no Finish row) still carry a record.
export interface TcfRecord {
  id: string;
  raceId: string;
  competitorId: string;
  fleetId: string;
  tcfApplied: number;    // TCF used to compute CT in this race
  newTcf: number;        // TCF for race N+1 (== tcfApplied if non-finisher)
}

/**
 * ADR-008 Phase 9/10 — the in-app publishing path that replaces bilge (#153).
 *
 * A published page is identified by `(workspaceId, slug)` and lives at
 * `/p/{workspaceSlug}/{slug}/...`. The slug is `kebab(series name)` by default,
 * editable at first publish and frozen after. `pages` holds one HTML blob per
 * fleet; the bare `/p/{ws}/{slug}` is reserved for the listing (#162), so every
 * fleet is a sub-page. This is server/workspace state and never travels in the
 * portable `.sailscoring` file or the public JSON export.
 *
 * `seriesId` is nullable: deleting a series orphans the publication (the page
 * stays live) rather than removing it — see the `published_series` schema.
 */
export interface PublishedSeriesPage {
  fleetName: string;   // fleet name as scored ("Default" for a single-fleet series)
  // Sub-series (block) the page covers, by name. Absent for whole-series
  // pages; a series with sub-series publishes one page per (block, fleet).
  subSeriesName?: string;
  // The prize sheet (#240) — `fleetName` is then "Prizes". Lets the listing
  // label the page as prizes rather than as a fleet's standings.
  isPrizes?: boolean;
  // The competitor list (#423) — `fleetName` is then "Entries". Like the prize
  // sheet, it is labelled by its own name and never counts as a results page.
  isEntryList?: boolean;
  // The Schedule page (ADR-014, Decision 4) — `fleetName` is then "Schedule".
  // Also `isAuxiliary`, which is how every listing treats it; this flag only
  // tells the public index what kind of page it is.
  isSchedule?: boolean;
  // The publication's lone default page. Recorded so a re-publish that skips
  // it can recognise it: its fleet name may be the synthetic "Default" or
  // "Unknown", so the name is not a reliable handle.
  isDefault?: boolean;
  // A supporting page that is not a fleet's results — a split-fleet series'
  // fleet assignments. Listings label it by its own name and never count it
  // when deciding whether a publication has a lone results page.
  isAuxiliary?: boolean;
  // The page's name is its own rather than a fleet's, so listings show it
  // verbatim — a championship's standings page is called "Championship". It
  // still counts as the publication's results page, unlike an auxiliary one.
  isNamedPage?: boolean;
  // Published at race-results detail (#347). Lets a listing call a lone page
  // "Results" rather than "Standings"; the page itself carries no summary.
  // Sparse — absent on every full-detail page, and on prize sheets.
  isRaceResults?: boolean;
  // Sub-path under the slug: `standings` for a single (default) fleet, or
  // `kebab(fleetName)` for a named fleet — prefixed `kebab(block)/` for a
  // sub-series page. Never empty (the bare slug is the listing). The full
  // path is `/p/{workspaceSlug}/{slug}/{subPath}`.
  subPath: string;
  blobUrl: string;     // storage locator (Vercel Blob URL, or `db:` key in dev)
  // SHA-256 of the page's HTML with its "provisional as of" time blanked
  // (`pageContentHash`), so whether publishing would change the page can be
  // told without fetching it. Absent on pages published before it was kept.
  contentHash?: string;
}

export interface PublishedSeries {
  id: string;
  workspaceId: string;
  seriesId: string | null;       // null = orphaned (the series was deleted)
  slug: string;                  // public slug within the workspace
  pages: PublishedSeriesPage[];
  // The public data file (ADR-012): the sanitized export served beside the
  // pages at `/p/{ws}/{slug}/{dataSubPath}`. Absent/null when the series
  // opts out of the JSON export or builds none (split-fleet championships).
  dataSubPath?: string | null;
  dataBlobUrl?: string | null;
  contentHash: string;           // hash over all page HTML + the data file; unchanged ⇒ skip re-upload
  publishedAt: number;           // Unix ms of the last publish
  publishedVersion: number;      // series.version captured at publish (drives "X edits since")
  // What the publication holds, counted at publish time from the data the
  // pages were built from — pinned like the data file, so the public indexes
  // never read the live series. Null on a row published before it existed.
  summary?: PublicationSummary | null;
  // The publication's published results API resources have been written
  // (ADR-015). Absent/false on a row published before the API existed.
  apiView?: boolean;
  // The pages the last publish would have built and the scorer left out;
  // unpublishing one page adds it. Null/absent on a row published before
  // they were recorded.
  leftOut?: LeftOutPage[] | null;
  // What the last check of the pages against the series found, until the
  // publication next changes. Null when it hasn't been checked since.
  checked?: PublicationCheck | null;
}

/** A page a publication leaves out, named as a published page is. */
export type LeftOutPage = Pick<PublishedSeriesPage, 'fleetName' | 'subSeriesName'>;

/**
 * The facts about a publication its public indexes show without opening its
 * pages or data file: when its racing ran, how much of it there is, and what
 * kind it is. Counted from the published snapshot (sailed races only).
 */
export interface PublicationSummary {
  /** `YYYY-MM-DD` of the earliest and latest race with a date; null when no
   *  race carries one. */
  firstRaceDate: string | null;
  lastRaceDate: string | null;
  /** Races sailed — for an as-published archive, the most any fleet shows. */
  races: number;
  /** Entries across the series. */
  boats: number;
  /** The fleets as scored, in display order. An as-published fleet's scoring
   *  system is unknown and absent; a split-fleet championship's round fleets
   *  are left out — they are the championship's machinery, not its fleets. */
  fleets: { name: string; scoringSystem?: Fleet['scoringSystem'] }[];
  /** A split-fleet championship. */
  splitFleet?: boolean;
  /** Results ingested as originally published (ADR-010), never re-scored. */
  asPublished?: boolean;
}

/**
 * Result of a publish (the per-fleet public URLs + metadata). Lives here (not
 * in the `server-only` handler) so the client can import it.
 */
export interface PublishResult {
  slug: string;
  publishedAt: number;
  publishedVersion: number;
  // One entry per page: per fleet, or per (sub-series, fleet) when the
  // series has blocks.
  pages: { fleetName: string; subSeriesName?: string; url: string }[];
  // Public URL of the publication's `.sailscoring.json` data file (ADR-012),
  // when it published one.
  dataUrl?: string;
  // How the pages this publish built fared on the club's own web server.
  // Present only on the publish response itself, and only for a series in an
  // `ftp-upload` workspace with an FTP path for at least one page.
  ftp?: FtpPublishOutcome;
}

/**
 * Where a page stands against what a publish would put up now.
 *
 * - `changed` — live, and publishing would change it.
 * - `up-to-date` — live, and publishing would put up the same page.
 * - `not-published` — the series builds it, and it is not live.
 * - `unknown` — live, but published before pages carried a hash.
 * - `leftover` — live, and the series no longer builds it, so publishing
 *   never updates it.
 * - `retracting` — a live fleet page that the next publish takes down,
 *   individual fleet pages being off.
 */
export type PublishedPageState =
  | 'changed'
  | 'up-to-date'
  | 'not-published'
  | 'unknown'
  | 'leftover'
  | 'retracting';

/** A race a fleet cannot score yet, as a page holding it needs to say: the
 *  fleet, the race's label, the ORC option it resolved to, and the gun time
 *  of the start the fleet sailed in, naming the start to open. */
export interface UnscoredRaceNote {
  fleetId: string;
  fleetName: string;
  raceLabel: string;
  option?: string;
  startTime?: string;
}

/** One page of a series, as the page-state request reports it. */
export interface PublishPageStatus {
  fleetName: string;
  subSeriesName?: string;
  isDefault?: boolean;
  isPrizes?: boolean;
  isEntryList?: boolean;
  isSchedule?: boolean;
  isAuxiliary?: boolean;
  isNamedPage?: boolean;
  /** The live page's URL; for a page not yet live in a published series,
   *  where a publish would put it. Null before the first publish, when the
   *  Season and Folder have yet to say where pages go. */
  url: string | null;
  state: PublishedPageState;
  /** A page not published because the scorer left it out: unticked at the
   *  last publish, or unpublished since. Absent on one added since. */
  leftOut?: boolean;
  /** The races holding the page: a publish of it is refused until they are
   *  scored, or the scorer says to publish without them. */
  held: UnscoredRaceNote[];
}

/** A page of a publish, as the FTP outcome reports it: which page, and the
 *  remote path it was bound for. */
export interface FtpPageOutcome {
  fleetName: string;
  subSeriesName?: string;
  path: string;
}

/**
 * What a publish put on a club's own web server. The pages upload one at a
 * time and the run stops at the first that fails even after retrying — the
 * rest would almost certainly fail the same way — so the answer is the pages
 * that went, the one that didn't, and those never tried.
 */
export interface FtpPublishOutcome {
  /** The server the pages went to; null when the series has paths but no
   *  server resolves (none chosen among several, or the chosen one deleted). */
  host: string | null;
  uploaded: FtpPageOutcome[];
  failed: (FtpPageOutcome & { error: string }) | null;
  notAttempted: FtpPageOutcome[];
  /** Pages this publish built that have no FTP path, so stay off the club's
   *  site. */
  unmapped: { fleetName: string; subSeriesName?: string }[];
}

/** Whether a published series has something new to publish: `changes` when
 *  it has, `none` when every page is up to date, `unsure` when a page can't be
 *  compared. */
export type UnpublishedChanges = 'changes' | 'none' | 'unsure';

/** An answer to whether a series has something new to publish, kept with the
 *  publication so that it needn't be worked out again until the series is
 *  edited. */
export interface PublicationCheck {
  /** The series version it answers for. */
  version: number;
  /** The publication's content hash when it was checked: with any other, the
   *  answer is about pages that have since been replaced. */
  contentHash: string;
  result: UnpublishedChanges;
}

/** Every page of a series and where it stands, and what that was worked out
 *  from. An edit saved while it was being worked out may show in it, but the
 *  version is always one the answer covers in full. */
export interface PageStates {
  /** The series version the pages were built from. */
  version: number;
  /** When the publication they were compared with was published; null when
   *  the series isn't published. */
  publishedAt: number | null;
  pages: PublishPageStatus[];
}

/**
 * The publish dialog's view of a series on open: the workspace's slug (for the
 * URL preview), the default slug to offer on first publish, and the current
 * publication if any.
 */
export interface PublicationStatus {
  workspaceSlug: string;
  suggestedSlug: string;          // kebab(series name) — default for first publish
  published: PublishResult | null;
  /** The workspace's seasons for the dialog's Season control (ADR-011):
   *  defined + derived, newest first; the series' own start-date season is
   *  always among them. */
  seasons: { label: string; current: boolean }[];
  /** The season the dialog defaults to: the series' start-date year, or the
   *  current year for an undated series. */
  suggestedSeason: string;
  /** The series' version, which moves with every edit, whoever made it. */
  seriesVersion: number;
  /** The last answer to whether there is something new to publish, and the
   *  series version it is for. Null when nobody has asked since the
   *  publication last changed. */
  checked: { version: number; result: UnpublishedChanges } | null;
}

/**
 * One row of the workspace "Published" management page (#164) — the authoring
 * mirror of the public `/p/{ws}` index, and the only surface that lists
 * orphaned snapshots (their series deleted). `id` is the unpublish handle.
 */
export interface PublishedListItem {
  id: string;                     // publication id — the unpublish path param
  slug: string;
  path: string;                   // its own pages' address below the workspace: the slug, or slug/folder when the slug is shared
  title: string;                  // live series name, or the slug for an orphan
  url: string;                    // public URL of that address: {APP_URL}/p/{ws}/{path}
  seriesId: string | null;        // authoring link target; null for an orphan
  orphaned: boolean;              // the series was deleted (the snapshot lives on)
  publishedAt: number;            // Unix ms of the last publish
  editsSincePublish: number;      // series edits since the snapshot (0 if orphaned)
  sharedWith: string[];           // titles of other publications at this path or below it
  fleetCount: number;             // published fleet pages under the slug's entry
  // Placement on the management page's sections (ListingPlacement) — this
  // publication's own series, unlike the public listing's per-slug
  // representative. All null-ish for an orphan.
  archived: boolean;
  categoryName: string | null;
  categoryOrder: number | null;
  seriesOrder: number | null;
  year: number | null;
}

export interface FtpServer {
  id: string;
  host: string;
  port: number;
  username: string;
  password: string;
  ftps: boolean;
  version?: number;  // server-side concurrency token (see Series.version)
}

/** How a logo is grouped in the flag locker (the per-workspace logo library).
 *  The same vocabulary the canonical tier will use (see
 *  docs/notes/canonical-logo-library.md §3); purely organisational here. */
export type LogoClass =
  | 'governing-body'
  | 'sailing-club'
  | 'class-assoc'
  | 'sponsor'
  | 'venue';

/** A logo in a workspace's flag locker. Metadata only — the asset bytes are
 *  served from `/api/v1/logos/{id}/raw` (and, in a later phase, a public
 *  indirection URL the renderer links to). */
export interface Logo {
  id: string;
  displayName: string;
  logoClass: LogoClass;
  contentType: string;
  byteSize: number;
  sha256: string;
  sourceUrl: string;  // '' if unset, mirroring Series.venueUrl/eventUrl
}

/** A workspace's default venue/event logo URLs. A newly-created series inherits
 *  these into its empty burgee slots (copy-at-creation). Stored as URLs (like a
 *  series slot), so a default can be a workspace logo, a built-in canonical
 *  logo, or any URL. '' = no default. */
export interface LogoDefaults {
  venueLogoUrl: string;
  eventLogoUrl: string;
}

export interface Standing {
  rank: number;
  competitor: Competitor;
  racePoints: number[];                  // points per race, in race order, after any Race.pointsMultiplier — the scores that sum to totalPoints
  raceRanks: (number | null)[];          // within-fleet finish rank per race (1/2/3… for clean finishers); null for coded/penalty/redress/excluded/not-yet-sailed
  raceCodes: (ResultCode | null)[];      // result code per race (null = normal finish)
  racePenaltyCodes: (PenaltyCode | null)[];        // additive penalty per race (null = no penalty)
  racePenaltyOverrides: (number | null)[];          // override value per race (SCP % or pts, DPI pts; null = no override / no penalty)
  // true in a slot whose SCP override is stated in points, not a percentage
  // (`Finish.penaltyInPoints`). Optional, like the labels below.
  racePenaltyInPoints?: boolean[];
  // Scorer's label for a DPI per race (null in a slot with none, or a
  // non-DPI penalty). Optional: sparse, and a Standing built outside the
  // engine has nothing to say about labels.
  racePenaltyLabels?: (string | null)[];
  totalPoints: number;
  netPoints: number;                     // totalPoints minus discarded points
  raceDiscards: boolean[];               // true = this race is discarded from series total
  raceNonDiscardable: boolean[];         // true = this code cannot be excluded by discard rules (DNE)
  raceRedressFlags: boolean[];           // true = this race score was calculated via RDG (A9 average)
  raceExcluded: boolean[];               // true = nobody finished this race; it scores 0 and does not count toward discards
  // true = this race is excluded because it isn't scored yet: its start is
  // missing the course the fleet's ORC option corrects over. A subset of
  // raceExcluded — the standings treat the two alike, but the page says which
  // it is, and only this one is something the scorer can go and fix. Sparse:
  // absent when no race in the fleet is waiting on a course.
  raceNotScored?: boolean[];
  // true = the boat was not in this fleet for this race (`Race.fleetChanges`):
  // a two-handed boat sailing the race crewed. It scores the race as not
  // sailed in the fleet — DNC points, shown as a dash rather than a code.
  // Sparse: absent when the boat was in the fleet for every race.
  raceNotInFleet?: boolean[];
}

export type ScoringRejectionReason =
  | 'no_rating'
  | 'no_starting_tcf'
  // A multi-fleet boat has per-fleet stated redress points but none set for
  // this fleet — scored as the A9(a) average until the scorer enters one.
  | 'rdg_missing_fleet_points'
  // A multi-fleet boat has per-fleet DPI (or SCP) points but none set for
  // this fleet — no penalty applied until the scorer enters one.
  | 'dpi_missing_fleet_points'
  // A finish recorded at or before the boat's start gun — a mistyped time.
  // Scored as a finish with no time (DNF) until the scorer corrects it, and
  // left out of a progressive fleet's race aggregates.
  | 'finish_before_start';

export interface ScoringRejection {
  competitorId: string;
  reason: ScoringRejectionReason;
  /** The race the rejection is about, for a reason that concerns one race
   *  rather than the whole series. */
  raceId?: string;
}

/** Why a race isn't scored the way its fleet's rating system says it should
 *  be. Unlike a ScoringRejection this is about the race, not a boat in it. */
export type RaceScoringGapReason =
  // An ORC race resolved to an option that corrects over a course the start
  // doesn't carry: a constructed course's legs, or the distance a
  // time-on-distance or model-course race needs. Nobody in the race is
  // scored.
  | 'orc_course_missing'
  // A handicap fleet that appears in none of the race's starts. A start with
  // no gun yet is a fleet waiting for its time; a fleet in no start at all was
  // never put in the race, so there is no elapsed time to correct and the race
  // falls back to finishing order under the handicap fleet's name.
  | 'fleet_not_in_start'
  /** The race has starts and none is this fleet's, so the fleet is not in the
   *  race: it scores nothing there and takes no DNCs for it. */
  | 'fleet_not_in_race'
  /** Boats in the fleet sailed different numbers of laps, but the fleet is
   *  ranked on finishing order or corrected over the course distance, so
   *  there is no elapsed time the lap counts could scale. They are ignored. */
  | 'laps_not_applied';

export interface RaceScoringGap {
  raceId: string;
  fleetId: string;
  reason: RaceScoringGapReason;
  /** The ORC scoring option the race resolved to. */
  option?: string;
}

/**
 * Activity log entry (#153). The shape returned by the `/api/v1/activity`
 * endpoints and rendered by the Activity tab + series-list recency strips.
 * Defined here so the server query (`lib/activity-log.ts`) and the client
 * mirror (`lib/api-repository.ts`) share one definition.
 */
/**
 * An app the user has let act for them (ADR-016), as their account page's
 * Connected apps card lists it: one per workspace an outside app was granted,
 * or the CLI, which reaches every workspace (`workspaceId` null).
 */
export interface ConnectedApp {
  clientId: string;
  name: string;
  uri: string | null;
  firstParty: boolean;
  workspaceId: string | null;
  workspaceName: string | null;
  scopes: string[];
  /** ISO-8601: when the grant was first given. */
  connectedAt: string;
}

export interface ActivityEntry {
  id: string;
  seriesId: string | null;
  action: string;
  summary: string;
  /** Coalesced occurrence count; 1 for ordinary entries. */
  count: number;
  /** ISO-8601 timestamp of the (most recent) occurrence. */
  createdAt: string;
  /** The outside app the actor made the change through (ADR-016). */
  via?: { clientId: string; name: string };
  actor: { id: string; email?: string; displayName?: string } | null;
  /** The revision whose snapshot covers this change (#354), or null when no
   *  revision captured it — a workspace-organisation action that stores no
   *  recoverable state, or a change that predates the attribution column. */
  revisionId: string | null;
}

/** A single revision in a series' history (#166). Metadata only — the full
 *  point-in-time snapshot blob is fetched separately when viewing or reverting. */
export interface RevisionEntry {
  id: string;
  seriesId: string;
  /** `auto` = session-coalesced autosave; `named` = pinned checkpoint;
   *  `revert` = a restore of an earlier revision; `publish` / `saved` =
   *  milestones captured when results are published or saved to a file. */
  kind: 'auto' | 'named' | 'revert' | 'publish' | 'saved';
  /** User-supplied name for a `named` checkpoint; null otherwise. */
  label: string | null;
  /** Short human description of what the revision captured, if any. */
  summary: string | null;
  /** ISO-8601 timestamp of the revision (end of its editing session). */
  createdAt: string;
  actor: { id: string; email?: string; displayName?: string } | null;
  /** Whether the snapshot blob is still stored. Old auto revisions are thinned
   *  (#166) — the row stays for the timeline/audit but can no longer be restored. */
  hasSnapshot: boolean;
}

/** A soft-deleted series in the workspace Trash ("Recover a deleted series").
 *  Metadata only — the whole-series snapshot blob stays server-side and is
 *  decoded only when the entry is recovered. */
export interface DeletedSeriesEntry {
  /** The tombstone id (what recover / permanent-delete address). */
  id: string;
  /** The original series id, preserved so recovery restores it unchanged. */
  seriesId: string;
  name: string;
  /** ISO-8601 timestamp of the deletion. */
  deletedAt: string;
  actor: { id: string; email?: string; displayName?: string } | null;
  /** The series had a live published results page when deleted — left orphaned
   *  (still online, disconnected), so the Trash view notes it. */
  hadPublication: boolean;
}

/**
 * Read-only "who last touched this record" stamp (#153), derived from the
 * row's server-managed `updated_at` / `updated_by`. Surfaced in the competitor
 * edit dialog. Isolated from the resource DTOs on purpose: it's server
 * metadata, not user-authored content, so it never enters file/CSV/JSON
 * round-trips.
 */
export interface AuditStamp {
  updatedAt: string | null;
  actor: { id: string; email?: string; displayName?: string } | null;
}

/**
 * Self-service org-creation request (#153). The shape returned by the
 * `/api/v1/org-requests` endpoints and shown on the account page.
 */
export interface OrgRequest {
  id: string;
  requestedName: string;
  note: string | null;
  status: 'pending' | 'fulfilled' | 'declined';
  createdAt: string;
}
