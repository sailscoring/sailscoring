import type { CustomField, ResultsColumn, FinishTrackData, Fleet, ResultCode, PenaltyCode, CompetitorFieldKey, MultiPersonFieldKey, OrcCertData, OrcCourseLeg, OrcRaceCalc, OrcScoringOptionCatalog, PrimaryPersonLabel, RaceConditions, RaceDiscardPolicy, RaceOfficial, RaceStartCourse, SeriesSponsor, SubdivisionAxis } from './types';
import type { HighPointScoring } from './high-point';
import { buildOrcMix, type OrcMix } from './orc-mix';
import { penaltyAmountText } from './scoring-codes';
import type { ScoringCodeNote } from './scoring-codes-text';
import { orcOptionName } from './orc-certificate';
import type { PcsAllowances } from './orc-pcs';
import { renderCourseBackgroundSymbol, renderCourseSvg, type CourseBackground } from '@sailscoring/course-cards';
import { courseVariation, describeVariation, formatBearing, formatDeg, type Variation } from './bearings';
import { drawnRaceStartCourse, startCoursePositions } from './course-geometry';
import { escapeHtml as esc } from './html';
import { instanceTimeZone } from './instance-time-zone';
import type { NationalFlag } from './nationality/types';
import { elapsedSecondsOf, timingPrecisionOf, type TimedFinish } from './elapsed-time';
import { formatElapsedInput, parseHmsToSeconds } from './time-parse';
import {
  avgSpeedKnText,
  distanceKmText,
  dtlAtStartText,
  elapsedText,
  finishTimeText,
  maxSpeedKtsText,
  publishedCell,
  type TrackDataCell,
} from './track-data';
import {
  PRIMARY_PERSON_LABEL_TEXT,
  boatClassDistinguishes,
  formatClubs,
  formatPrimaryNames,
  DEFAULT_PRIMARY_PERSON_LABEL,
} from './competitor-fields';
import { renderPageNoteHtml } from './page-note';
import {
  columnClass,
  customFieldId,
  scoringColumnShown,
  scoringColumnTitle,
  subdivisionAxisId,
  tableColumns,
  type ColumnRow,
  type CompetitorColumn,
  type RaceScoringColumnKey,
  type StandingsScoringColumnKey,
} from './results-columns';
import { lookupCode } from './nationality';
import { formatConditions, hasConditions } from './race-conditions';
import { formatOfficials, hasOfficials, namedOfficials, officialRoleLabel } from './race-officials';
import { compareSailNumbers } from './sail-number-sort';
import { joinNames, sponsorLines, type SponsorLine } from './series-sponsors';
import { ratingFieldTcf, roundCorrectedSecs, staticRatingField } from './scoring';
import { formatRatingValue } from './competitor-ratings';
import { seriesSlug } from './series-name';
import { worldSailingProfileUrl } from './world-sailing';
import { ordinal } from './ordinal';
import { describePrizeClauses, type PrizeAllocation } from './prizes';
import {
  formatMultiplier,
  hasScoringOptions,
  raceMultiplier,
  racePolicy,
  scoringOptionsLegend,
} from './race-scoring-options';
import { CHECKLIST_DENSITIES, CHECKLIST_PAGE, planChecklistSheet } from './starters-checklist';
import type { ChecklistBoat, ChecklistPiece, ChecklistTable } from './starters-checklist';
import type { SignInOutSheet } from './sign-in-out-sheet';

// ---- Input types ----

export interface SeriesResultsData {
  series: {
    name: string;
    venue: string;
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

/** Why a progressive rating update was held back. The threshold is the
 *  fleet's own MinFin, which need not be the default — a fleet scored with
 *  MinFin 5 must not publish a race claiming it was gated at 3. An export
 *  written before the threshold was recorded says so without a number. */
function suppressionReason(minFinishers: number | undefined): string {
  return minFinishers == null
    ? 'too few finishers'
    : `fewer than ${minFinishers} finisher${minFinishers === 1 ? '' : 's'}`;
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

export interface RaceResultData {
  /** The competitor this row is. Never rendered: the published results API
   *  derives each competitor's public id from it. */
  competitorId?: string;
  sailNumber: string;
  /** Bow number, when the boat carries one distinct from its sail number. */
  bowNumber?: string;
  /** The OA's registration number for the entry. */
  entryNumber?: string;
  /** The safety tally token issued at registration. */
  tallyNumber?: string;
  boatName?: string;
  boatClass?: string;
  /** Primary person(s) — labelled per `SeriesResultsData.primaryPersonLabel`. */
  helm: string[];
  /** Owner(s) when recorded separately from the primary (helm-primary series). */
  owner?: string[];
  /** Helm(s) when recorded separately from the primary (owner-primary series). */
  helmRole?: string[];
  crewNames?: string[];
  /** The clubs the entry is affiliated to, primary first; all of them are
   *  published, stacked as a role column's people are. */
  clubs?: string[];
  /** 3-letter national-letters code (RRS Appendix G / IOC). */
  nationality?: string;
  /** World Sailing Sailor ID, linked to the sailor's biography. */
  worldSailingId?: string;
  /** Per-axis subdivision values, keyed by `SubdivisionAxis.id`. */
  subdivisions?: Record<string, string>;
  /** Custom field values, keyed by `CustomField.id`. */
  customFields?: Record<string, string>;
  /** Competitor gender, rendered as the raw "M"/"F" code. */
  gender?: 'M' | 'F' | '';
  /** Competitor age in years. */
  age?: number;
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

export interface StandingRowData {
  rank: number;
  /** The competitor this row is. Never rendered: the published results API
   *  derives each competitor's public id from it. */
  competitorId?: string;
  sailNumber: string;
  /** Bow number, when the boat carries one distinct from its sail number. */
  bowNumber?: string;
  /** The OA's registration number for the entry. */
  entryNumber?: string;
  /** The safety tally token issued at registration. */
  tallyNumber?: string;
  boatName?: string;
  boatClass?: string;
  /** Primary person(s) — labelled per `SeriesResultsData.primaryPersonLabel`. */
  helm: string[];
  /** Owner(s) when recorded separately (helm-primary series). */
  owner?: string[];
  /** Helm(s) when recorded separately (owner-primary series). */
  helmRole?: string[];
  crewNames?: string[];
  /** The clubs the entry is affiliated to, primary first; all of them are
   *  published, stacked as a role column's people are. */
  clubs?: string[];
  /** 3-letter national-letters code (RRS Appendix G / IOC). */
  nationality?: string;
  /** World Sailing Sailor ID, linked to the sailor's biography. */
  worldSailingId?: string;
  /** Per-axis subdivision values for the prize-giving columns, keyed by
   *  `SubdivisionAxis.id`. */
  subdivisions?: Record<string, string>;
  /** Custom field values, keyed by `CustomField.id`. */
  customFields?: Record<string, string>;
  /** Competitor gender, rendered as the raw "M"/"F" code. */
  gender?: 'M' | 'F' | '';
  /** Competitor age in years. */
  age?: number;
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

/** Per-section display state derived from one fleet's SeriesResultsData:
 *  the competitor columns of its standings and race tables, and whether the
 *  summary carries a seed-rating column. Computed once per section; a
 *  combined document computes one per fleet section, so each fleet keeps its
 *  own column set. */
interface SectionView {
  hasDiscards: boolean;
  /** The standings table's competitor columns, Rank first. */
  standingsColumns: CompetitorColumn[];
  /** The race tables' competitor columns, Rank first. */
  raceColumns: CompetitorColumn[];
  summaryRatingSystem: 'nhc' | 'echo' | null;
  /** Heads the standings' Rating column, or null for none. */
  standingsRatingLabel: string | null;
  /** Whether a scoring column is shown, and the title it shows under. */
  scoringShown: (key: StandingsScoringColumnKey | RaceScoringColumnKey) => boolean;
  scoringTitle: (key: StandingsScoringColumnKey | RaceScoringColumnKey) => string | undefined;
}

function computeSectionView(data: SeriesResultsData): SectionView {
  const { races, standings, progressiveScoringSystem, showPerRaceRatings } = data;
  const summaryRatingSystem = showPerRaceRatings && progressiveScoringSystem ? progressiveScoringSystem : null;
  const hasDiscards = standings.some((s) => s.netPoints !== s.totalPoints);
  // One set of rows decides both tables, so a column on the standings is on
  // the race tables too and a reader moving between them finds it again.
  const rows = [...standings, ...races.flatMap((r) => r.results)];
  return {
    hasDiscards,
    standingsColumns: tableColumns(data, 'standings', rows),
    raceColumns: tableColumns(data, 'races', rows),
    summaryRatingSystem,
    standingsRatingLabel: data.standingsRatingLabel ?? null,
    // The ratings and the NHC/ECHO working arrive already decided:
    // the assembler attaches them only when the series shows them.
    scoringShown: (key) => scoringColumnShown({ resultsColumns: data.resultsColumns }, key),
    scoringTitle: (key) => scoringColumnTitle(data.resultsColumns, key),
  };
}

/** Every nationality code referenced across the given sections, sorted for
 *  deterministic output. Codes the caller supplied a flag for get a single
 *  `<symbol>` definition; codes without flags fall back to text rendering. */
function collectReferencedCodes(sections: SeriesResultsData[]): string[] {
  const set = new Set<string>();
  for (const data of sections) {
    for (const s of data.standings) if (s.nationality) set.add(s.nationality);
    for (const r of data.races) for (const x of r.results) if (x.nationality) set.add(x.nationality);
  }
  return [...set].sort();
}

/**
 * How much of a section to render:
 *   - `full` — the summary standings table, then the per-race detail tables.
 *   - `standings` — the summary alone (a combined page's standings view, #255).
 *   - `races` — the per-race tables alone (#347): a single-race event publishes
 *     its race result, not a one-race series table whose total is the race
 *     score and whose discard columns mean nothing.
 */
export type SectionDetail = 'full' | 'standings' | 'races';

/**
 * The races whose detail tables a section publishes: those with finishers,
 * trimmed to the last `recentRaces` when the page sets a limit (#372). The
 * standings are never trimmed — the limit is about how tall the page is, and
 * that is the race tables.
 */
function detailedRaces(data: SeriesResultsData, recentRaces?: number): RaceData[] {
  const scored = data.races.filter((race) => race.results.length > 0);
  return recentRaces != null && recentRaces > 0 && recentRaces < scored.length
    ? scored.slice(-recentRaces)
    : scored;
}

/** One fleet section's summary standings table. A race column header links to
 *  its detail table only when that table is on the page — so the headers go
 *  plain on a standings-only page, and on the races a `recentRaces` limit
 *  trimmed away. */
function renderSectionSummary(
  data: SeriesResultsData,
  view: SectionView,
  linkedAnchorIds: ReadonlySet<string>,
): string {
  return renderSummaryTable(data.standings, data.races, view, linkedAnchorIds, data.flagSvgByCode);
}

/** One fleet section's per-race detail tables, empty when no race has
 *  finishers. */
function renderSectionRaceTables(
  data: SeriesResultsData,
  view: SectionView,
  detail: SectionDetail,
  recentRaces?: number,
  opts?: { suppressAnchor?: boolean; wrapEach?: (race: RaceData, html: string) => string },
): string {
  const shown = detailedRaces(data, recentRaces);
  // A race-results section with a single race drops the "Race 1" prefix: it is
  // the event's result, and the numbering distinguishes nothing.
  const suppressRaceLabel = detail === 'races' && shown.length === 1;
  return shown
    .map((race) => {
      const html = renderRaceTable(race, view, data.flagSvgByCode, {
        suppressLabel: suppressRaceLabel,
        ...(opts?.suppressAnchor ? { suppressAnchor: true } : {}),
      });
      return opts?.wrapEach ? opts.wrapEach(race, html) : html;
    })
    .join('\n');
}

/** Anchor ids of the detail tables a section is publishing — what the summary
 *  is allowed to link to. */
function linkableAnchorIds(data: SeriesResultsData, recentRaces?: number): ReadonlySet<string> {
  return new Set(detailedRaces(data, recentRaces).map((r) => r.anchorId));
}

/** No detail tables on the page, so no race column links. */
const NO_LINKS: ReadonlySet<string> = new Set<string>();

/** One fleet section's tables, per `detail`: the summary followed by the
 *  per-race detail. This is the per-fleet page's whole body; combined pages
 *  assemble the two halves separately (see `renderCombinedSeriesHtml`). */
function renderSectionTables(
  data: SeriesResultsData,
  view: SectionView,
  opts: { detail: SectionDetail; linkRaceLabels: boolean },
): string {
  const linked = opts.linkRaceLabels ? linkableAnchorIds(data) : NO_LINKS;
  if (opts.detail === 'standings') return renderSectionSummary(data, view, linked);
  const raceTables = renderSectionRaceTables(data, view, opts.detail);
  // Never publish blank chrome: a section whose races have no finishers falls
  // back to the summary even when asked for race results alone.
  if (opts.detail === 'races' && raceTables) return raceTables;
  return `${renderSectionSummary(data, view, linked)}\n${raceTables}`;
}

/** Anything not safe in an id or class name — anchor ids come from race
 *  labels, which a scorer writes. */
function gridToken(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, '-');
}

/**
 * The fleet × race grid a combined page can open its tables from (#604).
 *
 * The page still carries every table; the grid only decides which one is on
 * screen, and it does so through the browser's own address — each cell is an
 * ordinary fragment link and `:target` picks the section. Three details make
 * that work as navigation rather than as a stunt:
 *
 *  - **The anchors sit at the top of the document**, not beside their tables,
 *    with a `scroll-margin-top` big enough to clamp the scroll to zero. Follow
 *    a cell and the page head comes into view with the grid still under it;
 *    anchor at the table instead and the navigation scrolls off-screen, which
 *    is the complaint against the Sailwave effect this borrows from.
 *  - **The hiding lives inside `@supports selector(:has(*))`.** Without it
 *    nothing is hidden and the reader gets the ordinary long page — the right
 *    fallback, and the same thing the print rule does deliberately.
 *  - **Race anchors keep `race.anchorId`**, so the summary's own race-column
 *    links land on them; the race heading gives its id up to avoid the
 *    duplicate (`suppressAnchor`).
 */
function buildRaceGrid(
  sections: ReadonlyArray<{ data: SeriesResultsData; view: SectionView }>,
  recentRaces: number | undefined,
): {
  html: string;
  standingsClass: (data: SeriesResultsData) => string;
  blockClass: (data: SeriesResultsData) => string;
  raceClass: (race: RaceData) => string;
} | null {
  const rows = sections.map(({ data }) => ({
    data,
    name: data.fleetName ?? '',
    slug: gridToken(seriesSlug(data.fleetName ?? 'fleet')),
    races: detailedRaces(data, recentRaces),
  }));
  // Two fleets and one race is a grid with nothing to navigate. It earns its
  // place in both dimensions at once.
  if (rows.length < 2 || !rows.some((r) => r.races.length > 0)) return null;

  const standingsId = (slug: string) => `standings-${slug}`;
  const standingsClass = (data: SeriesResultsData) =>
    `gsec-${standingsId(gridToken(seriesSlug(data.fleetName ?? 'fleet')))}`;
  const blockClass = (data: SeriesResultsData) =>
    `gblock-${gridToken(seriesSlug(data.fleetName ?? 'fleet'))}`;
  const raceClass = (race: RaceData) => `gsec-${gridToken(race.anchorId)}`;

  // Columns are races, in series order, so fleets that skipped a race still
  // line up under the ones that sailed it. Each fleet numbers its own races,
  // so the same race can be one fleet's R3 and another's R2. The cells carry
  // each fleet's own label; the columns are headed by label while the fleets
  // count alike, and by date as soon as they don't — a column headed "R3"
  // beside another fleet's R3 in the next one would read as the same race.
  const raceKey = (race: RaceData) => race.raceId ?? `#${race.raceNumber}`;
  const columns: { key: string; order: number; labels: Set<string>; date: string }[] = [];
  for (const row of rows) {
    for (const race of row.races) {
      const key = raceKey(race);
      const column = columns.find((c) => c.key === key);
      if (column) column.labels.add(race.label);
      else columns.push({ key, order: race.order ?? race.raceNumber, labels: new Set([race.label]), date: race.date });
    }
  }
  columns.sort((a, b) => a.order - b.order);
  const allLabels = columns.flatMap((c) => [...c.labels]);
  const countAlike = columns.every((c) => c.labels.size === 1) && new Set(allLabels).size === allLabels.length;
  const columnHeading = (c: (typeof columns)[number]) =>
    countAlike ? [...c.labels][0] : formatDayMonth(c.date);

  const anchors = [
    '<i class="racegrid-all" id="all-standings"></i>',
    ...rows.map((r) => `<i class="racegrid-a" id="${esc(standingsId(r.slug))}"></i>`),
    ...rows.flatMap((r) =>
      r.races.map((race) => `<i class="racegrid-a" id="${esc(race.anchorId)}"></i>`),
    ),
  ].join('');

  const rules = [
    ...rows.map(
      (r) => `body:has(#${standingsId(r.slug)}:target) .gsec-${standingsId(r.slug)}{display:block}`,
    ),
    ...rows.flatMap(({ races, slug }) =>
      races.map(
        (race) =>
          `body:has(#${gridToken(race.anchorId)}:target) .gsec-${gridToken(race.anchorId)},` +
          `body:has(#${gridToken(race.anchorId)}:target) .gblock-${slug}{display:block}`,
      ),
    ),
  ].join('\n');

  const css = `<style>
table.racegrid { border-collapse: collapse; margin: 0 auto 6px auto; }
table.racegrid td { text-align: center; padding: 0; }
table.racegrid td.racegrid-fleet { text-align: left; padding: 4px 10px 4px 6px; white-space: nowrap; }
table.racegrid td a { display: block; padding: 5px 8px; text-decoration: none; }
table.racegrid td a:hover { text-decoration: underline; }
table.racegrid td.racegrid-none { color: #888; padding: 5px 8px; }
table.racegrid th.racegrid-corner { background: transparent; border-color: transparent; }
p.racegridall { text-align: center; margin: 0 0 18px auto; font-size: 0.9em; }
.racegrid-a, .racegrid-all { display: block; height: 0; scroll-margin-top: 9999px; }
@supports selector(:has(*)) {
  .gsec, .gblock { display: none; }
  body:not(:has(.racegrid-a:target)) .gsec-standings,
  body:has(#all-standings:target) .gsec-standings { display: block; }
${rules}
}
@media print {
  .gsec, .gblock { display: block !important; }
  table.racegrid, p.racegridall { display: none; }
}
</style>`;

  const head = [
    '<th class="racegrid-corner"></th>',
    '<th>Standings</th>',
    ...columns.map((c) => `<th>${esc(columnHeading(c))}</th>`),
  ].join('');

  const body = rows
    .map((row, i) => {
      const cells = columns.map((col) => {
        const race = row.races.find((r) => raceKey(r) === col.key);
        return race
          ? `<td><a href="#${esc(race.anchorId)}">${esc(race.label)}</a></td>`
          : '<td class="racegrid-none" title="Not sailed by this fleet">&middot;</td>';
      });
      return (
        `<tr class="${i % 2 === 0 ? 'odd' : 'even'}">` +
        `<td class="racegrid-fleet">${esc(row.name)}</td>` +
        `<td><a href="#${esc(standingsId(row.slug))}">Series</a></td>` +
        cells.join('') +
        '</tr>'
      );
    })
    .join('\n');

  const html =
    `${css}<div class="racegrid-anchors">${anchors}</div>\n` +
    `<table class="racegrid" cellspacing="0" cellpadding="0" border="0">\n` +
    `<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody></table>\n` +
    `<p class="racegridall"><a href="#all-standings">All standings</a></p>`;

  return { html, standingsClass, blockClass, raceClass };
}

/** Document-level fields shared by the single-fleet and combined renders:
 *  the page chrome (header logos, title, breadcrumb, footer links) around
 *  whatever section content the caller assembled. Exported for the renderers
 *  that assemble their own section content in the same chrome — the prize
 *  sheet (#240) and the as-published archive pages (ADR-010). */
export interface DocumentChrome {
  series: { name: string; venue: string };
  /** Page heading under the series title: the fleet name for a per-fleet
   *  page, the combined page's name for a multi-fleet one. */
  fleetName?: string;
  leftLogoUrl?: string;
  rightLogoUrl?: string;
  leftUrl?: string;
  rightUrl?: string;
  /** The series' sponsors and trophy donors, named under the header. */
  sponsors?: SeriesSponsor[];
  generatedAt?: Date;
  resultsFinal?: boolean;
  finalisedAt?: Date;
  seriesIndexUrl?: string;
  openInAppUrl?: string;
  dataFileUrl?: string;
  /** The event's standing race management team, rendered under the results
   *  stamp. The caller has already applied the series' publish opt-in — the
   *  renderer never decides whether officials may be shown. */
  officials?: RaceOfficial[];
  /** The scorer's note on every page of this publication (#511), and the one
   *  on this page. Both are plain text with links (`lib/page-note.ts`); they
   *  render as an editorial block above the results, the series note first. */
  seriesNote?: string;
  pageNote?: string;
  /** Where the page's IRC ratings came from — see `SeriesResultsData`. */
  ircRatingSource?: { source: string; updatedAt?: string };
  /** The publication's Scoring notes page, relative to this one. Linked from
   *  the results stamp; and since the notes page carries the Open in Sail
   *  Scoring and data-file links itself, the footer drops them. */
  scoringNotesUrl?: string;
  /** Keep `fleetName` in the title but leave it off the page: a page whose
   *  name would only repeat what the header already says. */
  hidePageHeading?: boolean;
  /** Leave the Open in Sail Scoring and data-file links out of the footer —
   *  the page states them in its body instead. */
  omitFooterDataLinks?: boolean;
}

/** The codes a page's cells carry, results and penalties alike. */
function codesUsed(sections: readonly SeriesResultsData[]): Set<string> {
  const used = new Set<string>();
  for (const data of sections) {
    for (const row of data.standings) {
      for (const sc of row.raceScores) {
        if (sc.resultCode) used.add(sc.resultCode);
        if (sc.penaltyCode) used.add(sc.penaltyCode);
      }
    }
    for (const race of data.races) {
      for (const r of race.results) {
        if (r.resultCode) used.add(r.resultCode);
        if (r.penaltyCode) used.add(r.penaltyCode);
      }
    }
  }
  return used;
}

/** How the page's standings were scored, under the results: a high-point
 *  series' points, how many races count, and a sub-series' own rule. */
export function renderPointsNote(
  note: string | undefined,
  discardsCaption?: string,
  discardsNote?: string,
): string {
  const lines = [note, discardsCaption, discardsNote].filter((n): n is string => !!n);
  return lines.length > 0
    ? `<div class="scoringcodes pointsnote">${lines.map((n) => `<p>${esc(n)}</p>`).join('')}</div>`
    : '';
}

/**
 * A combined page's discards line. Its fleets share the series' rule but not
 * always its races, so where they count differently each says its own,
 * by name; where they agree, once for the page.
 */
export function combinedDiscardsCaption(sections: readonly SeriesResultsData[]): string | undefined {
  const captioned = sections.filter((s) => s.discardsCaption);
  const distinct = new Set(captioned.map((s) => s.discardsCaption));
  if (distinct.size <= 1) return captioned[0]?.discardsCaption;
  const lines = new Set(captioned.map((s) => `${s.fleetName}: ${s.discardsCaption}`));
  return [...lines].join(' ');
}

/**
 * The scoring codes a page uses that differ from the RRS, each with its rule
 * in full, so a reader meeting `TLE` in a cell — or a DNC scored from the
 * starting area — can check it against the sailing instructions. Empty when
 * the page uses none. `all` lists every note whether used or not, for the
 * split-fleet Scoring notes page.
 */
export function renderScoringCodeNotes(
  notes: readonly ScoringCodeNote[] | undefined,
  used?: ReadonlySet<string>,
  /** A high-point series' codes differ from the high-point defaults, not
   *  the RRS. */
  highPoint?: boolean,
): string {
  const shown = (notes ?? []).filter((n) => !used || used.has(n.code));
  if (shown.length === 0) return '';
  const standard = highPoint ? 'default' : 'RRS';
  const items = shown
    .map((n) => `<li><strong>${esc(n.code)}</strong> ${esc(n.name)}. ${esc(n.sentence)}${n.rrs ? ` <span class="rrs">(${standard}: ${esc(n.rrs)})</span>` : ''}</li>`)
    .join('\n');
  return `<div class="scoringcodes"><p>Scoring codes that differ from ${highPoint ? 'the high-point defaults' : 'the RRS'}</p>\n<ul>\n${items}\n</ul></div>`;
}

export function renderSeriesHtml(
  data: SeriesResultsData,
  options?: { fontPercent?: number; detail?: SectionDetail },
): string {
  const fontPercent = options?.fontPercent ?? 72;
  const detail = options?.detail ?? 'full';
  const view = computeSectionView(data);
  const hasNhcDetail = data.races.some((r) => r.nhcHeader != null);
  const hasEchoDetail = data.races.some((r) => r.echoHeader != null);
  const content = [
    hasNhcDetail ? renderNhcToggle() + '\n' + renderNhcExplainer() : '',
    hasEchoDetail ? renderEchoToggle() + '\n' + renderEchoExplainer() : '',
    renderSectionTables(data, view, { detail, linkRaceLabels: detail === 'full' }),
    renderPointsNote(data.pointsNote, data.discardsCaption, data.discardsNote),
    renderScoringCodeNotes(data.scoringCodeNotes, codesUsed([data]), !!data.highPoint),
  ].join('\n');
  const flagDefs =
    renderFlagDefs(collectReferencedCodes([data]), data.flagSvgByCode) + renderCourseChartDefs([data], content);

  return renderHtmlDocument(data, content, { fontPercent, hasNhcDetail, hasEchoDetail, flagDefs });
}

/**
 * Render several fleets' results as one document: a combined page. Each
 * section keeps its own column set and (for full detail) its own race
 * tables; the chrome (header, provisional stamp, breadcrumb, footer) comes
 * from the first section, whose fields are identical across sections since
 * they're assembled from the same series. `pageName` is the combined page's
 * title/heading, taking the slot a fleet name occupies on a per-fleet page;
 * each section is headed by its own fleet name.
 *
 * At full detail the page reads standings-first: every fleet's summary table,
 * then every fleet's race detail, each set of races in its own delineated
 * section. That is the shape club results readers know from Sailwave-published
 * pages. The cost is that a fleet name now heads two different blocks, so the
 * race block carries a qualifier and a rule above it — without them it is hard
 * to see where one fleet's races end and the next fleet's begin.
 *
 * With `detail: 'standings'` the
 * per-race detail tables are dropped and each summary's race columns stop
 * linking (their targets aren't rendered); the NHC/ECHO calculation toggles
 * go with them, since the explainability columns live on the detail tables
 * and there is nothing left to toggle. With `detail: 'races'` it is the
 * summaries that go and the toggles stay.
 */
export function renderCombinedSeriesHtml(
  sections: SeriesResultsData[],
  options: {
    pageName: string;
    detail?: SectionDetail;
    fontPercent?: number;
    /** Publish per-race detail for the last N races only (#372). Applies at
     *  full detail; the standings stay the whole series either way. */
    recentRaces?: number;
    /** Open the race tables one at a time from a fleet x race grid (#604).
     *  Full detail only, and only worth drawing for more than one fleet —
     *  `buildRaceGrid` declines otherwise and the page renders as it always
     *  did. */
    raceGrid?: boolean;
    /** The scorer's notes (#511). Passed here rather than read off the first
     *  section: the sections are fleets, and this page is not any of them —
     *  taking the lead fleet's note would print it under the wrong heading. */
    seriesNote?: string;
    pageNote?: string;
  },
): string {
  if (sections.length === 0) {
    throw new Error('renderCombinedSeriesHtml requires at least one section');
  }
  const detail = options.detail ?? 'full';
  const standingsOnly = detail === 'standings';
  const fontPercent = options.fontPercent ?? 72;
  const first = sections[0];
  const hasNhcDetail = !standingsOnly && sections.some((s) => s.races.some((r) => r.nhcHeader != null));
  const hasEchoDetail = !standingsOnly && sections.some((s) => s.races.some((r) => r.echoHeader != null));
  // One deduped flag-symbol block for the whole document; the assembly path
  // sets the same payload on every section.
  const flagSvgByCode = sections.find((s) => s.flagSvgByCode)?.flagSvgByCode;

  const viewed = sections.map((data) => ({ data, view: computeSectionView(data) }));
  const fleetHeading = (data: SeriesResultsData) =>
    data.fleetName ? `<h2>${esc(data.fleetName)}</h2>\n` : '';

  // Applies to the race tables only, and only where they're rendered.
  const recentRaces = detail === 'full' ? options.recentRaces : undefined;
  const trimmed =
    recentRaces != null &&
    sections.some((data) => detailedRaces(data).length > detailedRaces(data, recentRaces).length);

  let sectionHtml: string;
  if (detail === 'full') {
    const grid = options.raceGrid ? buildRaceGrid(viewed, recentRaces) : null;
    // With a grid the standings become switchable sections of their own; the
    // untargeted page shows all of them, which is what most readers came for.
    const standingsHtml = viewed
      .map(({ data, view }) => {
        const inner =
          fleetHeading(data) + renderSectionSummary(data, view, linkableAnchorIds(data, recentRaces));
        return grid
          ? `<section class="gsec gsec-standings ${grid.standingsClass(data)}">\n${inner}\n</section>`
          : inner;
      })
      .join('\n');
    const racesHtml = viewed
      .map(({ data, view }) => {
        const tables = renderSectionRaceTables(data, view, 'full', recentRaces, {
          ...(grid
            ? {
                suppressAnchor: true,
                wrapEach: (race: RaceData, html: string) =>
                  `<section class="gsec ${grid.raceClass(race)}">\n${html}\n</section>`,
              }
            : {}),
        });
        if (!tables) return '';
        const heading = data.fleetName
          ? `${esc(data.fleetName)} &mdash; race results`
          : 'Race results';
        // The id gives the races block a stable link target, matching the
        // per-section anchor prefix the assembly path puts on the race
        // anchors themselves.
        const id = data.fleetName ? ` id="${esc(seriesSlug(data.fleetName))}-races"` : '';
        const cls = grid ? `fleetraces gblock ${grid.blockClass(data)}` : 'fleetraces';
        return `<section class="${cls}"${id}>\n<h2>${heading}</h2>\n${tables}\n</section>`;
      })
      .filter(Boolean)
      .join('\n');
    const tables = racesHtml ? `${standingsHtml}\n${racesHtml}` : standingsHtml;
    sectionHtml = grid ? `${grid.html}\n${tables}` : tables;
  } else {
    sectionHtml = viewed
      .map(({ data, view }) => fleetHeading(data) + renderSectionTables(data, view, { detail, linkRaceLabels: false }))
      .join('\n');
  }

  // Say the page is trimmed. Without it a shortened page reads as results
  // gone missing, which is the last thing a results page should suggest.
  const limitNote = trimmed
    ? `<p class="racelimitnote">Race results shown for the ${
        recentRaces === 1 ? 'last race' : `last ${recentRaces} races`
      } &mdash; the standings cover the whole series.</p>`
    : '';

  const content = [
    limitNote,
    hasNhcDetail ? renderNhcToggle() + '\n' + renderNhcExplainer() : '',
    hasEchoDetail ? renderEchoToggle() + '\n' + renderEchoExplainer() : '',
    sectionHtml,
    // One list for the page: every section is the same series.
    renderPointsNote(sections[0]?.pointsNote, combinedDiscardsCaption(sections), sections[0]?.discardsNote),
    renderScoringCodeNotes(sections[0]?.scoringCodeNotes, codesUsed(sections), !!sections[0]?.highPoint),
  ].join('\n');
  const flagDefs =
    renderFlagDefs(collectReferencedCodes(sections), flagSvgByCode) + renderCourseChartDefs(sections, content);

  const chrome: DocumentChrome = {
    series: first.series,
    fleetName: options.pageName,
    leftLogoUrl: first.leftLogoUrl,
    rightLogoUrl: first.rightLogoUrl,
    leftUrl: first.leftUrl,
    rightUrl: first.rightUrl,
    ...(first.sponsors?.length ? { sponsors: first.sponsors } : {}),
    generatedAt: first.generatedAt,
    resultsFinal: first.resultsFinal,
    finalisedAt: first.finalisedAt,
    seriesIndexUrl: first.seriesIndexUrl,
    openInAppUrl: first.openInAppUrl,
    dataFileUrl: first.dataFileUrl,
    officials: first.officials,
    ...(options.seriesNote ? { seriesNote: options.seriesNote } : {}),
    ...(options.pageNote ? { pageNote: options.pageNote } : {}),
    // Any page of the set whose ratings came off the list carries the same
    // provenance; a combined page states it once.
    ...(() => {
      const src = sections.find((sec) => sec.ircRatingSource)?.ircRatingSource;
      return src ? { ircRatingSource: src } : {};
    })(),
  };
  return renderHtmlDocument(chrome, content, { fontPercent, hasNhcDetail, hasEchoDetail, flagDefs });
}

/** Chrome for the prize-sheet page (#240): the shared document fields without
 *  any per-fleet results data behind them. */
export type PrizesPageChrome = DocumentChrome;

/**
 * Render the prize sheet as one document (#240): each prize is a section —
 * name, eligibility summary, and its recipients table. Follows the SWPrize
 * precedent of a standalone prizes page rather than a table at the foot of
 * the results. Allocation warnings are deliberately NOT rendered: they are
 * authoring concerns (the Prizes tab shows them); the published sheet just
 * shows the places that could be awarded.
 *
 * The page also carries the prize-giving sheet, a view of it with an address
 * of its own (see {@link renderPrizeGivingSheet}).
 */
export function renderPrizesHtml(
  chrome: PrizesPageChrome,
  allocations: PrizeAllocation[],
  context: {
    fleets: Pick<Fleet, 'id' | 'name'>[];
    axes: SubdivisionAxis[];
    /** Show a Fleet column on recipient rows (multi-fleet series). */
    multiFleet: boolean;
    primaryPersonLabel?: PrimaryPersonLabel;
    /** The series' published competitor columns: the prize-giving sheet
     *  names a boat and a club only where the results already do. */
    enabledCompetitorFields?: CompetitorFieldKey[];
  },
  options?: { fontPercent?: number },
): string {
  const fontPercent = options?.fontPercent ?? 72;
  const nameHeader = PRIMARY_PERSON_LABEL_TEXT[context.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL];

  const prizes = allocations.map((a) => a.prize);
  const sections = allocations.map(({ prize, recipients }) => {
    const rows = recipients.map((r, i) => {
      const cells = [
        `<td class="${r.position <= 3 ? `rank${r.position}` : ''}">${esc(ordinal(r.position))}</td>`,
        `<td>${esc(r.standing.competitor.sailNumber)}</td>`,
        `<td>${esc(formatPrimaryNames(r.standing.competitor.names))}</td>`,
        ...(context.multiFleet ? [`<td>${esc(r.fleet.name)}</td>`] : []),
        `<td>${r.standing.rank}</td>`,
      ].join('');
      return `<tr class="${i % 2 === 0 ? 'odd' : 'even'}">${cells}</tr>`;
    });
    const header = [
      '<th>Place</th>',
      '<th>SailNo</th>',
      `<th>${esc(nameHeader)}</th>`,
      ...(context.multiFleet ? ['<th>Fleet</th>'] : []),
      '<th>Series rank</th>',
    ].join('');
    const table = recipients.length > 0
      ? `<div class="tablewrap"><table class="summarytable">
<thead><tr>${header}</tr></thead>
<tbody>
${rows.join('\n')}
</tbody>
</table></div>`
      : '<p>Not yet awarded.</p>';
    return `<h3>${esc(prize.name)}</h3>
<p class="prize-eligibility">${esc(describePrizeClauses(prize.clauses, context.fleets, context.axes, prizes))}</p>
${table}`;
  });

  const content = `<div class="prizesheet">\n${sections.join('\n')}\n</div>`;
  const sheet = renderPrizeGivingSheet(allocations, chrome, {
    nameHeader,
    showBoat: context.enabledCompetitorFields?.includes('boatName') ?? false,
    showClub: context.enabledCompetitorFields?.includes('club') ?? false,
  });
  return renderHtmlDocument(
    { ...chrome, fleetName: 'Prizes' },
    `<style>.prize-eligibility { color: #555; margin: -4px 0 10px 0; }</style>\n${content}${sheet ? `\n${sheet}` : ''}`,
    { fontPercent, hasNhcDetail: false, hasEchoDetail: false, flagDefs: '', prizeGiving: sheet !== '' },
  );
}

/**
 * The prize-giving sheet, rendered into the prize page and shown in place of
 * it under the `prizegiving` body class (the `#prize-giving` address). It is
 * printed for the people running the prize-giving, and has a section for each.
 *
 * The running order is for the compere: each prize in list order — the order
 * the scorer arranged for the ceremony — and its places as published, 1st
 * first, each row a box to tick as the prize is presented, then the place,
 * who to call up, the sail number and the club, set large enough to read at
 * arm's length. A prize nobody is eligible for says so, so the compere moves
 * on rather than calls a name that isn't there. Where a boat was passed over
 * because it already holds another prize, the sheet says so under the prize:
 * that is the question the compere gets asked from the floor.
 *
 * The by-boat list is for whoever lays out the prize table: every boat that
 * won anything, once, with all its prizes together — so its trophies can be
 * grouped and its skipper comes up once. Jon Eskdale's SWPrize offers the
 * same grouping to Sailwave users. It starts on a page of its own, since it
 * goes to a different person.
 *
 * Like the starters checklist, it drops the logos and headings for one line
 * naming the series, and says whether the results are final: a sheet printed
 * before the protest time is up should say it might change.
 */
function renderPrizeGivingSheet(
  allocations: PrizeAllocation[],
  chrome: Pick<DocumentChrome, 'series' | 'generatedAt' | 'resultsFinal' | 'finalisedAt'>,
  columns: { nameHeader: string; showBoat: boolean; showClub: boolean },
): string {
  if (allocations.every((a) => a.recipients.length === 0)) return '';
  const { nameHeader, showBoat, showClub } = columns;
  const nameById = new Map(allocations.map((a) => [a.prize.id, a.prize.name]));
  const who = (c: PrizeAllocation['recipients'][number]['standing']['competitor']) =>
    `${esc(formatPrimaryNames(c.names))}${showBoat && c.boatName ? `<span class="pgboat">${esc(c.boatName)}</span>` : ''}`;
  const club = (c: PrizeAllocation['recipients'][number]['standing']['competitor']) =>
    showClub ? `<td class="club">${esc(formatClubs(c.clubs))}</td>` : '';

  const running = allocations.map(({ prize, recipients, skipped }) => {
    const body = recipients.length > 0
      ? `<table class="pgtable" cellspacing="0" cellpadding="0" border="0">
<tbody>
${recipients
  .map(({ position, standing: { competitor: c } }) =>
    `<tr><td class="tick"></td><td class="place">${esc(ordinal(position))}</td><td class="name">${who(c)}</td><td class="sail">${esc(c.sailNumber)}</td>${club(c)}</tr>`)
  .join('\n')}
</tbody>
</table>`
      : '<p class="pgnone">Not awarded — no boat is eligible.</p>';
    const skips = skipped
      .map((s) =>
        `<p class="pgskip">Passed over: ${esc(formatPrimaryNames(s.standing.competitor.names))} (${esc(s.standing.competitor.sailNumber)}), ${esc(ordinal(s.place))} in ${esc(nameById.get(s.prizeId) ?? '')}</p>`)
      .join('\n');
    return `<section class="pgprize">
<h3 class="pghead">${esc(prize.name)}</h3>
${body}${skips ? `\n${skips}` : ''}
</section>`;
  });

  // Every boat with a prize, in the order the running order first calls it.
  const boats = new Map<string, { competitor: PrizeAllocation['recipients'][number]['standing']['competitor']; awards: string[] }>();
  for (const { prize, recipients } of allocations) {
    for (const { position, standing: { competitor } } of recipients) {
      const entry = boats.get(competitor.id) ?? { competitor, awards: [] };
      entry.awards.push(`${ordinal(position)} — ${prize.name}`);
      boats.set(competitor.id, entry);
    }
  }
  const byBoat = `<table class="pgtable pgboats" cellspacing="0" cellpadding="0" border="0">
<thead>
<tr><th></th><th>SailNo</th><th>${esc(nameHeader)}</th>${showClub ? '<th>Club</th>' : ''}<th>Prizes</th></tr>
</thead>
<tbody>
${[...boats.values()]
  .map(({ competitor: c, awards }) =>
    `<tr><td class="tick"></td><td class="sail">${esc(c.sailNumber)}</td><td class="name">${who(c)}</td>${club(c)}<td class="awards">${awards.map((a) => `<span>${esc(a)}</span>`).join('')}</td></tr>`)
  .join('\n')}
</tbody>
</table>`;

  const status = chrome.resultsFinal
    ? `Final results${chrome.finalisedAt ? `, declared ${formatDate(chrome.finalisedAt)}` : ''}`
    : chrome.generatedAt
      ? `Provisional results as of ${provisionalAsOf(chrome.generatedAt)}`
      : '';
  return `<div class="pgsheet">
<div class="pgident">
<span class="pgfor">${esc(chrome.series.name)}${chrome.series.venue ? ` — ${esc(chrome.series.venue)}` : ''}</span>
${status ? `<span class="pgstatus">${esc(status)}</span>` : ''}
</div>
<h2 class="pgsection">Running order</h2>
${running.join('\n')}
<h2 class="pgsection pgbyboat">By boat</h2>
${byBoat}
</div>`;
}

/** The stylesheet for the prize-giving sheet. Each prize in the running
 *  order is a table of its own, so the name takes a fixed share of the width
 *  and the sail numbers stand in one column down the page. As with the starters
 *  checklist, the sheet is a view of the page rather than its print-media
 *  alter ego: under the body class it replaces the prize page on screen as
 *  well as on paper, so the browser's own Print, from a phone's share sheet
 *  or anywhere else, prints the sheet with no script involved. Print adds
 *  only the pagination — a prize kept whole, the by-boat list on a fresh
 *  page — and hides the footer, which is the way back on screen. The line
 *  naming the series wraps on a phone, the results status dropping beneath
 *  it, rather than pushing the page wider than the screen. */
function renderPrizeGivingCss(): string {
  return `.pgsheet { display: none; }
body.prizegiving .pgsheet { display: block; text-align: left; max-width: 190mm; margin: 0 auto; }
body.prizegiving .prizesheet, body.prizegiving .caption, body.prizegiving > h2, body.prizegiving h3.seriestitle, body.prizegiving .seriesofficials, body.prizegiving .pagenotes, body.prizegiving table.headertable, body.prizegiving .sponsors { display: none; }
.pgback { display: none; }
body.prizegiving .pgback { display: inline; }
body.prizegiving .pglink { display: none; }
.pgsheet p { text-align: left; }
.pgident { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 1mm 6mm; margin: 0 0 4mm 0; font-size: 10pt; }
.pgident .pgfor { font-weight: 600; }
.pgident .pgstatus { flex: 0 1 auto; color: #333; }
h2.pgsection { font-size: 15pt; margin: 6mm 0 1mm 0; }
.pgprize { margin: 0 0 5mm 0; }
h3.pghead { font-size: 13pt; margin: 3mm 0 1mm 0; color: #1a1a1a; }
table.pgtable { width: 100%; margin: 0; border: 0; }
table.pgtable th { background: none; color: #555; font-size: 9pt; font-weight: 600; text-align: left; border: 0; border-bottom: 0.3mm solid #999; padding: 1mm 1.5mm; }
table.pgtable td { border: 0; border-bottom: 0.3mm solid #999; padding: 1.6mm 1.5mm; vertical-align: middle; font-size: 13pt; line-height: 1.2; }
table.pgtable td.place { font-weight: 700; white-space: nowrap; width: 1%; }
table.pgtable td.name { font-weight: 600; }
.pgprize table.pgtable td.name { width: 45%; }
table.pgtable td.name .pgboat { display: block; font-size: 10pt; font-weight: 400; color: #333; }
table.pgtable td.sail { white-space: nowrap; font-variant-numeric: tabular-nums; width: 1%; }
table.pgtable td.club { font-size: 10pt; color: #333; }
table.pgtable td.awards { font-size: 11pt; }
table.pgtable td.awards span { display: block; }
table.pgtable td.tick { width: 5mm; padding-left: 0; }
table.pgtable td.tick::before { content: ""; display: block; width: 5mm; height: 5mm; border: 0.4mm solid #1a1a1a; box-sizing: border-box; }
.pgnone { font-size: 11pt; color: #555; margin: 1mm 0 0 0; }
.pgskip { font-size: 10pt; color: #444; margin: 1.5mm 0 0 0; }
@media print {
  body.prizegiving .credit, .pgnav { display: none; }
  .pgprize { break-inside: avoid; }
  h2.pgbyboat { break-before: page; }
  table.pgboats tr { break-inside: avoid; }
}
`;
}

/** The prize-giving sheet's page box, switched on with the view — see
 *  {@link renderStartersPageCss}. */
function renderPrizeGivingPageCss(): string {
  return `<style id="prizegiving-page" media="not all" type="text/css">@page { margin: 10mm; }</style>`;
}

/** The links between the prize page and the prize-giving sheet, on a line of
 *  their own above the credit, like the starters checklist's. */
function renderPrizeGivingButton(): string {
  return `<p class="pgnav"><a class="pglink" href="#prize-giving">Prize-giving sheet</a><a class="pgback" href="#prizes">Back to the prizes</a></p>\n`;
}

/** Chrome for the competitor-list page: the shared document fields, with no
 *  results data behind them. */
export type CompetitorListPageChrome = DocumentChrome;

/** One entry on the competitor list. Deliberately the competitor's own fields
 *  and nothing derived from racing — this page exists to be published before
 *  race one, when no result exists to derive anything from. */
export interface CompetitorListRow {
  /** The competitor this row is. Never rendered: the published results API
   *  derives each competitor's public id from it. */
  competitorId?: string;
  sailNumber: string;
  bowNumber?: string;
  entryNumber?: string;
  tallyNumber?: string;
  boatName?: string;
  boatClass?: string;
  /** Primary person(s), labelled per `primaryPersonLabel`. */
  names: string[];
  owners?: string[];
  helms?: string[];
  crewNames?: string[];
  clubs?: string[];
  nationality?: string;
  worldSailingId?: string;
  subdivisions?: Record<string, string>;
  customFields?: Record<string, string>;
  gender?: 'M' | 'F' | '';
  age?: number | null;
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

/**
 * Render the competitor list — the entry list, publishable before any race has
 * been sailed (#423). Sailwave publishes the same thing as a "Competitor List"
 * report, and it is what competitors and their families read in the run-up to
 * an event.
 *
 * Every column except sail number and the primary person is optional: the set
 * comes from the series' `enabledCompetitorFields`, and each is suppressed
 * when no entry fills it, exactly as the results tables treat Club and Nat.
 * That set is decided once across the whole page rather than per table, so
 * every table carries the same columns and they line up down the page.
 *
 * Nothing here is derived from results. No rank, no points, no discards, and
 * none of the standings caption's "Sailed: 0" framing, which reads as a
 * failure rather than as a list of who is coming.
 */
export function renderCompetitorListHtml(
  chrome: CompetitorListPageChrome,
  groups: CompetitorListGroup[],
  context: {
    enabledCompetitorFields: CompetitorFieldKey[];
    subdivisionAxes?: SubdivisionAxis[];
    customFields?: CustomField[];
    resultsColumns?: ResultsColumn[];
    primaryPersonLabel?: PrimaryPersonLabel;
    multiPersonFields?: MultiPersonFieldKey[];
    /** Show the Fleet column; set when the page is one table and the series
     *  has more than one fleet. */
    multiFleet: boolean;
    /** Distinct boats on the page. A boat entered in two classes appears on
     *  both tables but is one entry, so the count can't be read off the rows.
     *  Defaults to the row count, which is right whenever the page is one
     *  table. */
    entryCount?: number;
    flagSvgByCode?: Readonly<Record<string, NationalFlag>>;
    /** The starters checklist's tables, when the page is to carry one. */
    checklist?: ChecklistTable[];
    /** The sign in/out sheet, when the page is to carry one. */
    signInOut?: SignInOutSheet;
  },
  options?: { fontPercent?: number },
): string {
  const fontPercent = options?.fontPercent ?? 72;
  const { multiFleet, flagSvgByCode } = context;
  const tables = groups.filter((g) => g.rows.length > 0);
  const rows = tables.flatMap((g) => g.rows);

  // The columns are decided once across the whole page rather than per
  // table, so every table carries the same columns and they line up down the
  // page.
  const columns = tableColumns(context, 'entries', rows.map(entryColumnRow), { multiFleet });
  const showNationality = columns.some((c) => c.key === 'nationality');
  const showsWorldSailingId = columns.some((c) => c.key === 'worldSailingId');
  const headerCells = columns.map(columnHeaderCell);
  const cols = columns.map((c) => `<col class="${columnClass(c.key)}" />`);

  // A boat that isn't entered in the column's fleet is dashed; one that is
  // entered but holds no rating yet is left blank, which is the state a
  // scorer is chasing a certificate for.
  const ratingCell = (value: string | null | undefined): string =>
    value == null
      ? '<td class="ratingcell notentered">—</td>'
      : `<td class="ratingcell">${esc(value)}</td>`;

  const renderTable = (group: CompetitorListGroup): string => {
    const body = group.rows
      .map((r, i) =>
        [
          `<tr class="${i % 2 === 0 ? 'odd' : 'even'} summaryrow">`,
          ...columns.map((c) =>
            renderCompetitorCell(c, entryCellRow(r), { rankCell: '<td></td>', showsWorldSailingId, flagSvgByCode }),
          ),
          ...group.ratingColumns.map((_, ci) => ratingCell(r.ratings?.[ci])),
          '</tr>',
        ].join('\n'),
      )
      .join('\n');
    const count = group.rows.length;
    const heading = group.heading
      ? `<h3 class="grouptitle">${esc(group.heading)} <span class="groupcount">${count} ${count === 1 ? 'entry' : 'entries'}</span></h3>\n`
      : '';
    return `${heading}<div class="tablewrap"><table class="summarytable" cellspacing="0" cellpadding="0" border="0">
<colgroup>
${[...cols, ...group.ratingColumns.map(() => '<col class="ratingcol" />')].join('\n')}
</colgroup>
<thead>
<tr class="titlerow">
${[...headerCells, ...group.ratingColumns.map((label) => `<th>${esc(label)}</th>`)].join('\n')}
</tr>
</thead>
<tbody>
${body}
</tbody>
</table></div>`;
  };

  // The entry count, and nothing else. The standings caption's companions
  // (sailed, discards, to count) are all zero before racing and say only that
  // nothing has happened yet.
  const caption = `<div class="caption">Entries: ${context.entryCount ?? rows.length}</div>`;
  const content = tables.length > 0
    ? `${caption}\n${tables.map(renderTable).join('\n')}`
    : '<p>No entries yet.</p>';

  const flagDefs = showNationality
    ? renderFlagDefs(
        [...new Set(rows.map((r) => r.nationality).filter((c): c is string => !!c))].sort(),
        flagSvgByCode,
      )
    : '';

  const starters = renderStartersChecklist(context.checklist ?? [], chrome.series);
  const signInOut = context.signInOut ? renderSignInOutSheet(context.signInOut, chrome.series) : '';

  return renderHtmlDocument(
    { ...chrome, fleetName: 'Competitor List' },
    `${content}${starters ? `\n${starters}` : ''}${signInOut ? `\n${signInOut}` : ''}`,
    { fontPercent, hasNhcDetail: false, hasEchoDetail: false, flagDefs, startersChecklist: starters !== '', signInOutSheet: signInOut !== '' },
  );
}

export type SchedulePageChrome = DocumentChrome;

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

/** A local `YYYY-MM-DD` read as that calendar day, whatever zone the page is
 *  rendered in: noon UTC, so no offset can move it to the day either side. */
function calendarDay(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`);
}

/** A gun as a reader scans for it: `10:55`, the seconds only when set. */
function gunText(time: string): string {
  return time.endsWith(':00') ? time.slice(0, 5) : time;
}

/**
 * Render the Schedule page (ADR-014, Decision 4): the series' races by date,
 * grouped by month, sailed or not. Each row is the day, the race and its
 * name, and each start's gun and fleets; a sailed race links to its results.
 * A dated list rather than a month grid — a weekly series would leave a grid
 * mostly empty, and a list reads on a phone.
 *
 * It is a page like any other: it says what it said when it was published,
 * so a race sailed since still reads as to come until the Schedule is
 * published again.
 */
export function renderScheduleHtml(
  chrome: SchedulePageChrome,
  rows: ScheduleRow[],
  options?: { fontPercent?: number },
): string {
  const fontPercent = options?.fontPercent ?? 72;
  const months = new Map<string, ScheduleRow[]>();
  for (const row of rows) {
    const key = row.date ? row.date.slice(0, 7) : '';
    const list = months.get(key) ?? [];
    list.push(row);
    months.set(key, list);
  }
  const monthHeading = (key: string): string =>
    key
      ? calendarDay(`${key}-01`).toLocaleDateString('en-IE', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      : 'Not yet dated';
  const dayText = (date: string | null): string =>
    date
      ? calendarDay(date).toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
      : '';
  const startsText = (starts: ScheduleRow['starts']): string =>
    starts
      .map((st) => {
        const fleets = st.fleetNames.map(esc).join(', ');
        return st.time
          ? `<span class="gun"><span class="mono">${esc(gunText(st.time))}</span>${fleets ? ` ${fleets}` : ''}</span>`
          : `<span class="gun">${fleets || 'Start'} <span class="tbc">time to be confirmed</span></span>`;
      })
      .join('<br>');

  const tables = [...months.entries()]
    .map(([key, list]) => {
      const body = list
        .map((row, i) => {
          const race = `R${row.race}${row.name ? ` <span class="racename">${esc(row.name)}</span>` : ''}`;
          const results = row.sailed
            ? row.resultsHref
              ? `<a href="${esc(row.resultsHref)}">Results</a>`
              : 'Sailed'
            : '';
          return `<tr class="${i % 2 === 0 ? 'odd' : 'even'}"><td class="day">${esc(dayText(row.date))}</td><td>${race}</td><td>${startsText(row.starts)}</td><td class="results">${results}</td></tr>`;
        })
        .join('\n');
      return `<h3 class="month">${esc(monthHeading(key))}</h3>
<div class="tablewrap"><table class="summarytable schedule" cellspacing="0" cellpadding="0" border="0">
<tr class="titlerow"><th>Date</th><th>Race</th><th>Start</th><th></th></tr>
${body}
</table></div>`;
    })
    .join('\n');

  const style = `<style>
table.schedule td.day {white-space: nowrap;}
table.schedule .racename {color: #555;}
table.schedule .gun {white-space: nowrap;}
table.schedule .tbc {color: #777; font-size: 0.9em;}
table.schedule td.results {white-space: nowrap;}
h3.month {color: #073358; margin: 1.2em 0 0.4em;}
</style>`;
  const content = rows.length > 0
    ? `${style}\n${tables}`
    : '<p>No races are scheduled yet.</p>';

  return renderHtmlDocument(
    { ...chrome, fleetName: 'Schedule' },
    content,
    { fontPercent, hasNhcDetail: false, hasEchoDetail: false, flagDefs: '' },
  );
}

/**
 * The starters checklist, rendered into the competitor-list page but shown
 * only when it is printed as one (the `starters` body class, set by the
 * footer button for the duration of the print). One table per start, each
 * row a box to tick as the boat arrives in the starting area, the sail
 * number, the boat name when the series records one, the helm in smaller
 * grey type, and blank ruled space to write on.
 *
 * The box leads the row, so the boxes stand in one column down the left edge
 * and the recorder ticks down it. The number is right-aligned against the
 * name rather than left-aligned after the box, which reads the number and
 * the boat it belongs to as one thing and leaves the ragged space a column
 * of unequal numbers has to have between the box and the number, where it
 * is not between anything.
 *
 * It is a working sheet, so it is built around what the recorder writes on
 * it as much as what is printed on it. Boats turn up under a number other
 * than the one they entered under, and boats enter too late to be on the
 * sheet at all; both have to be recorded on the committee boat and read back
 * when the results are scored. So each row ends in blank space, each start's
 * table ends in spare rows a boat nobody expected can be written into, and
 * the sheet ends in a ruled block for everything that belongs to the day
 * rather than to a boat.
 *
 * That space is paid for by everything the sheet does not need: the print
 * stylesheet drops the club logos, the page title and the series heading in
 * favour of one line naming the series and leaving Date, Race(s) and
 * Recorder blank to fill, since the entry list cannot know which race day it
 * is being printed for and the sheet is filed and read back afterwards.
 *
 * The recorder is on a moving committee boat, so the sail number is set
 * large; and a recorder switching pages while boats mill around loses the
 * boat they were looking for, so the sheet is laid out in two columns a page
 * and planned here rather than left to the browser's column flow, which
 * neither knows where the page ends nor can trade a spare row for one. The
 * plan (`planChecklistSheet`) keeps every start on one page, and sets the
 * sheet a little tighter when that saves printing a page for a few rows.
 */
function renderStartersChecklist(tables: ChecklistTable[], series: { name: string; venue: string }): string {
  const populated = tables.filter((t) => t.boats.length > 0);
  if (populated.length === 0) return '';
  const sheet = planChecklistSheet(populated.map((t) => ({ boats: t.boats.length, headed: t.heading !== null })));
  const level = CHECKLIST_DENSITIES.indexOf(sheet.density);

  const piece = ({ table, from, to }: ChecklistPiece): string => {
    const t = populated[table];
    // The class only on a table of mixed boats, where it tells one from
    // another: on a one-design start it repeats the heading down the page,
    // in the width a changed sail number is written into.
    const showClass = boatClassDistinguishes(t.boats.map((b) => b.boatClass));
    const showName = t.boats.some((b) => !!b.boatName);
    const showPerson = t.boats.some((b) => !!b.person);
    const showBoat = showClass || showName || showPerson;
    // The helm last, smaller and in grey: a second way to tell the boat,
    // for a race team that knows its sailors, which must not compete with
    // the number the recorder ticks against. On the row's one line, so the
    // row stays the height the sheet was planned with.
    const boatCell = (b: ChecklistBoat) => {
      const cls = showClass && b.boatClass ? `<b class="boatclass">${esc(b.boatClass)}</b>` : '';
      const name = showName && b.boatName ? esc(b.boatName) : '';
      const boat = `${cls}${cls && name ? ' · ' : ''}${name}`;
      const person = b.person ? `<span class="person">${esc(b.person)}</span>` : '';
      return `<td class="boat"><span>${boat}${boat && person ? ' ' : ''}${person}</span></td>`;
    };
    const rows: string[] = [];
    for (let r = from; r < to; r++) {
      const b = t.boats[r];
      // Past the listed boats, room for the ones that are not on the list: a
      // very late entry, or one the recorder is told about on the water.
      // Ruled and boxed like the rest, under the start it belongs to, rather
      // than written in the margin.
      rows.push(
        b
          ? `<tr><td class="tick"></td><td class="sail">${esc(b.sailNumber)}</td>${showBoat ? boatCell(b) : ''}<td class="write"></td></tr>`
          : `<tr class="spare"><td class="tick"></td><td></td>${showBoat ? '<td></td>' : ''}<td></td></tr>`,
      );
    }
    // The start's name heads every part of its table, so a table that runs
    // on into the next column is still named there: a column of boats under
    // no name tells the recorder nothing about which start they are.
    const head =
      t.heading !== null
        ? `<thead>\n<tr><th class="startershead" colspan="${showBoat ? 4 : 3}">${esc(t.heading)}</th></tr>\n</thead>\n`
        : '';
    return `<section class="startersstart">
<table class="starterstable${showBoat ? '' : ' noboat'}" cellspacing="0" cellpadding="0" border="0">
${head}<tbody>
${rows.join('\n')}
</tbody>
</table>
</section>`;
  };

  const notes = `<div class="startersnotes">
<span class="startersnoteslabel">Notes</span>
${Array.from({ length: sheet.density.noteLines }, () => '<div class="startersrule"></div>').join('\n')}
</div>`;
  const blank = (label: string) => `<span class="startersblank">${label} <i></i></span>`;
  const ident = `<div class="startersident">
<span class="startersfor">${esc(series.name)}${series.venue ? ` — ${esc(series.venue)}` : ''}</span>
<span class="startersblanks">${blank('Date')}${blank('Race(s)')}${blank('Recorder')}</span>
</div>
`;
  const pages = sheet.pages.map(
    (columns, i) => `<div class="starterspage">
${i === 0 ? ident : ''}<div class="starterscols">
${columns.map((c) => `<div class="starterscol">\n${[...c.pieces.map(piece), ...(c.notes ? [notes] : [])].join('\n')}\n</div>`).join('\n')}
</div>
</div>`,
  );
  return `<div class="starterslist starters-d${level}">
${pages.join('\n')}
</div>`;
}

/** The stylesheet for the starters checklist.
 *
 *  The sheet is a view of the page, not a print-media alter ego of it: under
 *  the `starters` body class it replaces the entry list on screen as well as
 *  on paper, hiding everything the sheet is not — the entry list, and the
 *  page header with its logos and series heading, whose 40mm the sheet
 *  spends on writing space instead. Seeing it before printing it is worth
 *  having on its own — a working sheet is meant to be checked — and it is
 *  what lets the browser's own Print, from an iPhone share sheet or
 *  anywhere else, print the right document with no script involved.
 *
 *  The footer survives on screen, because it carries the way back to the
 *  entry list; print hides it with the rest.
 *
 *  Two columns rather than three: a column has to be wide enough to leave
 *  blank space after the boat name, which is where the number a boat
 *  actually turned up under gets written. On a screen too narrow for two the
 *  columns stack.
 *
 *  Every height is fixed, in millimetres, from the figures the sheet was
 *  planned with, one block per density: a row the browser sized from its
 *  text would not be the row the plan counted on. */
function renderStartersChecklistCss(): string {
  const { identMm, noteLabelMm, noteLineMm } = CHECKLIST_PAGE;
  const densities = CHECKLIST_DENSITIES.map((d, i) => {
    const s = `.starters-d${i}`;
    // A pixel off the cell for the rule under it, which the browser draws
    // whole and adds to the row however the cell is boxed.
    return `${s} table.starterstable td { height: calc(${d.rowMm}mm - 1px); }
${s} table.starterstable td.sail { font-size: ${d.sailPt}pt; }
${s} table.starterstable th.startershead { height: ${d.headMm}mm; }
${s} table.starterstable td.tick { width: ${d.tickMm}mm; }
${s} table.starterstable td.tick::before { width: ${d.tickMm}mm; height: ${d.tickMm}mm; }
${s} .starterscol > * + * { margin-top: ${d.gapMm}mm; }
`;
  }).join('');
  return `.starterslist { display: none; }
body.starters .starterslist { display: block; text-align: left; }
body.starters .caption, body.starters .tablewrap, body.starters h3.grouptitle, body.starters > h2, body.starters h3.seriestitle, body.starters .seriesofficials, body.starters .pagenotes, body.starters table.headertable, body.starters .sponsors { display: none; }
.startersback { display: none; }
body.starters .startersback { display: inline; }
body.starters .starterslink { display: none; }
.startersident { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 2mm 6mm; margin: 0 0 4mm 0; font-size: 10pt; }
@media print {
  .startersident { flex-wrap: nowrap; height: ${identMm - 4}mm; overflow: hidden; }
}
.startersident .startersfor { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.startersident .startersblanks { flex: none; color: #333; }
.startersident .startersblank { margin-left: 4mm; white-space: nowrap; display: inline-block; }
.startersident .startersblank i { display: inline-block; width: 18mm; border-bottom: 0.3mm solid #666; }
@media print, (min-width: 640px) {
  .starterscols { display: grid; grid-template-columns: 1fr 1fr; column-gap: 6mm; align-items: start; }
}
@media screen {
  .starterspage + .starterspage { margin-top: 8mm; padding-top: 6mm; border-top: 0.3mm dashed #999; }
}
table.starterstable { width: 100%; margin: 0; border: 0; }
table.starterstable th.startershead { box-sizing: border-box; background: none; color: #1a1a1a; font-size: 12pt; font-weight: 700; text-align: left; vertical-align: bottom; border: 0; padding: 0 0 1.2mm 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
table.starterstable td { box-sizing: border-box; border: 0; border-bottom: 0.3mm solid #999; padding: 0 1mm; vertical-align: middle; font-size: 13pt; line-height: 1.1; }
table.starterstable td.sail { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; width: 1%; }
/* The boat cell's width comes out of the slack before the number, not the
   space to write in: wide enough for a class and a helm's name on A4. */
table.starterstable td.boat { font-size: 9pt; color: #333; width: 44%; padding-left: 2mm; }
table.starterstable td.boat > span { display: block; width: 0; min-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
table.starterstable td.boat b.boatclass { font-weight: 600; color: #1a1a1a; }
table.starterstable td.boat span.person { font-size: 8pt; color: #6b6b6b; }
table.starterstable td.write { width: 26%; }
table.starterstable.noboat td.write { width: auto; }
table.starterstable td.tick { padding: 0 1mm 0 0; box-sizing: content-box; }
table.starterstable td.tick::before { content: ""; display: block; border: 0.4mm solid #1a1a1a; box-sizing: border-box; }
.startersnotes .startersnoteslabel { display: block; box-sizing: border-box; height: ${noteLabelMm}mm; padding-top: 1mm; font-size: 10pt; font-weight: 600; }
.startersnotes .startersrule { box-sizing: border-box; height: ${noteLineMm}mm; border-bottom: 0.3mm solid #999; }
${densities}/* Paper only: one planned page to a sheet of paper, and the footer that
   is the way back to the entry list on screen and nothing on paper. */
@media print {
  body.starters .credit, .startersnav { display: none; }
  body.starters { margin: 0; }
  .starterspage + .starterspage { break-before: page; }
}
`;
}

/** The page box the checklist prints in: A4, the page the sheet is planned
 *  for, inside tighter margins than the results pages, because a working
 *  sheet wants the paper. `@page` cannot be qualified by a body class, so it
 *  rides in its own stylesheet switched on when the checklist view is
 *  entered — at navigation time, not print time, so that whatever prints the
 *  page afterwards gets the right page box. */
function renderStartersPageCss(): string {
  return `<style id="starters-page" media="not all" type="text/css">@page { size: A4; margin: 8mm; }</style>`;
}

/** The links between the entry list and the checklist, on a line of their
 *  own above the credit — a page action, not part of who made the page. An
 *  address rather than a print trigger: the sheet is a view of the page, so
 *  the browser's own Print prints whichever of the two is showing. */
function renderStartersButton(): string {
  return `<p class="startersnav"><a class="starterslink" href="#starters">Starters checklist</a><a class="startersback" href="#entries">Back to the entry list</a></p>\n`;
}

/** Reflects the `#starters` fragment into the `starters` body class, the
 *  sheet's own tighter page box, and the document title — so a PDF saved
 *  from the checklist view is named after the sheet.
 *
 *  All of it runs on navigation, none of it on printing. The version this
 *  replaced added the class and called `window.print()` in one go and undid
 *  the lot on `afterprint`; on WebKit neither end of that is dependable, and
 *  an iPhone tapping the button got the ordinary entry list out of the share
 *  sheet instead. Printing now has nothing to do with script: the page is
 *  already the sheet. */
function renderStartersScript(): string {
  return renderSheetViewScript({ fragment: 'starters', bodyClass: 'starters', pageCssId: 'starters-page', title: 'Starters checklist' });
}

/** The same reflection for any sheet that is a view of its page: the
 *  fragment that addresses it, the body class its stylesheet keys on, its
 *  page-box stylesheet, and what a PDF saved from it is called. */
function renderSheetViewScript(view: { fragment: string; bodyClass: string; pageCssId: string; title: string }): string {
  return `<script>(function(){
var title=document.title;
var h1=document.querySelector('h1');
var pageCss=document.getElementById('${view.pageCssId}');
var shown=false;
function apply(){
  var on=location.hash==='#${view.fragment}';
  document.body.classList.toggle('${view.bodyClass}',on);
  if(pageCss)pageCss.media=on?'print':'not all';
  if(on)document.title='${view.title}'+(h1?' \\u2014 '+h1.textContent:'');
  else if(shown)document.title=title;
  shown=on;
}
apply();
window.addEventListener('hashchange',apply);
})();</script>`;
}

/**
 * The sign in/out sheet, rendered into the competitor-list page and shown as
 * a view of it (the `signinout` body class, from the `#sign-in-out`
 * fragment), as the starters checklist is. One row per boat — sail number,
 * class, who signs, and room to sign — under a heading per fleet.
 *
 * It is one table rather than one per fleet. The column headings are printed
 * once, across the top of the page, and again on each later page; the fleet
 * names are rows of their own between the fleets. Each fleet is a body of the
 * one table, so the columns line up all the way down.
 *
 * The office prints it once to sign out and, at clubs that keep both halves,
 * again to sign back in. The two copies look the same on the desk, so the
 * top line carries a box for each and the club ticks one, beside a blank for
 * the date: the list is printed ahead of the day and filed afterwards.
 */
function renderSignInOutSheet(sheet: SignInOutSheet, series: { name: string; venue: string }): string {
  const tables = sheet.tables.filter((t) => t.rows.length > 0);
  if (tables.length === 0) return '';
  const { showClass } = sheet;
  const span = showClass ? 4 : 3;
  const bodies = tables.map((t) => {
    const head = t.heading !== null ? `<tr class="signfleet"><th colspan="${span}">${esc(t.heading)}</th></tr>\n` : '';
    const rows = t.rows
      .map((r) =>
        `<tr><td class="signsail">${esc(r.sailNumber)}</td>${showClass ? `<td class="signclass">${esc(r.boatClass ?? '')}</td>` : ''}<td class="signperson">${esc(r.person)}</td><td class="signsig"></td></tr>`)
      .join('\n');
    // A short fleet stays on one page, so it is never split from its own
    // heading; a long one may break, and the column headings repeat above it.
    return `<tbody${t.rows.length <= SIGN_KEEP_WHOLE_ROWS ? ' class="keep"' : ''}>\n${head}${rows}\n</tbody>`;
  });
  return `<div class="signsheet">
<div class="signident">
<span class="signtitle">Sign in/out sheet</span>
<span class="signfor">${esc(series.name)}${series.venue ? ` — ${esc(series.venue)}` : ''}</span>
<span class="signblanks"><span class="signbox">Out</span><span class="signbox">In</span><span class="signdate">Date <i></i></span></span>
</div>
<table class="signtable" cellspacing="0" cellpadding="0" border="0">
<thead>
<tr><th class="signsail">Sail No</th>${showClass ? '<th class="signclass">Class</th>' : ''}<th class="signperson">${esc(sheet.personHeader)}</th><th class="signsig">Signature</th></tr>
</thead>
${bodies.join('\n')}
</table>
</div>`;
}

/** How short a fleet has to be to be kept off a page boundary. */
const SIGN_KEEP_WHOLE_ROWS = 12;

/** The stylesheet for the sign in/out sheet: a view of the page, like the
 *  starters checklist, replacing the entry list and its header on screen and
 *  on paper. Rows are tall enough to sign in, and the signature takes all
 *  the width the other columns leave. */
function renderSignInOutCss(): string {
  return `.signsheet { display: none; }
body.signinout .signsheet { display: block; text-align: left; max-width: 194mm; margin: 0 auto; }
body.signinout .caption, body.signinout .tablewrap, body.signinout h3.grouptitle, body.signinout > h2, body.signinout h3.seriestitle, body.signinout .seriesofficials, body.signinout .pagenotes, body.signinout table.headertable, body.signinout .sponsors { display: none; }
.signback { display: none; }
body.signinout .signback { display: inline; }
body.signinout .signlink, body.signinout .startersnav, body.starters .signnav, body.prizegiving .signnav { display: none; }
.signident { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2mm 4mm; margin: 0 0 3mm 0; font-size: 10pt; }
.signident .signtitle { font-size: 15pt; font-weight: 700; }
.signident .signfor { font-weight: 600; flex: 1 1 50mm; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.signident .signblanks { white-space: nowrap; color: #333; }
.signident .signbox { margin-left: 3mm; }
.signident .signbox::before { content: ""; display: inline-block; width: 4.5mm; height: 4.5mm; border: 0.4mm solid #1a1a1a; box-sizing: border-box; vertical-align: -0.8mm; margin-right: 1.5mm; }
.signident .signdate { margin-left: 4mm; }
.signident .signdate i { display: inline-block; width: 22mm; border-bottom: 0.3mm solid #666; }
table.signtable { width: 100%; margin: 0; border: 0; border-collapse: collapse; table-layout: fixed; }
table.signtable thead th { background: none; color: #555; font-size: 9pt; font-weight: 600; text-align: left; border: 0; border-bottom: 0.5mm solid #1a1a1a; padding: 1mm 2mm; }
table.signtable tr.signfleet th { background: none; color: #1a1a1a; font-size: 12pt; font-weight: 700; text-align: left; border: 0; border-bottom: 0.3mm solid #999; padding: 2.5mm 0 1mm 0; }
table.signtable td { border: 0; border-bottom: 0.3mm solid #999; height: 8.5mm; padding: 0 2mm; vertical-align: middle; font-size: 12pt; line-height: 1.1; }
table.signtable .signsail { width: 22mm; text-align: right; }
table.signtable td.signsail { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
table.signtable .signclass { width: 26mm; }
table.signtable td.signclass { font-size: 10pt; color: #333; }
table.signtable .signperson { width: 38%; }
table.signtable td.signclass, table.signtable td.signperson { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
table.signtable td.signsig { border-left: 0.3mm solid #ccc; }
table.signtable thead th { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* A phone: the paper's fixed widths leave the signature column no room, so
   the columns share the width instead, in smaller type. */
@media screen and (max-width: 640px) {
  table.signtable td { font-size: 10pt; height: 9mm; padding: 0 1mm; }
  table.signtable thead th { padding: 1mm; }
  table.signtable .signsail { width: 18%; }
  table.signtable .signclass { width: 20%; }
  table.signtable .signperson { width: 32%; }
  table.signtable td.signclass { font-size: 8pt; }
}
@media print {
  body.signinout .credit, .signnav { display: none; }
  table.signtable tbody.keep { break-inside: avoid; }
  table.signtable tr.signfleet { break-after: avoid; }
}
`;
}

/** The sheet's page box, switched on with the view — see
 *  {@link renderStartersPageCss}. */
function renderSignInOutPageCss(): string {
  return `<style id="signinout-page" media="not all" type="text/css">@page { size: A4 portrait; margin: 8mm; }</style>`;
}

/** The links between the entry list and the sheet, on a line of their own
 *  beside the starters checklist's. */
function renderSignInOutButton(): string {
  return `<p class="signnav"><a class="signlink" href="#sign-in-out">Sign in/out sheet</a><a class="signback" href="#entries">Back to the entry list</a></p>\n`;
}

/** The full HTML document around already-rendered section content: styles,
 *  header logos + series title, the provisional stamp, the page heading, the
 *  footer credit line, and the NHC/ECHO toggle scripts when the content
 *  carries their columns. */
export function renderHtmlDocument(
  chrome: DocumentChrome,
  content: string,
  flags: { fontPercent: number; hasNhcDetail: boolean; hasEchoDetail: boolean; flagDefs: string; startersChecklist?: boolean; signInOutSheet?: boolean; prizeGiving?: boolean },
): string {
  const { series, fleetName, leftLogoUrl, rightLogoUrl, leftUrl, rightUrl, sponsors, generatedAt, resultsFinal, finalisedAt, seriesIndexUrl, openInAppUrl, dataFileUrl, officials, seriesNote, pageNote, ircRatingSource, scoringNotesUrl, hidePageHeading, omitFooterDataLinks } = chrome;
  const footerDataLinks = !omitFooterDataLinks && !scoringNotesUrl;
  const notesLink = scoringNotesUrl
    ? ` <span class="noteslink">&middot; <a href="${esc(scoringNotesUrl)}">Scoring notes</a></span>`
    : '';
  const { fontPercent, hasNhcDetail, hasEchoDetail, flagDefs, startersChecklist, signInOutSheet, prizeGiving } = flags;
  const titleSuffix = fleetName ? ` \u2014 ${esc(fleetName)}` : '';
  const title = `Results for ${series.name}${series.venue ? ' at ' + series.venue : ''}${
    fleetName ? ' \u2014 ' + fleetName : ''
  }`;
  const description = `${resultsFinal ? 'Final' : 'Provisional'} results for ${series.name}${
    series.venue ? ` at ${series.venue}` : ''
  }${fleetName ? ` \u2014 ${fleetName}` : ''}.`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="X-UA-Compatible" content="IE=edge,chrome=1">
<meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate">
<meta name="description" content="${esc(description)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Results for ${esc(series.name)}${series.venue ? ' at ' + esc(series.venue) : ''}${titleSuffix}</title>
${renderOpenGraphTags(title, description)}
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="205 205 840 840"><path fill="#fb3a3b" d="M551,757.3c-5.6-11.7-3.5-26.2,6.2-35.9,12.4-12.4,32.4-12.4,44.7,0,12.4,12.4,12.4,32.4,0,44.7-9.7,9.7-24.2,11.8-35.9,6.2l-125.9,125.9c29.4-.8,58.5-.7,87.4.3l191.1-191.1c-5.6-11.7-3.5-26.2,6.2-35.9,12.4-12.4,32.4-12.4,44.7,0,12.4,12.4,12.4,32.4,0,44.7-9.7,9.7-24.2,11.8-35.9,6.2l-177.3,177.3c33.3,1.8,66.2,4.7,98.7,8.8l59.9-59.9c-5.6-11.7-3.5-26.2,6.2-35.9,12.4-12.4,32.4-12.4,44.7,0,12.4,12.4,12.4,32.4,0,44.7-9.7,9.7-24.2,11.8-35.9,6.2l-48.4,48.4c87.3,12.9,171.9,34.6,253.4,65.8-95.4-229.3-112.6-465-9.6-706L315.1,906.2c31.6-3.2,62.9-5.5,93.9-6.9l142.1-142Z"/></svg>')}">${dataFileUrl ? `
<link rel="alternate" type="application/json" href="${esc(dataFileUrl)}">` : ''}
<style type="text/css">
body {font-family: "Poppins", system-ui, -apple-system, "Segoe UI", Roboto, arial, helvetica, sans-serif; font-size: ${fontPercent}%; text-align: center; color: #1a1a1a; border-top: 4px solid #fb3a3b;}
.breadcrumb {text-align: left; margin: 0.9em 0 14px 25px; font-size: 0.78em;}
.breadcrumb a {color: #073358; text-decoration: none;}
.breadcrumb a:hover {color: #fb3a3b; text-decoration: underline;}
table {text-align: left; margin: 0px auto 30px auto; font-size: 1em; border-collapse: collapse; border: 1px #fff solid;}
.tablewrap {overflow-x: auto; margin: 0 auto 30px auto;}
.tablewrap table {margin: 0 auto;}
td, th {padding: 4px; border: 2px #fff solid; vertical-align: top;}
th {background-color: #073358; color: #ffffff; font-weight: 600;}
.caption {padding: 5px; text-align: center; border: 0; font-weight: bold;}
h1 {font-size: 1.6em; color: #073358;}
h2 {font-size: 1.4em; color: #073358;}
h3 {font-size: 1.2em;}
p {text-align: center;}
a {color: #073358;}
a:hover {color: #fb3a3b;}
th a {color: #ffffff; text-decoration: underline;}
th a:hover {color: #cfe0f0;}
.odd {background-color: #eef2f7;}
.even {background-color: #dde7f0;}
table.headertable {border: 0px;}
table.headertable td{border: 0px;}
.headerlogo {display: block; height: 100px; width: auto; max-width: 100%; object-fit: contain;}
.headerlogo-right {margin-left: auto; margin-right: 0;}
td.rank1 { background: #d4a72c; }
td.rank2 { background: #aab0b6; }
td.rank3 { background: #c98a5e; }
td.discard { background: #f2f2f2; }
td.discard.rank1, td.discard.rank2, td.discard.rank3 { background: #f2f2f2; }
td.excluded { color: #888; text-align: center; }
.override-marker { color: #b45309; font-weight: bold; margin-left: 1px; cursor: help; }
.raceoptions { font-size: 0.85em; color: #444; margin: -20px auto 30px auto; max-width: 60em; }
.penaltylabels { font-size: 0.85em; color: #444; margin: -20px auto 30px auto; max-width: 60em; }
.scoringcodes { font-size: 0.85em; color: #444; margin: 0 auto 30px auto; max-width: 60em; text-align: left; }
.scoringcodes p { font-weight: bold; margin: 0 0 4px 0; text-align: left; }
.scoringcodes ul { margin: 0; padding-left: 1.4em; }
.scoringcodes .rrs { color: #666; }
.notscored { font-size: 0.85em; color: #444; margin: -20px auto 30px auto; max-width: 60em; }
.racelimitnote { font-size: 0.85em; color: #444; margin: 0 auto 24px auto; max-width: 60em; }
/* The course, folded away: the map and the leg record under it, for whoever
   wants to check the course the audit line above summarises. */
details.orc-course { margin: 0 0 8px 0; text-align: center; }
div.orc-course-legs-wrap { max-width: 480px; margin: 0 auto 6px auto; overflow-x: auto; }
table.orc-course-legs { margin: 0 auto; font-size: 0.8em; }
table.orc-course-legs th, table.orc-course-legs td { padding: 3px 6px; white-space: nowrap; }
table.orc-course-legs td.num { text-align: right; }
details.orc-course > summary { font-size: 0.85em; color: #444; cursor: pointer; display: inline-block; list-style: none; }
details.orc-course > summary::-webkit-details-marker { display: none; }
details.orc-course > summary::before { content: '\u25B8 '; }
details.orc-course[open] > summary::before { content: '\u25BE '; }
div.orc-mix-body { max-width: 640px; margin: 0 auto 8px auto; overflow-x: auto; text-align: left; }
table.orc-mix-grid { border-collapse: separate; border-spacing: 2px; margin: 4px auto 0 auto; font-size: 0.8em; }
table.orc-mix-grid th, table.orc-mix-grid td { padding: 3px 5px; text-align: center; font-weight: normal; white-space: nowrap; background: transparent; color: #1a1a1a; border: 0; }
table.orc-mix-grid thead th, table.orc-mix-grid tfoot th { color: #555; font-size: 0.9em; }
table.orc-mix-grid th.mcorner, table.orc-mix-grid tbody th, table.orc-mix-grid tfoot th { text-align: left; padding-right: 8px; }
table.orc-mix-grid tbody th { font-weight: 600; }
table.orc-mix-grid td { min-width: 34px; }
table.orc-mix-grid .mtot { background: #eee; color: #333; }
table.orc-mix-grid .m0 { color: #aaa; }
table.orc-mix-grid .m1 { background: #e8f0fa; }
table.orc-mix-grid .m2 { background: #cde2fb; }
table.orc-mix-grid .m3 { background: #9ec5f4; }
table.orc-mix-grid .m4 { background: #5598e7; color: #fff; }
table.orc-mix-grid .m5 { background: #256abf; color: #fff; }
table.orc-mix-grid .mn1 { background: #fadedd; }
table.orc-mix-grid .mn2 { background: #f0a9a7; }
table.orc-mix-grid .mn3 { background: #d03b3b; color: #fff; }
p.orc-mix-note { max-width: 640px; margin: 6px auto 0 auto; font-size: 0.8em; color: #555; text-align: left; }
/* A combined page's per-fleet race block: the rule and the space above it are
   what separate one fleet's set of races from the next when scrolling. */
.fleetraces { border-top: 1px solid #c7d2de; margin-top: 3em; padding-top: 0.4em; }
table.summarytable th .racedate { display: block; font-size: 0.8em; font-weight: normal; white-space: nowrap; }
table.summarytable td .rating { display: block; font-size: 0.85em; color: #666; margin-top: 1px; font-family: monospace; }
table.summarytable td.discard .rating { color: #888; }
table.summarytable td.seedrating, table.summarytable td.boatrating { font-family: monospace; }
td.nat { font-family: monospace; }
td.nat .flag { display: block; width: 20px; height: 13px; margin-bottom: 2px; border: 1px solid #ccc; }
td.nat .flag svg { display: block; width: 100%; height: 100%; }
td.nat .nattext { font-size: 0.8em; }
td.wsid { font-family: monospace; font-size: 0.85em; white-space: nowrap; }
/* The competitor list tabled by class (#534): a heading per class, and a
   rating column per fleet the class is scored under. A boat not entered in a
   column's fleet is dashed and greyed, so a column of ratings reads as
   ratings and the gaps read as gaps. */
h3.grouptitle { font-size: 1.15em; color: #073358; margin: 0 0 6px 0; }
h3.grouptitle .groupcount { font-weight: normal; font-size: 0.75em; color: #555; }
td.ratingcell { font-family: monospace; text-align: right; white-space: nowrap; }
td.ratingcell.notentered { color: #bbb; }
h3.seriestitle .noteslink { font-weight: normal; font-size: 0.85em; }
/* The standing race management team, folded away at the foot of the page:
   who ran the event is worth a look, but it is not what a reader came for. */
details.seriesofficials { max-width: 640px; margin: 0 auto 16px auto; font-size: 0.9em; }
details.seriesofficials > summary { cursor: pointer; color: #073358; font-weight: 600; }
details.seriesofficials ul { list-style: none; padding: 0; margin: 6px 0 0 0; }
details.seriesofficials li { margin: 0 0 2px 0; }
details.seriesofficials .role { color: #555; }
/* The series' sponsors and trophy donors, under the header: a line of
   names, or a row of logos where an entry has one. */
.sponsors { margin: -6px auto 14px auto; max-width: 720px; }
.sponsors p { margin: 0 0 6px 0; color: #444; }
.sponsors p.sponsorlogos { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px 20px; }
.sponsors .sponsorlead { font-size: 0.9em; }
.sponsors a { text-decoration: none; }
.sponsors a:hover { text-decoration: underline; }
.sponsorlogo { display: block; height: 44px; width: auto; max-width: 160px; object-fit: contain; }
/* One line with the sponsor strip the live pages add after it. */
p.credit-inline { display: inline-block; margin: 1em 0.4em; }
p.credit-inline > a { text-decoration: none; }
/* The scorer's explanatory note (#511). Left-aligned prose on a centred
   block, with a rule in the brand red — read as editorial rather than as
   data, and deliberately unlike the bordered calculation explainers, which a
   reader must not confuse it with. Kept in print: a note saying why the
   figures do not reconcile has to be on the printout. */
.pagenotes { max-width: 640px; margin: 0 auto 20px auto; padding: 2px 0 2px 14px; border-left: 3px solid #fb3a3b; text-align: left; }
.pagenotes p { text-align: left; margin: 0 0 6px 0; }
.pagenotes p:last-child { margin-bottom: 0; }
.pagenotes .seriesnote { color: #444; }
/* Where the ratings came from (#615). Quiet, and beside the credit line
   rather than above the tables: it is provenance a reader goes looking for,
   not something the page needs to announce. */
.ratingsource { font-size: 0.8em; color: #666; margin: 0 0 6px 0; }
th[data-sortable] { cursor: pointer; }
th[aria-sort="ascending"]::after { content: " ▲"; font-size: 0.75em; }
th[aria-sort="descending"]::after { content: " ▼"; font-size: 0.75em; }
@page { margin: 12mm; }
@media print {
  body { border-top: none; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .breadcrumb, .nhc-toggle, .echo-toggle, .noteslink { display: none; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  h3.racetitle { break-after: avoid; }
  h3.grouptitle { break-after: avoid; }
  table { break-inside: auto; }
  .tablewrap { overflow-x: visible; }
}
@media (max-width: 640px) {
  table.headertable, table.headertable tbody, table.headertable tr, table.headertable td { display: block; width: auto; }
  table.headertable td { text-align: center; }
  .headerlogo { height: 64px; margin: 0 auto 10px auto; }
  .headerlogo-right { margin: 0 auto 10px auto; }
}
${startersChecklist ? renderStartersChecklistCss() : ''}${signInOutSheet ? renderSignInOutCss() : ''}${prizeGiving ? renderPrizeGivingCss() : ''}${hasNhcDetail ? 'body.hide-nhc-detail .nhc-detail { display: none; }\np.nhc-toggle { text-align: center; margin: 0 0 10px 0; font-size: 0.9em; }\ndiv.nhc-explainer { max-width: 640px; margin: 0 auto 16px auto; padding: 10px 14px; border: 1px #ccd solid; background: #f6f6fb; font-size: 0.9em; text-align: left; }\ndiv.nhc-explainer p { text-align: left; margin: 0 0 6px 0; }\ndiv.nhc-explainer p:last-child { margin-bottom: 0; }\ndiv.nhc-explainer .formula { font-family: monospace; }\ndiv.nhc-explainer dl { margin: 4px 0 0 0; }\ndiv.nhc-explainer dt { font-weight: bold; display: inline; }\ndiv.nhc-explainer dd { display: inline; margin: 0 0 0 4px; }\ndiv.nhc-explainer dd:after { content: ""; display: block; }\n' : ''}${hasEchoDetail ? 'body.hide-echo-detail .echo-detail { display: none; }\np.echo-toggle { text-align: center; margin: 0 0 10px 0; font-size: 0.9em; }\ndiv.echo-explainer { max-width: 640px; margin: 0 auto 16px auto; padding: 10px 14px; border: 1px #ccd solid; background: #f6f6fb; font-size: 0.9em; text-align: left; }\ndiv.echo-explainer p { text-align: left; margin: 0 0 6px 0; }\ndiv.echo-explainer p:last-child { margin-bottom: 0; }\ndiv.echo-explainer .formula { font-family: monospace; }\ndiv.echo-explainer dl { margin: 4px 0 0 0; }\ndiv.echo-explainer dt { font-weight: bold; display: inline; }\ndiv.echo-explainer dd { display: inline; margin: 0 0 0 4px; }\ndiv.echo-explainer dd:after { content: ""; display: block; }\n' : ''}</style>
${startersChecklist ? renderStartersPageCss() : ''}${signInOutSheet ? renderSignInOutPageCss() : ''}${prizeGiving ? renderPrizeGivingPageCss() : ''}
</head>
<body${[hasNhcDetail ? 'hide-nhc-detail' : '', hasEchoDetail ? 'hide-echo-detail' : ''].filter(Boolean).length > 0 ? ` class="${[hasNhcDetail ? 'hide-nhc-detail' : '', hasEchoDetail ? 'hide-echo-detail' : ''].filter(Boolean).join(' ')}"` : ''}>
${seriesIndexUrl ? `<p class="breadcrumb"><a href="${esc(seriesIndexUrl)}" target="_top" rel="noopener">&larr; ${esc(series.name)}</a></p>\n` : ''}<table class="headertable" cellspacing="0" width="100%" cellpadding="0" border="0">
<tbody>
<tr>
<td width="30%">${leftLogoUrl ? maybeLink(leftUrl, `<img class="headerlogo" src="${esc(leftLogoUrl)}" alt="venue logo" />`) : ''}</td>
<td width="40%" align="center">
<h1>${rightLogoUrl ? esc(series.name) : maybeLink(rightUrl, esc(series.name))}</h1>
${series.venue ? `<h2>${leftLogoUrl ? esc(series.venue) : maybeLink(leftUrl, esc(series.venue))}</h2>` : ''}
</td>
<td width="30%">${rightLogoUrl ? maybeLink(rightUrl, `<img class="headerlogo headerlogo-right" src="${esc(rightLogoUrl)}" alt="event logo" />`) : ''}</td>
</tr>
</tbody>
</table>
${renderSponsorsHtml(sponsors)}<div style="clear:both;"></div>
<style>div.applicant-break {page-break-after:always;}</style>
${resultsFinal
  ? `<h3 class="seriestitle">Final results${finalisedAt ? ` — declared ${formatDate(finalisedAt)}` : ''}${notesLink}</h3>`
  : generatedAt ? `<h3 class="seriestitle">Results are provisional as of ${provisionalAsOf(generatedAt)}${notesLink}</h3>` : ''}
${fleetName && !hidePageHeading ? `<h2>${esc(fleetName)}</h2>` : ''}
${renderPageNotes(seriesNote, pageNote)}${flagDefs}
${content}
${renderOfficialsDetails(officials)}${ircRatingSource ? `<p class="ratingsource">IRC ratings from the ${esc(ircRatingSource.source)}${ircRatingSource.updatedAt ? `, published ${esc(ircRatingSource.updatedAt)}` : ''}. Each boat's certificate number is on its rating cell.</p>
` : ''}${startersChecklist ? renderStartersButton() : ''}${signInOutSheet ? renderSignInOutButton() : ''}${prizeGiving ? renderPrizeGivingButton() : ''}<p class="credit credit-inline"><a href="https://sailscoring.ie" target="_top" rel="noopener"><svg viewBox="205 205 840 840" width="15" height="15" aria-hidden="true" style="vertical-align:-2px;margin-right:5px;"><path fill="#fb3a3b" d="M551,757.3c-5.6-11.7-3.5-26.2,6.2-35.9,12.4-12.4,32.4-12.4,44.7,0,12.4,12.4,12.4,32.4,0,44.7-9.7,9.7-24.2,11.8-35.9,6.2l-125.9,125.9c29.4-.8,58.5-.7,87.4.3l191.1-191.1c-5.6-11.7-3.5-26.2,6.2-35.9,12.4-12.4,32.4-12.4,44.7,0,12.4,12.4,12.4,32.4,0,44.7-9.7,9.7-24.2,11.8-35.9,6.2l-177.3,177.3c33.3,1.8,66.2,4.7,98.7,8.8l59.9-59.9c-5.6-11.7-3.5-26.2,6.2-35.9,12.4-12.4,32.4-12.4,44.7,0,12.4,12.4,12.4,32.4,0,44.7-9.7,9.7-24.2,11.8-35.9,6.2l-48.4,48.4c87.3,12.9,171.9,34.6,253.4,65.8-95.4-229.3-112.6-465-9.6-706L315.1,906.2c31.6-3.2,62.9-5.5,93.9-6.9l142.1-142Z"/></svg>Sail Scoring</a>${footerDataLinks && openInAppUrl ? ` &mdash; <a href="${esc(openInAppUrl)}" target="_top" rel="noopener">Open in Sail Scoring</a>` : ''}${footerDataLinks && dataFileUrl ? ` &mdash; <a href="${esc(dataFileUrl)}" target="_top" rel="noopener" title="These results as data (.sailscoring.json)">JSON</a>` : ''}</p>
${hasNhcDetail ? renderNhcToggleScript() : ''}
${hasEchoDetail ? renderEchoToggleScript() : ''}
${renderSortScript()}
${startersChecklist ? renderStartersScript() : ''}${signInOutSheet ? renderSheetViewScript({ fragment: 'sign-in-out', bodyClass: 'signinout', pageCssId: 'signinout-page', title: 'Sign in/out sheet' }) : ''}${prizeGiving ? renderSheetViewScript({ fragment: 'prize-giving', bodyClass: 'prizegiving', pageCssId: 'prizegiving-page', title: 'Prize-giving sheet' }) : ''}
</body>
</html>`;
}

/**
 * The note block above the results (#511): the series note, then this page's
 * note. Rendered as one block so two notes read as one aside rather than as
 * two competing announcements — the series note carries a class of its own so
 * it can recede, since it is the standing sentence and the page note is the
 * new one. Empty (and the block omitted) when the scorer has written neither.
 */
function renderPageNotes(seriesNote: string | undefined, pageNote: string | undefined): string {
  const paragraphs = [
    renderPageNoteHtml(seriesNote ?? '').replace(/<p>/g, '<p class="seriesnote">'),
    renderPageNoteHtml(pageNote ?? ''),
  ].filter((html) => html !== '');
  if (paragraphs.length === 0) return '';
  return `<div class="pagenotes">\n${paragraphs.join('\n')}\n</div>\n`;
}

/**
 * The series' sponsors and trophy donors, a line for each kind: "Sponsored by
 * A, B and C", then "Trophy presented by …". A line whose entries are all
 * names reads as a sentence; one where any entry has a logo shows a row of
 * logos instead, an entry without one standing in by name. Each links to its
 * website when it has one.
 */
function renderSponsorsHtml(sponsors: SeriesSponsor[] | undefined): string {
  const lines = sponsorLines(sponsors);
  if (lines.length === 0) return '';
  return `<div class="sponsors">\n${lines.map(renderSponsorLine).join('\n')}\n</div>\n`;
}

function renderSponsorLine(line: SponsorLine): string {
  if (!line.entries.some((s) => s.logoUrl)) {
    const names = line.entries.map((s) => maybeLink(s.url, esc(s.name)));
    return `<p class="sponsorline">${esc(line.lead)} ${joinNames(names)}</p>`;
  }
  const items = line.entries.map((s) =>
    maybeLink(
      s.url,
      s.logoUrl
        ? `<img class="sponsorlogo" src="${esc(s.logoUrl)}" alt="${esc(s.name)}" title="${esc(s.name)}" />`
        : esc(s.name),
    ),
  );
  return `<p class="sponsorline"><span class="sponsorlead">${esc(line.lead)}</span></p>\n<p class="sponsorlogos">${items.join('\n')}</p>`;
}

/** The event's standing race management team, folded away under the results:
 *  one line per role, a role held by several people naming them together. */
function renderOfficialsDetails(officials: RaceOfficial[] | undefined): string {
  if (!hasOfficials(officials)) return '';
  const byRole = new Map<string, string[]>();
  for (const o of namedOfficials(officials)) {
    const role = officialRoleLabel(o);
    const names = byRole.get(role) ?? [];
    names.push(o.name.trim());
    byRole.set(role, names);
  }
  const items = [...byRole]
    .map(([role, names]) =>
      `<li>${role ? `<span class="role">${esc(role)}:</span> ` : ''}${esc(names.join(', '))}</li>`)
    .join('\n');
  return `<details class="seriesofficials"><summary>Race management team</summary>\n<ul>\n${items}\n</ul>\n</details>\n`;
}

/** Inline column sorter for every results table on the page.
 *
 *  Published pages are self-contained single files, so this is hand-rolled
 *  rather than a CDN-loaded tablesorter. Click a header to sort ascending,
 *  again for descending, a third time for the original (rank) order — the
 *  same cycle the in-app tables use. `aria-sort` carries the state; the
 *  indicator arrows come from the stylesheet.
 *
 *  Cell values: `H:MM:SS` / `M:SS` strings compare as durations; otherwise
 *  the first number in the cell decides — which reads through discard
 *  parentheses ("(4.0)"), result codes ("146.0 BFD"), redress ("RDG(5.0)"),
 *  ordinals ("1st"), tied ranks ("3="), and prefixed sail numbers
 *  ("IRL 1234"). A column compares numerically only when every non-blank
 *  cell yields a number; otherwise as text, with the same collation the
 *  in-app sorter uses. Blank cells sort past every real value.
 *
 *  Rows remember their served position: it breaks ties, and it is how the
 *  third click restores rank order. Full-width marker rows (the split-fleet
 *  provisional cut line) hide while a sort is active — they annotate a
 *  position in the rank order, not a boat. Links inside a header (the race
 *  anchors) keep navigating; the rest of the cell sorts. Printing restores
 *  the served order first — the PDF artifact is the official ranking — and
 *  the viewer's sort comes back afterwards. With scripting off the page is
 *  simply the static ranking.
 *
 *  Row shading is served as static odd/even classes, so every reorder
 *  reassigns them in the new display order — otherwise each row keeps the
 *  shade of its served position and the alternating stripes scramble.
 *  Marker rows carry no stripe class and don't advance the alternation,
 *  matching how the server counts only data rows. */
function renderSortScript(): string {
  return `<script>(function(){
var collator=null;
try{collator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});}catch(e){}
function keyOf(text){
  var t=text.replace(/\\s+/g,' ').trim();
  if(t===''||t==='\\u2014')return null;
  var p=/^(\\d+):(\\d\\d)(?::(\\d\\d))?(\\.\\d+)?$/.exec(t);
  if(p)return{num:(p[3]!=null?(+p[1])*3600+(+p[2])*60+(+p[3]):(+p[1])*60+(+p[2]))+(p[4]?+p[4]:0),text:t};
  var m=/-?\\d+(?:\\.\\d+)?/.exec(t);
  return m?{num:parseFloat(m[0]),text:t}:{text:t};
}
function initTable(table){
  var head=table.tHead,body=table.tBodies[0];
  if(!head||!body||head.rows.length===0)return;
  var hrow=head.rows[head.rows.length-1];
  var rows=[].slice.call(body.rows);
  var dataRows=[],markerRows=[];
  for(var i=0;i<rows.length;i++){
    rows[i].ssOrig=i;
    var marker=false;
    for(var j=0;j<rows[i].cells.length;j++)if(rows[i].cells[j].colSpan>1)marker=true;
    (marker?markerRows:dataRows).push(rows[i]);
  }
  if(dataRows.length<2)return;
  var col=-1,dir=0;
  function restripe(){
    var n=0;
    for(var i=0;i<body.rows.length;i++){
      var cl=body.rows[i].classList;
      if(!cl.contains('odd')&&!cl.contains('even'))continue;
      cl.remove(n%2===0?'even':'odd');
      cl.add(n%2===0?'odd':'even');
      n++;
    }
  }
  function apply(activeCol,activeDir){
    var i;
    if(activeDir===0){
      var all=rows.slice().sort(function(a,b){return a.ssOrig-b.ssOrig;});
      for(i=0;i<all.length;i++){all[i].style.display='';body.appendChild(all[i]);}
    }else{
      for(i=0;i<markerRows.length;i++)markerRows[i].style.display='none';
      var keyed=dataRows.map(function(r){
        var cell=r.cells[activeCol];
        return{r:r,k:cell?keyOf(cell.textContent||''):null};
      });
      var numeric=true;
      for(i=0;i<keyed.length;i++)if(keyed[i].k&&keyed[i].k.num===undefined)numeric=false;
      keyed.sort(function(a,b){
        var c;
        if(a.k===null||b.k===null)c=a.k===b.k?0:a.k===null?1:-1;
        else if(numeric)c=a.k.num-b.k.num;
        else if(collator)c=collator.compare(a.k.text,b.k.text);
        else c=a.k.text<b.k.text?-1:a.k.text>b.k.text?1:0;
        return activeDir*c||a.r.ssOrig-b.r.ssOrig;
      });
      for(i=0;i<keyed.length;i++)body.appendChild(keyed[i].r);
    }
    restripe();
    for(i=0;i<hrow.cells.length;i++){
      if(i===activeCol&&activeDir!==0)hrow.cells[i].setAttribute('aria-sort',activeDir===1?'ascending':'descending');
      else hrow.cells[i].removeAttribute('aria-sort');
    }
  }
  function toggle(i){
    if(col===i&&dir===1)dir=-1;
    else if(col===i){col=-1;dir=0;}
    else{col=i;dir=1;}
    apply(col,dir);
  }
  table.ssPrint=function(printing){apply(printing?-1:col,printing?0:dir);};
  [].forEach.call(hrow.cells,function(th,i){
    th.setAttribute('data-sortable','');
    th.tabIndex=0;
    if(!th.title)th.title='Click to sort';
    th.addEventListener('click',function(e){
      var n=e.target;
      while(n&&n!==th){if(n.tagName==='A')return;n=n.parentNode;}
      toggle(i);
    });
    th.addEventListener('keydown',function(e){
      if(e.key==='Enter'||e.key===' '){e.preventDefault();toggle(i);}
    });
  });
}
var tables=document.querySelectorAll('table.summarytable,table.racetable');
[].forEach.call(tables,initTable);
window.addEventListener('beforeprint',function(){[].forEach.call(tables,function(t){if(t.ssPrint)t.ssPrint(true);});});
window.addEventListener('afterprint',function(){[].forEach.call(tables,function(t){if(t.ssPrint)t.ssPrint(false);});});
})();</script>`;
}

/** Viewer-facing toggle for NHC rating-calculation columns. Only emitted when
 *  the scorer has published explainability data. Defaults to hidden — paired
 *  with the `hide-nhc-detail` body class and CSS rule. */
function renderNhcToggle(): string {
  return `<p class="nhc-toggle"><label><input type="checkbox" id="nhc-detail-toggle"> Show NHC rating calculations</label></p>`;
}

/** Inline script: restore viewer preference from localStorage and wire the
 *  checkbox to toggle the body class. Key is global, not per-series, so the
 *  preference sticks across events. */
function renderNhcToggleScript(): string {
  return `<script>(function(){
var KEY='sailscoring:nhc-explain-visible';
var cb=document.getElementById('nhc-detail-toggle');
if(!cb)return;
var visible=localStorage.getItem(KEY)==='true';
if(visible){document.body.classList.remove('hide-nhc-detail');cb.checked=true;}
cb.addEventListener('change',function(){
  if(cb.checked){document.body.classList.remove('hide-nhc-detail');localStorage.setItem(KEY,'true');}
  else{document.body.classList.add('hide-nhc-detail');localStorage.setItem(KEY,'false');}
});
})();</script>`;
}

/** Viewer-facing toggle for ECHO rating-calculation columns. Same pattern
 *  as the NHC toggle but with its own body class and storage key — a
 *  series can have both NHC and ECHO fleets and toggle each independently. */
function renderEchoToggle(): string {
  return `<p class="echo-toggle"><label><input type="checkbox" id="echo-detail-toggle"> Show ECHO rating calculations</label></p>`;
}

function renderEchoToggleScript(): string {
  return `<script>(function(){
var KEY='sailscoring:echo-explain-visible';
var cb=document.getElementById('echo-detail-toggle');
if(!cb)return;
var visible=localStorage.getItem(KEY)==='true';
if(visible){document.body.classList.remove('hide-echo-detail');cb.checked=true;}
cb.addEventListener('change',function(){
  if(cb.checked){document.body.classList.remove('hide-echo-detail');localStorage.setItem(KEY,'true');}
  else{document.body.classList.add('hide-echo-detail');localStorage.setItem(KEY,'false');}
});
})();</script>`;
}

/** Prose block explaining the NHC rating-calculation columns and formula.
 *  Carries the `nhc-detail` class so it shows and hides under the same
 *  viewer toggle as the per-row calculation columns. Generic — the live
 *  α value for each race is shown in the per-race fleet header line. */
function renderNhcExplainer(): string {
  return `<div class="nhc-explainer nhc-detail">
<p><strong>NHC1</strong> is a progressive handicap. Each boat&rsquo;s TCF starts from the fleet rating list and shifts after every race based on how its corrected time compared to the fleet average. Sail Scoring implements the <em>SWNHC2015</em> algorithm (matches Sailwave NHC1 to 3 dp).</p>
<p>For each finisher: a <em>fair TCF</em> <span class="formula">Q = O &times; P50</span> is computed (where O = 100 &divide; minutes elapsed and P50 = mean(TCF) &divide; mean(O)). The <em>comparative score</em> <span class="formula">S = Q &divide; TCF</span> measures over- or under-performance. Boats with S far from the fleet mean &mdash; outside <span class="formula">&mu;(S) &plus; 1.5&middot;&sigma;(S)</span> or <span class="formula">&mu;(S) &minus; 1.0&middot;&sigma;(S)</span>, marked &dagger; &mdash; are classified <em>extreme</em> and blend more slowly.</p>
<p>The blend rate &alpha; depends on direction &times; extreme:</p>
<dl>
<dt>0.30</dt><dd>&mdash; non-extreme over-performer (TCF goes up).</dd>
<dt>0.15</dt><dd>&mdash; non-extreme under-performer.</dd>
<dt>0.15</dt><dd>&mdash; extreme over-performer.</dd>
<dt>0.075</dt><dd>&mdash; extreme under-performer.</dd>
</dl>
<p>Column meanings:</p>
<dl>
<dt>Q</dt><dd>&mdash; fair TCF for this boat in this race.</dd>
<dt>S</dt><dd>&mdash; comparative score Q &divide; TCF; &dagger; marks an extreme classification.</dd>
<dt>&alpha;</dt><dd>&mdash; the blend rate actually applied to this boat.</dd>
<dt>Z</dt><dd>&mdash; the blended provisional TCF before fleet-sum realignment.</dd>
<dt>Adjustment</dt><dd>&mdash; signed shift (New TCF &minus; TCF, post-realignment).</dd>
</dl>
<p>Finally the whole fleet is realigned by <span class="formula">Z51 = &Sigma;TCF &divide; &Sigma;Z</span> (shown in the per-race fleet header) so the total fleet rating is preserved. <strong>New TCF = round(Z &times; Z51, 3)</strong> is the rating to apply in the next race. Non-finishers carry their TCF unchanged.</p>
</div>`;
}

/** Prose block explaining the ECHO rating-calculation columns and formula.
 *  Carries the `echo-detail` class so it shows and hides under the same
 *  viewer toggle as the per-row calculation columns. Generic — the live
 *  &alpha;, &Sigma;H_S, and &Sigma;(1/T_E) for each race are shown in the
 *  per-race fleet header line. */
function renderEchoExplainer(): string {
  return `<div class="echo-explainer echo-detail">
<p><strong>ECHO</strong> is the Irish Sailing progressive handicap. Each boat&rsquo;s handicap H starts from the rated list and shifts after every race based on a Performance Index measuring how the boat sailed relative to the fleet.</p>
<p>After each race the new handicap is computed as <span class="formula">New H = H + &alpha; &times; (PI &minus; H)</span>, with <span class="formula">PI = &Sigma;H_S / (T_E &times; &Sigma;(1/T_E))</span>. &alpha;, &Sigma;H_S, and &Sigma;(1/T_E) are shown in the per-race fleet header. The rating update is suppressed when fewer than three boats finish.</p>
<p>Column meanings:</p>
<dl>
<dt>1/T_E</dt><dd>&mdash; reciprocal of this boat&rsquo;s elapsed time, in s&minus;&sup1;.</dd>
<dt>PI</dt><dd>&mdash; Performance Index for this boat in this race.</dd>
<dt>Adjustment</dt><dd>&mdash; &alpha; &times; (PI &minus; H), the signed shift applied to H.</dd>
</dl>
<p>The resulting <strong>New H</strong> (always shown alongside Finish/ET/Starting H/CT) is the handicap to apply in the next race. Non-finishers carry their H unchanged.</p>
</div>`;
}

// ---- Summary table ----

function renderSummaryTable(
  standings: StandingRowData[],
  races: RaceData[],
  view: SectionView,
  /** Anchor ids of the per-race detail tables present on the page; a race
   *  column header links only when its own table is one of them. */
  linkedAnchorIds: ReadonlySet<string>,
  flagSvgByCode: Readonly<Record<string, NationalFlag>> | undefined,
): string {
  const { hasDiscards, summaryRatingSystem: ratingSystem, standingsRatingLabel } = view;
  const hasSeedCol = ratingSystem !== null;
  const hasRatingCol = standingsRatingLabel !== null;
  const seedHeader = ratingSystem === 'nhc' ? 'NHC1' : (ratingSystem === 'echo' ? 'ECHO' : '');
  // Before the first race is sailed the table is a placeholder: the fleet's
  // entrants, with nothing to rank them by. Every boat is on 0 points, so a
  // Rank or Total column would read as a tie for first; both go, and the rows
  // run in sail-number order, the order a reader scans an entry list in.
  const placeholder = races.length === 0;
  if (placeholder) {
    standings = [...standings].sort((a, b) => compareSailNumbers(a.sailNumber, b.sailNumber));
  }
  // A series that shows its own columns may hide Total or Nett.
  const showTotal = !placeholder && view.scoringShown('total');
  const showNett = !placeholder && hasDiscards && view.scoringShown('nett');
  const titled = (key: StandingsScoringColumnKey, fallback: string) => {
    const title = view.scoringTitle(key);
    return title ? titleHtml(title) : fallback;
  };
  const racesSpanDays = new Set(races.map((r) => r.date)).size > 1;
  // A placeholder table has nothing to rank by, so no Rank column.
  const columns = placeholder ? view.standingsColumns.filter((c) => c.key !== 'rank') : view.standingsColumns;
  const showsWorldSailingId = columns.some((c) => c.key === 'worldSailingId');
  // competitor columns [+ rating] [+ seed] + races [+ total [+ nett]]
  const colCount = columns.length + (hasRatingCol ? 1 : 0) + (hasSeedCol ? 1 : 0) + races.length + (showTotal ? 1 : 0) + (showNett ? 1 : 0);

  const cols = [
    ...columns.map((c) => `<col class="${columnClass(c.key)}" />`),
    ...(hasRatingCol ? ['<col class="boatrating" />'] : []),
    ...(hasSeedCol ? ['<col class="seedrating" />'] : []),
    ...races.map(() => '<col class="race" />'),
    ...(showTotal ? ['<col class="total" />'] : []),
    ...(showNett ? ['<col class="nett" />'] : []),
  ].join('\n');

  const headerCells = [
    ...columns.map(columnHeaderCell),
    ...(hasRatingCol ? [`<th>${titled('boatRating', esc(standingsRatingLabel))}</th>`] : []),
    ...(hasSeedCol ? [`<th>${titled('perRaceRatings', esc(seedHeader))}</th>`] : []),
    ...races.map((r) => {
      // The day under the number: "R2" means something to the race
      // committee, "19 Sept" to the boats that sailed it. Left off when every
      // race was sailed on one day, where it would only repeat itself.
      const dateLine = racesSpanDays
        ? `<span class="racedate">${esc(formatDayMonth(r.date))}</span>`
        : '';
      // "R4 ×2 *" — the weighting numerically, an asterisk for a race whose
      // discard behaviour differs; both spelled out in the legend below.
      const multiplier = raceMultiplier(r);
      const marks =
        (multiplier !== 1 ? ` ${formatMultiplier(multiplier)}` : '') +
        (racePolicy(r) !== 'normal' ? ' *' : '');
      const optionsNote = scoringOptionsLegend(r, r.label);
      const titleText = [r.name, optionsNote].filter(Boolean).join(' — ');
      const titleAttr = titleText ? ` title="${esc(titleText)}"` : '';
      return linkedAnchorIds.has(r.anchorId) && r.results.length > 0
        ? `<th${titleAttr}><a class="racelink" href="#${esc(r.anchorId)}">${esc(r.label)}</a>${esc(marks)}${dateLine}</th>`
        : `<th${titleAttr}>${esc(r.label)}${esc(marks)}${dateLine}</th>`;
    }),
    ...(showTotal ? [`<th>${titled('total', 'Total')}</th>`] : []),
    ...(showNett ? [`<th>${titled('nett', 'Nett')}</th>`] : []),
  ].join('\n');

  const rows = standings
    .map((s, i) => {
      const rowClass = i % 2 === 0 ? 'odd' : 'even';
      const scoreCells = s.raceScores
        .map((score) => {
          if (score.isExcluded) {
            const why = score.isNotScored
              ? 'Not scored yet — this race is waiting for the course its scoring option corrects over'
              : 'No finishers in this race — excluded from scoring';
            return `<td class="excluded" title="${esc(why)}">&mdash;</td>`;
          }
          const classes = [
            score.isDiscard ? 'discard' : '',
            score.podiumRank ? `rank${score.podiumRank}` : '',
          ]
            .filter(Boolean)
            .join(' ');
          const text = renderScoreText(score.points, cellCode(score), score.penaltyCode, score.penaltyOverride, score.isDiscard, score.isRedress, score.penaltyLabel, score.penaltyInPoints);
          const titleAttr = score.isNotInFleet ? ` title="${esc(NOT_IN_FLEET_TITLE)}"` : '';
          const ratingSpan = hasSeedCol && score.appliedRating != null
            ? `<span class="rating">${score.appliedRating.toFixed(3)}</span>`
            : '';
          return classes ? `<td class="${classes}"${titleAttr}>${text}${ratingSpan}</td>` : `<td${titleAttr}>${text}${ratingSpan}</td>`;
        })
        .join('\n');

      const seedCell = hasSeedCol
        ? `<td class="seedrating">${s.seedRating != null ? s.seedRating.toFixed(3) : ''}</td>`
        : '';

      return [
        `<tr class="${rowClass} summaryrow">`,
        ...columns.map((c) =>
          renderCompetitorCell(c, s, {
            rankCell: `<td>${ordinal(s.rank)}</td>`,
            showsWorldSailingId,
            flagSvgByCode,
          }),
        ),
        ...(hasRatingCol ? [`<td class="boatrating">${s.rating ? esc(s.rating.display) : ''}</td>`] : []),
        ...(hasSeedCol ? [seedCell] : []),
        scoreCells,
        ...(showTotal ? [`<td>${formatPoints(s.totalPoints)}</td>`] : []),
        ...(showNett ? [`<td>${formatPoints(s.netPoints)}</td>`] : []),
        `</tr>`,
      ].join('\n');
    })
    .join('\n');

  // A marked column has to say what it does, or the standings don't add up
  // for anyone checking the arithmetic by hand.
  const optionNotes = races
    .filter((r) => hasScoringOptions(r))
    .map((r) => scoringOptionsLegend(r, r.label))
    .filter(Boolean);
  const optionsLegend = optionNotes.length > 0
    ? `\n<p class="raceoptions">${esc(optionNotes.join(' '))}</p>`
    : '';
  // A named DPI shows the scorer's word instead of the code, so the page has
  // to say what that word means (#424).
  const labelsLegend = penaltyLabelLegend(
    standings.flatMap((s) => s.raceScores.map((sc) => sc.penaltyLabel ?? '')),
  );
  // A race still waiting for its course is a dash in every row, the same dash
  // a race nobody finished leaves. Say which it is: a reader who sailed the
  // race deserves better than a column that looks abandoned, and the sentence
  // is also what tells them the standings are not yet the whole story.
  const notScoredLegend = notYetScoredLegend(standings, races);
  // A boat in this fleet for some races only scores the others as not sailed
  // here, and the dash in its cell has to say so.
  const notInFleetLegend = standings.some((s) => s.raceScores.some((sc) => sc.isNotInFleet))
    ? `\n<p class="raceoptions">${esc(NOT_IN_FLEET_LEGEND)}</p>`
    : '';
  const placeholderNote = placeholder
    ? '\n<p class="raceoptions">No races have been sailed yet. Standings will appear here once the first race is scored.</p>'
    : '';

  return `<div class="tablewrap"><table class="summarytable" cellspacing="0" cellpadding="0" border="0">
<colgroup span="${colCount}">
${cols}
</colgroup>
<thead>
<tr class="titlerow">
${headerCells}
</tr>
</thead>
<tbody>
${rows}
</tbody>
</table></div>${optionsLegend}${labelsLegend ? `\n${labelsLegend}` : ''}${notScoredLegend ? `\n${notScoredLegend}` : ''}${notInFleetLegend}${placeholderNote}`;
}

// ---- Race detail table ----

/**
 * The finish-time and track-data columns, in display order. Shared by the
 * ordinary race tables and the split-fleet per-race page, and built from the
 * same readers the app's own surfaces use, so a published number and an
 * on-screen one can never disagree. Each column renders only when at least
 * one boat in its table carries the value, and the numbers are shown as
 * stored, so they read back exactly what the device wrote. The two `time`
 * columns are skipped on handicap tables, which already show Finish/ET.
 */
export const TRACK_DATA_COLUMNS: {
  key: RaceScoringColumnKey;
  header: string;
  title?: string;
  time?: boolean;
  value: (c: TrackDataCell | undefined) => string;
}[] = [
  { key: 'track:finishTime', header: 'Finish time', time: true, value: finishTimeText },
  { key: 'track:elapsed', header: 'Elapsed', time: true, value: elapsedText },
  { key: 'track:distance', header: 'Distance (km)', title: 'Distance sailed', value: distanceKmText },
  { key: 'track:avgSpeed', header: 'Avg speed (kn)', value: avgSpeedKnText },
  { key: 'track:maxSpeed', header: 'Max speed (kn)', value: maxSpeedKtsText },
  {
    key: 'track:dtl',
    header: 'DTL (m)',
    title: 'Distance to line at the starting signal',
    value: dtlAtStartText,
  },
];

function renderRaceTable(
  race: RaceData,
  view: SectionView,
  flagSvgByCode: Readonly<Record<string, NationalFlag>> | undefined,
  // `suppressLabel` drops the "Race N" prefix from the heading — set for the
  // lone race of a race-results page, where the numbering says nothing.
  // `suppressAnchor` drops the heading's id — set on a race-grid page, where
  // the anchor moves to the top of the document so following a cell doesn't
  // scroll the grid off-screen.
  opts?: { suppressLabel?: boolean; suppressAnchor?: boolean },
): string {
  const columns = view.raceColumns;
  const showsWorldSailingId = columns.some((c) => c.key === 'worldSailingId');
  const dateStr = formatIsoDate(race.date);
  const startStr = race.startTime ? ` &mdash; Start: ${esc(race.startTime)}` : '';
  const isNhc = race.isNhc === true || race.nhcHeader != null;
  const isEcho = race.isEcho === true || race.echoHeader != null;
  const hasExplain = race.nhcHeader != null;
  const hasEchoExplain = race.echoHeader != null;
  const hasHandicapCols = race.results.some((r) => r.tcc != null);
  // A Laps column only where the boats in this table sailed different
  // numbers — which is when the engine sets a count at all.
  const hasLapsCol = hasHandicapCols && race.results.some((r) => r.laps != null);
  // Track-data columns are purely data-driven: the assembler only attaches
  // the fields when the series publishes them, and a column with no value in
  // this table (no line recorded → no DTL) simply isn't rendered. Handicap
  // tables skip the two time columns they already carry as Finish/ET.
  const trackColumns = TRACK_DATA_COLUMNS.filter(
    (col) =>
      !(col.time && hasHandicapCols) &&
      view.scoringShown(col.key) &&
      race.results.some((r) => col.value(r) !== ''),
  );
  // A scoring column's heading: the series' own title where it gave one.
  const head = (key: RaceScoringColumnKey, fallbackHtml: string, attrs = ''): string => {
    const title = view.scoringTitle(key);
    return `<th${attrs}>${title ? titleHtml(title) : fallbackHtml}</th>`;
  };
  // ECHO uses "Starting H" per the IS guide; NHC uses "TCF"; static handicap
  // fleets use "TCC" — except ORC time-on-distance, whose rating is an
  // allowance in seconds per nautical mile, a fixed-TCF fleet, which is
  // headed by whatever the club calls its handicap, and PY, which prints the
  // Portsmouth Number itself under "PY" (the assembler sets the label).
  const isOrcTod = race.isOrcTod === true;
  const isOrcTot = race.isOrcTot === true;
  const isOrcPcs = race.isOrcPcs === true;
  const ratingLabel = race.ratingColumnLabel
    ?? (isOrcTod ? 'ToD' : isOrcTot ? 'ToT' : (isEcho ? 'Starting H' : (isNhc ? 'TCF' : 'TCC')));
  const ratingColClass = isEcho ? 'starth' : (isNhc ? 'tcf' : 'tcc');
  // The certificate each boat raced on, where the series publishes it: an
  // IRC race's P and S.
  const showCertificate = view.scoringShown('certificate') && race.results.some((r) => r.certificate != null);
  // The Delta column measures each ranked boat's corrected time from the
  // best one in this table — the table is what ranks the boats together, a
  // fleet or a split fleet's own ranking. A coded boat may still show a CT
  // off its recorded finish, but it is out of the ranking, so it neither
  // sets the mark nor gets a gap.
  const winnerCtSecs = hasHandicapCols
    ? race.results.reduce<number | null>(
        (best, r) => (r.rank !== null && r.correctedTimeSecs != null && (best === null || r.correctedTimeSecs < best) ? r.correctedTimeSecs : best),
        null,
      )
    : null;
  // Time and rating to win solve the time-on-time correction for the
  // winner's corrected time. A time-on-distance or performance-curve race
  // corrects by a subtraction against the scratch boat, so there is no one
  // multiplier to solve for, and neither column is drawn. Each column, and
  // Speed, is drawn only where some boat in the table has a value.
  const timeOnTime = winnerCtSecs !== null && !isOrcTod;
  const showTimeToWin = timeOnTime && view.scoringShown('timeToWin');
  const showRatingToWin = timeOnTime && view.scoringShown('ratingToWin');
  const showSpeed = view.scoringShown('speed') && race.results.some((r) => speedKn(r, race.distanceNm) != null);
  // Detect ties in within-fleet rank
  const rankCounts = new Map<number, number>();
  for (const r of race.results) {
    if (r.rank !== null) rankCounts.set(r.rank, (rankCounts.get(r.rank) ?? 0) + 1);
  }

  // The handicap columns, in their fixed order — elapsed, rating, corrected
  // reads left to right — less any the series hides.
  const handicapColumns: { key: RaceScoringColumnKey; col: string; th: string; cell: (r: RaceResultData) => string }[] = hasHandicapCols
    ? [
        ...(hasLapsCol
          ? [{
              key: 'laps' as const,
              col: '<col class="laps" />',
              th: head('laps', 'Laps', ' title="Laps sailed. A boat on fewer than the most is corrected on the full course."'),
              cell: (r: RaceResultData) => `<td class="mono">${r.laps ?? ''}</td>`,
            }]
          : []),
        {
          key: 'finish' as const,
          col: '<col class="finish" />',
          th: head('finish', 'Finish'),
          cell: (r: RaceResultData) => `<td class="mono">${esc(r.finishTime ?? '')}</td>`,
        },
        {
          key: 'elapsed' as const,
          col: '<col class="et" />',
          th: head('elapsed', 'ET'),
          cell: (r: RaceResultData) => `<td class="mono">${r.elapsedTimeSecs != null ? formatElapsedInput(r.elapsedTimeSecs) : ''}</td>`,
        },
        {
          key: 'rating' as const,
          col: `<col class="${ratingColClass}" />`,
          th: head('rating', ratingLabel),
          cell: (r: RaceResultData) =>
            `<td class="mono"${r.ircCertNumber ? ` title="IRC certificate ${esc(r.ircCertNumber)}"` : ''}>${r.yardstickNumber != null ? formatRatingValue(r.yardstickNumber, 'py') : r.tcc != null ? r.tcc.toFixed(isOrcTod ? 1 : isOrcTot ? 4 : 3) : ''}${r.tccOverride ? '<span class="override-marker" title="Per-race rating override">*</span>' : ''}</td>`,
        },
        ...(showCertificate
          ? [{
              key: 'certificate' as const,
              col: '<col class="cert" />',
              th: head('certificate', 'Cert', ' title="The IRC certificate the boat raced on: P primary, S secondary"'),
              cell: (r: RaceResultData) => `<td class="mono">${r.certificate ?? ''}</td>`,
            }]
          : []),
        {
          key: 'corrected' as const,
          col: '<col class="ct" />',
          th: head('corrected', 'CT'),
          cell: (r: RaceResultData) => `<td class="mono">${r.correctedTimeSecs != null ? formatElapsedInput(r.correctedTimeSecs) : ''}</td>`,
        },
        {
          key: 'delta' as const,
          col: '<col class="delta" />',
          th: head('delta', 'Delta', ' title="Corrected time behind the winner"'),
          cell: (r: RaceResultData) =>
            `<td class="mono">${winnerCtSecs !== null && r.rank !== null && r.correctedTimeSecs != null ? formatTimeBehind(r.correctedTimeSecs - winnerCtSecs) : ''}</td>`,
        },
        ...(showTimeToWin
          ? [{
              key: 'timeToWin' as const,
              col: '<col class="bce" />',
              th: head('timeToWin', 'Time to win', ' title="How much less elapsed time the boat needed to tie the winner on corrected time (BCE)"'),
              cell: (r: RaceResultData) => {
                const secs = timeToWinSecs(r, winnerCtSecs!);
                return `<td class="mono">${secs != null ? formatTimeBehind(secs) : ''}</td>`;
              },
            }]
          : []),
        ...(showRatingToWin
          ? [{
              key: 'ratingToWin' as const,
              col: '<col class="bcr" />',
              th: head('ratingToWin', 'Rating to win', ' title="The rating that would have tied the winner on this elapsed time (BCR)"'),
              cell: (r: RaceResultData) => `<td class="mono">${ratingToWinText(r, winnerCtSecs!, { decimals: isOrcTot ? 4 : 3 })}</td>`,
            }]
          : []),
        ...(showSpeed
          ? [{
              key: 'speed' as const,
              col: '<col class="speed" />',
              th: head('speed', 'Speed (kn)', ` title="Average speed over the ${race.distanceNm!.toFixed(2)} NM course"`),
              cell: (r: RaceResultData) => {
                const kn = speedKn(r, race.distanceNm);
                return `<td class="mono">${kn != null ? kn.toFixed(2) : ''}</td>`;
              },
            }]
          : []),
      ].filter((c) => view.scoringShown(c.key))
    : [];
  const showIw = isOrcPcs && view.scoringShown('impliedWind');
  const showNewTcf = isNhc && view.scoringShown('newRating');
  const showNewH = isEcho && view.scoringShown('newRating');

  const rows = race.results
    .map((r, i) => {
      const rowClass = i % 2 === 0 ? 'odd' : 'even';
      const isRankTied = r.rank !== null && (rankCounts.get(r.rank) ?? 0) > 1;
      const rankText = r.rank !== null ? `${r.rank}${isRankTied ? '=' : ''}` : '';
      // Highlight the top-3 finishers' rank cell, reusing the summary table's
      // podium classes so per-race and summary podiums share one colour scheme.
      const podiumClass = r.rank !== null && r.rank >= 1 && r.rank <= 3 ? ` class="rank${r.rank}"` : '';
      const pointsText = esc(raceResultPointsText(r));
      const handicapCells = handicapColumns.map((c) => c.cell(r));
      const orcIwCell = showIw
        ? [`<td class="mono"${r.impliedWind != null ? ` title="${r.impliedWind.toFixed(5)} kt"` : ''}>${r.impliedWind != null ? r.impliedWind.toFixed(2) : ''}</td>`]
        : [];
      const nhcNewTcfCell = showNewTcf ? [renderNhcNewTcfCell(r)] : [];
      const echoNewHCell = showNewH ? [renderEchoNewHCell(r)] : [];
      const nhcCells = hasExplain ? renderNhcCells(r) : [];
      const echoCells = hasEchoExplain ? renderEchoCells(r) : [];
      return [
        `<tr class="${rowClass} racerow">`,
        ...columns.map((c) =>
          renderCompetitorCell(c, r, {
            rankCell: `<td${podiumClass}>${rankText}</td>`,
            showsWorldSailingId,
            flagSvgByCode,
          }),
        ),
        ...handicapCells,
        ...orcIwCell,
        ...nhcNewTcfCell,
        ...echoNewHCell,
        ...nhcCells,
        ...echoCells,
        `<td>${pointsText}</td>`,
        ...trackColumns.map((col) => `<td class="mono">${esc(col.value(r))}</td>`),
        `</tr>`,
      ].join('\n');
    })
    .join('\n');

  // competitor columns + Points
  const baseColCount = columns.length + 1;
  const colCount = baseColCount
    + handicapColumns.length
    + (showIw ? 1 : 0)
    + (showNewTcf ? 1 : 0) + (hasExplain ? 5 : 0)
    + (showNewH ? 1 : 0) + (hasEchoExplain ? 3 : 0)
    + trackColumns.length;
  const trackHeaders = trackColumns
    .map((col) => `\n${head(col.key, esc(col.header), col.title ? ` title="${esc(col.title)}"` : '')}`)
    .join('');
  const trackCols = trackColumns.map(() => '\n<col class="trackdata" />').join('');
  const handicapHeaders = handicapColumns.map((c) => `\n${c.th}`).join('');
  const handicapCols = handicapColumns.map((c) => `\n${c.col}`).join('');
  // "New TCF" is always visible for NHC fleets (alongside Finish/ET/TCF/CT) —
  // it's the next-race rating, the headline output of progressive scoring, so
  // it shows even when the scorer has opted out of publishing the underlying
  // calculations. The five SWNHC2015 explainability columns (Q, S, α, Z,
  // Adjustment) remain under the calculation toggle for verification.
  const nhcNewTcfHeader = showNewTcf ? `\n${head('newRating', 'New TCF')}` : '';
  const nhcNewTcfCol = showNewTcf ? '\n<col class="newtcf" />' : '';
  const nhcHeaders = hasExplain
    ? '\n<th class="nhc-detail">Q</th>\n<th class="nhc-detail">S</th>\n<th class="nhc-detail">α</th>\n<th class="nhc-detail">Z</th>\n<th class="nhc-detail">Adjustment</th>'
    : '';
  const nhcCols = hasExplain
    ? '\n<col class="fairtcf nhc-detail" />\n<col class="compscore nhc-detail" />\n<col class="alpha nhc-detail" />\n<col class="provisional nhc-detail" />\n<col class="adjustment nhc-detail" />'
    : '';
  const nhcSubheading = hasExplain
    ? (race.nhcHeader!.updateSuppressed
        ? `<p class="nhc-fleet-header nhc-detail" style="text-align:center; margin: 0 0 6px 0; font-size: 0.9em;">Rating system: NHC1 (SWNHC2015) &middot; Finishers: ${race.nhcHeader!.finisherCount} &middot; <strong>Rating update suppressed (${suppressionReason(race.nhcHeader!.minFinishers)})</strong></p>`
        : `<p class="nhc-fleet-header nhc-detail" style="text-align:center; margin: 0 0 6px 0; font-size: 0.9em;">Rating system: NHC1 (SWNHC2015) &middot; Finishers: ${race.nhcHeader!.finisherCount} &middot; μ(S) = ${race.nhcHeader!.sMean.toFixed(4)} &middot; σ(S) = ${race.nhcHeader!.sStdev.toFixed(4)} &middot; extreme if S &gt; ${race.nhcHeader!.sHi.toFixed(4)} or S &lt; ${race.nhcHeader!.sLo.toFixed(4)} (${race.nhcHeader!.extremeCount} this race) &middot; P50 = ${race.nhcHeader!.p50.toFixed(6)}${race.nhcHeader!.w51 != null ? ` &middot; W51 = ${race.nhcHeader!.w51.toFixed(6)}` : ''} &middot; Z51 = ${race.nhcHeader!.realignmentFactor.toFixed(6)}</p>`)
    : '';
  // ECHO IS-notation columns: 1/T_E, PI, Adjustment hide under the calculation
  // toggle; New H is always visible for ECHO fleets so competitors see next
  // race's handicap regardless of whether the math is being published. Header
  // reproduces the IS-formula inputs.
  const echoNewHHeader = showNewH ? `\n${head('newRating', 'New H')}` : '';
  const echoNewHCol = showNewH ? '\n<col class="newh" />' : '';
  const orcIwHeader = showIw ? `\n${head('impliedWind', 'Implied wind')}` : '';
  const orcIwCol = showIw ? '\n<col class="iw" />' : '';
  // The ORC audit line: how this race's corrected times were arrived at —
  // the scoring wind and its source, the course, and the scratch allowance.
  // Always visible: making PCS checkable by competitors is the point.
  const orcSubheading = race.orcHeader
    ? (() => {
        const h = race.orcHeader;
        const parts: string[] = [];
        if (h.distanceNm != null) {
          const legCount = h.legs?.length ? ` &middot; ${h.legs.length} legs` : '';
          // A recorded-wind race names the constructed course in its lead, so
          // the course part carries only the distance and legs.
          parts.push(
            h.courseModel === 'CC' && h.windRecorded
              ? `${h.distanceNm.toFixed(2)} NM${legCount}`
              : h.courseModel === 'CC'
              ? `Constructed course &middot; ${h.distanceNm.toFixed(2)} NM${legCount}`
              : h.courseModel
                ? `${h.courseModel === 'WL' ? 'Windward/leeward' : h.courseModel === 'CR' ? 'All-purpose' : 'Coastal'} course model &middot; ${h.distanceNm.toFixed(2)} NM`
                : `Course ${h.distanceNm.toFixed(2)} NM`,
          );
        }
        // On a PCS race the course model already names the method, and the
        // stored option duplicates it — the field name is only meaningful
        // for certificate single numbers and bands.
        if (h.option && h.scoringWind == null) {
          parts.push(`Rating field ${esc(h.optionLabel ?? h.option)}`);
        }
        if (h.scoringWind != null) {
          // Where the wind was recorded rather than derived, the legs say what
          // it was and the figure here is their distance-weighted average —
          // so it is the wind, not a finding about the fleet.
          parts.push(
            h.windRecorded
              ? `Wind ${h.scoringWind.toFixed(2)} kt`
              : `Scoring wind ${h.scoringWind.toFixed(2)} kt (${h.scoringWindOverridden ? 'set by the race committee' : "winner's implied wind"})`,
          );
        }
        if (h.scratchTod != null) parts.push(`Scratch allowance ${h.scratchTod.toFixed(1)} s/NM`);
        // Performance curves always correct time-on-distance (rule 402.9), so
        // only the recorded-wind options leave the correction to say.
        if (h.windRecorded) parts.push(h.appliedAsTot ? 'Time-on-time' : 'Time-on-distance');
        // The recorded-wind options are the constructed-course ones. They
        // read the certificate's curves too, but ORC treats them as their own
        // scoring option, and "performance curves" would read as PCS.
        const lead =
          h.windRecorded
            ? 'Scored on ORC constructed course at the recorded wind'
            : h.scoringWind != null
              ? 'Scored on ORC performance curves'
              : h.scratchTod != null
                ? 'Scored on ORC time-on-distance'
                : 'Scored on an ORC certificate rating';
        // Bearings and winds are stored true; a sailor reads them off a
        // compass, so they print in magnetic with the true figure beside, and
        // the variation that was applied is stated so a reader can check it.
        const v = h.legsVariation;
        // A course kept in magnetic prints as it was given: there is no
        // variation to work out a true figure from.
        const direction = (deg: number) => (h.legsMagnetic ? `${formatDeg(deg)}°M` : formatBearing(deg, v, { both: true }));
        const directionNote = v
          ? `Magnetic at ${esc(describeVariation(v))}.`
          : h.legsMagnetic
            ? 'Magnetic, as the course was recorded; there was no position to read the variation at.'
            : '';
        // The leg record, one row a leg: under the race committee's own label
        // for it where the course came with one, and with the wind speed and
        // current where they were recorded, since they are scored. Numbered as
        // the drawing above it numbers its legs.
        const legs = h.legs ?? [];
        const hasWindSpeed = legs.some((leg) => leg.windSpeedKts != null);
        const hasCurrent = legs.some((leg) => leg.currentSpeedKts != null && leg.currentDirectionDeg != null);
        const legsTable = legs.length
          ? `<div class="orc-course-legs-wrap"><table class="orc-course-legs">\n<thead><tr><th>Leg</th><th>Distance</th><th>Bearing</th><th>Wind</th>${hasWindSpeed ? '<th>Wind speed</th>' : ''}${hasCurrent ? '<th>Current</th>' : ''}</tr></thead>\n<tbody>\n${legs
              .map(
                (leg, i) =>
                  `<tr class="${i % 2 === 0 ? 'odd' : 'even'}"><td class="leg">${i + 1}${leg.name ? ` <span class="legname">${esc(leg.name)}</span>` : ''}</td><td class="num">${leg.distanceNm.toFixed(2)} NM</td><td class="num">${direction(leg.bearingDeg)}</td><td class="num">${direction(leg.windDirectionDeg)}</td>${hasWindSpeed ? `<td class="num">${leg.windSpeedKts != null ? `${leg.windSpeedKts} kt` : ''}</td>` : ''}${hasCurrent ? `<td class="num">${leg.currentSpeedKts != null && leg.currentDirectionDeg != null ? `${leg.currentSpeedKts} kt to ${direction(leg.currentDirectionDeg)}` : ''}</td>` : ''}</tr>`,
              )
              .join('\n')}\n</tbody>\n</table></div>${directionNote ? `<p class="orc-course-variation" style="text-align:center; margin: 0 0 6px 0; font-size: 0.8em;">${directionNote}</p>` : ''}`
          : '';
        // Folded away by default, the map with the legs under it: unfolded
        // they push the results table off a phone, and the audit line above
        // already gives the distance, the leg count and the wind. A closed
        // <details> doesn't print, which matches how the NHC and ECHO
        // calculation toggles already behave.
        const drawnNote = h.courseSvgAnchored
          ? '<p class="orc-course-note" style="text-align:center; margin: 0 0 6px 0; font-size: 0.8em;">Drawn from the legs below, from where the first leg starts &mdash; the only recorded position on the course; every other point is where the race committee&rsquo;s bearings and distances lead.</p>'
          : `<p class="orc-course-note" style="text-align:center; margin: 0 0 6px 0; font-size: 0.8em;">Drawn from the legs below &mdash; the bearings and distances are the race committee&rsquo;s; the course&rsquo;s position on the water is not recorded.${h.legsMagnetic ? ' Magnetic north is up.' : ''}</p>`;
        const drawingBlock = h.courseSvg
          ? `<div class="orc-course-drawing" style="max-width: 480px; margin: 0 auto 8px auto;">${h.courseSvg}</div>${drawnNote}`
          : '';
        const drawing = drawingBlock || legsTable
          ? `\n<details class="orc-course"><summary>Show course</summary>${drawingBlock}${legsTable}</details>`
          : '';
        // Beside the course and folded the same way: this is what the course
        // bought off the certificate, and a competitor goes looking for it
        // only once they've understood the course itself.
        const mix = h.mix
          ? `\n<details class="orc-course orc-mix"><summary>Show handicap mix</summary><div class="orc-mix-body">${renderOrcMixHtml(h.mix, h.mixBoat, h.appliedAsTot === true)}</div></details>`
          : '';
        return `<p class="orc-fleet-header" style="text-align:center; margin: 0 0 6px 0; font-size: 0.9em;">${lead}${parts.length ? ` &middot; ${parts.join(' &middot; ')}` : ''}</p>${drawing}${mix}\n`;
      })()
    : '';
  const echoHeaders = hasEchoExplain
    ? '\n<th class="echo-detail">1/T_E</th>\n<th class="echo-detail">PI</th>\n<th class="echo-detail">Adjustment</th>'
    : '';
  const echoCols = hasEchoExplain
    ? '\n<col class="recip echo-detail" />\n<col class="pi echo-detail" />\n<col class="adjustment echo-detail" />'
    : '';
  const echoSubheading = hasEchoExplain
    ? `<p class="echo-fleet-header echo-detail" style="text-align:center; margin: 0 0 6px 0; font-size: 0.9em;">Rating system: ECHO &middot; α = ${race.echoHeader!.alpha} &middot; Finishers: ${race.echoHeader!.finisherCount} &middot; ΣH_S = ${race.echoHeader!.sumH.toFixed(3)} &middot; Σ(1/T_E) = ${race.echoHeader!.sumReciprocalEt.toFixed(5)}${race.echoHeader!.updateSuppressed ? ` &middot; <strong>Rating update suppressed (${suppressionReason(race.echoHeader!.minFinishers)})</strong>` : ''}</p>`
    : '';

  const nameStr = race.name ? `${esc(race.name)}&nbsp;&mdash;&nbsp;` : '';
  // The Points column here is the race's own score at face value; the
  // multiplier applies in the series total, so say so where the two differ.
  // In high point the Points column is the weighted score already, and the
  // caption below gives the weight, so only the discard policy is left to say.
  const optionsRace = race.highPointCaption ? { ...race, pointsMultiplier: undefined } : race;
  const optionsNote = hasScoringOptions(optionsRace) ? scoringOptionsLegend(optionsRace, 'This race') : '';
  const highPointSubheading = race.highPointCaption
    ? `<p class="racehighpoint" style="text-align:center; margin: 0 0 6px 0; font-size: 0.9em;">${esc(race.highPointCaption)}</p>\n`
    : '';
  const labelsLegend = penaltyLabelLegend(race.results.map((r) => r.penaltyLabel ?? ''));
  const optionsSubheading = optionsNote
    ? `<p class="raceoptions" style="text-align:center; margin: 0 0 6px 0; font-size: 0.9em;">${esc(optionsNote)}</p>\n`
    : '';
  // The race record: conditions, then whoever ran it. Two lines rather than
  // one — a scorer reading down a page is looking for the wind or for the
  // team, and rarely both at once.
  const conditionsSubheading = hasConditions(race.conditions)
    ? `<p class="raceconditions" style="text-align:center; margin: 0 0 6px 0; font-size: 0.9em;">${esc(formatConditions(race.conditions))}</p>\n`
    : '';
  const officialsSubheading = hasOfficials(race.officials)
    ? `<p class="raceofficials" style="text-align:center; margin: 0 0 6px 0; font-size: 0.9em;">${esc(formatOfficials(race.officials))}</p>\n`
    : '';
  const labelStr = opts?.suppressLabel ? '' : `${esc(race.label)}&nbsp;&mdash;&nbsp;`;
  const anchorAttr = opts?.suppressAnchor ? '' : ` id="${esc(race.anchorId)}"`;
  return `<h3 class="racetitle"${anchorAttr}>${labelStr}${nameStr}${dateStr}${startStr}</h3>
${highPointSubheading}${optionsSubheading}${conditionsSubheading}${officialsSubheading}${orcSubheading}${nhcSubheading}${echoSubheading}<div class="tablewrap"><table class="racetable" cellspacing="0" cellpadding="0" border="0">
<colgroup span="${colCount}">
${columns.map((c) => `<col class="${columnClass(c.key)}" />\n`).join('')}${handicapCols}${orcIwCol}${nhcNewTcfCol}${echoNewHCol}${nhcCols}${echoCols}
<col class="points" />${trackCols}
</colgroup>
<thead>
<tr class="titlerow">
${columns.map(columnHeaderCell).join('\n')}${handicapHeaders}${orcIwHeader}${nhcNewTcfHeader}${echoNewHHeader}${nhcHeaders}${echoHeaders}
${head('points', 'Points')}${trackHeaders}
</tr>
</thead>
<tbody>
${rows}
</tbody>
</table></div>${labelsLegend ? `\n${labelsLegend}` : ''}`;
}

/** Emit one `<symbol>` per referenced nationality code, deduped, so 200
 *  same-nation competitors share a single ~1 KB SVG def rather than copying
 *  it into every row. A rasterized flag becomes a symbol wrapping one
 *  `<image>`, so the cells and CSS need not know which kind they got. Codes
 *  without a flag in `flagSvgByCode` are skipped here and fall back to
 *  text-only rendering in the Nat cell. */
export function renderFlagDefs(
  referencedCodes: readonly string[],
  flagSvgByCode: Readonly<Record<string, NationalFlag>> | undefined,
): string {
  if (!flagSvgByCode) return '';
  const symbols: string[] = [];
  for (const code of referencedCodes) {
    const flag = flagSvgByCode[code];
    if (!flag) continue;
    const body = flag.raster
      ? `<image href="${esc(flag.raster.src)}" width="${flag.raster.width}" height="${flag.raster.height}"/>`
      : flag.inner;
    symbols.push(`<symbol id="flag-${esc(code)}" viewBox="${esc(flag.viewBox)}">${body}</symbol>`);
  }
  if (symbols.length === 0) return '';
  // Hide the host SVG visually while keeping referenced <use> targets resolvable.
  return `<svg xmlns="http://www.w3.org/2000/svg" style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true"><defs>${symbols.join('')}</defs></svg>`;
}

/** One symbol per club chart the page's course drawings refer to. Charts
 *  are collected from every race, then kept only where a drawing in the
 *  rendered `content` uses them — a standings-only page, or races trimmed
 *  off a long one, would otherwise carry a few hundred kilobytes of chart
 *  that nothing shows. */
function renderCourseChartDefs(sections: readonly SeriesResultsData[], content: string): string {
  const charts = new Map<string, CourseBackground>();
  for (const data of sections) {
    for (const race of data.races) {
      const chart = race.orcHeader?.courseChart;
      if (chart && !charts.has(chart.id) && content.includes(`href="#${chart.id}"`)) {
        charts.set(chart.id, chart.background);
      }
    }
  }
  return [...charts].map(([id, background]) => renderCourseBackgroundSymbol(background, id)).join('');
}

/** Render a single Nat cell: flag stacked above the canonical code (matching
 *  the Sailwave layout). Unknown codes (not in `flagSvgByCode`) render
 *  code-only. Empty values render an empty cell so the column stays aligned. */
function renderNationalityCell(
  code: string | undefined,
  flagSvgByCode: Readonly<Record<string, NationalFlag>> | undefined,
): string {
  if (!code) return `<td class="nat"></td>`;
  const hasFlag = flagSvgByCode != null && flagSvgByCode[code] != null;
  const flagSpan = hasFlag
    ? `<span class="flag"><svg xmlns="http://www.w3.org/2000/svg"><use href="#flag-${esc(code)}" /></svg></span>`
    : '';
  return `<td class="nat">${flagSpan}<span class="nattext">${esc(code)}</span></td>`;
}

/** Render a Sailor ID cell as a link to the sailor's World Sailing biography.
 *  Published results are where a competitor goes looking for their own record,
 *  and the ID is only useful if it takes them there. */
function renderWorldSailingIdCell(id: string | undefined): string {
  if (!id) return `<td class="wsid"></td>`;
  return `<td class="wsid"><a href="${esc(worldSailingProfileUrl(id))}" target="_blank" rel="noopener noreferrer">${esc(id)}</a></td>`;
}

/** Render the always-visible "New TCF" cell for one row. The next-race rating
 *  is the headline output of progressive scoring, so we surface it alongside
 *  Finish/ET/TCF/CT rather than hiding it under the calculation toggle.
 *  Non-finishers carry their TCF unchanged; the cell shows "unchanged". */
function renderNhcNewTcfCell(r: RaceResultData): string {
  const nhc = r.nhc;
  if (!nhc) return `<td></td>`;
  if (!nhc.isFinisher) return `<td class="mono">unchanged</td>`;
  return `<td class="mono">${nhc.newTcf.toFixed(3)}</td>`;
}

/** Render the five SWNHC2015 explainability cells for one row. Rating/finish/
 *  ET/CT and New TCF are always-visible columns rendered elsewhere; this
 *  helper only emits the five cells that hide under the viewer toggle.
 *
 *  Non-finishers leave the five computational cells blank. The verification
 *  contract: a competitor with a calculator should be able to reproduce
 *  the always-visible New TCF from these published values and the
 *  fleet-header Z51 via   New TCF ≈ round(Z × Z51, 3).
 *
 *  The S cell carries a † marker when the boat was classified as extreme
 *  (so the four-way α split — non-ext 0.30/0.15 vs extreme 0.15/0.075 — is
 *  visible at a glance). */
function renderNhcCells(r: RaceResultData): string[] {
  const nhc = r.nhc;
  if (!nhc || !nhc.isFinisher) {
    return [
      `<td class="nhc-detail"></td>`,
      `<td class="nhc-detail"></td>`,
      `<td class="nhc-detail"></td>`,
      `<td class="nhc-detail"></td>`,
      `<td class="nhc-detail"></td>`,
    ];
  }
  const sCell = nhc.compScore != null
    ? `${nhc.compScore.toFixed(4)}${nhc.isExtreme ? ' &dagger;' : ''}`
    : '';
  return [
    `<td class="mono nhc-detail">${nhc.fairTcf != null ? nhc.fairTcf.toFixed(4) : ''}</td>`,
    `<td class="mono nhc-detail">${sCell}</td>`,
    `<td class="mono nhc-detail">${nhc.alphaApplied != null ? nhc.alphaApplied.toFixed(3) : ''}</td>`,
    `<td class="mono nhc-detail">${nhc.provisionalTcf != null ? nhc.provisionalTcf.toFixed(4) : ''}</td>`,
    `<td class="mono nhc-detail">${nhc.adjustment != null ? formatSigned(nhc.adjustment, 4) : ''}</td>`,
  ];
}

/** Render the always-visible "New H" cell for one row. Mirrors
 *  renderNhcNewTcfCell for ECHO. */
function renderEchoNewHCell(r: RaceResultData): string {
  const echo = r.echo;
  if (!echo) return `<td></td>`;
  if (!echo.isFinisher) return `<td class="mono">unchanged</td>`;
  return `<td class="mono">${echo.newH.toFixed(3)}</td>`;
}

/** Render the three ECHO IS-notation explainability cells for one row. The
 *  rating/finish/ET/CT columns and New H (always-visible) are rendered
 *  elsewhere; this helper only emits the three cells that hide under the
 *  ECHO viewer toggle.
 *
 *  Non-finishers leave the three computational cells blank. The verification
 *  contract: a competitor with a calculator should be able to reproduce the
 *  always-visible New H from these published values via H + α × (PI − H),
 *  with PI verifiable from ΣH_S, T_E, and the fleet-header Σ(1/T_E). */
function renderEchoCells(r: RaceResultData): string[] {
  const echo = r.echo;
  if (!echo || !echo.isFinisher) {
    return [
      `<td class="echo-detail"></td>`,
      `<td class="echo-detail"></td>`,
      `<td class="echo-detail"></td>`,
    ];
  }
  return [
    `<td class="mono echo-detail">${echo.reciprocalEt != null ? echo.reciprocalEt.toFixed(5) : ''}</td>`,
    `<td class="mono echo-detail">${echo.pi != null ? echo.pi.toFixed(4) : ''}</td>`,
    `<td class="mono echo-detail">${echo.adjustment != null ? formatSigned(echo.adjustment, 4) : ''}</td>`,
  ];
}

function formatSigned(n: number, digits: number): string {
  return n >= 0 ? `+${n.toFixed(digits)}` : n.toFixed(digits);
}

/** One list column's cell — the role people (owner, helm) and the clubs: a
 *  single value as plain text, several stacked one per line. Returns escaped
 *  HTML — callers embed it as-is. */
export function renderListCell(values: string[] | undefined): string {
  const list = (values ?? []).filter((v) => v.trim());
  if (list.length <= 1) return esc(list[0] ?? '');
  return list.map(esc).join('<br>');
}

/** The competitor fields a results row carries, as a cell reads them. The
 *  standings and race rows have this shape already; the entry list's rows
 *  are mapped onto it. */
interface CompetitorCellRow extends ColumnRow {
  sailNumber: string;
  /** Primary person(s). */
  helm: string[];
  fleetNames?: string[];
}

/** An entry-list row as the column decisions read it. */
function entryColumnRow(r: CompetitorListRow): ColumnRow {
  return entryCellRow(r);
}

function entryCellRow(r: CompetitorListRow): CompetitorCellRow {
  return {
    sailNumber: r.sailNumber,
    bowNumber: r.bowNumber,
    entryNumber: r.entryNumber,
    tallyNumber: r.tallyNumber,
    boatName: r.boatName,
    boatClass: r.boatClass,
    helm: r.names,
    helmRole: r.helms,
    owner: r.owners,
    crewNames: r.crewNames,
    clubs: r.clubs,
    nationality: r.nationality,
    worldSailingId: r.worldSailingId,
    subdivisions: r.subdivisions,
    customFields: r.customFields,
    gender: r.gender,
    age: r.age,
    fleetNames: r.fleetNames,
  };
}

/** A column title as heading HTML: escaped, its lines (a title in two
 *  languages) one above the other. */
function titleHtml(title: string): string {
  return title.split('\n').map(esc).join('<br>');
}

/** A competitor column's heading cell. */
function columnHeaderCell(column: CompetitorColumn): string {
  return `<th>${titleHtml(column.header)}</th>`;
}

/** A person list on one line, joined with " & ", or one name per line. */
function personListCell(values: string[] | undefined, join: boolean | undefined): string {
  return join ? esc(formatPrimaryNames(values ?? [])) : renderListCell(values);
}

/** One competitor column's cell. `rankCell` is the table's own Rank cell —
 *  the series rank in the standings, the race rank in a race table. */
function renderCompetitorCell(
  column: CompetitorColumn,
  row: CompetitorCellRow,
  ctx: {
    rankCell: string;
    /** The WS ID column is on this table, so it carries the bio link. */
    showsWorldSailingId: boolean;
    flagSvgByCode: Readonly<Record<string, NationalFlag>> | undefined;
  },
): string {
  const axisId = subdivisionAxisId(column.key);
  if (axisId != null) return `<td>${esc(row.subdivisions?.[axisId] ?? '')}</td>`;
  const fieldId = customFieldId(column.key);
  if (fieldId != null) return `<td>${esc(row.customFields?.[fieldId] ?? '')}</td>`;
  switch (column.key) {
    case 'rank': return ctx.rankCell;
    case 'fleet': return `<td>${esc((row.fleetNames ?? []).join(', '))}</td>`;
    case 'sailNumber': return `<td>${esc(row.sailNumber)}</td>`;
    case 'bowNumber': return `<td>${esc(row.bowNumber ?? '')}</td>`;
    case 'entryNumber': return `<td>${esc(row.entryNumber ?? '')}</td>`;
    case 'tallyNumber': return `<td>${esc(row.tallyNumber ?? '')}</td>`;
    case 'boatName': return `<td>${esc(row.boatName ?? '')}</td>`;
    case 'boatClass': return `<td>${esc(row.boatClass ?? '')}</td>`;
    case 'primary': {
      // A name list the scorer wants on one line is joined before it is
      // paired, so "J. Murphy & M. Murphy / A. Crew" stays one line.
      const names = column.joinNames ? [formatPrimaryNames(row.helm)] : row.helm;
      const crew = column.joinCrew && row.crewNames?.length ? [formatPrimaryNames(row.crewNames)] : row.crewNames;
      return `<td>${renderHelmCell(names, crew, column.pairCrew === true, helmBioUrl(row.worldSailingId, ctx.showsWorldSailingId))}</td>`;
    }
    case 'helm': return `<td>${personListCell(row.helmRole, column.joinNames)}</td>`;
    case 'owner': return `<td>${personListCell(row.owner, column.joinNames)}</td>`;
    case 'crewName': return `<td>${personListCell(row.crewNames, column.joinNames)}</td>`;
    case 'club': return `<td>${renderListCell(row.clubs)}</td>`;
    case 'nationality': return renderNationalityCell(row.nationality, ctx.flagSvgByCode);
    case 'worldSailingId': return renderWorldSailingIdCell(row.worldSailingId);
    case 'age': return `<td>${row.age != null ? row.age : ''}</td>`;
    case 'gender': return `<td>${esc(row.gender ?? '')}</td>`;
    case 'country': {
      const code = row.nationality;
      return `<td>${code ? esc(lookupCode(code)?.name ?? code) : ''}</td>`;
    }
  }
  return '<td></td>';
}

/** Compose the combined primary/crew cell. The single-person, single-crew
 *  case keeps the classic one-line "Helm / Crew"; any more people — a
 *  syndicate primary or a keelboat crew — stack one name per line, primary
 *  first. With `bioUrl`, the primary name(s) link there (crew stay plain).
 *  Returns escaped HTML — callers embed it as-is. */
export function renderHelmCell(
  helm: string[],
  crewNames: string[] | undefined,
  showCrewName: boolean,
  bioUrl?: string,
): string {
  const primary = helm.filter((n) => n.trim());
  const crew = showCrewName ? (crewNames ?? []).filter((n) => n.trim()) : [];
  const name = (n: string) =>
    bioUrl
      ? `<a href="${esc(bioUrl)}" target="_blank" rel="noopener noreferrer">${esc(n)}</a>`
      : esc(n);
  if (primary.length <= 1 && crew.length === 0) return primary[0] ? name(primary[0]) : '';
  if (primary.length === 1 && crew.length === 1) return `${name(primary[0])} / ${esc(crew[0])}`;
  return [...primary.map(name), ...crew.map(esc)].join('<br>');
}

/** The helm cell's link target: the World Sailing bio, but only when the WS
 *  ID column is not on the table — when it is, the ID carries the link and
 *  the name stays plain, so a row never links to the profile twice. */
function helmBioUrl(
  worldSailingId: string | undefined,
  showWorldSailingId: boolean,
): string | undefined {
  return !showWorldSailingId && worldSailingId ? worldSailingProfileUrl(worldSailingId) : undefined;
}

// ---- Helpers ----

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
 *  code, `TPO(2pts)`. The legend beneath the table says what a named one is;
 *  see {@link penaltyLabelLegend}. Plain text: the label is the scorer's own,
 *  so a caller writing HTML escapes the result, as the cell renderers do. */
function penaltyLabelText(code: PenaltyCode, override: number | null, label?: string, inPoints?: boolean): string {
  const shown = code === 'DPI' && label?.trim() ? label.trim() : code;
  if (override === null) return shown;
  return `${shown}(${penaltyAmountText(code, override, inPoints)})`;
}


/** A sentence naming the races left out of these standings because they are
 *  not scored yet — their start carries no course for the fleet's scoring
 *  option to correct over. Empty when every race is scored. Read off the
 *  first row: the flag is a property of the race, not of the competitor. */
function notYetScoredLegend(
  standings: { raceScores: RaceScoreData[] }[],
  races: { label: string }[],
): string {
  const first = standings[0];
  if (!first) return '';
  const names = first.raceScores
    .map((sc, i) => (sc.isNotScored ? races[i]?.label : undefined))
    .filter((label): label is string => !!label);
  if (names.length === 0) return '';
  const list = names.length === 1
    ? names[0]
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const verb = names.length === 1 ? 'is' : 'are';
  return `<p class="notscored">${esc(list)} ${verb} not scored yet — waiting for the course the fleet's scoring option corrects over, and left out of these standings until it is entered.</p>`;
}

/** A sentence naming every scorer-named DPI on a page, so a reader meeting
 *  "TPO" in a score cell can find out what it is. Empty when none is named. */
function penaltyLabelLegend(labels: Iterable<string>): string {
  const named = [...new Set([...labels].map((l) => l.trim()).filter(Boolean))].sort();
  if (named.length === 0) return '';
  const list = named.map(esc).join(', ');
  return `<p class="penaltylabels">${list}: discretionary points penalty (DPI), the points as shown.</p>`;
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

function renderScoreText(
  points: number,
  resultCode: ResultCode | null,
  penaltyCode: PenaltyCode | null,
  penaltyOverride: number | null,
  isDiscard: boolean,
  isRedress: boolean,
  penaltyLabel?: string,
  penaltyInPoints?: boolean,
): string {
  return esc(scoreDisplayText(points, resultCode, penaltyCode, penaltyOverride, isDiscard, isRedress, penaltyLabel, penaltyInPoints));
}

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

/**
 * The absolute origin the app is served from, for the one URL a published page
 * has to state in full: the share card's image. Everything else a page
 * references is relative, because the same HTML is what a club uploads to its
 * own server over FTP.
 */
function appOrigin(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/+$/, '');
}

/**
 * The `og:`/`twitter:` block for a results page. A results link is shared by
 * being pasted into a WhatsApp group, and without these the card renders with
 * the title, "sail scoring results" and no image — and the previewer, having
 * no `og:image` to fetch, goes hunting for `/favicon.ico` instead.
 *
 * No `og:url`: the renderer knows the app's origin but not where this page
 * will be served, since the same file is uploaded to club servers over FTP.
 * A previewer falls back to the URL it fetched, which is the right answer for
 * both destinations; a stated-but-wrong one would not be.
 */
function renderOpenGraphTags(title: string, description: string): string {
  const origin = appOrigin();
  const image = origin ? `${origin}/opengraph-image.png` : '';
  return [
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Sail Scoring">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    ...(image ? [`<meta property="og:image" content="${esc(image)}">`] : []),
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(description)}">`,
    ...(image ? [`<meta name="twitter:image" content="${esc(image)}">`] : []),
  ].join('\n');
}

/** When a provisional page says its results are as of — the time and date
 *  every page's status line stamps. Exported so a published page's content
 *  hash can blank exactly this text: a page that differs from its published
 *  copy only in when it was built has not changed. */
export function provisionalAsOf(d: Date): string {
  return `${formatTime(d)} on ${formatDate(d)}`;
}

function formatTime(d: Date): string {
  return d.toLocaleTimeString('en-IE', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: instanceTimeZone(),
    timeZoneName: 'short',
  });
}

function formatDate(d: Date): string {
  return d.toLocaleDateString('en-IE', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: instanceTimeZone(),
  });
}

function formatIsoDate(iso: string): string {
  // Parse without timezone conversion
  const [year, month, day] = iso.split('-').map(Number);
  const d = new Date(year, month - 1, day);
  return d.toLocaleDateString('en-IE', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** "19 Sept": a race's day where the year goes without saying. */
function formatDayMonth(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  const d = new Date(year, month - 1, day);
  return d.toLocaleDateString('en-IE', { month: 'short', day: 'numeric' });
}

/** Escape HTML special characters */
/** Ensure a link URL is absolute so it points outward rather than resolving
 *  relative to the results page. Sailwave (and scorers) often store a bare host
 *  like "www.hyc.ie" or "ilcaireland.com/event/"; prefix https:// when there's
 *  no scheme. Leaves already-absolute and protocol-relative URLs untouched. */
function externalHref(url: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//')) return url;
  return `https://${url}`;
}

/** Wrap `inner` HTML in an anchor to `url` when `url` is non-empty; otherwise
 *  return `inner` unchanged. Used to make the header logos clickable. */
function maybeLink(url: string | undefined, inner: string): string {
  if (!url) return inner;
  return `<a href="${esc(externalHref(url))}" target="_top" rel="noopener">${inner}</a>`;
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

/** How much of a cell's shade it gets: five steps, so the grid reads as a
 *  shape at a glance without the number ever being the only signal. Scaled
 *  to the grid's own largest weight — a constructed course with a short
 *  offset leg would otherwise be one dark row and six blank ones. */
function mixCellClass(weight: number, largest: number): string {
  if (Math.abs(weight) < 5e-5) return 'm0';
  const step = Math.min(5, Math.max(1, Math.ceil((Math.abs(weight) / largest) * 5)));
  return weight < 0 ? `mn${Math.min(3, step)}` : `m${step}`;
}

function mixPct(weight: number): string {
  if (Math.abs(weight) < 5e-5) return '0';
  const pct = weight * 100;
  return Math.abs(pct) < 9.95 ? pct.toFixed(1) : pct.toFixed(0);
}

/**
 * The handicap-mix grid: which cells of the scratch boat's allowance matrix
 * this race's rating was mixed from. Folded away by the caller, like the
 * course drawing it sits beside.
 */
function renderOrcMixHtml(mix: OrcMix, boat: string | undefined, appliedAsTot = false): string {
  const largest = Math.max(
    ...mix.cells.map((row) => Math.max(...row.map((c) => Math.abs(c)))),
    1e-9,
  );
  const head = mix.columns.map((c) => `<th>${c.windKt}</th>`).join('');
  const body = mix.rows
    .map((row, ri) => {
      const cells = row.allowances
        .map((allowance, ci) => {
          const weight = mix.cells[ri][ci];
          const title =
            Math.abs(weight) < 5e-5
              ? `${allowance.toFixed(1)} s/NM — not used at this scoring wind`
              : `${allowance.toFixed(1)} s/NM, contributing ${(weight * allowance).toFixed(1)} s/NM`;
          return `<td class="${mixCellClass(weight, largest)}" title="${esc(title)}">${mixPct(weight)}</td>`;
        })
        .join('');
      const share = mix.cells[ri].reduce((sum, c) => sum + c, 0);
      return `<tr><th scope="row">${esc(row.label)}</th>${cells}<td class="mtot">${mixPct(share)}</td></tr>`;
    })
    .join('\n');
  const foot = mix.columns.map((c) => `<td>${mixPct(c.weight)}</td>`).join('');
  // Both numbers, always: at a tabulated scoring wind they agree exactly, and
  // where they don't the gap is the spline interpolating boat speeds rather
  // than allowances. Saying so is cheaper than a competitor finding it.
  const interpolated =
    'Between tabulated wind speeds the curve is interpolated through boat speeds rather than allowances,';
  // Time-on-time anchors on no scratch allowance, so the weights are not
  // what the fleet was corrected on; and the rating is a step further on
  // from the allowance, which is worth saying whichever branch runs.
  const whatItIs = appliedAsTot
    ? 'the allowance this race was scored on'
    : 'the allowance the fleet was corrected on';
  const totNote = appliedAsTot
    ? ' A time-on-time rating is 600 divided by the applied allowance.'
    : '';
  const reconcile = mix.exact
    ? `The scoring wind landed on a tabulated speed, so one column carries the whole rating: these weights come to <strong>${mix.weightedSum.toFixed(1)} s/NM</strong>, ${whatItIs}.`
    : Math.abs(mix.weightedSum - mix.appliedTod) < 0.05
      ? `These weights come to <strong>${mix.weightedSum.toFixed(1)} s/NM</strong>, ${whatItIs}. ${interpolated} so the grid attributes the rating rather than reproducing it — here the two agree to the tenth anyway.`
      : `These weights come to ${mix.weightedSum.toFixed(1)} s/NM against the <strong>${mix.appliedTod.toFixed(1)} s/NM</strong> actually applied. ${interpolated} so the grid attributes the rating without reproducing it.`;
  const whose = boat ? `${esc(boat)}&rsquo;s certificate` : 'the scratch boat&rsquo;s certificate';
  const at = appliedAsTot
    ? `the wind recorded on the course, ${mix.scoringWind.toFixed(2)} kt`
    : `a scoring wind of ${mix.scoringWind.toFixed(2)} kt`;
  return (
    `<table class="orc-mix-grid"><thead><tr><th class="mcorner">Time allowances in secs/NM</th>${head}<th class="mtot">Course</th></tr></thead>\n` +
    `<tbody>\n${body}\n</tbody>\n` +
    `<tfoot><tr><th scope="row">Wind weight</th>${foot}<td class="mtot">&nbsp;</td></tr></tfoot></table>\n` +
    `<p class="orc-mix-note">Read off ${whose}, at ${at}. ${reconcile}${totNote}</p>`
  );
}

// ---- Assembly helper ----

/**
 * Assemble SeriesResultsData from raw scoring outputs.
 * Call this from the standings page before passing to renderSeriesHtml().
 */
export function assembleSeriesResultsData(
  series: { name: string; venue: string; venueLogoUrl?: string; eventLogoUrl?: string; venueUrl?: string; eventUrl?: string; sponsors?: SeriesSponsor[]; venuePosition?: { lat: number; lng: number } },
  races: Array<{ id: string; raceNumber: number; order?: number; name?: string | null; date: string; discardPolicy?: RaceDiscardPolicy; pointsMultiplier?: number; conditions?: RaceConditions; officials?: RaceOfficial[] }>,
  standings: Array<{
    rank: number;
    competitor: { id: string; sailNumber: string; bowNumber?: string; entryNumber?: string; tallyNumber?: string; boatName?: string; boatClass?: string; names: string[]; owners?: string[]; helms?: string[]; crewNames?: string[]; clubs?: string[]; nationality?: string; worldSailingId?: string; subdivisions?: Record<string, string>; customFields?: Record<string, string>; gender?: 'M' | 'F' | ''; age?: number | null };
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
  competitorsById: Map<string, { sailNumber: string; bowNumber?: string; entryNumber?: string; tallyNumber?: string; boatName?: string; boatClass?: string; names: string[]; owners?: string[]; helms?: string[]; crewNames?: string[]; clubs?: string[]; nationality?: string; worldSailingId?: string; subdivisions?: Record<string, string>; customFields?: Record<string, string>; gender?: 'M' | 'F' | ''; age?: number | null; ircTcc?: number; vprsTcc?: number; fixedTcf?: number; pyNumber?: number; ytcNumber?: number; orcCert?: OrcCertData; ircCert?: { certNumber?: string }; ircSecondaryCert?: { certNumber?: string } }>,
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
