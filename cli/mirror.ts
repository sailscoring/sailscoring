/**
 * `published mirror`'s planning, kept apart from the fetching and writing so
 * it can be tested without a network or a disk: given the manifest of the
 * last run and the workspace's current listing, which publications to fetch,
 * which files to remove, and the manifest to write.
 *
 * The mirror lays each publication's files out under the directory by their
 * path below `/p/{workspace}/`: a page at `{slug}/{subPath}.html`, the data
 * file at `{slug}/{dataSubPath}`. The `.html` keeps a page whose sub-path is
 * another page's folder (`overall` beside `overall/gold`) from colliding with
 * it.
 *
 * Its rules:
 *   - Incremental: a publication is fetched only when it is new, its content
 *     hash or slug changed, or one of its files is missing from the directory.
 *   - A publication gone from the listing was unpublished: it stays in the
 *     manifest, marked so with the date the mirror first missed it, and its
 *     files are kept — the mirror is the record of what was published.
 *   - A publication whose slug moved is written at its new paths, its old
 *     copies are removed, and the move is recorded. So is a page it no longer
 *     has: the repo's history keeps the old copy.
 *   - As-published publications (ADR-010) are skipped unless asked for:
 *     their source is already in the archive repo.
 *   - Byte-stable: a run with nothing new produces the same manifest, so a
 *     scheduled job finds nothing to commit.
 */

import type { PublishedFilesItem } from '../lib/validation/published-files';

export const MIRROR_MANIFEST_VERSION = 1;

export interface MirrorEntry {
  seriesId: string | null;
  name: string;
  slug: string;
  publishedAt: string;
  contentHash: string;
  asPublished: boolean;
  /** Paths below the mirror directory. */
  pages: string[];
  dataFile: string | null;
  status: 'published' | 'orphaned' | 'unpublished';
  /** `YYYY-MM-DD` of the first run that didn't find it published. */
  missingSince?: string;
  /** Slug moves, oldest first, each dated by the run that saw it. */
  moves?: { from: string; to: string; on: string }[];
}

export interface MirrorManifest {
  version: number;
  workspace: string;
  /** Keyed by publication id. */
  publications: Record<string, MirrorEntry>;
}

/** One publication's files to fetch, and where each goes. */
export interface MirrorFetch {
  id: string;
  contentHash: string;
  files: { url: string; path: string }[];
}

export interface MirrorPlan {
  fetch: MirrorFetch[];
  /** The removals and manifest once the fetches are done. A publication
   *  whose fetch failed keeps its last entry and files, for the next run. */
  finish(fetched: ReadonlySet<string>): { remove: string[]; manifest: MirrorManifest };
}

export function emptyManifest(workspace: string): MirrorManifest {
  return { version: MIRROR_MANIFEST_VERSION, workspace, publications: {} };
}

/** A path from the server is used below the mirror directory only if it
 *  stays there. */
function safe(path: string): string {
  const segments = path.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..' || s.includes('\\'))) {
    throw new Error(`refusing a file path outside the mirror: ${JSON.stringify(path)}`);
  }
  return path;
}

function filesOf(item: PublishedFilesItem): MirrorFetch['files'] {
  return [
    ...item.pages.map((p) => ({ url: p.url, path: safe(`${item.slug}/${p.subPath}.html`) })),
    ...(item.dataFile
      ? [{ url: item.dataFile.url, path: safe(`${item.slug}/${item.dataFile.subPath}`) }]
      : []),
  ];
}

function pathsOf(entry: MirrorEntry): string[] {
  return [...entry.pages, ...(entry.dataFile ? [entry.dataFile] : [])];
}

export function planMirror(
  previous: MirrorManifest,
  listing: PublishedFilesItem[],
  opts: {
    workspace: string;
    includeAsPublished: boolean;
    /** `YYYY-MM-DD`, recorded on what this run sees change. */
    today: string;
    /** Whether a path below the mirror directory exists. */
    exists: (path: string) => boolean;
  },
): MirrorPlan {
  const listed = listing.filter((item) => opts.includeAsPublished || !item.asPublished);
  const fetch: MirrorFetch[] = [];
  for (const item of listed) {
    const before = previous.publications[item.id];
    const files = filesOf(item);
    if (
      !before ||
      before.status === 'unpublished' ||
      before.contentHash !== item.contentHash ||
      before.slug !== item.slug ||
      files.some((f) => !opts.exists(f.path))
    ) {
      fetch.push({ id: item.id, contentHash: item.contentHash, files });
    }
  }
  const toFetch = new Set(fetch.map((f) => f.id));

  return {
    fetch,
    finish(fetched) {
      const publications: Record<string, MirrorEntry> = {};
      const replaced: MirrorEntry[] = [];
      for (const item of listed) {
        const before = previous.publications[item.id];
        if (toFetch.has(item.id) && !fetched.has(item.id)) {
          if (before) publications[item.id] = before;
          continue;
        }
        const files = filesOf(item);
        const moves = [...(before?.moves ?? [])];
        if (before && before.slug !== item.slug) {
          moves.push({ from: before.slug, to: item.slug, on: opts.today });
        }
        publications[item.id] = {
          seriesId: item.seriesId,
          name: item.name,
          slug: item.slug,
          publishedAt: item.publishedAt,
          contentHash: item.contentHash,
          asPublished: item.asPublished,
          pages: files.slice(0, item.pages.length).map((f) => f.path),
          dataFile: item.dataFile ? files[files.length - 1].path : null,
          status: item.orphaned ? 'orphaned' : 'published',
          ...(moves.length > 0 ? { moves } : {}),
        };
        if (before) replaced.push(before);
      }
      const seen = new Set(listing.map((item) => item.id));
      for (const [id, before] of Object.entries(previous.publications)) {
        if (id in publications) continue;
        // Listed but skipped (as-published, on a run without them): left as
        // the run that mirrored it wrote it.
        if (seen.has(id) || before.status === 'unpublished') {
          publications[id] = before;
          continue;
        }
        publications[id] = { ...before, status: 'unpublished', missingSince: opts.today };
      }

      // A file is removed when the publication that had it no longer does
      // and no publication in the manifest still names it.
      const kept = new Set(Object.values(publications).flatMap(pathsOf));
      const remove = [
        ...new Set(replaced.flatMap(pathsOf).filter((path) => !kept.has(path))),
      ].sort();

      return {
        remove,
        manifest: { version: MIRROR_MANIFEST_VERSION, workspace: opts.workspace, publications },
      };
    },
  };
}

/** The manifest as written: keys sorted at every level, two-space indent,
 *  a final newline — the same bytes for the same content. */
export function serializeManifest(manifest: MirrorManifest): string {
  return `${JSON.stringify(sortKeys(manifest), null, 2)}\n`;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}
