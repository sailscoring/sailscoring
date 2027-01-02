/**
 * The `<meta name="description">` of the public index pages: the text a
 * search engine shows under its link to one. Without it they make up their
 * own, usually from whichever links come first on the page.
 *
 * Built from what the page already shows: the club, the event, the season and
 * the names of what it lists. Plain text; the page shell escapes it. Competitors are never
 * named, and the competitor index and timelines, which are kept out of
 * search, have no description.
 */

import { seasonLikeSlug } from './published-tree';

/** About what a search engine shows before cutting the text off. */
const MAX_LENGTH = 160;

/** Labels that say what kind of page something is, not which one. */
const GENERIC_LABELS = new Set(['Standings', 'Results']);

/**
 * `lead: first, second and 3 more.`, naming as many as fit. Repeated names
 * are given once, and a lead with nothing worth naming stands alone.
 */
function withNames(lead: string, names: readonly string[]): string {
  const distinct = [
    ...new Set(names.map((n) => n.trim()).filter((n) => n && !GENERIC_LABELS.has(n))),
  ];
  for (let shown = distinct.length; shown > 0; shown--) {
    const rest = distinct.length - shown;
    const listed = distinct.slice(0, shown).join(', ');
    const text = `${lead}: ${listed}${rest > 0 ? ` and ${rest} more` : ''}.`;
    if (text.length <= MAX_LENGTH) return text;
  }
  return `${lead}.`;
}

/** An event's name with its season, unless the name has a year in it already. */
function inSeason(event: string, season: string | null | undefined): string {
  return season && !event.includes(season) && !/\b(19|20)\d{2}\b/.test(event)
    ? `${event} ${season}`
    : event;
}

/** `/p` */
export const DIRECTORY_DESCRIPTION =
  'Clubs, classes and events publishing their sailing results with Sail Scoring.';

/** `/p/{ws}`: the line the club set for the directory, if it has one. */
export function workspaceDescription(workspaceName: string, own?: string): string {
  return own?.replace(/\s+/g, ' ').trim() || `Sailing results published by ${workspaceName}.`;
}

/** A season's page: `events` are the names it lists. */
export function seasonDescription(
  workspaceName: string,
  season: string,
  events: readonly string[],
): string {
  return withNames(`Sailing results for ${season} from ${workspaceName}`, events);
}

/** An event's page: `pages` are the names of the results on it. */
export function eventDescription(
  workspaceName: string,
  event: string,
  season: string | null | undefined,
  pages: readonly string[],
): string {
  return withNames(`Results for ${inSeason(event, season)} from ${workspaceName}`, pages);
}

/** A category's page, which lists its events in every season. */
export function categoryDescription(
  workspaceName: string,
  category: string,
  seasons: readonly (string | null)[],
  events: readonly string[],
): string {
  const years = seasons.filter((s): s is string => s !== null).sort();
  const first = years[0];
  const last = years.at(-1);
  // Only seasons that are years make a span that reads as one.
  const span =
    first === undefined || last === undefined || !years.every(seasonLikeSlug)
      ? ''
      : first === last
        ? `, ${first}`
        : `, ${first} to ${last}`;
  return withNames(`${category} results from ${workspaceName}${span}`, events);
}

/** `/p/{ws}/rankings` */
export function rankingIndexDescription(
  workspaceName: string,
  rankings: readonly string[],
): string {
  return withNames(`Sailing rankings from ${workspaceName}`, rankings);
}

/** A ranking's page: `events` are the ones it counts, where it says. */
export function rankingDescription(
  workspaceName: string,
  ranking: string,
  season: string | null,
  events: readonly string[],
): string {
  return withNames(`${inSeason(ranking, season)}, a sailing ranking from ${workspaceName}`, events);
}
