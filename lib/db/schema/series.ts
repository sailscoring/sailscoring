import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  pgTable,
  text,
  timestamp,
  uuid,
  jsonb,
  boolean,
  integer,
  real,
  doublePrecision,
  index,
  uniqueIndex,
  primaryKey,
  check,
  customType,
} from 'drizzle-orm/pg-core';

/** Postgres `bytea` ↔ Node `Buffer` (Drizzle has no built-in bytea type). */
const bytea = customType<{ data: Buffer; default: false }>({
  dataType() {
    return 'bytea';
  },
});

import { organization } from './auth';
import type {
  CompetitorEntryOverride,
  SubSeriesDiscards,
  CompetitorFieldKey,
  CustomField,
  MultiPersonFieldKey,
  DiscardThreshold,
  ProportionalDiscard,
  SeriesScoringCode,
  NhcProfile,
  IrcCertRecord,
  OrcCertData,
  OrcScoringOptionCatalog,
  OrcCourseLeg,
  OrcProfile,
  FleetRatingVariant,
  RaceStartCourse,
  PrimaryPersonLabel,
  PublishingGroup,
  ProtestTimeLimit,
  ResultsColumn,
  RaceConditions,
  RaceDiscardPolicy,
  RaceFleetExclusion,
  FinishTrackData,
  FinishSubmissionStatus,
  SubmittedFinish,
  SubmittedStart,
  RaceOfficial,
  SeriesSponsor,
  RaceSenseLink,
  RaceFleetChange,
  RrsOrgPushConfig,
  PageNote,
  Prize,
  SeriesSource,
  StartGroup,
  SubdivisionAxis,
  PublicationSummary,
  LeftOutPage,
  PublicationCheck,
  PublishedSeriesPage,
} from '@/lib/types';
import type {
  AsPublishedFleetResults,
  AsPublishedRankingSource,
  AsPublishedRankingTable,
} from '@/lib/archive-kit/types';
import type { RankingConfig } from '@/lib/ranking';
import type { SeriesFile } from '@/lib/series-file';
import type { OverrideReason, SplitFleetConfig } from '@/lib/split-fleets';

/**
 * ADR-008 Phase 2 schema. Mirrors `lib/types.ts` 1:1.
 *
 * Conventions:
 * - UUID primary keys; client-supplied (matches Dexie + JSON file format).
 * - `workspace_id` references the Better Auth `organization.id`. Denormalised
 *   onto `series`, `fleets`, `competitors`, `races` so tenancy filters are a
 *   single indexed lookup; child rows of races (`race_starts`, `finishes`)
 *   reach the workspace via their parent and don't carry the column.
 *   App-level invariant: child saves copy `workspace_id` from the parent
 *   series.
 * - `version` + `updated_at` on every mutable row. Saves bump `version`;
 *   Phase 4 wires the 409 response.
 * - JSONB for arrays/objects we never query by content (start sequences,
 *   discard thresholds, redress arrays). `competitors.fleet_ids`
 *   uses a real `uuid[]` with a GIN index because we *do* filter by fleet.
 */

// Reusable mutable-row columns.
const versionCol = integer('version').notNull().default(1);
const updatedAtCol = timestamp('updated_at', { withTimezone: true })
  .notNull()
  .defaultNow();
// ADR-008 Phase 7: actor attribution. Nullable — pre-Phase-7 rows render
// as "unknown" until next write rather than backfilled. References
// `user.id` semantically; not a real FK, so deleting a user doesn't cascade
// or block (orphan rows just lose their attribution display).
const updatedByCol = text('updated_by');

/**
 * Scorer-defined series categories (#154). Per-workspace, scorer-editable
 * (add / rename / reorder / delete). Not seeded for the scorer's own season
 * structure — different orgs partition differently, so series sit in the
 * synthetic "Uncategorized" bucket (`series.category_id` NULL) until the scorer
 * creates categories. The one exception is onboarding: a brand-new workspace's
 * sample series are grouped under a seeded "Samples" category
 * (`lib/sample-series/seed.ts`).
 *
 * Deleting a category drops its members back to Uncategorized via the
 * `ON DELETE SET NULL` on `series.category_id` — no row rewrite, and
 * "Uncategorized" can't be deleted because it isn't a row.
 */
export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    displayOrder: integer('display_order').notNull(),
    // The category's public page is `/p/{ws}/-/{slug}`. Minted from the name
    // (`lib/category-slug.ts`) and re-derived on rename; the slugs it had
    // before are kept in `former_slugs` and redirect to the current one.
    slug: text('slug').notNull(),
    formerSlugs: text('former_slugs').array().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('categories_workspace_slug_uidx').on(
      table.workspaceId,
      table.slug,
    ),
    index('categories_workspace_order_idx').on(
      table.workspaceId,
      table.displayOrder,
    ),
    // Case-insensitive duplicate prevention is enforced at the validation
    // layer; this constraint is the exact-match backstop.
    uniqueIndex('categories_workspace_name_uidx').on(
      table.workspaceId,
      table.name,
    ),
  ],
);

export const series = pgTable(
  'series',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    venue: text('venue').notNull().default(''),
    // ISO date strings ("YYYY-MM-DD"); the engine reads them as text.
    startDate: text('start_date').notNull().default(''),
    endDate: text('end_date').notNull().default(''),
    venueLogoUrl: text('venue_logo_url').notNull().default(''),
    eventLogoUrl: text('event_logo_url').notNull().default(''),
    venueUrl: text('venue_url').notNull().default(''),
    eventUrl: text('event_url').notNull().default(''),
    // Sponsors and trophy donors named under the title of every published
    // page (Series.sponsors). A small, ordered list never queried by content.
    sponsors: jsonb('sponsors')
      .$type<SeriesSponsor[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // Where the racing is ({lat, lng}), for the magnetic variation of legs
    // with nothing to place them. Null until the scorer sets it.
    venuePosition: jsonb('venue_position').$type<{ lat: number; lng: number }>(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    // File-tracking fields. Carried for round-trip with the .sailscoring
    // file format and migration of local-first data.
    lastSavedAt: timestamp('last_saved_at', { withTimezone: true }),
    lastModifiedAt: timestamp('last_modified_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Scoring config.
    scoringMode: text('scoring_mode').notNull().default('scratch'),
    defaultStartSequence: jsonb('default_start_sequence').$type<StartGroup[]>(),
    discardThresholds: jsonb('discard_thresholds')
      .$type<DiscardThreshold[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // A proportional discard allowance, replacing the thresholds above when
    // set. Nullable rather than defaulted: absent is the common case and is
    // what selects the threshold-list mode.
    proportionalDiscard: jsonb('proportional_discard').$type<ProportionalDiscard>(),
    // The number of races that count, replacing both rules above when set.
    // Nullable for the same reason: absent selects one of the other modes.
    countBest: integer('count_best'),
    dnfScoring: text('dnf_scoring').notNull().default('seriesEntries'),
    // Low point or high point (Series.pointsSystem), and how high point
    // scores. Nullable: absent is low point, the common case.
    pointsSystem: text('points_system'),
    highPointFormula: text('high_point_formula'),
    pointForComingToStart: boolean('point_for_coming_to_start'),
    // The automatic all-DNC rule for the whole series; see
    // Series.excludeDncOnlyCompetitors.
    excludeDncOnlyCompetitors: boolean('exclude_dnc_only_competitors').notNull().default(false),
    // Custom scoring codes: the series' changes to the built-in RRS codes and
    // its own codes (Series.scoringCodes). JSONB like discard_thresholds —
    // read whole with the series, never queried by content.
    scoringCodes: jsonb('scoring_codes')
      .$type<SeriesScoringCode[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // Per-fleet race exclusions for the whole-series standings: {raceId,
    // fleetId} pairs, each striking one race from one fleet's scoring (a
    // single-boat heat). JSONB — sparse and never queried by content, like
    // discard_thresholds. Sub-series carry their own exclusions on the
    // sub_series_races join row.
    raceFleetExclusions: jsonb('race_fleet_exclusions')
      .$type<RaceFleetExclusion[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // Publishing. No FK on ftp_server_id: deleting a server must not touch
    // the series, and a dangling id simply falls back to the host match.
    ftpServerId: uuid('ftp_server_id'),
    ftpHost: text('ftp_host').notNull().default(''),
    ftpPath: text('ftp_path').notNull().default(''),
    ftpPaths: jsonb('ftp_paths')
      .$type<Record<string, string>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    // Null rather than an empty array: absent is the common case, and the
    // column is never queried by content.
    ftpPagesExcluded: jsonb('ftp_pages_excluded').$type<string[]>(),
    publishMode: text('publish_mode')
      .$type<'sailscoring' | 'ftp'>()
      .notNull()
      .default('sailscoring'),
    ftpLastUploadedAt: timestamp('ftp_last_uploaded_at', { withTimezone: true }),
    ftpUploadedVersion: integer('ftp_uploaded_version'),
    includeJsonExport: boolean('include_json_export').notNull().default(true),
    publishRatingCalculations: boolean('publish_rating_calculations')
      .notNull()
      .default(true),
    showPerRaceRatingsInSummary: boolean('show_per_race_ratings_in_summary')
      .notNull()
      .default(true),
    // Combined published pages (#255): several fleets rendered as sections of
    // one page. JSONB — a small, ordered config list never queried by
    // content, like subdivision_axes.
    publishingGroups: jsonb('publishing_groups')
      .$type<PublishingGroup[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // Whether fleets also publish standalone pages alongside the combined
    // pages (default true); inert while no combined page is configured.
    publishIndividualFleetPages: boolean('publish_individual_fleet_pages')
      .notNull()
      .default(true),
    // How much of each published page to render: 'full' (summary + race
    // tables) or 'races' (the race tables alone — a single-race event).
    publishDetail: text('publish_detail')
      .$type<'full' | 'races'>()
      .notNull()
      .default('full'),
    // rrs.org competitor-push settings remembered from the last push (event
    // UUID + division source). Nullable JSONB — absent until first pushed,
    // never queried by content.
    rrsOrgPush: jsonb('rrs_org_push').$type<RrsOrgPushConfig>(),
    // Prize list (#240): named awards, each an eligibility predicate plus a
    // recipient count, in display order. JSONB — a small, ordered config list
    // never queried by content, like publishing_groups.
    prizes: jsonb('prizes')
      .$type<Prize[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // Explanatory notes on published pages (#511): one carried by every page
    // of the publication, and one per page. Free text (with links) rather
    // than data — the series note is a plain column, the per-page ones a
    // small keyed list, never queried by content.
    seriesNote: text('series_note').notNull().default(''),
    pageNotes: jsonb('page_notes')
      .$type<PageNote[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // Results lifecycle: provisional until the scorer marks the series final
    // (an RRS 90.3(e)-grounded assertion that scores are settled). A final
    // series is read-only on the standard write surface — enforced alongside
    // `archived` in lib/api-handlers/series-access.ts — until reopened via the
    // dedicated results-status endpoint.
    resultsStatus: text('results_status')
      .$type<'provisional' | 'final'>()
      .notNull()
      .default('provisional'),
    finalisedAt: timestamp('finalised_at', { withTimezone: true }),
    // Protest / redress time limit from the SIs ({minutes, basis}). Nullable
    // JSONB — absent = not tracked; never queried by content.
    protestTimeLimit: jsonb('protest_time_limit').$type<ProtestTimeLimit>(),
    // The standing race management team for the event (#339), separate from
    // each race's own. JSONB — a small, ordered list never queried by content.
    officials: jsonb('officials')
      .$type<RaceOfficial[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // Whether that team is published. Officials are named non-competitors, so
    // publication is opt-in; false is the safe default for every existing row.
    publishOfficials: boolean('publish_officials').notNull().default(false),
    // Whether RaceSense track data appears on published per-race tables.
    // Opt-in like publishOfficials; false is the safe default everywhere.
    publishTrackData: boolean('publish_track_data').notNull().default(false),
    // What ORC calls each of its rating fields, from the certificates' own
    // catalog, keyed by field name (#602).
    orcScoringOptions: jsonb('orc_scoring_options').$type<OrcScoringOptionCatalog>(),
    // Split-fleet (qualifying/final) series config (PROTOTYPE — see
    // lib/split-fleets.ts). Nullable JSONB, never queried by content; present
    // iff the series is a split-fleet series. Exposed through the
    // split-fleets API, not the Series DTO.
    qfConfig: jsonb('qf_config').$type<SplitFleetConfig>(),
    // Display.
    enabledCompetitorFields: jsonb('enabled_competitor_fields')
      .$type<CompetitorFieldKey[]>()
      .notNull()
      .default(sql`'["boatName","club"]'::jsonb`),
    multiPersonFields: jsonb('multi_person_fields').$type<MultiPersonFieldKey[]>(),
    primaryPersonLabel: text('primary_person_label')
      .$type<PrimaryPersonLabel>()
      .notNull()
      .default('competitor'),
    // Independent subdivision/category axes, e.g. a "Division" and an
    // "Age category" axis. Each `Competitor.subdivisions` entry is keyed by an
    // axis id here. Labels are arbitrary text (length bounded at the Zod layer).
    subdivisionAxes: jsonb('subdivision_axes')
      .$type<SubdivisionAxis[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // Custom fields: the series' own named text fields (Series.customFields).
    // Each `Competitor.customFields` entry is keyed by a field id here.
    customFields: jsonb('custom_fields')
      .$type<CustomField[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // The series' own results columns (Series.resultsColumns). NULL is
    // automatic columns — distinct from any list, which is the whole layout.
    // Read whole with the series, never queried by content.
    resultsColumns: jsonb('results_columns').$type<ResultsColumn[]>(),
    // Series-list organisation (#154). Both are workspace-local: deliberately
    // excluded from the .sailscoring file format and public JSON export, and
    // reset by copySeries (a copy lands active and uncategorised in its target
    // workspace). `category_id` NULL is the synthetic "Uncategorized" bucket.
    categoryId: uuid('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    // Archive = read-only + collapsed out of the active list (#154). Subsumes
    // the horizon "lock" concept: archived series reject edits, and are the
    // only ones that may be deleted (deliberate archive-then-delete friction).
    archived: boolean('archived').notNull().default(false),
    // As-published archive regime (ADR-010, #283): the series' results were
    // ingested exactly as originally published (another engine scored them)
    // and are display-only — the standard write surface rejects every edit,
    // races/finishes stay empty, and `as_published_results` carries the
    // stored tables. Orthogonal to `archived` (a display state) and to
    // `source` (which engine published the results). Set only by the archive
    // ingest, never from the app.
    asPublished: boolean('as_published').notNull().default(false),
    // Content hash of the last-applied ingest document, for idempotent CI
    // re-runs: an unchanged document is a no-op. Null on full-fidelity series.
    asPublishedHash: text('as_published_hash'),
    // Import provenance. Workspace-local (like category_id): nullable, set to
    // 'sailwave' for series born of a Sailwave import so the settings page can
    // offer "Update from Sailwave file". NULL for .sailscoring opens and
    // hand-built series. No CHECK — the value space is the SeriesSource union,
    // bounded at the Zod layer; a future source needn't touch the schema.
    source: text('source').$type<SeriesSource>(),
    // Lineage: the series this one was created as a follow-on of, with
    // competitors and starting handicaps carried forward. Workspace-local
    // (like category_id): excluded from the .sailscoring file format and
    // public JSON export. Set once at creation, immutable thereafter (not in
    // the update column set). Non-cascading: deleting the predecessor leaves
    // the follow-on intact with its lineage cleared.
    previousSeriesId: uuid('previous_series_id').references(
      (): AnyPgColumn => series.id,
      { onDelete: 'set null' },
    ),
    // Manual sort position within the active list. Seeded on insert
    // (new series append to the end) and rewritten by drag-reorder.
    displayOrder: integer('display_order').notNull(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [
    index('series_workspace_idx').on(table.workspaceId),
    index('series_workspace_order_idx').on(table.workspaceId, table.displayOrder),
    check(
      'series_scoring_mode_chk',
      sql`${table.scoringMode} in ('scratch','handicap')`,
    ),
    check(
      'series_dnf_scoring_chk',
      sql`${table.dnfScoring} in ('seriesEntries','startingArea')`,
    ),
    check(
      'series_points_system_chk',
      sql`${table.pointsSystem} in ('lowPoint','highPoint')`,
    ),
    check(
      'series_high_point_formula_chk',
      sql`${table.highPointFormula} in ('boatsBeaten','chips3')`,
    ),
    check(
      'series_primary_person_label_chk',
      sql`${table.primaryPersonLabel} in ('competitor','entrant','helm','owner')`,
    ),
    check(
      'series_results_status_chk',
      sql`${table.resultsStatus} in ('provisional','final')`,
    ),
  ],
);

/**
 * Soft-delete tombstone for a deleted series ("Recover a deleted series").
 *
 * Deleting a series hard-deletes the live rows (as before) but first writes one
 * self-contained tombstone here: a whole-series `.sailscoring` snapshot
 * (including the embedded revision history) zstd-compressed into `snapshot_gz`.
 * Recovery decodes the blob and re-inserts the series — under its **original**
 * `series_id` — via the same file-replay path an import uses. A daily cron
 * purges tombstones past the retention window; permanent delete-from-Trash drops
 * the row immediately.
 *
 * Deliberately keeps all cost off the hot query path: the active series list is
 * untouched (no `deleted_at IS NULL` filter to forget), there are no lingering
 * child rows, and a deleted series no longer squats its name.
 *
 * `series_id` is the original id but is *not* a foreign key — the series row it
 * named is gone. `deleted_by` references `user.id` semantically only, like the
 * other actor-attribution columns.
 */
export const deletedSeries = pgTable(
  'deleted_series',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    seriesId: uuid('series_id').notNull(),
    name: text('name').notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedBy: text('deleted_by'),
    // Whether the series had a live publication when deleted — the published
    // page is left orphaned, so the Trash view surfaces this as a note.
    hadPublication: boolean('had_publication').notNull().default(false),
    // Whole-series `.sailscoring` snapshot (incl. revision history), zstd.
    snapshotGz: bytea('snapshot_gz').notNull(),
  },
  (table) => [
    // Trash view: newest-first within a workspace.
    index('deleted_series_workspace_idx').on(
      table.workspaceId,
      table.deletedAt.desc(),
    ),
    // Retention sweep scans by age across all workspaces.
    index('deleted_series_purge_idx').on(table.deletedAt),
  ],
);

export const fleets = pgTable(
  'fleets',
  {
    id: uuid('id').primaryKey(),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => series.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    displayOrder: integer('display_order').notNull(),
    scoringSystem: text('scoring_system').notNull(),
    ratingLabel: text('rating_label'),
    echoAlpha: real('echo_alpha'),
    nhcProfile: jsonb('nhc_profile').$type<NhcProfile>(),
    orcProfile: jsonb('orc_profile').$type<OrcProfile>(),
    // The fleet's non-standard certificate choice for rating lists; see
    // Fleet.ratingVariant.
    ratingVariant: text('rating_variant').$type<FleetRatingVariant>(),
    splitRoundId: uuid('split_round_id'),
    color: text('color'),
    // The CSV grouping values that have fed this fleet through the competitor
    // importer. Read on a repeat import to rejoin the fleet whatever it has
    // since been renamed to; see Fleet.importGroups.
    importGroups: jsonb('import_groups').$type<string[]>(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [
    index('fleets_series_order_idx').on(table.seriesId, table.displayOrder),
    index('fleets_workspace_idx').on(table.workspaceId),
    check(
      'fleets_scoring_system_chk',
      sql`${table.scoringSystem} in ('scratch','irc','py','nhc','echo','vprs','orc','tcf','ytc')`,
    ),
  ],
);

export const competitors = pgTable(
  'competitors',
  {
    id: uuid('id').primaryKey(),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => series.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    fleetIds: uuid('fleet_ids').array().notNull(),
    sailNumber: text('sail_number').notNull(),
    bowNumber: text('bow_number'),
    // Other sail numbers this boat may show. Lookup keys for finish entry
    // only — the boat is identified and published under `sail_number`.
    alternativeSailNumbers: jsonb('alternative_sail_numbers').$type<string[]>(),
    // Split-fleet boat assignments at supplied-boat events: fleet id → the
    // boat drawn for this entry in that fleet. Wins over `sail_number` in the
    // races that fleet sails.
    fleetSailNumbers: jsonb('fleet_sail_numbers').$type<Record<string, string>>(),
    // Split-fleet championships: the OA's registration number and seeding
    // rank (docs/design/split-fleets.md). Sparse; both nullable.
    entryNumber: text('entry_number'),
    tallyNumber: text('tally_number'),
    seed: integer('seed'),
    // The qualifying fleet the seeding committee assigned the boat to, in
    // their own spelling — the assignment itself, where `seed` is the order
    // to deal from. Read when Round 1 is assigned from the imported column.
    initialFleet: text('initial_fleet'),
    // World Sailing Sailor ID of the primary sailor — the join key for an OA's
    // seed ranking, and a profile link in published results.
    worldSailingId: text('world_sailing_id'),
    boatName: text('boat_name'),
    boatClass: text('boat_class'),
    names: jsonb('names').$type<string[]>().notNull(),
    owners: jsonb('owners').$type<string[]>(),
    helms: jsonb('helms').$type<string[]>(),
    crewNames: jsonb('crew_names').$type<string[]>(),
    // The clubs an entry is affiliated to, in the order its entry list writes
    // them (the standard OA sheet's "Club" then "Other Club"). Not null: an
    // entry with no club stated stores the empty list.
    clubs: jsonb('clubs').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    nationality: text('nationality'),
    gender: text('gender').notNull().default(''),
    age: integer('age'),
    // Per-axis subdivision values, keyed by Series.subdivisionAxes[].id.
    // Nullable/sparse: absent for competitors with no axis values.
    subdivisions: jsonb('subdivisions').$type<Record<string, string>>(),
    // Custom field values, keyed by Series.customFields[].id. Nullable/sparse
    // like subdivisions.
    customFields: jsonb('custom_fields').$type<Record<string, string>>(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    ircTcc: real('irc_tcc'),
    vprsTcc: real('vprs_tcc'),
    fixedTcf: real('fixed_tcf'),
    pyNumber: real('py_number'),
    ytcNumber: real('ytc_number'),
    nhcStartingTcf: real('nhc_starting_tcf'),
    echoStartingTcf: real('echo_starting_tcf'),
    // The boat's ORC certificate, verbatim as imported (see OrcCertData).
    orcCert: jsonb('orc_cert').$type<OrcCertData>(),
    // Where an applied IRC rating came from (#615). Advisory: scoring reads
    // `ircTcc`, never this.
    ircCert: jsonb('irc_cert').$type<IrcCertRecord>(),
    // The secondary IRC certificate a race may be declared on, and its
    // record. Null when the boat holds one certificate.
    ircSecondaryTcc: real('irc_secondary_tcc'),
    ircSecondaryCert: jsonb('irc_secondary_cert').$type<IrcCertRecord>(),
    // On the list but not an entrant: scored nowhere and counted toward no
    // entry total (Sailwave's per-competitor Exclude flag). See
    // Competitor.excluded.
    excluded: boolean('excluded').notNull().default(false),
    // Cross-series competitor-identity link (#212). Workspace-local: the row a
    // sailor's identity collapses onto across series. Nullable; written only by
    // the reconcile pass — batch (CLI) or the lazy after-write hook (#222) —
    // never the standard competitor CRUD writes themselves (so an in-app edit
    // preserves it — it's absent from competitorUpdateColumns; the lazy pass
    // only fills NULLs afterwards). Excluded from the .sailscoring file format
    // and public JSON export by virtue of not being on the `Competitor` domain
    // type at all. `set null` on identity delete leaves the event data intact.
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [
    index('competitors_series_idx').on(table.seriesId),
    index('competitors_workspace_idx').on(table.workspaceId),
    index('competitors_fleet_gin').using('gin', table.fleetIds),
    check(
      'competitors_gender_chk',
      sql`${table.gender} in ('M','F','')`,
    ),
  ],
);

/**
 * Cross-series competitor identity (#212) — the workspace-scoped recurring
 * competitor that per-series `competitors` rows collapse onto. For the IODAI
 * career-arc use case the recurring identity is a *person* (single-handed
 * dinghy class), but the fields mirror the polymorphism a competitor row
 * already carries so a boat-centric campaign reads correctly too. The
 * denormalised fields are a stable display snapshot, not the source of truth —
 * a sailor's name in a given event is still the competitor row's. `label` is
 * what the reconcile UI and the career-arc page show; it seeds from the
 * first-linked competitor and is editable. Workspace-local throughout.
 *
 * Deliberately no `birth_year` column: implied birth year (race-year − age) is
 * a *transient reconciliation input*, recomputed from the linked rows when the
 * reconcile pass runs, never persisted and never published.
 */
export const competitorIdentities = pgTable(
  'competitor_identities',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    // Vanity slug — the public URL handle and the iodai-archive manifest key
    // (#217/#218). Minted once from the label + a random suffix, persisted, and
    // never recomputed on rename, so it's stable. Nullable only to allow a
    // backfill window; the reconcile pass stamps it on create and fills any
    // gaps. Unique per workspace (partial index, below).
    slug: text('slug'),
    sailNumber: text('sail_number').notNull().default(''),
    boatName: text('boat_name'),
    club: text('club'),
    nationality: text('nationality'),
    // Jurisdiction (ADR-010, #283): who owns this identity. 'app' — created
    // by the in-app reconcile pass/UI; freely editable there. 'archive' —
    // created by an archive ingest (manifest-pinned or ingest auto-pass);
    // git is the authority, so the UI never renames/splits/dissolves it, and
    // any merge involving one keeps it as the survivor.
    managedBy: text('managed_by').notNull().default('app'),
    // "Looks right" stamp from the reconcile review queue (#221): a long-arc
    // identity a human has looked at and confirmed stops being flagged. Any
    // later merge/split clears it implicitly (the arc changed under the
    // review), handled in the repository ops.
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [
    index('competitor_identities_workspace_idx').on(table.workspaceId),
    uniqueIndex('competitor_identities_workspace_slug_uidx')
      .on(table.workspaceId, table.slug)
      .where(sql`${table.slug} is not null`),
    check(
      'competitor_identities_managed_by_chk',
      sql`${table.managedBy} in ('app','archive')`,
    ),
  ],
);

/**
 * Person-level identity membership (#316): which cross-series identities
 * claim a competitor row. Replaces the old single `competitors.identity_id`
 * FK — a row with a multi-person primary ("J. & M. Murphy") is claimed by
 * each co-owner's identity, so the co-owned event appears on both career
 * arcs. A link is plain membership: no slot/index column, because `names`
 * order is editable and the reconcile pass re-derives who-matches-what.
 * Cascades both ways: deleting a competitor or an identity retires its links.
 *
 * `role` says which slot of the row the person came out of (#348): 'primary'
 * for `names` (the entrant/helm/owner, per the series' primary label), 'crew'
 * for `crew_names`. Two sailors on one boat share a placement but not a role,
 * and the distinction has to be recorded rather than re-derived: a renamed
 * identity no longer matches the name it was linked from, and the ranking
 * ladder credits only the primary slot. Not part of the key — a person is
 * never both helm and crew of the same boat in the same series.
 */
export const competitorIdentityLinks = pgTable(
  'competitor_identity_links',
  {
    competitorId: uuid('competitor_id')
      .notNull()
      .references(() => competitors.id, { onDelete: 'cascade' }),
    identityId: uuid('identity_id')
      .notNull()
      .references((): AnyPgColumn => competitorIdentities.id, { onDelete: 'cascade' }),
    // Which slot of the row this person came out of — see the table note.
    // Defaulted so every pre-#348 link reads as what it was: a primary.
    role: text('role').notNull().default('primary'),
    // Denormalised like the parent tables so tenancy filters are one lookup.
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.competitorId, table.identityId] }),
    index('competitor_identity_links_identity_idx').on(table.identityId),
    index('competitor_identity_links_workspace_idx').on(table.workspaceId),
    check(
      'competitor_identity_links_role_chk',
      sql`${table.role} in ('primary','crew')`,
    ),
  ],
);

/**
 * "Confirmed different" pairs from the reconcile review queue (#221). The
 * matcher's weak name-only edges surface as merge suggestions; dismissing one
 * records the pair here so it never re-surfaces — the human's judgement
 * persists across passes, mirroring how a split sticks via the conflict rule.
 * The pair is stored ordered (`identity_a_id < identity_b_id`) so each pair
 * has one canonical row. FKs cascade: merging or deleting either identity
 * retires the distinction with it.
 */
export const competitorIdentityDistinctions = pgTable(
  'competitor_identity_distinctions',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    identityAId: uuid('identity_a_id')
      .notNull()
      .references(() => competitorIdentities.id, { onDelete: 'cascade' }),
    identityBId: uuid('identity_b_id')
      .notNull()
      .references(() => competitorIdentities.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [
    index('competitor_identity_distinctions_workspace_idx').on(
      table.workspaceId,
    ),
    uniqueIndex('competitor_identity_distinctions_pair_uidx').on(
      table.identityAId,
      table.identityBId,
    ),
  ],
);

/**
 * Workspace cross-series rankings (#209) — the season ladder. Each row is a
 * saved bucketed best-N configuration (see `lib/ranking.ts`); the standings
 * are computed on demand from the referenced series' results, grouped by
 * competitor identity — nothing scored is stored here. Workspace-local like
 * identities: excluded from the `.sailscoring` file format and public JSON
 * export. `published_at` is the per-ranking public toggle: null = private,
 * set = the ladder renders at `/p/{ws}/ranking/{slug}` over the config's
 * *published* series only.
 */
export const rankings = pgTable(
  'rankings',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    // Vanity slug for the public URL, minted from the name on create and
    // never recomputed on rename (same convention as competitor slugs).
    slug: text('slug'),
    config: jsonb('config').notNull().$type<RankingConfig>(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    displayOrder: integer('display_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [
    index('rankings_workspace_idx').on(table.workspaceId),
    uniqueIndex('rankings_workspace_slug_uidx')
      .on(table.workspaceId, table.slug)
      .where(sql`${table.slug} is not null`),
  ],
);

/**
 * Stored results for as-published series (ADR-010, #283): one row per
 * (series, fleet), carrying that fleet's published table verbatim-but-
 * structured (see `lib/archive-kit/types.ts`). Written only by the archive
 * ingest; read by the public renderer and — for the structured ranks — the
 * career-arc and ranking paths. Races/finishes stay empty for these series;
 * this table is their results.
 */
export const asPublishedResults = pgTable(
  'as_published_results',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => series.id, { onDelete: 'cascade' }),
    fleetId: uuid('fleet_id')
      .notNull()
      .references(() => fleets.id, { onDelete: 'cascade' }),
    results: jsonb('results').notNull().$type<AsPublishedFleetResults>(),
    /** This table renders but feeds nothing (#363): a second presentation of
     *  competitors a structural table already accounts for — one result the
     *  club published twice, overall and split by division. Denormalised from
     *  the ingest document rather than derived, because the placement reader
     *  is a hot path and the ingest rewrites every row of a series anyway. */
    displayOnly: boolean('display_only').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [
    index('as_published_results_workspace_idx').on(table.workspaceId),
    index('as_published_results_series_idx').on(table.seriesId),
    uniqueIndex('as_published_results_series_fleet_uidx').on(
      table.seriesId,
      table.fleetId,
    ),
  ],
);

/**
 * As-published season rankings (#309) — the ranking half of the ADR-010
 * regime. Each row is one season × fleet ranking stored exactly as the
 * association published it: display strings everywhere, the structured rank
 * the career arc reads, and identity manifest slugs inside the table (the
 * app maps slug → deterministic identity id; it never matches names).
 * Written only by the archive ingest; read-only in the app.
 */
export const asPublishedRankings = pgTable(
  'as_published_rankings',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    // Pinned public slug under /p/{ws}/ranking/ — shared namespace with
    // computed rankings; uniqueness across both is enforced at ingest.
    slug: text('slug').notNull(),
    season: integer('season').notNull(),
    // "Junior" / "Senior"; null for combined (pre-2008) rankings.
    fleetLabel: text('fleet_label'),
    ruleNote: text('rule_note'),
    source: jsonb('source').$type<AsPublishedRankingSource>(),
    table: jsonb('table').notNull().$type<AsPublishedRankingTable>(),
    // The "of M" for career-arc entries: the sheet's own count of ranked
    // rows, computed at ingest.
    rankedCount: integer('ranked_count').notNull(),
    // Content hash of the last-applied ingest document (idempotent CI).
    hash: text('hash').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [
    index('as_published_rankings_workspace_idx').on(table.workspaceId),
    uniqueIndex('as_published_rankings_workspace_slug_uidx').on(
      table.workspaceId,
      table.slug,
    ),
  ],
);

export const subSeries = pgTable(
  'sub_series',
  {
    id: uuid('id').primaryKey(),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => series.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    displayOrder: integer('display_order').notNull(),
    // The fleets this sub-series scores. Null (the common case) means all the
    // series' fleets; a non-null list scopes it to those fleets only.
    fleetIds: uuid('fleet_ids').array(),
    // Where the progressive-handicap chain seeds from when this sub-series is
    // scored: 'base' (class / series-start numbers) or 'continue' (the end-of-
    // chain handicaps of `continueFromSubSeriesId`). See the handicap-scoring
    // design doc, "Shared progressive chain across overlapping series".
    startingHandicapSource: text('starting_handicap_source')
      .notNull()
      .default('base'),
    continueFromSubSeriesId: uuid('continue_from_sub_series_id').references(
      (): AnyPgColumn => subSeries.id,
      { onDelete: 'set null' },
    ),
    // When true, drop competitors that are all-DNC across this sub-series (and
    // from the entry count its DNC penalty is based on) — rank only the boats
    // that took part. Default false: score them, like a plain series.
    excludeDncOnlyCompetitors: boolean('exclude_dnc_only_competitors')
      .notNull()
      .default(false),
    // Per-boat entry pins for this sub-series alone: {competitorId, status}
    // pairs, 'included' or 'excluded' (see CompetitorEntryOverride). JSONB,
    // sparse and never queried by content, like race_fleet_exclusions.
    competitorOverrides: jsonb('competitor_overrides').$type<CompetitorEntryOverride[]>(),
    // The sub-series' own discard rule (SubSeriesDiscards). Null means the
    // series' rule. JSONB: one tagged value, validated at the API boundary.
    discards: jsonb('discards').$type<SubSeriesDiscards>(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [
    index('sub_series_series_idx').on(table.seriesId),
    index('sub_series_workspace_idx').on(table.workspaceId),
  ],
);

export const races = pgTable(
  'races',
  {
    id: uuid('id').primaryKey(),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => series.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    raceNumber: integer('race_number').notNull(),
    name: text('name'),
    date: text('date').notNull().default(''),
    // Manual last-finisher time ("HH:MM:SS") for races with untimed finishes;
    // ignored whenever any finish row carries a finishTime.
    // 'clock' (or null) for times of day, 'elapsed' for a stopwatch sheet.
    finishRecording: text('finish_recording'),
    lastFinisherTime: text('last_finisher_time'),
    // Per-race scoring options. Null discardPolicy = 'normal'; null
    // pointsMultiplier = counts once.
    discardPolicy: text('discard_policy').$type<RaceDiscardPolicy>(),
    pointsMultiplier: doublePrecision('points_multiplier'),
    // What the race was sailed in, and who ran it (#338/#339). JSONB per the
    // convention above: small, sparse, never queried by content. Null on both
    // = nothing recorded, which is the common case.
    conditions: jsonb('conditions').$type<RaceConditions>(),
    officials: jsonb('officials').$type<RaceOfficial[]>(),
    // The RaceSense races imported into this one, so the next import of the
    // same regatta matches them back. JSONB, sparse, never queried by content.
    raceSenseLinks: jsonb('racesense_links').$type<RaceSenseLink[]>(),
    // The boats whose fleets in this race differ from their series fleets.
    // JSONB, sparse, never queried by content; null = no changes.
    fleetChanges: jsonb('fleet_changes').$type<RaceFleetChange[]>(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [
    uniqueIndex('races_series_number_uidx').on(table.seriesId, table.raceNumber),
    index('races_workspace_idx').on(table.workspaceId),
  ],
);

/**
 * Split-fleet assignment rounds (PROTOTYPE — see lib/split-fleets.ts and
 * docs/design/split-fleets.md). One row per assignment event
 * (seeding, daily reassignment, the final split, medal selection); the
 * round's fleets are ordinary `fleets` rows referenced by id in SI/tier
 * order. Computed-then-frozen: the stored assignment is authoritative and
 * never recomputed.
 */
export const splitRounds = pgTable(
  'split_rounds',
  {
    id: uuid('id').primaryKey(),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => series.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    stage: text('stage').$type<'qualifying' | 'final' | 'medal' | 'repechage'>().notNull(),
    fromStageRace: integer('from_stage_race').notNull(),
    // The round's fleets in SI order (qualifying) / tier order (final).
    // Small ordered list, never queried by content.
    fleetIds: uuid('fleet_ids').array().notNull(),
    method: text('method').notNull(),
    basis: jsonb('basis').$type<{ throughStageRace: number; capturedAt: number }>(),
    // Manual placements layered over the computed assignment
    // (competitorId → fleetId); never queried by content.
    overrides: jsonb('overrides').$type<Record<string, string>>(),
    // Why a hand-placed boat was placed, where it was not plain redress
    // (competitorId → 'repechage' | 'cut-ranking' | 'redress'). Sparse.
    overrideReasons: jsonb('override_reasons').$type<Record<string, OverrideReason>>(),
    // When the round's assignment lists were last published.
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [index('split_rounds_series_idx').on(table.seriesId)],
);

/**
 * Sub-series ↔ race membership (many-to-many): a sub-series is a named
 * selection of races, and a race may belong to several sub-series. Replaces the
 * old single `races.sub_series_id` partition FK.
 */
export const subSeriesRaces = pgTable(
  'sub_series_races',
  {
    subSeriesId: uuid('sub_series_id')
      .notNull()
      .references(() => subSeries.id, { onDelete: 'cascade' }),
    raceId: uuid('race_id')
      .notNull()
      .references(() => races.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    // Fleets for which this race doesn't count *in this sub-series* — a heat
    // struck for one fleet only. Empty (the common case) means it counts for
    // every scored fleet. The exclusion is a property of membership, so it
    // lives on the join row.
    excludedFleetIds: uuid('excluded_fleet_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
  },
  (table) => [
    primaryKey({ columns: [table.subSeriesId, table.raceId] }),
    index('sub_series_races_race_idx').on(table.raceId),
    index('sub_series_races_workspace_idx').on(table.workspaceId),
  ],
);

export const raceStarts = pgTable(
  'race_starts',
  {
    id: uuid('id').primaryKey(),
    raceId: uuid('race_id')
      .notNull()
      .references(() => races.id, { onDelete: 'cascade' }),
    fleetIds: uuid('fleet_ids').array().notNull(),
    // Nullable: a membership-only start declares fleets with no gun time.
    startTime: text('start_time'),
    // Split-fleet series: the stage race this start's fleets are sailing and
    // the companion-race offset (see RaceStart in lib/types.ts). All null on
    // standard series.
    stage: text('stage').$type<'qualifying' | 'final' | 'medal' | 'repechage'>(),
    stageRaceNumber: integer('stage_race_number'),
    firstPlaceOffset: integer('first_place_offset'),
    distanceNm: real('distance_nm'),
    orcScoringWind: real('orc_scoring_wind'),
    courseLegs: jsonb('course_legs').$type<OrcCourseLeg[]>(),
    // The course those legs came from (see RaceStartCourse). Null on a start
    // whose legs were typed by hand.
    course: jsonb('course').$type<RaceStartCourse>(),
    orcOption: text('orc_option'),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [index('race_starts_race_idx').on(table.raceId)],
);

export const raceRatingOverrides = pgTable(
  'race_rating_overrides',
  {
    id: uuid('id').primaryKey(),
    raceId: uuid('race_id')
      .notNull()
      .references(() => races.id, { onDelete: 'cascade' }),
    competitorId: uuid('competitor_id')
      .notNull()
      .references(() => competitors.id, { onDelete: 'cascade' }),
    field: text('field').notNull(),
    value: real('value').notNull(),
    // 'secondary': the race scores on the boat's secondary IRC certificate,
    // read at scoring time; `value` is the number it last resolved to. Null
    // for a typed rating.
    certificate: text('certificate').$type<'secondary'>(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [
    index('race_rating_overrides_race_idx').on(table.raceId),
    uniqueIndex('race_rating_overrides_race_comp_field_idx').on(
      table.raceId,
      table.competitorId,
      table.field,
    ),
    check(
      'race_rating_overrides_field_chk',
      sql`${table.field} in ('ircTcc','pyNumber','vprsTcc','fixedTcf','ytcNumber')`,
    ),
  ],
);

export const finishes = pgTable(
  'finishes',
  {
    id: uuid('id').primaryKey(),
    raceId: uuid('race_id')
      .notNull()
      .references(() => races.id, { onDelete: 'cascade' }),
    competitorId: uuid('competitor_id').references(() => competitors.id, {
      onDelete: 'cascade',
    }),
    unknownSailNumber: text('unknown_sail_number'),
    // How the row was identified when it was not by the registered sail
    // number — 'bow' or 'alternative' — and the text that matched. Both
    // nullable; absent for the common sail-entry path. `matched_on_bow_number`
    // was the boolean these replaced; the migration folds true into 'bow'.
    matchedOn: text('matched_on'),
    enteredSailNumber: text('entered_sail_number'),
    sortOrder: integer('sort_order'),
    // Tied with the immediately-prior row at the same display position.
    // Engine averages ranks per RRS A8.1; display sortOrder stays distinct.
    tiedWithPrevious: boolean('tied_with_previous').notNull().default(false),
    finishTime: text('finish_time'),
    // Elapsed time in seconds, fractional part kept, when that is what was
    // recorded. Real rather than integer: RaceSense measures to milliseconds.
    elapsedSecs: real('elapsed_secs'),
    // Laps of the course sailed, when the fleet sailed different numbers.
    // Null means the full course.
    laps: integer('laps'),
    // How the boat sailed the race (RaceSense import): distance sailed,
    // speeds, distance to line. Display-only, never queried by content.
    // Nullable — absent for hand-entered rows.
    trackData: jsonb('track_data').$type<FinishTrackData>(),
    resultCode: text('result_code'),
    startPresent: boolean('start_present'),
    penaltyCode: text('penalty_code'),
    penaltyOverride: real('penalty_override'),
    // Per-fleet DPI (or points SCP) points (fleetId → added points) for multi-fleet boats.
    penaltyOverrideByFleet: jsonb('penalty_override_by_fleet').$type<Record<string, number>>(),
    // SCP only: penalty_override is stated points (RRS 44.3(c)), not a %.
    penaltyInPoints: boolean('penalty_in_points').notNull().default(false),
    penaltyLabel: text('penalty_label'),
    redressMethod: text('redress_method'),
    redressExcludeRaceIds: jsonb('redress_exclude_race_ids').$type<string[]>(),
    redressIncludeRaceIds: jsonb('redress_include_race_ids').$type<string[]>(),
    redressIncludeAllLater: boolean('redress_include_all_later')
      .notNull()
      .default(false),
    redressPoints: real('redress_points'),
    // Per-fleet stated redress points (fleetId → points) for multi-fleet boats.
    redressPointsByFleet: jsonb('redress_points_by_fleet').$type<Record<string, number>>(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [
    index('finishes_race_idx').on(table.raceId),
    index('finishes_competitor_idx').on(table.competitorId),
  ],
);

/**
 * ADR-008 Phase 9/10 — published results state, the in-app path that replaces
 * bilge (issue #153). A published page is identified by `(workspace_id, slug)`
 * and lives at `/p/{workspaceSlug}/{slug}/...`. There is no
 * `version`/optimistic-concurrency column — publish is the only writer and
 * last publish wins.
 *
 * The row is **decoupled from the series lifecycle**: `series_id` is nullable
 * with `ON DELETE SET NULL`, so deleting a series *orphans* its published page
 * (the page stays live and listed) rather than removing it. The partial
 * `unique(series_id)` keeps one live publication per series. This is what lets
 * the workspace "Published" management page (#164) manage orphans with no
 * schema change. `pages` stores one entry per fleet's stored HTML blob, keyed
 * to mirror the public URL path so the static read path (#162) is config-only.
 *
 * A slug is a *shared namespace*, not exclusive to one series: several series
 * may publish into the same `(workspace_id, slug)` and the read path unions
 * their `pages`, so e.g. "Lambay Races Cruisers" and "Lambay Races One Designs"
 * both land under `/p/{ws}/2026-lambay-races`. Hence `(workspace_id, slug)` is a
 * plain (non-unique) lookup index, not a unique constraint; the publish handler
 * keeps each contributor's fleet sub-paths from colliding within a slug.
 */
export const publishedSeries = pgTable(
  'published_series',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    seriesId: uuid('series_id').references(() => series.id, {
      onDelete: 'set null',
    }),
    slug: text('slug').notNull(),
    pages: jsonb('pages').$type<PublishedSeriesPage[]>().notNull(),
    // The publication's public data file (ADR-012): the sanitized series
    // export published beside the pages as `{dataSubPath}` under the slug —
    // a `.sailscoring.json` name, so it reads as open data, not the private
    // working file. Null when the series opts out (`includeJsonExport`) or
    // builds no export (split-fleet championships). The sub-path is frozen
    // at first assignment like page sub-paths; the blob is content-addressed
    // and superseded on re-publish like page blobs.
    dataSubPath: text('data_sub_path'),
    dataBlobUrl: text('data_blob_url'),
    contentHash: text('content_hash').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    publishedVersion: integer('published_version').notNull(),
    // What the publication holds, counted at publish time (races, boats,
    // fleets, race dates) — what the public indexes show. Null on a row
    // published before the column existed, until it is re-published or
    // backfilled.
    summary: jsonb('summary').$type<PublicationSummary>(),
    // Whether the publication's published results API resources (ADR-015)
    // have been written, so the public indexes link them only once they
    // exist. False on a row published before the API, until it is
    // re-published or backfilled.
    apiView: boolean('api_view').notNull().default(false),
    // The pages the scorer left out of the last publish, by name: built by
    // the series, not live, and unticked. What tells a page left out on
    // purpose from one added since. Null on a row published before the column
    // existed, until it is next published.
    leftOut: jsonb('left_out').$type<LeftOutPage[]>(),
    // What the last check of the pages against the series found, with the
    // series version and the content hash it is for, so that a page load
    // needn't build every page to say whether there is something new to
    // publish. Null until checked, and again whenever the publication
    // changes.
    checked: jsonb('checked').$type<PublicationCheck>(),
  },
  (table) => [
    // Non-unique: a slug is a shared namespace (several series can publish into
    // the same `(workspace, slug)`); this index serves the read-path lookup.
    index('published_series_workspace_slug_idx').on(
      table.workspaceId,
      table.slug,
    ),
    uniqueIndex('published_series_series_uidx')
      .on(table.seriesId)
      .where(sql`${table.seriesId} is not null`),
  ],
);

/**
 * Where each competitor of a publication placed, as published: the series'
 * whole-series standings and the competitor fields the public ranking ladder,
 * competitor timelines and competitor index show, captured when the series is
 * published. Those pages read these rows rather than scoring the live series,
 * so they show what the scorer published and change only when something is
 * published (or an identity changes) — never with an edit in between.
 *
 * One row per competitor per fleet standings they appear in. The rows follow
 * the pages a fleet at a time: a publish replaces the fleets whose pages it
 * built, keeps those whose live pages it left alone, and drops fleets left
 * with no live page. `competitor_id` is deliberately not a foreign key: the
 * row is the published record, and outlives an edit to the live competitor.
 * As-published series (ADR-010) are not captured here; their stored results
 * already are the published record.
 */
export const publishedPlacings = pgTable(
  'published_placings',
  {
    publicationId: uuid('publication_id')
      .notNull()
      .references(() => publishedSeries.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    competitorId: uuid('competitor_id').notNull(),
    fleetName: text('fleet_name').notNull(),
    // Null when the series had no race sailed: everyone is unplaced.
    rank: integer('rank'),
    fleetSize: integer('fleet_size'),
    // Whether the series was scored as more than one fleet, so a placing
    // names its fleet only where the series name doesn't already say it.
    multiFleet: boolean('multi_fleet').notNull().default(false),
    sailNumber: text('sail_number').notNull().default(''),
    names: text('names').array().notNull(),
    clubs: text('clubs').array().notNull(),
    nationality: text('nationality'),
    age: integer('age'),
  },
  (table) => [
    primaryKey({ columns: [table.publicationId, table.competitorId, table.fleetName] }),
    index('published_placings_competitor_idx').on(table.competitorId),
    index('published_placings_workspace_idx').on(table.workspaceId),
  ],
);

/**
 * Workspace seasons (ADR-011). Seasons mostly *derive* — a season-like
 * published slug is its own season, otherwise the series start year — so this
 * table holds only what derivation can't: seasons defined before anything is
 * published in them (the publish dialog's dropdown), year-spanning labels,
 * and the explicit **current** season that the public index expands and the
 * publish dialog defaults to (otherwise the newest label is current).
 */
export const workspaceSeasons = pgTable(
  'workspace_seasons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    isCurrent: boolean('is_current').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('workspace_seasons_workspace_label_uidx').on(
      table.workspaceId,
      table.label,
    ),
  ],
);

/**
 * Static redirect table for moved public URLs (ADR-011). When the publication
 * tree is restructured — a legacy event-slug re-homed under its season, a
 * folder renamed — the old path lands here and the `/p/` route 301s it, so
 * URL changes are a managed consequence rather than breakage. `from_path` and
 * `to_path` are the path under `/p/{ws}/` (no leading slash). Maintained by
 * operators via `pnpm redirects` — deliberately no UI surface.
 */
export const publishedRedirects = pgTable(
  'published_redirects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    fromPath: text('from_path').notNull(),
    toPath: text('to_path').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('published_redirects_workspace_from_uidx').on(
      table.workspaceId,
      table.fromPath,
    ),
  ],
);

/**
 * Metadata over the publication tree's folders (ADR-011). A folder is a URL
 * path prefix the publications already imply — a top-level published slug
 * (`2025`) or an interior segment (`2025/autumn-league`) — so this table
 * stores nothing structural: the tree renders fine from an empty table, with
 * humanised segments as labels and seasons derived from slugs / series start
 * dates. A row overrides that derivation: `label` names the folder, `season`
 * (top-level folders only) files it under a workspace season — the
 * non-derivable case being a year-spanning season like "2025–26". Written by
 * archive ingest (the config's pinned season); label writers come with the
 * folder-management surface.
 */
export const publishedFolders = pgTable(
  'published_folders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    /** The folder's URL path under `/p/{ws}/`: one or two slug segments. */
    path: text('path').notNull(),
    label: text('label'),
    season: text('season'),
  },
  (table) => [
    uniqueIndex('published_folders_workspace_path_uidx').on(
      table.workspaceId,
      table.path,
    ),
  ],
);

/**
 * Local fallback store for published HTML (ADR-008 Phase 9). In production,
 * rendered results are uploaded to Vercel Blob and `published_series.pages[]`
 * holds the absolute blob URL. When `BLOB_READ_WRITE_TOKEN` is unset
 * (local dev, CI, e2e), `lib/blob-storage.ts` writes the HTML here instead and
 * stores a `db:{key}` locator — so the whole flow works without an external
 * blob service, matching the ADR's "local dev needs only Postgres + Resend"
 * goal. Unused in production. Keyed by the blob pathname (which embeds the
 * unguessable slug); content is public, so no workspace scoping.
 */
export const publishedBlobs = pgTable('published_blobs', {
  key: text('key').primaryKey(),
  html: text('html').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * FTP server credentials, workspace-scoped. The password column holds the
 * AES-256-GCM ciphertext produced by `lib/crypto.ts` (IV + tag + ciphertext,
 * base64) — never the plaintext. Repository code is the only consumer that
 * encrypts or decrypts; HTTP handlers move plaintext only over TLS.
 */
export const ftpServers = pgTable(
  'ftp_servers',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    host: text('host').notNull(),
    port: integer('port').notNull().default(21),
    username: text('username').notNull(),
    encryptedPassword: text('encrypted_password').notNull(),
    ftps: boolean('ftps').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [index('ftp_servers_workspace_idx').on(table.workspaceId)],
);

/**
 * Feedback submissions. Write-once sink populated by the in-app feedback
 * form (issue #123). The table doubles as the rate-limit log: the handler
 * counts rows for the submitting user inside the past hour to enforce the
 * per-user cap. Identifying fields are snapshotted at submit time so
 * historical rows survive user/email changes; `workspace_id` is kept for
 * ops/forwarding context and cascades when an org is deleted.
 */
export const feedback = pgTable(
  'feedback',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    userEmail: text('user_email').notNull(),
    message: text('message').notNull(),
    pageUrl: text('page_url').notNull(),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('feedback_user_created_idx').on(table.userId, table.createdAt.desc()),
    index('feedback_workspace_idx').on(table.workspaceId),
  ],
);

/**
 * Idempotency-key store. The wrapper in `app/api/v1/_lib/handler.ts` writes
 * the response body and status here on every successful write so a replay
 * with the same `Idempotency-Key` header returns the cached response without
 * re-running the handler. A daily Vercel cron
 * (`app/api/cron/sweep-idempotency/route.ts`) deletes rows older than the
 * replay window so the table stays bounded.
 *
 * `body` is nullable: 204 responses (DELETE, touch) carry no body, but we
 * still want to record the replay so a re-issue returns 204 immediately.
 */
export const idempotencyKeys = pgTable('idempotency_keys', {
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => organization.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  status: integer('status').notNull(),
  body: jsonb('body'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
}, (table) => [
  uniqueIndex('idempotency_keys_pk').on(table.workspaceId, table.key),
  index('idempotency_keys_created_idx').on(table.createdAt),
]);

/**
 * Finish sheet submissions (#671): a recording of one race's finishes, held
 * beside the race until a scorer applies it into the finish sheet or
 * dismisses it. The row is the submission's current revision; each upload
 * replaces `starts`, `finishes` and `complete` at a higher `revision`.
 * Working data rather than series state, so it isn't in the `.sailscoring`
 * file or the revision snapshots; it goes with its race.
 *
 * The user columns are plain text, not foreign keys, for the activity log's
 * reason: the record outlives an account. `via_*` names the outside app a
 * submission came through.
 */
export const finishSubmissions = pgTable(
  'finish_submissions',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    raceId: uuid('race_id')
      .notNull()
      .references(() => races.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    recordedBy: text('recorded_by'),
    starts: jsonb('starts').$type<SubmittedStart[]>().notNull(),
    finishes: jsonb('finishes').$type<SubmittedFinish[]>().notNull(),
    complete: boolean('complete').notNull().default(false),
    status: text('status').$type<FinishSubmissionStatus>().notNull().default('pending'),
    submittedByUserId: text('submitted_by_user_id'),
    viaClientId: text('via_client_id'),
    viaName: text('via_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
    reviewedByUserId: text('reviewed_by_user_id'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedRevision: integer('reviewed_revision'),
  },
  (table) => [
    index('finish_submissions_race_idx').on(table.raceId),
    index('finish_submissions_workspace_status_idx').on(table.workspaceId, table.status),
  ],
);

/**
 * Activity log (#153, ADR-008 Phase 10). Workspace-scoped, append-only record
 * of "what changed, when, by whom" — surfaced as a per-series Activity tab and
 * recency strips on the series list. Builds on the Phase 7 `updated_by`
 * down-payment (which still backs the per-record stamp in the competitor
 * dialog); this table adds the chronological surfaces.
 *
 * Coarse granularity for this first cut: action + a human `summary` + actor +
 * time. Field-level before/after diffs ("DNF → 14:23:07") are a deferred
 * refinement; `metadata` reserves room for them without a migration.
 *
 * `series_id` is a plain uuid, not a foreign key: like `updated_by` and
 * `feedback`, the log is a historical record that should outlive what it
 * describes. A deleted series' rows just stop being reachable from a series
 * page; workspace deletion still cascades them away via `workspace_id`.
 * `actor_user_id` is a semantic reference to `user.id` for the same reason.
 *
 * Per-row autosave actions (race finishes) coalesce: `recordActivity` folds
 * repeated writes sharing `(workspace_id, action, dedupe_key, actor_user_id)`
 * inside a session window into one row with a running `metadata.count`, so a
 * 20-boat race reads as a single "recorded finishes for Race 3" entry rather
 * than twenty lines.
 *
 * `revision_id` records which revision's snapshot covers the entry (#354).
 * `trackChange` hands each entry to the capture that follows it and the
 * revision stamps it here, so the History drill-down reports what a revision
 * actually captured rather than inferring it from timestamps — which let a
 * change no revision covered be absorbed by an unrelated later edit. It stays
 * null for actions that deliberately snapshot nothing (a category move, an
 * archive toggle) and for entries predating the column.
 */
export const activityLog = pgTable(
  'activity_log',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    seriesId: uuid('series_id'),
    actorUserId: text('actor_user_id'),
    action: text('action').notNull(),
    summary: text('summary').notNull(),
    dedupeKey: text('dedupe_key'),
    // Plain uuid, not a foreign key, for the same reason as `series_id`: old
    // auto revisions are thinned and series-deletion cascades them away, but
    // the log entry stays a historical record either way.
    revisionId: uuid('revision_id'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('activity_log_workspace_created_idx').on(
      table.workspaceId,
      table.createdAt.desc(),
    ),
    index('activity_log_series_created_idx').on(
      table.seriesId,
      table.createdAt.desc(),
    ),
    index('activity_log_coalesce_idx').on(
      table.workspaceId,
      table.dedupeKey,
      table.actorUserId,
    ),
    index('activity_log_revision_idx').on(table.revisionId),
  ],
);

/**
 * Revision history (#166). Each row is a full point-in-time snapshot of a
 * series in `.sailscoring` file shape, captured automatically as scorers edit.
 * Consecutive edits by the same actor within a short idle window coalesce into
 * one `auto` revision (the row is overwritten in place), so the list stays
 * coarse — see `lib/revision-log.ts`. `named` revisions are user-pinned
 * checkpoints; `revert` revisions record a restore. The activity-log entries in
 * a revision's window provide the finer-grained drill-down.
 */
export const seriesRevision = pgTable(
  'series_revision',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => series.id, { onDelete: 'cascade' }),
    actorUserId: text('actor_user_id'),
    kind: text('kind').notNull().default('auto'),
    label: text('label'),
    summary: text('summary'),
    // Context key for coalescing (#166): auto revisions only fold together
    // while the same actor keeps editing the *same* thing (a race's finishes,
    // settings, …). Switching context starts a new revision.
    sessionKey: text('session_key'),
    // A sealed revision is closed: a milestone (publish / save / revert) or an
    // explicit boundary set it, so later edits never coalesce back into it.
    sealed: boolean('sealed').notNull().default(false),
    // Snapshot storage. New rows write gzipped JSON to `snapshotGz`; the legacy
    // uncompressed `snapshot` (jsonb) stays for rows written before compression
    // landed. Readers prefer `snapshotGz` and fall back to `snapshot`.
    snapshot: jsonb('snapshot').$type<SeriesFile>(),
    snapshotGz: bytea('snapshot_gz'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('series_revision_series_created_idx').on(
      table.seriesId,
      table.createdAt.desc(),
    ),
    index('series_revision_coalesce_idx').on(
      table.seriesId,
      table.actorUserId,
      table.kind,
    ),
  ],
);

/**
 * Per-workspace logo library — the "flag locker" (shared logo library, tier 1;
 * see docs/notes/canonical-logo-library.md and docs/design/horizon.md). Holds
 * metadata only; the asset bytes live in Blob (or the `logo_blobs` fallback
 * locally), addressed by `locator` exactly like `published_series.blobUrl`.
 *
 * `locator` is content-addressed (key embeds the asset's `sha256`), so a blob
 * is immutable and a re-upload writes a fresh object and re-points the row —
 * the stable handle a consumer references is the row `id`, not the locator.
 * `logoClass` groups entries the way the HYC scorers' table does (and the way
 * the canonical tier will), but it is purely organisational here.
 */
export const flagLockerLogos = pgTable(
  'flag_locker_logos',
  {
    id: uuid('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    logoClass: text('class').notNull(),
    locator: text('locator').notNull(),
    contentType: text('content_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    sha256: text('sha256').notNull(),
    sourceUrl: text('source_url'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    version: versionCol,
    updatedAt: updatedAtCol,
    updatedBy: updatedByCol,
  },
  (table) => [index('flag_locker_logos_workspace_idx').on(table.workspaceId)],
);

/**
 * Per-workspace default logos (flag locker, Phase 3). One row per workspace
 * holding the venue/event logo URLs a newly-created series inherits into its
 * empty burgee slots (copy-at-creation; the create handler copies the URL into
 * `series.venue_logo_url` / `event_logo_url`). Stored as URLs — not flag-locker
 * row ids — so a default can be a workspace logo, a built-in canonical logo, or
 * any pasted URL, exactly like a series slot. Deleting a workspace logo that's a
 * default is handled in the delete path by clearing the matching default URL.
 */
export const flagLockerDefaults = pgTable('flag_locker_defaults', {
  workspaceId: text('workspace_id')
    .primaryKey()
    .references(() => organization.id, { onDelete: 'cascade' }),
  venueLogoUrl: text('venue_logo_url'),
  eventLogoUrl: text('event_logo_url'),
  updatedAt: updatedAtCol,
  updatedBy: updatedByCol,
});

/**
 * Local-dev / CI fallback for logo asset bytes, mirroring `published_blobs`:
 * when `BLOB_READ_WRITE_TOKEN` is unset, `flag-locker-storage` writes here and
 * the `locator` is `db:{key}`. Bytes are stored base64-encoded in a text column
 * (binary-safe, no `bytea` custom type needed) — local-only, so the ~33%
 * inflation is irrelevant; production uses Blob.
 */
export const logoBlobs = pgTable('logo_blobs', {
  key: text('key').primaryKey(),
  data: text('data').notNull(),
  contentType: text('content_type').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
