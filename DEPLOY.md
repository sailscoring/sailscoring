# Deploying Sail Scoring

## Overview

Sail Scoring runs as a Next.js application on Vercel. Scoring data lives
in Postgres (via Better Auth + a custom workspace-scoped repository
layer). Results are published in-app — rendered to static HTML, stored in
Vercel Blob, and served at `/p/{workspace}/{series}/...`; optional FTP upload
to a club's own web host is relayed through the scupper service — a legacy,
feature-gated path slated for shutdown, which a fresh deployment can skip.
(The original standalone **bilge** publishing service was retired in ADR-008
Phase 9.)

The full-stack architecture is documented in
[ADR-008](docs/design/decisions/008-full-stack-transition.md).

This guide is a single end-to-end run for a fresh deployment. If you're just
setting a new env var, skip to the [Environment variables](#environment-variables)
section.

---

## Prerequisites

- A [Vercel account](https://vercel.com), **Pro tier**, with the project repo
  connected (Pro is required for the Blob rate limits that production
  publishing needs — see [section 4](#4-provision-vercel-blob))
- [Vercel CLI](https://vercel.com/docs/cli): `pnpm add -g vercel`
- Node 24.x, pnpm 10
- Optional but recommended for local DB work: a container runtime
  (`podman` / `docker`) for the @auth Playwright suite

---

## 1. Install dependencies

```sh
pnpm install
```

## 2. Log in to Vercel and link the project

```sh
pnpm vercel link
```

The CLI is not left logged in with `vercel login`: `pnpm vercel` runs it
with a token fetched from Bitwarden for the one command (setup in
[docs/account-admin.md](docs/account-admin.md#the-vercel-cli)). Wherever
this guide says `vercel …`, run `pnpm vercel …`.

Follow the prompts to either link to the existing `sailscoring` project or
create a new one. This writes `.vercel/project.json`.

## 3. Provision Neon Postgres

In the Vercel dashboard: **Storage → Create Database → Neon (Marketplace)**.
This creates a Neon project with a `main` branch that backs **Production**,
forks a `preview/<git-branch>` branch from it for each git branch with a
**Preview** deployment, and injects `DATABASE_URL` + `DATABASE_URL_UNPOOLED`
for both.

It does **not** auto-branch for **Development**. Without intervention,
`vercel env pull` lands the prod main connection string in `.env.local` —
local migrations and tests would hit production. So we override.

### One-time: create a dev branch

In the Neon console:

1. Open the project → **Branches** → **Create branch**.
2. Name `dev`, parent `main`, type **Schema only**. (Schema-only avoids
   cloning real members' data into screenshots, logs, and dev tooling.)
3. Copy the **pooled** and **unpooled** connection strings from the
   branch's overview.

Override the Development env vars in Vercel:

```sh
vercel env add DATABASE_URL development \
  --value '<pooled>' --yes

vercel env add DATABASE_URL_UNPOOLED development \
  --value '<unpooled>' --yes --force
```

`--force` on the second is needed because the integration sets
`DATABASE_URL_UNPOOLED` for all three envs as a single record; without it,
the add fails. After both, run `vercel env pull` and confirm `.env.local`
shows the **dev branch** host (`ep-<dev>...`), not prod main.

### Initialise the schema

A schema-only Neon branch carries the table DDL but not the
`drizzle.__drizzle_migrations` history. Drizzle would re-run every
migration and fail on the first `CREATE TABLE`. Reset and rebuild:

```sql
-- Run in the Neon SQL editor against the dev branch
BEGIN;
DROP SCHEMA IF EXISTS public CASCADE;
DROP SCHEMA IF EXISTS drizzle CASCADE;
CREATE SCHEMA public;
GRANT ALL ON SCHEMA public TO neondb_owner;
COMMIT;
```

Then locally:

```sh
pnpm db:migrate
```

This rebuilds the full schema from the migration files with a populated
migration history. After this, `pnpm db:migrate` is idempotent — re-running
picks up new migrations only.

### Refreshing the dev branch

When the dev branch's data drifts in ways you don't want, delete it in
the Neon console and repeat the steps above. The Vercel overrides need to
change because the new branch has new connection strings.

### Unused Postgres env vars

The Marketplace integration also injects `POSTGRES_*`, `PG*`, and
`NEON_PROJECT_ID`. None are read by app code — only `DATABASE_URL` and
`DATABASE_URL_UNPOOLED` are. Delete the rest with `vercel env rm <NAME>
--yes` to keep `vercel env pull` output clean.

## 4. Provision Vercel Blob

The app keeps what it publishes in two Blob stores. A store is public or
private from the day it is created, and the app needs one of each:

| Store | Holds | Token |
|---|---|---|
| Public | Published results pages and their data files (ADR-008 Phase 9), and logos | `BLOB_READ_WRITE_TOKEN` |
| Private | What only the app reads: the snapshot `/p` is rendered from (`site/v1/`) and the published results API's files (`api/v1/`) | `BLOB_PRIVATE_READ_WRITE_TOKEN` |

The second store is private because the app overwrites those files in place,
then reads them back. A read of a public file can come from Blob's cache and
be a minute or more out of date, whatever the reader asks for; only a private
store has a read that always returns the latest content.

**Set both tokens or neither.** With only the public one, a production build
fails (`scripts/check-blob-tokens.ts`, run first by `vercel-build`), which
leaves the deployment before it running.

For the public store, in the Vercel dashboard, open the **app** project
(`sailscoring`):

1. **Storage → Create Database → Blob**, accept the defaults, **Create**.
   - If asked for the store's access, it is **public**.
   - If prompted for a region, pick one near the app's primary region / your
     users (an EU region for Irish sailing). Blob is CDN-fronted, so this
     isn't critical.
2. **Connect to Project →** select `sailscoring`, choose **Production** only
   (Vercel preselects Preview too; untick it), and tick the option to add a
   read-write token. Vercel then sets `BLOB_READ_WRITE_TOKEN` for Production;
   you don't copy it anywhere.

For the private store, with the Vercel CLI:

```sh
pnpm vercel storage create sailscoring-blob-private --type blob --access private \
  --region dub1 --scope sailscoring
pnpm vercel storage connect sailscoring-blob-private --project sailscoring \
  --environment production --auth token --add-rw-token --prefix BLOB_PRIVATE \
  --scope sailscoring
```

The prefix is what names its token `BLOB_PRIVATE_READ_WRITE_TOKEN`. Use the
public store's region.

**Never connect either store to Preview.** Storage keys don't say which
environment wrote them, so a preview would overwrite the snapshot production's
`/p` is served from, and delete production's page files when it republished or
unpublished a series forked from production. To change an existing connection:
the store's **Projects** tab → **⋯** beside the project → **Update Project
Connection**. Keep the read-write token option ticked: without the token the
app stores new pages in Postgres. Existing deployments keep the settings they
were built with.

**Pro tier matters here.** Publishing a series
uploads one blob per fleet page, and then the snapshot and API files it
changes, concurrently (up to 16 in flight). Each upload
is a Blob *advanced operation*, and the per-second budget is plan-dependent:
Hobby allows 15/s, Pro 75/s, Enterprise 125/s. A large whole-season publish
(dozens of pages) — or two scorers publishing at once — will exceed the Hobby
ceiling and start getting 429s. Production publishing assumes **Pro**.

**Preview, Development and CI need no Blob.** When `BLOB_READ_WRITE_TOKEN` is unset,
`lib/blob-storage.ts` stores all of it in the `published_blobs`
Postgres table instead, so previews, local dev, CI, and the e2e suite run the
full publish flow without a Blob store. Leave both tokens unset on Preview and
Development.

**The read path is a function, not a static rewrite (#162).** `/p/...` is
served by `app/p/[[...slug]]/route.ts`, not a CDN rewrite to Blob. It finds a
page through the snapshot in the private store, and reads the page's HTML from
the public one. Each publish stores a page at a new address, named after its
content, so a page read from Blob's cache is never an old version of it. The
listing pages are rendered from the snapshot alone
([public-site-snapshot.md](docs/design/public-site-snapshot.md)). Vercel's CDN
keeps the responses, and a publish drops its workspace's; browsers check the
page's ETag again on each visit.

> **These are the app's own Blob stores — not the same as any other project's,
> and not safe to delete casually.** If the public one is ever lost, the
> published HTML is regenerable: the series data lives in Postgres, so
> publishing each series again re-renders and re-uploads its pages at the same
> (frozen) slug. If the private one is lost, `pnpm public-site:refresh:prod --all`
> rebuilds the snapshot; a series' API files come back when it is next
> published with something changed.

### Moving to the private Blob store

One-off, for a deployment that has kept everything in the public store. Do it
at a quiet time: not during an event, and with no archive ingest running.
Between steps 2 and 5, run no other `:prod` command that changes what is
published: from this version on they write to the private store, which the app
running until then doesn't read.

1. Create the private store and connect it to Production, with the two commands
   above. `pnpm vercel env ls production` should then list
   `BLOB_PRIVATE_READ_WRITE_TOKEN`. The running deployment doesn't change.
2. Copy the token's value from the store's page in the dashboard into the
   Bitwarden item, as a field named `BLOB_PRIVATE_READ_WRITE_TOKEN`, then
   `bw sync`.
3. Fill the private store. The first command builds the snapshot from the
   database; ignore the cache purge it suggests. The second only reports. Keep
   what it says about files the public store shouldn't have: later runs can't
   tell those from files the app has rightly unpublished since. The third
   copies the published results API's files.

   ```sh
   pnpm public-site:refresh:prod --all
   pnpm api-files:copy:prod
   pnpm api-files:copy:prod --apply
   ```

   Each writes at most 30 files a second, so the first run of each can take a
   while. If one fails or is stopped, run it again.
4. Push to `main`. If the token is missing the build fails, saying so, and the
   old deployment stays up.
5. As soon as the new deployment is live, bring over what changed in between:

   ```sh
   pnpm public-site:refresh:prod --all
   pnpm api-files:copy:prod --apply
   ```

   Run the cache purge the first one prints. Until this is done, a series
   published or unpublished since step 3 can show as it was then.
6. Five minutes later, run the same two again. By then nothing is still being
   published by the old deployment, and no cache holds an old copy of the
   public files. The copy should end with `Done.`; if not, it says what is left
   and what to do.
7. Check: open a published page and its workspace's listing, publish a change
   to a test series and see it on the page and in the API straight away, then
   unpublish it and see it gone from both.

**The old copies stay in the public store**, under `site/v1/` and `api/v1/`, and
nothing updates them any more. Rolling back to the old deployment is therefore
possible, but its API would show each series as it was at the switch, including
any unpublished since. They are also still readable by anyone who has their
address, so once rolling back is out of the question, delete them:

```sh
pnpm api-files:copy:prod --delete-old           # report only
pnpm api-files:copy:prod --delete-old --apply   # can't be undone
```

It deletes nothing unless the private store has every publication and snapshot
it should. After this a rolled-back deployment's API has no published results
until each series is next published with something changed.

## 5. Provision Resend

Resend sends magic-link emails. For dev you can skip this entirely (see
[Local development](#local-development) below) — the dev sender writes
magic-link URLs to the terminal and `tests/.magic-links.log` when
`RESEND_API_KEY` is unset.

For Preview/Production:

1. Sign up at [resend.com](https://resend.com)
2. **Domains → Add Domain →** `sailscoring.ie` (the apex; the marketing site
   already lives there but doesn't currently send mail, so SPF/DKIM are free).
   Resend shows the DNS records to add.
3. Add them at your DNS registrar:

   | Type | Name                | Value                                          |
   |------|---------------------|------------------------------------------------|
   | TXT  | `resend._domainkey` | (DKIM key from Resend)                         |
   | TXT  | `send`              | `v=spf1 include:amazonses.com ~all` (or root)  |
   | MX   | `send`              | `feedback-smtp.<region>.amazonses.com`         |

   > Copy the exact values from the Resend dashboard — they vary by region.
   > If we later add a second sender that uses `sailscoring.ie`, the SPF
   > record at the apex will need to include both providers in one record;
   > you cannot have two `v=spf1` TXT records on the same name.

4. Click **Verify DNS Records**. Propagation usually takes minutes.
5. **API Keys → Create API Key** with send-only access. Save the value for
   step 6.
6. **Register the domain in [Google Postmaster Tools](https://postmaster.google.com/)**.
   It exposes Gmail's view of our sending reputation, authentication pass
   rates, and spam-rate complaints — the only way to diagnose Gmail
   deliverability issues without guessing. Add `sailscoring.ie`, copy the
   `google-site-verification=<token>` TXT record into the apex at the DNS
   registrar (it coexists with the existing SPF record — TXT allows multiple
   values on the same name), and click **Verify**. Data is volume-gated and
   may take 24-48h (or longer at our current send rates) to populate.
7. **Configure DMARC with aggregate reporting.** Sign up at
   [dmarc.postmarkapp.com](https://dmarc.postmarkapp.com/) (free, no account
   needed) with the domain + an email to receive weekly digests. Postmark
   issues an `rua` address; publish it in a `_dmarc.sailscoring.ie` TXT record:

   ```
   v=DMARC1; p=none; pct=100; rua=mailto:<postmark-address>; sp=none; aspf=r;
   ```

   Keep `p=none` until at least 1-2 weeks of reports confirm only legitimate
   senders are aligning — then ramp to `p=quarantine; pct=10` and up. Do **not**
   set `aspf=s` (strict SPF alignment) while sending via Resend: Return-Path is
   on `send.sailscoring.ie`, From is on the apex, so strict would fail SPF
   alignment and Gmail would quarantine everything.

## 6. Set Vercel environment variables

Vercel has three environments: **Production**, **Preview**, and
**Development**. Production deploys when you `vercel deploy --prod` (or push
to `main`). Preview deploys for any other branch / `vercel deploy`.
Development is *only* used to populate `.env.local` via `vercel env pull`.

### Per-environment matrix

| Variable                       | Production           | Preview              | Development          | Sensitive? |
|--------------------------------|----------------------|----------------------|----------------------|------------|
| `DATABASE_URL`                 | from Neon (main)     | from Neon (auto-fork)| from Neon (dev branch — see step 3) | (managed for prod/preview, manually overridden for dev) |
| `DATABASE_URL_UNPOOLED`        | from Neon (main)     | from Neon (auto-fork)| from Neon (dev branch — see step 3) | (managed for prod/preview, manually overridden for dev) |
| `BETTER_AUTH_SECRET`           | random (set)         | random (set)         | random (set)         | yes for prod/preview, no for dev |
| `BETTER_AUTH_URL`              | `https://app.sailscoring.ie` | **unset**    | `http://localhost:3000` | no         |
| `RESEND_API_KEY`               | from Resend          | from Resend          | unset (recommended)  | yes for prod/preview |
| `RESEND_FROM`                  | `Sail Scoring <noreply@sailscoring.ie>` | same | same         | no |
| `FEEDBACK_TO`                  | `mark@hyc.ie` (or destination of choice) | unset (recommended) | unset (recommended) | no |
| `CREDENTIAL_KEY`               | random (set, **permanent**) | random (set, **permanent**) | random (set) | yes for prod/preview |
| `OAUTH_CLIENT_SECRET_KEY`      | random (set, **long-lived**) | same as Production | unset, or random | yes for prod/preview |
| `CRON_SECRET`                  | random (set)         | unset (recommended)  | unset                | yes        |
| `NEXT_PUBLIC_APP_URL`          | `https://app.sailscoring.ie` | ignored (the preview's own address) | `http://localhost:3000` | no  |
| `NEXT_PUBLIC_DEFAULT_SAIL_COUNTRY` | `IRL` (or unset → IRL) | (same)             | (same)               | no  |
| `NEXT_PUBLIC_DEFAULT_TIMEZONE`  | `Europe/Dublin` (or unset → Europe/Dublin) | (same) | (same)         | no  |
| `COMPETITOR_ID_KEY`            | random (set, **long-lived**) | same as Production | unset (derived)     | yes for prod/preview |
| `ORC_API_KEY`                  | from ORC (sas.orc.org) | same as Production | unset, or the same key in `.env.local` | yes |
| `BLOB_READ_WRITE_TOKEN`        | from Vercel Blob (managed) | **unset** → `published_blobs` fallback | unset → `published_blobs` fallback | yes (managed) |
| `BLOB_PRIVATE_READ_WRITE_TOKEN` | from Vercel Blob (managed) | **unset** → `published_blobs` fallback | unset → `published_blobs` fallback | yes (managed) |
| `SCUPPER_URL`                  | `https://scupper.sailscoring.ie` | (same)   | (same), or unset     | no         |
| `SCUPPER_API_KEY`              | from scupper project | from scupper project | from scupper project, or unset | yes |

### Notes on the trickier ones

**`BETTER_AUTH_SECRET`** — generate with `openssl rand -base64 32`. The
production secret signs production session cookies; rotating it logs every
user out. Use a different secret for Development so a leaked dev value can't
forge a real session. Mark Production and Preview as **sensitive** but leave
Development non-sensitive: Vercel excludes sensitive values from the
Development environment, which would break `vercel env pull`.

**`BETTER_AUTH_URL`** — set on Production (your canonical URL) and Development
(localhost) only. **Leave it unset on Preview.** Preview deployments live at
per-deploy hostnames (`*.vercel.app`); a fixed value would scope the session
cookie to the wrong host and point magic-link emails at production. With it
unset, Better Auth derives the base URL from the request, and `lib/auth.ts`
already appends `process.env.VERCEL_URL` to `trustedOrigins` for previews.

**`RESEND_API_KEY`** — leaving this unset in Development is the recommended
default. The dev sender (`lib/auth/email.ts`) falls back to `console.log` +
`tests/.magic-links.log`, which is exactly what the e2e suite reads.

**`FEEDBACK_TO`** — gates the in-app feedback form (#123). When unset, the
"Send feedback" item is hidden from the user menu and `POST /api/v1/feedback`
returns 404. When set, submissions are emailed via Resend to this address;
the user's email is set as the `Reply-To` so a reply from the feedback
mailbox reaches the user directly. Set it for Production only; leave
unset on Preview and Development to avoid noise. There's no code default —
that's deliberate, so a forgotten env var fails closed instead of mailing the
wrong inbox.

**`CREDENTIAL_KEY`** — 32-byte symmetric key (64 hex chars) used by
`lib/crypto.ts` to AES-256-GCM-encrypt FTP server passwords at the application
layer before they hit Postgres. Generate with `openssl rand -hex 32`. Without
it, any write to `/api/v1/ftp-servers/...` returns 500 with
`"CREDENTIAL_KEY is not set"` in the function logs.

Treat the key as **permanent for the lifetime of the data**: rotating or
losing it makes every previously-stored FTP password undecryptable. If you
ever need to rotate, you must re-enter every FTP server password after the
swap. Use the **same value** in Production and Preview because they share the
same Neon database — a preview deploy reading a row written by production
needs the same key. Development can use a different value (its own DB).

**`NEXT_PUBLIC_APP_URL`** — base for the public `/p/{workspace}/{series}/...`
published-results URLs and the "Open in Sail Scoring" links in exported HTML.
A preview ignores the setting: `next.config.ts` builds it with the branch's own
address (`VERCEL_BRANCH_URL`, or `VERCEL_URL` for a deployment made without a
branch), so its links lead to the pages published on that preview rather than to
production. Everywhere else the build fails if it is unset.
The auth client *does not* use this; it relies on the current page origin so
the same code works in dev, on previews, and in production.

**`NEXT_PUBLIC_DEFAULT_TIMEZONE`** — the instance's time zone, as an IANA
name. Scorers enter dates and times as local clock times with no zone
attached, and this is the zone they are all in, for every workspace and
series on the instance. The public data file (`.sailscoring.json`) and the
published `index.json` files declare it as `timeZone`, and results pages print
their "provisional as of" stamp in it. An unset or unrecognised value falls
back to `Europe/Dublin`. Set it before an instance starts taking results:
changing it later converts nothing, so times already entered are then
declared to be in the new zone.

**`OAUTH_CLIENT_SECRET_KEY`** — 32-byte key (64 hex chars) that the OAuth
provider AES-256-GCM-encrypts registered apps' client secrets under. Generate
with `openssl rand -hex 32`, and put the same value in the operator's
Bitwarden item: `pnpm oauth-client:prod create --confidential` encrypts the
secret on the operator's machine, and the deployment can only check a secret
encrypted under its own key. Mark it sensitive; Vercel won't show it again,
so the Bitwarden copy is the one to read back.
Use the same value in Production and Preview (one database). Replacing it
breaks every confidential app's secret, and nothing else. Unset, registering
a confidential app fails, and so does any token request from one.

**`COMPETITOR_ID_KEY`** — the key the published results API (ADR-015) hashes
competitor ids under, so an app can follow a competitor through a series
without learning internal ids. Generate with `openssl rand -hex 32`. Keep it
long-lived: rotating it changes every competitor's id at the next publish of
each series, which the API allows but every app polling it will notice. Use
the same value in Production and Preview (one database), and put it in the
operator's Bitwarden item too, for `pnpm published-views:prod`. Unset, a key
is derived from `BETTER_AUTH_SECRET`, so rotating that would rotate the ids.
(Not `PUBLIC_…`: Vercel refuses that prefix as a Secret, since some
frameworks expose it to the browser.)

**`ORC_API_KEY`** — the key ORC issued Sail Scoring for its API, which the
ORC certificate import reads through (`sas.orc.org/api/{key}/…`). Requested
from the Developers page linked at the foot of Sailor Services; ORC reviews
the request and replies by email, and shows the key once, so keep it in the
operator's Bitwarden item. It is a server secret — the fetch is server-side
and the key never reaches the browser. If it leaks, revoke it on the same
page and make another. Unset, the import says ORC certificates aren't
available on this server; the e2e suite serves the listing from fixtures and
doesn't need it.

**`BLOB_READ_WRITE_TOKEN` / `BLOB_PRIVATE_READ_WRITE_TOKEN`** — the public and
private stores' tokens, managed by the Vercel Blob integration (step 4), not
added by hand. They're set on Production only, and always together. Leave them
**unset on Preview and Development** so publishing uses the `published_blobs`
Postgres fallback; a preview holding them writes over production's published
pages.

**`SCUPPER_URL` / `SCUPPER_API_KEY`** — the FTP relay the publish handler
uploads through, for workspaces with the `ftp-upload` feature. Server-side
only: the key no longer ships to the browser. The handler still reads the
old `NEXT_PUBLIC_SCUPPER_URL` / `NEXT_PUBLIC_SCUPPER_API_KEY` names as a
fallback, so add the new ones, redeploy, then remove the old pair (and
rotate the key in the scupper project, since the old one was public).

**`CRON_SECRET`** — shared secret for the Vercel crons defined in
`vercel.json` (`/api/cron/sweep-idempotency`, `rebuild-public-site` and
`sweep-deleted-series` daily, `sweep-support-grants` every 12 hours).
Vercel injects `Authorization: Bearer ${CRON_SECRET}` on scheduled
invocations; the route rejects any other caller. Generate with
`openssl rand -hex 32`. Set on Production only — preview deployments don't
run crons. Without it the route returns 503 so the cron is loudly broken
rather than silently open.

### CLI commands

```sh
vercel env add BETTER_AUTH_SECRET
# Generate value: openssl rand -base64 32
# Production: paste, mark sensitive
# Preview: paste (a different value if you want isolation), mark sensitive
# Development: paste a third value, leave non-sensitive

vercel env add BETTER_AUTH_URL
# Production: https://app.sailscoring.ie  (not sensitive)
# Preview: SKIP — do not add
# Development: http://localhost:3000

vercel env add RESEND_API_KEY
# Production / Preview: paste from Resend, mark sensitive
# Development: SKIP — leave unset so the dev sender writes to log

vercel env add RESEND_FROM
# All three environments: "Sail Scoring <noreply@sailscoring.ie>"

vercel env add CREDENTIAL_KEY
# Generate value: openssl rand -hex 32
# Production and Preview: paste the SAME value, mark sensitive
#   (they share the Neon DB — different keys would break decrypts across envs)
# Development: paste a different value, leave non-sensitive
# Stash the production value in your password manager; losing it means
# every stored FTP password becomes undecryptable.
```

## 7. Pull env vars locally

```sh
pnpm vercel env pull
```

This writes `.env.local` from the **Development** environment values. Inspect
it to confirm `DATABASE_URL`, `BETTER_AUTH_SECRET`, and `BETTER_AUTH_URL` are
present.

## 8. Migrate the database

```sh
pnpm db:migrate
```

The script reads `.env.local` automatically and applies pending migrations
in `drizzle/`. Idempotent — re-running picks up new migrations only. CI
does the same with `DATABASE_URL` from job env, and Vercel deploys run the
same migrate step before each `next build` (see [Schema
migrations](#schema-migrations) for the full picture).

Two related scripts:

- `pnpm db:generate` — regenerate `drizzle/*.sql` from changes to
  `lib/db/schema/*.ts`
- `pnpm db:auth:generate` — regenerate `lib/db/schema/auth.ts` from changes
  to `lib/auth.ts` (Better Auth plugin config)

## 9. Deploy

```sh
pnpm run deploy        # preview deployment
pnpm run deploy:prod   # production
```

Pushing to `main` on GitHub also triggers a production deployment automatically.

### Don't deploy during an event

Every production deployment starts the public results cache **cold**.

The `/p/` pages are cached at Vercel's CDN and served without waking a
function or touching Postgres — 121 ms against a 127 ms network
baseline, where an uncached render is 370–500 ms. But the CDN cache key
includes the unique deployment URL. That is what lets a promotion happen
without disturbing the previous deployment's cache, and the same
property means a new deployment shares nothing with the old one: the
first viewer of every published page after a deploy pays the full
origin cost, and the rest of the crowd behind them arrives before that
first response is cached.

Deploying mid-regatta therefore hands a results-refreshing crowd
straight to the origin, which is precisely the burst the caching exists
to absorb. It is not a defect and there is nothing to fix — it is a
consequence of how deployments are isolated from each other — so treat
it as a scheduling rule:

- **Don't deploy while an event is being scored and published**, unless
  the deploy is what fixes the problem.
- Prefer the gap between race days.
- After an unavoidable mid-event deploy, expect a slow first load per
  page and no lasting harm; the cache refills on its own.

Publishing does **not** have this problem. A publish purges only that
workspace's tag, and the pages regenerate one at a time as they are
asked for.

## 10. Configure the firewall

The production firewall is declared in
[`vercel-firewall.json`](vercel-firewall.json) and applied from it; don't
edit rules in the dashboard or with `vercel firewall rules …`, or the file
and production drift apart.

```sh
pnpm firewall:diff     # live config vs the file
pnpm firewall:apply    # shows the diff, asks, then replaces the live config
```

Both talk to the Vercel API with the token `scripts/vercel-env.sh` fetches
from Bitwarden. `apply` replaces
the **whole** configuration, managed rulesets included, so the diff it shows
is the review step. It refuses while the dashboard holds unpublished draft
changes, which a replace would discard.

**Bot Protection is on in challenge mode**, and AI bots are denied. Every
request the managed rules flag gets Vercel's Security Checkpoint, a
JavaScript challenge served as **HTTP 429** with `x-vercel-mitigated:
challenge`. A browser passes it on a **page load** only. Nothing that reads
the response as data can: curl, `fetch` from a server, a club's race-day app,
and the app's own `fetch` calls from a signed-in browser too, which is why
Bot Protection can flag a scorer partway through a session and their saves
fail. So anything the app serves to something other than a page load needs
a bypass rule. The current ones cover:

- `/api/v1/*` with an `Authorization` header (the CLI and API-key clients)
- `/api/v1/*` with the session cookie (the app itself, in the browser). A
  forged cookie only skips the bot check: every route still needs a valid
  session. If a challenge gets through anyway, `lib/api-client.ts` reports
  it as a security check and asks the scorer to reload, not as a rate limit
- `/api/cron/*` and `/api/health`
- the public results pages (`/p` and everything under it), `/robots.txt`
  and `/llms.txt`: search engines and AI assistants read them, and clubs frame
  them in their own websites. AI bots are let in here too, so it is
  `robots.txt` that says what may be crawled
- the published data files (`/p/**.sailscoring.json`) and indexes
  (`/p/**/index.json`)
- the published results API (`/api/public/*`, ADR-015)
- link-preview bots (WhatsApp, Slack, …) fetching `/p/` pages and the icons

The file also carries a rate-limit rule for `/api/public/`, **switched
off**. The WAF meters every request a rate-limit rule inspects, cached ones
included, past Pro's monthly allowance, so it would make the API's cheapest
requests its only billed ones. The API's read path touches storage and never
the database, and the CDN takes the polling, so nothing needs rationing yet.
Turn the rule on (`"active": true`, then `pnpm firewall:apply`) if the usage
graphs show a client abusing it.

**A new public endpoint for programs needs a rule here in the same
change.** The tell-tale is a 429 with `x-vercel-mitigated: challenge` on a
route that has no rate limit of its own.

---

## Local development

[`docs/local-dev-scripts.md`](docs/local-dev-scripts.md) is the
reference: every `pnpm` script, the `.env.local` / `.env.test` layout,
how the test paths wire together, and which commands bring the local
Postgres container up automatically (and which require `pnpm db:up`
first). Read it once and keep the tab open.

The minimum `.env.local` for the full server backend, after step 7:

```
DATABASE_URL=postgres://...                 # from Neon (Development branch)
BETTER_AUTH_SECRET=...                      # 32+ chars random
BETTER_AUTH_URL=http://localhost:3000
CREDENTIAL_KEY=...                          # 64 hex chars (`openssl rand -hex 32`)
NEXT_PUBLIC_APP_URL=http://localhost:3000
# BLOB_READ_WRITE_TOKEN / BLOB_PRIVATE_READ_WRITE_TOKEN intentionally unset — publishing uses the published_blobs Postgres fallback locally
# SCUPPER_URL / SCUPPER_API_KEY — FTP relay, only needed for the gated ftp-upload feature (a `.test` FTP host logs to tests/.ftp-uploads.log instead)
# RESEND_API_KEY intentionally unset — dev sender writes to log
RESEND_FROM="Sail Scoring <noreply@sailscoring.ie>"
```

Then `pnpm db:migrate` once and `pnpm dev` to run against your Neon dev
branch. Magic-link emails go to terminal stdout and
`tests/.magic-links.log`, not a real inbox. To run against the local
Postgres container instead, `pnpm dev:local` brings the container up
and overrides `DATABASE_URL`.

---

## Verifying a deployment

The same three checks apply to local dev, preview, and production. Replace
`$BASE` with `http://localhost:3000` / `https://<preview>.vercel.app` /
`https://app.sailscoring.ie`.

### 1. Health check

```sh
curl -s $BASE/api/health | jq
```

Expected:

```json
{ "status": "ok" }
```

A 200 with `{"status":"error",...}` body means the route reached Postgres but
the query failed; non-200 means the route handler crashed before reaching the
DB (usually a missing env var). Pipe through `jq` so the prompt doesn't
overwrite the unterminated body line.

### 2. Magic-link sign-in

Open `$BASE/sign-in` in a browser, type any email, click **Send magic link**.
The page flips to "Check your inbox at …".

The link arrives in:

- **Production / Preview (with Resend configured)** — the inbox you typed
- **Development (no Resend)** — the terminal running `pnpm dev` plus
  `tests/.magic-links.log` (one URL per line, tab-separated:
  `<iso timestamp>\t<email>\t<url>`)

Click the link in the same browser the form is in (the verify endpoint sets
the session cookie on that origin). You land on `$BASE/account` showing:

- **Signed in as** the email you typed
- **Workspace** auto-created on first sign-in (`<localpart>'s workspace`)
- **Slug** `u-<first 16 chars of user id>`
- **Role** `owner`

### 3. /account behaviour

While signed in: refreshing `/account` keeps you there. Clicking **Sign out**
clears the session and bounces you to `/`. After that, any request to
`/account` redirects to `/sign-in?callbackURL=/account` via `proxy.ts` —
the page itself also calls `requireSession()` (defence in depth, since
middleware-only auth was the failure mode of CVE-2025-29927).

### Direct DB inspection (if anything looks off)

```sh
pnpm db:studio       # browse user / organization / member rows
```

For a one-off query:

```sh
node --env-file-if-exists=.env.local -e '
  const postgres = require("postgres");
  const sql = postgres(process.env.DATABASE_URL, { prepare: false });
  sql`select id, email from "user" order by created_at desc limit 5`
    .then(console.log).finally(() => sql.end());
'
```

---

## Schema migrations

### How migrations are applied

Vercel runs the `vercel-build` script — `tsx scripts/db-migrate.ts && next
build` — for every deployment, migrating that environment's own database
before serving traffic:

- **Production** — applies pending migrations to the Neon `main` branch, then
  the new function code goes live a few seconds later.
- **Preview** — the Vercel↔Neon integration forks `preview/<git-branch>` from
  the default branch (`main`), data included, on a git branch's first preview
  deployment. Later deployments of the same git branch reuse the fork, so its
  data dates from that first deployment; each build applies whatever migrations
  are pending. For current data, or after rebasing away a migration the fork has
  already applied, delete the fork in the Neon console and deploy again. Doing
  so breaks that git branch's earlier previews.
- **Development (local)** — `pnpm db:migrate` runs the same script. It
  prefers `DATABASE_URL_UNPOOLED` and falls back to `DATABASE_URL`.

Migrations must use the **unpooled** connection. PgBouncer transaction-mode
pooling — what Neon's `-pooler` host gives you — breaks DDL.

Drizzle's `__drizzle_migrations` table makes the runner idempotent, so
re-running on every deploy is safe.

### Database timeouts

The database sets `statement_timeout` and
`idle_in_transaction_session_timeout` to 60s as defaults for every session
(migration `0138`). A query stuck on a lock or a dead client's open
transaction then ends in an error, and the request fails with a logged error
instead of running to Vercel's 300s function limit. They are database
defaults rather than connection settings because the app connects through
Neon's transaction-mode pooler, which doesn't pass session settings through.
A Neon branch forked from `main` inherits them.

Anything that legitimately runs longer turns them off for its own session:
`scripts/db-migrate.ts` does, and so does `pg_dump`. For a long ad-hoc query,
start with `set statement_timeout = 0`.

Those limits can't help when a pooled connection stops answering without
closing, since the database's error never arrives. So the app's client
(`lib/db/client.ts`, limits in `lib/time-limits.ts`) has its own:

- **A query:** 15s, waiting for a connection included. It is then cancelled,
  and if that isn't answered within another 5s the connection is closed and
  the next query opens a new one.
- **Starting a transaction:** 10s waiting for a connection.
- **Opening a connection:** 10s an attempt.
- **Scripts:** 75s for a query or a transaction's wait and 30s to connect, so
  that the database's 60s is what stops a long statement such as deleting a
  workspace.

A request that hits one is logged and answered with a 503, which the CLI
retries. Whether a write on a closed connection took effect is unknown, as it
is after a 504.

### Expand-contract: migrations must be backwards-compatible

Build-time migrate means the schema is updated a few seconds **before** the
new function code goes live. For that window, old code runs against new
schema. Every migration has to survive that. (Old schema vs. new code is also
possible if a deploy fails mid-flip; same defence applies.)

The rules:

- **Adding a column** — must be nullable or have a default. Old code ignores
  it; safe to land in one deploy.
- **Renaming a column** — never in one step. Add the new column, deploy code
  that writes both, backfill, deploy code that reads from the new column,
  deploy code that stops writing the old, drop the old column. Five deploys
  minimum.
- **Removing a column** — stop writing it (deploy 1), drop it (deploy 2).
- **Tightening a constraint** (`NOT NULL`, FK, `UNIQUE`) — backfill or clean
  offending rows first (deploy 1), add the constraint in a separate
  migration (deploy 2). A single migration that backfills *and* tightens
  will fail on prod the moment the data isn't already clean.
- **Locking DDL** — Drizzle's generated `ALTER`s are lightweight in normal
  cases, but anything that rewrites a table or holds an `ACCESS EXCLUSIVE`
  lock needs to be applied out-of-band against prod with a maintenance plan,
  not via the deploy.

If a change can't be done as one of the above, do it as a sequence of
deploys, not as one clever migration.

The same rules cover a migration that rewrites the **contents** of a jsonb
column rather than its DDL. When that rewrite removes meaning, such as a
setting leaving the model or a value becoming fixed behaviour, it has more to
do: guard against rows it can't upgrade honestly, and upgrade the copies the
database doesn't hold (files, revision snapshots, published exports). See
[ADR-013](docs/design/decisions/013-removing-meaning-from-stored-formats.md).

---

## Custom domain

To serve the app from `app.sailscoring.ie`:

1. **Settings → Domains → Add** → `app.sailscoring.ie`
2. Add the CNAME record at your registrar:

   | Type  | Name  | Value                  |
   |-------|-------|------------------------|
   | CNAME | `app` | `cname.vercel-dns.com` |

3. Wait for DNS propagation (usually a few minutes).

When the custom domain is live, also set:

```sh
vercel env rm NEXT_PUBLIC_APP_URL    # if a placeholder was set
vercel env add NEXT_PUBLIC_APP_URL   # https://app.sailscoring.ie (Production)
```

`BETTER_AUTH_URL` for Production should already be `https://app.sailscoring.ie`.

---

## Debug logging

### Client (per-browser)

Open browser DevTools console:

```js
localStorage.setItem('sailscoring:debug', '1')   // Sail Scoring core
localStorage.setItem('scupper:debug', '1')       // scupper calls
```

Logs appear under the **Verbose** level (hidden by default — enable in the
console filter). Disable with `removeItem`. Per-browser; no redeploy needed.

### Server

Function logs are visible in the Vercel dashboard under **Logs** for each
deployment, or via `vercel logs <deployment-url>`.

---

## Data persistence

All scoring data (series, competitors, races, finishes) lives in
Postgres, scoped per workspace. Authentication state (users, sessions,
organisations, members) lives in the same database via Better Auth.
Data is shared across every browser the scorer signs in from, and
across every member of a shared workspace.
