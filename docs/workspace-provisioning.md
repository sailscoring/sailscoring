# Workspace provisioning

Organization workspaces are provisioned by the operator using
`scripts/provision-org.ts` against the production database — either
directly, or to fulfil a self-service request submitted from `/account`
(ADR-008 Phase 10's admin-approved request flow). Everything else about
running a shared workspace — invitations, members management, feature
toggles, the activity log — is self-service in the app; creating the
org workspace itself is the deliberate operator step this doc covers.

## When to use

The default sign-in flow already gives every user a personal workspace
(IODAI use case). Use this CLI to set up a **shared** workspace
(HYC use case), where multiple scorers collaborate on the same series.

## HYC workflow

1. **Each panel member exists as a user.** The CLI looks members up by
   email in step 3, so the user row has to exist first. Two ways to
   get there:

   - **Ask them to sign in once.** The magic-link flow creates the
     user row and a personal workspace as a side effect.
   - **Pre-create the user.** Useful when you want them on the panel
     before they've ever signed in, or for setting up the workspace
     the moment a new scorer is onboarded:

     ```bash
     pnpm provision-org pre-create-user alice@example.com --name "Alice Adams"
     ```

     `--name` is required — it's what shows up in the workspace
     switcher and on the panel's member list until the user updates
     it themselves. Pre-created rows match the sign-up hook exactly
     (user row + `My Workspace` personal workspace + owner
     membership), so when Alice later requests a magic link Better
     Auth recognises the email and signs her straight in — no
     duplicate, and the panel membership added in step 3 is already
     waiting.

2. **Create the workspace.**

   ```bash
   pnpm provision-org create-org "Howth Yacht Club" --slug hyc
   ```

   **Name it after the club or class, and slug it with the acronym.**
   The name is public — it heads the workspace's `/p/{slug}` index and
   its competitor index, and titles those pages — so it should read as
   the organisation whose results these are, not as the group of people
   who score them. `--slug` is optional, but a derived slug spells the
   whole name out; pass the acronym the club is known by, since it is
   the `/p/hyc/...` segment every published URL carries. Slugs are
   URL-safe and unique across the platform.

   The new workspace gets the same two sample series a personal
   workspace gets at sign-up, in a *Samples* category, so the panel's
   first sign-in lands on a populated list. In a club workspace the
   samples — and any feature demo seeded later — take the workspace's
   name as their venue. Pass `--no-samples` for a
   workspace that will only hold ingested archives (ADR-010).
   `fulfil-request` seeds them the same way and takes the same flag.
   A workspace created empty — before creation seeded them, or with
   `--no-samples` — can be backfilled; it is skipped if it already
   holds any series:

   ```bash
   pnpm provision-org seed-samples --org hyc
   ```

   Got the name wrong? `rename-org` fixes it:

   ```bash
   pnpm provision-org rename-org hyc "Howth Yacht Club"
   ```

   It changes the display name only — the slug, and so every published
   URL, stays put. Public pages read the name live, so the corrected
   name appears on them at their next request. A wrong *slug* is not a
   rename: the published URLs already carry it, so move it with the
   redirect table (ADR-011) or, before anything is published, delete and
   re-create the workspace.

3. **Add each panel member.**

   ```bash
   pnpm provision-org add-member hyc alice@example.com --role owner
   pnpm provision-org add-member hyc bob@example.com
   pnpm provision-org add-member hyc carol@example.com
   ```

   Roles are `owner`, `admin`, `scorer`, `recorder`, or `member` —
   defaults to `member`. A `scorer` runs race days (races, starts,
   finishes, publishing) without changing series setup; a `recorder`
   submits a race's finishes for a scorer to review, and changes nothing
   directly (the `finish-submissions` feature below).

4. **Panel members switch into the workspace.** From their
   `/account` or any signed-in page, the workspace switcher in the
   header now shows both their personal workspace and the HYC one.
   Pick HYC and the rest of the app reorients onto the shared series
   and FTP credentials.

5. **Move existing series in.** A panel member who's been scoring in
   their personal workspace can copy any series across using the
   "Copy to another workspace" card on the series Settings tab. The
   personal-workspace original stays intact — copy rather than move
   so a botched move is recoverable.

## Other operations

```bash
pnpm provision-org list-orgs
pnpm provision-org list-members hyc
pnpm provision-org set-role hyc bob@example.com admin
pnpm provision-org remove-member hyc carol@example.com
```

`list-orgs` lists every club workspace, oldest first, with its slug,
member count, series count and creation date — the check that a club
asking for a workspace isn't already here under another name. Personal
workspaces are left out; `--all` includes them, each named by its owner.

`list-members` works with either the slug or the org id. The id is
useful for support — it appears on the `/workspace` page and in the
workspace-switcher data attributes.

### Personal workspaces

Personal workspaces are single-user: the app refuses invitations to them
on both create and accept, and `/workspace` doesn't render the Members
card there at all — membership isn't a concept on a workspace that holds
one person. Someone who wants co-scorers requests a club workspace from
`/account`, and fulfilling that request is the approval step this whole
document exists for.

That means clearing one out is an operator job — deliberately, since it
should only ever come up for the workspaces that picked up members before
invitations were blocked. They're awkward to address by hand, though:
every one is named "My Workspace" and the slug is derived from a user id
you don't have. Resolve one from the owner's email:

```bash
pnpm provision-org personal-workspace mary@example.com
```

That prints the slug, the roster, and any pending invitations. To clear
out members who joined before the guard existed, feed the slug back to
the usual commands:

```bash
pnpm provision-org remove-member u-usr_1234567890ab bob@example.com
pnpm provision-org cancel-invitations u-usr_1234567890ab
```

Removing a member takes away their access to the workspace; it doesn't
touch their own account or their own personal workspace. If they were
scoring a series that ought to survive, get the owner to copy it to a
club workspace first ("Copy to another workspace" on series Settings)
— removal leaves the series where it is, reachable only by the owner.

### The public directory

Every club workspace appears in the public directory at `/p/` (and its
JSON twin, `/p/index.json`) as soon as it has published something —
listing is **on by default**, since the results are already public and
every club workspace is one we onboarded. Personal workspaces are never
listed. An owner or admin can opt out, and set the one-line description
shown under the workspace's name, from the **Public directory** card on
`/workspace`; opting out stops the directory advertising the workspace
but leaves every published page live at its own URL. Both settings live
in `organization.metadata` (`directory.unlisted`,
`directory.description`), not in the feature table below — this is not a
feature gate. When onboarding a club, mention the card so they know
they are listed.

### The venue position

A workspace can say where its club sails from, on the **Venue position**
card on `/workspace`. It is also in `organization.metadata` (`position`).
A new series starts with a copy of it, the directory shows the club there
on its map, and the club's public page gives it to search engines.

Choosing a built-in club logo as the workspace's logo sets the position
too, when the
[canonical logo set](https://github.com/sailscoring/canonical-logos)
records where the club is and the workspace has none.

## Support access

A scorer asks for help with a series in a workspace you are not a member
of. The options, least to most privilege, are: they send the `.sailscoring`
file; they send a published or Preview link (the footer's "Open in Sail
Scoring" carries the series); they invite you as a `member` and remove you
afterwards; or you let yourself in. Prefer them in that order. The last is
the only one that works without the scorer doing anything, which is why it
exists and why it is the most deliberate of the four — it is a paved path
with an audit trail, not a mechanism for standing access.

```bash
pnpm provision-org:prod support find alice@example.com
pnpm provision-org:prod support join hyc mark@example.com --reason "standings query"
pnpm provision-org:prod support list
pnpm provision-org:prod support leave hyc mark@example.com
```

`find` maps the requester's email to their workspaces — name, slug, their
role, series count — which is step one of every support interaction.
`join` inserts a real `member` row for you (read-only unless you pass
`--role`, which you should have a reason for) together with a
`support_grant` row that records the reason and the expiry, and writes a
`support.joined` entry in that workspace's activity log. A cron
(`/api/cron/sweep-support-grants`) runs at 04:00 and 16:00 UTC, removes
the membership of any grant whose time is up and logs `support.left`;
`leave` does the same at once. `list` is the question "am I still sitting
in anyone's workspace?" — review it periodically, and `--all` shows the
history.

**Run `leave` when you are finished; don't rely on expiry.** Access ends at
the first sweep after the time is up, so a grant can outlast its `--hours`
by up to 12 hours, and by 12 more if Vercel misses a run. The default of 11
hours keeps a grant inside the 24 hours the privacy policy gives. If you
agreed a longer period with the workspace, pass `--hours` 13 below it; if
you agreed a shorter one, only `leave` will keep to it. `join` prints when
access is expected to end, and the activity entry says the same.

The practice, in order of importance:

- **Read-only by default, time-boxed, and logged.** Every grant expires
  (at the first sweep after 11 hours, unless you say otherwise) and every
  join and leave is visible in the target workspace's activity log. That
  visibility is what separates support access from the maintainer quietly
  adding himself, and it is what the privacy policy discloses.
- **A grant only ever owns the row it created.** `join` refuses if you are
  already a member, however you got there; `leave` refuses to touch an
  ordinary membership (use `remove-member`). If the workspace's owner
  removes you from the Members card mid-session, the grant closes as
  `member-removed` on the next sweep rather than pretending otherwise.
- **This is not a security control.** Anyone holding the production
  database URL can bypass all of it. Its value is that deviation is
  visible by absence: a support session with no activity entry looks
  wrong to anyone reading the log later. Do not go around it.

## Feature gating (experimental features)

Some features are kept behind a gate (#155) because they're experimental
and may be **removed** later. Gating them to a chosen set of workspaces
keeps the audience small and enumerable, so a feature can be withdrawn
with a clear explanation to a known group rather than silently pulled
out from under everyone.

The current gated keys are:

| key | default | what it unlocks |
|-----|---------|-----------------|
| `sailwave-import` | off | the "Sailwave export" option in the home Import dialog |
| `sailwave-export` | off | **Export to Sailwave…** on the series ⋯ menu (and its `S` shortcut), #516: downloads the series as a Sailwave `.blw` — fleets, entries, ratings, starts, finishes and codes, the discard profile — so a scorer wary of depending on the app has Sailwave as a fallback at any moment. Only scoring inputs travel and Sailwave rescores from them; anything Sailwave cannot express (sub-series, split-fleet rounds, per-race discard policies and multipliers, custom NHC parameters, ORC) is listed before the download. Off by default: it is an adoption aid we may retire, so the audience stays known. |
| `spreadsheet-export` | off | **Export to spreadsheet** on the series Actions menu (and its `⇧X` shortcut), #779: downloads the whole series as an Excel `.xlsx` workbook for analysis — About, Fleets, Competitors, Races, Finishes (the sheets as entered), Results (one row per competitor per race per fleet, as scored: points, discards, rating applied, elapsed and corrected times, NHC/ECHO working) and Standings. Scorer-side and complete, like a `.sailscoring` file; one-way, nothing reads it back. Hidden on as-published archives. Self-service. |
| `csv-finish-import` | off | the per-race "Import CSV" finish-sheet control |
| `schedule-import` | off | **Import schedule…** in the Races tab's Add race menu (and its `t` shortcut): reads a .csv/.xlsx with one row per race — date (required, typed dates read day-first), optional name and race number, and the guns either in one Start column run through the default start sequence or in a column per fleet (blank or a dash sits that fleet out, ASAP/TBC is a start with no gun time). Appends the races with their starts in one go; rows that can't be read are named and left out. Off by default while the column conventions are proven against real club schedules. |
| `racesense-import` | off, operator-managed | the Races tab's **Import from RaceSense** button (and its `i` shortcut): reads a Vakaros RaceSense regatta export — a workbook with a sheet per race — and offers each sheet against the race it matches, ticking only races with nothing in them yet. Also unlocks the **Publish RaceSense track data** toggle on the series Publishing card (off by default per series): with it on, the per-race tables publish the export's finish/elapsed times, distance sailed, average and max speed, and DTL at the start as sortable columns. The same gate puts the track data in front of the scorer, published or not: a count per sheet in the import dialog, a badge per race on the Races tab, and a marker on each finish row that opens the boat's figures. Operator-managed (never on the self-service card): the export format is still being learned from real championship exports, so the audience stays one event at a time. |
| `ftp-upload` | off | the **Your website** card on a series' **Publishing** tab (a remote path per page; editing it needs manage-workspace) + the Workspace-settings FTP-servers card. With it on, publishing a page on Sail Scoring also uploads it, server-side through the scupper relay, to its FTP path — there is no FTP-only publish |
| `logo-library` | **on** | the Workspace-settings **Logo library** card (the workspace's own logo, upload + manage logos, per-workspace default venue/event logos, copy a logo from another workspace you belong to) **and** the **Library** picker on a series' venue/event logo fields, drawing on both the workspace's own logos and the built-in canonical set served from `logos.sailscoring.ie`. On by default — the canonical set makes it useful to every workspace out of the box. |
| `nhc-parameters` | off | the per-fleet **Configure…** custom-NHC dialog (NHC scoring with stock parameters stays available to everyone) |
| `echo` | **on** | ECHO as a per-fleet scoring system **and** the "Irish Sailing ECHO" source in the Competitors **Update handicaps** dialog (pulls ECHO handicaps from the national Irish Sailing ratings list, matched by sail number). On by default because the seeded sample club-racing series uses ECHO fleets. |
| `irc-rating` | **on** | IRC as a per-fleet scoring system **and** the "IRC TCC (international)" source in the Competitors **Update handicaps** dialog (pulls TCCs from the worldwide IRC ClubListing, #168) |
| `rya-py` | **on** | PY (Portsmouth Yardstick) as a per-fleet scoring system **and** the "RYA Portsmouth Yardstick" source in the Competitors **Update handicaps** dialog (sets each class's PY number from the RYA's published list and tidies class names, matched by boat class). On by default. |
| `vprs` | off | VPRS as a per-fleet scoring system **and** the "VPRS TCC" source in the Competitors **Update handicaps** dialog (pick a club, then pull each boat's TCC from that club's published `vprs.org` listing, matched by sail number, #175). Off by default — VPRS is new and not yet reconciled against real published results, so the audience stays small until it's proven. |
| `ytc` | off | YTC (RYA Yacht Time Correction) as a per-fleet scoring system, with each boat's YTC number entered by hand, from a CSV column, or from a Sailwave fleet imported as YTC; **and** the "YTC numbers" source in the Competitors **Update handicaps** dialog (pull each boat's spinnaker or white-sail number from the RORC's public YTC listing, matched by sail number, #732). Off by default: new, and proven against one club's published results (Mayo Sailing Club's 2026 Cruisers YTC series) before a wider audience. |
| `orc` | off | ORC as a per-fleet scoring system **and** the "ORC certificates" source in the Competitors **Update handicaps** dialog (imports whole certificates — expiry, CDL, ratings, time-allowance matrix — from the ORC active-certificates database per country and family, matched by sail number, #429). Turning it on for the first time seeds a worked demo — **Sample ORC Series 2026**, real certificates with a different scoring option per race (APHT, a wind band, a constructed course on performance curves, an RC scoring wind) plus an IRC comparison fleet — into the workspace's *Samples* category; seeded once, never re-seeded if deleted. Off by default — being proven against the HYC Autumn League 2026 before any wider audience. |
| `follow-on-series` | off | the **Create follow-on series…** action on the series-list row menu (#201): rolls a finished series into the next one of the season — same settings, fleets, and competitors, no races — with each boat's NHC/ECHO starting handicap seeded from its TCF after the source's last scored race, and the lineage recorded (`previousSeriesId`, shown as a "carried forward from" note on the new series' Competitors tab). Off by default until the rollover semantics are proven against a real season. |
| `fine-grained-roles` | off | the **scorer** option in the Workspace-settings **Members** card role selects (invite + per-member), #202. Only the *affordance* is gated: role enforcement is always on, so a `member` is read-only and any assigned `scorer` (read + race-day operations: races, starts, finishes, publishing) is already honoured server-side — this flag just controls whether the workspace can hand the scorer role out from the UI. Off by default while the role set beds in. |
| `sub-series` | off | the **New sub-series** button and the **Sub-series** management panel on a series' **Races** tab, #203: define named **selections of races** inside one series (e.g. a Frostbite Winter + Spring, or a Tuesday series and a Saturday series), each scored independently — its own standings (a selector on the **Standings** tab), discards (the series discard rule applied to the selection's race count, or a rule of the sub-series' own chosen under **Discards** in its editor: no discards, or a threshold list of its own), entrants (a boat absent from a selection isn't in it), and published page (`/p/{ws}/{series}/{sub-series}/{fleet}`). Selections may overlap and a race may belong to several. For NHC/ECHO, each sub-series computes its own progressive chain over its own races; an optional **continue handicaps from** another sub-series carries the chain forward explicitly. Only the *authoring* UI is gated: a series that already has sub-series renders, scores, and publishes them regardless; when the feature is off, a series carrying sub-series shows a hint on its **Settings** tab pointing at this toggle (#280). Off by default until the model is proven against a real season. Turning it on for the first time (self-service) seeds a worked demo — **Sample Club League 2026** — into the workspace's *Samples* category so the scorer has a live example to explore (#256); seeded once, and never re-seeded if deleted. |
| `combined-pages` | off | **+ Add page** on a multi-fleet series' **Publishing** tab (#255): publish several fleets' results as sections of **one page** — an all-fleets "Overall" page (typically standings only), or a multi-method class page (e.g. one "Puppeteer" page carrying its Scratch and HPH fleets in full detail); a single series-level toggle ("Publish a page for each fleet", under Settings for all pages) switches the standalone fleet pages off so the combined pages **replace** them. Also unlocks the per-page **Show a race grid** option (#604), which opens a full-detail page's race tables one at a time from a grid of fleets and races. Only the *authoring* UI is gated: a series that already carries group config keeps rendering and publishing it, like `sub-series`; when the feature is off, a series that carries such config still lists its pages and shows a hint on its **Publishing** tab pointing at this toggle (#280). Off by default while the page composition proves out. |
| `competitor-identity` | off | the **public** side of the cross-series competitor-identity spine (#212, #217): the public **competitor index** (`/p/{ws}/competitors` — searchable by name and sail number, filterable by year), each competitor's public **timeline** (every series they entered, with results and ranking over the years), and the index link on the public results listing — all read off the identity link (`competitors.identity_id`) the reconcile pass populates. Off by default and introduced for IODAI first — a one-design junior class whose ~180-series corpus back to 2009 makes the timeline the showcase. Invisible and inert in every other workspace. Identity is workspace-local: excluded from the `.sailscoring` file format and public JSON export, re-derived by the reconcile pass. Pages are noindex (shareable by link, out of search engines). |
| `competitor-identity-crew` | off | extends the identity spine to the **crew** slot (#348). Without it, the reconcile pass reads people out of a competitor's primary names only, so on a two-person dinghy the helm accrues a sailing history and the crew accrues nothing: a sailor who only ever crews gets no identity, no timeline, and no career arc, and one who helms some seasons and crews others shows half a record. With it on, everyone in a row's crew field is a person the pass can recognise across series. Crew names are messier than helm names, so unrecognisable cells (bare first names, initials, `???` / `TBD`) are skipped rather than turned into identities, and a cell naming several people is split. Crew do **not** accrue ranking points — whether they should is a scoring-policy question for the club, so the ladder keeps crediting the primary slot only. Gates the automatic pass only: an as-published archive manifest that names crew applies regardless. Inert where no crew is recorded, so a single-handed class sees nothing either way. Enable alongside `competitor-identity`; off by default because switching it on changes which identities exist in an already-adopted corpus. |
| `prizes` | off | the **Prizes** tab on a series (#240): named awards, each an eligibility predicate (conditions over subdivision-axis values, fleet, and maximum series rank) plus a places count, allocated live from the series standings (top N eligible by rank, with warnings for empty fields, short awards, and ties at the cut). Also unlocks the published **prize sheet** page (`/p/{ws}/{series}/prizes` — one more tickable row in the Publish dialog, disambiguated to `{series-slug}-prizes` on a shared slug) and prizes in the public JSON export. The server gates *publishing* too: a prize list imported into an ungated workspace is kept but stays unpublished. Off by default while the predicate model proves out against real NoRs. |
| `custom-scoring-codes` | off | the **Scoring codes** dialog (#717), opened from a line under the A5 choice on a series' **Scoring** card (and on a split-fleet series' non-finishers setting): the escape hatch from the RRS codes. A series may change how DNC, DNS, OCS, NSC, DNF, RET, DSQ, DNE, UFD and BFD score (the place after the series entries, the boats that came to the starting area or the finishers, plus N; the same as another code; a fixed number of points; capped at DNF or not; discardable or not) and ZFP's percentage, and add codes of its own — one that replaces the result (TLE) or one that adds points to the finishing place (a tally penalty). SCP, DPI and RDG stay decided per boat. The series' codes appear in the finish-sheet menus and the penalty dialog, and published pages list every code that differs from the RRS. Only the *editing* is gated: a series that already carries codes scores, publishes and offers them on the finish sheet regardless, and its Scoring card says so with a pointer to this toggle. Self-service and off by default: the RRS codes are the default, and only a scorer whose sailing instructions say otherwise needs it. A workspace with DBSC's A5.3 variant (DNC scored from the starting area) has it as a changed DNC, so wants this on to see or edit it. |
| `custom-columns` | off | the **Results columns** dialog (#718), opened from a line at the end of a series' **Competitor fields** card: the escape hatch from automatic results columns. A series sets its own list of columns — the order of its competitor columns (Rank among them), each one's title (up to two lines) and the tables it is on (standings, race results, entry list), whether an empty one still prints, how person columns show several names, and which scoring columns are hidden or retitled — and adds **custom fields** (text fields it names, one value per competitor) from the same card, the competitor dialog and CSV import. With it on, a new Sailwave import takes the file's published columns and turns its unmodelled published fields (never personal data) into custom fields. Only the *editing* is gated: a series that already has its own columns or custom fields publishes them regardless, and its card says so with a pointer to this toggle. Self-service and off by default: automatic columns are the default, and only a scorer whose organisers expect a particular layout needs it. |
| `page-notes` | off | an explanatory **note on a published page** (#511): free text a scorer writes in Preview or from **Edit page…** on the Publishing tab, rendered above the results as an editorial block. Two slots — one note on every page of a publication, one per page — with plain text, `[label](url)` links and bare URLs, and nothing else. Notes travel in the `.sailscoring` file (v46) and in the published `.sailscoring.json`, so an import and the spectator viewer keep them. For the cases figures cannot state themselves: a fleet assignment that deliberately does not reconcile with the standings, "corrected 16:40 — Q1 finish order revised", a reconstructed archive's stated delta with a link to the originals. Off by default while the shape proves out; a workspace with it off publishes exactly what it published before. |
| `schedule-page` | off | the published **race schedule** (ADR-014, Decision 4; #692) — a Schedule page at `/p/{ws}/{series}/schedule` (disambiguated to `{series-slug}-schedule` on a shared slug), one more page on the Publishing tab and in the Publish dialog: the series' races by date, grouped by month, sailed or not, with each start's gun time and fleets and a link to the results of a sailed race. Its JSON is the published results API's `schedule` resource, which changes only when the page is ticked. It can be published before the first race and before any entries, so the schedule can go up when the season's races are generated. Off by default because every series has races, so an ungated page would join every workspace's next publish unasked. |
| `entry-list` | off | the published **competitor list** (#423) — the entry list, at `/p/{ws}/{series}/entries` (disambiguated to `{series-slug}-entries` on a shared slug), as one more tickable row in the Publish dialog and in Preview. Columns come from the series' enabled competitor fields, each suppressed when no entry fills it; nothing on the page is derived from results. It is the only page a series with **no races yet** can publish, which is the point of it — an event wants its entry list up in the run-up. Off by default because every series has a roster, so an ungated version would add a page to every workspace's next publish unasked. The page also prints as the **starters checklist** (one table per start, a tick box per boat) from a footer button, so a club whose race team wants the sheet needs this on. |
| `rrs-import` | off | the **Import to rrs.org** side of the Competitors-page Import dialog (#260): push the competitor list to a racingrulesofsailing.org event via its competitor-import API — either alongside a CSV import (relaying email / phone / MNA-number columns that Sail Scoring itself never stores) or push-only from the current listing. The event UUID and division-source mapping are remembered on the series. With the flag off the button stays "Import CSV" and behaves exactly as before. Off by default while the integration proves out against real events. |
| `competitor-reconcile` | off | the **in-app** reconcile surface (#212, #221): the **Competitors** tab on the workspace home and the `/workspace/competitors` page — the review queue (merge suggestions + long-arc flags), combine-with-undo, cluster split, rename — plus the `/api/v1/competitor-identities` endpoints behind it. Separate from `competitor-identity` so the public competitor pages can be live independently of the in-app correction tooling. Off by default. |
| `rankings` | off | the **Rankings** tab on the workspace home (#209): cross-series season ladders — each a saved bucketed best-N config (e.g. Nationals place + two best regionals), computed on demand over the selected series and grouped by competitor identity — plus each ranking's optional public page (`/p/{ws}/ranking/{slug}`, per-ranking toggle, computed over published series only). Requires the identity spine to be meaningful: enable `competitor-identity` (and normally `competitor-reconcile`) alongside it. |
| `multi-person-fields` | off | the per-field **Allow multiple** checkboxes in the **Competitor fields** card on a series' **Settings** tab (#316): open the primary identifier, Owner, Helm, and/or Crew to **several names per entry** — co-owned boats ("J. & M. Murphy" syndicates), offshore co-helms, full keelboat crews. With a field ticked, the competitor dialog gains an add-a-name button for it, and a spreadsheet import keeps every column mapped to that field (plus splits `<br>`/newline/semicolon-separated names within one cell); untick and it behaves as a single value again. A spreadsheet import ticks the box itself when several of its columns are mapped to one person field — an entry list spreading a boat's owners over `Owner`, `Owner 2`, `Owner 3` — stating the change in the mapping step; with the feature off it stays refused, since there would be no UI to undo it in. Only the *entry affordances* are gated — stored multi-name entries always render (stacked in tables, joined with an ampersand in one-line contexts like finish entry), so switching a field back to single never hides or truncates existing data. Gender and age apply to the primary person and are cleared when a primary carries more than one name; nationality is unaffected (national letters attach to the boat). Off by default — most scorers run single-helm or two-person classes and never need the affordance. |
| `results-status` | off | the results lifecycle (Provisional vs Final, #291): the **Mark as final** button + status chip on the **Standings** tab (a checklist dialog asserting the RRS 90.3(e)-grounded conditions — protest/redress time limit passed, nothing pending with the PC, nothing else outstanding), the **Protest time limit** card on series **Settings** (minutes after each race's / the day's last finisher, per the SIs), the last-finisher line on the race page (auto from timed finishes, manual entry otherwise), and the race-day recency strip on the **Races** tab ("Last finisher … · protest time limit until …"). A final series is read-only until reopened from its banner, and published pages stamp **Final results** instead of provisional-as-of on the next publish. Only the *affordances* are gated: a series already marked final keeps its badge, banner, and read-only enforcement regardless. Off by default while the lifecycle proves out against a real season. |
| `split-fleets` | off | The **Split Fleets** tab on a series (docs/design/split-fleets.md): the guided qualifying/final championship workflow — seed qualifying fleets, reassign by rank each day, split into Gold/Silver/Bronze, medal races, publish the championship standings + rolling assignment lists. Creates ordinary fleets/races/starts, so data survives the gate being turned off. First enable seeds a complete worked championship ("Sample Championship 2026") into the workspace's Samples category. Off by default and not self-service: enable per-workspace for championship events; no GA until the format has been validated against a real event. |
| `world-sailing-id` | off | the **World Sailing Sailor ID** (#362) — the free identifier tied to a sailor's World Sailing profile, required for entry to most international events. Unlocks the **World Sailing ID** competitor field (a checkbox on the **Competitor fields** card, then a column and a dialog input), the **Seeding rank** field alongside it, and **Check Sailor IDs** — a batch lookup against World Sailing's datafeed reporting each ID as valid, valid but spelled differently, a mismatch against the name/nation we hold, unknown, or malformed, with an offer to fill blank nationalities from what World Sailing returned. A seed ranking from an organising authority arrives as a **Seeding rank** column on the entry list import, which the Split Fleets initial assignment then orders by. **The ID is per person and is recorded for the primary sailor only** — a keelboat's crew have nowhere to put theirs. Published results show it as a link to the sailor's World Sailing biography when the field is enabled, and the public JSON export carries it. Off by default: inert at a club, where nobody holds a Sailor ID. |
| `race-scoring-options` | off | the per-race **scoring options** dialog (#342) — reached from a race's header chip or its row in the **Races** tab — plus the badges the races list shows and the marks and legend the standings carry. Sets how much a particular race counts, as a NoR or SI may specify it: **must count** (never discarded, the centrepiece race), **discard first** (taken before any other when discards are selected — a practice race, dropped once real racing starts), and a **weighting** (×2 for a trophy race, ×0.5 for a lesser one; non-integer values allowed). Weighting a race up does not protect it from discard — an SI that wants both says both — and the weighted score is what discard selection and the RRS A8.1 tie-break compare. Only the *authoring* UI is gated: a series that already carries options scores, displays and publishes them regardless, so switching the feature off never silently changes anyone's standings. Off by default while the options prove out against a real NoR. |
| `race-management-metadata` | off | the **race record** (#338/#339): a per-race dialog — reached from the record line in a race's header, **Race record…** on its row in the **Races** tab, or `r` — holding the **conditions** the race was sailed in (wind as a min/max range in knots plus a 16-point direction, and a free-text course/tide note) and the **race management team** that ran it; plus a **Race management team** card on series **Settings** holding the event's *standing* team. The two levels are deliberately independent — no inheritance, no override — so a regatta uses the standing team, a club series with a rotating duty uses the per-race one, and a series that fills in both shows both. Roles are World Sailing's Race Management Manual vocabulary, fixed in code and race-management only (no jury titles): a club's "OOD" is a **Race Officer** and the person recording finishes is a **Recorder**, so two names for one job can't both appear. **Officials are published opt-in per series** — the **Publish the race management team** switch on that card is off by default, and while it is off no team reaches a published page *or* the JSON export embedded in it. Conditions publish regardless (they describe the racing, not a person). Only the authoring surfaces and the published display are gated; a series that already carries a record keeps it in its file and export. Off by default. **Revisit when ORC work starts:** wind is a *scoring* input for ORC performance-curve scoring, not just a display field, so a gate hiding the wind inputs would then be hiding a required input — at that point either split the gate or default it on. |
| `proportional-discards` | off | **Alternative discard rules** (the key keeps its first name): two more **kinds** of discard rule on the **Scoring** card of a series' **Settings** tab, beside a threshold per step-up. *One per so many races* states the allowance as a proportion — "one discard for every three races sailed", "one third of the results are discarded" — as two numbers (the race count at which the first discard applies, and how many further races earn each one after that); the card reads back where the steps land so the setup can be checked against the sailing instruction it came from. Counted against races **sailed**, rounded down, and capped at the number of races sailed. *Count the best races* states it as the number of races that count — "the best 5 results", Sailwave's `s-5` — and each fleet discards the rest of the races it sailed; the card says what that gives the series' races as they stand. Either **replaces** the threshold list for scoring while set; the thresholds are kept so switching back loses nothing. Only the *authoring* UI is gated — a series that already carries a rule (a Sailwave `s-N` import sets one regardless of the gate) scores and publishes with it, so turning the feature off never silently changes anyone's standings. With `sub-series` on, both kinds are also offered for a sub-series' own rule in its editor. Off by default while the wording proves out against real sailing instructions. |
| `high-point-scoring` | off | **High-point scoring**: the **Points** choice on the **Scoring** card of a series' **Settings** tab (and the setup wizard's scoring step) — *Low point* (RRS Appendix A, the default) or *High point*, where a boat scores for the boats she beats, a race she misses scores 0, and the highest total wins. High point offers two formulas: *Boats beaten* (1 point for finishing and 1 for each boat beaten, with an option of a point for coming to the start — HalSail's "HP scoring", which Bray SC's dinghy series use) and *CHIPS3* (ISORA's season). The **Scoring codes** dialog gains a *counts toward the fleet size* checkbox per code, so ISORA's DTP can count. Operator-managed (not self-service) while ISORA and Bray SC are the only series that score this way. Only the authoring UI is gated: a high-point series scores and publishes high point with the gate off, and its card states the system. |
| `race-fleet-membership` | off | **Race-by-race fleets**: a boat's fleets can differ from race to race — out of a two-handed division for a race sailed crewed, or into a new class from the race it was re-classed. A race's **Ratings** tab becomes **Ratings & fleets** (**Fleets** in a scratch series) with a box per boat per fleet and *+ fleet*; a finished boat's row menu on the finish sheet toggles each fleet; the competitor dialog gains *Changes by race…*, a grid of races × fleets with *From race … on* for a re-classing. A boat out of a fleet for a race takes no place in that fleet's race and scores it as not sailed there (0 in high point, entries + 1 in low point), shown as a dash. Self-service, off by default. Only the authoring UI is gated: a series that has changes scores and publishes with them, and the finish sheet shows a fleet a boat is out of struck through, with the gate off. Needs two or more fleets. |
| `per-race-certificates` | off | **Primary and secondary certificates**: a boat holds its primary IRC TCC and a secondary beside it, and each race declares which it scores on (ISORA NoR 6.2). Update handicaps' certificate dropdown defaults to *Keep both* for a boat the listing gives both; the competitor dialog gains *IRC secondary TCC* with the races declared on it and a re-issue warning; each IRC row on a race's **Ratings** tab offers *Primary · Secondary · Other…*, with *Declarations…* to tick the boats on their secondary in one go. A declared race scores on the secondary the boat holds when it is scored. Self-service, off by default. Only authoring is gated: a series with declarations scores and publishes them with the gate off. The race tables' optional *Certificate* column (P/S) is in Results columns regardless. |
| `connected-apps` | off | **outside apps acting for the workspace's members** (ADR-016): with it on, a member can connect an app such as an ORC course-plotting page to this workspace through the OAuth consent flow, and the app can then use the authenticated public API (`/api/public/v1`) as that member, never beyond their role and only within the scopes they approved. Without it the workspace isn't offered at consent, and turning it off cuts every connected app off from the workspace at once (their grants come back into force if it's turned on again). The CLI's device sign-in is not affected: it isn't an outside app. Operator-managed: we switch it on workspace by workspace, on request. Apps themselves are registered with `pnpm oauth-client`. |
| `finish-submissions` | off | **finish sheet submissions** (#671): a recording of one race's finishes, made by someone who may not be the scorer and held beside the race until a scorer applies it into the finish sheet or dismisses it. Unlocks the **`recorder`** role in the Members card role selects (`read` + `submit-finishes`: sees the workspace as a member does, submits finishes, changes nothing directly); the **Record finishes** page (`/workspace/record`, a workspace tab, `g f`, for anyone who can submit) for taking a race's finishes down on the same Finish tab a scorer uses, or importing a spreadsheet; the **waiting submissions** panel on a race's Finish tab, where a scorer reviews each one against the current sheet and applies or dismisses it; and the public API's `submissions` scope and calls (`/api/public/v1/races/{raceId}/submissions`), so a race-day app can submit for its signed-in user — which also needs `connected-apps`. Scorers, admins and owners can submit too. |
| `mixed-laps` | off | **mixed laps in one race** (#693): a **Laps** column on a race's Finish tab — and on the recorder's Record finishes sheet — for a fleet in which slower boats sail fewer laps than the rest (Bray's mixed PY start, where the Hansas sail one lap of two). Each finish records the laps the boat sailed; the full course is the most laps any boat in the fleet sailed, and a boat on fewer has its elapsed time scaled up to it before correction (`elapsed × full ÷ sailed × TCF`). Applies to every time-on-time fleet — PY, fixed TCF, IRC, ECHO, NHC — and the progressive systems work out the next handicap from the scaled time. A fleet scored on finishing order, or ORC time-on-distance / performance curve, is warned about rather than scaled. Published per-race tables show a Laps column where the counts differ, and the published results API carries `laps`. Only the *authoring* surface is gated: a race that already carries lap counts scores and publishes with them regardless. Off by default — most fleets always sail the full course. |
| `voice-recording` | off, operator-managed | **finishes by voice** (ADR-017, a proof of concept; `docs/design/voice-recording.md`): **Take finishes by voice** on a race's **Record finishes** page — a one-off download of the listening engine to the phone, then a listening screen that takes the caller's sail numbers down as lines of the same finishing order, with **Now**, **Undo** and **Lock**; lines the app wasn't sure of are settled afterwards with the call played back. With it on, the Record finishes page also opens with no signal once it has been opened with one, keeps its sheet on the phone across a reload, and submits a sheet taken with no signal when there is one. The recording goes to the scorer with the sheet unless the recorder switches that off: the review of the submission plays the call behind each line, and the race's Finish tab lists its recordings until they are deleted, 90 days after the series' last race. Needs `finish-submissions`, whose page it lives on, and a build that has the listening engine (`pnpm voice:sync`). Off by default and turned on a trial at a time: nothing has yet heard a real caller. |

**Archivist credentials (ADR-010).** A class archive repo's CI pushes
as-published series through `/api/v1/archive` with an API key whose user
holds the **`archivist`** role in the target workspace — `read` +
`archive-ingest` only, so a leaked key can touch nothing but that
workspace's (already public) archive. Provision: `provision-org
pre-create-user` for a per-repo service user, add it to the workspace with
role `archivist`, then `provision-token create … --workspace <slug>
--admin` (bulk ingests make hundreds of requests; a plain key's rate limit
429s mid-corpus). See `docs/design/as-published-archives.md`.
The Members card never offers `archivist` in its role selects — it is an
operator-provisioned machine role, not a human membership tier; a member
holding it shows read-only in the roster (with Remove still available).

**Default-on features.** Most gated features are opt-in (off until enabled),
but a feature can be marked default-on in `lib/features.ts` — on for every
workspace unless that workspace records an explicit opt-out. `echo`,
`irc-rating`, `rya-py` and `logo-library` are currently default-on. `disable-feature` records the opt-out;
`enable-feature` clears it again. An opt-out on the active workspace always
wins, even over a feature inherited from a club (Model B).

`lib/features.ts` is the source of truth for the key list and which are
default-on; `pnpm provision-org --help` prints the current keys too.

**Self-service.** Owners and admins now turn most features on and off
themselves from **Workspace settings → Features** (`/workspace`), so routine
"hide the Prizes tab for this club" requests no longer need an operator. The
CLI remains for enabling a feature on someone's behalf, for the audience
query, and for the **operator-managed** keys — those with `selfService: false`
in `lib/features.ts`, which never appear on the self-service card and can only
be flipped here. The operator-managed set is deliberately small:

| key | why operator-managed |
|-----|----------------------|
| `ftp-upload` | HYC-only; uploads go through the scupper relay |
| `competitor-identity` | cross-series identity adoption stays centrally controlled |
| `competitor-reconcile` | counterpart of the above; reconcile UX still bedding in |
| `competitor-identity-crew` | changes which identities exist in an adopted corpus |
| `rankings` | groups by the identity spine, so adoption travels with it |
| `split-fleets` | expert machinery pending real-event validation; audience stays enumerable |
| `racesense-import` | the export format is still being learned; turned on an event at a time |
| `high-point-scoring` | ISORA and Bray SC are the only series that score high point |
| `connected-apps` | outside apps reach only the workspaces we choose |
| `voice-recording` | a proof of concept that records volunteers' voices; turned on a trial at a time |

Every other key is self-service — including opt-in ones like `vprs` and
`prizes`: a workspace it's been enabled for can hide it again itself. Because
the self-service card lists effective features, a workspace can also switch off
a default-on feature (records the opt-out) directly. `selfService` is
orthogonal to `defaultOn` and to resolution — the CLI can still flip any key,
and `computeEffectiveFeatures` honours the metadata regardless.

**Turn a feature on / off for a workspace:**

```bash
pnpm provision-org enable-feature hyc echo
pnpm provision-org disable-feature hyc echo
```

These act on an existing club workspace and take one feature at a time.
To set features at the moment a workspace is created, pass a
comma-separated list to `create-org` (or `fulfil-request`):

```bash
pnpm provision-org create-org "Howth Yacht Club" --slug hyc \
  --enable-feature echo,ftp-upload
pnpm provision-org fulfil-request <request-id> --enable-feature echo
```

**Who has a feature (the audience query)** — run this before retiring a
feature to see exactly which workspaces would be affected:

```bash
pnpm provision-org list-feature echo
```

**Propagation (Model B).** A feature enabled on a *club* workspace is
visible both in that workspace and in the **personal workspace of every
member** — their own sandbox for the same feature. It does *not* leak
into other club workspaces a member happens to belong to. So enabling
`echo` on `hyc` turns it on for the HYC workspace and for each HYC
scorer's personal workspace, and nowhere else.

Feature commands follow the same production rules as the rest of the CLI
(see below) — they read `DATABASE_URL`, so be sure you're pointed at the
right database before enabling on a real workspace like `hyc`.

## Production usage

The CLI reads `DATABASE_URL`, and the three named scripts decide which
one: `pnpm provision-org` reads `.env.local` (the local dev loop),
`pnpm provision-org:test` targets the local container, and
`pnpm provision-org:prod` fetches the production secrets from Bitwarden
for the one run (see [account-admin.md](account-admin.md#production-usage)).
Never prefix a command with `DATABASE_URL=…` by hand — the Bash guard
blocks it, and the point of the `:prod` script is that it says out loud
where it is going before it goes there.

### Purging the public pages afterwards

The public `/p` pages are served from the public site snapshot in Blob
storage, and cached at Vercel's edge until something purges them. The app
rebuilds the snapshot and purges on every change it makes itself. A
command run from a terminal rebuilds the snapshot too, but it can't reach
the CDN. So `rename-org`, `enable-feature`, `disable-feature` and
`delete-org` end by printing the purge command for the workspace they
changed:

```bash
pnpm public-cache:purge:prod <workspace-id>
```

It takes ids, not slugs, so it needs only the Vercel token and works for
a workspace that has just been deleted (`--dry-run` prints the Vercel CLI
command instead of running it, `--directory` purges just `/p`). The same
goes for anything else that writes what `/p` shows from outside the app:
the publication backfills and `republish` print the command too. A
migration or a hand-run `db:psql` change doesn't refresh the snapshot, so
rebuild it first, then purge what it prints:

```bash
pnpm public-site:refresh:prod <workspace-id>…   # or --all
```

A daily cron rebuilds every snapshot anyway, so a missed refresh puts a
page right within a day; the command is for when a day is too long. After
a deploy that changes the snapshot's format, the first read of each
workspace builds its own, so `--all` only saves those first visitors the
wait.

## What Phase 7 deliberately left out (since shipped in Phase 10)

- **Self-service org creation.** Landed as the admin-approved request
  flow from `/account`, fulfilled with `provision-org fulfil-request`.
- **Invitations and members management UI.** Landed as the Members card
  on `/workspace` plus `/accept-invitation`.
- **Activity log.** Phase 7 captured `updated_by` on every mutable row;
  the per-series Activity tab and recency strips landed in Phase 10.

See [ADR-008](design/decisions/008-full-stack-transition.md) for the
full scope and rationale.
