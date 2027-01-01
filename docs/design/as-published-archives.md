# As-published archives — operations and migration

The decisions live in [ADR-010](decisions/010-as-published-archives.md);
implementation landed under #283. This doc is the operational side: how a
class archive is wired up, and — kept as a record — the runbook used to
migrate the production IODAI and DBSC corpora. **The migration has been
executed**: both corpora are as-published ingests and CI is armed on both
archive repos, so a push to an archive repo's main applies its series and
identity manifest.

## How an archive repo works

Each class/club has an archive git repo (`iodai-archive`, `dbsc-archive`,
`hyc-archive`, …) holding:

- **Captures** under `sources/` — the original published results (Sailwave
  HTML, Sail100 HTML, HalSail pages, PII-scrubbed `.blw`, and YR3 and
  spreadsheet printouts published as PDFs, each with its `pdftotext -layout`
  text beside it). `.blw` files are
  scrubbed *before* commit with `pnpm blw-scrub <file>` (drops DOB / email /
  phone / address rows; age stays).
- **`as-published.config.json`** — the whole per-class mapping: which files
  compose which series, under which pinned ids, published slugs, and fleet
  sub-paths — plus the ADR-011 folder pins: an optional `season` for the
  slug's folder (where "2025-26" can't derive from the slug) and `folders`
  labels giving interior folders their original event names (re-asserted on
  every ingest, like the slug). A new archive of `archive.halsail.com` pages
  (`source: 'halsail'`) sets `helmNames: true` on each series from its first
  ingest: without it a dinghy sailor is stored as "Unknown Competitor", and
  adding it later moves the competitor ids. Emitted by a repo-local script from whatever
  the repo already knows (IODAI: the `events/` definitions + `manifest.json`;
  DBSC: the per-year `catalog.json`).
- **`manifest.json`** (where the class has an identity spine) — the #218
  identity manifest; the ingest applies it and runs the scoped auto-pass.
- **`.github/workflows/as-published.yml`** — on push: check out the app repo,
  `pnpm archive-generate <config>`, then
  `pnpm cli as-published push <out> --workspace <slug>` with the workspace's
  archivist key. Everything is idempotent: unchanged documents no-op by
  content hash, ids are UUIDv5 of stable inputs, identity ids are
  manifest-pinned.
- **`published/`** and **`.github/workflows/mirror-published.yml`** — the
  other direction: a daily copy of what the workspace publishes *on* Sail
  Scoring, so the repo stays the whole record as the club moves over. See
  [Mirroring what the workspace publishes](#mirroring-what-the-workspace-publishes).

The toolkit (parsers, doc builders, generator, scrub) lives in the app repo
under `lib/archive-kit/` + `scripts/archive-generate.ts`, structured for a
future spin-out to `sailscoring/archive-kit`.

## Mirroring what the workspace publishes

Every archive repo gets this from the start, whether or not its club has
published anything on Sail Scoring yet. The job is a reusable workflow in the
app repo, `.github/workflows/mirror-published.yml`; the archive repo carries a
caller:

```yaml
name: mirror-published
on:
  workflow_dispatch:
  schedule:
    - cron: 17 5 * * *        # pick a different time in each repo
permissions:
  contents: write
  pull-requests: write
jobs:
  mirror:
    uses: sailscoring/sailscoring/.github/workflows/mirror-published.yml@main
    with:
      workspace: <slug>
    secrets:
      token: ${{ secrets.SAILSCORING_ARCHIVIST_TOKEN }}
```

It runs [`published mirror`](../cli.md#mirroring-a-workspaces-publications)
into `published/`, and if anything changed opens a pull request and merges it.

- The `permissions` block is needed: a called workflow can't have more than
  its caller, and the repos' default is read-only. The repo must also allow
  Actions to create pull requests, and allow rebase merging.
- It uses the archivist key the repo already has, which holds `read`. While
  the secret is unset the job succeeds having done nothing.
- The mirror is at `published/`, not under `sources/`: it is a record, not
  ingest input, and a change under `sources/` starts an ingest. Nothing in it
  is edited by hand.
- As-published series are left out, since the repo holds their source.
  Archived series and orphaned publications are copied like any other, and a
  publication taken down keeps its files.
- If a publication couldn't be copied, the rest are still merged and the run
  then fails. The next run tries it again.
- GitHub turns off the schedules of a public repo that has had no activity for
  60 days, and emails first. A quiet repo's job may need turning back on, in
  its Actions tab.

## Credentials

Per archive repo, two secrets:

- `APP_REPO_TOKEN` — read access to `sailscoring/sailscoring` (the CI checks
  the app repo out for the toolkit).
- `SAILSCORING_ARCHIVIST_TOKEN` — an API key whose user holds the
  **`archivist`** role in the target workspace only: `read` +
  `archive-ingest`, nothing else. The ingest and the mirror both use it. A leaked key can rewrite that workspace's
  as-published series (already public) and nothing more.

Provisioning: pre-create a service user (`provision-org pre-create-user
… --name "IODAI Archive"`), add it to the workspace with the `archivist`
role, then mint the key with **`provision-token create … --workspace <slug>
--admin`** — a bulk ingest makes hundreds of requests, and a plain key's
per-minute rate limit 429s mid-corpus (the CLI now retries with backoff, but
raised limits are the right shape). One key per repo, revocable
independently.

## Production migration runbook (executed; kept as a record)

Preconditions: this work deployed to production; migrations applied
(`as_published` columns, `as_published_results`, `managed_by`,
`archive-ingest` permission).

### IODAI (~170 series, URL stability is hard requirement)

The generated documents reuse the workspace's **existing series ids** (the
manifest's slug→UUID map — the same adopted ids in prod), so the ingest
*converts the live series in place* rather than creating a parallel set.

1. **Snapshot the public URL set** (before):
   `pnpm cli published list --workspace iodai --json > before.json` and dump
   each publication's pages (`published get`). Competitor slugs:
   `pnpm cli identity list --workspace iodai --json` (needs the workspace's
   `competitor-reconcile` feature, planned on for IODAI anyway), or scrape
   `/p/iodai/competitors` without credentials.
2. **Verify the config's slugs against prod**: every generated document's
   `publishedSlug` + fleet `subPath`s must match the live publication for
   that series id. The config derives them from the archive slugs (event
   slug + kebab(fleet)); fix any mismatch **in the config** before ingest —
   pinned slugs are data.
3. **Dry-run locally**: ingest the full corpus into a local workspace;
   eyeball a sample of pages against the captures; run the career-arc spot
   checks.
4. **Convert**:
   `pnpm cli as-published push ../iodai-archive/as-published --workspace iodai --convert`.
   Per series: races/finishes dropped, stored results in, re-published into
   the same slug; the identity manifest re-applies (identity ids and slugs
   are manifest-pinned, so competitor-timeline URLs are byte-stable) and the
   scoped auto-pass drafts the uncovered tail.
5. **Verify zero URL breakage**: re-dump the URL set and diff against the
   snapshot — the set must be identical. Spot-check timelines, the
   competitor index, and a handful of fleet pages.
6. **Arm CI**: set the two secrets on `iodai-archive`.

2026 IODAI events are untouched throughout: they're full-fidelity,
in-app-scored, and excluded from the config.

### DBSC (2022–2025; new page scheme replaces the reconstruction)

The as-published shape (one series per class × year, ~222 series, per-race
handicap detail preserved) deliberately replaces the 29 reconstructed
sub-series-composed series. Their URLs were never announced, so this is a
re-organisation, not a breakage:

1. Ingest the new corpus:
   `pnpm cli as-published push ../dbsc-archive/as-published --workspace dbsc`
   (new deterministic ids — no `--convert` needed).
2. Organise: categorise the new series per year (`cli series categorise`).
   They land archived automatically — a new as-published series always does.
3. Retire the reconstruction: unpublish, archive, and delete the 29
   old series (`cli series unpublish/archive`, then delete). Keep them until
   the new pages are eyeballed.
4. Arm CI on `dbsc-archive`.

DBSC 2026 stayed on the live parity/compare loop until the season ended, and
was then captured from the live HalSail site and ingested the same way
(December 2026), replacing the 2026 reconstruction.

### Rollback

`pnpm cli as-published delete <seriesId…>` removes ingested series and their
publications; both archive repos retain their previous reconstruction
pipelines and outputs, so the pre-migration state can be re-imported from
the `.sailscoring` files if it ever comes to that. For IODAI the convert is
the riskier step (it rewrites live series in place) — hence the local
dry-run and the URL-set diff before and after.
