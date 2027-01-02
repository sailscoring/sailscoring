/**
 * Clock times called out with a sail number: "sixteen thirteen, eleven
 * thirty seven forty". Found before sail numbers are looked for, since the
 * words are the same number words. Pure, as the rest of the reading is.
 *
 * What tells a time from a sail number is the recording's own clock: a time
 * of day is called out within a few minutes of when it was, and a run of
 * digits that isn't a time hardly ever lands there by chance.
 */

import { cleanWord, TEEN, TENS, UNIT } from './calls';

/** A time called out is this close to when it was said, or it isn't one. */
export const TIME_WITHIN = 5 * 60_000;
/** Seconds called out this soon after an hour and minute belong to them. */
const SECONDS_WITHIN = 30_000;

/** A time on the phone's clock as the sheet writes it: local `HH:MM:SS`,
 *  to the nearest second. */
export function clockTime(at: number): string {
  const d = new Date(Math.round(at / 1000) * 1000);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}

/** A number as it was said, one or two digits of it, and its words' place. */
interface Atom {
  value: number;
  /** Said as two digits ("eleven", "oh one"), as minutes and seconds are. */
  two: boolean;
  from: number;
  to: number;
}

const ZERO = new Set(['oh', 'o', 'zero', 'nought', 'naught']);
/** "Oh" as a recogniser may write it, taken as one only before a digit. */
const ZERO_LIKE = new Set(['or', 'owe']);

/** The unbroken runs of numbers in some words. */
function atomRuns(words: readonly string[]): Atom[][] {
  const runs: Atom[][] = [];
  let run: Atom[] = [];
  const end = () => {
    if (run.length > 0) runs.push(run);
    run = [];
  };
  const ws = words.map(cleanWord);
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    const next = ws[i + 1] ?? '';
    if (/^\d+$/.test(w)) {
      // "11:3137", "113751", "12.24.57": in pairs, an odd one first.
      for (const chunk of words[i].split(/\D+/).filter(Boolean)) {
        const odd = chunk.length % 2;
        if (odd) run.push({ value: Number(chunk[0]), two: false, from: i, to: i + 1 });
        for (let j = odd; j < chunk.length; j += 2) run.push({ value: Number(chunk.slice(j, j + 2)), two: true, from: i, to: i + 1 });
      }
    } else if (Object.hasOwn(TEEN, w)) {
      run.push({ value: Number(TEEN[w]), two: true, from: i, to: i + 1 });
    } else if (Object.hasOwn(TENS, w)) {
      const unit = Object.hasOwn(UNIT, next) && UNIT[next] !== '0' ? Number(UNIT[next]) : null;
      run.push({ value: Number(TENS[w]) * 10 + (unit ?? 0), two: true, from: i, to: i + (unit === null ? 1 : 2) });
      if (unit !== null) i++;
    } else if (ZERO.has(w) || ZERO_LIKE.has(w)) {
      const unit = Object.hasOwn(UNIT, next) ? Number(UNIT[next]) : next === 'to' || next === 'too' ? 2 : null;
      if (unit !== null) {
        run.push({ value: unit, two: true, from: i, to: i + 2 });
        i++;
      } else if (ZERO.has(w)) run.push({ value: 0, two: false, from: i, to: i + 1 });
      else end();
    } else if (Object.hasOwn(UNIT, w)) {
      run.push({ value: Number(UNIT[w]), two: false, from: i, to: i + 1 });
    } else end();
  }
  end();
  return runs;
}

/** The time of day nearest `clock` that `h:m:s` could be, by a twelve or a
 *  twenty-four hour clock; null when it is nowhere near it. */
function near(h: number, m: number, s: number, clock: number, slack = 0): number | null {
  let best: number | null = null;
  for (const hour of h === 12 ? [12, 0] : h < 12 ? [h, h + 12] : [h]) {
    for (const day of [-1, 0, 1]) {
      const d = new Date(clock);
      d.setDate(d.getDate() + day);
      d.setHours(hour, m, s, 0);
      const at = d.getTime();
      if (best === null || Math.abs(at - clock) < Math.abs(best - clock)) best = at;
    }
  }
  return best !== null && best - clock <= TIME_WITHIN && clock - best <= TIME_WITHIN + slack ? best : null;
}

/** What is carried from one snippet to the next: an hour and minute still
 *  waiting for their seconds. */
export interface TimeState {
  pending: { h: number; m: number; at: number } | null;
}

export interface FoundTimes {
  /** Whole times, to the second. `from` and `to` are their words' place. */
  times: { time: number; from: number; to: number }[];
  /** Every stretch of words that is a time or part of one. */
  parts: [number, number][];
  /** Words that are a competitor's whole sail number, and may be a time. */
  maybe: [number, number][];
}

/**
 * The clock times in a snippet's words. `clockAt` gives when each word was
 * said; `sail` says how surely some words are a sail number on the entry
 * list, which the caller of this module knows.
 */
export function findTimes(
  words: readonly string[],
  clockAt: (word: number) => number,
  sail: (words: readonly string[]) => 'whole' | 'ending' | null,
  state: TimeState,
): FoundTimes {
  const out: FoundTimes = { times: [], parts: [], maybe: [] };
  for (const run of atomRuns(words)) {
    const from = run[0].from;
    const to = run[run.length - 1].to;
    const said = (a: number, b: number) => words.slice(a, b);
    const whole = sail(said(from, to)) === 'whole';
    let k = 0;
    let found = false;
    let edge = from;
    while (k < run.length) {
      const [hour, minute, second] = [run[k], run[k + 1], run[k + 2]];
      const clock = clockAt(hour.from);
      const hm = minute?.two && minute.value < 60 && hour.value < 24 && (hour.two || hour.value > 0);
      const full = hm && second?.two && second.value < 60 ? near(hour.value, minute.value, second.value, clock) : null;
      const part = full === null && hm ? near(hour.value, minute.value, 0, clock, 60_000) : null;
      if (full === null && part === null) {
        k++;
        continue;
      }
      const last = full !== null ? second : minute;
      const justThis = from === hour.from && to === last.to;
      if (whole) {
        // One competitor's sail number, to the digit: theirs, though it may
        // be the time.
        if (justThis) out.maybe.push([from, to]);
        found = true;
        break;
      }
      // The seconds are often said first: "forty, eleven thirty seven forty".
      const ahead = run[k - 1];
      const echoed = full !== null && ahead?.two && ahead.value === second.value && ahead.from >= edge;
      let start = echoed ? ahead.from : hour.from;
      if (full === null) {
        // An hour and minute alone are two short numbers, as plenty of sail
        // numbers are: only where the words around them are accounted for.
        // "Forty, eleven thirty seven ... forty": what is before may be the
        // seconds, said ahead and about to be said again.
        let before = edge < hour.from ? sail(said(edge, hour.from)) : 'whole';
        if (!before && ahead?.two && ahead.value < 60 && ahead.from === edge) {
          before = 'whole';
          start = edge;
        }
        const after = last.to < to ? sail(said(last.to, to)) : 'whole';
        if (!before || !after) {
          k++;
          continue;
        }
        state.pending = { h: hour.value, m: minute.value, at: clock };
      } else {
        out.times.push({ time: full, from: start, to: last.to });
        state.pending = null;
      }
      out.parts.push([start, last.to]);
      found = true;
      edge = last.to;
      k += full !== null ? 3 : 2;
    }
    if (found || whole) {
      // "12:25 ... forty four": a competitor's number, or the seconds.
      if (whole && !found && run.length === 1 && secondsOf(run[0], clockAt(from), state) !== null) out.maybe.push([from, to]);
      continue;
    }
    const first = run[0];
    const clock = clockAt(first.from);
    const at = secondsOf(first, clock, state);
    if (at !== null && (run.length === 1 || sail(said(first.to, to)))) {
      // The seconds on their own, the hour and minute having gone before.
      out.times.push({ time: at, from: first.from, to: first.to });
      out.parts.push([first.from, first.to]);
      state.pending = null;
    } else if (run.length === 1 && first.two && hourOf(clock, first.value)) {
      // "He will be eleven ...": the start of a time, and no more of it.
      out.parts.push([first.from, first.to]);
    }
  }
  return out;
}

function secondsOf(atom: Atom, clock: number, { pending }: TimeState): number | null {
  if (!pending || !atom.two || atom.value >= 60 || clock - pending.at > SECONDS_WITHIN) return null;
  return near(pending.h, pending.m, atom.value, clock);
}

const hourOf = (clock: number, value: number) => {
  const h = new Date(clock).getHours();
  return value === h || value === (h % 12 || 12);
};

/**
 * A sail number and a time a recogniser wrote as one number ("601223" for
 * "sixty, twelve twenty three"), as the two they are; otherwise the word as
 * it came.
 */
export function unglue(word: string, clock: number, sail: (words: readonly string[]) => 'whole' | 'ending' | null): string[] {
  const d = cleanWord(word);
  if (!/^\d{5,}$/.test(d) || !/^\W*\d+\W*$/.test(word) || sail([d])) return [word];
  for (const length of [6, 4]) {
    const head = d.slice(0, -length);
    if (!head) continue;
    const [h, m, s] = (d.slice(-length).match(/\d\d/g) ?? []).map(Number);
    if (h > 23 || m > 59 || (s ?? 0) > 59) continue;
    if (near(h, m, s ?? 0, clock, s === undefined ? 60_000 : 0) === null) continue;
    if (length === 6 || sail([head]) === 'whole') return [head, d.slice(-length)];
  }
  return [word];
}
