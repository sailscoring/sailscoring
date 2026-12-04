/**
 * Operator pass: capture the placings of publications made before placings
 * were captured, so the public ranking ladder, competitor timelines and
 * competitor index — which read nothing else — show them.
 *
 * Each publication's placings are taken from its live series, kept to the
 * fleets its live pages show (as a publish keeps them):
 *
 *   - Unchanged since the publish (`series.version` still equals
 *     `published_version`): the live series is what the pages were built
 *     from, so the placings are exactly the published ones.
 *   - Edited since: the live series is the nearest record there is. These
 *     pages were scored from it until now, so this shows no more than they
 *     already did, and the scorer's next publish replaces it. Listed in the
 *     report, so they can be told apart.
 *
 * Skipped: as-published archives (their stored results are the record, read
 * directly), orphans (their series and its competitors are gone), and
 * publications that already have placings.
 *
 * Without `--apply` nothing is written: the pass reports what it would do.
 *
 *   pnpm published-placings:prod                     # report only
 *   pnpm published-placings:prod --workspace hyc     # one workspace
 *   pnpm published-placings:prod --apply             # write them
 */

import { and, eq, notExists } from 'drizzle-orm';

import { exportReposFor } from '@/lib/api-handlers/publish';
import { getDb, getDbClient } from '@/lib/db/client';
import { organization } from '@/lib/db/schema/auth';
import { publishedPlacings, publishedSeries, series } from '@/lib/db/schema/series';
import { createRepos } from '@/lib/postgres-repository';
import { coverageOf, followPages, groupCoverage, type PublishedPlacing } from '@/lib/published-placings';
import { currentPlacings } from '@/lib/results-export';
import type { PublishedSeriesPage } from '@/lib/types';
import { printPublicCacheReminder } from '@/scripts/public-cache-reminder';
import { refreshPublicSite } from '@/lib/public-site/refresh';

interface Row {
  id: string;
  slug: string;
  workspaceId: string;
  workspaceSlug: string;
  pages: PublishedSeriesPage[];
  publishedVersion: number;
  seriesId: string | null;
  seriesName: string | null;
  seriesVersion: number | null;
  asPublished: boolean | null;
}

type Outcome =
  | { kind: 'capture'; exact: boolean; placings: PublishedPlacing[] }
  | { kind: 'skip'; reason: string };

/** The placings a publication's live pages show, from its live series. */
async function placingsFor(row: Row): Promise<PublishedPlacing[] | null> {
  const seriesId = row.seriesId!;
  const placings = await currentPlacings(exportReposFor(row.workspaceId), seriesId);
  if (!placings) return null;
  const repos = createRepos({ workspaceId: row.workspaceId });
  const [live, fleetRows] = await Promise.all([
    repos.series.get(seriesId),
    repos.fleets.listBySeries(seriesId),
  ]);
  const shown = coverageOf(row.pages, groupCoverage(live?.publishingGroups, fleetRows));
  return followPages([], placings, shown, shown);
}

async function plan(row: Row): Promise<Outcome> {
  if (row.seriesId === null) return { kind: 'skip', reason: 'orphaned' };
  if (row.asPublished) return { kind: 'skip', reason: 'as-published: its stored results are read directly' };
  const placings = await placingsFor(row);
  if (!placings) return { kind: 'skip', reason: 'series not found' };
  return { kind: 'capture', exact: row.seriesVersion === row.publishedVersion, placings };
}

export async function runCli(argv: string[]): Promise<number> {
  const apply = argv.includes('--apply');
  const wsAt = argv.indexOf('--workspace');
  const workspaceSlug = wsAt === -1 ? null : argv[wsAt + 1];

  const rows: Row[] = await getDb()
    .select({
      id: publishedSeries.id,
      slug: publishedSeries.slug,
      workspaceId: publishedSeries.workspaceId,
      workspaceSlug: organization.slug,
      pages: publishedSeries.pages,
      publishedVersion: publishedSeries.publishedVersion,
      seriesId: publishedSeries.seriesId,
      seriesName: series.name,
      seriesVersion: series.version,
      asPublished: series.asPublished,
    })
    .from(publishedSeries)
    .innerJoin(organization, eq(publishedSeries.workspaceId, organization.id))
    .leftJoin(series, eq(publishedSeries.seriesId, series.id))
    .where(
      and(
        notExists(
          getDb()
            .select({ one: publishedPlacings.publicationId })
            .from(publishedPlacings)
            .where(eq(publishedPlacings.publicationId, publishedSeries.id)),
        ),
        workspaceSlug ? eq(organization.slug, workspaceSlug) : undefined,
      ),
    );

  const touched = new Set<string>();
  let exact = 0;
  let approximate = 0;
  let skipped = 0;
  for (const row of rows) {
    const name = `${row.workspaceSlug}/${row.slug}${row.seriesName ? ` (${row.seriesName})` : ''}`;
    let outcome: Outcome;
    try {
      outcome = await plan(row);
    } catch (err) {
      outcome = { kind: 'skip', reason: `failed: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (outcome.kind === 'skip') {
      skipped++;
      console.log(`${name}  SKIP  ${outcome.reason}`);
      continue;
    }
    const basis = outcome.exact ? 'unchanged since publishing' : 'EDITED SINCE PUBLISHING: from the live series';
    console.log(
      `${name}  ${apply ? 'CAPTURED' : 'WOULD CAPTURE'}  ${outcome.placings.length} placing(s), ${basis}`,
    );
    if (outcome.exact) exact++;
    else approximate++;
    if (apply && outcome.placings.length > 0) {
      await getDb().transaction(async (tx) => {
        await tx.delete(publishedPlacings).where(eq(publishedPlacings.publicationId, row.id));
        for (let i = 0; i < outcome.placings.length; i += 500) {
          await tx.insert(publishedPlacings).values(
            outcome.placings.slice(i, i + 500).map((p) => ({
              publicationId: row.id,
              workspaceId: row.workspaceId,
              ...p,
            })),
          );
        }
      });
      touched.add(row.workspaceId);
    }
  }
  // The public ranking and competitor pages now read what was written.
  for (const workspaceId of touched) await refreshPublicSite(workspaceId);
  // Run from a terminal, that purge is a no-op: it only reaches the CDN
  // from inside a Vercel function.
  printPublicCacheReminder(touched);

  console.log(
    `\n${rows.length} publication${rows.length === 1 ? '' : 's'} without placings: ` +
      `${apply ? 'captured' : 'would capture'} ${exact} unchanged since publishing and ` +
      `${approximate} edited since, skipped ${skipped}`,
  );
  return 0;
}

// "main module" check. `tsx scripts/backfill-published-placings.ts` runs this
// file directly; importing it from a test does not.
const isMain = require.main === module;
if (isMain) {
  void (async () => {
    let code = 1;
    try {
      code = await runCli(process.argv.slice(2));
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
    }
    await getDbClient().end();
    process.exit(code);
  })();
}
