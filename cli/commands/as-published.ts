import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { ApiError, SailscoringClient } from '../client';
import { resolveConfig } from '../config';
import { withRetry } from '../retry';

/**
 * `sailscoring as-published …` — the archive-repo side of ADR-010 (#283).
 * What a class archive's CI runs after a push: upload the generated ingest
 * documents (idempotent — unchanged documents are no-ops server-side), then
 * apply the identity manifest. Each write leaves the public site alone, and
 * one refresh at the end brings it up to date: rebuilding the workspace's
 * snapshot after every document would make a run quadratic in its size. A pure `/api/v1` client like the rest of the
 * CLI; the credential is the workspace's `archivist` key.
 *
 *   as-published push <dir> [--convert] [--force]
 *       <dir>/series/*.json ingest documents + optional <dir>/identities.json
 *   as-published push-series <file…> [--convert] [--force]
 *   as-published identities <manifest.json>
 *   as-published delete <seriesId…>
 */

function makeClient(flags: Record<string, string>): SailscoringClient | null {
  const cfg = resolveConfig({ baseUrl: flags['base-url'] });
  if (!cfg.token) {
    console.error(
      'not logged in — run `sailscoring auth login` (or set SAILSCORING_TOKEN)',
    );
    return null;
  }
  return new SailscoringClient({
    baseUrl: cfg.baseUrl,
    token: cfg.token,
    oauth: cfg.oauth,
    workspace:
      flags.workspace && flags.workspace !== 'true' ? flags.workspace : undefined,
  });
}

interface SeriesDocFile {
  path: string;
  doc: { series?: { id?: string; name?: string } };
}

function readDocFile(path: string): SeriesDocFile {
  const doc = JSON.parse(readFileSync(path, 'utf8')) as SeriesDocFile['doc'];
  return { path, doc };
}

/** Bring the public site up to date once a run's writes are done. Run even
 *  when nothing changed: a refresh with nothing to rebuild is cheap, and it
 *  repairs a run that stopped before its refresh. */
async function refreshPublicSite(client: SailscoringClient): Promise<number> {
  try {
    await withRetry(() => client.refreshArchive());
    return 0;
  } catch (err) {
    console.error(
      `public site refresh failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return 1;
  }
}

async function pushDocs(
  client: SailscoringClient,
  files: SeriesDocFile[],
  opts: { convert: boolean; force: boolean },
): Promise<number> {
  let applied = 0;
  let unchanged = 0;
  let failed = 0;
  for (const file of files) {
    const id = file.doc.series?.id;
    const name = file.doc.series?.name ?? file.path;
    if (!id) {
      console.error(`  ✗ ${file.path}: no series.id in document`);
      failed++;
      continue;
    }
    try {
      const result = await withRetry(() =>
        client.putArchiveSeries(id, file.doc, { ...opts, deferRefresh: true }),
      );
      if (result.unchanged) {
        unchanged++;
      } else {
        applied++;
        const pages = result.published?.pages.length ?? 0;
        console.log(`  ✓ ${name} (${pages} page${pages === 1 ? '' : 's'})`);
      }
    } catch (err) {
      failed++;
      const detail =
        err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err);
      console.error(`  ✗ ${name}: ${detail}`);
    }
  }
  console.log(
    `\n${applied} applied, ${unchanged} unchanged, ${failed} failed (${files.length} total)`,
  );
  return failed > 0 ? 1 : 0;
}

async function pushIdentities(
  client: SailscoringClient,
  manifestPath: string,
): Promise<number> {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  try {
    const r = await withRetry(() =>
      client.applyArchiveIdentities(manifest, { deferRefresh: true }),
    );
    console.log(
      `identities: ${r.manifest.identitiesWritten} from the manifest (${r.manifest.competitorsLinked} rows linked), ${r.autoPass.identitiesCreated} drafted (${r.autoPass.competitorsLinked} rows linked), ${r.orphansRemoved} orphaned removed`,
    );
    if (r.manifest.unresolvedMembers > 0) {
      console.error(
        `  ⚠ ${r.manifest.unresolvedMembers} manifest member rows did not resolve`,
      );
    }
    if (r.manifest.duplicateSlugs.length > 0) {
      console.error(
        `  ⚠ duplicate manifest slugs: ${r.manifest.duplicateSlugs.join(', ')}`,
      );
    }
    return 0;
  } catch (err) {
    console.error(
      `identities failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return 1;
  }
}

async function pushRankingDocs(
  client: SailscoringClient,
  paths: string[],
  opts: { force: boolean },
): Promise<number> {
  let applied = 0;
  let unchanged = 0;
  let failed = 0;
  for (const path of paths) {
    const doc = JSON.parse(readFileSync(path, 'utf8')) as {
      ranking?: { id?: string; name?: string };
    };
    const id = doc.ranking?.id;
    const name = doc.ranking?.name ?? path;
    if (!id) {
      console.error(`  \u2717 ${path}: no ranking.id in document`);
      failed++;
      continue;
    }
    try {
      const result = await withRetry(() =>
        client.putArchiveRanking(id, doc, { ...opts, deferRefresh: true }),
      );
      if (result.unchanged) {
        unchanged++;
      } else {
        applied++;
        console.log(
          `  \u2713 ${name} (${result.rankedCount} ranked, ${result.linkedRows} linked)`,
        );
      }
    } catch (err) {
      failed++;
      const detail =
        err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err);
      console.error(`  \u2717 ${name}: ${detail}`);
    }
  }
  console.log(
    `\n${applied} applied, ${unchanged} unchanged, ${failed} failed (${paths.length} total)`,
  );
  return failed > 0 ? 1 : 0;
}

/**
 * Push an archive repo's generated output: `<dir>/series/*.json`, then
 * `<dir>/identities.json` if there is one, then `<dir>/rankings/*.json`,
 * then one refresh of the public site.
 */
export async function pushArchiveDir(
  client: SailscoringClient,
  dir: string,
  opts: { convert: boolean; force: boolean },
): Promise<number> {
  const seriesDir = join(dir, 'series');
  let entries: string[];
  try {
    entries = readdirSync(seriesDir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => join(seriesDir, f));
  } catch {
    console.error(`as-published push: no series/ directory under ${dir}`);
    return 1;
  }
  const files = entries.map(readDocFile);
  console.log(`pushing ${files.length} series documents from ${seriesDir}`);
  const pushExit = await pushDocs(client, files, opts);

  const manifestPath = join(dir, 'identities.json');
  let hasManifest = false;
  try {
    hasManifest = statSync(manifestPath).isFile();
  } catch {
    hasManifest = false;
  }
  let idExit = 0;
  if (hasManifest) idExit = await pushIdentities(client, manifestPath);

  // Season rankings (#309): optional rankings/ subdir of ranking
  // ingest documents, pushed after identities so slugs referenced by
  // rows already exist (order isn't load-bearing — ids are
  // deterministic — but the summary reads better).
  const rankingsDir = join(dir, 'rankings');
  let rankingEntries: string[] = [];
  try {
    rankingEntries = readdirSync(rankingsDir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => join(rankingsDir, f));
  } catch {
    rankingEntries = [];
  }
  let rankExit = 0;
  if (rankingEntries.length > 0) {
    console.log(`pushing ${rankingEntries.length} ranking documents from ${rankingsDir}`);
    rankExit = await pushRankingDocs(client, rankingEntries, opts);
  }
  const refreshExit = await refreshPublicSite(client);
  return pushExit || idExit || rankExit || refreshExit;
}

export async function asPublishedCommand(
  rest: string[],
): Promise<number> {
  const [verb, ...r] = rest;
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < r.length; i++) {
    const arg = r[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = r[i + 1];
      if (next === undefined || next.startsWith('--')) flags[key] = 'true';
      else {
        flags[key] = next;
        i++;
      }
    } else {
      positional.push(arg);
    }
  }
  const opts = {
    convert: flags.convert === 'true',
    force: flags.force === 'true',
  };

  const client = makeClient(flags);
  if (!client) return 1;

  switch (verb) {
    case 'push': {
      const dir = positional[0];
      if (!dir) {
        console.error('as-published push: a directory is required');
        return 1;
      }
      return pushArchiveDir(client, dir, opts);
    }
    case 'push-ranking': {
      if (positional.length === 0) {
        console.error('as-published push-ranking: at least one file is required');
        return 1;
      }
      const exit = await pushRankingDocs(client, positional, opts);
      const refreshExit = await refreshPublicSite(client);
      return exit || refreshExit;
    }
    case 'delete-ranking': {
      if (positional.length === 0) {
        console.error('as-published delete-ranking: at least one rankingId is required');
        return 1;
      }
      let failed = 0;
      for (const id of positional) {
        try {
          await client.deleteArchiveRanking(id);
          console.log(`  \u2713 ${id}`);
        } catch (err) {
          failed++;
          console.error(
            `  \u2717 ${id}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      return failed > 0 ? 1 : 0;
    }
    case 'push-series': {
      if (positional.length === 0) {
        console.error('as-published push-series: at least one file is required');
        return 1;
      }
      const exit = await pushDocs(client, positional.map(readDocFile), opts);
      const refreshExit = await refreshPublicSite(client);
      return exit || refreshExit;
    }
    case 'identities': {
      const file = positional[0];
      if (!file) {
        console.error('as-published identities: a manifest file is required');
        return 1;
      }
      const exit = await pushIdentities(client, file);
      const refreshExit = await refreshPublicSite(client);
      return exit || refreshExit;
    }
    case 'delete': {
      if (positional.length === 0) {
        console.error('as-published delete: at least one seriesId is required');
        return 1;
      }
      let failed = 0;
      for (const id of positional) {
        try {
          await client.deleteArchiveSeries(id);
          console.log(`  ✓ ${id}`);
        } catch (err) {
          failed++;
          console.error(
            `  ✗ ${id}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      return failed > 0 ? 1 : 0;
    }
    default:
      console.error(
        `as-published: unknown verb \`${verb ?? ''}\` (expected push|push-series|identities|delete)`,
      );
      return 1;
  }
}
