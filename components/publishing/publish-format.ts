import { orcCourseGapClause } from '@/lib/orc-certificate';
import type {
  OrcScoringOptionCatalog,
  PublishPageStatus,
  PublishResult,
  UnscoredRaceNote,
} from '@/lib/types';

/** Sanitise free-typed slug / sub-path input to the allowed character set. */
export function sanitizeSlug(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9-]/g, '');
}

/** Last path segment of a public fleet URL — the part under the shared slug. */
export function lastSegment(url: string): string {
  return url.split('/').filter(Boolean).pop() ?? '';
}

/** A published page's path under the slug — everything after `/p/{ws}/{slug}/`.
 *  This is the sub-path the server froze; a sub-series page carries two
 *  segments, every other page one. */
export function subPathOf(url: string): string {
  return new URL(url).pathname.split('/').filter(Boolean).slice(3).join('/');
}

/** The live pages a publish no longer rebuilds, from the page states. */
export function leftoverPagesOf(pages: PublishPageStatus[]): PublishResult['pages'] {
  return pages
    .filter((p) => (p.state === 'leftover' || p.state === 'retracting') && p.url)
    .map((p) => ({
      fleetName: p.fleetName,
      ...(p.subSeriesName ? { subSeriesName: p.subSeriesName } : {}),
      url: p.url!,
    }));
}

/** Join names as `A`, `A and B`, or `A, B and C` for prose. */
export function formatNameList(names: string[]): string {
  if (names.length === 0) return 'another series';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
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
