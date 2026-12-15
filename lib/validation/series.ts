import { z } from 'zod';

import type {
  Series,
  DiscardThreshold,
  ProportionalDiscard,
  StartGroup,
  CompetitorFieldKey,
  PrimaryPersonLabel,
  PublishingGroup,
  RrsOrgPushConfig,
  ProtestTimeLimit,
  SeriesScoringCode,
} from '@/lib/types';

import { SUBDIVISION_LABEL_MAX_LENGTH } from '@/lib/competitor-fields';
import { seriesCodeProblems } from '@/lib/scoring-codes';
import {
  COLUMN_TITLE_MAX_LENGTH,
  COLUMN_TITLE_MAX_LINES,
  CUSTOM_FIELD_LABEL_MAX_LENGTH,
  customFieldsProblems,
  resultsColumnsProblems,
} from '@/lib/results-columns';
import { PAGE_NOTE_MAX_LENGTH } from '@/lib/page-note';
import {
  SPONSOR_NAME_MAX_LENGTH,
  SPONSOR_URL_MAX_LENGTH,
  SPONSORS_MAX,
} from '@/lib/series-sponsors';
import { PUBLISHING_GROUP_NAME_MAX_LENGTH } from '@/lib/publishing-groups';
import {
  PRIZE_CLAUSES_MAX,
  PRIZE_NAME_MAX_LENGTH,
  PRIZE_RECIPIENT_COUNT_MAX,
} from '@/lib/prizes';

import {
  OFFICIALS_MAX,
  epochMsSchema,
  isoDateSchema,
  raceOfficialSchema,
  uuidSchema,
  versionSchema,
} from './common';

/** A series' sponsors and trophy donors, as stored: named, in order. The
 *  settings card tidies half-filled rows out before it writes. */
export const seriesSponsorsSchema = z
  .array(
    z.object({
      name: z.string().trim().min(1).max(SPONSOR_NAME_MAX_LENGTH),
      kind: z.enum(['sponsor', 'donor']),
      logoUrl: z.string().max(SPONSOR_URL_MAX_LENGTH).optional(),
      url: z.string().max(SPONSOR_URL_MAX_LENGTH).optional(),
    }),
  )
  .max(SPONSORS_MAX);

export const competitorFieldKeySchema = z.enum([
  'bowNumber',
  'alternativeSailNumbers',
  'entryNumber',
  'tallyNumber',
  'seed',
  'initialFleet',
  'worldSailingId',
  'boatName',
  'boatClass',
  'helm',
  'owner',
  'crewName',
  'club',
  'nationality',
  'gender',
  'age',
  'subdivision',
]);

export const primaryPersonLabelSchema = z.enum([
  'competitor',
  'entrant',
  'helm',
  'owner',
]);

export const discardThresholdSchema = z.object({
  minRaces: z.number().int().nonnegative(),
  discardCount: z.number().int().nonnegative(),
});

export const proportionalDiscardSchema = z.object({
  firstAt: z.number().int().nonnegative(),
  // A zero interval would divide by zero in the engine, so it is rejected here
  // rather than defended against at every read.
  everyRaces: z.number().int().positive(),
});

/** A sub-series' own discard rule. A count of races that count is at least
 *  one, as on the series. */
export const subSeriesDiscardsSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('countBest'), countBest: z.number().int().positive() }),
  z.object({ kind: z.literal('steps'), thresholds: z.array(discardThresholdSchema) }),
  z.object({ kind: z.literal('proportional'), ...proportionalDiscardSchema.shape }),
]);

export const startGroupSchema = z.object({
  fleetIds: z.array(uuidSchema),
  intervalMinutes: z.number().nonnegative(),
});

export const raceFleetExclusionSchema = z.object({
  raceId: uuidSchema,
  fleetId: uuidSchema,
});

/** Combined published page (#255). Name length is bounded here; the richer
 *  rules (uniqueness, no clash with a fleet name, chosen mode needs members)
 *  live in `lib/publishing-groups.ts` and are enforced by the editor. */
export const publishingGroupSchema = z.object({
  id: uuidSchema,
  name: z.string().max(PUBLISHING_GROUP_NAME_MAX_LENGTH),
  fleetMode: z.enum(['all', 'chosen']),
  fleetIds: z.array(uuidSchema),
  detail: z.enum(['standings', 'full']),
  // Publish the last N races' detail tables only. Optional on the wire;
  // absent = every race. Bounded loosely — the cap is a sanity check, not a
  // rule about series length.
  recentRaces: z.number().int().min(1).max(999).optional(),
  // Open the page's race tables from a fleet x race grid (#604). Optional on
  // the wire; absent = the plain long page.
  raceGrid: z.boolean().optional(),
  // Section the page by a subdivision axis's values instead of by fleet
  // (#390). Optional on the wire; absent = fleet sections. Axis ids are plain
  // strings like `subdivisionAxes[].id`, not ours.
  sectionAxisId: z.string().optional(),
});

/** Protest / redress time limit from the SIs. Minutes are bounded loosely —
 *  real SIs range from 30 minutes to a few hours; a day is the sanity cap. */
export const protestTimeLimitSchema = z.object({
  minutes: z.number().int().min(1).max(24 * 60),
  basis: z.enum(['race', 'day']),
});

/** rrs.org competitor-push settings remembered on the series. The event UUID
 *  is rrs.org's, not one of ours, but it is UUID-shaped all the same. */
/** The most codes a series' table holds: every changeable built-in and a
 *  generous number of its own. */
export const SERIES_SCORING_CODES_MAX = 64;
export const SERIES_CODE_DESCRIPTION_MAX_LENGTH = 300;

export const seriesScoringCodeSchema = z.object({
  code: z.string().max(6),
  description: z.string().max(SERIES_CODE_DESCRIPTION_MAX_LENGTH).optional(),
  kind: z.enum(['replace', 'add']),
  rule: z.discriminatedUnion('type', [
    z.object({ type: z.literal('placeAfter'), base: z.enum(['entries', 'startingArea', 'finishers']), plus: z.number() }),
    z.object({ type: z.literal('sameAs'), code: z.string().max(6) }),
    z.object({ type: z.literal('fixedPoints'), points: z.number() }),
    z.object({ type: z.literal('addPoints'), points: z.number() }),
    z.object({ type: z.literal('addPercent'), percent: z.number() }),
    z.object({ type: z.literal('reducePercent'), percent: z.number() }),
  ]),
  capAtDnf: z.boolean().optional(),
  discardable: z.boolean(),
  countsInFleetSize: z.boolean().optional(),
});

/** A series' scoring codes, checked as a table: well-formed codes, no two
 *  differing only by case, no change to a code decided per boat, and no
 *  "the same as" loop. */
export const seriesScoringCodesSchema = z
  .array(seriesScoringCodeSchema)
  .max(SERIES_SCORING_CODES_MAX)
  .superRefine((codes, ctx) => {
    for (const p of seriesCodeProblems(codes)) {
      ctx.addIssue({ code: 'custom', message: `${p.code}: ${p.message}` });
    }
  });

/** Custom fields: a series' own named text fields. */
export const customFieldsSchema = z
  .array(z.object({ id: z.string().min(1).max(64), label: z.string().max(CUSTOM_FIELD_LABEL_MAX_LENGTH) }))
  .max(50)
  .superRefine((fields, ctx) => {
    for (const message of customFieldsProblems(fields)) ctx.addIssue({ code: 'custom', message });
  });

/** A series' own results columns. */
export const resultsColumnsSchema = z
  .array(
    z.object({
      key: z.string().min(1).max(80),
      title: z.string().max((COLUMN_TITLE_MAX_LENGTH + 1) * COLUMN_TITLE_MAX_LINES).optional(),
      tables: z.array(z.enum(['standings', 'races', 'entries'])).optional(),
      hidden: z.boolean().optional(),
      showWhenEmpty: z.boolean().optional(),
      joinNames: z.boolean().optional(),
      inPrimary: z.boolean().optional(),
    }),
  )
  .max(200)
  .superRefine((columns, ctx) => {
    for (const message of resultsColumnsProblems(columns)) ctx.addIssue({ code: 'custom', message });
  });

export const rrsOrgPushConfigSchema = z.object({
  eventUuid: uuidSchema,
  divisionSource: z.enum(['none', 'fleet', 'axis']),
  divisionAxisId: z.string().optional(),
});

/** One conjunct of a prize's eligibility predicate (#240). Fleet ids are ours
 *  (UUID); axis ids are plain strings like `subdivisionAxes[].id`. A
 *  `not-awarded` clause naming a prize the list doesn't have, or one on a
 *  loop, is an allocation warning, not a rejection. */
export const prizeClauseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fleet'), fleetId: uuidSchema }),
  z.object({ kind: z.literal('axis'), axisId: z.string(), value: z.string() }),
  z.object({ kind: z.literal('rank'), max: z.number().int().positive() }),
  z.object({ kind: z.literal('gender'), value: z.enum(['M', 'F']) }),
  z.object({ kind: z.literal('nationality'), value: z.string() }),
  z.object({ kind: z.literal('club'), value: z.string() }),
  z.object({ kind: z.literal('boatClass'), value: z.string() }),
  // A prize id is series-local, not a UUID by contract; absent = any prize
  // listed above this one.
  z.object({
    kind: z.literal('not-awarded'),
    prizeId: z.string().optional(),
    places: z.number().int().positive().optional(),
  }),
]);

/** A prize (#240): bounds are structural only — allocation-level conditions
 *  (a clause referencing a deleted fleet, not enough eligible boats) are
 *  warnings in `lib/prizes.ts`, not rejections here. */
export const prizeSchema = z.object({
  id: z.string(),
  name: z.string().max(PRIZE_NAME_MAX_LENGTH),
  recipientCount: z.number().int().min(1).max(PRIZE_RECIPIENT_COUNT_MAX),
  clauses: z.array(prizeClauseSchema).max(PRIZE_CLAUSES_MAX),
});

export const seriesSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  venue: z.string(),
  startDate: isoDateSchema,
  endDate: isoDateSchema,
  venueLogoUrl: z.string(),
  eventLogoUrl: z.string(),
  venueUrl: z.string(),
  eventUrl: z.string(),
  sponsors: seriesSponsorsSchema.optional(),
  venuePosition: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).optional(),
  createdAt: epochMsSchema,
  lastSavedAt: epochMsSchema.nullable(),
  lastModifiedAt: epochMsSchema,
  scoringMode: z.enum(['scratch', 'handicap']),
  defaultStartSequence: z.array(startGroupSchema).optional(),
  discardThresholds: z.array(discardThresholdSchema),
  // A proportional allowance in place of the threshold list. Optional on the
  // wire so sparse creation and older clients round-trip cleanly.
  proportionalDiscard: proportionalDiscardSchema.optional(),
  // Races that count, in place of both. At least one: a series where no race
  // counts has no standings to rank.
  countBest: z.number().int().positive().optional(),
  dnfScoring: z.enum(['seriesEntries', 'startingArea']),
  // Low point or high point, and how high point scores. Optional on the wire:
  // absent is low point.
  pointsSystem: z.enum(['lowPoint', 'highPoint']).optional(),
  highPointFormula: z.enum(['boatsBeaten', 'chips3']).optional(),
  pointForComingToStart: z.boolean().optional(),
  excludeDncOnlyCompetitors: z.boolean().optional(),
  // Custom scoring codes. Optional on the wire; absent = the RRS codes.
  scoringCodes: seriesScoringCodesSchema.optional(),
  // Whole-series per-fleet race exclusions. Optional on the wire so sparse
  // creation and older clients round-trip cleanly.
  raceFleetExclusions: z.array(raceFleetExclusionSchema).optional(),
  // Free-form rather than a uuid: an id that no longer resolves is handled
  // by falling back to the host, not by rejecting the whole series save.
  ftpServerId: z.string().optional(),
  ftpHost: z.string(),
  ftpPath: z.string(),
  ftpPaths: z.record(z.string(), z.string()),
  ftpPagesExcluded: z.array(z.string()).optional(),
  // Which destination the Publish dialog opens in. Optional on the wire so
  // sparse creation and older clients round-trip cleanly.
  publishMode: z.enum(['sailscoring', 'ftp']).optional(),
  // FTP upload provenance for the "last uploaded · N edits since" indicator.
  ftpLastUploadedAt: epochMsSchema.optional(),
  ftpUploadedVersion: z.number().int().optional(),
  includeJsonExport: z.boolean(),
  publishRatingCalculations: z.boolean().optional(),
  showPerRaceRatingsInSummary: z.boolean().optional(),
  // Combined published pages (#255). Optional on the wire so sparse creation
  // and older clients round-trip cleanly.
  publishingGroups: z.array(publishingGroupSchema).optional(),
  publishIndividualFleetPages: z.boolean().optional(),
  // Published-page detail (#347): 'races' is the single-race-event
  // presentation. Optional on the wire; absent = 'full'.
  publishDetail: z.enum(['full', 'races']).optional(),
  // rrs.org competitor-push settings. Optional on the wire so sparse creation
  // and older clients round-trip cleanly.
  rrsOrgPush: rrsOrgPushConfigSchema.optional(),
  // Prize list (#240). Optional on the wire so sparse creation and older
  // clients round-trip cleanly.
  prizes: z.array(prizeSchema).optional(),
  // Explanatory notes on published pages (#511). Optional on the wire so
  // sparse creation and older clients round-trip cleanly. The length bound is
  // the one the editor enforces; the key is free-form because it is a page
  // name, which is whatever the scorer called the fleet.
  seriesNote: z.string().max(PAGE_NOTE_MAX_LENGTH).optional(),
  pageNotes: z
    .array(
      z.object({
        page: z.string().min(1).max(200),
        text: z.string().max(PAGE_NOTE_MAX_LENGTH),
        updatedAt: epochMsSchema,
      }),
    )
    .optional(),
  // Results lifecycle. Optional on the wire (absent = provisional). Status
  // changes normally go through the dedicated finalise/reopen endpoint —
  // a generic series PUT is rejected while the series is final anyway.
  resultsStatus: z.enum(['provisional', 'final']).optional(),
  finalisedAt: epochMsSchema.optional(),
  protestTimeLimit: protestTimeLimitSchema.optional(),
  // The standing race management team, and whether it is published. Officials
  // are named non-competitors, so absent `publishOfficials` means not
  // published — the safe reading for anything that predates the field.
  officials: z.array(raceOfficialSchema).max(OFFICIALS_MAX).optional(),
  publishOfficials: z.boolean().optional(),
  // Whether RaceSense track data appears on published per-race tables.
  // Opt-in like publishOfficials; absent means not published.
  publishTrackData: z.boolean().optional(),
  // The ORC scoring-option catalog, keyed by certificate field name (#602).
  // Shape only: the names are the certificates' own and are stored as given.
  orcScoringOptions: z
    .record(
      z.string().max(120),
      z.object({
        name: z.string().max(200),
        kind: z.enum(['tot', 'tod', 'pcs']),
        countryId: z.string().max(10).optional(),
      }),
    )
    .optional(),
  enabledCompetitorFields: z.array(competitorFieldKeySchema),
  multiPersonFields: z.array(z.enum(['primary', 'owner', 'helm', 'crewName'])).optional(),
  primaryPersonLabel: primaryPersonLabelSchema,
  // Independent subdivision axes, e.g. a "Division" and an "Age category"
  // axis. Each freeform label is bounded; empty is tolerated on the wire (the
  // read-side resolver falls back to the default) so we don't reject with a
  // brittle 400.
  subdivisionAxes: z.array(
    z.object({ id: z.string(), label: z.string().max(SUBDIVISION_LABEL_MAX_LENGTH) }),
  ),
  // Custom fields and the series' own results columns. Optional on the wire;
  // absent = none, and automatic columns.
  customFields: customFieldsSchema.optional(),
  resultsColumns: resultsColumnsSchema.optional(),
  // Series-list organisation (#154). Workspace-local; optional on the wire so
  // sparse new-series creation and older clients round-trip cleanly.
  categoryId: uuidSchema.nullable().optional(),
  archived: z.boolean().optional(),
  // Import provenance (workspace-local). Optional on the wire so sparse
  // creation and older clients round-trip cleanly.
  source: z.enum(['sailwave']).optional(),
  // Manual sort position. Server-managed: accepted on the wire so a
  // full-series round-trip validates, but the repository ignores the client
  // value (seeded on insert, preserved on update).
  displayOrder: z.number().int().nonnegative().optional(),
  version: versionSchema,
});

/** Body for POST /api/v1/series/:id/archive — the archive/unarchive toggle (#154). */
export const seriesArchiveInputSchema = z.object({
  archived: z.boolean(),
});

/**
 * Body for PATCH /api/v1/series/:id/publish-prefs — publish bookkeeping
 * Every field is optional: the dialog writes the one or two it just
 * learned, never the whole set.
 */
export const seriesPublishPrefsSchema = z
  .object({
    publishMode: z.enum(['sailscoring', 'ftp']).optional(),
    ftpServerId: uuidSchema.optional(),
    ftpHost: z.string().optional(),
    ftpPaths: z.record(z.string(), z.string()).optional(),
    ftpPagesExcluded: z.array(z.string()).optional(),
    ftpLastUploadedAt: z.number().int().optional(),
    ftpUploadedVersion: z.number().int().optional(),
  })
  .strict();

/**
 * Body for PATCH /api/v1/series/:id/notes — the explanatory notes carried by
 * published pages. Both fields optional: the dialog writes the one it just
 * edited, never both.
 */
export const seriesNotesSchema = z
  .object({
    seriesNote: z.string().max(PAGE_NOTE_MAX_LENGTH).optional(),
    pageNotes: z
      .array(
        z.object({
          page: z.string().min(1).max(200),
          text: z.string().max(PAGE_NOTE_MAX_LENGTH),
          updatedAt: epochMsSchema,
        }),
      )
      .optional(),
  })
  .strict();

/** Body for POST /api/v1/series/:id/results-status — mark the series' results
 *  final, or reopen them as provisional. */
export const seriesResultsStatusInputSchema = z.object({
  status: z.enum(['provisional', 'final']),
});

/** Body for POST /api/v1/series/reorder — rewrite the manual sort order. */
export const seriesReorderSchema = z.object({
  orderedIds: z.array(uuidSchema),
});

/** Body for POST /api/v1/series/:id/category — move a series between categories
 *  (#154). `null` clears the assignment back to the synthetic "Uncategorized". */
export const seriesCategoryInputSchema = z.object({
  categoryId: uuidSchema.nullable(),
});

/** Write-side schema. The id is optional — clients commonly generate UUIDs
 *  but the server may also generate one for new series. The optional
 *  `version` flows through from a prior GET; the API handler converts it
 *  into an If-Match-style CAS check at the repository layer. */
export const seriesInputSchema = seriesSchema.extend({
  id: uuidSchema.optional(),
});

// Drift guard: the parsed input must remain assignable to `Series` (minus the
// optional id), so `putSeries` can spread it without a field-by-field copy.
// A schema field that loosens away from `lib/types.ts` becomes a type error
// here instead of silent data loss on every settings save.
type SeriesInput = z.infer<typeof seriesInputSchema>;
type AssertAssignable<T extends U, U> = T;
type _SeriesInputMatchesSeries = AssertAssignable<SeriesInput, Omit<Series, 'id'> & { id?: string }>;

// ─── Type-fidelity guard ─────────────────────────────────────────────────────
// If the Zod schema drifts from the TS interface in `lib/types.ts`, one of
// these assignments will fail the typecheck. Both directions catch addition
// and removal of fields.
const _seriesFromZod: Series = undefined as unknown as z.infer<typeof seriesSchema>;
const _seriesFromTs: z.infer<typeof seriesSchema> = undefined as unknown as Series;
void _seriesFromZod;
void _seriesFromTs;

const _discardFromZod: DiscardThreshold = undefined as unknown as z.infer<typeof discardThresholdSchema>;
const _discardFromTs: z.infer<typeof discardThresholdSchema> = undefined as unknown as DiscardThreshold;
void _discardFromZod;
void _discardFromTs;

const _scoringCodeFromZod: SeriesScoringCode = undefined as unknown as z.infer<typeof seriesScoringCodeSchema>;
const _scoringCodeFromTs: z.infer<typeof seriesScoringCodeSchema> = undefined as unknown as SeriesScoringCode;
void _scoringCodeFromZod;
void _scoringCodeFromTs;

const _proportionalFromZod: ProportionalDiscard = undefined as unknown as z.infer<typeof proportionalDiscardSchema>;
const _proportionalFromTs: z.infer<typeof proportionalDiscardSchema> = undefined as unknown as ProportionalDiscard;
void _proportionalFromZod;
void _proportionalFromTs;

const _startGroupFromZod: StartGroup = undefined as unknown as z.infer<typeof startGroupSchema>;
const _startGroupFromTs: z.infer<typeof startGroupSchema> = undefined as unknown as StartGroup;
void _startGroupFromZod;
void _startGroupFromTs;

const _fieldKeyFromZod: CompetitorFieldKey = undefined as unknown as z.infer<typeof competitorFieldKeySchema>;
const _fieldKeyFromTs: z.infer<typeof competitorFieldKeySchema> = undefined as unknown as CompetitorFieldKey;
void _fieldKeyFromZod;
void _fieldKeyFromTs;

const _primaryFromZod: PrimaryPersonLabel = undefined as unknown as z.infer<typeof primaryPersonLabelSchema>;
const _primaryFromTs: z.infer<typeof primaryPersonLabelSchema> = undefined as unknown as PrimaryPersonLabel;
void _primaryFromZod;
void _primaryFromTs;

const _groupFromZod: PublishingGroup = undefined as unknown as z.infer<typeof publishingGroupSchema>;
const _groupFromTs: z.infer<typeof publishingGroupSchema> = undefined as unknown as PublishingGroup;
void _groupFromZod;
void _groupFromTs;

const _rrsPushFromZod: RrsOrgPushConfig = undefined as unknown as z.infer<typeof rrsOrgPushConfigSchema>;
const _rrsPushFromTs: z.infer<typeof rrsOrgPushConfigSchema> = undefined as unknown as RrsOrgPushConfig;
void _rrsPushFromZod;
void _rrsPushFromTs;

const _protestLimitFromZod: ProtestTimeLimit = undefined as unknown as z.infer<typeof protestTimeLimitSchema>;
const _protestLimitFromTs: z.infer<typeof protestTimeLimitSchema> = undefined as unknown as ProtestTimeLimit;
void _protestLimitFromZod;
void _protestLimitFromTs;
