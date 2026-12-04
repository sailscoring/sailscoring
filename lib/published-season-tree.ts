/**
 * The workspace's season tree (ADR-011), assembled from the rows
 * `readPublishedSeasonTreeRows` reads. Pure, so the public pages can build it
 * from the public site snapshot as well as from Postgres.
 */

import { humanizeSlug, kebab } from './publishing';
import { seasonLikeSlug } from './published-tree';

function yearOf(startDate: string | null): number | null {
  const m = /^(\d{4})/.exec(startDate ?? '');
  return m ? Number(m[1]) : null;
}

/** The season a published slug files under (ADR-011): the folder-metadata
 *  pin, a season-like slug itself, or the representative series' start year.
 *  Null = undated. */
export function seasonOf(
  slug: string,
  meta: { season: string | null } | undefined,
  year: number | null,
): string | null {
  if (meta?.season) return meta.season;
  if (seasonLikeSlug(slug)) return slug;
  return year != null ? String(year) : null;
}

/** One season of the workspace's publication tree (ADR-011). `segment` is
 *  its URL form under `/p/{ws}/`; `folders` are the published top-level
 *  folders filed in it (for the archive shape, the single folder whose slug
 *  IS the season). */
export interface PublishedSeason {
  label: string;
  segment: string;
  current: boolean;
  folders: { slug: string; label: string }[];
}

/** The rows the season tree is assembled from. */
export type PublishedSeasonTreeRows = {
  publications: {
    slug: string;
    seriesName: string | null;
    publishedAt: Date;
    startDate: string | null;
  }[];
  defined: { label: string; isCurrent: boolean }[];
};

/** Assemble the season tree from its rows and the folder metadata. Pure — no
 *  reads, so a caller that already has both can skip straight to this. */
export function assemblePublishedSeasonTree(
  { publications: rows, defined }: PublishedSeasonTreeRows,
  meta: Map<string, { label: string | null; season: string | null }>,
): { seasons: PublishedSeason[]; undated: { slug: string; label: string }[] } {
  const groups = new Map<
    string,
    { names: (string | null)[]; at: number; year: number | null }
  >();
  for (const r of rows) {
    const g = groups.get(r.slug) ?? { names: [], at: 0, year: null };
    g.names.push(r.seriesName);
    if (r.publishedAt.getTime() > g.at) {
      g.at = r.publishedAt.getTime();
      g.year = yearOf(r.startDate);
    }
    groups.set(r.slug, g);
  }

  const folderOf = (slug: string, g: { names: (string | null)[] }) => ({
    slug,
    label:
      meta.get(slug)?.label ??
      (g.names.length === 1 && g.names[0] !== null
        ? g.names[0]
        : humanizeSlug(slug)),
  });

  const bySeason = new Map<string, { slug: string; label: string; at: number }[]>();
  const undated: { slug: string; label: string }[] = [];
  for (const [slug, g] of groups) {
    const season = seasonOf(slug, meta.get(slug), g.year);
    if (season === null) {
      undated.push(folderOf(slug, g));
      continue;
    }
    const list = bySeason.get(season) ?? [];
    list.push({ ...folderOf(slug, g), at: g.at });
    bySeason.set(season, list);
  }

  for (const d of defined) {
    if (!bySeason.has(d.label)) bySeason.set(d.label, []);
  }

  const labels = [...bySeason.keys()].sort((a, b) => b.localeCompare(a));
  const explicitCurrent = defined.find((d) => d.isCurrent)?.label;
  const current =
    explicitCurrent !== undefined && bySeason.has(explicitCurrent)
      ? explicitCurrent
      : labels[0];
  const seasons: PublishedSeason[] = labels.map((label) => ({
    label,
    segment: kebab(label),
    current: label === current,
    folders: (bySeason.get(label) ?? [])
      // A season-named folder (the archive shape) leads; the rest newest
      // publish first.
      .sort((a, b) =>
        a.slug === kebab(label) ? -1 : b.slug === kebab(label) ? 1 : b.at - a.at,
      )
      .map(({ slug, label: l }) => ({ slug, label: l })),
  }));
  return { seasons, undated };
}
