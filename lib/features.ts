/**
 * Experimental-feature gating (#155).
 *
 * These are features we deliberately keep behind a gate because we might
 * *delete* them later. Gating keeps the audience small and enumerable, so
 * when a feature is retired there is a known, scoped group to explain it to.
 * See `docs/...` / issue #155 for the "containment, not ramp-up" framing.
 *
 * This module is pure — no `server-only`, no DB imports — so it can be unit
 * tested and imported from both the server (`require-workspace`) and client
 * (`useFeatures`). The registry is the single source of truth for which keys
 * exist; everything else (CLI validation, help-doc gating, metadata parsing)
 * defers to it.
 */

export interface FeatureDef {
  /** Human label — used by the CLI `list-feature` audience report and any
   *  future admin UI. */
  label: string;
  /** Help-page anchor ids whose table-of-contents entries (and whole
   *  sections, where the feature owns one outright) should be hidden when
   *  the feature is off. Sub-block-only features list nothing here and are
   *  gated inline in `app/help/page.tsx`. */
  helpSectionIds: string[];
  /** When true the feature is on for *every* workspace unless that workspace
   *  records an explicit opt-out (`disabledFeatures`). Most features are
   *  opt-in (default off, "containment not ramp-up"); a default-on feature is
   *  one we're confident enough in to ship broadly while keeping the gate so
   *  a workspace can switch it back off. */
  defaultOn?: boolean;
  /** When false, the feature is operator-managed: it never appears in the
   *  self-service Workspace-settings features card, and can only be toggled
   *  through the `provision-org` CLI. Defaults to true — owners/admins turn it
   *  on and off themselves. Kept deliberately small: reserved for features
   *  whose audience we manage centrally (cross-series competitor identity) or
   *  that are slated for removal (FTP upload). Orthogonal to `defaultOn` and to
   *  resolution — `computeEffectiveFeatures` honours the metadata regardless;
   *  this only governs the settings UI and its API guard. */
  selfService?: boolean;
  /** Filename of a `.sailscoring` demo under `lib/sample-series/` seeded into
   *  the workspace the first time this feature is switched on (self-service),
   *  so the scorer lands on a live, editable example rather than an empty
   *  affordance. Absent for features with nothing to demonstrate. Seeded once
   *  and tracked in `OrgMetadata.seededFeatureSamples`; see
   *  `seedFeatureSample` and `setWorkspaceFeature`. */
  demoSample?: string;
}

/**
 * The gated feature registry. Keys are kebab-case because they appear in
 * `organization.metadata` JSON and as CLI arguments. To retire a feature,
 * delete its entry here and follow the references — the registry is what the
 * rest of the system enumerates.
 */
export const FEATURES = {
  'sailwave-import': {
    label: 'Sailwave import',
    helpSectionIds: ['sailwave-import'],
  },
  'sailwave-export': {
    // The scorer's fallback: download the series as a Sailwave .blw at any
    // time and carry on in Sailwave if the app is ever down when it matters.
    // An adoption aid rather than a second results pipeline, so it stays
    // gated and can be retired with a known audience to tell.
    label: 'Sailwave export',
    helpSectionIds: ['sailwave-export'],
  },
  'spreadsheet-export': {
    // The whole series as an Excel workbook for analysis — competitors,
    // races, finishes as entered, every result as scored, the standings.
    // One-way: nothing reads it back, so it can be retired cleanly.
    label: 'Spreadsheet export',
    helpSectionIds: ['spreadsheet-export'],
  },
  'csv-finish-import': {
    label: 'Finish-sheet import (CSV / Excel)',
    helpSectionIds: ['importing-finish-sheet'],
  },
  'schedule-import': {
    // The Races tab's Import schedule…: a season's races and their guns read
    // from a spreadsheet, for calendars the Add multiple races generator
    // can't express. Opt-in while the column conventions are proven against
    // real club schedules.
    label: 'Schedule import (CSV / Excel)',
    helpSectionIds: ['importing-a-schedule'],
  },
  'racesense-import': {
    // Operator-managed: the format is still being learned from real
    // championship exports, and an import that guesses wrong is worse than
    // no import. Turn it on for an event, not for everyone.
    label: 'RaceSense import',
    helpSectionIds: ['racesense-import'],
    selfService: false,
  },
  'ftp-upload': {
    // Operator-managed (not self-service): HYC is the only workspace that needs
    // it, so we keep it off the self-service card and toggle it by hand. With
    // it on, publishing a page also uploads it to the club's own site.
    label: 'FTP upload',
    helpSectionIds: [],
    selfService: false,
  },
  'sub-series': {
    // Named blocks of races inside one series, each scored independently
    // (own standings, discards, published pages) over a shared entry list,
    // with progressive handicaps chaining across block boundaries.
    label: 'Sub-series',
    helpSectionIds: ['sub-series'],
    // Enabling it drops a worked club-league example into the series list.
    demoSample: 'club-league.sailscoring',
  },
  'logo-library': {
    // The flag locker — the per-workspace logo library plus the built-in
    // canonical tier and per-workspace logo. On by default: the picker draws on
    // the canonical set served from logos.sailscoring.ie, so it's useful to
    // every workspace out of the box. A workspace can still opt out.
    label: 'Logo library',
    helpSectionIds: ['logo-library'],
    defaultOn: true,
  },
  'nhc-parameters': {
    label: 'Custom NHC parameters',
    helpSectionIds: [],
  },
  echo: {
    // The single Irish/ECHO gate: the ECHO scoring system *and* the Irish
    // Sailing ECHO source in the Update-handicaps dialog. On by default — the
    // seeded club-racing sample series uses ECHO fleets, so every workspace
    // needs it functional; a workspace can still opt out.
    label: 'ECHO scoring',
    helpSectionIds: ['update-handicaps-irish-sailing'],
    defaultOn: true,
  },
  'irc-rating': {
    // Gates the IRC scoring system *and* the IRC TCC source in the
    // Update-handicaps dialog. On by default; a workspace can opt out.
    label: 'IRC TCC import (international)',
    helpSectionIds: ['update-handicaps-irc-rating'],
    defaultOn: true,
  },
  'rya-py': {
    // Gates the PY (Portsmouth Yardstick) scoring system *and* the RYA PY-list
    // source in the Update-handicaps dialog. On by default; a workspace can opt
    // out.
    label: 'RYA Portsmouth Yardstick',
    helpSectionIds: ['update-handicaps-rya-py'],
    defaultOn: true,
  },
  vprs: {
    // Gates the VPRS scoring system *and* the VPRS club rating source in the
    // Update-handicaps dialog (#175). Opt-in (default off): VPRS is new and not
    // yet reconciled against real published results, so we keep the audience
    // small and enumerable until it's proven, per the containment model. Also
    // gated inline in the help page's rating-systems list.
    label: 'VPRS scoring',
    helpSectionIds: ['update-handicaps-vprs'],
  },
  ytc: {
    // Gates the YTC (RYA Yacht Time Correction) scoring system *and* the RORC
    // YTC listing as a source in the Update-handicaps dialog. Opt-in (default
    // off): new, and proven against one club's published results (Mayo
    // Sailing Club's 2026 Cruisers YTC series) before any wider audience, per
    // the containment model.
    label: 'YTC scoring',
    helpSectionIds: ['update-handicaps-ytc'],
  },
  orc: {
    // Gates the ORC scoring system *and* the ORC certificate-database source
    // in the Update-handicaps dialog. Opt-in (default off): new and being
    // proven against the HYC Autumn League before any wider audience, per the
    // containment model.
    label: 'ORC scoring',
    helpSectionIds: ['scoring-orc', 'course-builder', 'import-constructed-course', 'update-handicaps-orc'],
    // Enabling it drops a worked ORC series (real certificates, every
    // scoring method across its races) into the series list.
    demoSample: 'orc.sailscoring',
  },
  'results-status': {
    // The results lifecycle (Provisional vs Final): per-race last-finisher
    // times with computed protest time limits, the finalise checklist on the
    // Standings tab, and the Final stamp on published pages. Opt-in (default
    // off) while the lifecycle is proven against a real season, per the
    // containment model. A series already marked final keeps enforcing
    // read-only regardless of the gate — the gate controls the affordances,
    // not the data.
    label: 'Results status (Provisional vs Final)',
    helpSectionIds: ['results-status'],
  },
  'follow-on-series': {
    // Gates the "Create follow-on series" action on the series list: roll a
    // finished series into the next one of the season, carrying competitors
    // and seeding progressive starting handicaps from the end-of-series TCFs.
    // Opt-in (default off) while the rollover semantics are proven against a
    // real season, per the containment model.
    label: 'Follow-on series',
    helpSectionIds: ['creating-a-follow-on-series'],
  },
  'fine-grained-roles': {
    // Gates offering the `scorer` role in the Members card's role selects.
    // Enforcement of role permissions is always on — this flag only controls
    // whether a workspace can hand the new role out while it bakes. Opt-in
    // (default off) per the containment model.
    label: 'Fine-grained roles (scorer)',
    helpSectionIds: ['collaboration'],
  },
  'competitor-identity': {
    // Gates the *public* side of the cross-series competitor-identity spine:
    // the competitor index (/p/{ws}/competitors), the per-competitor timeline,
    // and the index link on the public results listing — all read off the
    // identity link the reconcile pass populates. Off by default and introduced
    // for IODAI first (a one-design junior class with a deep historical corpus)
    // — invisible and inert everywhere else, per the containment model. The
    // in-app reconcile UI is gated separately by `competitor-reconcile`.
    // Operator-managed (not self-service): we control the adoption of the
    // cross-series identity spine workspace by workspace for now.
    label: 'Cross-series competitor identity (public)',
    helpSectionIds: ['competitor-identity'],
    selfService: false,
  },
  'competitor-identity-crew': {
    // Extends the identity spine to the crew slot (#348): everyone in a row's
    // `crewNames` becomes a person the reconcile pass can recognise, so a
    // sailor who only ever crews gets an identity, a timeline, and a career
    // arc, and one who helms some seasons and crews others stops showing half
    // a record. Only the *auto-pass* is gated — an archive manifest that names
    // crew is explicit intent and always applies.
    //
    // Held apart from `competitor-identity` because switching it on changes
    // which identities exist in a workspace, which is not something to do to
    // an adopted corpus by surprise. Inert where no crew is recorded, so a
    // single-handed class (IODAI) sees nothing either way. Crew do *not*
    // accrue ranking points: whether they should is a scoring-policy question
    // for the club, so the ladder keeps crediting the primary slot only.
    // Operator-managed, like the spine it extends.
    label: 'Cross-series competitor identity for crew',
    helpSectionIds: ['competitor-identity'],
    selfService: false,
  },
  'combined-pages': {
    // Combined published pages (#255): publish several fleets' results as
    // sections of one page — an all-fleets "Overall" page, or a multi-method
    // class page replacing its members' standalone pages. Gates the
    // series-settings editor and the publish dialog's group rows; a series
    // that already carries group config keeps rendering it (like sub-series,
    // the gate contains the authoring surface, not existing data). Opt-in
    // (default off) while the page composition proves out with HYC's panel,
    // per the containment model.
    label: 'Combined published pages',
    helpSectionIds: ['combined-pages'],
  },
  'rrs-import': {
    // Pushing the competitor list to a racingrulesofsailing.org event via its
    // competitor-import API: the Import dialog's "Import to rrs.org" option
    // (both alongside a CSV import and push-only from the competitor listing).
    // Opt-in (default off) while the integration proves out against real
    // events, per the containment model.
    label: 'RRS.org competitor push',
    helpSectionIds: ['rrs-org-push'],
  },
  'multi-person-fields': {
    // Multi-person identifier fields (#316): the per-field "Allow multiple"
    // checkboxes in the Competitor fields card, the dialog's add-a-row
    // buttons, and the import's append-across-columns / in-cell splitting.
    // Opt-in (default off): most scorers run single-helm or two-person
    // classes and never need the affordance. Display, the gender/age
    // single-individual rule, and identity slot matching stay data-driven
    // and ungated, so switching the feature off never hides existing data.
    label: 'Multi-person identifier fields',
    helpSectionIds: [],
  },
  'prizes': {
    // Prize allocation (#240): the Prizes tab (named awards with an
    // eligibility predicate over fleet / subdivision axes / rank, top-N by
    // series standing), the published prize-sheet page and its prize-giving
    // sheet view. Opt-in (default off) while the predicate model proves out
    // against real NoRs, per the containment model.
    label: 'Prizes',
    helpSectionIds: ['prizes', 'prize-giving-sheet'],
  },
  'custom-scoring-codes': {
    // The escape hatch from the RRS scoring codes (#717): a series may change
    // how DNC to BFD score and ZFP's percentage, and add codes of its own
    // (TLE, tally penalties), from the Scoring card's Scoring codes dialog.
    // Self-service: the defaults stay the RRS, and only a scorer whose
    // sailing instructions say otherwise needs it. Only the editing is gated —
    // a series that carries codes scores and publishes them regardless.
    label: 'Custom scoring codes',
    helpSectionIds: ['custom-scoring-codes'],
  },
  'custom-columns': {
    // The escape hatch from automatic results columns: a series may set its
    // own columns — order, titles, the tables each is on — from the
    // Competitor fields card's Results columns dialog, and add custom fields
    // (text fields it names, such as a WASZP rig size). Self-service: the
    // automatic columns stay the default, and only a scorer whose organisers
    // expect a particular layout needs it. Only the editing is gated — a
    // series that carries its own columns or custom fields publishes them
    // regardless.
    label: 'Custom results columns',
    helpSectionIds: ['custom-results-columns'],
  },
  'page-notes': {
    // Explanatory notes on published pages (#511): the note editor in the
    // preview and publish dialogs, and the note block those pages render.
    // Opt-in (default off) while the shape of a note — one per page, one for
    // the publication, plain text with links — proves out against what
    // scorers actually need to say. Purely additive: a workspace with the
    // feature off publishes exactly what it published before.
    label: 'Notes on published pages',
    helpSectionIds: ['page-notes'],
  },
  'entry-list': {
    // The published competitor-list page (#423): the entry list, publishable
    // before any race is sailed, at `{slug}/entries`. Opt-in (default off)
    // because every series has competitors — unlike the prize sheet, which
    // only appears once a scorer has defined prizes, an ungated entry list
    // would add a page to every workspace's next publish unasked.
    label: 'Published competitor list',
    helpSectionIds: ['competitor-list', 'starters-checklist', 'sign-in-out-sheet'],
  },
  'schedule-page': {
    // The published Schedule page (ADR-014, Decision 4): the series' races by
    // date, sailed or not, with each start's gun and fleets, and its JSON as
    // the published results API's `schedule` resource. Publishable before the
    // season and before entries. Opt-in, like the entry list: every series has
    // races, so ungated it would add a page to every workspace's next publish.
    label: 'Published race schedule',
    helpSectionIds: ['race-schedule'],
  },
  rankings: {
    // Workspace cross-series rankings (#209): the Rankings tab (bucketed
    // best-N season ladders computed over the workspace's series, grouped by
    // competitor identity) and the public `/p/{ws}/ranking/{slug}` pages.
    // Operator-managed (not self-service): the ladder groups by the identity
    // spine, whose adoption is centrally controlled — a workspace without
    // `competitor-identity` would rank per-series rows as strangers.
    label: 'Cross-series rankings',
    helpSectionIds: ['rankings'],
    selfService: false,
  },
  'competitor-reconcile': {
    // Gates the *in-app* reconcile surface (/workspace/competitors, its
    // switcher entry, and the /api/v1/competitor-identities endpoints behind
    // it) — the rename/split tooling for correcting auto-matched identities.
    // Held back separately from the public feature: the public pages are
    // settled, but the reconcile UX isn't, and cleanup currently runs
    // out-of-band (the iodai-archive manifest, #218), so the UI stays hidden
    // until we return to it. Off by default.
    // Operator-managed (not self-service): the counterpart of
    // `competitor-identity`; adoption stays centrally controlled while the
    // reconcile UX beds in.
    label: 'Cross-series competitor reconcile (in-app)',
    helpSectionIds: [],
    selfService: false,
  },
  'split-fleets': {
    // The Split Fleets guided workflow for qualifying/final championship
    // series (docs/design/split-fleets.md) — the Split Fleets series tab, its
    // assignment ceremonies, and the split-fleets API surface. Operator-managed
    // (not self-service): expert machinery for a handful of championship
    // workspaces; mis-configuration produces authoritative-looking nonsense.
    // Off by default. Enabling it drops a complete worked championship into
    // the series list.
    label: 'Split-fleet series (qualifying/final)',
    helpSectionIds: ['split-fleets', 'split-fleet-boats', 'split-fleet-repechage'],
    selfService: false,
    demoSample: 'championship.sailscoring',
  },
  'world-sailing-id': {
    // The World Sailing Sailor ID (#362): the competitor field, and the
    // datafeed check that says whether each ID exists and names the sailor we
    // think it does. Off by default and self-service — it is inert at a club,
    // where nobody holds a Sailor ID, and harmless at an event that does. It is
    // deliberately a gate and not just a competitor-field checkbox: the ID
    // belongs to a *person*, and we record it for the primary sailor only, so
    // a keelboat's crew have nowhere to put theirs. Keeping the field out of
    // sight until a workspace asks for it stops that limitation reading as a
    // bug.
    label: 'World Sailing Sailor ID',
    helpSectionIds: ['world-sailing-id'],
  },
  'race-scoring-options': {
    // Per-race weighting and discard flags (#342): the scoring-options dialog
    // on a race, its badges in the races list, and the marks and legend the
    // standings carry as a result. Off by default and self-service — it
    // changes scoring output, so the authoring surface stays contained until
    // it has been run against a real NoR, but any scorer holding one can turn
    // it on. The series file and public export carry the fields regardless of
    // the gate, so a series authored with them scores the same everywhere.
    label: 'Per-race scoring options',
    helpSectionIds: ['race-scoring-options'],
  },
  'race-management-metadata': {
    // The race record (#338/#339): what a race was sailed in — wind range,
    // direction, a free-text course/tide note — and who ran it, as a named
    // team drawn from World Sailing's race-management roles, at the series and
    // per-race levels. Off by default and self-service.
    //
    // Only the authoring surfaces and the published display are gated; a
    // series that already carries a record keeps it in its file and export
    // regardless, per the containment model.
    //
    // Revisited when ORC landed: the worry that wind would become a scoring
    // input trapped behind this gate didn't materialise. Performance-curve
    // scoring derives its own wind from finish times, and every ORC scoring
    // input the race committee sets — course length, constructed-course
    // legs, the scoring-wind override — lives on the race start, ungated.
    // The record here stays what it always was: the published account of the
    // day. It becomes a *default* for ORC band selection if that ever wants
    // one, which is a convenience, not a dependency.
    label: 'Race conditions and management team',
    helpSectionIds: ['race-management-metadata'],
  },
  'proportional-discards': {
    // The alternatives to a threshold per step-up: a discard allowance stated
    // as a proportion — "one discard for every three races sailed" — or as the
    // number of races that count ("the best 5 results"). The key keeps the
    // name it had when the proportional rule was the only one. Off by
    // default and self-service, on the same reasoning as race-scoring-options:
    // it changes scoring output, so the authoring surface stays contained until
    // the wording has been run against real sailing instructions, but a scorer
    // holding one can turn it on. The series file, public export, and engine
    // carry the rule regardless of the gate, so a series authored with one
    // scores identically everywhere. The discard-rules help section is shared
    // with the threshold editor, so the new part is gated inline rather than by
    // hiding the section.
    label: 'Alternative discard rules',
    helpSectionIds: [],
  },
  'high-point-scoring': {
    // High-point scoring: the Scoring card's choice of low point (RRS
    // Appendix A) or high point, boats beaten or CHIPS3, with the point for
    // coming to the start; and the scoring codes dialog's fleet-size column.
    // Operator-managed while ISORA and Bray SC are the only series that score
    // this way. Only authoring is gated: the engine, the series file and the
    // public export carry the system regardless, so a high-point series
    // scores and publishes the same with the gate off, and its Scoring card
    // states the system rather than offering the choice.
    label: 'High-point scoring',
    helpSectionIds: ['high-point-scoring'],
    selfService: false,
  },
  'race-fleet-membership': {
    // A boat's fleets race by race: out of a two-handed division for a race
    // sailed crewed, or in a new class from the race it was re-classed. The
    // race page's Ratings & fleets tab, the finish sheet's fleet toggles and
    // the competitor dialog's changes by race. Off by default and
    // self-service: it changes scoring output, but a scorer with a division
    // boats join race by race needs it and can turn it on. Only authoring is
    // gated — the engine, the series file and the public export carry the
    // changes regardless, so a series that has them scores the same with the
    // gate off.
    label: 'Race-by-race fleets',
    helpSectionIds: ['race-by-race-fleets'],
  },
  'per-race-certificates': {
    // A boat's primary and secondary IRC certificates, the race choosing
    // which it scores on (ISORA NoR 6.2): Update handicaps keeps both by
    // default, the race's Ratings tab declares a boat on its secondary, and
    // the competitor dialog holds the secondary TCC. Off by default and
    // self-service. Only authoring is gated: a series with secondary
    // declarations scores and publishes them with the gate off.
    label: 'Primary and secondary certificates',
    helpSectionIds: ['irc-secondary-certificates'],
  },
  'connected-apps': {
    // Outside apps acting for a workspace's members (ADR-016): a member can
    // grant an app access to this workspace through the OAuth consent flow
    // only while this is on. Without it the workspace is not offered at
    // consent, and no app can be granted it. Operator-managed: we choose the
    // workspaces outside apps reach. Turning it off cuts every app off from the workspace at once;
    // their grants come back into force if it's turned on again.
    label: 'Connected apps',
    helpSectionIds: ['connected-apps'],
    selfService: false,
  },
  'finish-submissions': {
    // Finish sheets handed to the scorer for review rather than written
    // straight in: the `recorder` role, the Record finishes page, the
    // waiting-submissions panel on a race's Finish tab, and the public API's
    // `submissions` calls (which also need `connected-apps`).
    label: 'Finish sheet submissions',
    helpSectionIds: ['finish-submissions'],
  },
  'mixed-laps': {
    // A lap count on each finish, so a slow boat can sail fewer laps than
    // the rest of its fleet and have its elapsed time scaled up to the full
    // course before correction. Gates the Laps column on the finish sheet
    // (the scorer's and the recorder's). Only the authoring surface is gated:
    // a race that already carries lap counts scores and publishes with them
    // regardless, so turning it off never silently changes a result.
    label: 'Mixed laps',
    helpSectionIds: ['mixed-laps'],
  },
  'voice-recording': {
    // Recording finishes by voice (ADR-017), a proof of concept: Listen on
    // the Record finishes page takes the caller's sail numbers down with a
    // recogniser running on the phone, and the recording goes to the scorer
    // with the sheet. Operator-managed: nothing has yet heard a real caller,
    // so it is turned on for a trial, not offered. Needs `finish-submissions`,
    // whose page it lives on.
    label: 'Finishes by voice',
    helpSectionIds: [],
    selfService: false,
  },
} as const satisfies Record<string, FeatureDef>;

export type FeatureKey = keyof typeof FEATURES;

export const ALL_FEATURE_KEYS = Object.keys(FEATURES) as FeatureKey[];

/** Features that are on for every workspace unless explicitly opted out. */
export const DEFAULT_ON_FEATURES = ALL_FEATURE_KEYS.filter(
  (k) => (FEATURES[k] as FeatureDef).defaultOn,
);

/** Features owners/admins may toggle themselves from Workspace settings. The
 *  complement (`selfService: false`) is operator-managed via the CLI and never
 *  rendered in the self-service card. */
export const SELF_SERVICE_FEATURES = ALL_FEATURE_KEYS.filter(
  (k) => (FEATURES[k] as FeatureDef).selfService !== false,
);

export function isFeatureKey(s: string): s is FeatureKey {
  return Object.prototype.hasOwnProperty.call(FEATURES, s);
}

/** Whether owners/admins may toggle `key` from the self-service settings card.
 *  The server API guard and the card both defer to this. */
export function isSelfServiceFeature(key: FeatureKey): boolean {
  return (FEATURES[key] as FeatureDef).selfService !== false;
}

export type WorkspaceKind = 'personal' | 'club';

export interface OrgMetadata {
  kind: WorkspaceKind;
  /** Features explicitly switched on for this workspace (opt-in features). */
  enabledFeatures: FeatureKey[];
  /** Features explicitly switched off for this workspace — only meaningful
   *  for default-on features, where it records the opt-out. */
  disabledFeatures: FeatureKey[];
  /** Features whose `demoSample` has already been seeded into this workspace,
   *  so a later disable/re-enable (or a re-enable after the scorer deleted the
   *  demo) doesn't seed it again. Write-once per feature; see
   *  `setWorkspaceFeature`. Not part of feature resolution. */
  seededFeatureSamples: FeatureKey[];
  /** How the workspace appears in the public directory at `/p/`. Absent =
   *  the defaults: a club workspace with something published is listed, with
   *  no description. Not part of feature resolution. */
  directory?: DirectoryListing;
  /** Where the club sails from: a new series starts with it as its venue
   *  position, and the club is shown there on the directory's map. Not part
   *  of feature resolution. */
  position?: WorkspacePosition;
}

export interface WorkspacePosition {
  lat: number;
  lng: number;
}

/** A workspace's entry in the public directory of workspaces at `/p/`. */
export interface DirectoryListing {
  /** Kept out of the directory. Its pages stay public at their own URLs; the
   *  workspace just isn't advertised. */
  unlisted?: boolean;
  /** One line under its name on the directory card. */
  description?: string;
}

/** A workspace's directory entry as its settings card reads and writes it.
 *  `kind` lets the card explain why a personal workspace is never listed. */
export interface DirectorySettings {
  kind: WorkspaceKind;
  listed: boolean;
  description: string;
}

/** The longest directory description a workspace may set. */
export const DIRECTORY_DESCRIPTION_MAX = 160;

/** Whether a workspace is eligible for the public directory: club workspaces
 *  only — a personal workspace is never listed — and not opted out. Whether
 *  it has published anything is the directory's own filter. */
export function listedInDirectory(meta: OrgMetadata): boolean {
  return meta.kind === 'club' && !meta.directory?.unlisted;
}

function parseDirectoryListing(value: unknown): DirectoryListing | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const obj = value as Record<string, unknown>;
  const listing: DirectoryListing = {};
  if (obj.unlisted === true) listing.unlisted = true;
  if (typeof obj.description === 'string' && obj.description.trim()) {
    listing.description = obj.description.trim().slice(0, DIRECTORY_DESCRIPTION_MAX);
  }
  return Object.keys(listing).length > 0 ? listing : undefined;
}

function parsePosition(value: unknown): WorkspacePosition | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { lat, lng } = value as Record<string, unknown>;
  if (typeof lat !== 'number' || typeof lng !== 'number') return undefined;
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return undefined;
  return { lat, lng };
}

/**
 * Personal workspaces use the slug convention `u-${userId.slice(0,16)}`
 * (see `personalWorkspaceSlug` in `lib/auth/require-workspace.ts`). We
 * re-derive the test here rather than importing that `server-only` helper so
 * this module stays pure.
 */
export function isPersonalWorkspaceSlug(slug: string): boolean {
  return slug.startsWith('u-');
}

/**
 * Parse the `organization.metadata` column. Unknown / future feature keys are
 * dropped rather than throwing — stale keys left behind by a retired feature
 * must not break resolution. `kind` defaults from the slug when absent.
 */
export function parseOrgMetadata(
  raw: string | null | undefined,
  slug?: string,
): OrgMetadata {
  const fallbackKind: WorkspaceKind =
    slug !== undefined && isPersonalWorkspaceSlug(slug) ? 'personal' : 'club';
  const empty = (kind: WorkspaceKind): OrgMetadata => ({
    kind,
    enabledFeatures: [],
    disabledFeatures: [],
    seededFeatureSamples: [],
  });
  if (!raw) return empty(fallbackKind);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return empty(fallbackKind);
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return empty(fallbackKind);
  }
  const obj = parsed as Record<string, unknown>;
  const kind: WorkspaceKind =
    obj.kind === 'personal' || obj.kind === 'club' ? obj.kind : fallbackKind;
  const directory = parseDirectoryListing(obj.directory);
  const position = parsePosition(obj.position);
  return {
    kind,
    enabledFeatures: dedupe(parseFeatureArray(obj.enabledFeatures)),
    disabledFeatures: dedupe(parseFeatureArray(obj.disabledFeatures)),
    seededFeatureSamples: dedupe(parseFeatureArray(obj.seededFeatureSamples)),
    ...(directory ? { directory } : {}),
    ...(position ? { position } : {}),
  };
}

/** Filter an arbitrary JSON value down to the known feature keys it contains.
 *  Unknown / future / non-string entries are dropped — stale keys from a
 *  retired feature must not break resolution. */
function parseFeatureArray(value: unknown): FeatureKey[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (k): k is FeatureKey => typeof k === 'string' && isFeatureKey(k),
  );
}

export function serializeOrgMetadata(meta: OrgMetadata): string {
  return JSON.stringify({
    kind: meta.kind,
    enabledFeatures: dedupe(meta.enabledFeatures),
    disabledFeatures: dedupe(meta.disabledFeatures),
    seededFeatureSamples: dedupe(meta.seededFeatureSamples),
    ...(meta.directory && Object.keys(meta.directory).length > 0
      ? { directory: meta.directory }
      : {}),
    ...(meta.position ? { position: meta.position } : {}),
  });
}

/**
 * Apply a single feature toggle to a workspace's metadata — the shared policy
 * behind both the self-service settings card and the `provision-org` CLI, so
 * the two can never diverge.
 *
 *   - enable:  add to `enabledFeatures`, clear any opt-out.
 *   - disable: drop from `enabledFeatures` **and** record the opt-out in
 *              `disabledFeatures`.
 *
 * Recording the opt-out unconditionally — not only for default-on features — is
 * what lets a workspace switch off a feature it would otherwise still see: a
 * default-on one, or one inherited from a club under Model B, since
 * `computeEffectiveFeatures` subtracts `disabledFeatures` last. For a plain
 * opt-in feature with no inheritance the opt-out is a harmless no-op (it removes
 * a key that isn't otherwise present). Both directions are idempotent.
 */
export function applyFeatureToggle(
  meta: OrgMetadata,
  key: FeatureKey,
  enabled: boolean,
): OrgMetadata {
  const enabledSet = new Set(meta.enabledFeatures);
  const disabledSet = new Set(meta.disabledFeatures);
  if (enabled) {
    enabledSet.add(key);
    disabledSet.delete(key);
  } else {
    enabledSet.delete(key);
    disabledSet.add(key);
  }
  return {
    kind: meta.kind,
    enabledFeatures: [...enabledSet],
    disabledFeatures: [...disabledSet],
    seededFeatureSamples: [...meta.seededFeatureSamples],
    ...(meta.directory ? { directory: { ...meta.directory } } : {}),
    ...(meta.position ? { position: { ...meta.position } } : {}),
  };
}

export interface FeatureMembership {
  slug: string;
  metadata: string | null;
}

/**
 * Compute the effective feature set for a request (Model B, #155):
 *
 *   - club workspace    → that workspace's own enabled features.
 *   - personal workspace → its own features ∪ the features of every club the
 *                          user belongs to.
 *
 * The personal-workspace union is what lets a trusted individual experiment
 * in their own sandbox with a feature their club has, without leaking it into
 * an unrelated club's workspace they also belong to.
 *
 * On top of that union, `DEFAULT_ON_FEATURES` are added for every workspace,
 * and the **active workspace's** `disabledFeatures` are subtracted last —
 * so an explicit opt-out always wins, even over a default-on feature or one
 * inherited from a club.
 *
 * `memberships` is every org the user is a member of (already loaded by
 * `resolveWorkspace`), each carrying its raw `metadata`. `activeSlug`
 * identifies which of them is the active workspace.
 */
export function computeEffectiveFeatures(
  activeSlug: string,
  memberships: FeatureMembership[],
): FeatureKey[] {
  const active = memberships.find((m) => m.slug === activeSlug);
  const activeMeta = active
    ? parseOrgMetadata(active.metadata, active.slug)
    : null;
  const own = activeMeta ? activeMeta.enabledFeatures : [];
  const inherited = isPersonalWorkspaceSlug(activeSlug)
    ? memberships
        .filter((m) => !isPersonalWorkspaceSlug(m.slug))
        .flatMap((m) => parseOrgMetadata(m.metadata, m.slug).enabledFeatures)
    : [];
  const enabled = new Set<FeatureKey>([
    ...DEFAULT_ON_FEATURES,
    ...own,
    ...inherited,
  ]);
  for (const key of activeMeta?.disabledFeatures ?? []) {
    enabled.delete(key);
  }
  return [...enabled];
}

function dedupe(keys: FeatureKey[]): FeatureKey[] {
  return [...new Set(keys)];
}
