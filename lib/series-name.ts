/**
 * Series name uniqueness + disambiguation helpers.
 *
 * Series names are the primary identifier in the UI (list, page titles, exports),
 * so the app enforces case-insensitive uniqueness across the local series set.
 * Canonical disambiguation suffix is ` (2)`, ` (3)`, …; the same convention is
 * used across `.sailscoring` file opens, public-export imports, and
 * wizard-placeholder fallbacks.
 */

/** Lowercase + trim. For compare only; the stored form preserves the user's casing. */
export function normalizeSeriesName(name: string): string {
  return name.trim().toLowerCase();
}

export function isDuplicateSeriesName(
  candidate: string,
  existing: Iterable<string>,
): boolean {
  const needle = normalizeSeriesName(candidate);
  if (!needle) return false;
  for (const name of existing) {
    if (normalizeSeriesName(name) === needle) return true;
  }
  return false;
}

const TRAILING_COUNTER = / \((\d+)\)$/;

/**
 * Return `baseName` if unused, otherwise the lowest `${root} (n)` that's free.
 * Case-insensitive + whitespace-trimmed. If `baseName` already ends with ` (N)`,
 * strip it first so repeated imports become ` (2)`, ` (3)`, … rather than
 * ` (2) (2)`.
 */
export function disambiguateSeriesName(baseName: string, existing: Iterable<string>): string {
  const trimmed = baseName.trim();
  const existingNorm = new Set<string>();
  for (const name of existing) existingNorm.add(normalizeSeriesName(name));

  if (!existingNorm.has(normalizeSeriesName(trimmed))) return trimmed;

  const match = trimmed.match(TRAILING_COUNTER);
  const root = match ? trimmed.slice(0, -match[0].length) : trimmed;
  const startFrom = match ? Number(match[1]) + 1 : 2;

  let n = startFrom;
  while (existingNorm.has(normalizeSeriesName(`${root} (${n})`))) n++;
  return `${root} (${n})`;
}

const TRAILING_INTEGER = /(\d+)\s*$/;

/** A year standing on its own, or a season that spans two: "2026", "2025/26",
 *  "2025-2026". */
const YEAR_OR_SPAN = /(?<!\d)((?:19|20)\d{2})(?:([/\-–])(\d{4}|\d{2}))?(?!\d)/;

/**
 * Split a name around the number its successor moves on, returning a function
 * that writes the name `step` places further along.
 */
function followOnNamer(name: string): (step: number) => string {
  const year = name.match(YEAR_OR_SPAN);
  const moveYearOn = (match: RegExpMatchArray) => {
    const [text, first, separator, second] = match;
    const before = name.slice(0, match.index);
    const after = name.slice(match.index! + text.length);
    return (step: number) => {
      const from = Number(first) + step;
      if (!second) return `${before}${from}${after}`;
      const to = String(from + 1).slice(-second.length);
      return `${before}${from}${separator}${to}${after}`;
    };
  };

  // "2025/26" is one season, wherever it comes in the name: its halves move
  // together. "2026-2" is not a span, so its "2" is a counter like any other.
  const spansYears =
    year?.[3] !== undefined &&
    String(Number(year[1]) + 1).slice(-year[3].length) === year[3];
  if (year && spansYears) return moveYearOn(year);

  const counter = name.match(TRAILING_INTEGER);
  if (counter) {
    const root = name.slice(0, counter.index);
    return (step) => `${root}${Number(counter[1]) + step}`;
  }

  if (year && !year[3]) return moveYearOn(year);

  return (step) => `${name} ${1 + step}`;
}

/**
 * Suggest a name for a follow-on series. A name that ends in a number moves
 * it on ("Spring Series 1" → "Spring Series 2", "Autumn 2025" → "Autumn
 * 2026"); failing that, a year elsewhere in the name moves on ("2026
 * Frostbites" → "2027 Frostbites"); anything else gets " 2" appended
 * ("Frostbites" → "Frostbites 2"). A season that spans two years moves both
 * ("Winter 2025/26" → "Winter 2026/27"). The number keeps climbing past taken
 * names, so rolling "Series 2" over while "Series 3" exists suggests
 * "Series 4".
 */
export function suggestFollowOnName(
  sourceName: string,
  existing: Iterable<string>,
): string {
  const existingNorm = new Set<string>();
  for (const name of existing) existingNorm.add(normalizeSeriesName(name));

  const nameAt = followOnNamer(sourceName.trim());
  let step = 1;
  while (existingNorm.has(normalizeSeriesName(nameAt(step)))) step++;
  return nameAt(step);
}

/** Lowercase/strip/hyphenate a series name for filenames and published URLs.
 *  Identical behaviour matters in both: a saved file and its published page
 *  must agree on the slug. */
export function seriesSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'series';
}
