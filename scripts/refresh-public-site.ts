/**
 * Operator rebuild of the public site snapshot, the store every `/p` page is
 * served from.
 *
 *   pnpm public-site:refresh:prod <workspace-id>…   # those workspaces, from scratch
 *   pnpm public-site:refresh:prod --all             # every workspace with something public
 *
 * Every write the app and the operator scripts make refreshes the snapshot
 * itself, and a daily cron rebuilds it all, so this is for a change made some
 * other way — a migration, a `db:psql` edit — and for the first build after
 * a deploy that changes the snapshot's format. A rebuild writes only what
 * changed, so it is cheap to run when in doubt.
 *
 * Run from a terminal, it can't reach the CDN, so it prints the purge command
 * for the workspaces whose snapshot changed. Exits 1 if any could not be
 * rebuilt; running it again is safe.
 */

import { printPublicCacheReminder } from './public-cache-reminder';
import { paceObjectWrites } from '@/lib/blob-storage';
import { blobTokenProblem } from '@/lib/blob-tokens';
import {
  rebuildAllPublicSites,
  rebuildInstance,
  rebuildWorkspace,
} from '@/lib/public-site/refresh';

/** Past this many, the purge reminder names the whole CDN, not each workspace. */
const MAX_LISTED = 16;

/** Well under what Blob allows, which the running app shares. */
const WRITES_PER_SECOND = 30;

function usage(): never {
  console.error('usage: public-site:refresh <workspace-id>… | --all');
  process.exit(2);
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.length === 0) usage();
  if (args.some((a) => a.startsWith('-') && a !== '--all')) usage();

  const problem = blobTokenProblem();
  if (problem) throw new Error(problem);
  paceObjectWrites(WRITES_PER_SECOND);

  let changed: string[];
  let failed: string[] = [];
  if (args.includes('--all')) {
    ({ changed, failed } = await rebuildAllPublicSites());
  } else {
    changed = [];
    for (const id of args) {
      if (await rebuildWorkspace(id, { force: true })) changed.push(id);
    }
    await rebuildInstance({ force: true });
  }
  if (changed.length === 0) {
    if (failed.length === 0) console.log('every snapshot was already current');
  } else if (changed.length <= MAX_LISTED) {
    console.log(`rebuilt ${changed.length} workspace snapshot(s): ${changed.join(' ')}`);
    printPublicCacheReminder(changed);
  } else {
    // Too many to purge by tag: empty the whole CDN instead.
    console.log(`rebuilt ${changed.length} workspace snapshots`);
    console.error(
      'If this ran against production, the public pages are still cached. Drop them all with:\n' +
        '  pnpm vercel cache purge',
    );
  }
  if (failed.length > 0) {
    console.error(`could not rebuild ${failed.length} snapshot(s): ${failed.join(' ')}. Run this again.`);
    return 1;
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err);
    for (let cause = (err as Error)?.cause; cause; cause = (cause as Error)?.cause) {
      console.error('caused by:', cause);
    }
    process.exit(1);
  },
);
