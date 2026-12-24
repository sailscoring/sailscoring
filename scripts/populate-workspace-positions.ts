/**
 * Operator pass: give the workspaces of known clubs their venue position, as
 * choosing the club's built-in logo does for a workspace set up today.
 *
 * A club workspace with no position gets one from the canonical logo set
 * (`sailscoring/canonical-logos`), whose club entries record where each club
 * is. Which club a workspace is, in this order:
 *
 *   - what `--club <workspace>=<club id>` says, for one it can't work out;
 *   - its own logo, when that is a built-in club logo;
 *   - its name, when that is a club's name in the set;
 *   - its slug, when that is a club's id in the set.
 *
 * A position somebody has set is never changed, and series are left alone:
 * the position is copied into a series when it is created, so those already
 * made keep what they have. Personal workspaces are skipped.
 *
 * Without `--apply` nothing is written: the pass reports what it would do,
 * and lists the club workspaces it has no position for.
 *
 *   pnpm workspace-positions:prod                          # report only
 *   pnpm workspace-positions:prod --workspace hyc          # one workspace
 *   pnpm workspace-positions:prod --apply                  # write them
 *   pnpm workspace-positions:prod --club bsc=bray-sc       # name a club by hand
 */

import { asc, eq } from 'drizzle-orm';

import { blobTokenProblem } from '@/lib/blob-tokens';
import { canonicalLogoForUrl, clubsWithPosition, clubWithPositionNamed } from '@/lib/canonical-logos';
import { getDb, getDbClient } from '@/lib/db/client';
import { organization } from '@/lib/db/schema/auth';
import { parseOrgMetadata, type WorkspacePosition } from '@/lib/features';
import { refreshPublicSite } from '@/lib/public-site/refresh';
import { writeWorkspacePosition } from '@/lib/workspace-position';
import { printPublicCacheReminder } from '@/scripts/public-cache-reminder';

export interface ClubMatch {
  id: string;
  displayName: string;
  position: WorkspacePosition;
  by: 'command line' | 'logo' | 'name' | 'slug';
}

/** The club a workspace is, and how that was worked out. */
export function matchClub(
  workspace: { slug: string; name: string; logo: string | null },
  byHand: ReadonlyMap<string, string> = new Map(),
): ClubMatch | null {
  const clubs = clubsWithPosition();
  const byId = (id: string | undefined) => clubs.find((c) => c.id === id);
  const found = (club: ReturnType<typeof byId>, by: ClubMatch['by']): ClubMatch | null =>
    club ? { id: club.id, displayName: club.displayName, position: club.position, by } : null;
  return (
    found(byId(byHand.get(workspace.slug)), 'command line') ??
    found(byId(canonicalLogoForUrl(workspace.logo ?? '')?.id), 'logo') ??
    found(clubWithPositionNamed(workspace.name), 'name') ??
    found(byId(workspace.slug), 'slug')
  );
}

function usage(problem: string): never {
  throw new Error(
    `${problem}\nusage: workspace-positions [--apply] [--workspace <slug>] [--club <workspace>=<club id>]…`,
  );
}

function parseArgs(argv: string[]): {
  apply: boolean;
  only: string | null;
  byHand: Map<string, string>;
} {
  let apply = false;
  let only: string | null = null;
  const byHand = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--apply') {
      apply = true;
    } else if (argv[i] === '--workspace') {
      only = argv[++i] ?? usage('--workspace takes a slug');
    } else if (argv[i] === '--club') {
      const [slug, id, ...rest] = (argv[++i] ?? '').split('=');
      if (!slug || !id || rest.length > 0) usage('--club takes <workspace>=<club id>');
      if (!clubsWithPosition().some((c) => c.id === id)) {
        usage(`no club "${id}" with a position in the canonical logo set`);
      }
      byHand.set(slug, id);
    } else {
      usage(`unknown argument "${argv[i]}"`);
    }
  }
  return { apply, only, byHand };
}

export async function runCli(argv: string[]): Promise<number> {
  const { apply, only, byHand } = parseArgs(argv);
  if (apply) {
    const problem = blobTokenProblem();
    if (problem) throw new Error(problem);
  }

  const rows = await getDb()
    .select({
      id: organization.id,
      slug: organization.slug,
      name: organization.name,
      logo: organization.logo,
      metadata: organization.metadata,
    })
    .from(organization)
    .where(only ? eq(organization.slug, only) : undefined)
    .orderBy(asc(organization.slug));
  if (only && rows.length === 0) usage(`no workspace "${only}"`);
  for (const slug of byHand.keys()) {
    if (!rows.some((r) => r.slug === slug)) usage(`no workspace "${slug}"`);
  }

  const written: string[] = [];
  const unmatched: string[] = [];
  let already = 0;
  let matched = 0;
  for (const row of rows) {
    const meta = parseOrgMetadata(row.metadata, row.slug);
    if (meta.kind !== 'club') continue;
    const name = `${row.slug} (${row.name})`;
    if (meta.position) {
      already++;
      console.log(`${name}  KEEPS  ${meta.position.lat}, ${meta.position.lng}`);
      continue;
    }
    const club = matchClub(row, byHand);
    if (!club) {
      unmatched.push(name);
      continue;
    }
    matched++;
    const { lat, lng } = club.position;
    console.log(
      `${name}  ${apply ? 'SET' : 'WOULD SET'}  ${lat}, ${lng}  ${club.displayName}, by its ${club.by}`,
    );
    if (apply) {
      await writeWorkspacePosition(row.id, club.position);
      written.push(row.id);
    }
  }
  // The workspace's own page and the directory's map now show it.
  for (const id of written) await refreshPublicSite(id);
  printPublicCacheReminder(written);

  if (unmatched.length > 0) {
    console.log(`\nNo known club for:\n${unmatched.map((n) => `  ${n}`).join('\n')}`);
  }
  console.log(
    `\n${apply ? 'set' : 'would set'} ${matched}, ${already} already had a position, ` +
      `${unmatched.length} not matched to a club`,
  );
  return 0;
}

// "main module" check. `tsx scripts/populate-workspace-positions.ts` runs this
// file directly; importing it from a test does not.
if (require.main === module) {
  void (async () => {
    let code = 1;
    try {
      code = await runCli(process.argv.slice(2));
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      // A failed query's own message is only its SQL; why it failed is beneath.
      for (let cause = (err as Error)?.cause; cause; cause = (cause as Error)?.cause) {
        const { code, message } = cause as { code?: string; message?: string };
        console.error('caused by:', [code, message || String(cause)].filter(Boolean).join(' '));
      }
    }
    await getDbClient().end();
    process.exit(code);
  })();
}
