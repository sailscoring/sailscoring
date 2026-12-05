import type { Competitor, CustomField, ResultsColumn, FinishTrackData, ResultCode, PenaltyCode, CompetitorFieldKey, MultiPersonFieldKey, OrcCertData, OrcCourseLeg, OrcRaceCalc, OrcScoringOptionCatalog, PrimaryPersonLabel, RaceConditions, RaceDiscardPolicy, RaceOfficial, RaceStartCourse, SeriesSponsor, SubdivisionAxis } from './types';
import type { HighPointScoring } from './high-point';
import { buildOrcMix, type OrcMix } from './orc-mix';
import type { ScoringCodeNote } from './scoring-codes-text';
import { penaltyAmountText } from './scoring-codes';
import { formatRatingValue } from './competitor-ratings';
import { orcOptionName } from './orc-certificate';
import type { PcsAllowances } from './orc-pcs';
import { renderCourseSvg, type CourseBackground } from '@sailscoring/course-cards';
import { courseVariation, type Variation } from './bearings';
import { drawnRaceStartCourse, startCoursePositions } from './course-geometry';
import type { NationalFlag } from './nationality/types';
import { elapsedSecondsOf, timingPrecisionOf, type TimedFinish } from './elapsed-time';
import { parseHmsToSeconds } from './time-parse';
import { publishedCell } from './track-data';
import { hasConditions } from './race-conditions';
import { hasOfficials } from './race-officials';
import { compareSailNumbers } from './sail-number-sort';
import { ratingFieldTcf, roundCorrectedSecs, staticRatingField } from './scoring';

// ---- The results page's view model ----
//
// What a published results page shows, worked out from the scoring output:
// the data the renderer in results-renderer.ts turns into HTML, and the
// published read API (lib/public-api/published-view.ts) serves as JSON.

export interface SeriesResultsData {
  series: {
    name: string;
    venue: string;
    startDate?: string;
    endDate?: string;
    venuePosition?: { lat: number; lng: number };
  };
  /** When set, adds a fleet heading to the page title and above the summary table. */
  fleetName?: string;
  leftLogoUrl?: string;
  rightLogoUrl?: string;
  /** Website the left (venue) header logo / footer link points to. */
  leftUrl?: string;
  /** Website the right (event) header logo / footer link points to. */
  rightUrl?: string;
  /** The series' sponsors and trophy donors, named under the header. */
  sponsors?: SeriesSponsor[];
  /** If set, renders "Results are provisional as of HH:MM on Month D, YYYY" */
  generatedAt?: Date;
  /** Results marked final: the stamp reads "Results are final …" instead of
   *  the provisional-as-of line. */
  resultsFinal?: boolean;
  /** When the results were marked final; dates the final stamp. */
  finalisedAt?: Date;
  /** Which optional competitor fields the scorer has enabled for this series.
   *  Drives column visibility in the summary and race tables. The Boat column
   *  is shown iff this list contains 'boatName'; the helm cell includes the
   *  crew name iff this list contains 'crewName'. */
  enabledCompetitorFields: CompetitorFieldKey[];
  /** Label for the primary person slot (`Competitor.name`). Drives the
   *  summary and race table column heading that corresponds to the primary
   *  name. Defaults to "Competitor" if not set (matching v1 files). */
  primaryPersonLabel?: PrimaryPersonLabel;
  /** Person fields the series has opened to multiple names (#316). Their
   *  column headers read plural, so a reader meeting two names stacked in a
   *  cell isn't left wondering. Absent/empty = all single. */
  multiPersonFields?: MultiPersonFieldKey[];
  /** Named subdivision axes, e.g. a "Division" and an "Age category"
   *  axis. Each becomes a prize-giving column (one per axis) in the summary and
   *  race tables, headed by its label, suppressed when no competitor has a value
   *  on it. Absent/empty = no subdivision columns. */
  subdivisionAxes?: SubdivisionAxis[];
  /** The series' custom fields; under automatic columns each becomes a
   *  column, suppressed when no competitor has a value. */
  customFields?: CustomField[];
  /** The series' own results columns; absent = automatic columns. */
  resultsColumns?: ResultsColumn[];
  /** Races in series order */
  races: RaceData[];
  /** Standings sorted by rank ascending */
  standings: StandingRowData[];
  /** The series' scoring codes that differ from the RRS — its own codes and
   *  the built-ins it scores differently — each stated in full. The page
   *  lists those it uses under the results. Absent on a series scoring the
   *  RRS codes, and on a split-fleet championship, whose Scoring notes page
   *  lists them once. */
  scoringCodeNotes?: ScoringCodeNote[];
  /** High point: how the series scored points, stated under the results so a
   *  reader knows the highest total wins. Absent for low point. */
  pointsNote?: string;
  /** How many of this fleet's races count, in the Standings tab's words and
   *  over the races the fleet sailed ("Best 5 of 18 count.", "2 discards.",
   *  "No discards."). Absent before the fleet has sailed a race. */
  discardsCaption?: string;
  /** A sub-series with its own discard rule states it under the results,
   *  since it differs from the series' ("This sub-series counts each boat's
   *  best 3 races."). Absent when the page takes the series' rule. */
  discardsNote?: string;
  /** High point: how the series scored, for the published-results API. */
  highPoint?: HighPointScoring;
  /** Full import URL. Embedded payload (`/import#data=<base64url>`) for
   *  standalone artifacts; a reference (`/import?from=/p/...`) on published
   *  pages, whose data lives in the publication's data file (ADR-012). When
   *  set, adds an "Open in Sail Scoring" link to the footer. */
  openInAppUrl?: string;
  /** Absolute URL of the publication's `.sailscoring.json` data file
   *  (ADR-012). When set, the footer links it beside "Open in Sail Scoring"
   *  and the head declares it as the page's `alternate` JSON — the
   *  machine-discoverable route to the data. Published pages only. */
  dataFileUrl?: string;
  /** Series-index URL (`/p/{ws}/{slug}`) of the publication this page belongs to.
   *  Set only on the in-app publish path, where the page lives under a known
   *  slug; when set, a `← {series name}` breadcrumb links up to that listing.
   *  Left unset for standalone HTML downloads, FTP uploads, and previews, whose
   *  output has no `/p/` parent to point at. */
  seriesIndexUrl?: string;
  /** Progressive scoring system for the rendered fleet, if any. Drives the
   *  seed-rating column header label ("NHC1" / "ECHO") and is paired with
   *  `showPerRaceRatings` to decide whether the summary surfaces per-race
   *  applied ratings. Unset for static or non-handicap fleets. */
  progressiveScoringSystem?: 'nhc' | 'echo';
  /** Heads the standings' Rating column — each boat's own rating in a
   *  fixed-handicap fleet ("TCC", "PY", "HPH", "APH ToT"). Set only when
   *  the series shows the column. */
  standingsRatingLabel?: string;
  /** When true and `progressiveScoringSystem` is set, the summary table
   *  gains a seed-rating column and prints the applied rating in small text
   *  beneath each score from R2 onwards. R1 is suppressed since the seed
   *  column carries it. */
  showPerRaceRatings?: boolean;
  /** Optional flag payload, keyed by canonical 3-letter code. When set,
   *  the renderer emits one `<defs><symbol id="flag-XXX">` per code at the
   *  top of `<body>` and references it via `<use>` in the Nat column. Codes
   *  not present here fall back to text-only. Kept opt-in so client bundles
   *  that pull `results-renderer` don't drag in the flag dataset — the
   *  export flow imports `lib/nationality/flags` dynamically and slices it
   *  down to the codes actually referenced. */
  flagSvgByCode?: Readonly<Record<string, NationalFlag>>;
  /** The event's standing race management team (#339). Set by the caller only
   *  when the series has opted into publishing officials. */
  officials?: RaceOfficial[];
  /** The scorer's note on every page of the publication, and the one on this
   *  page (#511) — see `DocumentChrome`. */
  seriesNote?: string;
  pageNote?: string;
  /** Where the IRC ratings on this page came from — the listing and the date
   *  it was published (#615). A reader asking why a boat is rated as it is
   *  can then go and look, which until now meant writing to the scorer, who
   *  had no record either. */
  ircRatingSource?: { source: string; updatedAt?: string };
}

export interface RaceData {
  /** The race's number on this page, which is the fleet's own count: a fleet
   *  that sat races out numbers the ones it sailed 1..n. */
  raceNumber: number;
  /** Which race this is across the fleets of a page, and where it falls in
   *  the series — what lines fleets that number it differently up under one
   *  race-grid column. Absent, the race number stands in for both. */
  raceId?: string;
  order?: number;
  date: string; // ISO date string
  name?: string | null; // optional race label, shown in the section heading + column tooltip
  label: string; // column header, e.g. "R1" or "R3 Jul 23"
  anchorId: string; // in-page anchor, e.g. "r1"
  /** Per-race scoring options (#342). The summary table marks the column
   *  ("R4 ×2 *") and names it in a legend beneath; the race's own section
   *  states it in words. Absent on an ordinary race. */
  discardPolicy?: RaceDiscardPolicy;
  pointsMultiplier?: number;
  /** High point: the fleet size and weight the race's points were scored
   *  from, stated above its table — "High point · 11 boats in the race ·
   *  weight 1.2". The table's points are then the weighted scores. */
  highPointCaption?: string;
  /** What the race was sailed in, and the course used (#338). Stated in words
   *  above the race table. */
  conditions?: RaceConditions;
  /** Who ran this race (#339). Set only when the series has opted into
   *  publishing officials. */
  officials?: RaceOfficial[];
  startTime?: string; // "HH:MM:SS" gun time for this fleet (handicap fleets only)
  /** The course length this fleet sailed, in nautical miles: its start's
   *  distance, or for an ORC race the distance it was corrected over. The
   *  Speed column divides it by each boat's elapsed time. */
  distanceNm?: number;
  results: RaceResultData[];
  /** True when the fleet uses NHC scoring. Drives the "TCF" rating column
   *  label (vs. "TCC") and, when nhcHeader is also set, the explainability
   *  columns that hide under the viewer toggle. Decoupled from nhcHeader so
   *  the base rating/finish/elapsed/corrected columns still render when the
   *  scorer has opted out of publishing rating calculations. */
  isNhc?: boolean;
  /** True when the fleet uses ECHO scoring. Drives the "Starting H" rating
   *  column label and, when echoHeader is also set, the IS-notation
   *  explainability columns (1/T_E, PI, Adjustment, New H) hidden under
   *  the ECHO viewer toggle. */
  isEcho?: boolean;
  /** What the rating column is headed, when the fallback below doesn't say
   *  it: a fixed-TCF fleet is scored on the number the club names ("HPH"), a
   *  PY fleet on its Portsmouth Numbers ("PY"). */
  ratingColumnLabel?: string;
  /** True for an ORC race scored time-on-distance (the option resolves per
   *  race): the rating column holds allowances in s/NM (labelled "ToD",
   *  printed to 1 dp) and corrected times come from the engine rather than
   *  an ET × TCF recompute. Also set for PCS races — their applied rating
   *  is a ToD at the scoring wind. */
  isOrcTod?: boolean;
  /** True for an ORC race whose rating is a time-on-time multiplier computed
   *  over the course rather than read off the certificate: the column is
   *  headed "ToT" and printed to the four decimals the method publishes. */
  isOrcTot?: boolean;
  /** True for an ORC race scored by performance curves: adds the implied
   *  wind column so competitors can check the scoring wind derivation. Not
   *  set where the wind was recorded rather than derived — there is no
   *  implied wind to show. */
  isOrcPcs?: boolean;
  /** ORC fleet-race header: the option the race was scored on and the
   *  correction ingredients — and, for PCS, the scoring wind with its
   *  source and the course record. Always rendered when present: the audit
   *  trail is the point. */
  orcHeader?: OrcHeaderData;
  /** NHC fleet-race-level aggregates. When set, renders the rating-calculation
   *  fleet header line above the race table and extra explainability columns
   *  (CT ratio, Fair TCF, Adjustment, New TCF) under the viewer toggle. */
  nhcHeader?: NhcHeaderData;
  /** ECHO fleet-race-level aggregates. When set, renders the IS-notation
   *  fleet header line (α · Finishers · ΣH_S · Σ(1/T_E)) above the race
   *  table and the ECHO explainability columns (1/T_E, PI, Adjustment,
   *  New H) under the ECHO viewer toggle. */
  echoHeader?: EchoHeaderData;
}

export interface OrcHeaderData {
  /** The scoring option the race resolved to — names the certificate
   *  rating field on a single-number or band-scored race. */
  option?: string;
  /** What to call it: the name the certificate itself uses, where the
   *  series' catalog has one. Falls back to the field name (#602). */
  optionLabel?: string;
  /** ToD/PCS: the scratch boat's allowance (s/NM) the fleet corrected
   *  against. Absent on a ToT band race, which has no correction header
   *  beyond the field name. */
  scratchTod?: number;
  distanceNm?: number;
  /** PCS: the wind corrected times were computed at. */
  scoringWind?: number;
  /** PCS: the scoring wind was set by the race committee (rule 402.12). */
  scoringWindOverridden?: boolean;
  /** The wind was recorded on the legs, not derived from the finish times. */
  windRecorded?: boolean;
  /** The computed allowance was applied time-on-time — which changes what
   *  the mix grid's note says the weights add up to. */
  appliedAsTot?: boolean;
  /** PCS: 'WL' | 'CR' | 'OC' | 'CC'. */
  courseModel?: string;
  /** Constructed-course legs, published as the course record. */
  legs?: OrcCourseLeg[];
  /** The variation the legs' bearings and winds are shown in magnetic at:
   *  where the course is (its anchor, else the venue) on the race's day.
   *  Absent where neither is known, and the legs print in true. */
  legsVariation?: Variation;
  /** The legs, and the drawing, are in magnetic as the course was imported:
   *  there was nowhere to read the variation at, so they print in °M with
   *  no true beside them, and the drawing has magnetic north up. */
  legsMagnetic?: boolean;
  /** The course drawn: the legs scored, walked from where the first starts
   *  where the course says — one inert SVG element, nothing fetched. A
   *  competitor checking their track sees the picture the scorer checked. */
  courseSvg?: string;
  /** The club's chart `courseSvg` is drawn on, which the drawing refers to
   *  by symbol id rather than embedding: the page carries each chart once
   *  however many races are drawn on it (see `renderCourseChartDefs`). */
  courseChart?: { id: string; background: CourseBackground };
  /** The drawing is walked from where the first leg starts, the one
   *  position the course recorded: on the water, but every point after the
   *  first is only where the legs lead. Without it the drawing carries no
   *  position at all: shape and direction are the committee's, and where it
   *  sits on the water is not recorded. Captioned either way. */
  courseSvgAnchored?: boolean;
  /** Which cells of the certificate's allowance matrix this race's rating
   *  was mixed from, and whose certificate the mix was read off. Present
   *  only for the models the mix is defined over (see lib/orc-mix.ts). */
  mix?: OrcMix;
  mixBoat?: string;
}

export interface NhcHeaderData {
  finisherCount: number;
  ctAvgSecs: number;
  meanTcf: number;
  /** Fleet-wide P50 = mean(L) / mean(O). */
  p50: number;
  /** Non-extreme W51 = mean(L_non-ext) / mean(O_non-ext); null when the
   *  recompute didn't run (no non-extreme subset, or strategy disabled). */
  w51: number | null;
  /** μ(S) — fleet mean of comparative scores S = Q/L. */
  sMean: number;
  /** σ(S) — population standard deviation of S. */
  sStdev: number;
  /** Upper extreme threshold: sMean + sdOver·sStdev. */
  sHi: number;
  /** Lower extreme threshold: sMean − sdUnder·sStdev. */
  sLo: number;
  /** Count of boats classified as extreme this race. */
  extremeCount: number;
  /** Z51 = ΣL / ΣZ over finishers — fleet-sum realignment factor. */
  realignmentFactor: number;
  /** True when finisherCount < MinFin (3 by default); no rating update. */
  updateSuppressed: boolean;
  /** The profile's MinFin this race was gated on — the fleet's, which need
   *  not be the default, so the suppression note can state it. Absent on an
   *  export written before the threshold was recorded. */
  minFinishers?: number;
}

export interface EchoHeaderData {
  alpha: number;
  finisherCount: number;
  /** ΣH_S — sum of starting handicaps across finishers (Irish Sailing 2022 guide). */
  sumH: number;
  /** Σ(1/T_E) — sum of reciprocals of elapsed times across finishers. */
  sumReciprocalEt: number;
  /** True when the IS guide's ≤2-finisher gate fired (no rating update). */
  updateSuppressed: boolean;
  /** The threshold this race was gated on, for the suppression note. Absent
   *  on an export written before it was recorded. */
  minFinishers?: number;
}

/** The competitor's own fields a results page can print, as the competitor
 *  stores them: what the page is assembled from. A caller with nothing to say
 *  about clubs, gender or age may leave them out. */
export type ResultsCompetitor = Pick<
  Competitor,
  | 'sailNumber' | 'bowNumber' | 'entryNumber' | 'tallyNumber' | 'boatName' | 'boatClass'
  | 'names' | 'owners' | 'helms' | 'crewNames' | 'nationality' | 'worldSailingId'
  | 'subdivisions' | 'customFields'
> & Partial<Pick<Competitor, 'clubs' | 'gender' | 'age'>>;

/** What a results page reads off a boat's ratings: its static ratings, and
 *  the numbers of the certificates they came from. */
export type ResultsCompetitorRatings = Pick<
  Competitor,
  'ircTcc' | 'vprsTcc' | 'fixedTcf' | 'pyNumber' | 'ytcNumber' | 'orcCert'
> & {
  ircCert?: { certNumber?: string };
  ircSecondaryCert?: { certNumber?: string };
};

/** The competitor a row of a standings or race table is: the competitor's
 *  fields, with its people under the columns they print in. */
export interface ResultsRowCompetitor extends Pick<
  Competitor,
  | 'sailNumber' | 'bowNumber' | 'entryNumber' | 'tallyNumber' | 'boatName' | 'boatClass'
  | 'crewNames' | 'nationality' | 'worldSailingId' | 'subdivisions' | 'customFields'
> {
  /** The competitor this row is. Never rendered: the published results API
   *  derives each competitor's public id from it. */
  competitorId?: string;
  /** Primary person(s) — labelled per `SeriesResultsData.primaryPersonLabel`. */
  helm: string[];
  /** Owner(s) when recorded separately from the primary (helm-primary series). */
  owner?: string[];
  /** Helm(s) when recorded separately from the primary (owner-primary series). */
  helmRole?: string[];
  /** The clubs the entry is affiliated to, primary first; all of them are
   *  published, stacked as a role column's people are. */
  clubs?: string[];
  /** Competitor gender, rendered as the raw "M"/"F" code. */
  gender?: 'M' | 'F' | '';
  /** Competitor age in years. */
  age?: number;
}

export interface RaceResultData extends ResultsRowCompetitor {
  place: number | null;   // internal sort key for display order; null for coded finishes
  rank: number | null;    // within-fleet finish rank; null for coded finishes
  points: number;
  resultCode: ResultCode | null;
  penaltyCode: PenaltyCode | null;
  penaltyOverride: number | null;
  /** SCP only: the override is stated points, not a percentage of DNF. */
  penaltyInPoints?: boolean;
  /** DPI only: the scorer's own name for the penalty (#424). */
  penaltyLabel?: string;
  // Handicap fields — only set for IRC/PY fleets
  tcc?: number;              // Time Correction Factor (TCC for IRC, 1000/PY for PY or 1000/YTC for YTC, the club's number for a fixed TCF)
  /** PY and YTC only: the yardstick number the row was corrected on,
   *  override-aware (`tcc` is 1000 ÷ this). The rating column prints it rather
   *  than the decimal: a sailor knows their boat by its PY or YTC number, and
   *  1000/n to three places is IRC's presentation, not the yardstick's. */
  yardstickNumber?: number;
  tccOverride?: boolean;     // true when tcc is a per-race override (mid-series rating change)
  /** IRC only: which of the boat's certificates the race scored on — P, its
   *  primary, or S, the secondary it declared for the race. Absent for a
   *  typed per-race number, which is neither. */
  certificate?: 'P' | 'S';
  /** IRC only: the certificate the boat's TCC was read off (#615). Carried on
   *  the rating cell so a reader asking where a rating came from can answer
   *  it from the page — the question that, unanswerable, is how a boat spent
   *  a season on another boat's rating. */
  ircCertNumber?: string;
  impliedWind?: number;      // ORC PCS: the boat's implied wind (kt)
  finishTime?: string;       // "HH:MM:SS"; set for any fleet whose times this page may publish
  /** The elapsed time to display, fractional part kept: what the finish sheet
   *  or the device wrote down, or the difference from the gun where the sheet
   *  recorded times of day. Distinct from `elapsedTimeSecs`, which is the ET
   *  the engine scored from. */
  elapsedSecs?: number;
  /** The elapsed time the race was scored from, in the unit it was timed in:
   *  whole seconds off a clock or a stopwatch, a fraction where a device
   *  recorded one. */
  elapsedTimeSecs?: number;
  correctedTimeSecs?: number; // elapsedTimeSecs × tcc, rounded half-up to the same unit
  /** Mixed laps: a boat on fewer laps than the most has its elapsed time
   *  scaled up to the full course before it is corrected; this is that
   *  scaled time. Absent where the boat sailed the full course, whose
   *  full-course time is its elapsed time. */
  courseElapsedTimeSecs?: number;
  /** Mixed laps: the laps this boat sailed, set on every finisher of a fleet
   *  whose boats sailed different numbers. A boat on fewer than the most was
   *  corrected on the full course, so its CT is not its ET × TCF. */
  laps?: number;
  /** RaceSense track data (published only on the series' opt-in). */
  trackData?: FinishTrackData;
  // NHC fields — only set for NHC fleets when explainability is enabled
  nhc?: NhcCellData;
  // ECHO fields — only set for ECHO fleets when explainability is enabled
  echo?: EchoCellData;
}

/** NHC per-finisher intermediates for the SWNHC2015 explainability columns.
 *  Set on every NHC competitor (including non-finishers — for non-finishers
 *  the cell renderer leaves intermediate columns blank and shows "unchanged"
 *  in the New TCF column). */
export interface NhcCellData {
  tcfApplied: number;
  newTcf: number;
  /** Q_i = O_i × P50 — fair TCF (4 dp). */
  fairTcf?: number;
  /** S_i = Q_i / tcfApplied — comparative score (4 dp). */
  compScore?: number;
  /** True iff S_i fell outside [sLo, sHi]. */
  isExtreme?: boolean;
  /** Direction of extreme classification; absent for non-extreme rows. */
  extremeDirection?: 'fast' | 'slow';
  /** Per-boat α actually used (one of alphaP/alphaN/alphaPX/alphaNX). */
  alphaApplied?: number;
  /** Z_i — blended pre-realignment value. New TCF = Z_i × Z51, rounded. */
  provisionalTcf?: number;
  /** Signed: newTcf − tcfApplied (post-realignment). */
  adjustment?: number;
  isFinisher: boolean;
}

/** ECHO per-finisher intermediates for the IS-notation explainability
 *  columns. Set on every ECHO competitor (including non-finishers — for
 *  non-finishers the cell renderer leaves intermediate columns blank and
 *  shows "unchanged" in the New H column). */
export interface EchoCellData {
  /** Starting handicap H entering this race (= rrat snapshot). */
  startingH: number;
  /** Handicap to apply in race N+1. */
  newH: number;
  /** 1/T_E in seconds⁻¹ — finishers only. Lets a verifier sum the column
   *  to recover Σ(1/T_E) shown in the fleet header. */
  reciprocalEt?: number;
  /** Performance Index = ΣH_S / (T_E_i × Σ(1/T_E)) — finishers only. */
  pi?: number;
  /** α × (PI − H), signed — finishers only. */
  adjustment?: number;
  isFinisher: boolean;
}

export interface StandingRowData extends ResultsRowCompetitor {
  rank: number;
  /** Initial rating for NHC/ECHO competitors (TCF or H). Rendered in the
   *  seed-rating column when the summary surfaces per-race ratings. */
  seedRating?: number;
  /** A fixed-handicap fleet's own rating for the boat, as the standings
   *  print it (`standingsRatingLabel` heads the column). */
  rating?: { value: number; display: string };
  raceScores: RaceScoreData[];
  totalPoints: number;
  netPoints: number;
}

export interface RaceScoreData {
  points: number;
  resultCode: ResultCode | null;
  penaltyCode: PenaltyCode | null;
  penaltyOverride: number | null;
  /** SCP only: the override is stated points, not a percentage of DNF. */
  penaltyInPoints?: boolean;
  /** DPI only: the scorer's own name for the penalty, shown instead of the
   *  code, with a legend beneath the table explaining it. */
  penaltyLabel?: string;
  isDiscard: boolean;
  isRedress: boolean;
  /** True when the race had no finishers and was excluded from scoring (issue #129). */
  isExcluded?: boolean;
  /** Narrows `isExcluded`: the race is out of the standings because it hasn't
   *  been scored yet — its start carries no course for the fleet's ORC option
   *  to correct over — rather than because nobody finished it. */
  isNotScored?: boolean;
  /** The boat was not in this fleet for the race — a two-handed boat that
   *  sailed it crewed. It scores the race as not sailed here, and the cell
   *  carries a dash where a code would be. */
  isNotInFleet?: boolean;
  podiumRank: 1 | 2 | 3 | null;
  /** Applied rating for this competitor in this race (NHC TCF / ECHO H).
   *  Surfaced beneath the score when the summary table is rendering per-race
   *  ratings; left undefined for R1 (the seed column carries it) and for
   *  non-progressive fleets. */
  appliedRating?: number;
}

// ---- Renderer ----

// ---- The entry list and schedule pages ----

/** One entry on the competitor list. Deliberately the competitor's own fields
 *  and nothing derived from racing — this page exists to be published before
 *  race one, when no result exists to derive anything from. */
export interface CompetitorListRow extends ResultsCompetitor {
  /** The competitor this row is. Never rendered: the published results API
   *  derives each competitor's public id from it. */
  competitorId?: string;
  /** Names of every fleet the boat is entered in, joined for display. Read
   *  only on an ungrouped page: a page tabled by class says it in the rating
   *  columns instead. */
  fleetNames: string[];
  /** One cell per rating column of the row's table, in the same order: the
   *  boat's rating, an empty string when it is entered in that fleet but
   *  holds no rating yet, and null when it is not entered in that fleet at
   *  all. The two absences are different things and read differently. */
  ratings?: (string | null)[];
}

/**
 * One table on the competitor list — a class, and the boats entered in it.
 *
 * A class scored under two systems at once has a fleet for each, so its table
 * carries a rating column per fleet: the boat is one row, and which fleets it
 * is in is said by which ratings it has. Where the whole list is one table —
 * a series whose fleets are nothing to do with each other, or none at all —
 * there is a single group with no heading and no rating columns, and the
 * Fleet column names the fleets instead.
 */
export interface CompetitorListGroup {
  /** Heading above the table. Absent on a page of one ungrouped table. */
  heading?: string;
  /** One column per fleet the class is scored under, in fleet order, headed
   *  by what distinguishes that fleet ("IRC", "HPH") or by what the number is
   *  called where nothing does ("TCF"). */
  ratingColumns: string[];
  rows: CompetitorListRow[];
}

/** One race on the Schedule page. */
export interface ScheduleRow {
  race: number;
  name: string | null;
  /** Local `YYYY-MM-DD`; null for a race the scorer never dated. */
  date: string | null;
  starts: Array<{ time: string | null; fleetNames: string[] }>;
  sailed: boolean;
  /** Where a sailed race's results are, relative to this page. */
  resultsHref?: string;
}

// ---- Text a results page prints ----

/** A race table's points cell as the page prints it ("4.0 DNF", "3.0
 *  SCP(20%)"), unescaped: the published results API's `display` for a race
 *  result. */
export function raceResultPointsText(
  r: Pick<RaceResultData, 'points' | 'resultCode' | 'penaltyCode' | 'penaltyOverride' | 'penaltyLabel' | 'penaltyInPoints'>,
): string {
  if (r.penaltyCode) {
    return `${formatPoints(r.points)} ${penaltyLabelText(r.penaltyCode, r.penaltyOverride, r.penaltyLabel, r.penaltyInPoints)}`;
  }
  if (r.resultCode === 'RDG') return `${formatPoints(r.points)} RDG`;
  return `${formatPoints(r.points)}${r.resultCode ? ` ${r.resultCode}` : ''}`;
}

/** The penalty as it reads in a score cell: `SCP(30%)`, `SCP(2pts)`,
 *  `DPI(2pts)`, or — when the scorer named a DPI — their name in place of the
 *  code, `TPO(2pts)`. The legend beneath the table says what a named one is
 *  (the renderer's penaltyLabelLegend). Plain text: the label is the scorer's own,
 *  so a caller writing HTML escapes the result, as the cell renderers do. */
export function penaltyLabelText(code: PenaltyCode, override: number | null, label?: string, inPoints?: boolean): string {
  const shown = code === 'DPI' && label?.trim() ? label.trim() : code;
  if (override === null) return shown;
  return `${shown}(${penaltyAmountText(code, override, inPoints)})`;
}

/** Format a score, total, or nett to one decimal place — the low-point
 *  convention used on published results ("1.0", "15.0 DNF", "22.5"). */
export function formatPoints(n: number): string {
  return n.toFixed(1);
}

/**
 * Time to win (Sailwave's BCE): how much less elapsed time a boat needed to
 * tie the winner on corrected time, `ET − CT_winner ÷ TCF`. A boat on fewer
 * laps than the most was corrected on its time scaled up to the full course,
 * so the time it needed is scaled back down to the laps it sailed. Truncated
 * to the second, as Sailwave prints it. Null for the winner, whose gap is
 * nothing, and for a boat out of the ranking.
 */
export function timeToWinSecs(
  r: Pick<RaceResultData, 'rank' | 'tcc' | 'elapsedTimeSecs' | 'courseElapsedTimeSecs' | 'correctedTimeSecs'>,
  winnerCtSecs: number,
): number | null {
  if (r.rank === null || r.tcc == null || r.tcc <= 0 || r.elapsedTimeSecs == null || r.correctedTimeSecs == null) return null;
  if (r.correctedTimeSecs <= winnerCtSecs) return null;
  const courseEt = r.courseElapsedTimeSecs ?? r.elapsedTimeSecs;
  if (courseEt <= 0) return null;
  const needed = (winnerCtSecs / r.tcc) * (r.elapsedTimeSecs / courseEt);
  // The epsilon keeps float noise just under a whole second from losing it.
  return Math.max(0, Math.floor(r.elapsedTimeSecs - needed + 1e-6));
}

/**
 * Rating to win (Sailwave's BCR): the rating that would have tied the winner
 * on this boat's elapsed time, `CT_winner ÷ ET`, over the full course for a
 * boat on fewer laps. The winner's is its own rating. Null for a boat out of
 * the ranking.
 */
export function ratingToWin(
  r: Pick<RaceResultData, 'rank' | 'tcc' | 'elapsedTimeSecs' | 'courseElapsedTimeSecs' | 'correctedTimeSecs'>,
  winnerCtSecs: number,
): number | null {
  if (r.rank === null || r.tcc == null || r.elapsedTimeSecs == null || r.correctedTimeSecs == null) return null;
  if (r.correctedTimeSecs <= winnerCtSecs) return r.tcc;
  const courseEt = r.courseElapsedTimeSecs ?? r.elapsedTimeSecs;
  return courseEt > 0 ? winnerCtSecs / courseEt : null;
}

/** Rating to win as the rating column prints the boat's rating: a PY or YTC
 *  fleet as the whole yardstick number (1000 ÷ the factor), anything else to
 *  the decimals its rating column uses. */
export function ratingToWinText(
  r: Pick<RaceResultData, 'rank' | 'tcc' | 'yardstickNumber' | 'elapsedTimeSecs' | 'courseElapsedTimeSecs' | 'correctedTimeSecs'>,
  winnerCtSecs: number,
  opts: { decimals: number },
): string {
  const factor = ratingToWin(r, winnerCtSecs);
  if (factor == null) return '';
  if (r.yardstickNumber != null) {
    return factor === r.tcc ? formatRatingValue(r.yardstickNumber, 'py') : String(Math.round(1000 / factor));
  }
  return factor.toFixed(opts.decimals);
}

/** Speed over the course in knots: the course length over the elapsed time.
 *  A boat on fewer laps sailed that share of the course, which comes to the
 *  course length over its time scaled up to the full course. */
export function speedKn(
  r: Pick<RaceResultData, 'elapsedTimeSecs' | 'courseElapsedTimeSecs'>,
  distanceNm: number | undefined,
): number | null {
  const et = r.courseElapsedTimeSecs ?? r.elapsedTimeSecs;
  return distanceNm != null && distanceNm > 0 && et != null && et > 0 ? distanceNm / (et / 3600) : null;
}

/** A boat's corrected time behind the winner, always as h:mm:ss — the gaps
 *  are mostly minutes, and "0:03:12" reads as a time where "3:12" might not.
 *  A fraction is kept to the millisecond, the finest unit a race is timed in,
 *  which also drops the float noise the subtraction leaves. */
export function formatTimeBehind(totalSeconds: number): string {
  const ms = Math.round(totalSeconds * 1000);
  const whole = Math.floor(ms / 1000);
  const frac = ms % 1000;
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const fracText = frac > 0 ? `.${String(frac).padStart(3, '0').replace(/0+$/, '')}` : '';
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${fracText}`;
}

/** A score cell's code: its result code, or for a race the boat sailed in
 *  another fleet, a dash in its place. */
export function cellCode(score: Pick<RaceScoreData, 'resultCode' | 'isNotInFleet'>): ResultCode | null {
  return score.isNotInFleet ? '—' : score.resultCode;
}

/** A not-in-fleet cell's tooltip, and the sentence under a table that has
 *  one. */
export const NOT_IN_FLEET_TITLE = 'Did not race in this fleet';
export const NOT_IN_FLEET_LEGEND =
  '— did not race in this fleet: the boat sailed the race, in another of its fleets, and scores it here as not sailed.';

/** A score cell's text as a results page prints it ("(4.0 DNF)", "RDG(3.5)"),
 *  unescaped: what the published results API serves as the cell's `display`,
 *  so an app shows exactly what the page shows. */
export function scoreDisplayText(
  points: number,
  resultCode: ResultCode | null,
  penaltyCode: PenaltyCode | null,
  penaltyOverride: number | null,
  isDiscard: boolean,
  isRedress: boolean,
  penaltyLabel?: string,
  penaltyInPoints?: boolean,
): string {
  let text: string;
  if (isRedress) {
    text = `RDG(${formatPoints(points)})`;
  } else if (resultCode) {
    text = `${formatPoints(points)} ${resultCode}`;
  } else if (penaltyCode) {
    text = `${formatPoints(points)} ${penaltyLabelText(penaltyCode, penaltyOverride, penaltyLabel, penaltyInPoints)}`;
  } else {
    text = formatPoints(points);
  }
  return isDiscard ? `(${text})` : text;
}

// ---- Assembling the view model ----

/** Anything not safe in an id or class name — anchor ids come from race
 *  labels, which a scorer writes. */
export function gridToken(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, '-');
}

/** Whose certificate the handicap mix is read off: the boat the fleet's
 *  corrected times were anchored to, meaning the one whose applied allowance
 *  is the scratch allowance. Float equality is no use on numbers that have
 *  been through a spline, so it's the closest match. A time-on-time race has
 *  no scratch boat to anchor to, so the fastest-rated boat stands in — the
 *  same boat, just not doing that job. */
function orcMixBoat(
  scores: Map<string, { orc?: OrcRaceCalc }>,
  competitorsById: Map<string, { sailNumber: string; boatName?: string; orcCert?: OrcCertData }>,
  scratchTod: number | undefined,
): { name: string; allowances: PcsAllowances } | undefined {
  const allowancesOf = (competitorId: string) => {
    const competitor = competitorsById.get(competitorId);
    const allowances = competitor?.orcCert?.record?.Allowances as PcsAllowances | undefined;
    return competitor && allowances
      ? { name: competitor.boatName || competitor.sailNumber, allowances }
      : undefined;
  };
  let bestId: string | undefined;
  if (scratchTod == null) {
    let lowest = Infinity;
    for (const [competitorId, score] of scores) {
      const tod = score.orc?.todApplied;
      if (tod == null || tod >= lowest) continue;
      lowest = tod;
      bestId = competitorId;
    }
    return bestId == null ? undefined : allowancesOf(bestId);
  }
  let bestGap = Infinity;
  for (const [competitorId, score] of scores) {
    const tod = score.orc?.todApplied;
    if (tod == null) continue;
    const gap = Math.abs(tod - scratchTod);
    if (gap < bestGap) {
      bestGap = gap;
      bestId = competitorId;
    }
  }
  if (bestId == null || bestGap > 0.05) return undefined;
  return allowancesOf(bestId);
}

/** The mix for a PCS race, when the course is one the weights are defined
 *  over. Time-on-distance and band races have no scoring wind and no course
 *  model at all; the coastal model has no published course definition to
 *  decompose. */
function orcMixFor(
  calc: OrcRaceCalc,
  legs: OrcCourseLeg[] | undefined,
  allowances: PcsAllowances | undefined,
): OrcMix | undefined {
  if (!allowances || calc.scoringWind == null) return undefined;
  const scoringWind = calc.scoringWind;
  if (calc.courseModel === 'WL' || calc.courseModel === 'CR') {
    return buildOrcMix({ allowances, model: calc.courseModel, scoringWind });
  }
  if (calc.courseModel === 'CC' && legs?.length) {
    return buildOrcMix({ allowances, model: 'CC', legs, scoringWind });
  }
  return undefined;
}

/**
 * Assemble SeriesResultsData from raw scoring outputs.
 * Call this from the standings page before passing to renderSeriesHtml().
 */
export function assembleSeriesResultsData(
  series: { name: string; venue: string; startDate?: string; endDate?: string; venueLogoUrl?: string; eventLogoUrl?: string; venueUrl?: string; eventUrl?: string; sponsors?: SeriesSponsor[]; venuePosition?: { lat: number; lng: number } },
  races: Array<{ id: string; raceNumber: number; order?: number; name?: string | null; date: string; discardPolicy?: RaceDiscardPolicy; pointsMultiplier?: number; conditions?: RaceConditions; officials?: RaceOfficial[] }>,
  standings: Array<{
    rank: number;
    competitor: { id: string } & ResultsCompetitor;
    racePoints: number[];
    raceCodes: (ResultCode | null)[];
    racePenaltyCodes?: (PenaltyCode | null)[];
    racePenaltyOverrides?: (number | null)[];
    racePenaltyLabels?: (string | null)[];
    racePenaltyInPoints?: boolean[];
    raceRedressFlags?: boolean[];
    totalPoints: number;
    netPoints: number;
    raceDiscards: boolean[];
    raceExcluded?: boolean[];
    raceNotScored?: boolean[];
    raceNotInFleet?: boolean[];
  }>,
  raceScoresByRaceId: Map<string, Map<string, { points: number; place: number | null; rank: number | null; resultCode: ResultCode | null; penaltyCode?: PenaltyCode | null; penaltyOverride?: number | null; penaltyInPoints?: boolean; penaltyLabel?: string; finishTime?: string | null; elapsedSecs?: number | null; trackData?: FinishTrackData | null; tcfApplied?: number | null; tccOverride?: boolean; certificate?: 'secondary'; newTcf?: number | null; elapsedTime?: number | null; courseElapsedTime?: number; laps?: number; correctedTime?: number | null; orc?: OrcRaceCalc; nhc?: { fairTcf: number; compScore: number; isExtreme: boolean; extremeDirection?: 'fast' | 'slow'; alphaApplied: number; provisionalTcf: number; adjustment: number }; echo?: { ctRatio: number; fairTcf: number; adjustment: number; alphaApplied: number } }>>,
  competitorsById: Map<string, ResultsCompetitor & ResultsCompetitorRatings>,
  enabledCompetitorFields: CompetitorFieldKey[],
  generatedAt: Date,
  fleetName?: string,
  options?: {
    /** Display label for the primary person slot. Defaults to "Competitor"
     *  in the renderer if omitted here (matching v1 file behaviour). */
    primaryPersonLabel?: PrimaryPersonLabel;
    /** Person fields opened to multiple names; their headers read plural. */
    multiPersonFields?: MultiPersonFieldKey[];
    /** Named subdivision axes; one prize-giving column each. */
    subdivisionAxes?: SubdivisionAxis[];
    /** The series' custom fields. */
    customFields?: CustomField[];
    /** The series' own results columns; absent = automatic columns. */
    resultsColumns?: ResultsColumn[];
    /** RaceStart records for all races — used to find the gun time for this fleet */
    raceStarts?: Array<{ raceId: string; fleetIds: string[]; startTime?: string; distanceNm?: number; courseLegs?: OrcCourseLeg[]; course?: RaceStartCourse }>;
    /** ID of the fleet being rendered */
    fleetId?: string;
    /** Scoring system of the fleet */
    scoringSystem?: 'scratch' | 'irc' | 'py' | 'nhc' | 'echo' | 'vprs' | 'orc' | 'tcf' | 'ytc';
    /** Heads the rating column in place of the system's own word — the club's
     *  name for a fixed TCF ("HPH"). */
    ratingColumnLabel?: string;
    /** When set (NHC fleets only), per-race aggregates that drive the
     *  rating-calculation fleet header line above each race table and the
     *  per-row explainability columns. Pass undefined to suppress the
     *  explainability columns even on NHC fleets (e.g. publishing toggle off). */
    nhcAggregatesByRaceId?: Map<string, NhcHeaderData>;
    /** When set (ECHO fleets only), per-race aggregates that drive the
     *  IS-notation fleet header line and ECHO explainability columns. Pass
     *  undefined to suppress the explainability columns even on ECHO fleets. */
    echoAggregatesByRaceId?: Map<string, EchoHeaderData>;
    /** When true and the fleet is NHC/ECHO, surface per-race applied ratings
     *  beneath each summary score (R2..N) and add a seed-rating column. */
    showPerRaceRatings?: boolean;
    /** Seed rating (initial NHC TCF / ECHO H) per competitor id; used to
     *  populate the seed-rating column in the summary table. */
    seedRatingByCompetitorId?: Map<string, number>;
    /** The standings' Rating column for a fixed-handicap fleet: its heading
     *  and each boat's rating. Omitted when the series hides the column. */
    standingsRating?: { label: string; byCompetitorId: Map<string, { value: number; display: string }> };
    /** Prefix for the per-race in-page anchors (`#r1` → `#{prefix}r1`). Set
     *  per section on combined pages, where several fleets' race tables share
     *  one document and bare race numbers would collide. */
    anchorPrefix?: string;
    /** Results marked final: the page stamp reads "Final results" instead of
     *  the provisional-as-of line, dated by `finalisedAt` when known. */
    resultsFinal?: boolean;
    finalisedAt?: Date;
    /** The event's standing race management team. Officials are published
     *  only when the series has opted in, and this is the one place that
     *  decision is applied: callers pass the teams when `publishOfficials` is
     *  set and omit them otherwise, so the renderer never has to know. */
    officials?: RaceOfficial[];
    /** Whether per-race teams reach the page, on the same opt-in. */
    publishOfficials?: boolean;
    /** Whether the series publishes RaceSense track data. Callers resolve the
     *  whole opt-in — the workspace feature and the series' publishTrackData —
     *  before setting this, so the renderer's columns can stay purely
     *  data-driven. It governs the metric columns and the times of the boats
     *  the device measured; a hand-recorded time publishes either way. See
     *  `publishedCell`. */
    showTrackData?: boolean;
    /** What ORC calls each of its rating fields (#602). Resolved here into the
     *  label a race's subheading prints, so the renderer never has to know
     *  about certificates. */
    orcScoringOptions?: OrcScoringOptionCatalog;
    /** The captured charts of the course-cards data sets this series'
     *  courses sit on, by set path. A drawn course whose set is here is drawn
     *  on the club's own water, the image embedded in the page; one whose set
     *  is not is drawn on plain ground. The caller loads them — the browser
     *  and the publish route read them from different places. */
    courseBackgrounds?: ReadonlyMap<string, CourseBackground>;
    /** The chart a course goes on where more than one covers it: the one the
     *  series' other courses sit on (`seriesChartSet`). */
    courseBackgroundSet?: string;
  },
): SeriesResultsData {
  const { raceStarts, fleetId, scoringSystem, ratingColumnLabel, nhcAggregatesByRaceId, echoAggregatesByRaceId, primaryPersonLabel, multiPersonFields, subdivisionAxes, customFields, resultsColumns, showPerRaceRatings, seedRatingByCompetitorId, standingsRating, anchorPrefix, resultsFinal, finalisedAt, officials, publishOfficials, showTrackData, orcScoringOptions } = options ?? {};
  const isHandicap = scoringSystem === 'irc' || scoringSystem === 'vprs' || scoringSystem === 'tcf' || scoringSystem === 'py' || scoringSystem === 'ytc' || scoringSystem === 'nhc' || scoringSystem === 'echo' || scoringSystem === 'orc';
  const isNhcExplain = scoringSystem === 'nhc' && nhcAggregatesByRaceId != null;
  const isEchoExplain = scoringSystem === 'echo' && echoAggregatesByRaceId != null;

  // Build a map of raceId → startTime for this fleet. Every fleet, not only
  // the handicap ones: a scratch fleet is scored on the order alone, but the
  // gun is still what turns its recorded times into elapsed times to publish.
  const startTimeByRaceId = new Map<string, string>();
  // And the course length the fleet's start records, for the Speed column.
  const distanceNmByRaceId = new Map<string, number>();
  if (raceStarts && fleetId) {
    for (const rs of raceStarts) {
      if (rs.raceId && rs.fleetIds.includes(fleetId) && rs.startTime) {
        startTimeByRaceId.set(rs.raceId, rs.startTime);
      }
      if (rs.raceId && rs.fleetIds.includes(fleetId) && rs.distanceNm != null && rs.distanceNm > 0) {
        distanceNmByRaceId.set(rs.raceId, rs.distanceNm);
      }
    }
  }

  const raceDataList: RaceData[] = races.map((race) => {
    const scoresForRace = raceScoresByRaceId.get(race.id) ?? new Map();
    const startTime = startTimeByRaceId.get(race.id);
    const startSecs = startTime ? parseHmsToSeconds(startTime) ?? NaN : null;
    // The unit this race was timed in, for the corrected times worked out
    // below rather than taken from the engine — read the same way the engine
    // reads it, off every row in the race.
    const precision = timingPrecisionOf(
      (scoresForRace as Map<string, TimedFinish>).values(),
    );
    // The ORC audit header: correction ingredients from any scored cell's
    // audit block, plus the constructed-course record off the covering start.
    let orcHeaderData: OrcHeaderData | undefined;
    if (scoringSystem === 'orc') {
      const firstOrc = [...(scoresForRace as Map<string, { orc?: OrcRaceCalc }>).values()].find((s) => s.orc)?.orc;
      if (firstOrc) {
        const coveringStart = fleetId
          ? raceStarts?.find((rs) => rs.raceId === race.id && rs.fleetIds.includes(fleetId))
          : undefined;
        // The mix is read off the scratch boat's certificate — the boat the
        // whole fleet's corrected times are anchored to, and the one the
        // scratch allowance in the header line above already refers to.
        const scratch = orcMixBoat(scoresForRace, competitorsById, firstOrc.scratchTod);
        const mix = orcMixFor(firstOrc, coveringStart?.courseLegs, scratch?.allowances);
        orcHeaderData = {
          ...(firstOrc.option
            ? {
                option: firstOrc.option,
                optionLabel: orcOptionName(firstOrc.option, orcScoringOptions),
              }
            : {}),
          ...(firstOrc.scratchTod != null ? { scratchTod: firstOrc.scratchTod } : {}),
          ...(firstOrc.distanceNm != null ? { distanceNm: firstOrc.distanceNm } : {}),
          ...(firstOrc.scoringWind != null ? { scoringWind: firstOrc.scoringWind } : {}),
          ...(firstOrc.scoringWindOverridden ? { scoringWindOverridden: true } : {}),
          ...(firstOrc.windRecorded ? { windRecorded: true } : {}),
          ...(firstOrc.totApplied != null ? { appliedAsTot: true } : {}),
          ...(firstOrc.courseModel ? { courseModel: firstOrc.courseModel } : {}),
          ...(firstOrc.courseModel === 'CC' && coveringStart?.courseLegs?.length
            ? (() => {
                if (coveringStart.course?.north === 'magnetic') return { legs: coveringStart.courseLegs, legsMagnetic: true };
                const v = courseVariation(startCoursePositions(coveringStart.course), series.venuePosition, race.date);
                return { legs: coveringStart.courseLegs, ...(v ? { legsVariation: v } : {}) };
              })()
            : {}),
          ...(firstOrc.courseModel === 'CC'
            ? (() => {
                // What was scored, drawn: the legs have no marks, but their
                // bearings and distances fix the shape and the direction
                // exactly.
                const drawn = drawnRaceStartCourse(coveringStart?.course, coveringStart?.courseLegs, options?.courseBackgroundSet);
                if (!drawn) return {};
                // The club's chart under the course, where an anchored
                // course leads onto one. Embedded by the renderer, never
                // linked: a published page fetches nothing. A drawing with no
                // position on the water has no chart to sit on.
                const set = drawn.set;
                const chart = set ? options?.courseBackgrounds?.get(set) : undefined;
                // Referred to by id rather than embedded in the drawing:
                // every race on the page is drawn on the same chart.
                const chartId = set && chart ? `course-chart-${gridToken(set)}` : undefined;
                // Its legs labelled in magnetic, at the variation the leg
                // table above it uses — or, on a course kept in magnetic,
                // drawn as their figures are, with magnetic north up.
                const magnetic = coveringStart?.course?.north === 'magnetic';
                const v = magnetic ? undefined : courseVariation(startCoursePositions(coveringStart?.course), series.venuePosition, race.date);
                const svg = renderCourseSvg(drawn.marks, drawn.course, {
                  width: 480,
                  ...(v ? { magneticVariationDeg: v.deg } : magnetic ? { magneticVariationDeg: 0 } : {}),
                  title: coveringStart?.course ? `Course ${coveringStart.course.name}` : 'Course',
                  ...(chart && chartId ? { background: chart, backgroundSymbol: chartId } : {}),
                });
                // A course that never reaches the chart's water is drawn
                // without it, and needs no symbol on the page.
                const usesChart = chart && chartId && svg.includes(`href="#${chartId}"`);
                return svg
                  ? {
                      courseSvg: svg,
                      ...(usesChart ? { courseChart: { id: chartId, background: chart } } : {}),
                      ...(drawn.anchored ? { courseSvgAnchored: true } : {}),
                    }
                  : {};
              })()
            : {}),
          ...(mix ? { mix, ...(scratch?.name ? { mixBoat: scratch.name } : {}) } : {}),
        };
      }
    }
    const results: RaceResultData[] = [];

    for (const [competitorId, score] of scoresForRace) {
      const competitor = competitorsById.get(competitorId);
      if (!competitor) continue;

      let tcc: number | undefined;
      let elapsedTimeSecs: number | undefined;
      let correctedTimeSecs: number | undefined;

      if (isHandicap && startSecs !== null) {
        // `score.tcfApplied` is the rating actually used to score this race —
        // override-aware for static fleets (a mid-series rating change), and the
        // running rating for progressive fleets. Fall back to the competitor's
        // current rating only when the engine emitted no per-race value.
        const ratingField = scoringSystem ? staticRatingField(scoringSystem) : null;
        if (ratingField) {
          const current = competitor[ratingField];
          tcc = score.tcfApplied
            ?? (current != null ? ratingFieldTcf(ratingField, current) ?? undefined : undefined);
        } else if ((scoringSystem === 'nhc' || scoringSystem === 'echo' || scoringSystem === 'orc') && score.tcfApplied != null) {
          // ORC: the applied rating depends on the option the race resolved
          // to, which the engine recorded — there is no meaningful
          // competitor-level fallback here.
          tcc = score.tcfApplied;
        }
        // A row recorded on a stopwatch has an elapsed time and no time of
        // day, so the ET and CT columns key off either.
        const et = score.elapsedTime
          ?? elapsedSecondsOf(
            { finishTime: score.finishTime, elapsedSecs: score.elapsedSecs },
            startSecs,
          );
        // A time at or before the gun is a data error the engine refused to
        // score, and a negative elapsed time is nothing to publish.
        if (tcc != null && et != null && et > 0) {
          elapsedTimeSecs = et;
          // Prefer the engine's corrected time when the score carries one —
          // for time-on-distance the ET × TCF recompute would be wrong, and
          // for time-on-time the two are identical by construction.
          correctedTimeSecs = score.correctedTime ?? roundCorrectedSecs(et, tcc, precision);
        }
      }

      // The next-race rating (newTcf / newH) is shown unconditionally for NHC/ECHO
      // fleets — it's the headline output of progressive scoring, useful even when
      // the scorer has opted out of publishing the underlying calculations. The
      // calc-detail fields (ctRatio/fairTcf/adjustment for NHC; pi/reciprocalEt
      // for ECHO) only get attached when explainability is being published; the
      // renderer hides them under the viewer toggle.
      const nhcCell: NhcCellData | undefined = scoringSystem === 'nhc' && score.tcfApplied != null && score.newTcf != null
        ? {
            tcfApplied: score.tcfApplied,
            newTcf: score.newTcf,
            isFinisher: score.nhc != null,
            ...(isNhcExplain && score.nhc ? {
              fairTcf: score.nhc.fairTcf,
              compScore: score.nhc.compScore,
              isExtreme: score.nhc.isExtreme,
              ...(score.nhc.extremeDirection ? { extremeDirection: score.nhc.extremeDirection } : {}),
              alphaApplied: score.nhc.alphaApplied,
              provisionalTcf: score.nhc.provisionalTcf,
              adjustment: score.nhc.adjustment,
            } : {}),
          }
        : undefined;

      const echoCell: EchoCellData | undefined = scoringSystem === 'echo' && score.tcfApplied != null && score.newTcf != null
        ? {
            startingH: score.tcfApplied,
            newH: score.newTcf,
            isFinisher: score.echo != null,
            ...(isEchoExplain && score.echo
              ? {
                  pi: score.echo.fairTcf,
                  adjustment: score.echo.adjustment,
                  // The handicap update worked from the full-course time.
                  ...(() => {
                    const et = score.courseElapsedTime ?? elapsedTimeSecs;
                    return et != null && et > 0 ? { reciprocalEt: 1 / et } : {};
                  })(),
                }
              : {}),
          }
        : undefined;

      results.push({
        competitorId,
        sailNumber: competitor.sailNumber,
        ...(competitor.bowNumber ? { bowNumber: competitor.bowNumber } : {}),
        ...(competitor.entryNumber ? { entryNumber: competitor.entryNumber } : {}),
        ...(competitor.tallyNumber ? { tallyNumber: competitor.tallyNumber } : {}),
        ...(competitor.boatName ? { boatName: competitor.boatName } : {}),
        ...(competitor.boatClass ? { boatClass: competitor.boatClass } : {}),
        helm: competitor.names,
        ...(competitor.owners?.length ? { owner: competitor.owners } : {}),
        ...(competitor.helms?.length ? { helmRole: competitor.helms } : {}),
        ...(competitor.crewNames?.length ? { crewNames: competitor.crewNames } : {}),
        ...(competitor.clubs?.length ? { clubs: competitor.clubs } : {}),
        ...(competitor.nationality ? { nationality: competitor.nationality } : {}),
        ...(competitor.worldSailingId ? { worldSailingId: competitor.worldSailingId } : {}),
        ...(competitor.subdivisions && Object.keys(competitor.subdivisions).length > 0
          ? { subdivisions: competitor.subdivisions }
          : {}),
        ...(competitor.customFields && Object.keys(competitor.customFields).length > 0
          ? { customFields: competitor.customFields }
          : {}),
        ...(competitor.gender ? { gender: competitor.gender } : {}),
        ...(competitor.age != null ? { age: competitor.age } : {}),
        place: score.place,
        rank: score.rank,
        points: score.points,
        resultCode: score.resultCode,
        penaltyCode: score.penaltyCode ?? null,
        penaltyOverride: score.penaltyOverride ?? null,
        ...(score.penaltyInPoints ? { penaltyInPoints: true } : {}),
        ...(score.penaltyLabel ? { penaltyLabel: score.penaltyLabel } : {}),
        ...(tcc != null ? { tcc } : {}),
        // Read back off the applied TCF so a per-race override shows the
        // number the scorer entered; rounding strips the float noise of
        // 1000 ÷ 1000/n.
        ...((scoringSystem === 'py' || scoringSystem === 'ytc') && tcc != null ? { yardstickNumber: Math.round((1000 / tcc) * 1000) / 1000 } : {}),
        ...(score.tccOverride ? { tccOverride: true } : {}),
        ...(scoringSystem === 'irc' && !score.tccOverride
          ? { certificate: score.certificate === 'secondary' ? ('S' as const) : ('P' as const) }
          : {}),
        // Only where the number on the page is the one the certificate gave:
        // a per-race override is the scorer's figure, not the certificate's,
        // and naming a certificate beside it would misattribute it. A race
        // declared on the secondary names the secondary's certificate.
        ...(scoringSystem === 'irc' && !score.tccOverride
          ? (() => {
              const cert = score.certificate === 'secondary' ? competitor.ircSecondaryCert : competitor.ircCert;
              return cert?.certNumber ? { ircCertNumber: cert.certNumber } : {};
            })()
          : {}),
        ...(score.orc?.impliedWind != null ? { impliedWind: score.orc.impliedWind } : {}),
        // A handicap table carries its own Finish/ET as the working behind a
        // corrected time, so those are unconditional: withholding an elapsed
        // time there would leave a corrected one unexplained. Everything else
        // a page may say about how the boat sailed goes through the reader
        // that knows what the series agreed to publish.
        ...(isHandicap && score.finishTime ? { finishTime: score.finishTime } : {}),
        ...publishedCell(score, startSecs, { publishTrackData: showTrackData === true }),
        ...(elapsedTimeSecs != null ? { elapsedTimeSecs } : {}),
        ...(correctedTimeSecs != null ? { correctedTimeSecs } : {}),
        ...(elapsedTimeSecs != null && score.courseElapsedTime != null && score.courseElapsedTime !== elapsedTimeSecs
          ? { courseElapsedTimeSecs: score.courseElapsedTime }
          : {}),
        ...(isHandicap && score.laps != null ? { laps: score.laps } : {}),
        ...(nhcCell ? { nhc: nhcCell } : {}),
        ...(echoCell ? { echo: echoCell } : {}),
      });
    }

    // Finishers first (by crossing-order ascending), then coded boats (by sail number).
    results.sort((a, b) => {
      if (a.place !== null && b.place === null) return -1;
      if (a.place === null && b.place !== null) return 1;
      if (a.place !== null && b.place !== null) return a.place - b.place || compareSailNumbers(a.sailNumber, b.sailNumber);
      return compareSailNumbers(a.sailNumber, b.sailNumber);
    });

    const nhcHeader = isNhcExplain ? nhcAggregatesByRaceId!.get(race.id) : undefined;
    const echoHeader = isEchoExplain ? echoAggregatesByRaceId!.get(race.id) : undefined;

    return {
      raceNumber: race.raceNumber,
      raceId: race.id,
      order: race.order ?? race.raceNumber,
      date: race.date,
      ...(race.name ? { name: race.name } : {}),
      label: `R${race.raceNumber}`,
      anchorId: `${anchorPrefix ?? ''}r${race.raceNumber}`,
      ...(race.discardPolicy && race.discardPolicy !== 'normal' ? { discardPolicy: race.discardPolicy } : {}),
      ...(race.pointsMultiplier != null && race.pointsMultiplier !== 1 ? { pointsMultiplier: race.pointsMultiplier } : {}),
      ...(hasConditions(race.conditions) ? { conditions: race.conditions } : {}),
      ...(publishOfficials && hasOfficials(race.officials) ? { officials: race.officials } : {}),
      ...(startTime ? { startTime } : {}),
      // An ORC race states the distance it was corrected over, which a
      // constructed course takes from its legs rather than the start.
      ...(() => {
        const distanceNm = orcHeaderData?.distanceNm ?? distanceNmByRaceId.get(race.id);
        return distanceNm != null ? { distanceNm } : {};
      })(),
      ...(scoringSystem === 'nhc' ? { isNhc: true } : {}),
      ...(ratingColumnLabel ? { ratingColumnLabel } : scoringSystem === 'py' ? { ratingColumnLabel: 'PY' } : scoringSystem === 'ytc' ? { ratingColumnLabel: 'YTC' } : {}),
      ...(scoringSystem === 'echo' ? { isEcho: true } : {}),
      // The scoring option resolves per race, so the ToD presentation (s/NM
      // rating column, engine corrected times) is a per-race property too,
      // read off the audit block rather than the fleet configuration.
      ...(orcHeaderData?.scratchTod != null ? { isOrcTod: true } : {}),
      ...(orcHeaderData?.appliedAsTot ? { isOrcTot: true } : {}),
      ...(orcHeaderData ? { orcHeader: orcHeaderData } : {}),
      ...(orcHeaderData?.scoringWind != null && !orcHeaderData.windRecorded
        ? { isOrcPcs: true }
        : {}),
      results,
      ...(nhcHeader ? { nhcHeader } : {}),
      ...(echoHeader ? { echoHeader } : {}),
    };
  });

  // Determine per-race podium ranks by looking at who scored 1st/2nd/3rd place
  // within each race's results
  const racePodiums: Map<number, Map<string, 1 | 2 | 3>> = new Map();
  for (const raceData of raceDataList) {
    const podium = new Map<string, 1 | 2 | 3>();
    for (const r of raceData.results) {
      if (r.resultCode === null && r.rank !== null && r.rank <= 3) {
        podium.set(r.sailNumber, r.rank as 1 | 2 | 3);
      }
    }
    racePodiums.set(raceData.raceNumber, podium);
  }

  const isProgressive = scoringSystem === 'nhc' || scoringSystem === 'echo';
  const surfacePerRaceRatings = isProgressive && showPerRaceRatings === true;

  const standingRows: StandingRowData[] = standings.map((s) => {
    const seedRating = isProgressive ? seedRatingByCompetitorId?.get(s.competitor.id) : undefined;
    const rating = standingsRating?.byCompetitorId.get(s.competitor.id);
    return {
      rank: s.rank,
      competitorId: s.competitor.id,
      sailNumber: s.competitor.sailNumber,
      ...(s.competitor.boatName ? { boatName: s.competitor.boatName } : {}),
      ...(s.competitor.boatClass ? { boatClass: s.competitor.boatClass } : {}),
      ...(s.competitor.bowNumber ? { bowNumber: s.competitor.bowNumber } : {}),
      ...(s.competitor.entryNumber ? { entryNumber: s.competitor.entryNumber } : {}),
      ...(s.competitor.tallyNumber ? { tallyNumber: s.competitor.tallyNumber } : {}),
      helm: s.competitor.names,
      ...(s.competitor.owners?.length ? { owner: s.competitor.owners } : {}),
      ...(s.competitor.helms?.length ? { helmRole: s.competitor.helms } : {}),
      ...(s.competitor.crewNames?.length ? { crewNames: s.competitor.crewNames } : {}),
      ...(s.competitor.clubs?.length ? { clubs: s.competitor.clubs } : {}),
      ...(s.competitor.nationality ? { nationality: s.competitor.nationality } : {}),
      ...(s.competitor.worldSailingId ? { worldSailingId: s.competitor.worldSailingId } : {}),
      ...(s.competitor.subdivisions && Object.keys(s.competitor.subdivisions).length > 0
        ? { subdivisions: s.competitor.subdivisions }
        : {}),
      ...(s.competitor.customFields && Object.keys(s.competitor.customFields).length > 0
        ? { customFields: s.competitor.customFields }
        : {}),
      ...(s.competitor.gender ? { gender: s.competitor.gender } : {}),
      ...(s.competitor.age != null ? { age: s.competitor.age } : {}),
      ...(seedRating != null ? { seedRating } : {}),
      ...(rating ? { rating } : {}),
      raceScores: s.racePoints.map((points, i) => {
        const resultCode = s.raceCodes[i] ?? null;
        const penaltyCode = s.racePenaltyCodes?.[i] ?? null;
        const penaltyOverride = s.racePenaltyOverrides?.[i] ?? null;
        const penaltyLabel = s.racePenaltyLabels?.[i] ?? null;
        const penaltyInPoints = s.racePenaltyInPoints?.[i] ?? false;
        const isRedress = s.raceRedressFlags?.[i] ?? false;
        const race = races[i];
        const raceNumber = race?.raceNumber ?? i + 1;
        const podium = racePodiums.get(raceNumber);
        const podiumRank = resultCode === null && penaltyCode === null && !isRedress ? (podium?.get(s.competitor.sailNumber) ?? null) : null;
        // Per-race applied rating: surfaced in the summary for NHC/ECHO
        // fleets when the toggle is on. Skipped on R1 (the seed-rating column
        // carries it) and skipped for non-progressive fleets.
        let appliedRating: number | undefined;
        if (surfacePerRaceRatings && raceNumber > 1 && race) {
          const scoreForRace = raceScoresByRaceId.get(race.id)?.get(s.competitor.id);
          if (scoreForRace?.tcfApplied != null) appliedRating = scoreForRace.tcfApplied;
        }
        return {
          points,
          resultCode,
          penaltyCode,
          penaltyOverride,
          ...(penaltyInPoints ? { penaltyInPoints: true } : {}),
          ...(penaltyLabel ? { penaltyLabel } : {}),
          isDiscard: s.raceDiscards[i] ?? false,
          isRedress,
          isExcluded: s.raceExcluded?.[i] ?? false,
          ...(s.raceNotScored?.[i] ? { isNotScored: true } : {}),
          ...(s.raceNotInFleet?.[i] ? { isNotInFleet: true } : {}),
          podiumRank,
          ...(appliedRating != null ? { appliedRating } : {}),
        };
      }),
      totalPoints: s.totalPoints,
      netPoints: s.netPoints,
    };
  });

  return {
    series,
    fleetName,
    leftLogoUrl: series.venueLogoUrl || undefined,
    rightLogoUrl: series.eventLogoUrl || undefined,
    leftUrl: series.venueUrl || undefined,
    rightUrl: series.eventUrl || undefined,
    ...(series.sponsors?.length ? { sponsors: series.sponsors } : {}),
    generatedAt,
    ...(resultsFinal ? { resultsFinal: true } : {}),
    ...(finalisedAt ? { finalisedAt } : {}),
    ...(publishOfficials && hasOfficials(officials) ? { officials } : {}),
    enabledCompetitorFields,
    ...(primaryPersonLabel ? { primaryPersonLabel } : {}),
    ...(multiPersonFields?.length ? { multiPersonFields } : {}),
    ...(subdivisionAxes?.length ? { subdivisionAxes } : {}),
    ...(customFields?.length ? { customFields } : {}),
    ...(resultsColumns ? { resultsColumns } : {}),
    races: raceDataList,
    standings: standingRows,
    ...(isProgressive ? { progressiveScoringSystem: scoringSystem as 'nhc' | 'echo' } : {}),
    ...(standingsRating ? { standingsRatingLabel: standingsRating.label } : {}),
    ...(surfacePerRaceRatings ? { showPerRaceRatings: true } : {}),
  };
}
