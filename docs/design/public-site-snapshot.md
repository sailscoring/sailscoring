# The public site snapshot

Every `/p` page is rendered from a snapshot in a private Blob store, never from
Postgres (#792). The CDN keeps a page for a day, but a crawler walking an
archive misses the CDN on every page, and when a miss read Postgres it kept
Neon awake for hours. Now a miss costs a function invocation and a couple of
Blob reads.

## Shape

Under `site/v1/` (`lib/public-site/format.ts`):

- `workspaces.json` — slug → workspace id, for every workspace with
  something public. `directory.json` — the `/p` directory.
- `{ws}/nav.json` — one per workspace, overwritten on each rebuild: the
  workspace's name, logo and features, folder metadata, season rows,
  categories, redirects, and the hashed keys of everything else.
- `{ws}/{name}.{hash}.json` — content-addressed objects the nav names: one
  per published slug group, the listing, the `index.json` rows, the
  competitor index, each ranking (computed ladders are computed here, over
  published placings).
- `{ws}/competitor/{slug}.json` — a timeline at a fixed key, so the nav
  needn't list thousands of them; `people.json` records their hashes so a
  rebuild writes only those that changed. The identity id's key holds an
  alias to the slug.

Results pages and data files stay where publishing puts them, in the public
Blob store; the slug group carries their addresses.

The snapshot has a private store because most of it is overwritten in place and
must be read back as last written, by the next rebuild above all: one that
starts from an old nav or `people.json` loses track of what it should delete. A
read of a public file can come from Blob's cache, a minute or more out of date;
a private store has a read that can't (`readPublishedObject`). Only the
content-addressed objects, which never change, are read through the cache. The
published results API's files are kept the same way.

## Rebuilding

Writers call `refreshPublicSite(ws)` (`lib/public-site/refresh.ts`) after
they commit, where they used to purge the CDN; it rebuilds, then purges.
Within an API request the calls are held back and made once at the end. An
archive run goes further: `as-published push` sends each document with
`?refresh=0`, and `POST /api/v1/archive/refresh` once at the end, so a run
of hundreds of series rebuilds the workspace once rather than per series.

A rebuild computes three digests in Postgres — the site part, the people
part, the instance — and rebuilds only the parts whose digest changed, and
then writes only objects whose key is new. Afterwards it rechecks the
digests and goes round again if a concurrent write moved them.

One rebuild of a workspace runs at a time, under a Postgres advisory lock
(`lib/db/advisory-lock.ts`), and another waits its turn for up to 15 seconds.
Each works from the nav and `people.json` the last one wrote, so two at once
could leave an old timeline in place, or one that nothing names and so nothing
deletes. Changes to a publication take turns in the same way
(`lib/publication-lock.ts`), and the refresh follows once that lock is let go.

The instance digest covers every workspace, so its rebuild has a lock of its
own, which isn't always waited for: a refresh that finds it taken leaves its
write to the holder, which rechecks the digest after letting go. Two writes
don't return until the holder has dealt with them, for up to 15 seconds: one
from a workspace that `workspaces.json` doesn't have yet, on its first publish
or at a new slug, since all its pages are a 404 until it does; and a change to
how a workspace is listed in the directory. Keys the nav stops naming are
deleted a day later, so a reader holding the old nav can still follow it.

Every query, Blob call and purge has a time limit (`lib/time-limits.ts`), so a
refresh fails rather than hang. A failed refresh never fails the write it
follows: it is logged with the stage it failed at, and tried once more after
the response. The archive refresh call is the exception, as it has no write to
protect: it answers 503, and the CLI tries it again.

A rebuild also works out which public pages changed, by comparing the new nav's
index rows with the old one's, and sends their addresses to search engines
with IndexNow once the response has gone (`lib/public-site/changed-pages.ts`,
`lib/indexnow.ts`). An archive run refreshes once at its end, so it is sent as
one batch. Production only, and only for workspaces the sitemaps list.

A missing snapshot, or one in an older format, is built on first read. A
daily cron forces a full rebuild and purges whatever changed, so a writer
that missed its refresh is stale for a day at most. For a change made
outside the app, `pnpm public-site:refresh:prod`.

## Reading

`lib/public-site/read.ts` holds the nav in instance memory and revalidates it
with a conditional get on each request; content objects are immutable and
kept in a small LRU. Page ETags are derived from the nav's, so a rebuild
changes every page's ETag, as broad as the purge that follows it. An ESLint
rule keeps `app/p` from importing anything that queries Postgres.
