import { ratingFieldSchema } from './validation/race-rating-override';
import type {
  FinishRecording,
  ResultCode,
  PenaltyCode,
  DiscardThreshold,
  ProportionalDiscard,
  SubSeriesDiscards,
  DnfScoring,
  HighPointFormula,
  PointsSystem,
  SeriesScoringCode,
  CompetitorFieldKey,
  MultiPersonFieldKey,
  PrimaryPersonLabel,
  Finish,
  FinishTrackData,
  Fleet,
  IrcCertRecord,
  SubdivisionAxis,
  CustomField,
  ResultsColumn,
  LogoDefaults,
  Series,
  SeriesSponsor,
  Prize,
  OfficialRole,
  RaceConditions,
  RaceDiscardPolicy,
  Race,
  RaceFleetChange,
  RaceOfficial,
  RaceRatingOverride,
  RaceStartCourse,
  RatingField,
} from './types';
import type {
  CompetitorRepository,
  FinishRepository,
  FleetRepository,
  RaceRepository,
  RaceStartRepository,
  RaceRatingOverrideRepository,
  SeriesRepository,
  SubSeriesRepository,
} from './repository';
import { upgradeCourseLibrary } from './course-library-upgrade';
import { upgradeDncRule } from './dnc-rule-upgrade';
import { instanceTimeZone } from './instance-time-zone';
import { orcCertFromSummary, orcCertSummary } from './orc-certificate';
import { withoutPrizes } from './prizes';
import { hasConditions } from './race-conditions';
import {
  OFFICIAL_CUSTOM_ROLE_MAX_LENGTH,
  isOfficialRole,
  tidyOfficials,
} from './race-officials';
import { calculateFleetStandings, calculateRaceScores, buildRaceFleetExclusionMap, discardRuleOf, startKeyResolver } from './scoring';
import { seriesCodeTable } from './scoring-codes';
import { tidySponsors } from './series-sponsors';
import { pointsSystemFields } from './high-point';
import { customFieldValues, publishedCustomFields } from './results-columns';
import { loadSeriesSnapshot, type SeriesSnapshot } from './series-snapshot';
import type { SeriesFileSplitRound } from './series-file';
import { RefusedSettingError } from './refused-setting-error';
import {
  refusedSplitFleetConfigMessage,
  splitFleetUpgradeContext,
  upgradeSplitFleetConfig,
  upgradeSplitFleetRaceNames,
  upgradeSplitFleetCarry,
} from './split-fleet-config-upgrade';
import {
  assembleSplitFleetData,
  splitFleetStandings,
  type RenderSplitRound,
  type SplitFleetConfig,
  type SplitStandingRow,
} from './split-fleets';
import {
  defaultEnabledCompetitorFields,
  formatPrimaryNames,
  DEFAULT_PRIMARY_PERSON_LABEL,
} from './competitor-fields';
import { disambiguateSeriesName } from './series-name';

// ---- Public export type ----
//
// A stripped-down, public-facing snapshot of a series. Intentionally excludes all
// scorer-private fields: ftpServerId, ftpHost, ftpPath, ftpPaths, ftpPagesExcluded, and all internal UUIDs
// (competitors are keyed by sailNumber instead).

/** Start sequence group as it appears in the public export. Refers to fleets
 *  by name rather than by internal UUID (mirroring how `races[].starts` does).
 *  Unlike the internal `StartGroup`, the public schema carries cumulative
 *  minutes from the first start — unambiguous in JSON-as-data, and stable for
 *  downstream consumers (e.g. bilge). The export converts intervals → cumulative
 *  on the way out, and the importer converts cumulative → intervals on the way in. */
export interface ExportStartGroup {
  fleetNames: string[];
  offsetMinutes: number;
}

/** A member of a race management team as it appears in the public export
 *  (#339). No id — official ids are series-local, and importers mint fresh
 *  ones, exactly as for prizes. `customRole` is present only on the `other`
 *  role, which is where the scorer writes the job out themselves. */
export interface ExportOfficial {
  role: OfficialRole;
  name: string;
  customRole?: string;
}

/** One boat's fleets in one race, where they differ from its series fleets
 *  (from v18). The boat is named by its export `ref`, with its sail number
 *  beside it for a reader; the fleets by name. */
export interface ExportFleetChange {
  competitorRef: string;
  sailNumber: string;
  add?: string[];
  drop?: string[];
}

/** One boat's rating for one race, where the race is not scored on the
 *  boat's own (from v20). The boat is named by its export `ref`, with its
 *  sail number beside it for a reader. `value` is in the field's own units.
 *  With `certificate: 'secondary'` the race is declared on the boat's
 *  secondary IRC certificate: a reader scores it on the competitor's
 *  `ircSecondaryTcc`, and `value` is the TCC that resolved to when the file
 *  was written. */
export interface ExportRatingOverride {
  competitorRef: string;
  sailNumber: string;
  field: RatingField;
  value: number;
  certificate?: 'secondary';
}

/**
 * A team as the export carries it, or nothing at all.
 *
 * Returns a spreadable fragment rather than an array so that "not published"
 * and "nobody named" produce the same output: an absent key. Unnamed rows are
 * dropped, and ids with them — the export's identity is portable, and an
 * importer mints fresh ones.
 */
function exportOfficials(
  officials: RaceOfficial[] | undefined,
  publish: boolean,
): { officials?: ExportOfficial[] } {
  if (!publish) return {};
  const named = tidyOfficials(officials).map((o) => ({
    role: o.role,
    name: o.name,
    ...(o.customRole ? { customRole: o.customRole } : {}),
  }));
  return named.length > 0 ? { officials: named } : {};
}

/**
 * A team read back off an export, with fresh ids.
 *
 * An unrecognised role is dropped rather than coerced: the vocabulary is
 * fixed, so a role this build doesn't know is either a newer build's or
 * corrupt, and inventing a substitute would misattribute a real person's job.
 * A written-out role travels as the text it is, capped like any other
 * imported string.
 */
function importOfficials(
  officials: ExportOfficial[] | undefined,
  newId: () => string,
): { officials?: RaceOfficial[] } {
  const rebuilt = (officials ?? [])
    .filter((o) => isOfficialRole(o.role) && o.name.trim() !== '')
    .map((o) => ({
      id: newId(),
      role: o.role,
      name: o.name,
      ...(o.role === 'other' && o.customRole?.trim()
        ? { customRole: o.customRole.trim().slice(0, OFFICIAL_CUSTOM_ROLE_MAX_LENGTH) }
        : {}),
    }));
  return rebuilt.length > 0 ? { officials: rebuilt } : {};
}

/** A prize clause as it appears in the public export (#240). Fleet clauses
 *  refer to the fleet by name (fleet UUIDs are not carried in the export);
 *  axis ids are series-local opaque keys carried verbatim, like
 *  `subdivisionAxes`. A `not-awarded` clause (v10+) passes over a boat
 *  already placed in another prize: `prize` is that prize's 0-based position
 *  in `series.prizes` (prizes carry no id here); absent means any prize
 *  listed above this one. `places` limits it to that prize's top N; absent
 *  means any place. */
export type ExportPrizeClause =
  | { kind: 'fleet'; fleetName: string }
  | { kind: 'axis'; axisId: string; value: string }
  | { kind: 'rank'; max: number }
  | { kind: 'gender'; value: 'M' | 'F' }
  | { kind: 'nationality'; value: string }
  | { kind: 'club'; value: string }
  | { kind: 'not-awarded'; prize?: number; places?: number };

/** A prize as it appears in the public export (#240). No id — prize ids are
 *  series-local; importers mint fresh ones. */
export interface ExportPrize {
  name: string;
  recipientCount: number;
  clauses: ExportPrizeClause[];
}

/** The format document every export points at (`formatDoc`). */
export const PUBLIC_EXPORT_FORMAT_DOC =
  'https://github.com/sailscoring/sailscoring/blob/main/docs/public-export-format.md';

export interface PublicSeriesExport {
  /** Format version. v1 carried every competitor field regardless of the
   *  series' displayed columns and appended unresolved finish rows; v2
   *  carries a hidden competitor column only when scoring or a prize
   *  clause reads it, and drops unresolved rows (they are the scorer's
   *  unfinished business — unpublished, and score-neutral: scoring filters
   *  to resolved rows before assigning places); v3 replaces a competitor's
   *  single `club` with the ordered `clubs` list; v4 narrows
   *  `splitFleets.config` (ADR-013), and a reader brings an older one
   *  forward; v5 adds the score carried into each stage; v6 gives each
   *  competitor a `ref` that finishes, round overrides and sub-series pins
   *  point at in place of the sail number, and adds her boats drawn per
   *  fleet; v7 adds the repêchage (a `repechage` round and race-start stage)
   *  and why a boat was placed in a round by hand; v8 adds the choice to
   *  rank an undivided championship's fleets each on its own
   *  (`splitFleets.config.fleetRanking`, `medal.fromEachFleet`); v9 adds
   *  `course.north` on a start whose directions are magnetic rather than
   *  true; v10 adds the `not-awarded` prize clause; v11 removes the course
   *  library — top-level `marks` and `courses`, and a start course's
   *  `course` and `waypoints` (ADR-013, `lib/course-library-upgrade.ts`),
   *  which an export from v2 on could carry; v12 adds a finish's `laps`;
   *  v13 adds `penaltyInPoints`, an SCP stated in points; v14 adds the
   *  series' custom scoring codes (`series.scoringCodes`); v15 adds
   *  `series.countBest`, the number of races that count; v16 adds high-point
   *  scoring (`series.pointsSystem`, `highPointFormula`,
   *  `pointForComingToStart`, and a code's `countsInFleetSize`); v17 adds a
   *  sub-series' own discard rule (`subSeries[*].discards`); v18 adds a
   *  race's `fleetChanges`; v19 adds the `reducePercent` rule of a series'
   *  own penalty code in high point; v20 adds a race's `ratingOverrides` and
   *  a competitor's secondary IRC certificate (`ircSecondaryTcc`,
   *  `ircSecondaryCert`). Readers
   *  accept them all, bringing an older export's courses forward as they
   *  read it. */
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20;
  /** Where the format, and what a reader may rely on, is documented. Written
   *  into every export so a reader handed only the file can find the
   *  contract. Optional: exports written before it was added lack it. */
  formatDoc?: string;
  /** UTC, ending in `Z`. */
  exportedAt: string;
  /** The IANA time zone of the instance that wrote the file. Every date and
   *  time in it without an offset — race dates, gun times, finish times — is
   *  a local clock time in this zone, kept as the scorer entered it.
   *  Optional: exports written before it was added lack it, though their
   *  times are local all the same. */
  timeZone?: string;
  series: {
    name: string;
    venue: string;
    startDate: string;
    endDate: string;
    venueLogoUrl?: string;
    eventLogoUrl?: string;
    venueUrl?: string;
    eventUrl?: string;
    /** Sponsors and trophy donors named under the title of the published
     *  pages, in order (display hint). Each has a `name`, a `kind`
     *  (`sponsor`, or `donor` for whoever gave the trophy) and optionally a
     *  `logoUrl` and a `url` for its website. Sparse. */
    sponsors?: SeriesSponsor[];
    /** Where the racing is, which a course with no marks (a pasted leg
     *  table) takes its magnetic variation from. Sparse. */
    venuePosition?: { lat: number; lng: number };
    discardThresholds: DiscardThreshold[];
    /** A proportional discard allowance in place of the thresholds. Sparse —
     *  omitted unless the series uses one. */
    proportionalDiscard?: ProportionalDiscard;
    /** The number of races that count ("best 5 results") in place of both
     *  the thresholds and `proportionalDiscard`: each fleet discards (races
     *  sailed − countBest). Sparse — omitted unless the series uses it (v15+). */
    countBest?: number;
    dnfScoring: DnfScoring;
    /** `highPoint` when the series scores high point: a boat scores for the
     *  boats she beats and the highest total wins. Sparse — omitted for low
     *  point, RRS Appendix A (v16+). */
    pointsSystem?: PointsSystem;
    /** How high point scores a place: `boatsBeaten` (n + 1 − place) or
     *  `chips3`. Present only in high point (v16+). */
    highPointFormula?: HighPointFormula;
    /** Boats beaten only: a point for every boat that came to the start.
     *  Sparse (v16+). */
    pointForComingToStart?: boolean;
    /** The automatic all-DNC rule: a boat with no result other than DNC across
     *  the series is not an entrant. Sparse — omitted when off. A reader
     *  re-scoring the export needs it for the entry count. */
    excludeDncOnlyCompetitors?: boolean;
    /** Custom scoring codes: the series' changes to the built-in RRS codes
     *  and its own codes, each with the rule it scores by. Sparse — omitted
     *  when the series scores the RRS codes. A reader re-scoring the export
     *  needs them for every changed or added code (v14+). */
    scoringCodes?: SeriesScoringCode[];
    /** Whole-series per-fleet race exclusions — a race struck from one fleet's
     *  scoring. Keyed by the export's portable identity (race number + fleet
     *  name), like the sub-series `raceExclusions`. Sparse — omitted when empty.
     *  Carried so a re-import re-scores identically. */
    raceFleetExclusions?: { raceNumber: number; fleetName: string }[];
    /** Which optional competitor fields the scorer has chosen to show.
     *  Display hint for re-renderers; competitor data is still exported in
     *  full regardless of this setting. */
    displayFields: CompetitorFieldKey[];
    /** Person fields opened to multiple names per entry (#316). Display/entry
     *  hint like `displayFields`; sparse — absent means all single. */
    multiPersonFields?: MultiPersonFieldKey[];
    /** Label for the primary person slot (`Competitor.name`). Display hint —
     *  "competitor" / "entrant" / "helm" / "owner". Absent in exports produced
     *  by older builds; importers default to "competitor". */
    primaryPersonLabel?: PrimaryPersonLabel;
    /** Named subdivision axes, e.g. a "Division" and an "Age category"
     *  axis. Each `competitors[].subdivisions` entry is keyed by an axis id here.
     *  Absent in exports from older builds (importers default to none). */
    subdivisionAxes?: SubdivisionAxis[];
    /** Custom fields: text fields the scorer added and named ("Rig"). Each
     *  `competitors[].customFields` entry is keyed by a field id here. Only
     *  the fields the series publishes as columns are carried. Sparse. */
    customFields?: CustomField[];
    /** The series' own results columns, in order (display hint). Absent when
     *  the series uses automatic columns. Each is a `key` (`sailNumber`,
     *  `club`, `subdivision:<axisId>`, `field:<customFieldId>`, `total`, …)
     *  with an optional `title`, the `tables` it appears on, and whether it is
     *  `hidden`. */
    resultsColumns?: ResultsColumn[];
    scoringMode: 'scratch' | 'handicap';
    /** NHC publish-rating-calculations toggle (display hint). */
    publishRatingCalculations?: boolean;
    /** NHC/ECHO summary per-race rating toggle (display hint). */
    showPerRaceRatingsInSummary?: boolean;
    /** Published-page detail (#347). Present only as 'races' — the
     *  single-race-event presentation, where a re-renderer should show the
     *  race tables alone. Absent = full detail. Display hint: the standings
     *  are exported in full regardless. */
    publishDetail?: 'races';
    /** Default start sequence used when new races are created. */
    defaultStartSequence?: ExportStartGroup[];
    /** Prize list (#240). Absent in exports from older builds and when the
     *  series has no prizes. */
    prizes?: ExportPrize[];
    /** Results lifecycle. Present only when the scorer has marked the series
     *  final; absent = provisional (and on exports from older builds). */
    resultsStatus?: 'final';
    /** Epoch ms when the series was marked final. */
    finalisedAt?: number;
    /** Protest / redress time limit from the SIs. Carried so a re-import
     *  keeps computing per-race limit times. */
    protestTimeLimit?: { minutes: number; basis: 'race' | 'day' };
    /** The standing race management team. Present only when the series has
     *  opted into publishing officials — this export is embedded in every
     *  published page, so it is published output, not a private file. */
    officials?: ExportOfficial[];
    /** The opt-in itself, carried so a re-import keeps the decision rather
     *  than silently reverting a publishing series to unpublished. */
    publishOfficials?: boolean;
    /** Whether RaceSense track data is published. Same contract as
     *  `publishOfficials`: the per-finish `trackData` appears only when this
     *  is set, and the flag itself is carried so a re-import keeps it. */
    publishTrackData?: boolean;
    /** What ORC calls each of its rating fields, keyed by field name (#602). */
    orcScoringOptions?: import('./types').OrcScoringOptionCatalog;
    /** The scorer's explanatory notes (#511): the one on every published page
     *  of the series, and the per-page ones keyed by page name. Published
     *  output by construction — they are printed on the pages this file sits
     *  beside — so they travel, and an import or the spectator viewer keeps
     *  the sentence that explained the figures. Absent when there is none. */
    seriesNote?: string;
    pageNotes?: { page: string; text: string; updatedAt: number }[];
  };
  fleets: {
    /** How the export refers to this fleet: its name, or — where a series
     *  holds several fleets of one name, as a championship that reassigns
     *  between rounds does — that name suffixed "(2)", "(3)" … Every by-name
     *  reference in the export uses this, so each resolves to one fleet. */
    name: string;
    /** The fleet's real name, when the line above had to disambiguate it.
     *  Absent when the two are the same, which is every ordinary series. */
    label?: string;
    displayOrder: number;
    scoringSystem: 'scratch' | 'irc' | 'py' | 'nhc' | 'echo' | 'vprs' | 'orc' | 'tcf' | 'ytc';
    /** What the club calls the number a fixed-TCF fleet is scored on ("HPH").
     *  Present iff scoringSystem === 'tcf' and the club has named it. */
    ratingLabel?: string;
    /** ECHO blend rate α (present iff scoringSystem === 'echo'). */
    echoAlpha?: number;
    /** Inline NHC profile (present iff scoringSystem === 'nhc' and parameters differ from SWNHC2015 defaults). */
    nhcProfile?: import('./types').NhcProfile;
    /** ORC rating option (present iff scoringSystem === 'orc' and not the APHT default). */
    orcProfile?: import('./types').OrcProfile;
    /** The colour the fleet is drawn in (present iff a split-fleet round created it). */
    color?: string;
  }[];
  /** One entry per competitor. From v2, a field the series does not display
   *  is carried only when something published still reads it: scoring and
   *  rating inputs always travel (a re-import must score the race the same
   *  way), a prize clause keeps the field it selects on (club / gender /
   *  nationality / axis), and a split-fleet series keeps `seed` and
   *  `initialFleet` (its assignments are unexplainable without them).
   *  Everything else follows `series.displayFields`. */
  competitors: {
    /** The competitor's identity within this export (v6+): what finishes,
     *  round overrides and sub-series pins refer to her by. Unique in the
     *  file and meaningless outside it. Absent before v6, where the sail
     *  number (with the fleet names) was the identity. */
    ref?: string;
    sailNumber: string;
    /** The boat drawn for her in each fleet, by fleet name, at a championship
     *  that supplies its boats and redraws them each stage (v6+). In a race
     *  that fleet sails, this is the sail number she carries; `sailNumber` is
     *  then her own entry number. Sparse. */
    fleetSailNumbers?: Record<string, string>;
    /** Bow number, when it differs from the registered sail number. */
    bowNumber?: string;
    /** Other sail numbers the boat may show; finish-entry lookup keys only. */
    alternativeSailNumbers?: string[];
    /** OA registration number (split-fleet championships). */
    entryNumber?: string;
    /** Safety tally token issued at registration; free text, verbatim. */
    tallyNumber?: string;
    /** On the list but not an entrant: scored nowhere, counted toward no
     *  entry total, on no published table. Always carried when set — a reader
     *  re-scoring the export needs it to get every DNC right — and a re-import
     *  restores it. Absent means entered. */
    excluded?: boolean;
    /** The OA's seeding rank. Carried so a reader can reproduce a split-fleet
     *  series' initial assignment, which is unexplainable without it. */
    seed?: number;
    /** The qualifying fleet the seeding committee assigned the boat to, when
     *  it supplied the assignment rather than an order to deal from. Carried
     *  for the same reason as `seed`, and it is the stronger record of the
     *  two: the committee's judgment is not reconstructible from anything. */
    initialFleet?: string;
    /** World Sailing Sailor ID of the primary sailor. */
    worldSailingId?: string;
    boatName?: string;
    boatClass?: string;
    /** Primary person(s), min one; several for co-owned/co-helmed entries. */
    names: string[];
    /** Legacy single primary from pre-list exports; folds into `names`. */
    name?: string;
    /** Owner(s), when recorded separately from the primary (helm-primary series). */
    owners?: string[];
    /** Legacy single owner; folds into `owners`. */
    owner?: string;
    /** Helm(s), when recorded separately from the primary (owner-primary series). */
    helms?: string[];
    /** Legacy single helm; folds into `helms`. */
    helm?: string;
    /** Crew names in listed order — one for a two-person dinghy, several for a
     *  keelboat crew. */
    crewNames?: string[];
    /** Legacy single crew name, written by pre-crew-list exports; the importer
     *  folds it into a one-element `crewNames`. Never written by current builds. */
    crewName?: string;
    /** The clubs the entry is affiliated to, in the order its entry list
     *  wrote them — primary first, then any second affiliation. */
    clubs?: string[];
    /** Legacy single club from a v1/v2 export; folds into `clubs`. */
    club?: string;
    /** 3-letter national-letters code (RRS Appendix G / IOC), e.g. "IRL". */
    nationality?: string;
    gender?: 'M' | 'F' | '';
    age?: number | null;
    /** Per-axis subdivision values (e.g. {<divisionAxisId>: "Silver"}), keyed by
     *  `series.subdivisionAxes[].id`. */
    subdivisions?: Record<string, string>;
    /** Custom field values, keyed by `series.customFields[].id`. */
    customFields?: Record<string, string>;
    fleetNames: string[];
    ircTcc?: number;
    /** VPRS Time Correction Coefficient. */
    vprsTcc?: number;
    /** The club's fixed handicap for the series, applied time-on-time. */
    fixedTcf?: number;
    pyNumber?: number;
    /** RYA YTC number off the boat's own certificate; TCF = 1000 / number. */
    ytcNumber?: number;
    /** NHC starting TCF (race-1 input). */
    nhcStartingTcf?: number;
    /** ECHO starting handicap (race-1 input). */
    echoStartingTcf?: number;
    /** ORC certificate summary. The full certificate deliberately stays out
     *  of the export (published pages embed this JSON); re-import rebuilds a
     *  partial certificate from the summary. */
    orc?: import('./orc-certificate').OrcCertSummary;
    /** Where an IRC rating came from: the certificate number, and the listing
     *  it was read off with that listing's date. Enough for a reader to go and
     *  check the figure themselves, which is the whole point of publishing it
     *  (#615). The rest of the stored record — the certificate's own sail
     *  number and boat name, the hull dimensions — is the scorer's audit
     *  trail and stays in the app. */
    ircCert?: { certNumber?: string; source?: string; sourceUpdatedAt?: string };
    /** The boat's secondary IRC certificate (from v20): the TCC a race
     *  declared on it scores on, and where it came from, as `ircCert`. */
    ircSecondaryTcc?: number;
    ircSecondaryCert?: { certNumber?: string; source?: string; sourceUpdatedAt?: string };
  }[];
  races: {
    raceNumber: number;
    name?: string | null; // optional human label, distinct from the number
    date: string;
    /** Sub-series this race belongs to, by name (many-to-many; a race may be
     *  in several). Importers rebuild the sub-series from these. */
    subSeries?: string[];
    /** How the race's finish sheet was taken down — off the clock (absent, or
     *  'clock') or off a stopwatch ('elapsed'). Presentation only: it says
     *  which column an editor should offer, and nothing is scored from it. */
    finishRecording?: FinishRecording;
    /** Manually recorded last-finisher clock time ("HH:MM:SS") for races with
     *  untimed finishes — the anchor for protest time limits. When finishes
     *  carry times the sheet itself is authoritative and this is absent. */
    lastFinisherTime?: string;
    /** Per-race scoring options: how the race behaves when discards are
     *  selected, and what its scores are multiplied by. Absent on an
     *  ordinary race — discardable, counting once. */
    discardPolicy?: RaceDiscardPolicy;
    pointsMultiplier?: number;
    /** What the race was sailed in, and the course used. Always carried —
     *  conditions are a fact about the racing, not personal data, and they
     *  are a scoring input for ORC performance-curve work. */
    conditions?: RaceConditions;
    /** Who ran this race. Gated by the series' `publishOfficials`, like the
     *  standing team above. */
    officials?: ExportOfficial[];
    /** The boats whose fleets in this race differ from their series fleets
     *  (from v18): fleets they are out of for the race (`drop`) and fleets
     *  they sail in for it only (`add`), by fleet name. */
    fleetChanges?: ExportFleetChange[];
    /** The boats this race scores on a rating other than their own (from
     *  v20). */
    ratingOverrides?: ExportRatingOverride[];
    /** @deprecated split-fleet stage identity on the race (older exports).
     *  Read for back-compat (copied onto the starts), not written; the
     *  per-start fields below are authoritative. */
    stage?: 'qualifying' | 'final' | 'medal' | 'repechage';
    stageRaceNumber?: number;
    firstPlaceOffset?: number;
    starts: {
      fleetNames: string[];
      startTime?: string;  // absent for a membership-only start (fleets, no gun time)
      /** Split-fleet series: the stage race these fleets sail in this
       *  sequence, and the companion-race offset. Per start — a sequence may
       *  span stage race numbers. */
      stage?: 'qualifying' | 'final' | 'medal' | 'repechage';
      stageRaceNumber?: number;
      firstPlaceOffset?: number;
      /** Course length in NM — carried because it is a scoring input for
       *  time-on-distance fleets, and course facts belong in public results. */
      distanceNm?: number;
      /** RC PCS scoring-wind override in kt (ORC 402.12) — a scoring input. */
      orcScoringWind?: number;
      /** Constructed-course legs (ORC 402.5) — the course record competitors
       *  check their tracks against, so it belongs in public results.
       *  Bearings and wind directions are degrees true — or magnetic, on a
       *  start whose `course.north` says so. A leg carries the
       *  race committee's `name` for it where the course arrived with one. */
      courseLegs?: import('./types').OrcCourseLeg[];
      /** Where those legs came from, where they came as a course: its name,
       *  the legs it gave, where the first of them starts, the wind, and
       *  whether the legs were then edited. The published drawing is
       *  rendered from this. */
      course?: {
        name: string;
        /** The legs the course gave. Bearings are degrees true, as is every
         *  bearing and wind direction in this file, except on a start whose
         *  course says `north` is magnetic. Absent on a course edited
         *  before it was kept. */
        legs?: { distanceNm: number; bearingDeg: number }[];
        /** Where the first leg starts, where the course said: its only
         *  recorded position. */
        anchor?: { lat: number; lng: number };
        /** `"magnetic"` where this start's directions are magnetic rather
         *  than true — its legs' bearings, winds and currents in
         *  `courseLegs`, the legs above, and the wind here: a course
         *  imported in magnetic with nowhere to read the variation at.
         *  Absent, they are true. */
        north?: 'magnetic';
        /** Degrees true, or magnetic where `north` says so. */
        windDirectionDeg?: number;
        windSpeedKts?: number;
        legsEdited?: boolean;
      };
      /** ORC wind-band field selection for this start — a scoring input. */
      orcOption?: string;
    }[];
    finishes: {
      sailNumber: string;
      /** The finisher's `competitors[*].ref` (v6+). A reader matches on it
       *  where present, and on `sailNumber` before v6. */
      competitorRef?: string;
      /** Set when the finish is unresolved (scorer recorded a crossing
       *  but no matching competitor). When present, `sailNumber` is empty.
       *  Written by v1 exports only — still read on import, but v2 stops
       *  writing unresolved rows: they are unpublished scorer work in
       *  progress, and scoring ignores them when assigning places. */
      unknownSailNumber?: string;
      /** Marks a row entered by typing the competitor's bow number. Written
       *  by builds before alternative sail numbers; still read on import. */
      matchedOnBowNumber?: boolean;
      /** Which identifier matched, when it was not the registered sail
       *  number, and the text that matched. */
      matchedOn?: 'bow' | 'alternative';
      enteredSailNumber?: string;
      sortOrder: number | null;
      /** Marks the finisher as tied with the prior row (RRS A8.1). Optional
       *  in the export; older exports default to false on import. */
      tiedWithPrevious?: boolean;
      finishTime?: string;
      /** Elapsed time in seconds, as recorded. Carried unconditionally, not
       *  under `publishTrackData`: it is a scoring input, and gating it on a
       *  display opt-in would make a re-import score the race differently.
       *  Whether the *column* is shown stays the opt-in's decision. */
      elapsedSecs?: number;
      /** Laps of the course the boat sailed, when its fleet did not all sail
       *  the same number (v12+). Absent is the full course: the most laps any
       *  boat ranked alongside it sailed. A scoring input — a boat on fewer
       *  laps has its elapsed time scaled up to the full course before
       *  correction. */
      laps?: number;
      /** RaceSense track data. Present only when the series publishes it
       *  (`series.publishTrackData`) — this export is published output. */
      trackData?: FinishTrackData;
      resultCode: ResultCode | null;
      startPresent: boolean | null;
      /** Additive penalty applied on top of the finish (ZFP/SCP/DPI). */
      penaltyCode?: PenaltyCode | null;
      /** SCP % (or points, see `penaltyInPoints`), DPI points, or null to
       *  use code default. */
      penaltyOverride?: number | null;
      /** Per-fleet DPI (or points SCP) points (fleetId → points) for
       *  multi-fleet boats. */
      penaltyOverrideByFleet?: Record<string, number>;
      /** An SCP stated in points (v13+): `penaltyOverride` and
       *  `penaltyOverrideByFleet` are the points the notice of race or
       *  sailing instructions state (rule 44.3(c)), not a percentage of the
       *  DNF score. Absent is a percentage. */
      penaltyInPoints?: boolean;
      /** What a DPI was given for, in the scorer's words. */
      penaltyLabel?: string;
      /** Redress (RDG) configuration — all fields together reproduce
       *  the A9 average. Present iff resultCode === 'RDG'. */
      redressMethod?: 'all_races' | 'all_races_excl_dnc' | 'races_before' | 'stated' | null;
      redressExcludeRaces?: number[] | null;
      redressIncludeRaces?: number[] | null;
      redressIncludeAllLater?: boolean;
      redressPoints?: number | null;
      /** Per-fleet stated redress points (fleetId → points) for multi-fleet boats. */
      redressPointsByFleet?: Record<string, number>;
    }[];
    /** NHC per-fleet scoring intermediates for this race (one entry per NHC
     *  fleet, keyed by fleet name). Carries the fleet-race aggregates used in
     *  the explainability fleet header line, plus the per-boat intermediate
     *  calculations needed to reproduce New TCF. */
    nhcByFleet?: Record<string, NhcRaceFleetExport>;
    /** ECHO per-fleet scoring intermediates for this race (one entry per
     *  ECHO fleet, keyed by fleet name). Carries the IS-formula fleet
     *  inputs (ΣH_S, Σ(1/T_E)) so a downstream consumer can reproduce
     *  PI = ΣH_S / (T_E × Σ(1/T_E)) directly. */
    echoByFleet?: Record<string, EchoRaceFleetExport>;
  }[];
  /**
   * The standings as the published pages show them: one entry per fleet,
   * rows in rank order, the per-race arrays positional against `races`.
   *
   * A split-fleet championship (`splitFleets` below) is one ranking across
   * its fleets rather than a table per fleet, so it exports a single entry
   * named "Championship" — the same page `results-export` builds — holding
   * every boat in championship order. Its rows use the same fields, read
   * the same way: a race a boat's fleet did not sail is `raceExcluded`, as
   * is a score the format puts out of her total (a qualifying score
   * superseded by a carry, a logical race not yet valid).
   */
  standings: {
    fleetName: string;
    rows: {
      rank: number;
      sailNumber: string;
      name: string;
      /** The boat's score for each race; 0 where `raceExcluded`. */
      racePoints: number[];
      raceCodes: (ResultCode | null)[];
      raceDiscards: boolean[];
      racePenaltyCodes: (PenaltyCode | null)[];
      racePenaltyOverrides: (number | null)[];
      /** Where an SCP's override is points rather than a percentage (v13+).
       *  Sparse: present only when some race's is. */
      racePenaltyInPoints?: boolean[];
      raceNonDiscardable: boolean[];
      raceRedressFlags: boolean[];
      /** This race is out of the boat's score: 0 points, no discard. */
      raceExcluded: boolean[];
      /** Narrows `raceExcluded`: the race is out because it is not scored
       *  yet — its start carries no course for the fleet's ORC option to
       *  correct over — rather than because it was not sailed. Sparse:
       *  present only where a race in the fleet is waiting on one. */
      raceNotScored?: boolean[];
      /** A championship's carried score — the qualifying position carried
       *  into the final series, or the medal boats' compressed opening
       *  score. It belongs to no race, and is never discardable. Present
       *  only where the format carries one and it counts. */
      carriedPoints?: number;
      /** `sum(racePoints where not raceExcluded) + carriedPoints`. */
      totalPoints: number;
      /** The same, less the races marked `raceDiscards`. */
      netPoints: number;
      /** A championship's medal boat who holds no score yet: nothing is
       *  carried into the medal races and none has been sailed. `rank` is
       *  then only her place in the list, the order she qualified in. */
      unranked?: true;
    }[];
  }[];
  /** Sub-series scoping metadata. Membership stays on `races[*].subSeries`
   *  (by name); this carries the extra per-sub-series scoping for the blocks
   *  that have it — a fleet subset (by name) and per-fleet race exclusions
   *  (race number + fleet name). Sub-series with neither are omitted; absent
   *  entirely on exports from older builds. */
  subSeries?: {
    name: string;
    fleetNames?: string[];
    raceExclusions?: { raceNumber: number; fleetName: string }[];
    excludeDncOnlyCompetitors?: boolean;
    /** Per-boat entry pins for this block, keyed by the export's portable
     *  competitor identity (sail number + fleet names, as `competitors[*]`
     *  carries them). Sparse — omitted when the block has none. */
    competitorOverrides?: {
      /** The boat's `competitors[*].ref` (v6+). */
      competitorRef?: string;
      sailNumber: string;
      fleetNames: string[];
      status: 'included' | 'excluded';
    }[];
    /** The sub-series' own discard rule, in place of the series' (v17+).
     *  Sparse — omitted when it takes the series' rule. */
    discards?: SubSeriesDiscards;
  }[];
  /** Split-fleet championship state: the series' configuration and the
   *  assignment rounds behind its published pages. Absent on an ordinary
   *  series, and on exports from builds before championships published a
   *  data file at all. Fleet assignments are public information — they are
   *  printed on every one of those pages — and without them a re-import has
   *  stage-tagged starts and no rounds, so its standings cannot be rebuilt. */
  splitFleets?: ExportSplitFleets;
}

/** The split-fleet block as the export carries it. `config` travels verbatim:
 *  it names fleets by label and colour, and holds no ids. The rounds travel on
 *  the export's portable identities — fleets by name, boats by sail number —
 *  and carry no id of their own, like prizes and officials; an importer mints
 *  fresh ones and re-stamps round ownership onto the fleets from `fleetNames`. */
export interface ExportSplitFleets {
  config: SplitFleetConfig;
  rounds: ExportSplitRound[];
}

/** One assignment round in the export. `createdAt` is what orders the rounds,
 *  so it travels; `publishedAt` does not — it is workspace-local publishing
 *  state, on the same grounds the series file omits it. */
export interface ExportSplitRound {
  /** `repechage` (v7+): the repêchage, a short series for boats who missed
   *  the medal cut, ranked on its own races alone. Nothing it scores
   *  reaches the championship; boats promoted from it are the medal round's
   *  `overrides` with the reason `repechage`. */
  stage: 'qualifying' | 'final' | 'medal' | 'repechage';
  fromStageRace: number;
  /** The round's fleets in SI/tier order, by name. */
  fleetNames: string[];
  method: string;
  basis?: { throughStageRace: number; capturedAt: number } | null;
  /** Boats placed by hand over the computed assignment: competitor `ref` →
   *  fleet name (v6+; sail number → fleet name before). The memberships already reflect these; the map is what lets a
   *  round card tell a hand placement from a computed one. */
  overrides?: Record<string, string>;
  /** Why a hand-placed boat was placed (v7+): competitor `ref` → `redress`,
   *  `repechage` (promoted into the medal fleet from the repêchage) or
   *  `cut-ranking` (promoted from the ranking she was cut from, the fallback
   *  where the repêchage is not sailed). Absent means redress. */
  overrideReasons?: Record<string, 'redress' | 'repechage' | 'cut-ranking'>;
  createdAt: number;
}

/** Per-(race, fleet) NHC scoring details for the public export.
 *  Mirrors the SWNHC2015 spreadsheet output — every per-finisher
 *  intermediate the algorithm uses, plus the fleet-level constants
 *  (P50, W51, σ(S), thresholds, realignment factor). A consumer with
 *  this data can reproduce every NewTcf to 3 dp. */
export interface NhcRaceFleetExport {
  finisherCount: number;
  ctAvgSecs: number;
  meanTcf: number;
  p50: number;
  w51: number | null;
  sMean: number;
  sStdev: number;
  sHi: number;
  sLo: number;
  extremeCount: number;
  realignmentFactor: number;
  updateSuppressed: boolean;
  /** The fleet's MinFin this race was gated on. Absent on exports written
   *  before it was recorded. */
  minFinishers?: number;
  rows: {
    sailNumber: string;
    tcfApplied: number;
    newTcf: number;
    /** Intermediates present iff the boat finished this race. */
    fairTcf?: number;
    compScore?: number;
    isExtreme?: boolean;
    extremeDirection?: 'fast' | 'slow';
    alphaApplied?: number;
    provisionalTcf?: number;
    adjustment?: number;
  }[];
}

/** Per-(race, fleet) ECHO scoring details for the public export.
 *  Same per-row shape as NHC; the fleet-level header carries the
 *  IS-formula inputs (sumH, sumReciprocalEt) and the suppression flag. */
export interface EchoRaceFleetExport {
  alpha: number;
  finisherCount: number;
  ctAvgSecs: number;
  meanTcf: number;
  /** ΣH_S — sum of starting handicaps across finishers. */
  sumH: number;
  /** Σ(1/T_E) — sum of reciprocals of elapsed times across finishers. */
  sumReciprocalEt: number;
  /** True when the IS guide's ≤2-finisher gate fired (no rating update). */
  updateSuppressed: boolean;
  /** The threshold this race was gated on. Absent on exports written before
   *  it was recorded. */
  minFinishers?: number;
  rows: {
    sailNumber: string;
    tcfApplied: number;
    newTcf: number;
    /** Intermediates present iff the boat finished this race. */
    ctRatio?: number;
    fairTcf?: number;        // = PI_i in IS notation
    adjustment?: number;
    /** 1/T_E_i in seconds⁻¹ — present iff the boat finished. Lets a
     *  consumer verify Σ(1/T_E) by summing the column. */
    reciprocalEt?: number;
  }[];
}

// ---- Builder ----

/** Repository surface needed to read a series for export. */
/** The slice of a logo repository that publishing needs: the workspace's
 *  default venue/event logo URLs. */
export interface LogoDefaultsReader {
  getDefaults(): Promise<LogoDefaults>;
}

export interface ExportRepos {
  seriesRepo: SeriesRepository;
  competitorRepo: CompetitorRepository;
  raceRepo: RaceRepository;
  fleetRepo: FleetRepository;
  subSeriesRepo: SubSeriesRepository;
  finishRepo: FinishRepository;
  raceStartRepo: RaceStartRepository;
  raceRatingOverrideRepo: RaceRatingOverrideRepository;
  /** Optional workspace logo-defaults reader. When present, the publish/export
   *  builders fill a series' empty venue/event logo slots from the workspace
   *  defaults (see `applyWorkspaceLogoDefaults`). Absent on the `.sailscoring`
   *  file path, which must serialise the series exactly as stored. */
  logoRepo?: LogoDefaultsReader;
  /** Optional split-fleet reader. When present and the series carries a
   *  split-fleet config with at least one round, `buildFleetHtmlFiles` emits
   *  the championship standings page + the fleet-assignments page instead of
   *  per-fleet pages, and the export carries the block behind them. */
  splitFleets?: {
    get(seriesId: string): Promise<{ config: SplitFleetConfig; rounds: RenderSplitRound[] } | null>;
    /** Rewrites the series' config + rounds wholesale, with ids the caller
     *  has already minted — the same writer the `.sailscoring` file replay
     *  uses, so the fleet round-ownership re-stamping is shared rather than
     *  written twice. Needed only on the import side; a read-only bundle
     *  (the publish path) omits it. */
    replace?(
      seriesId: string,
      data: { config: SplitFleetConfig | null; rounds: SeriesFileSplitRound[] },
    ): Promise<void>;
  };
}

/**
 * Publish-time fallback for workspace default logos. A series whose venue or
 * event logo slot is empty inherits the workspace default for that slot.
 *
 * Copy-at-creation (`lib/api-handlers/series.ts`) only catches series created
 * *after* the defaults were set (and after `logo-library` was enabled), so the
 * defaults are resolved again here — every publish/export then reflects the
 * current workspace defaults rather than whatever happened to be baked in at
 * creation. The companion website URLs (`venueUrl`/`eventUrl`) have no
 * workspace default, so they're left untouched. Returns the same series object
 * when nothing changes.
 */
export function applyWorkspaceLogoDefaults(
  series: Series,
  defaults: LogoDefaults,
): Series {
  const venueLogoUrl = series.venueLogoUrl || defaults.venueLogoUrl;
  const eventLogoUrl = series.eventLogoUrl || defaults.eventLogoUrl;
  if (
    venueLogoUrl === series.venueLogoUrl &&
    eventLogoUrl === series.eventLogoUrl
  ) {
    return series;
  }
  return { ...series, venueLogoUrl, eventLogoUrl };
}

/** Resolve workspace logo defaults into a series via a repo reader, a no-op
 *  when no reader is supplied (e.g. the file-serialisation path). A failed
 *  read is treated as "no defaults" rather than aborting the export: defaults
 *  are an optional enhancement, and the client reader hits a `logo-library`
 *  feature-gated endpoint that 403s when the feature is off (where there are no
 *  defaults to apply anyway). */
export async function resolveSeriesLogoDefaults(
  series: Series,
  logoRepo: LogoDefaultsReader | undefined,
): Promise<Series> {
  if (!logoRepo) return series;
  let defaults: LogoDefaults;
  try {
    defaults = await logoRepo.getDefaults();
  } catch {
    return series;
  }
  return applyWorkspaceLogoDefaults(series, defaults);
}

/**
 * Repository surface for the public-JSON import path. Adds the
 * `listSeriesNames` helper used to disambiguate the new series name.
 */
export interface ImportRepos extends ExportRepos {
  listSeriesNames(opts?: { excludeId?: string }): Promise<string[]>;
}

/**
 * Fleet id → the name the export refers to it by: the fleet's own, suffixed
 * "(2)", "(3)" … where a series holds more than one fleet of that name. The
 * suffix is an export-local disambiguation, never the scorer's name for the
 * fleet — `fleets[].label` carries that whenever the two differ.
 */
function uniqueFleetNames(fleets: Fleet[]): Map<string, string> {
  const taken = new Set<string>();
  const byId = new Map<string, string>();
  for (const fleet of fleets) {
    let name = fleet.name;
    for (let n = 2; taken.has(name); n++) name = `${fleet.name} (${n})`;
    taken.add(name);
    byId.set(fleet.id, name);
  }
  return byId;
}

/** Where an IRC rating came from, as the export carries it: the certificate
 *  number, and the listing it was read off with that listing's date. Enough
 *  for a reader to go and check the figure themselves; the rest of the stored
 *  record is the scorer's audit trail and stays in the app. */
function exportIrcCert(
  cert: IrcCertRecord,
): { certNumber?: string; source?: string; sourceUpdatedAt?: string } {
  return {
    ...(cert.certNumber ? { certNumber: cert.certNumber } : {}),
    ...(cert.source ? { source: cert.source } : {}),
    ...(cert.sourceUpdatedAt ? { sourceUpdatedAt: cert.sourceUpdatedAt } : {}),
  };
}

/** A start's course as the export carries it. */
function exportStartCourse(
  course: RaceStartCourse,
): NonNullable<PublicSeriesExport['races'][number]['starts'][number]['course']> {
  return {
    name: course.name,
    ...(course.legs?.length ? { legs: course.legs } : {}),
    ...(course.anchor ? { anchor: { lat: course.anchor.lat, lng: course.anchor.lng } } : {}),
    ...(course.north === 'magnetic' ? { north: 'magnetic' as const } : {}),
    ...(course.windDirectionDeg != null ? { windDirectionDeg: course.windDirectionDeg } : {}),
    ...(course.windSpeedKts != null ? { windSpeedKts: course.windSpeedKts } : {}),
    ...(course.legsEdited ? { legsEdited: true } : {}),
  };
}

export async function buildPublicExport(
  seriesId: string,
  repos: ExportRepos,
): Promise<PublicSeriesExport | null> {
  const snapshot = await loadSeriesSnapshot(repos, seriesId);
  if (!snapshot) return null;
  snapshot.series = await resolveSeriesLogoDefaults(snapshot.series, repos.logoRepo);
  const splitFleets = (await repos.splitFleets?.get(seriesId)) ?? undefined;
  return buildPublicExportFromSnapshot(snapshot, { splitFleets });
}

/** The additive penalty codes, which a split-fleet cell carries in the same
 *  field as a result code but the export keeps in a column of its own. */
const PENALTY_CODES: ReadonlySet<string> = new Set<PenaltyCode>(['ZFP', 'SCP', 'DPI']);

/**
 * A championship's standings in the export's row shape: one ranking across
 * the fleets, the per-race arrays positional against `races`.
 *
 * The split engine scores a boat cell by cell — one per stage race her fleet
 * sailed — rather than a full row per race, so a race she was not in has no
 * cell and reads here as excluded, at 0 points, exactly like a score the
 * format puts out of her total. What is left over is the carry: the
 * qualifying position carried into the final series, and the medal boats'
 * compressed opening score, neither of which belongs to a race. Those travel
 * as `carriedPoints`, which keeps the row's arithmetic checkable —
 * `sum(racePoints where not raceExcluded) + carriedPoints === totalPoints`.
 */
function championshipStandingRows(
  rows: SplitStandingRow[],
  races: Race[],
  finishes: Finish[],
): PublicSeriesExport['standings'][number]['rows'] {
  const finishKey = (raceId: string, competitorId: string) => `${raceId}\u0000${competitorId}`;
  const finishByRaceAndBoat = new Map(
    finishes
      .filter((f) => f.competitorId)
      .map((f) => [finishKey(f.raceId, f.competitorId!), f] as const),
  );
  return rows.map((row) => {
    const cellByRace = new Map(row.cells.filter((c) => c.raceId).map((c) => [c.raceId, c] as const));
    const racePoints: number[] = [];
    const raceCodes: (ResultCode | null)[] = [];
    const raceDiscards: boolean[] = [];
    const racePenaltyCodes: (PenaltyCode | null)[] = [];
    const racePenaltyOverrides: (number | null)[] = [];
    const racePenaltyInPoints: boolean[] = [];
    const raceNonDiscardable: boolean[] = [];
    const raceRedressFlags: boolean[] = [];
    const raceExcluded: boolean[] = [];
    for (const race of races) {
      const cell = cellByRace.get(race.id);
      const counts = !!cell && cell.counts;
      const code = cell?.code ?? null;
      const penalty = code && PENALTY_CODES.has(code) ? (code as PenaltyCode) : null;
      racePoints.push(counts ? cell.points : 0);
      raceCodes.push(penalty ? null : (code as ResultCode | null));
      raceDiscards.push(counts && cell.discarded);
      racePenaltyCodes.push(penalty);
      const finish = finishByRaceAndBoat.get(finishKey(race.id, row.competitor.id));
      racePenaltyOverrides.push(finish?.penaltyOverride ?? null);
      racePenaltyInPoints.push(!!penalty && !!finish?.penaltyInPoints);
      raceNonDiscardable.push(!!cell && !cell.discardable);
      raceRedressFlags.push(code === 'RDG');
      raceExcluded.push(!counts);
    }
    const carried = row.cells.filter((c) => c.counts && c.carriedTransform);
    return {
      rank: row.rank,
      sailNumber: row.competitor.sailNumber,
      name: formatPrimaryNames(row.competitor.names),
      racePoints,
      raceCodes,
      raceDiscards,
      racePenaltyCodes,
      racePenaltyOverrides,
      ...(racePenaltyInPoints.some(Boolean) ? { racePenaltyInPoints } : {}),
      raceNonDiscardable,
      raceRedressFlags,
      raceExcluded,
      ...(carried.length > 0
        ? { carriedPoints: carried.reduce((sum, c) => sum + c.points, 0) }
        : {}),
      totalPoints: row.total,
      netPoints: row.net,
      ...(row.unranked ? { unranked: true as const } : {}),
    };
  });
}

/**
 * Pure half of `buildPublicExport`: build the export from an
 * already-loaded snapshot. Callers that have both the snapshot and the
 * fleet standings in hand (the per-fleet HTML builder) pass the standings
 * in so one publish/preview/FTP/download runs the scoring engine once.
 */
export function buildPublicExportFromSnapshot(
  snapshot: SeriesSnapshot,
  opts?: {
    fleetStandings?: ReturnType<typeof calculateFleetStandings>['fleetStandings'];
    /** The export's `exportedAt`; now, unless the caller is re-rendering an
     *  earlier publish and wants the data file to say when that was. */
    exportedAt?: Date;
    /** The series' split-fleet state, for a championship. Passed in rather
     *  than read here: the snapshot fan-in doesn't carry it, and this half of
     *  the build is synchronous. Absent on an ordinary series. */
    splitFleets?: { config: SplitFleetConfig; rounds: RenderSplitRound[] } | null;
  },
): PublicSeriesExport | null {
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
  if (competitors.length === 0 || races.length === 0) return null;
  // The single place the officials opt-in is read. This export is embedded in
  // every published page, so leaving officials out of it is what "not
  // published" actually means for named non-competitors.
  const publishOfficials = series.publishOfficials === true;
  // Same shape of opt-in for track data: leaving it out of the embedded
  // export is what "not published" means for the captured record.
  const publishTrackData = series.publishTrackData === true;
  // v2 carry rule for competitor fields: a column the series does not
  // display travels only when something published still reads it. Scoring
  // and rating inputs always travel — a re-import must score the race the
  // same way — a prize clause keeps the field it selects on, and a
  // split-fleet series keeps its seeding record (`seed`/`initialFleet`),
  // without which its assignments are unexplainable.
  const enabledFields = new Set<CompetitorFieldKey>(
    series.enabledCompetitorFields ?? defaultEnabledCompetitorFields(),
  );
  const prizeClauseKinds = new Set(
    (series.prizes ?? []).flatMap((p) => p.clauses.map((c) => c.kind)),
  );
  const splitFleet = allRaceStarts.some((rs) => rs.stage != null);
  const carry = (field: CompetitorFieldKey) => enabledFields.has(field);
  const carryClub = carry('club') || prizeClauseKinds.has('club');
  const carryGender = carry('gender') || prizeClauseKinds.has('gender');
  const carryNationality = carry('nationality') || prizeClauseKinds.has('nationality');
  const carrySubdivisions = carry('subdivision') || prizeClauseKinds.has('axis');
  // A custom field leaves the app only as a column.
  const publishedFields = publishedCustomFields(series);
  const carrySeed = carry('seed') || splitFleet;
  const carryInitialFleet = carry('initialFleet') || splitFleet;
  const competitorById = new Map(competitors.map((c) => [c.id, c]));
  const subSeriesNamesByRaceId = new Map<string, string[]>();
  for (const ss of subSeries) {
    for (const rid of ss.raceIds) {
      const list = subSeriesNamesByRaceId.get(rid) ?? [];
      list.push(ss.name);
      subSeriesNamesByRaceId.set(rid, list);
    }
  }

  // A championship is scored by the split-fleet engine, and the data file
  // published beside a page has to be the data behind that page (ADR-012).
  // The plain engine reads neither the discard ladder nor the carry — both
  // live on the split-fleet config, not on the series — so run on a
  // split-fleet series it scores a different event. The block travels only
  // once the first round is dealt, which is also when its pages start being
  // published; before that there is no championship to score.
  const championship =
    opts?.splitFleets && opts.splitFleets.rounds.length > 0 ? opts.splitFleets : null;

  const fleetStandings = championship
    ? []
    : (opts?.fleetStandings ??
      calculateFleetStandings(
        fleets,
        competitors,
        races,
        allFinishes,
        {
          discardThresholds: series.discardThresholds,
          codes: seriesCodeTable(series),
          raceStarts: allRaceStarts,
          ratingOverrides: allRatingOverrides,
          excludedRaceIdsByFleet: buildRaceFleetExclusionMap(series.raceFleetExclusions),
          discardRule: discardRuleOf(series),
          entry: { excludeDncOnlyCompetitors: series.excludeDncOnlyCompetitors },
        },
      ).fleetStandings);

  // Fleets are referred to by name throughout the export — the portable
  // identity, since internal UUIDs are not carried. A split-fleet
  // championship breaks the assumption that a name names one fleet: it mints
  // a fresh set of fleets each assignment round and reuses the labels, so a
  // series can hold two fleets called Yellow, with different boats in them.
  // Collapsing those on import destroys the reassignment, and with it the
  // standings. So names are made unique within the export and the fleet
  // carries its real one alongside, for an importer to restore.
  const fleetNameById = uniqueFleetNames(fleets);
  const sailNumberById = new Map(competitors.map((c) => [c.id, c.sailNumber]));
  // The export's own competitor identity: a sail number need not name one
  // boat (two fleets may share it, and a supplied-boat championship's entries
  // carry an entry number beside the boats they are drawn), so everything
  // that points at a competitor — finishes, round overrides, sub-series pins —
  // points at her `ref` from v6.
  const refById = new Map(competitors.map((c, i) => [c.id, String(i + 1)]));
  // A boat's fleet names, in the series' own fleet order rather than in the
  // order its membership happened to be written — so the JSON agrees with the
  // published page beside it, and two boats in the same fleets export the same
  // bytes. An id no fleet answers to is kept verbatim (the importer matches on
  // it) and sorts last, having no order of its own.
  const fleetOrderById = new Map(fleets.map((f) => [f.id, f]));
  // A race's fleet changes, by competitor ref and fleet name. A boat or
  // fleet that no longer exists leaves nothing to export.
  const exportFleetChanges = (changes: Race['fleetChanges']): ExportFleetChange[] =>
    (changes ?? []).flatMap((c) => {
      const ref = refById.get(c.competitorId);
      if (!ref) return [];
      const names = (ids: string[] | undefined) =>
        (ids ?? []).map((id) => fleetNameById.get(id)).filter((n): n is string => n != null);
      const add = names(c.add);
      const drop = names(c.drop);
      if (add.length === 0 && drop.length === 0) return [];
      return [{
        competitorRef: ref,
        sailNumber: sailNumberById.get(c.competitorId)!,
        ...(add.length > 0 ? { add } : {}),
        ...(drop.length > 0 ? { drop } : {}),
      }];
    });
  // A race's rating overrides, by competitor ref, in entry-list order so two
  // writes of the same series give the same bytes. A boat no longer in the
  // series leaves nothing to export.
  const overridesByRaceId = new Map<string, RaceRatingOverride[]>();
  for (const o of allRatingOverrides) {
    if (!refById.has(o.competitorId)) continue;
    const list = overridesByRaceId.get(o.raceId) ?? [];
    list.push(o);
    overridesByRaceId.set(o.raceId, list);
  }
  const exportRatingOverrides = (raceId: string): ExportRatingOverride[] =>
    (overridesByRaceId.get(raceId) ?? [])
      .map((o) => ({
        competitorRef: refById.get(o.competitorId)!,
        sailNumber: sailNumberById.get(o.competitorId)!,
        field: o.field,
        value: o.value,
        ...(o.certificate === 'secondary' ? { certificate: 'secondary' as const } : {}),
      }))
      .sort((a, b) => Number(a.competitorRef) - Number(b.competitorRef) || a.field.localeCompare(b.field));
  const exportedFleetNames = (fleetIds: readonly string[]): string[] =>
    [...fleetIds]
      .sort((a, b) => {
        const fa = fleetOrderById.get(a);
        const fb = fleetOrderById.get(b);
        if (!fa || !fb) return (fa ? 0 : 1) - (fb ? 0 : 1);
        return fa.displayOrder - fb.displayOrder || fa.name.localeCompare(fb.name);
      })
      .map((id) => fleetNameById.get(id) ?? id);

  // Per-fleet point maps (per-fleet RDG / DPI) are stored internally keyed by
  // fleetId, but the export's portable identity is the fleet name — so re-key
  // them to names here. importPublicExport reverses this against freshly-minted
  // fleet ids.
  const perFleetByName = (m: Record<string, number>): Record<string, number> =>
    Object.fromEntries(
      Object.entries(m).map(([fleetId, v]) => [fleetNameById.get(fleetId) ?? fleetId, v]),
    );

  const isSingleDefault = fleets.length <= 1 && fleets[0]?.name === 'Default';

  // For each NHC fleet, index per-race scores + aggregates by raceId for fast lookup below.
  const nhcByFleetByRaceId = new Map<string, Map<string, NhcRaceFleetExport>>();
  for (const fr of fleetStandings) {
    if (!fr.nhcRaceScoresByRaceId || !fr.nhcAggregatesByRaceId) continue;
    const fleetName = isSingleDefault ? 'Default' : fr.fleet.name;
    for (const [raceId, scores] of fr.nhcRaceScoresByRaceId) {
      const agg = fr.nhcAggregatesByRaceId.get(raceId);
      if (!agg) continue;
      const rows = [...scores.entries()]
        .filter(([, s]) => s.tcfApplied != null && s.newTcf != null)
        .map(([cid, s]) => ({
          sailNumber: sailNumberById.get(cid) ?? cid,
          tcfApplied: s.tcfApplied!,
          newTcf: s.newTcf!,
          ...(s.nhc ? {
            fairTcf: s.nhc.fairTcf,
            compScore: s.nhc.compScore,
            isExtreme: s.nhc.isExtreme,
            ...(s.nhc.extremeDirection ? { extremeDirection: s.nhc.extremeDirection } : {}),
            alphaApplied: s.nhc.alphaApplied,
            provisionalTcf: s.nhc.provisionalTcf,
            adjustment: s.nhc.adjustment,
          } : {}),
        }));
      const entry: NhcRaceFleetExport = {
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
        minFinishers: agg.minFinishers,
        rows,
      };
      const byFleet = nhcByFleetByRaceId.get(raceId) ?? new Map();
      byFleet.set(fleetName, entry);
      nhcByFleetByRaceId.set(raceId, byFleet);
    }
  }

  // Same indexing for ECHO fleets.
  const echoByFleetByRaceId = new Map<string, Map<string, EchoRaceFleetExport>>();
  for (const fr of fleetStandings) {
    if (!fr.echoRaceScoresByRaceId || !fr.echoAggregatesByRaceId) continue;
    const fleetName = isSingleDefault ? 'Default' : fr.fleet.name;
    for (const [raceId, scores] of fr.echoRaceScoresByRaceId) {
      const agg = fr.echoAggregatesByRaceId.get(raceId);
      if (!agg) continue;
      const rows = [...scores.entries()]
        .filter(([, s]) => s.tcfApplied != null && s.newTcf != null)
        .map(([cid, s]) => ({
          sailNumber: sailNumberById.get(cid) ?? cid,
          tcfApplied: s.tcfApplied!,
          newTcf: s.newTcf!,
          ...(s.echo ? { ctRatio: s.echo.ctRatio, fairTcf: s.echo.fairTcf, adjustment: s.echo.adjustment } : {}),
          ...(() => {
            // The full-course time is the one the handicap was worked from.
            const et = s.courseElapsedTime ?? s.elapsedTime;
            return et != null && et > 0 && s.resultCode == null ? { reciprocalEt: 1 / et } : {};
          })(),
        }));
      const entry: EchoRaceFleetExport = {
        alpha: agg.alpha,
        finisherCount: agg.finisherCount,
        ctAvgSecs: agg.ctAvg,
        meanTcf: agg.meanTcf,
        sumH: agg.sumH,
        sumReciprocalEt: agg.sumReciprocalEt,
        updateSuppressed: agg.updateSuppressed,
        minFinishers: agg.minFinishers,
        rows,
      };
      const byFleet = echoByFleetByRaceId.get(raceId) ?? new Map();
      byFleet.set(fleetName, entry);
      echoByFleetByRaceId.set(raceId, byFleet);
    }
  }

  // Redress race references are held internally by race id but exported
  // positionally (by race number) so the public JSON carries no internal
  // UUIDs and stays portable. Translate id → number on export.
  const raceNumberById = new Map(races.map((r) => [r.id, r.raceNumber]));
  const toRaceNumbers = (ids: string[] | null | undefined): number[] =>
    (ids ?? []).map((id) => raceNumberById.get(id)).filter((n): n is number => n != null);

  const exportedRaces = races.map((race) => {
    const finishesForRace = allFinishes.filter((f) => f.raceId === race.id);
    const raceScores = calculateRaceScores(
      finishesForRace,
      competitors,
      seriesCodeTable(series),
      undefined,
      startKeyResolver(competitors, allRaceStarts.filter((rs) => rs.raceId === race.id)),
    );
    // The implicit DNC an absent boat scores is materialised here, so that a
    // reader sees the same rows the results page does. On a championship it
    // is not the export's to invent: a boat sails the stage races of her own
    // fleet and no others, and the split engine materialises the absentees
    // itself on the read side — where it also knows the case that is not a
    // DNC at all, a boat selected into the medal fleet being absent from her
    // old fleet's remaining races rather than scored for missing them. So
    // only recorded rows travel.
    const recordedIds = splitFleet
      ? new Set(finishesForRace.map((f) => f.competitorId))
      : null;
    const finishes = [...raceScores.entries()]
      .filter(([competitorId]) => recordedIds === null || recordedIds.has(competitorId))
      .map(([competitorId, score]) => {
        const finish = finishesForRace.find((f) => f.competitorId === competitorId);
        return {
          sailNumber: sailNumberById.get(competitorId) ?? competitorId,
          ...(refById.has(competitorId) ? { competitorRef: refById.get(competitorId)! } : {}),
          ...(finish?.matchedOn ? { matchedOn: finish.matchedOn } : {}),
          ...(finish?.enteredSailNumber ? { enteredSailNumber: finish.enteredSailNumber } : {}),
          sortOrder: finish?.sortOrder ?? null,
          ...(finish?.tiedWithPrevious ? { tiedWithPrevious: true } : {}),
          ...(finish?.finishTime ? { finishTime: finish.finishTime } : {}),
          ...(finish?.elapsedSecs != null ? { elapsedSecs: finish.elapsedSecs } : {}),
          ...(finish?.laps != null ? { laps: finish.laps } : {}),
          ...(publishTrackData && finish?.trackData ? { trackData: finish.trackData } : {}),
          resultCode: score.resultCode,
          startPresent: finish?.startPresent ?? null,
          ...(finish?.penaltyCode ? { penaltyCode: finish.penaltyCode } : {}),
          ...(finish?.penaltyOverride != null ? { penaltyOverride: finish.penaltyOverride } : {}),
          ...(finish?.penaltyOverrideByFleet && Object.keys(finish.penaltyOverrideByFleet).length ? { penaltyOverrideByFleet: perFleetByName(finish.penaltyOverrideByFleet) } : {}),
          ...(finish?.penaltyLabel ? { penaltyLabel: finish.penaltyLabel } : {}),
          ...(finish?.penaltyInPoints ? { penaltyInPoints: true } : {}),
          ...(finish?.resultCode === 'RDG' ? {
            redressMethod: finish.redressMethod,
            ...(finish.redressExcludeRaceIds?.length ? { redressExcludeRaces: toRaceNumbers(finish.redressExcludeRaceIds) } : {}),
            ...(finish.redressIncludeRaceIds?.length ? { redressIncludeRaces: toRaceNumbers(finish.redressIncludeRaceIds) } : {}),
            ...(finish.redressIncludeAllLater ? { redressIncludeAllLater: true } : {}),
            ...(finish.redressPoints != null ? { redressPoints: finish.redressPoints } : {}),
            ...(finish.redressPointsByFleet && Object.keys(finish.redressPointsByFleet).length ? { redressPointsByFleet: perFleetByName(finish.redressPointsByFleet) } : {}),
          } : {}),
        };
      });
    // Unresolved finishes (no competitor matched) are deliberately not
    // exported: they are the scorer's unfinished business, never rendered on
    // a published page, and score-neutral — scoring filters to resolved rows
    // before assigning places. v1 exports carried them; import still reads
    // them for those.
    const starts = allRaceStarts
      .filter((rs) => rs.raceId === race.id)
      .map((rs) => ({
        fleetNames: rs.fleetIds.map((id) => fleetNameById.get(id) ?? id),
        startTime: rs.startTime,
        ...(rs.stage ? { stage: rs.stage } : {}),
        ...(rs.stageRaceNumber != null ? { stageRaceNumber: rs.stageRaceNumber } : {}),
        ...(rs.firstPlaceOffset != null ? { firstPlaceOffset: rs.firstPlaceOffset } : {}),
        ...(rs.distanceNm != null ? { distanceNm: rs.distanceNm } : {}),
        ...(rs.orcScoringWind != null ? { orcScoringWind: rs.orcScoringWind } : {}),
        ...(rs.courseLegs?.length ? { courseLegs: rs.courseLegs } : {}),
        ...(rs.course ? { course: exportStartCourse(rs.course) } : {}),
        ...(rs.orcOption ? { orcOption: rs.orcOption } : {}),
      }));
    const nhcByFleetMap = nhcByFleetByRaceId.get(race.id);
    const nhcByFleet = nhcByFleetMap && nhcByFleetMap.size > 0
      ? Object.fromEntries(nhcByFleetMap)
      : undefined;
    const echoByFleetMap = echoByFleetByRaceId.get(race.id);
    const echoByFleet = echoByFleetMap && echoByFleetMap.size > 0
      ? Object.fromEntries(echoByFleetMap)
      : undefined;
    const subSeriesNames = subSeriesNamesByRaceId.get(race.id);
    return {
      raceNumber: race.raceNumber,
      ...(race.name ? { name: race.name } : {}),
      date: race.date,
      ...(subSeriesNames?.length ? { subSeries: subSeriesNames } : {}),
      ...(race.finishRecording ? { finishRecording: race.finishRecording } : {}),
      ...(race.lastFinisherTime ? { lastFinisherTime: race.lastFinisherTime } : {}),
      ...(race.discardPolicy && race.discardPolicy !== 'normal' ? { discardPolicy: race.discardPolicy } : {}),
      ...(race.pointsMultiplier != null && race.pointsMultiplier !== 1 ? { pointsMultiplier: race.pointsMultiplier } : {}),
      ...(hasConditions(race.conditions) ? { conditions: race.conditions } : {}),
      ...(exportOfficials(race.officials, publishOfficials)),
      ...(() => {
        const fleetChanges = exportFleetChanges(race.fleetChanges);
        return fleetChanges.length > 0 ? { fleetChanges } : {};
      })(),
      ...(() => {
        const ratingOverrides = exportRatingOverrides(race.id);
        return ratingOverrides.length > 0 ? { ratingOverrides } : {};
      })(),
      starts,
      finishes,
      ...(nhcByFleet ? { nhcByFleet } : {}),
      ...(echoByFleet ? { echoByFleet } : {}),
    };
  });

  const exportedStandings = championship
    ? [
        {
          fleetName: 'Championship',
          rows: championshipStandingRows(
            splitFleetStandings(
              assembleSplitFleetData({
                config: championship.config,
                rounds: championship.rounds,
                fleets,
                competitors,
                races,
                raceStarts: allRaceStarts,
                finishes: allFinishes,
                dnfScoring: series.dnfScoring,
                scoringCodes: series.scoringCodes,
              }),
            ),
            races,
            allFinishes,
          ),
        },
      ]
    : fleetStandings.map(({ fleet, standings }) => ({
        fleetName: isSingleDefault ? 'Default' : fleet.name,
        rows: standings.map((s) => ({
          rank: s.rank,
          sailNumber: s.competitor.sailNumber,
          name: formatPrimaryNames(s.competitor.names),
          racePoints: s.racePoints,
          raceCodes: s.raceCodes,
          raceDiscards: s.raceDiscards,
          racePenaltyCodes: s.racePenaltyCodes,
          racePenaltyOverrides: s.racePenaltyOverrides,
          ...(s.racePenaltyInPoints?.some(Boolean) ? { racePenaltyInPoints: s.racePenaltyInPoints } : {}),
          raceNonDiscardable: s.raceNonDiscardable,
          raceRedressFlags: s.raceRedressFlags,
          raceExcluded: s.raceExcluded,
          ...(s.raceNotScored?.some(Boolean) ? { raceNotScored: s.raceNotScored } : {}),
          totalPoints: s.totalPoints,
          netPoints: s.netPoints,
        })),
      }));

  let cumulativeOffset = 0;
  const exportedDefaultStartSequence: ExportStartGroup[] | undefined = series.defaultStartSequence?.length
    ? series.defaultStartSequence.map((g, i) => {
        if (i > 0) cumulativeOffset += g.intervalMinutes;
        return {
          fleetNames: g.fleetIds.map((id) => fleetNameById.get(id) ?? id),
          offsetMinutes: cumulativeOffset,
        };
      })
    : undefined;

  return {
    version: 20 as const,
    formatDoc: PUBLIC_EXPORT_FORMAT_DOC,
    exportedAt: (opts?.exportedAt ?? new Date()).toISOString(),
    timeZone: instanceTimeZone(),
    series: {
      name: series.name,
      venue: series.venue,
      startDate: series.startDate,
      endDate: series.endDate,
      ...(series.venueLogoUrl ? { venueLogoUrl: series.venueLogoUrl } : {}),
      ...(series.eventLogoUrl ? { eventLogoUrl: series.eventLogoUrl } : {}),
      ...(series.venueUrl ? { venueUrl: series.venueUrl } : {}),
      ...(series.venuePosition ? { venuePosition: series.venuePosition } : {}),
      ...(series.eventUrl ? { eventUrl: series.eventUrl } : {}),
      ...(series.sponsors?.length ? { sponsors: series.sponsors } : {}),
      discardThresholds: series.discardThresholds,
      ...(series.proportionalDiscard ? { proportionalDiscard: series.proportionalDiscard } : {}),
      ...(series.countBest != null ? { countBest: series.countBest } : {}),
      ...pointsSystemFields(series),
      dnfScoring: series.dnfScoring,
      ...(series.excludeDncOnlyCompetitors ? { excludeDncOnlyCompetitors: true } : {}),
      ...(series.scoringCodes && series.scoringCodes.length > 0 ? { scoringCodes: series.scoringCodes } : {}),
      ...(() => {
        // Whole-series exclusions, re-keyed to the export's portable identity
        // (race number + fleet name), like the sub-series `raceExclusions`.
        const raceFleetExclusions = (series.raceFleetExclusions ?? [])
          .map((ex) => ({
            raceNumber: raceNumberById.get(ex.raceId),
            fleetName: fleetNameById.get(ex.fleetId),
          }))
          .filter((ex): ex is { raceNumber: number; fleetName: string } =>
            ex.raceNumber != null && ex.fleetName != null,
          );
        return raceFleetExclusions.length > 0 ? { raceFleetExclusions } : {};
      })(),
      displayFields: series.enabledCompetitorFields ?? defaultEnabledCompetitorFields(),
      ...(series.multiPersonFields?.length ? { multiPersonFields: series.multiPersonFields } : {}),
      primaryPersonLabel: series.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL,
      ...(series.subdivisionAxes?.length ? { subdivisionAxes: series.subdivisionAxes } : {}),
      ...(publishedFields.length ? { customFields: publishedFields } : {}),
      ...(series.resultsColumns ? { resultsColumns: series.resultsColumns } : {}),
      scoringMode: series.scoringMode ?? 'scratch',
      ...(series.publishRatingCalculations != null ? { publishRatingCalculations: series.publishRatingCalculations } : {}),
      ...(series.showPerRaceRatingsInSummary != null ? { showPerRaceRatingsInSummary: series.showPerRaceRatingsInSummary } : {}),
      ...(series.publishDetail === 'races' ? { publishDetail: 'races' as const } : {}),
      ...(exportedDefaultStartSequence ? { defaultStartSequence: exportedDefaultStartSequence } : {}),
      ...(() => {
        // Prizes (#240): fleet clauses go out by fleet name; a prize whose
        // fleet can't resolve is dropped whole rather than silently widened,
        // and so is one whose `not-awarded` condition names a dropped prize.
        // The survivors' positions are what those conditions point at.
        const unresolved = new Set(
          (series.prizes ?? [])
            .filter((p) => p.clauses.some((c) => c.kind === 'fleet' && !fleetNameById.has(c.fleetId)))
            .map((p) => p.id),
        );
        const kept = withoutPrizes(series.prizes ?? [], unresolved);
        const position = new Map(kept.map((p, i) => [p.id, i]));
        const prizes = kept.map((p): ExportPrize => ({
          name: p.name,
          recipientCount: p.recipientCount,
          clauses: p.clauses.map((c): ExportPrizeClause => {
            if (c.kind === 'fleet') return { kind: 'fleet', fleetName: fleetNameById.get(c.fleetId)! };
            if (c.kind !== 'not-awarded') return c;
            return {
              kind: 'not-awarded',
              ...(c.prizeId != null ? { prize: position.get(c.prizeId)! } : {}),
              ...(c.places != null ? { places: c.places } : {}),
            };
          }),
        }));
        return prizes.length > 0 ? { prizes } : {};
      })(),
      ...(series.resultsStatus === 'final' ? { resultsStatus: 'final' as const } : {}),
      ...(series.resultsStatus === 'final' && series.finalisedAt != null
        ? { finalisedAt: series.finalisedAt }
        : {}),
      ...(series.protestTimeLimit ? { protestTimeLimit: series.protestTimeLimit } : {}),
      ...(exportOfficials(series.officials, publishOfficials)),
      ...(publishOfficials ? { publishOfficials: true } : {}),
      ...(publishTrackData ? { publishTrackData: true } : {}),
      // What each ORC rating field is called. Naming, so a reader of the
      // export sees "5-Band All Purpose L/M" where the race says
      // IRL_5B_AP_LM_TOT — and a re-import keeps the names rather than
      // falling back to the field.
      ...(series.orcScoringOptions && Object.keys(series.orcScoringOptions).length > 0
        ? { orcScoringOptions: series.orcScoringOptions }
        : {}),
      // Notes travel verbatim: the key is a page name, and the pages keep
      // their names across the export.
      ...(series.seriesNote?.trim() ? { seriesNote: series.seriesNote } : {}),
      ...(series.pageNotes?.length ? { pageNotes: series.pageNotes } : {}),
      // NB: `categoryId`/`archived` (#154) and `previousSeriesId` are
      // deliberately not exported — workspace-local organisation and
      // lineage, not series data.
    },
    fleets: fleets.map((f) => ({
      name: fleetNameById.get(f.id) ?? f.name,
      ...(fleetNameById.get(f.id) !== f.name ? { label: f.name } : {}),
      displayOrder: f.displayOrder,
      scoringSystem: f.scoringSystem,
      ...(f.ratingLabel ? { ratingLabel: f.ratingLabel } : {}),
      ...(f.echoAlpha != null ? { echoAlpha: f.echoAlpha } : {}),
      ...(f.nhcProfile != null ? { nhcProfile: f.nhcProfile } : {}),
      ...(f.orcProfile != null ? { orcProfile: f.orcProfile } : {}),
      ...(f.color ? { color: f.color } : {}),
    })),
    competitors: competitors.map((c) => ({
      ref: refById.get(c.id)!,
      sailNumber: c.sailNumber,
      ...(() => {
        // Keyed by fleet name, as everything in the export is.
        const boats = Object.entries(c.fleetSailNumbers ?? {}).flatMap(([fid, boat]) => {
          const name = fleetNameById.get(fid);
          return name && boat.trim() ? [[name, boat] as [string, string]] : [];
        });
        return boats.length > 0 ? { fleetSailNumbers: Object.fromEntries(boats) } : {};
      })(),
      ...(carry('bowNumber') && c.bowNumber ? { bowNumber: c.bowNumber } : {}),
      ...(carry('alternativeSailNumbers') && c.alternativeSailNumbers?.length
        ? { alternativeSailNumbers: c.alternativeSailNumbers }
        : {}),
      ...(carry('entryNumber') && c.entryNumber ? { entryNumber: c.entryNumber } : {}),
      ...(carry('tallyNumber') && c.tallyNumber ? { tallyNumber: c.tallyNumber } : {}),
      ...(c.excluded ? { excluded: true } : {}),
      ...(carrySeed && c.seed != null ? { seed: c.seed } : {}),
      ...(carryInitialFleet && c.initialFleet ? { initialFleet: c.initialFleet } : {}),
      ...(carry('worldSailingId') && c.worldSailingId ? { worldSailingId: c.worldSailingId } : {}),
      ...(carry('boatName') && c.boatName ? { boatName: c.boatName } : {}),
      ...(carry('boatClass') && c.boatClass ? { boatClass: c.boatClass } : {}),
      names: c.names,
      ...(carry('owner') && c.owners?.length ? { owners: c.owners } : {}),
      ...(carry('helm') && c.helms?.length ? { helms: c.helms } : {}),
      ...(carry('crewName') && c.crewNames?.length ? { crewNames: c.crewNames } : {}),
      ...(carryClub && c.clubs.length ? { clubs: c.clubs } : {}),
      ...(carryNationality && c.nationality ? { nationality: c.nationality } : {}),
      ...(carryGender && c.gender ? { gender: c.gender } : {}),
      ...(carry('age') && c.age != null ? { age: c.age } : {}),
      ...(carrySubdivisions && c.subdivisions && Object.keys(c.subdivisions).length > 0
        ? { subdivisions: c.subdivisions }
        : {}),
      ...((): { customFields?: Record<string, string> } => {
        const values = customFieldValues(c.customFields, publishedFields);
        return values ? { customFields: values } : {};
      })(),
      fleetNames: exportedFleetNames(c.fleetIds),
      ...(c.ircTcc != null ? { ircTcc: c.ircTcc } : {}),
      ...(c.vprsTcc != null ? { vprsTcc: c.vprsTcc } : {}),
      ...(c.fixedTcf != null ? { fixedTcf: c.fixedTcf } : {}),
      ...(c.pyNumber != null ? { pyNumber: c.pyNumber } : {}),
      ...(c.ytcNumber != null ? { ytcNumber: c.ytcNumber } : {}),
      ...(c.nhcStartingTcf != null ? { nhcStartingTcf: c.nhcStartingTcf } : {}),
      ...(c.echoStartingTcf != null ? { echoStartingTcf: c.echoStartingTcf } : {}),
      ...(c.orcCert != null ? { orc: orcCertSummary(c.orcCert) } : {}),
      ...(c.ircCert != null ? { ircCert: exportIrcCert(c.ircCert) } : {}),
      ...(c.ircSecondaryTcc != null ? { ircSecondaryTcc: c.ircSecondaryTcc } : {}),
      ...(c.ircSecondaryCert != null ? { ircSecondaryCert: exportIrcCert(c.ircSecondaryCert) } : {}),
    })),
    races: exportedRaces,
    standings: exportedStandings,
    ...(() => {
      // Sub-series scoping (fleet subset + per-fleet exclusions), by name.
      const scoped = subSeries
        .map((ss) => {
          const fleetNames = ss.fleetIds
            ?.map((id) => fleetNameById.get(id))
            .filter((n): n is string => n != null);
          const raceExclusions = (ss.raceFleetExclusions ?? [])
            .map((ex) => ({
              raceNumber: raceNumberById.get(ex.raceId),
              fleetName: fleetNameById.get(ex.fleetId),
            }))
            .filter((ex): ex is { raceNumber: number; fleetName: string } =>
              ex.raceNumber != null && ex.fleetName != null,
            );
          const competitorOverrides = (ss.competitorOverrides ?? []).flatMap((o) => {
            const c = competitorById.get(o.competitorId);
            if (!c) return [];
            return [{
              competitorRef: refById.get(c.id)!,
              sailNumber: c.sailNumber,
              fleetNames: exportedFleetNames(c.fleetIds),
              status: o.status,
            }];
          });
          return {
            name: ss.name,
            ...(fleetNames && fleetNames.length > 0 ? { fleetNames } : {}),
            ...(raceExclusions.length > 0 ? { raceExclusions } : {}),
            ...(ss.excludeDncOnlyCompetitors ? { excludeDncOnlyCompetitors: true } : {}),
            ...(competitorOverrides.length > 0 ? { competitorOverrides } : {}),
            ...(ss.discards ? { discards: ss.discards } : {}),
          };
        })
        .filter((s) => s.fleetNames || s.raceExclusions || s.excludeDncOnlyCompetitors || s.competitorOverrides || s.discards);
      return scoped.length > 0 ? { subSeries: scoped } : {};
    })(),
    ...(() => {
      // The split-fleet block. A config with no rounds yet says nothing a
      // reader could act on — no boat has been assigned — so it travels only
      // once the championship has dealt its first round, which is also the
      // point at which its pages start being published.
      const sf = opts?.splitFleets;
      if (!sf || sf.rounds.length === 0) return {};
      const rounds: ExportSplitRound[] = sf.rounds.map((r) => ({
        stage: r.stage,
        fromStageRace: r.fromStageRace,
        fleetNames: r.fleetIds.map((id) => fleetNameById.get(id) ?? id),
        method: r.method,
        ...(r.basis ? { basis: r.basis } : {}),
        ...(r.overrides && Object.keys(r.overrides).length > 0
          ? {
              overrides: Object.fromEntries(
                Object.entries(r.overrides).flatMap(([cid, fid]) => {
                  const ref = refById.get(cid);
                  const fleetName = fleetNameById.get(fid);
                  return ref && fleetName ? [[ref, fleetName] as [string, string]] : [];
                }),
              ),
            }
          : {}),
        ...(r.overrideReasons && Object.keys(r.overrideReasons).length > 0
          ? {
              overrideReasons: Object.fromEntries(
                Object.entries(r.overrideReasons).flatMap(([cid, reason]) => {
                  const ref = refById.get(cid);
                  return ref ? [[ref, reason] as const] : [];
                }),
              ),
            }
          : {}),
        createdAt: r.createdAt,
      }));
      return { splitFleets: { config: sf.config, rounds } };
    })(),
  };
}

// ---- Importer ----

/** Prizes (#240) back from an export: fleet clauses come back over the name
 *  bridge, with fresh prize ids, and a `not-awarded` clause's position
 *  becomes the id minted for the prize there. A prize whose fleet name is
 *  unknown is dropped whole, and so is one naming a dropped prize or a
 *  position the list doesn't have. */
function importExportPrizes(
  exported: ExportPrize[],
  fleetIdByName: Map<string, string>,
  newId: () => string,
): Prize[] {
  const ids = exported.map(() => newId());
  const dropped = new Set<string>();
  const prizes = exported.map((p, i): Prize => {
    const clauses: Prize['clauses'] = [];
    for (const c of p.clauses) {
      if (c.kind === 'fleet') {
        const fleetId = fleetIdByName.get(c.fleetName);
        if (fleetId == null) dropped.add(ids[i]);
        else clauses.push({ kind: 'fleet', fleetId });
      } else if (c.kind === 'not-awarded') {
        clauses.push({
          kind: 'not-awarded',
          // An out-of-range position names a prize the list doesn't have,
          // which `withoutPrizes` treats as gone.
          ...(c.prize != null ? { prizeId: ids[c.prize] ?? `missing-${c.prize}` } : {}),
          ...(c.places != null ? { places: c.places } : {}),
        });
      } else {
        clauses.push(c);
      }
    }
    return { id: ids[i], name: p.name, recipientCount: p.recipientCount, clauses };
  });
  return withoutPrizes(prizes, dropped);
}

/** The rating fields a race can override, for checking a file's. */
const RATING_FIELDS: ReadonlySet<string> = new Set<RatingField>(ratingFieldSchema.options);

/** Export format versions this build can read. A file written by a newer
 *  build is refused rather than half-read: the version is what says which
 *  fields mean what. Mirrors `SUPPORTED_FORMAT_VERSIONS` on the file side. */
const SUPPORTED_EXPORT_VERSIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

/**
 * Parse the text of a published `.sailscoring.json` data file.
 *
 * Structural only — the envelope, the version, and that the four collections
 * are there — exactly as `parseSeriesFile` treats a `.sailscoring` file.
 * Restating the whole documented export shape in Zod at the API boundary
 * would only invite drift from the type above; the fields themselves are
 * validated where they are written, by the repositories and the database.
 *
 * Throws with a message worth showing: this is a file someone was handed.
 */
export function parsePublicExport(content: string): PublicSeriesExport {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    throw new Error('Invalid results data: not valid JSON');
  }
  if (typeof data !== 'object' || data === null) {
    throw new Error('Invalid results data format');
  }
  const obj = data as Record<string, unknown>;
  if (typeof obj.version !== 'number' || !SUPPORTED_EXPORT_VERSIONS.includes(obj.version)) {
    throw new Error(`Unsupported results data version: ${obj.version ?? 'unknown'}`);
  }
  const series = obj.series;
  if (typeof series !== 'object' || series === null) {
    throw new Error('Invalid results data: missing series');
  }
  if (typeof (series as { name?: unknown }).name !== 'string') {
    throw new Error('Invalid results data: missing series name');
  }
  for (const key of ['fleets', 'competitors', 'races'] as const) {
    if (!Array.isArray(obj[key])) throw new Error(`Invalid results data: missing ${key}`);
  }
  return data as PublicSeriesExport;
}

/**
 * Create a new series from a PublicSeriesExport. Fresh UUIDs are assigned to all
 * entities — the imported series has no file history and no publishing config.
 * Returns the new seriesId.
 *
 * NHC/ECHO TCF history is *not* persisted — the engine recomputes it from
 * finishes + starting TCFs on next render, matching what the file-export
 * path now does.
 */
/** Exports written before alternative sail numbers carried only a
 *  "matched on bow" flag; fold it forward on import. */
function exportedMatchedOn(finish: {
  matchedOn?: 'bow' | 'alternative';
  matchedOnBowNumber?: boolean;
}): 'bow' | 'alternative' | undefined {
  return finish.matchedOn ?? (finish.matchedOnBowNumber ? 'bow' : undefined);
}

/**
 * Overrides for the ids an import mints.
 *
 * Both exist for the spectator viewer (#475), which reads an export into an
 * in-memory series rather than a workspace: it needs a known series id to
 * route to, and ids that come out the same every time the same file is read,
 * so a reload rebuilds the identical series and links into it keep working.
 * A workspace import passes neither and gets fresh UUIDs throughout.
 */
export interface ImportIdOptions {
  /** Id for the new series. Default: a fresh UUID. */
  seriesId?: string;
  /** Factory for every other minted id — competitors, fleets, races, starts,
   *  finishes, sub-series, prizes, officials. Default: `crypto.randomUUID`. */
  newId?: () => string;
}

/**
 * v1–v3 exports carry the split-fleet configuration as it was before v4
 * narrowed it (ADR-013). Bring it forward before anything is written, so a
 * championship scored with a setting that is gone is refused whole rather
 * than half-imported. Returns a copy; the caller's export is not touched.
 */
function upgradeExportSplitFleets(data: PublicSeriesExport): PublicSeriesExport {
  if (data.version >= 5 || !data.splitFleets) return data;
  if (data.version === 4) {
    // v5 renamed the medal stage's halved carry and added the final stage's.
    const config = structuredClone(data.splitFleets.config);
    upgradeSplitFleetCarry(config);
    return { ...data, splitFleets: { ...data.splitFleets, config } };
  }
  const races = structuredClone(data.races);
  const result = upgradeSplitFleetConfig(
    data.splitFleets.config,
    splitFleetUpgradeContext({ races, rounds: data.splitFleets.rounds }),
  );
  if (!result.ok) throw new RefusedSettingError(refusedSplitFleetConfigMessage(result.reasons));
  upgradeSplitFleetRaceNames(races, data.splitFleets.config, result.config);
  return { ...data, races, splitFleets: { ...data.splitFleets, config: result.config } };
}

/** Before v11 an export could carry the course library, and its starts'
 *  courses their waypoints (ADR-013). Brought forward before anything is
 *  read, as `.sailscoring` files are. Returns a copy; the caller's export is
 *  not touched. */
function upgradeExportCourses(data: PublicSeriesExport): PublicSeriesExport {
  if (data.version >= 11) return data;
  const upgraded = { ...data, races: structuredClone(data.races) };
  upgradeCourseLibrary(upgraded as unknown as Record<string, unknown>);
  return upgraded;
}

/** An export written before v14 may score DNC under DBSC's A5.3 variant,
 *  which is now A5.3 with DNC changed to score the same as DNF (ADR-013,
 *  `lib/dnc-rule-upgrade.ts`). */
function upgradeExportDncRule(data: PublicSeriesExport): PublicSeriesExport {
  if ((data.series.dnfScoring as string) !== 'startingAreaInclDnc') return data;
  const series = structuredClone(data.series);
  upgradeDncRule(series as unknown as Record<string, unknown>);
  return { ...data, series };
}

export async function importPublicExport(
  exported: PublicSeriesExport,
  repos: ImportRepos,
  ids?: ImportIdOptions,
): Promise<string> {
  const data = upgradeExportDncRule(upgradeExportCourses(upgradeExportSplitFleets(exported)));
  const newId = ids?.newId ?? (() => crypto.randomUUID());
  const newSeriesId = ids?.seriesId ?? newId();
  const now = Date.now();
  const seriesName = disambiguateSeriesName(data.series.name, await repos.listSeriesNames());

  // Each competitor gets a unique UUID. Key by (sailNumber, fleetNames) to handle
  // collisions where different-fleet boats share a sail number.
  const competitorIdBySailFleet = new Map<string, string>();
  // Secondary sail-only multi-map for finish remapping (finishes lack fleet info).
  const competitorIdsBySail = new Map<string, string[]>();
  // From v6 each competitor carries a `ref`, and everything pointing at one
  // uses it; the sail-number maps above are how older exports are read.
  const competitorIdByRef = new Map<string, string>();
  const competitorIdOf = new Map<PublicSeriesExport['competitors'][number], string>();
  for (const c of data.competitors) {
    const key = `${c.sailNumber}\0${[...c.fleetNames].sort().join('\0')}`;
    const id = newId();
    competitorIdOf.set(c, id);
    if (c.ref) competitorIdByRef.set(c.ref, id);
    competitorIdBySailFleet.set(key, id);
    const arr = competitorIdsBySail.get(c.sailNumber);
    if (arr) arr.push(id);
    else competitorIdsBySail.set(c.sailNumber, [id]);
  }
  function competitorKey(sailNumber: string, fleetNames: string[]): string {
    return `${sailNumber}\0${[...fleetNames].sort().join('\0')}`;
  }

  // Build fleet name → new fleet ID map
  const fleetIdByName = new Map<string, string>();
  for (const f of data.fleets) {
    fleetIdByName.set(f.name, newId());
  }

  // Race number → new race ID map. Races are written further below, but the map
  // is built up-front so series-level references (whole-series exclusions)
  // resolve at save time.
  const newRaceIdByNumber = new Map(data.races.map((r) => [r.raceNumber, newId()]));

  // Resolve whole-series per-fleet exclusions (race number + fleet name) back to
  // the freshly minted ids; drop any whose race or fleet no longer resolves.
  const importedRaceFleetExclusions = (data.series.raceFleetExclusions ?? [])
    .map((ex) => ({
      raceId: newRaceIdByNumber.get(ex.raceNumber),
      fleetId: fleetIdByName.get(ex.fleetName),
    }))
    .filter((ex): ex is { raceId: string; fleetId: string } => !!ex.raceId && !!ex.fleetId);

  // Re-key a per-fleet point map (exported by fleet name) onto the freshly
  // minted fleet ids. Entries whose fleet name no longer resolves are dropped
  // (the scoring engine then treats that fleet as a gap).
  const perFleetToNewIds = (m: Record<string, number>): Record<string, number> =>
    Object.fromEntries(
      Object.entries(m).flatMap(([name, v]) => {
        const id = fleetIdByName.get(name);
        return id ? [[id, v] as [string, number]] : [];
      }),
    );

  // Rebuild sub-series from the per-race names, in first-appearance order.
  const subSeriesIdByName = new Map<string, string>();
  for (const race of data.races) {
    for (const name of race.subSeries ?? []) {
      if (!subSeriesIdByName.has(name)) subSeriesIdByName.set(name, newId());
    }
  }

  // Resolve exported defaultStartSequence (fleetNames) → internal fleetIds,
  // and convert cumulative offsets back to per-step intervals.
  const importedDefaultStartSequence = data.series.defaultStartSequence?.length
    ? (() => {
        const resolved = data.series.defaultStartSequence!
          .map((g) => ({
            fleetIds: g.fleetNames.map((n) => fleetIdByName.get(n)).filter((id): id is string => id != null),
            offsetMinutes: g.offsetMinutes,
          }))
          .filter((g) => g.fleetIds.length > 0);
        return resolved.map((g, i) => ({
          fleetIds: g.fleetIds,
          intervalMinutes: i === 0 ? 0 : Math.max(0, g.offsetMinutes - resolved[i - 1].offsetMinutes),
        }));
      })()
    : undefined;

  // The results lifecycle is deliberately absent here and applied at the very
  // end of the import — see the note by that write.
  const newSeries: Series = {
    id: newSeriesId,
    name: seriesName,
    venue: data.series.venue,
    startDate: data.series.startDate,
    endDate: data.series.endDate,
    venueLogoUrl: data.series.venueLogoUrl ?? '',
    eventLogoUrl: data.series.eventLogoUrl ?? '',
    venueUrl: data.series.venueUrl ?? '',
    eventUrl: data.series.eventUrl ?? '',
    ...(data.series.sponsors?.length ? { sponsors: tidySponsors(data.series.sponsors) } : {}),
    ...(data.series.venuePosition ? { venuePosition: data.series.venuePosition } : {}),
    createdAt: now,
    lastSavedAt: null,
    lastModifiedAt: now,
    scoringMode: data.series.scoringMode,
    ...(importedDefaultStartSequence?.length ? { defaultStartSequence: importedDefaultStartSequence } : {}),
    discardThresholds: data.series.discardThresholds,
    ...(data.series.proportionalDiscard ? { proportionalDiscard: data.series.proportionalDiscard } : {}),
    ...(data.series.countBest != null ? { countBest: data.series.countBest } : {}),
    ...pointsSystemFields(data.series),
    dnfScoring: data.series.dnfScoring,
    ...(data.series.excludeDncOnlyCompetitors ? { excludeDncOnlyCompetitors: true } : {}),
    ...(data.series.scoringCodes?.length ? { scoringCodes: data.series.scoringCodes } : {}),
    ...(importedRaceFleetExclusions.length ? { raceFleetExclusions: importedRaceFleetExclusions } : {}),
    ftpHost: '',
    ftpPath: '',
    ftpPaths: {},
    includeJsonExport: true,
    ...(data.series.publishRatingCalculations != null ? { publishRatingCalculations: data.series.publishRatingCalculations } : {}),
    ...(data.series.showPerRaceRatingsInSummary != null ? { showPerRaceRatingsInSummary: data.series.showPerRaceRatingsInSummary } : {}),
    ...(data.series.publishDetail === 'races' ? { publishDetail: 'races' as const } : {}),
    enabledCompetitorFields: data.series.displayFields ?? defaultEnabledCompetitorFields(),
    ...(data.series.multiPersonFields?.length ? { multiPersonFields: data.series.multiPersonFields } : {}),
    primaryPersonLabel: data.series.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL,
    ...(data.series.protestTimeLimit ? { protestTimeLimit: data.series.protestTimeLimit } : {}),
    ...(importOfficials(data.series.officials, newId)),
    // A published export only carries officials when the source series opted
    // in, so the flag comes back with them rather than quietly resetting a
    // publishing series to unpublished on re-import.
    ...(data.series.publishOfficials ? { publishOfficials: true } : {}),
    // Likewise for track data: the export only carries it when the source
    // series published it, so the flag comes back with the data.
    ...(data.series.publishTrackData ? { publishTrackData: true } : {}),
    ...(data.series.orcScoringOptions ? { orcScoringOptions: data.series.orcScoringOptions } : {}),
    // The notes come back as they went out — the pages they key by keep
    // their names through the round trip.
    ...(data.series.seriesNote ? { seriesNote: data.series.seriesNote } : {}),
    ...(data.series.pageNotes?.length ? { pageNotes: data.series.pageNotes } : {}),
    // Axis ids are series-local opaque keys; carried verbatim so the imported
    // competitors' `subdivisions` maps still resolve.
    subdivisionAxes: data.series.subdivisionAxes ?? [],
    ...(data.series.customFields?.length ? { customFields: data.series.customFields } : {}),
    ...(data.series.resultsColumns ? { resultsColumns: data.series.resultsColumns } : {}),
    prizes: importExportPrizes(data.series.prizes ?? [], fleetIdByName, newId),
  };
  await repos.seriesRepo.save(newSeries);

  await Promise.all(
    data.fleets.map((f) =>
      repos.fleetRepo.save({
        id: fleetIdByName.get(f.name)!,
        seriesId: newSeriesId,
        name: f.label ?? f.name,
        displayOrder: f.displayOrder,
        scoringSystem: f.scoringSystem,
        ...(f.ratingLabel ? { ratingLabel: f.ratingLabel } : {}),
        ...(f.echoAlpha != null ? { echoAlpha: f.echoAlpha } : {}),
        ...(f.nhcProfile != null ? { nhcProfile: f.nhcProfile } : {}),
        ...(f.orcProfile != null ? { orcProfile: f.orcProfile } : {}),
        ...(f.color ? { color: f.color } : {}),
      }),
    ),
  );

  const importStartCourse = (
    c: NonNullable<PublicSeriesExport['races'][number]['starts'][number]['course']>,
  ): RaceStartCourse => ({
    name: c.name,
    ...(c.legs?.length ? { legs: c.legs } : {}),
    ...(c.anchor ? { anchor: { lat: c.anchor.lat, lng: c.anchor.lng } } : {}),
    ...(c.north === 'magnetic' ? { north: 'magnetic' as const } : {}),
    ...(c.windDirectionDeg != null ? { windDirectionDeg: c.windDirectionDeg } : {}),
    ...(c.windSpeedKts != null ? { windSpeedKts: c.windSpeedKts } : {}),
    ...(c.legsEdited ? { legsEdited: true } : {}),
  });

  // Sub-series are saved after races (membership FKs to race rows); collect
  // each one's race ids during the race loop below.
  const subSeriesRaceIdsByName = new Map<string, string[]>(
    [...subSeriesIdByName.keys()].map((name) => [name, []]),
  );

  await Promise.all(
    data.competitors.map((c) => {
      const fleetIds = c.fleetNames
        .map((n) => fleetIdByName.get(n))
        .filter((id): id is string => id != null);
      const fleetSailNumbers = Object.fromEntries(
        Object.entries(c.fleetSailNumbers ?? {}).flatMap(([fleetName, boat]) => {
          const fleetId = fleetIdByName.get(fleetName);
          return fleetId && boat.trim() ? [[fleetId, boat] as [string, string]] : [];
        }),
      );
      return repos.competitorRepo.save({
        id: competitorIdOf.get(c)!,
        seriesId: newSeriesId,
        fleetIds,
        sailNumber: c.sailNumber,
        ...(Object.keys(fleetSailNumbers).length > 0 ? { fleetSailNumbers } : {}),
        ...(c.bowNumber ? { bowNumber: c.bowNumber } : {}),
        ...(c.alternativeSailNumbers?.length
          ? { alternativeSailNumbers: c.alternativeSailNumbers }
          : {}),
        ...(c.entryNumber ? { entryNumber: c.entryNumber } : {}),
        ...(c.tallyNumber ? { tallyNumber: c.tallyNumber } : {}),
        ...(c.excluded ? { excluded: true } : {}),
        ...(c.seed != null ? { seed: c.seed } : {}),
        ...(c.initialFleet ? { initialFleet: c.initialFleet } : {}),
        ...(c.worldSailingId ? { worldSailingId: c.worldSailingId } : {}),
        ...(c.boatName ? { boatName: c.boatName } : {}),
        ...(c.boatClass ? { boatClass: c.boatClass } : {}),
        names: c.names?.length ? c.names : [c.name ?? ''],
        ...((): { owners?: string[] } => {
          const owners = c.owners?.length ? c.owners : c.owner ? [c.owner] : [];
          return owners.length ? { owners } : {};
        })(),
        ...((): { helms?: string[] } => {
          const helms = c.helms?.length ? c.helms : c.helm ? [c.helm] : [];
          return helms.length ? { helms } : {};
        })(),
        ...((): { crewNames?: string[] } => {
          const crew = c.crewNames?.length ? c.crewNames : c.crewName ? [c.crewName] : [];
          return crew.length ? { crewNames: crew } : {};
        })(),
        clubs: c.clubs ?? (c.club ? [c.club] : []),
        ...(c.nationality ? { nationality: c.nationality } : {}),
        gender: c.gender ?? '',
        age: c.age ?? null,
        ...(c.subdivisions && Object.keys(c.subdivisions).length > 0
          ? { subdivisions: c.subdivisions }
          : {}),
        ...(c.customFields && Object.keys(c.customFields).length > 0
          ? { customFields: c.customFields }
          : {}),
        createdAt: now,
        ...(c.ircTcc != null ? { ircTcc: c.ircTcc } : {}),
        ...(c.vprsTcc != null ? { vprsTcc: c.vprsTcc } : {}),
        ...(c.fixedTcf != null ? { fixedTcf: c.fixedTcf } : {}),
        ...(c.pyNumber != null ? { pyNumber: c.pyNumber } : {}),
        ...(c.ytcNumber != null ? { ytcNumber: c.ytcNumber } : {}),
        ...(c.nhcStartingTcf != null ? { nhcStartingTcf: c.nhcStartingTcf } : {}),
        ...(c.echoStartingTcf != null ? { echoStartingTcf: c.echoStartingTcf } : {}),
        ...(c.orc != null ? { orcCert: orcCertFromSummary(c.orc, now) } : {}),
        ...(c.ircCert != null ? { ircCert: { ...c.ircCert, appliedAt: now } } : {}),
        ...(c.ircSecondaryTcc != null ? { ircSecondaryTcc: c.ircSecondaryTcc } : {}),
        ...(c.ircSecondaryCert != null
          ? { ircSecondaryCert: { ...c.ircSecondaryCert, appliedAt: now } }
          : {}),
      });
    }),
  );

  // Race ids were assigned up front (redress pools reference races by number
  // and may point forward, so all ids must be known before any finish is
  // built). Translate the exported positional numbers back to ids.
  const toRaceIds = (numbers: number[] | null | undefined): string[] | null => {
    const ids = (numbers ?? [])
      .map((n) => newRaceIdByNumber.get(n))
      .filter((id): id is string => id != null);
    return ids.length > 0 ? ids : null;
  };

  // A race's fleet changes back onto the new ids. A boat or fleet that
  // doesn't resolve is dropped, and so is a change left with nothing in it.
  const importFleetChanges = (changes: ExportFleetChange[] | undefined): RaceFleetChange[] =>
    (changes ?? []).flatMap((c) => {
      const competitorId = competitorIdByRef.get(c.competitorRef);
      if (!competitorId) return [];
      const ids = (names: string[] | undefined) =>
        (names ?? []).map((n) => fleetIdByName.get(n)).filter((id): id is string => id != null);
      const add = ids(c.add);
      const drop = ids(c.drop);
      if (add.length === 0 && drop.length === 0) return [];
      return [{ competitorId, ...(add.length > 0 ? { add } : {}), ...(drop.length > 0 ? { drop } : {}) }];
    });

  // A race's rating overrides back onto the new ids. A boat that doesn't
  // resolve, or a rating this build has no field for, is dropped; the
  // secondary certificate is IRC's alone.
  const importRatingOverrides = (
    raceId: string,
    overrides: ExportRatingOverride[] | undefined,
  ): RaceRatingOverride[] =>
    (overrides ?? []).flatMap((o) => {
      const competitorId = competitorIdByRef.get(o.competitorRef);
      if (!competitorId || !RATING_FIELDS.has(o.field) || typeof o.value !== 'number') return [];
      return [{
        id: newId(),
        raceId,
        competitorId,
        field: o.field,
        value: o.value,
        ...(o.certificate === 'secondary' && o.field === 'ircTcc' ? { certificate: 'secondary' as const } : {}),
      }];
    });

  // Races sequentially because their starts and finishes FK back to the
  // race row that has to exist first. Inside each race we batch.
  for (const race of data.races) {
    const raceId = newRaceIdByNumber.get(race.raceNumber)!;
    await repos.raceRepo.save({
      id: raceId,
      seriesId: newSeriesId,
      raceNumber: race.raceNumber,
      name: race.name ?? null,
      date: race.date,
      ...(race.finishRecording ? { finishRecording: race.finishRecording } : {}),
      ...(race.lastFinisherTime ? { lastFinisherTime: race.lastFinisherTime } : {}),
      ...(race.discardPolicy ? { discardPolicy: race.discardPolicy } : {}),
      ...(race.pointsMultiplier != null ? { pointsMultiplier: race.pointsMultiplier } : {}),
      ...(hasConditions(race.conditions) ? { conditions: race.conditions } : {}),
      ...(importOfficials(race.officials, newId)),
      ...(() => {
        const fleetChanges = importFleetChanges(race.fleetChanges);
        return fleetChanges.length > 0 ? { fleetChanges } : {};
      })(),
      createdAt: now,
    });
    for (const name of race.subSeries ?? []) {
      subSeriesRaceIdsByName.get(name)?.push(raceId);
    }

    await Promise.all(
      race.starts
        .map((start) => ({
          ...start,
          startFleetIds: start.fleetNames
            .map((n) => fleetIdByName.get(n))
            .filter((id): id is string => id != null),
        }))
        .filter((s) => s.startFleetIds.length > 0)
        .map((s) =>
          repos.raceStartRepo.save({
            id: newId(),
            raceId,
            fleetIds: s.startFleetIds,
            startTime: s.startTime,
            // Per-start stage identity; older exports carry it on the race —
            // inherit so they land on the new model.
            ...((s.stage ?? race.stage) ? { stage: s.stage ?? race.stage } : {}),
            ...((s.stageRaceNumber ?? race.stageRaceNumber) != null
              ? { stageRaceNumber: s.stageRaceNumber ?? race.stageRaceNumber }
              : {}),
            ...((s.firstPlaceOffset ?? race.firstPlaceOffset) != null
              ? { firstPlaceOffset: s.firstPlaceOffset ?? race.firstPlaceOffset }
              : {}),
            ...(s.distanceNm != null ? { distanceNm: s.distanceNm } : {}),
            ...(s.orcScoringWind != null ? { orcScoringWind: s.orcScoringWind } : {}),
            ...(s.courseLegs?.length ? { courseLegs: s.courseLegs } : {}),
            ...(s.course ? { course: importStartCourse(s.course) } : {}),
            ...(s.orcOption ? { orcOption: s.orcOption } : {}),
          }),
        ),
    );

    const usedIds = new Set<string>();
    const finishes: Finish[] = [];
    for (const finish of race.finishes) {
      // A finish with unknownSailNumber set (and typically empty sailNumber)
      // represents an unresolved crossing — store it with competitorId: null
      // so it survives the round trip.
      const exportedUnknownSail = finish.unknownSailNumber;
      const byRef = finish.competitorRef ? competitorIdByRef.get(finish.competitorRef) : undefined;
      const candidates = byRef
        ? [byRef]
        : finish.sailNumber
          ? competitorIdsBySail.get(finish.sailNumber) ?? []
          : [];
      const competitorId = candidates.find((id) => !usedIds.has(id)) ?? candidates[0];
      if (!competitorId && !exportedUnknownSail) continue;
      if (competitorId) usedIds.add(competitorId);
      finishes.push({
        id: newId(),
        raceId,
        competitorId: competitorId ?? null,
        ...(!competitorId && exportedUnknownSail ? { unknownSailNumber: exportedUnknownSail } : {}),
        ...(competitorId && exportedMatchedOn(finish)
          ? { matchedOn: exportedMatchedOn(finish)! }
          : {}),
        ...(competitorId && finish.enteredSailNumber
          ? { enteredSailNumber: finish.enteredSailNumber }
          : {}),
        sortOrder: finish.sortOrder,
        tiedWithPrevious: finish.tiedWithPrevious ?? false,
        ...(finish.finishTime ? { finishTime: finish.finishTime } : {}),
        ...(finish.elapsedSecs != null ? { elapsedSecs: finish.elapsedSecs } : {}),
        ...(finish.laps != null ? { laps: finish.laps } : {}),
        ...(finish.trackData ? { trackData: finish.trackData } : {}),
        resultCode: finish.resultCode,
        startPresent: finish.startPresent,
        penaltyCode: finish.penaltyCode ?? null,
        penaltyOverride: finish.penaltyOverride ?? null,
        ...(finish.penaltyLabel ? { penaltyLabel: finish.penaltyLabel } : {}),
        ...(finish.penaltyInPoints ? { penaltyInPoints: true } : {}),
        ...(finish.penaltyOverrideByFleet ? { penaltyOverrideByFleet: perFleetToNewIds(finish.penaltyOverrideByFleet) } : {}),
        redressMethod: finish.redressMethod ?? null,
        redressExcludeRaceIds: toRaceIds(finish.redressExcludeRaces),
        redressIncludeRaceIds: toRaceIds(finish.redressIncludeRaces),
        redressIncludeAllLater: finish.redressIncludeAllLater ?? false,
        redressPoints: finish.redressPoints ?? null,
        ...(finish.redressPointsByFleet ? { redressPointsByFleet: perFleetToNewIds(finish.redressPointsByFleet) } : {}),
      });
    }
    if (finishes.length > 0) {
      // Phase 7 audit: authoritative-by-construction. `newSeriesId`,
      // every fleet/competitor/race id, and every finish id were freshly
      // minted earlier in this function — there is no existing row this
      // bulk insert could race against.
      await repos.finishRepo.saveMany(finishes);
    }

    const overrides = importRatingOverrides(raceId, race.ratingOverrides);
    if (overrides.length > 0) await repos.raceRatingOverrideRepo.saveMany(overrides);
  }

  if (subSeriesIdByName.size > 0) {
    // Resolve the by-name scoping metadata back to fresh fleet/race ids.
    const scopeByName = new Map(
      (data.subSeries ?? []).map((s) => {
        const fleetIds = s.fleetNames
          ?.map((n) => fleetIdByName.get(n))
          .filter((id): id is string => id != null);
        const raceFleetExclusions = (s.raceExclusions ?? [])
          .map((ex) => ({
            raceId: newRaceIdByNumber.get(ex.raceNumber),
            fleetId: fleetIdByName.get(ex.fleetName),
          }))
          .filter((ex): ex is { raceId: string; fleetId: string } =>
            ex.raceId != null && ex.fleetId != null,
          );
        const competitorOverrides = (s.competitorOverrides ?? [])
          .map((o) => ({
            competitorId:
              (o.competitorRef ? competitorIdByRef.get(o.competitorRef) : undefined) ??
              competitorIdBySailFleet.get(competitorKey(o.sailNumber, o.fleetNames)),
            status: o.status,
          }))
          .filter((o): o is { competitorId: string; status: 'included' | 'excluded' } =>
            o.competitorId != null,
          );
        return [s.name, { fleetIds, raceFleetExclusions, excludeDncOnlyCompetitors: s.excludeDncOnlyCompetitors, competitorOverrides, discards: s.discards }] as const;
      }),
    );
    let displayOrder = 0;
    await repos.subSeriesRepo.saveMany(
      [...subSeriesIdByName.entries()].map(([name, id]) => {
        const scope = scopeByName.get(name);
        return {
          id,
          seriesId: newSeriesId,
          name,
          displayOrder: displayOrder++,
          raceIds: subSeriesRaceIdsByName.get(name) ?? [],
          ...(scope?.fleetIds && scope.fleetIds.length > 0 ? { fleetIds: scope.fleetIds } : {}),
          ...(scope?.raceFleetExclusions && scope.raceFleetExclusions.length > 0
            ? { raceFleetExclusions: scope.raceFleetExclusions }
            : {}),
          ...(scope?.excludeDncOnlyCompetitors ? { excludeDncOnlyCompetitors: true } : {}),
          ...(scope?.competitorOverrides && scope.competitorOverrides.length > 0
            ? { competitorOverrides: scope.competitorOverrides }
            : {}),
          ...(scope?.discards ? { discards: scope.discards } : {}),
        };
      }),
    );
  }

  // Split-fleet config + rounds, replayed last on the freshly minted ids.
  // Round ids are minted here; the writer re-stamps round ownership onto the
  // fleets from each round's list, which is why the fleets themselves carry
  // no marker through the export. References that no longer resolve are
  // dropped rather than written dangling, as everywhere else in this import.
  if (data.splitFleets && repos.splitFleets?.replace) {
    await repos.splitFleets.replace(newSeriesId, {
      config: data.splitFleets.config,
      rounds: data.splitFleets.rounds.map((r) => ({
        id: newId(),
        stage: r.stage,
        fromStageRace: r.fromStageRace,
        fleetIds: r.fleetNames
          .map((n) => fleetIdByName.get(n))
          .filter((id): id is string => id != null),
        method: r.method,
        basis: r.basis ?? null,
        ...(r.overrides
          ? {
              overrides: Object.fromEntries(
                Object.entries(r.overrides).flatMap(([key, fleetName]) => {
                  // Keyed by `ref` from v6, by sail number before.
                  const competitorId =
                    data.version >= 6
                      ? competitorIdByRef.get(key)
                      : competitorIdsBySail.get(key)?.[0];
                  const fleetId = fleetIdByName.get(fleetName);
                  return competitorId && fleetId
                    ? [[competitorId, fleetId] as [string, string]]
                    : [];
                }),
              ),
            }
          : {}),
        ...(r.overrideReasons
          ? {
              overrideReasons: Object.fromEntries(
                Object.entries(r.overrideReasons).flatMap(([ref, reason]) => {
                  const competitorId = competitorIdByRef.get(ref);
                  return competitorId ? [[competitorId, reason] as const] : [];
                }),
              ),
            }
          : {}),
        createdAt: r.createdAt,
      })),
    });
  }

  // The results lifecycle, last of all. A series whose results are final is
  // read-only — every write above would be refused by the same guard that
  // protects settled results, so applying it on the save that creates the
  // series locked the import against itself. The flag still travels, as it
  // must: a re-import that quietly reopened settled results as provisional
  // would be worse than not carrying it at all. It is simply the last thing
  // set, on a series that by then has everything it is declaring final.
  if (data.series.resultsStatus === 'final') {
    await repos.seriesRepo.save({
      ...newSeries,
      resultsStatus: 'final',
      ...(data.series.finalisedAt != null ? { finalisedAt: data.series.finalisedAt } : {}),
    });
  }

  return newSeriesId;
}
