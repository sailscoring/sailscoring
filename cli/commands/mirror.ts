import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

import { publishedFilesListSchema } from '../../lib/validation/published-files';
import { SailscoringClient } from '../client';
import { resolveConfig } from '../config';
import {
  emptyManifest,
  MIRROR_MANIFEST_VERSION,
  planMirror,
  serializeManifest,
  type MirrorManifest,
} from '../mirror';
import { withRetry, type RetryOptions } from '../retry';

/**
 * `published mirror --workspace <slug> --out <dir> [--include-as-published]`:
 * copy a workspace's publications — each page as stored, and its data file —
 * into a directory, with a `manifest.json` of what each publication is and
 * where its files are. Run on a schedule from an archive repo, it keeps a
 * copy of everything the workspace publishes. `cli/mirror.ts` has the rules.
 */

export const MANIFEST_FILE = 'manifest.json';

export interface MirrorRunOptions {
  workspace: string;
  out: string;
  includeAsPublished: boolean;
  /** `YYYY-MM-DD`; today, in UTC, by default. */
  today?: string;
  log?: (message: string) => void;
  retry?: RetryOptions;
}

export interface MirrorRunResult {
  fetched: number;
  failed: number;
  removed: number;
  unpublished: number;
  manifestChanged: boolean;
}

/** Write a file only when its bytes differ, so an unchanged file is left
 *  alone. Returns whether it wrote. */
function writeIfChanged(path: string, content: string): boolean {
  if (existsSync(path) && readFileSync(path, 'utf8') === content) return false;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return true;
}

/** Whether an ETag names this content hash. A server that compresses the
 *  response marks the ETag weak (`W/"…"`), as Vercel does; the file under it
 *  is the same one. */
function sameHash(etag: string, contentHash: string): boolean {
  return etag.replace(/^W\//, '') === `"${contentHash}"`;
}

/** Remove a file, then each folder above it the removal left empty, up to
 *  the mirror directory. */
function removeFile(root: string, path: string): void {
  if (!existsSync(path)) return;
  unlinkSync(path);
  for (let dir = dirname(path); dir !== root && dir.startsWith(root + sep); dir = dirname(dir)) {
    if (readdirSync(dir).length > 0) break;
    rmdirSync(dir);
  }
}

function readManifest(path: string, workspace: string): MirrorManifest {
  if (!existsSync(path)) return emptyManifest(workspace);
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as MirrorManifest;
  if (manifest.version !== MIRROR_MANIFEST_VERSION) {
    throw new Error(`${path}: manifest version ${manifest.version} is not one this CLI writes`);
  }
  if (manifest.workspace !== workspace) {
    throw new Error(`${path} mirrors workspace ${manifest.workspace}, not ${workspace}`);
  }
  return manifest;
}

export async function runMirror(
  client: SailscoringClient,
  opts: MirrorRunOptions,
): Promise<MirrorRunResult> {
  const log = opts.log ?? console.error;
  const root = resolve(opts.out);
  const inside = (path: string) => {
    const full = resolve(root, path);
    if (!full.startsWith(root + sep)) throw new Error(`refusing to write outside ${root}: ${path}`);
    return full;
  };
  const manifestPath = join(root, MANIFEST_FILE);
  const previous = readManifest(manifestPath, opts.workspace);
  const listing = publishedFilesListSchema.parse(
    await withRetry(() => client.listPublishedFiles(), opts.retry),
  );
  const plan = planMirror(previous, listing, {
    workspace: opts.workspace,
    includeAsPublished: opts.includeAsPublished,
    today: opts.today ?? new Date().toISOString().slice(0, 10),
    exists: (path) => existsSync(inside(path)),
  });

  const fetched = new Set<string>();
  for (const job of plan.fetch) {
    try {
      const files: { path: string; body: string }[] = [];
      for (const file of job.files) {
        const { body, etag } = await withRetry(() => client.fetchPublishedFile(file.url), opts.retry);
        // Republished since it was listed: its files would be a mix of two
        // publishes. The next run gets it whole.
        if (etag !== null && !sameHash(etag, job.contentHash)) {
          throw new Error('republished while it was being copied; left for the next run');
        }
        files.push({ path: file.path, body });
      }
      for (const file of files) writeIfChanged(inside(file.path), file.body);
      fetched.add(job.id);
    } catch (err) {
      log(`${job.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const { remove, manifest } = plan.finish(fetched);
  for (const path of remove) removeFile(root, inside(path));
  mkdirSync(root, { recursive: true });
  const manifestChanged = writeIfChanged(manifestPath, serializeManifest(manifest));

  const unpublished = Object.values(manifest.publications).filter(
    (e) => e.status === 'unpublished',
  ).length;
  return {
    fetched: fetched.size,
    failed: plan.fetch.length - fetched.size,
    removed: remove.length,
    unpublished,
    manifestChanged,
  };
}

function flag(flags: Record<string, string>, name: string): string | undefined {
  return flags[name] && flags[name] !== 'true' ? flags[name] : undefined;
}

export async function mirrorCommand(flags: Record<string, string>): Promise<number> {
  const workspace = flag(flags, 'workspace');
  const out = flag(flags, 'out');
  if (!workspace || !out) {
    console.error('published mirror: --workspace <slug> and --out <dir> are required');
    return 1;
  }
  const cfg = resolveConfig({ baseUrl: flags['base-url'] });
  if (!cfg.token) {
    console.error('not logged in — run `sailscoring auth login` (or set SAILSCORING_TOKEN)');
    return 1;
  }
  const client = new SailscoringClient({
    baseUrl: cfg.baseUrl,
    token: cfg.token,
    oauth: cfg.oauth,
    workspace,
  });
  try {
    const result = await runMirror(client, {
      workspace,
      out,
      includeAsPublished: flags['include-as-published'] === 'true',
    });
    console.log(
      `${result.fetched} publication${result.fetched === 1 ? '' : 's'} copied, ` +
        `${result.removed} file${result.removed === 1 ? '' : 's'} removed, ` +
        `${result.unpublished} unpublished on record` +
        (result.failed > 0 ? `, ${result.failed} failed` : '') +
        (result.manifestChanged ? '' : '; nothing changed'),
    );
    return result.failed > 0 ? 1 : 0;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

