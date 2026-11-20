# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

It is written for any contributor. Work as if for an outside contributor, and follow `CONTRIBUTING.md`, unless `CLAUDE.local.md` (not committed) says you are working with the maintainer; what only the maintainer does is under *Maintainer Workflow* below.

## Project Overview

Sail Scoring is a sail racing scoring application for managing regattas, series, and race days. It handles handicap corrections, result codes, discard rules, and series standings per World Sailing Racing Rules of Sailing (RRS) Appendix A. Deployed at `app.sailscoring.ie` on Vercel. See `docs/goals.md` for the project's purpose and `docs/` for design docs, ADRs, and requirements.

**Current focus.** The app is generally available in Ireland (since August 2026), with trials welcome elsewhere. The ADR-008 full-stack transition is complete — all ten phases landed (see Source Layout below). Current work: **ORC scoring support** (#429, milestoned M1–M7 in `docs/design/orc/orc-scoring.md`, targeting the HYC Autumn League 2026), and refinements to **split-fleet series** support (`docs/design/split-fleets.md`, merged 2026-07-31 behind the `split-fleets` gate — recent follow-ups: per-race results pages in the publish dialog, sortable published columns). Deferred work (handicap systems, ADR-008 residue such as field-level activity diffs and vanity URLs) lives in `docs/design/horizon.md`.

## Tech Stack

- **Framework:** Next.js 16 (App Router), React 19, TypeScript
- **TypeScript is dual-installed** (#287): the `typescript` package is aliased to `@typescript/typescript6` (the TS 6.0 API compat package) so `next build` and typescript-eslint keep working, while `@typescript/native` provides TypeScript 7's native `tsc` — so `pnpm tsc --noEmit` runs the fast Go compiler and `tsc6` is the TS 6 fallback. The alias also forces `experimental.useTypeScriptCli: false` in `next.config.ts`: Next 16.3 defaults to spawning `typescript/bin/tsc`, which the compat package doesn't ship (its bin is `tsc6`), so CLI mode fails the build with "typescript is not installed". Collapse to plain `typescript@^7` once TS 7.1's API ships and Next/typescript-eslint support it (#287, now closed, holds the collapse checklist).
- **Styling:** Tailwind CSS v4, shadcn/ui components (`components/ui/`)
- **Storage:** Postgres (Neon in production), Drizzle ORM (`lib/db/schema/`, `lib/postgres-repository.ts`)
- **Package manager:** pnpm; Node 24.x
- **Unit/integration tests:** Vitest (`tests/` — `pnpm test:unit` runs no-DB tests; `pnpm test:unit:db` adds the Postgres-backed ones)
- **E2E tests:** Playwright (`e2e/` — `pnpm test:e2e` runs the full suite against the local Postgres). See `docs/local-dev-scripts.md` for the full picture.
- **Deploy:** Vercel (`pnpm deploy` / `pnpm deploy:prod`, maintainer only); see `DEPLOY.md` for custom domain setup

## Source Layout

Pure logic lives in `lib/`; pages and UI in `app/`. Key lib modules: `scoring.ts` (engine), `scoring-codes.ts` (RRS code registry), `series-file.ts` (serialization), `results-renderer.ts` (HTML export), `public-export.ts` (JSON export/import), `publishing.ts` + `blob-storage.ts` + `published-repository.ts` + `published-tree.ts` (in-app publishing to the `/p/{workspace}/{folder}/{page}` publication tree with its navigation cascade, seasons, and folder indexes, ADR-008 Phase 9 + ADR-011 — #152/#320), `activity-log.ts` + `activity-actions.ts` (the workspace activity log, ADR-008 Phase 10 — #153), `scupper.ts` (FTP upload relay), `competitor-identity-*.ts` (the cross-series identity spine, its reconcile pass — the as-published archive apply and the after-write lazy hook — and the reconcile repository, #212/#221/#222), `ranking.ts` + `ranking-standings.ts` + `ranking-render.ts` (workspace cross-series rankings, #209), `archive-kit/` (as-published archives, ADR-010 — ingest format, capture parsers, renderer; spin-out-ready). Series pages live under `app/series/[id]/` with tabs: Competitors, Races, Standings, Prizes (gated), Publishing, Settings, History. Workspace-level pages live under `app/(workspace)/` with their own tab bar: Series (`/`), Competitors (reconcile, gated), Rankings (gated), Settings (`/workspace`).

See `docs/` for design docs, ADRs, requirements, and glossary. External third-party source material that isn't part of the codebase — the RRS, NORs / Sailing Instructions for target events, handicap-system rules (ECHO, RYA NHC, ORC), and manuals for comparable tools (Sailwave, HalSail, ORC, ZW, CORK) — is copyrighted and kept out-of-band, not in this repo; docs cite it as `reference-docs:<path>`. When designing a feature, consult those source documents for how the rules, events, and comparable tools actually work before reinventing the domain logic. If you don't have them (`CLAUDE.local.md`, if present, says where they live), work from the published rules and say in the issue or PR which source still needs checking. Build inputs that the app actually generates data from live under `scripts/data/` (RYA PY sources, the frozen sample-series rating seed). New design notes go in `docs/design/`.

The full-stack transition (ADR-008) is complete — all ten phases have landed. Better Auth + Postgres + the full server-side data layer is the only runtime; the IndexedDB / Dexie path and its `USE_SERVER_DATA` gate are gone. Phase 9 shipped in-app publishing (workspace-namespaced `/p/...`, #152), replacing bilge, now decommissioned to a redirect-only stub (bilge repo archived); the publishing follow-ups (#162–#164) are done. Phase 10 (#153) shipped the activity log, the invitation / member-management UI, and self-service org-creation requests. Field-level activity diffs and vanity URLs remain as deferred residue.

- **Schema** — Drizzle in `lib/db/schema/` (mirrors `lib/types.ts`), lazy client in `lib/db/client.ts`, migrations in `drizzle/`
- **Validation** — Zod schemas in `lib/validation/`, used at every `/api/v1` boundary
- **Repositories** — server-side in `lib/postgres-repository.ts` (workspace-scoped, `server-only`); client-side mirror in `lib/api-repository.ts`
- **Auth** — Better Auth in `lib/auth.ts`; `lib/auth/require-workspace.ts` is the single seam every server caller goes through
- **REST surface** — `/api/v1/...` routes; route files are thin glue, logic lives in `lib/api-handlers/`. `Idempotency-Key` replays are handled by the `workspaceRoute` wrapper in `app/api/v1/_lib/handler.ts`
- **DB tests** — Vitest tests under `tests/db/`, `tests/postgres-repository.test.ts`, `tests/auth/`, `tests/api/` skip when `DATABASE_URL` is unset; CI provides it. Locally use `pnpm test:unit:db` (or `pnpm db:up` first and then `pnpm test:unit`); see `docs/local-dev-scripts.md`.

## Repository and Licensing

- **GitHub:** `github.com/sailscoring/sailscoring` (org is `sailscoring`)
- **Git:** contributions come in as pull requests from a branch, with every commit signed off (`git commit -s`) to certify the DCO; see `CONTRIBUTING.md`. Only the maintainer commits directly to `main`.
- **License:** MIT, copyright Mark McLoughlin — the open-source vs. commercial question was decided in favour of open source in July 2026, and the repo has been public since then (#282; see `docs/goals.md`). Dependency policy unchanged: avoid copyleft (GPL) libraries — the codebase must remain distributable under MIT; prefer MIT, Apache 2.0, or BSD. The "Sail Scoring" name and logo are trademarks, not covered by the code license.
- **Brand assets:** the logo, mark, favicons, and brand book live in a **separate git-lfs repo** — `github.com/sailscoring/branding`, conventionally checked out at `../branding`. Copyright Mark McLoughlin, with "Sail Scoring" + logo asserted as unregistered (™) trademarks (see that repo's `LICENSE` / `TRADEMARK.md`). Fonts are **Audiowide** (display) + **Poppins** (body), both Google Fonts under the OFL. Wired into the app: Poppins loads in `app/layout.tsx` and `app/icon.svg` carries the true-vector mark (red `#fb3a3b`). When regenerating icons, build from the true-vector mark `logo/logo_mark 1.svg`, **not** the shipped `favicon/*.svg`, which are raster bitmaps wrapped in SVG. The mark ships in red (`logo_mark 1`, light bg), white (`logo_mark 2`, dark/navy bg) and black (`logo_mark 4`, mono) colourways, all transparent — so use white on navy and the red-on-dark legibility worry doesn't arise.

### Sibling repositories

Sail Scoring is spread across several repos under the `sailscoring` org, conventionally checked out as sibling directories of this one (`../<repo>`). You only need the ones your task touches, and may not have any of them. When a task touches one of these concerns, the source of truth lives in the named repo — not here:

| Repo | Local path | What it holds |
|------|-----------|---------------|
| `sailscoring/sailscoring` | `../sailscoring` | **This repo** — the Next.js app and scoring engine. |
| `sailscoring/sailscoring.ie` | `../sailscoring.ie` | The apex **marketing site** (`sailscoring.ie`), a separate Vercel project. The **legal pages** (`app/legal/privacy/page.tsx`, `app/legal/terms/page.tsx`) live here — see the Feature Checklist note on Privacy Policy and Terms. See `docs/design/marketing-site.md`. |
| `sailscoring/branding` | `../branding` | **Brand assets** (git-lfs): logo, mark, favicons, brand book. Detailed in the Brand assets bullet above. |
| `sailscoring/national-letters` | `../national-letters` | A versioned, public-domain **dataset of three-letter national codes** (with country names + flag images) for entry-list dropdowns and results. The app vendors it into `lib/nationality/generated/` via `scripts/sync-national-letters.ts` (`pnpm nationality:sync`). |
| `sailscoring/canonical-logos` | `../canonical-logos` | The maintained, versioned **canonical sailing-logo set** (governing bodies, clubs, class associations, sponsors, venues) served from `logos.sailscoring.ie` as the built-in tier of the workspace logo library (the `logo-library` feature). |
| `sailscoring/voice-engine` | `../voice-engine` | The **speech recogniser for finishes by voice** (ADR-017): sherpa-onnx built as WebAssembly in CI, its worker (whose messages are its `PROTOCOL.md`), and the models, published as GitHub releases. The app pins a release in `lib/voice/engine-release.json` and `pnpm voice:sync` fetches it into `public/voice/engine/`. |
| `sailscoring/dbsc-archive` | `../dbsc-archive` | **Dublin Bay Sailing Club results**, 2022 onwards, captured from HalSail (`archive.halsail.com` for 2022–2025, the live site for 2026) and ingested as-published (ADR-010) into the `dbsc` workspace: one series per class and season, a page per HalSail series. Its 2022–2026 reconstruction, which re-scored the seasons with the engine to prove parity, was retired; commit `0233140` there is the last that has it. |
| `sailscoring/hyc-archive` | `../hyc-archive` | **HYC club-racing reference data** and a verbatim capture of Howth Yacht Club's published results site (vendored from `markmc/reshyc`). Counterpart of `dbsc-archive` / `iodai-archive`; expected to be the first archive built natively on the as-published pipeline (ADR-010). Holds the FTP-paths caller (`scripts/ftp-paths.ts`) that feeds the app's `update-ftp-paths`. |
| `sailscoring/irish-sailing-archive` | `../irish-sailing-archive` | **Irish Sailing event results** captured from Sailwave and ingested as-published (ADR-010) into the `irish-sailing` workspace. The smallest of the archive repos: Irish Sailing publishes into Sailwave's shared root folder rather than a folder of its own, so events are listed by hand in `sources/events.json` rather than discovered. |
| `sailscoring/bray-archive` | `../bray-archive` | **Bray Sailing Club results**, 2021 onwards, ingested as-published (ADR-010) into the `bsc` workspace: HalSail from 2025 (read live from `halsail.com`), and Sail100 / Sailwave pages from the club's own website before that. Series are listed by hand in `sources/series.json`. |

A few supporting repos are not public; nothing a contributor needs to build, test or run the app is in them.

## Issues Workflow

| Type | When | Label | Command |
|------|------|-------|---------|
| Feature | In-scope, will almost certainly be built | `feature` | `gh issue create --label feature --title "..." --body "..."` |
| Bug | Broken behaviour | `bug` | `gh issue create --label bug --title "..." --body "..."` |
| Far-future idea | Speculative; requires infrastructure that doesn't exist yet | — | Propose an addition to `docs/design/horizon.md`; no issue needed |

The `idea` GitHub label is deprecated — use `docs/design/horizon.md` instead.

Setting a label needs triage permission on the repo; without it, leave out `--label` and the maintainer will label the issue. For a feature, open the issue and agree the approach before implementing it.

### Every commit that works on an issue must name it

If there is an issue for the work — including one filed moments earlier in the
same session — **the commit message says so**, as a trailer above
`Co-Authored-By`:

- `Closes #425` on the commit that finishes the issue.
- `Issue #425` on a commit that advances it without closing it (a follow-up doc
  or test commit, one step of a multi-commit feature).

Related-but-separate issues go in the body as prose (`Publishing the column is
#422; the entry-list page is #423.`). Issue numbers belong in commit messages,
never in code comments, which should make sense on their own.

This is consistently forgotten. Before `git commit`, ask whether an issue
exists for what is being committed; if one does and the message doesn't name
it, the message is not finished.

## MANDATORY: Run Tests Before Every Push

**ALWAYS run `pnpm lint`, `pnpm test:unit:db`, and the e2e suite before `git push`.** Do not push unless all pass.
`pnpm test:e2e` needs the local Postgres container up; run `pnpm db:up` first if it isn't already (see `docs/local-dev-scripts.md`). The `pretest:e2e` hook applies migrations but does not start the container.

**`pnpm test:unit:db`, not `pnpm test:unit`.** The DB-backed tests — `tests/db/`, `tests/api/`, `tests/auth/`, `tests/postgres-repository.test.ts` — **skip silently** when `DATABASE_URL` is unset, so a green `pnpm test:unit` is no evidence at all about them: it reports them as skipped, in a count nobody reads. That has broken several pushes. `pnpm test:unit:db` starts the container and runs everything (roughly 80s against 60s), so there is no reason to run the narrower one. Treat it as the **priority check — run it even when the e2e suite is being skipped**: it is a fraction of e2e's time and it covers the persistence layer, which is exactly where a change to a stored shape goes wrong.

The e2e suite runs with `retries: 2` (locally too — see `playwright.config.ts`), so a test that fails then passes on a retry is reported **flaky** and the run still exits 0. **A flaky-but-passed run is good enough to push.** Run it with `pnpm test:e2e`, and mention any flaky test in the PR. (The maintainer uses `pnpm test:e2e:triage`, which also files flakes as GitHub issues; see *Maintainer Workflow*. Don't run it otherwise: it writes to the project's issue tracker.) A **hard failure** (fails all attempts) still exits non-zero and blocks the push.

**Never fix a flake with `test.slow()`.** The suite runs on a single 60s test budget set in `playwright.config.ts`; there are no per-test markers and adding one is not a remedy. `actionTimeout` (20s) and `expect.timeout` (15s) already fail at the operation that hung, which is the failure you can actually act on — the test-level budget is only a backstop. Each filed flake issue states what the test used against what it was allowed; if that figure isn't near the cap, the test didn't run out of time and the budget is not the problem. An audit in July 2026 found eight tests carrying `test.slow()` while using 24–53% of their budget, which is what prompted removing them all.

If the triage reports that **the machine stopped during the run** (a laptop suspend, detected by `e2e/clock-watch-reporter.ts`), that run's timing data is worthless: suspend kills the browser↔server and server↔Postgres keep-alive sockets, so whatever was in flight across the workers fails on hung I/O and passes on retry. Those flakes are suppressed rather than filed, and any hard failure spanning the gap is annotated as suspect. Re-run the suite before believing either — and never "fix" such a test with `test.slow()`.

A **change to the host's network** — a wifi roam, a VPN going up or down, a link flap — does the same damage for the same reason and is just as much not a flake: Chromium tears down every request in flight when its network-change notifier fires, loopback included, so requests to the local test server die with the rest. The tell-tale is unrelated specs flaking within seconds of each other with `net::ERR_NETWORK_CHANGED` in at least one. The triage suppresses these too, and `e2e/helpers.ts` retries the navigations it owns. Same rule: re-run before believing it, never `test.slow()` it.

If a test or lint check hard-fails due to a code change you made, fix it before pushing — do not defer fixes to a follow-up commit. A *new* flake your change introduced counts as a failure to fix, not to file.
If a check was already failing before your change, note it explicitly and confirm with the user before pushing.

This rule has no exceptions. Forgetting it has caused broken commits in the past.

## Use named pnpm scripts — never `DATABASE_URL=…`, `pnpm exec`, or `pnpm tsx scripts/`

This is enforced by a PreToolUse Bash hook (`scripts/guard-bash.sh`, wired in `.claude/settings.json`); the three patterns below are actively blocked, not just discouraged. Issue #113 tracks the regressions that prompted this.

The named scripts encode `DATABASE_URL`, `BETTER_AUTH_*`, and any other env wiring once, in one place — they keep local invocations, permission rules, and CI consistent. If a needed combination doesn't exist as a script, **add one to `package.json` rather than running inline**. See `docs/local-dev-scripts.md` for the full table.

| ❌ Don't                                                  | ✅ Do                                                |
|-----------------------------------------------------------|-----------------------------------------------------|
| `DATABASE_URL=… pnpm exec vitest tests/foo.test.ts`        | `pnpm test:unit:db tests/foo.test.ts`               |
| `DATABASE_URL=… pnpm exec playwright test e2e/foo.spec.ts` | `pnpm test:e2e e2e/foo.spec.ts`                     |
| `DATABASE_URL=… pnpm db:migrate`                           | `pnpm db:migrate:test` (local container)            |
| `DATABASE_URL=… pnpm db:generate`                          | `pnpm db:generate` (doesn't need a DB at all)       |
| `PGPASSWORD=… psql -h localhost -U sailscoring …`          | `pnpm db:psql:test` (add `-c "..."` for one-shots)  |
| `DATABASE_URL=… pnpm tsx scripts/provision-org.ts …`       | `pnpm provision-org:test …`                         |
| `DATABASE_URL=… pnpm tsx scripts/user-stats.ts …`          | `pnpm user-stats:test …`                            |
| `DATABASE_URL=… pnpm tsx scripts/change-email.ts …`        | `pnpm change-email:test …`                          |
| `DATABASE_URL=$PROD_URL pnpm user-stats …`                 | `pnpm user-stats:prod …` (maintainer only: secrets come from Bitwarden, and it needs a terminal) |
| `pnpm tsc --noEmit; echo "exit=$?"`                        | `pnpm tsc --noEmit` (the bare exit code is enough)  |

If a script lacks a feature you need (e.g. a missing subcommand on `provision-org`), **extend the script** rather than reaching for `psql -c`, `tsx -e`, or a throwaway `scripts/_*.ts`. Inline workarounds need an env prefix specifically because they don't go through a named script — the missing affordance is the actual bug.

## Feature Checklist

When implementing any new user-facing feature, ensure the following are covered before considering it done:

- **Forms and messages** — new fields, placeholders and error messages follow `docs/design/ux/conventions.md` (in particular: a placeholder is never a bare value that could be real).
- **On a phone** — every screen must be usable at phone width (390px), not only the ones used on race day; check new UI against *On a phone* in `docs/design/ux/conventions.md` (dialogs fit and scroll inside themselves, no sideways page scroll, form controls `text-base` on mobile, heights in `dvh`, nothing hover- or shortcut-only).
- **Keyboard shortcut** — if the feature is a page-level action (add, import, export, etc.), add a `ShortcutSpec` via `useShortcuts` (`hooks/use-keyboard-shortcut.ts`) in the relevant page; the `?` help dialog renders from the shortcut registry automatically. Keys a page binds itself (element-level handlers, custom `useGlobalKeyDown` logic) contribute their dialog rows via `useShortcutHelp`. Document the shortcut in the relevant help chapter if it covers the area.
- **Help documentation** — help is chaptered (`/help/<group>`, see `docs/design/user-docs.md`): if the feature introduces a workflow or concept a new scorer would need guidance on, add a section to its chapter page (`app/help/<group>/page.tsx`) **and** register it in the manifest (`app/help/sections.ts`) — the manifest drives the chapter TOC, the landing index, per-user gating, and old-anchor redirects. Gated features also list the section id in their `FEATURES.helpSectionIds`. Section ids are shareable URLs — never rename one.
- **Feature inventory, screenshot, and marketing entry** — add a row for the feature to `docs/design/feature-inventory.md` (the source of truth feeding both the help docs and the marketing site's `/features` page), add a capture to `scripts/feature-shots.ts`, and add the sales-shaped entry to the marketing repo's `app/features/page.tsx` (cross-repo: `sailscoring/sailscoring.ie`; a contributor can leave this entry to the maintainer by saying so in the PR). Help sections embed the shot via `HelpShot` where it teaches.
  **Run the capture yourself, in the same session as the feature** — registering it in the rig is half the job, and a note saying someone should run it later will be missed. One run writes both WebPs, one for this repo and one for the marketing repo:

  ```
  pnpm db:up && pnpm db:migrate:test
  E2E_DISABLE_RATE_LIMIT=1 pnpm start:test   # background; the bypass keeps repeat runs signing in
  pnpm feature-shots:local <slug>            # name the slug to capture just yours
  ```

  Then **look at the PNG** it wrote to `screenshots/features/` before wiring it in — the brief is a guess until the image exists — embed the app-repo WebP (`public/help/shots/<slug>.webp`) in the help section, commit the marketing-repo WebP with the `/features` entry that references it (if you are making that entry), and kill the hand-started server before running e2e (it lacks the suite's rate-limit bypass).
- **Unit tests** — if the feature includes pure logic (calculations, parsers, validators), add Vitest tests in `tests/`. E2e covers workflows; unit tests cover correctness of the underlying functions.
- **E2E test** — add a Playwright test in `e2e/` covering the happy path. Console errors and page errors fail tests automatically (see `e2e/` setup).
- **Series file format** — if the feature adds new persistent fields to any type in `lib/types.ts`, update the serialization in `lib/series-file.ts` and consider whether the format version needs bumping. Omitting this causes silent data loss on file round-trips.
- **CSV import and public JSON export** — if the feature extends the shape of competitors, races, or any other data users import or export, check whether `app/series/[id]/competitors/page.tsx` (CSV import) and `lib/public-export.ts` (JSON export/import) need to carry the new field. These are easy to miss because they live outside `lib/types.ts` — but silently dropping a field on import or export is just as bad as silently dropping it on a file round-trip.
- **Scoring fixtures** — if the feature changes or extends scoring logic in `lib/scoring.ts`, add one or more declarative YAML fixtures in `tests/fixtures/scoring/`. Fixtures are designed to be read and verified by human scorers, not just by the test runner. After adding fixtures, run `pnpm generate:fixtures` and commit the regenerated `.html` files alongside the `.yaml` files. See `tests/fixtures/scoring/README.md`.
- **Privacy Policy and Terms** — if the feature changes what personal data is collected, how it's used, how long it's kept, who processes it (new sub-processor), or introduces pricing, billing, or new acceptable-use boundaries, update the corresponding page in the marketing site repo (`sailscoring/sailscoring.ie`: `app/legal/privacy/page.tsx`, `app/legal/terms/page.tsx`) and bump the "Last updated" date. Cross-repo: the legal pages live in the marketing site, not this repo. The wording is the maintainer's to approve, so a contributor describes the change in the PR rather than editing the pages.
- **Feature-gate documentation** — if the feature registers a new key in `lib/features.ts` (#155 gating), add a row for it to the feature table in `docs/workspace-provisioning.md` (key, default on/off, and what it unlocks) so the operator can actually turn it on. This is consistently overlooked: a gated feature with no doc entry is invisible to whoever provisions workspaces.

## UX review

An area of the app is reworked in rounds: scenarios, a review of today's screens, mock-ups to choose between, then the build. `docs/design/ux/review-process.md` is the process and its commands (`pnpm ux-packets`, `pnpm ux-mockup`, `pnpm ux-gallery`), and `/ux-round` starts or continues a round.

The `ux-critic` subagent (`.claude/agents/ux-critic.md`) judges screenshots of a screen against `docs/design/ux/principles.md`, as one named user with one goal meets them. A read guard (`scripts/ux-critic-guard.sh`) lets it read only the packet, the principles and the glossary: an agent that knows how a screen was meant to work, or built it, praises it. It can be used outside a round, on the same terms:

- **When.** Only when the person you are working with asks for a review: of a screen being redesigned, one that seems too busy, or two versions of one. Never on your own initiative during implementation.
- **Show them the `task.md` and the screenshots before running the critic** (`pnpm ux-gallery <packet>`).
- **After the run**, relay the findings and recommendations. Whatever they want kept goes on a GitHub issue; packets, mock-ups and critiques are not committed.
- **The principles change as they're used.** When the person who asked disagrees with a finding or score, or names a problem the critic missed, offer a principles.md edit — a new principle, or a changed anchor or weight — that would have predicted their view, in its own commit recording the rationale. The rubric is shared, so the maintainer decides what goes into it. principles.md is the critic's rubric and nothing else: notes on running reviews belong in review-process.md, since the critic reads that file.

## Maintainer Workflow

These apply only when working with the maintainer.

- **Commits** go directly to `main`; no branch or PR is needed.
- **Pre-push e2e run:** use `pnpm test:e2e:triage` instead of `pnpm test:e2e`. It runs the suite, then files each flaky test as a `flake`-labelled GitHub issue (dedup'd; recurrences get a dated comment) so the flake is tracked rather than silently absorbed by the retry.
- **Cross-repo steps** in the Feature Checklist (the marketing entry, the legal pages) are part of the feature, not something to leave for later.
- **Production** (`pnpm deploy:prod` and the `:prod` scripts) is the maintainer's to run.

### Credit the person a report came from

When a bug or feature request arrives with a name attached — "Neil spotted
that…", "Pat asked for…" — that name goes in two places: the issue body says
who reported it, and the person gets a row in `CONTRIBUTORS.md` (sorted by
surname, with their club) if they aren't already listed. Feedback is the
scarcest input this project has; crediting it is not optional bookkeeping.

## Contact Email

User-facing contact for feedback and support is **mark@hyc.ie**. Do not use `mark@sailscoring.ie` in product copy or docs — that mailbox isn't set up yet.

## Tone and Humour

The project aims to be credible and serious — scorers are exacting people — but a little wry humour is welcome. The bar: the name must do real communicative work, the nautical connection must be genuine, and it belongs in structure (a module name, a section heading), not inline prose. Example: **bilge** — the temporary results publishing service; bilge is dirty water you pump out before the real plumbing is installed. If a sailor wouldn't immediately recognise the term as correct, it's too cute.

## ADR Process

New architectural decisions should follow the template at `docs/design/decisions/000-template.md`. Existing ADRs:
- ADR-001: Database choice (Superseded by ADR-008 — IndexedDB for MVP, Postgres for full-stack; the Postgres half is now in production)
- ADR-002: Scoring algorithm approach (Accepted — hybrid: hard-coded algorithms with configurable parameters)
- ADR-003: Application architecture (Superseded by ADR-008 — local-first MVP transitioned to full-stack Next.js on Vercel)
- ADR-004: Results publishing (Superseded by ADR-008 — the **bilge** MVP service was replaced by in-app publishing and decommissioned in Phase 9)
- ADR-005: Hosting and domain structure (Accepted — `sailscoring.ie` marketing, `app.sailscoring.ie` app; `bilge.sailscoring.ie` retired to a redirect-only stub in Phase 9)
- ADR-006: Testing and debug logging (Accepted — Vitest for unit/integration, Playwright for e2e; no DB mocking; debug logs gated behind `DEBUG` env var)
- ADR-007: Finish sheet model for mixed timed/untimed finish entry (Accepted, amended 2026-08-27 — unified ordered list, row order = crossing order, time column optional per row; implemented in `d8ad8d0`. The amendment restates the time-order invariant for races recorded as elapsed times, where rows are comparable only within a start)
- ADR-008: Full-stack transition (Accepted — Next.js + Vercel Fluid Compute + Neon Postgres + Better Auth + workspace collaboration; Phases 1–10 complete — Phase 10 (#153) shipped the activity log, invitations / member management, and self-service org-creation requests)
- ADR-009: API, SDK, and CLI (Accepted — the CLI is a first-party keyed client of `/api/v1`; no DB-direct tooling; M1–M4 landed, M7 deferred to horizon.md, M5/M6/M8 replaced by ADR-016)
- ADR-010: As-published archives (Accepted — historical results become a second, display-only series regime: ingested as published via per-class archive repos + CI, never re-scored; identity manifest-pinned; replaces the reconstruction/parity approach for pre-2026 corpora)
- ADR-011: Public results navigation and the publication tree (Accepted, revised 2026-07-29 — `/p/` URLs are a tree of workspace → season → event → page; season index routes, event-row workspace index, link-menu cascade on every public page, Season+Folder publish dialog, workspace seasons + management card, and a static redirect table (`pnpm redirects`) so URL moves are managed 301s; amended 2026-11-20 — each category gets a page beside the tree at `/p/{ws}/-/{category}`, the bare-hyphen segment being one no slug can take)
- ADR-012: The data behind a published results page (Accepted, amended 2026-08-30 and 2026-10-23 — publishing a page also publishes its sanitized public export beside it as a snapshot-pinned `.sailscoring.json` sidecar in a versioned, documented format that is **not** a stable API (a new version may be unreadable by an existing reader; the only promise is that Sail Scoring reads every version); the embedded base64 blob goes away for published pages; unpublish deletes the sidecar; plus the no-account, strictly read-only spectator viewer it was built toward (`/open?from=…`, #475 — "what if" experimenting happens on an imported copy after sign-in, never in the viewer))
- ADR-013: Removing meaning from stored formats (Accepted — readers never drop a version; one upgrader per change, called from every entry point; removed values classed lossless / presentational / scoring, and a scoring-class value is refused by name, never silently rescored; guarded migrations keep the DB at the current shape; first applied by #636)
- ADR-014: Finding published results (Accepted 2026-10-24 — the publish-time summary, workspace/season `index.json` (#669) and the `/p` directory (#670) are implemented; the data file and summary are rebuilt on every publish whatever pages are ticked; the race schedule — a Schedule page in the publish dialog whose JSON is ADR-015's `schedule` resource, linked from `index.json`, publishable before racing starts, scoped to the races a series scores — is implemented behind the `schedule-page` feature (#692); the schedule changes only when its page is published)
- ADR-015: The published results API (Accepted 2026-10-24 — apps build on a versioned, unauthenticated, display-shaped read API over a published view, computed at publish, whose resources follow the pages that show them, not on the `.sailscoring.json` data file, whose version follows the scoring model; under `/api/public/v1/`, as-published archives included; discovery stays with ADR-014's indexes, which link it; the schedule and the entry list (`competitors`) are resources; OpenAPI-documented, an old version served for a year; no database on the read path and no rate-limit rule at the start; #685; amended by ADR-016: now the no-sign-in part of one public API, sharing its description and error envelope)
- ADR-016: An authenticated public API (Accepted 2026-10-25, implemented by #695–#701 — `/api/public/v1` becomes one public API in two parts: ADR-015's publications need no key, and a small set of authenticated calls with their own schemas, mapped onto the existing handlers, covers the basics and race-day setup (races, starts, a course per start, publishing), and — amended 2026-10-26 — finish sheet submissions under a `submissions` scope (#671); writes are actions, never whole-object replacement; outside apps authenticate their users with OAuth via `@better-auth/oauth-provider`, the CLI with the device grant, our own automation with Mark-issued keys on `/api/v1` only; the authenticated part accepts OAuth tokens only and, amended 2026-10-26, is no longer a preview — both parts carry the additive-within-v1 promise; `/api/v1` stays internal; replaces ADR-009's M5, M6 and M8; the committed OpenAPI description `docs/openapi/public-v1.json` is regenerated with `pnpm openapi:generate` and checked by CI with oasdiff; apps are registered with `pnpm oauth-client`; the `connected-apps` gate is operator-managed)
- ADR-017: Recording finishes by voice (Proposed 2026-11-13 — a page in the web app first, on the Record finishes page behind a `voice-recording` gate; speech recognised on the device with sherpa-onnx built as WebAssembly; a general recogniser's words read against the entry list in plain TypeScript, exact matches taken and sound-alike matches only suggested; a line's time from a press of Now or the single word called after the number; the recording always kept, on the phone for now; output is a finish sheet submission; a native shell only if trials call for one; milestones in `docs/design/voice-recording.md`; the engine, its bench and a check page in the `voice-engine` repo; M1–M3 are built as a proof of concept, self-contained under `lib/voice/`, `components/voice/`, `public/voice/` and `app/api/v1/voice/`, with the engine fetched at build by `pnpm voice:sync`)

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
