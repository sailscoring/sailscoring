/**
 * Pure helpers for the in-app publishing path (ADR-008 Phase 9/10, the bilge
 * replacement — #153). Runtime-agnostic: uses Web Crypto (`crypto.subtle`),
 * available in both the Node server runtime and tests.
 *
 * Published URLs are `/p/{workspaceSlug}/{slug}/{subPath}` — a publication
 * tree (ADR-011): the slug names a top-level folder (usually a season or an
 * event; several series can publish into one), and the sub-path adds an
 * optional interior folder plus the page.
 *   - `workspaceSlug` is the org slug (`hyc`, or `u-{id}` for personal).
 *   - the folder slug is `kebab(series name)` by default, editable at first
 *     publish, frozen after.
 *   - `subPath` is `standings` for a single (default) fleet (`results` where
 *     the series publishes a race result, #347), `kebab(fleet)` for a named
 *     fleet, or `{block}/{fleet}` for a sub-series page. The bare
 *     `/p/{ws}/{slug}` is reserved for the folder's listing (#162), so every
 *     page is a sub-page; interior prefixes resolve to folder indexes.
 */

/** Lowercase, hyphenate runs of non-alphanumerics, trim hyphens. */
export function kebab(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'series'
  );
}

/** Default series slug for first publish — just the kebab-cased name. The
 *  workspace namespaces it, so no global suffix is needed; in-workspace
 *  collisions are resolved by the publish handler. */
export function deriveSeriesSlug(seriesName: string): string {
  return kebab(seriesName);
}

/**
 * The Folder a first publish suggests for a series filed under `season`: its
 * slug less the season, which the folder already sits under. Under 2026,
 * `2026-autumn-league` and `autumn-league-2026` both suggest `autumn-league`;
 * under 2025-26, `winter-league-2025-26` suggests `winter-league`, as does a
 * name carrying either of the season's years alone. Only whole hyphen-separated
 * segments are removed, and a slug that would be left empty — a series called
 * just "2026" — is kept whole.
 */
export function suggestFolder(seriesSlug: string, season: string): string {
  if (!season.trim()) return seriesSlug;
  let segments = seriesSlug.split('-').filter(Boolean);
  const seasonSegments = kebab(season).split('-');
  // The label's year part on its own, for a label with words around it
  // ("Summer 2026" under which "summer-series-2026" sits).
  const span = /(\d{4})(?:-(\d{4}|\d{2}))?/.exec(season);
  segments = withoutRun(segments, seasonSegments);
  if (span?.[2]) {
    // A season spanning two years, written either way ("2025-26" or
    // "2025-2026"), and either of its years alone.
    const first = span[1];
    const second =
      span[2].length === 4 ? span[2] : `${first.slice(0, 2)}${span[2]}`;
    segments = withoutRun(segments, [first, second]);
    segments = withoutRun(segments, [first, second.slice(2)]);
    segments = segments.filter((s) => s !== first && s !== second);
  } else if (span) {
    segments = withoutRun(segments, [span[1]]);
  }
  return segments.length > 0 ? segments.join('-') : seriesSlug;
}

/** `segments` with every occurrence of the run `run` taken out. */
function withoutRun(segments: string[], run: string[]): string[] {
  if (run.length === 0) return segments;
  const out: string[] = [];
  for (let i = 0; i < segments.length; ) {
    if (run.every((r, j) => segments[i + j] === r)) {
      i += run.length;
    } else {
      out.push(segments[i]);
      i++;
    }
  }
  return out;
}

/** `to`'s URL relative to `from`'s document — publication sub-paths
 *  (`folder/leaf`) for the in-app destination, remote paths for an FTP
 *  upload. Pages of a publication usually share one folder, making this the
 *  bare leaf, but an override can put them in different ones. */
export function relativeSubPath(from: string, to: string): string {
  const fromDir = from.split('/').slice(0, -1);
  const toSegments = to.split('/');
  while (fromDir.length > 0 && toSegments.length > 1 && fromDir[0] === toSegments[0]) {
    fromDir.shift();
    toSegments.shift();
  }
  return [...fromDir.map(() => '..'), ...toSegments].join('/');
}

/** Human-readable title derived from a slug, for a shared-namespace listing
 *  with several contributing series (no single series name fits). Splits on
 *  hyphens and title-cases: `2026-lambay-races` → `2026 Lambay Races`. */
export function humanizeSlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/** What a publication's lone default page is called, and served at: a
 *  single-race event publishes a race result, not standings (#347). Named
 *  fleets are unaffected — they are served at their own name either way. */
export function defaultPageSlug(raceResults?: boolean): string {
  return raceResults ? 'results' : 'standings';
}

/**
 * Sub-path under the series slug for a fleet's page. A single (default) fleet
 * is served at `standings` — `results` for a race-results series — and named
 * fleets at `kebab(fleetName)`. This is the sole-contributor scheme; see
 * {@link publicationSubPath} for the shared case.
 */
export function fleetSubPath(fleetName: string, isDefault: boolean, raceResults?: boolean): string {
  return isDefault ? defaultPageSlug(raceResults) : kebab(fleetName);
}

/**
 * Sub-path for a fleet's page within a (possibly shared) slug. A slug is a
 * shared namespace: when a series is the *sole* contributor its single default
 * fleet keeps the clean `standings` path. When it co-publishes with others, a
 * *synthetic* default fleet (literally named "Default") is served at the
 * series' own slug instead — otherwise two such single-fleet series would both
 * claim `standings`. But a single fleet with a *meaningful* name (e.g.
 * "Regatta Racing") is a real fleet that happens to be alone, so it gets its
 * own `kebab(fleetName)` rather than the long series slug — co-published events
 * read as `/{slug}/regatta-racing`, not `/{slug}/iodai-munsters-2025-regatta-racing`.
 * Named (multi-)fleets are always `kebab(fleetName)`. Distinct names keep pages
 * apart; the publish handler rejects a residual clash. Assigned once and then
 * frozen per page, so a publication's URLs never shift when another series
 * later joins or leaves.
 */
export function publicationSubPath(
  fleetName: string,
  isDefault: boolean,
  seriesSlug: string,
  shared: boolean,
  raceResults?: boolean,
): string {
  if (!isDefault) return kebab(fleetName);
  if (!shared) return defaultPageSlug(raceResults);
  // The synthetic single fleet ("Default") falls back to the series slug so
  // co-published single-fleet series don't collide; a named lone fleet uses
  // its own name.
  return isSyntheticFleetName(fleetName) && fleetName === 'Default'
    ? seriesSlug
    : kebab(fleetName);
}

/** Fleet names the app mints for itself rather than taking from a scorer:
 *  `Default` is the fleet every series is created with, `Unknown` the scoring
 *  engine's fleetless bucket. Neither means anything to a reader, so neither
 *  is ever shown on a public page — as a page's label, or as a boat's fleet on
 *  the competitor list. A boat keeps its `Default` membership after being
 *  assigned to a split-fleet round (assignment appends, it does not replace),
 *  so filtering on display is what keeps "Default, Yellow" off the page. */
export function isSyntheticFleetName(name: string): boolean {
  return name === 'Default' || name === 'Unknown';
}

/**
 * Storage key for a published page. The publication's `contentHash` is folded
 * into the key so every re-publish writes a *new* blob object rather than
 * overwriting one at a stable pathname. Overwrites have a read-after-write
 * propagation window on Vercel Blob (a stale copy can be served for up to a
 * minute or more after a re-publish); a brand-new object has none. The public
 * URL never carries the hash — the `/p/...` route resolves it via the DB row's
 * stored `blobUrl` — so this stays purely an internal storage detail. Superseded
 * objects are deleted by the publish handler once the row points at the new ones.
 */
export function publishedBlobKey(
  workspaceSlug: string,
  seriesSlug: string,
  subPath: string,
  contentHash: string,
): string {
  return `p/${workspaceSlug}/${seriesSlug}/${subPath}-${contentHash}`;
}

/**
 * Stable content hash over all of a publication's page HTML. Used both to skip
 * re-uploading unchanged content and as the `ETag` for served pages.
 */
export async function contentHash(htmlParts: string[]): Promise<string> {
  const data = new TextEncoder().encode(htmlParts.join(' '));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
