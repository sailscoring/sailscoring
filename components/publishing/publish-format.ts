import { ApiError, ArchivedApiError, ForbiddenApiError, SecurityCheckApiError } from '@/lib/api-client';
import { READ_ONLY_MESSAGES } from '@/lib/open-series-error';
import { orcCourseGapClause } from '@/lib/orc-certificate';
import { CHANGES_NOT_PUBLISHED, type PageAfterPublish } from '@/lib/publish-rows';
import type { OrcScoringOptionCatalog, UnscoredRaceNote } from '@/lib/types';

/** Sanitise free-typed slug / sub-path input to the allowed character set. */
export function sanitizeSlug(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9-]/g, '');
}

/** Last path segment of a public page URL — the part under the shared slug. */
export function lastSegment(url: string): string {
  return url.split('/').filter(Boolean).pop() ?? '';
}

/** A published page's path under the slug — everything after `/p/{ws}/{slug}/`.
 *  This is the sub-path the server froze; a sub-series page carries two
 *  segments, every other page one or two. */
export function subPathOf(url: string): string {
  return new URL(url).pathname.split('/').filter(Boolean).slice(3).join('/');
}

/** A URL as it is shown to be read, without `https://`. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, '');
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** When something was published, as said beside the pages: the day and the
 *  time, with the year only when it isn't this one. */
export function publishedAtLabel(at: number, now = new Date()): string {
  const d = new Date(at);
  const day = d.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'long',
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
  return `${day}, ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

/** The same, with the time alone for something published today. */
export function publishedTimeLabel(at: number, now = new Date()): string {
  const d = new Date(at);
  return d.toDateString() === now.toDateString()
    ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : publishedAtLabel(at, now);
}

/** The line that says whether there are changes to publish, for the Publish
 *  button it describes. */
export const PUBLISH_LINE_ID = 'publish-line';

/** Join names as `A`, `A and B`, or `A, B and C` for prose. */
export function formatNameList(names: string[]): string {
  if (names.length === 0) return 'another series';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** A publish that has just worked, as a screen reader hears it: what went
 *  out, and any page whose changes didn't. */
export function describePublished(title: string, pages: PageAfterPublish[]): string {
  const heldBack = pages.filter((p) => p.note === CHANGES_NOT_PUBLISHED).map((p) => p.label);
  return heldBack.length > 0
    ? `${title}. ${CHANGES_NOT_PUBLISHED}: ${formatNameList(heldBack)}.`
    : `${title}.`;
}

/** What to say when a request from the Publishing tab or the Publish dialog
 *  fails for no reason of its own: what couldn't be done, why, and what to
 *  do. `action` completes "Couldn't …". */
export function describePublishFailure(action: string, err: unknown): string {
  const couldnt = `Couldn’t ${action}.`;
  if (err instanceof ArchivedApiError) return `${couldnt} ${READ_ONLY_MESSAGES[err.reason]}`;
  if (err instanceof ForbiddenApiError) return `${couldnt} You don’t have permission to publish this series.`;
  if (err instanceof SecurityCheckApiError) {
    return `${couldnt} Your browser needs to pass a quick security check. Reload the page and try again.`;
  }
  if (err instanceof ApiError && err.status >= 500) return `${couldnt} Something went wrong on our end. Try again.`;
  if (!(err instanceof ApiError) && err instanceof Error && /fetch/i.test(err.message)) {
    return `${couldnt} The server couldn’t be reached. Check your connection and try again.`;
  }
  return `${couldnt} Try again.`;
}

/** What the refusal says about the races holding a publish: one sentence per
 *  start, naming the option it is scored on and the start to open. Fleets
 *  sharing a start share its sentence. */
export function describeHeldRaces(notes: UnscoredRaceNote[], catalog?: OrcScoringOptionCatalog): string[] {
  const byStart = new Map<string, { note: UnscoredRaceNote; fleets: string[] }>();
  for (const note of notes) {
    const key = [note.raceLabel, note.startTime ?? '', note.option ?? ''].join('\u0000');
    const entry = byStart.get(key);
    if (entry) entry.fleets.push(note.fleetName);
    else byStart.set(key, { note, fleets: [note.fleetName] });
  }
  return [...byStart.values()].map(
    ({ note, fleets }) =>
      `${note.raceLabel} (${formatNameList(fleets)}) is not scored yet: it ${orcCourseGapClause(note.option, catalog, note.startTime)}.`,
  );
}
