/**
 * Race dates: the recurring generator, and the date a newly added race
 * should carry.
 *
 * A season is usually a run of races on a fixed weekday at a fixed cadence
 * (weekly or fortnightly); a regatta is a run of consecutive days. Either may
 * sail several races a day. {@link generateRaceDates} expands a start date +
 * interval into the list of race dates, either a fixed count or up to an
 * inclusive end date; {@link generateRaceSchedule} puts a number of races on
 * each of those days.
 *
 * Date arithmetic is done on the calendar parts via `Date.UTC`, advancing with
 * `setUTCDate` — never by adding a fixed number of milliseconds. Millisecond
 * addition drifts by an hour across a daylight-saving transition and can land a
 * weekly race on the wrong calendar day; UTC part-arithmetic is immune.
 */

import type { Race, RaceStart, StartGroup } from './types';
import { generateStarts } from './start-sequence';
import { normalizeTimeInput } from './time-parse';

/** Default hard cap on how many races one generation can create. */
export const MAX_GENERATED_RACES = 120;

/** Most races the generator will put on one day. */
export const MAX_RACES_PER_DAY = 10;

export interface RaceScheduleOptions {
  /** ISO date "YYYY-MM-DD" of the first race. */
  startDate: string;
  /** Days between consecutive race days: 1 = daily, 7 = weekly, 14 = fortnightly. */
  intervalDays: number;
  /** Mode A — generate exactly this many races. */
  count?: number;
  /** Mode B — last race on or before this ISO date (inclusive). */
  untilDate?: string;
  /** Hard cap, applied in either mode. Defaults to {@link MAX_GENERATED_RACES}. */
  maxRaces?: number;
}

/**
 * Today's date as "YYYY-MM-DD" from the *local* calendar.
 *
 * Not `new Date().toISOString().slice(0, 10)`: that is the UTC date, so
 * anywhere ahead of UTC — Irish summer time included — the small hours after
 * midnight still read as yesterday.
 */
export function todayIsoDate(now: Date = new Date()): string {
  const y = String(now.getFullYear()).padStart(4, '0');
  const mo = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

/** Valid "YYYY-MM-DD", or null. */
function validIsoDate(v: string | null | undefined): string | null {
  return v && parseIsoDateToUtc(v) !== null ? v : null;
}

export interface DefaultRaceDateInput {
  /** Dates of the races already in the series, in series order. */
  existingDates?: readonly (string | null | undefined)[];
  /** The series window; either may be empty or unset. */
  startDate?: string | null;
  endDate?: string | null;
  /** Today's local date. Defaults to {@link todayIsoDate}; injectable so
   *  tests don't depend on when they run. */
  today?: string;
}

/**
 * The date a newly added race should default to, in preference order:
 *
 * 1. The last dated race in the series — a scorer entering several races off
 *    one day's sailing gets the right date on every one after the first.
 * 2. Today, clamped into the series window: before `startDate` → `startDate`,
 *    after `endDate` → `endDate`. So a series that ran last week never gets a
 *    race dated outside itself.
 * 3. Today, when the series has no usable dates.
 */
export function defaultRaceDate(input: DefaultRaceDateInput): string {
  const today = validIsoDate(input.today) ?? todayIsoDate();
  const existing = input.existingDates ?? [];
  for (let i = existing.length - 1; i >= 0; i--) {
    const date = validIsoDate(existing[i]);
    if (date) return date;
  }
  // ISO dates compare correctly as strings.
  const start = validIsoDate(input.startDate);
  if (start && today < start) return start;
  const end = validIsoDate(input.endDate);
  if (end && today > end) return end;
  return today;
}

/** Parse an ISO "YYYY-MM-DD" string to a UTC-midnight epoch, or null. */
function parseIsoDateToUtc(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const [, y, mo, d] = m;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const back = new Date(ms);
  // Reject impossible dates (e.g. 2026-02-30 rolls over to March).
  if (
    back.getUTCFullYear() !== year ||
    back.getUTCMonth() !== month - 1 ||
    back.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

/** Format a UTC-midnight epoch back to "YYYY-MM-DD". */
function formatUtcAsIso(ms: number): string {
  const d = new Date(ms);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${day}`;
}

/**
 * Expand a recurring schedule into an ascending list of ISO race dates.
 *
 * Exactly one of `count` / `untilDate` drives the length; if both are given,
 * `count` wins. Always bounded by `maxRaces`. Returns `[]` for invalid inputs
 * (unparseable dates, non-positive interval, `untilDate` before `startDate`, a
 * non-positive count) rather than throwing — callers preview the result and can
 * surface "no races" plainly.
 */
export function generateRaceDates(opts: RaceScheduleOptions): string[] {
  const { startDate, intervalDays, count, untilDate } = opts;
  const cap = Math.max(0, Math.floor(opts.maxRaces ?? MAX_GENERATED_RACES));
  const start = parseIsoDateToUtc(startDate);
  if (start === null) return [];
  if (!Number.isFinite(intervalDays) || intervalDays < 1) return [];
  const step = Math.floor(intervalDays);

  // Mode A: fixed count.
  if (count != null) {
    const n = Math.min(Math.floor(count), cap);
    if (!Number.isFinite(n) || n < 1) return [];
    const dates: string[] = [];
    const cursor = new Date(start);
    for (let i = 0; i < n; i++) {
      dates.push(formatUtcAsIso(cursor.getTime()));
      cursor.setUTCDate(cursor.getUTCDate() + step);
    }
    return dates;
  }

  // Mode B: until an inclusive end date.
  if (untilDate != null) {
    const end = parseIsoDateToUtc(untilDate);
    if (end === null || end < start) return [];
    const dates: string[] = [];
    const cursor = new Date(start);
    while (cursor.getTime() <= end && dates.length < cap) {
      dates.push(formatUtcAsIso(cursor.getTime()));
      cursor.setUTCDate(cursor.getUTCDate() + step);
    }
    return dates;
  }

  return [];
}

/** One day of a generated schedule: its date and how many races sail on it. */
export interface RaceDay {
  date: string;
  races: number;
}

export interface RaceDayScheduleOptions extends RaceScheduleOptions {
  /** Races sailed on each day, 1 to {@link MAX_RACES_PER_DAY}. */
  racesPerDay: number;
}

/**
 * Expand a recurring schedule into race days, each carrying `racesPerDay`
 * races. `count` counts days, not races — a scorer setting up "four Sundays,
 * three races each" thinks in Sundays.
 *
 * The `maxRaces` cap counts races, so a schedule of three races a day stops at
 * a third as many days, and every day it returns is a full one. Returns `[]`
 * for anything {@link generateRaceDates} would, and for a races-per-day outside
 * 1 to {@link MAX_RACES_PER_DAY}.
 */
export function generateRaceSchedule(opts: RaceDayScheduleOptions): RaceDay[] {
  const perDay = Math.floor(opts.racesPerDay);
  if (!Number.isFinite(perDay) || perDay < 1 || perDay > MAX_RACES_PER_DAY) return [];
  const cap = Math.max(0, Math.floor(opts.maxRaces ?? MAX_GENERATED_RACES));
  const dates = generateRaceDates({ ...opts, maxRaces: Math.floor(cap / perDay) });
  return dates.map((date) => ({ date, races: perDay }));
}

/** Total races across a schedule's days. */
export function totalRaces(days: readonly RaceDay[]): number {
  return days.reduce((n, day) => n + day.races, 0);
}

/**
 * Whether one day's race count can move by `delta`: it stays within 1 to
 * {@link MAX_RACES_PER_DAY}, and an increase keeps the schedule within the
 * `maxRaces` cap. A day goes to no races by being skipped, not stepped down.
 */
export function canAdjustRaceDay(
  days: readonly RaceDay[],
  date: string,
  delta: number,
  maxRaces: number = MAX_GENERATED_RACES,
): boolean {
  const day = days.find((d) => d.date === date);
  if (!day || !Number.isInteger(delta) || delta === 0) return false;
  const next = day.races + delta;
  if (next < 1 || next > MAX_RACES_PER_DAY) return false;
  return delta < 0 || totalRaces(days) + delta <= maxRaces;
}

/** The schedule with one day's race count moved by `delta`, or unchanged
 *  when {@link canAdjustRaceDay} says it can't move. */
export function adjustRaceDay(
  days: readonly RaceDay[],
  date: string,
  delta: number,
  maxRaces: number = MAX_GENERATED_RACES,
): RaceDay[] {
  if (!canAdjustRaceDay(days, date, delta, maxRaces)) return [...days];
  return days.map((d) => (d.date === date ? { ...d, races: d.races + delta } : d));
}

/** The schedule without one of its days — a bank holiday, a club event. */
export function skipRaceDay(days: readonly RaceDay[], date: string): RaceDay[] {
  return days.filter((d) => d.date !== date);
}

/** The date a race added to the series carries: after the last dated one
 *  of `existing`, else today clamped into the series' own dates, so a series
 *  that ran in the past never gets a race dated outside itself. */
export function nextRaceDate(
  series: { startDate?: string; endDate?: string } | null | undefined,
  existing: readonly { date: string }[],
): string {
  return defaultRaceDate({
    existingDates: existing.map((r) => r.date),
    startDate: series?.startDate,
    endDate: series?.endDate,
  });
}

// ---- The "Add multiple races" generator ----

/** The generator's Repeat choices, as days between race days. */
export const REPEAT_INTERVAL_DAYS = { daily: 1, weekly: 7, fortnightly: 14 } as const;
export type RepeatInterval = keyof typeof REPEAT_INTERVAL_DAYS;

/** Plural weekday label for an ISO date, e.g. "2026-05-05" → "Tuesdays".
 *  Interprets the date as UTC so the weekday doesn't drift by timezone. */
export function weekdayPlural(isoDate: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })}s`;
}

/** The generator's controls an error can belong to. */
export type GenerateField = 'date' | 'perDay' | 'count' | 'until' | 'startTime';

/**
 * Whether the generator's inputs can create anything, checked in the order
 * the dialog shows its fields: the first problem, with the control it
 * belongs to, or the first start time to use (null where the series has no
 * start sequence for it to drive).
 */
export function checkGenerateInputs(input: {
  startDate: string;
  /** Whether the first-start-time field applies. */
  usesStartTime: boolean;
  startTime: string;
  racesPerDay: number;
  mode: 'count' | 'until';
  /** Days the inputs generate, before the scorer's edits. */
  generatedDays: number;
  /** Days left after them. */
  days: number;
}): { ok: true; startTime: string | null } | { ok: false; field: GenerateField; message: string } {
  if (!input.startDate) {
    return { ok: false, field: 'date', message: 'Pick the date of the first race.' };
  }
  let startTime: string | null = null;
  if (input.usesStartTime) {
    startTime = normalizeTimeInput(input.startTime);
    if (!startTime) {
      return { ok: false, field: 'startTime', message: 'Enter a valid first start time, e.g. 14:05, 14:05:00 or 1405.' };
    }
  }
  const perDay = input.racesPerDay;
  if (!Number.isInteger(perDay) || perDay < 1 || perDay > MAX_RACES_PER_DAY) {
    return { ok: false, field: 'perDay', message: `Enter how many races each day, from 1 to ${MAX_RACES_PER_DAY}.` };
  }
  if (input.generatedDays > 0 && input.days === 0) {
    return { ok: false, field: 'count', message: 'Every race day is skipped. Start the list again to bring them back.' };
  }
  if (input.generatedDays === 0) {
    if (input.mode === 'until') {
      return { ok: false, field: 'until', message: 'That range produces no races — check the dates.' };
    }
    return {
      ok: false,
      field: 'count',
      message: perDay > 1 ? 'Enter how many race days to create.' : 'Enter how many races to create.',
    };
  }
  return { ok: true, startTime };
}

/**
 * The races a generated schedule creates, numbered on from the series' last,
 * and their starts. Each race remembers whether it's the first of its day:
 * only that one has a known gun time. A later race on the same day starts
 * once the one before it is in, so it gets the sequence's starts — every
 * fleet in its start — with the gun time left to fill in on the day. No start
 * time, no starts.
 */
export function planGeneratedRaces(input: {
  days: readonly RaceDay[];
  seriesId: string;
  existingCount: number;
  name: string | null;
  startSequence: StartGroup[] | undefined;
  startTime: string | null;
  newId?: () => string;
}): { races: Race[]; starts: RaceStart[] } {
  const newId = input.newId ?? (() => crypto.randomUUID());
  const planned = input.days.flatMap((day) =>
    Array.from({ length: day.races }, (_, i) => ({ date: day.date, firstOfDay: i === 0 })),
  );
  const races: Race[] = planned.map(({ date }, i) => ({
    id: newId(),
    seriesId: input.seriesId,
    // Server assigns authoritative numbers; this is only an ordering hint.
    raceNumber: input.existingCount + i + 1,
    name: input.name,
    date,
    createdAt: Date.now(),
  }));
  const { startSequence, startTime } = input;
  const starts: RaceStart[] =
    startSequence && startTime
      ? races.flatMap((race, i) =>
          generateStarts(startSequence, startTime).map((start) => ({
            id: newId(),
            raceId: race.id,
            fleetIds: start.fleetIds,
            ...(planned[i].firstOfDay ? { startTime: start.startTime } : {}),
          })),
        )
      : [];
  return { races, starts };
}
