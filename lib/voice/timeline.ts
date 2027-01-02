/**
 * A recording's timeline: what was said and pressed, read against the entry
 * list, and the finishes it suggests. Pure, with no dependency on the
 * recogniser or the browser, so the phone, the scorer's review, voice-engine's
 * check page and the tests all read a recording the same way.
 *
 * The reading is done with hindsight, over the whole recording: nothing here
 * is decided as the words arrive. A sail number is usually called out as a
 * competitor approaches, often well before they finish, so its NOW may come
 * long after it, and what came after is what tells two close finishers
 * apart. Every time is the phone's clock in milliseconds.
 */

import {
  cleanWord,
  digitCandidates,
  digitsOf,
  isNumberWord,
  prepare,
  splitRun,
  soundsLikeDigit,
  utterances,
  whoExactly,
  whoIs,
  type CallEntry,
  type CallMatch,
  type HeardWord,
  type PreparedList,
} from './calls';
import { clockTime, findTimes, unglue, type TimeState } from './clock-times';
import { classNumberWords, whichDescribed, type SettledBy } from './descriptions';
import {
  DEFAULT_LAG_SECONDS,
  type VoiceDismissal,
  type VoiceFinish,
  type VoiceGap,
  type VoicePress,
  type VoiceTimeFrom,
  type VoiceWord,
} from './types';

/** A pause this long, in seconds, ends a snippet of speech. */
export const SNIPPET_GAP_SECONDS = 1.0;
/** Any single word called out this soon after a sail number is its NOW. */
export const ANY_WORD_WITHIN = 6000;
/** A press of NOW and a word called out this close together are one NOW. */
const SAME_NOW = 1500;
/** A NOW with no sail number before it takes one called out this soon after. */
const NOW_THEN_NUMBER = 5000;
/** The same competitor called out again within this is the same call. */
const MENTIONS_WITHIN = 60_000;
/** A decision's time and a call's agree to within this: two calls can be
 *  as little as a second and a half apart. */
export const SAME_CALL = 400;
/** A decision's time and a spoken NOW's agree to within this. */
const SAME_SPOKEN = 300;
/** A time of day called out this soon after a sail number, or this soon
 *  before one, can be for it; after longer than the first it is to check. */
const TIME_SOON_AFTER = 60_000;
const TIME_AFTER_NUMBER = 180_000;
/** Said this soon after a sail number, a time is for it whoever else is
 *  still waiting for theirs. */
const TIME_RIGHT_AFTER = 5000;
const TIME_THEN_NUMBER = 6000;
/** A time of day called out again within this is the same one. */
const TIME_AGAIN_WITHIN = 60_000;
/** A NOW and a time called out for the same finish agree to within this. */
const NOW_AGREES = 5000;
/** Words that are taken as a NOW however long after the sail number they
 *  come: "now" as recognisers hear it, and what callers say instead. */
const NOW_WORDS = new Set(['now', 'no', 'know', 'mow', 'nau', 'gone', 'mark', 'new', 'nah', 'noun']);

export const isNumberish = (w: string) => isNumberWord(w) || soundsLikeDigit(w);
/** A word taken as a NOW however long after the sail number it comes. */
export const isNowWord = (w: string) => NOW_WORDS.has(w);

/** How sure a call is of its competitor (see `CallMatch` in calls.ts). */
/** `settled`: it fits several competitors, and their class or name was called
 *  out with it. */
export type CallHow = Exclude<CallMatch['how'], 'none'> | 'settled';

/** A sail number called out, within a snippet. */
export interface TimelineCall {
  key: string;
  /** When its first and last words were said. */
  at: number;
  until: number;
  /** The words of the sail number, as the recogniser wrote them. */
  heard: string;
  how: CallHow;
  /** The competitor, for a whole number, a unique ending, or a close match. */
  competitorId: string | null;
  /** The competitors it could be, for a number that fits more than one. */
  couldBe: string[];
  /** The digits heard, where the words made a number. */
  digits: string;
  /** Their competitor was called out earlier in the recording. */
  again: boolean;
  /** The words could as well be the time of day. */
  maybeTime: boolean;
  /** More than one sail number run together, that the words alone don't
   *  settle: the competitors of each way to read them, if there are any. */
  together: string[][] | null;
  /** What was called out that settled which competitor it is. */
  settledBy: SettledBy | null;
  /** Its snippet, and its words' place in it: [from, to). */
  snippet: string;
  from: number;
  to: number;
}

/** A time of day called out, to the second. */
export interface TimelineTime {
  key: string;
  /** When its first and last words were said. */
  at: number;
  until: number;
  /** The time called out, on the phone's clock. */
  time: number;
  /** Its snippet, and its words' place in it: [from, to). */
  snippet: string;
  from: number;
  to: number;
}

/** A stretch of speech: words with no pause of a second between them. */
export interface Snippet {
  key: string;
  at: number;
  until: number;
  words: string[];
  calls: TimelineCall[];
  /** The words that are a time of day, or part of one: [from, to) of each. */
  times: [number, number][];
  /** A word said straight after a sail number, in the same breath, taken as
   *  its NOW: its place in `words`. */
  nowWord: number | null;
  /** The whole snippet is a single word taken as a NOW. */
  isNow: boolean;
}

/** A NOW: a press of the button, a word called out, or both at once. */
export interface TimelineNow {
  key: string;
  at: number;
  pressId: string | null;
  /** The word heard, where one was called out. */
  word: string | null;
}

export interface Timeline {
  snippets: Snippet[];
  /** Every sail number called out, in time order. */
  calls: TimelineCall[];
  /** Every time of day called out, in time order. */
  times: TimelineTime[];
  nows: TimelineNow[];
  gaps: VoiceGap[];
}

/** The runs of number words in a snippet: where a sail number may be. */
function numberRuns(ws: readonly string[]): [number, number][] {
  const runs: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= ws.length; i++) {
    const w = ws[i];
    const inRun =
      i < ws.length &&
      (isNumberish(w) || (w === 'and' && start >= 0 && (ws[i - 1] === 'hundred' || ws[i - 1] === 'thousand')));
    if (inRun && start < 0) start = i;
    if (!inRun && start >= 0) {
      let end = i;
      while (end > start && ws[end - 1] === 'and') end--;
      runs.push([start, end]);
      start = -1;
    }
  }
  return runs.filter(([a, b]) => ws.slice(a, b).some(isNumberWord));
}

export type Found = {
  from: number;
  to: number;
  match: Exclude<CallMatch, { how: 'none' }>;
  /** See `TimelineCall`. */
  together?: string[][];
};

/** More digits than any sail number has. */
const TOO_MANY_DIGITS = 8;

/** The calls in one unbroken run of number words: one sail number, or
 *  several run together, or a number said twice. */
function callsInRun(ws: readonly string[], from: number, to: number, list: PreparedList, finished: (id: string) => boolean): Found[] {
  const run = ws.slice(from, to);
  const match = whoIs(run, list, { finished });
  const exact = whoExactly(run, list).how !== 'none';
  if (!exact) {
    const ways = splitRun(run, list, { finished });
    const sounds = match.how === 'sounds' || match.how === 'ambiguous';
    // One competitor misheard can look like two short numbers.
    const short = ways.some((way) => way.some((p) => 'digits' in p.match && p.match.digits.length < 3));
    if (ways.length === 1 && !(sounds && short)) return ways[0].flatMap((p) => (p.match.how === 'none' ? [] : [{ from: from + p.from, to: from + p.to, match: p.match }]));
    if (ways.length > 1 && !sounds) {
      const entriesOf = (m: CallMatch<CallEntry>) => (m.how === 'ambiguous' ? m.entries : m.how === 'whole' || m.how === 'ending' ? [m.entry] : []);
      const entries = new Map(ways.flatMap((way) => way.flatMap((p) => entriesOf(p.match))).map((e) => [e.id, e]));
      return [
        {
          from,
          to,
          match: { how: 'ambiguous', entries: [...entries.values()], digits: '' },
          together: ways.map((way) => way.flatMap((p) => entriesOf(p.match).map((e) => e.id))),
        },
      ];
    }
    const long = Math.min(...digitCandidates(run).map((d) => d.length));
    if ((match.how === 'none' || match.how === 'unknown') && run.every(isNumberish) && Number.isFinite(long) && long >= TOO_MANY_DIGITS) {
      return [{ from, to, match: { how: 'unknown', digits: '' }, together: [] }];
    }
  }
  return match.how === 'none' ? [] : [{ from, to, match }];
}

/**
 * The sail numbers in a snippet. The runs of number words in it first, so a
 * call inside talk ("first is four oh seven eight") is found; failing a
 * sure match there, the snippet as a whole, as calls.ts has always read a
 * call said on its own, close matches included.
 */
export function callsIn(ws: readonly string[], list: PreparedList, finished: (id: string) => boolean): Found[] {
  if (!ws.some(isNumberWord)) return [];
  const runs: Found[] = [];
  for (const [from, to] of numberRuns(ws)) {
    runs.push(...callsInRun(ws, from, to, list, finished));
  }
  if (runs.some((r) => r.together || r.match.how === 'whole' || r.match.how === 'ending')) return runs;
  if (ws.length <= 9) {
    // The whole of it, and without a last word that isn't a number, and
    // whichever sounds closer: "thirty nine thirty nein" is all one call,
    // "thirty nine thirty nein now" a call and its NOW.
    const tries = ws.length > 1 && !isNumberish(ws[ws.length - 1]) ? [ws.length, ws.length - 1] : [ws.length];
    let best: Found | null = null;
    let bestScore = Infinity;
    for (const to of tries) {
      const match = whoIs(ws.slice(0, to), list, { finished });
      if (match.how === 'none' || match.how === 'unknown') continue;
      const score = match.how === 'sounds' ? match.distance : match.how === 'ambiguous' ? 0.34 : -1;
      if (score < bestScore) {
        best = { from: 0, to, match };
        bestScore = score;
      }
    }
    if (best) return [best];
  }
  return runs;
}

/** What a snippet's words say: its sail numbers and its times of day. */
export interface SnippetReading {
  calls: (Found & { maybeTime: boolean })[];
  times: { time: number; from: number; to: number }[];
  /** Every stretch of words that is a time or part of one. */
  timeWords: [number, number][];
}

/**
 * Read one snippet. Times of day come out first, and sail numbers are looked
 * for in what is left either side of them: the two are made of the same
 * words. `state` carries an hour and minute from one snippet to the next,
 * whose seconds may follow.
 */
export function readSnippet(
  words: readonly string[],
  list: PreparedList,
  { finished, clockAt, state }: { finished: (id: string) => boolean; clockAt: (word: number) => number; state: TimeState },
): SnippetReading {
  const ws = words.map(cleanWord);
  const { times, parts, maybe } = findTimes(words, clockAt, (w) => sailIn(w, list), state);
  const calls: SnippetReading['calls'] = [];
  let start = 0;
  const entries = list.boats.map((b) => b.entry);
  const classWords = [...parts.reduce<[number, number][]>((left, [from, to]) => left.flatMap(([a, b]): [number, number][] => (from >= a && to <= b ? [[a, from], [to, b]] : [[a, b]])), [[0, ws.length]])]
    .flatMap(([a, b]) => numberRuns(ws.slice(a, b)).map(([x, y]): [number, number] => [a + x, a + y]))
    .flatMap(([a, b]): [number, number][] => {
      const n = classNumberWords(ws, a, b, entries, (w) => sailIn(w, list) !== null);
      return n > 0 ? [[a, a + n]] : [];
    });
  const taken = [...parts, ...classWords].sort((a, b) => a[0] - b[0]);
  for (const [from, to] of [...taken, [ws.length, ws.length]]) {
    for (const f of callsIn(ws.slice(start, from), list, finished)) {
      const at: [number, number] = [f.from + start, f.to + start];
      calls.push({ from: at[0], to: at[1], match: f.match, together: f.together, maybeTime: maybe.some(([a, b]) => a >= at[0] && b <= at[1]) });
    }
    start = to;
  }
  return { calls, times, timeWords: parts };
}

/** What is said of a competitor is said this close to their sail number. */
const DESCRIBED_WITHIN = 6000;

/**
 * Settle which competitor was called out, where a sail number fits several,
 * by the class or the name said with it: in the same breath, or in the one
 * before or after where that has no sail number of its own.
 */
function settle(calls: TimelineCall[], snippets: readonly Snippet[], entries: ReadonlyMap<string, CallEntry>): void {
  const open = (c: TimelineCall) => c.how === 'ambiguous' && !c.together;
  const choose = (c: TimelineCall, id: string, by: SettledBy) => Object.assign(c, { how: 'settled', competitorId: id, settledBy: by });
  for (const [i, s] of snippets.entries()) {
    for (const [j, c] of s.calls.entries()) {
      if (!open(c)) continue;
      const [prev, next] = [snippets[i - 1], snippets[i + 1]];
      // A call read from a whole snippet has the words around its number in it.
      const numbers = s.words.map((w, k) => (k >= c.from && k < c.to && isNumberish(cleanWord(w)) ? k : -1)).filter((k) => k >= 0);
      const before = s.words.slice(s.calls[j - 1]?.to ?? 0, numbers[0] ?? c.from);
      const after = s.words.slice((numbers[numbers.length - 1] ?? c.to - 1) + 1, s.calls[j + 1]?.from ?? s.words.length);
      if (j === 0 && prev && prev.calls.length === 0 && s.at - prev.until <= DESCRIBED_WITHIN) before.unshift(...prev.words);
      if (j === s.calls.length - 1 && next && next.calls.length === 0 && next.at - s.until <= DESCRIBED_WITHIN) after.push(...next.words);
      const which = whichDescribed(c.couldBe.flatMap((id) => entries.get(id) ?? []), before, after);
      if (which) choose(c, which.entry.id, which.by);
    }
  }
  // The same sail number again, without saying whose, is the same one.
  const settled = calls.filter((c) => c.how === 'settled');
  for (const c of calls.filter(open)) {
    const near = settled.filter((x) => x.couldBe.join() === c.couldBe.join() && Math.abs(x.at - c.at) <= MENTIONS_WITHIN);
    if (new Set(near.map((x) => x.competitorId)).size === 1) choose(c, near[0].competitorId!, near[0].settledBy!);
  }
  const seen = new Set<string>();
  for (const c of calls) {
    if (!c.competitorId) continue;
    c.again = seen.has(c.competitorId);
    seen.add(c.competitorId);
  }
}

/** How surely some words are a sail number on the entry list. */
function sailIn(words: readonly string[], list: PreparedList): 'whole' | 'ending' | null {
  const m = whoExactly(words, list);
  // One that several competitors share is a sail number all the same.
  if (m.how === 'ambiguous') return m.entries.some((e) => digitsOf(e.sailNumber) === m.digits) ? 'whole' : 'ending';
  return m.how === 'whole' || m.how === 'ending' ? m.how : null;
}

/**
 * Read a recording into its timeline. `lagSeconds` is how long after a
 * word is said the recogniser placed it; it is taken off every word.
 */
export function readTimeline(
  input: { words: readonly VoiceWord[]; presses: readonly VoicePress[]; gaps: readonly VoiceGap[] },
  entries: readonly CallEntry[],
  { lagSeconds = DEFAULT_LAG_SECONDS }: { lagSeconds?: number } = {},
): Timeline {
  const lag = lagSeconds * 1000;
  const list = prepare(entries);
  const heard: HeardWord[] = input.words
    .filter((w) => cleanWord(w.w))
    .map((w) => ({ w: w.w, t: (w.at - lag) / 1000 }))
    .sort((a, b) => a.t - b.t)
    .flatMap((h) => unglue(h.w, h.t * 1000, (w) => sailIn(w, list)).map((w) => ({ w, t: h.t })));
  const called = new Set<string>();
  const snippets: Snippet[] = [];
  const calls: TimelineCall[] = [];
  const times: TimelineTime[] = [];
  const state: TimeState = { pending: null };
  const spoken: { at: number; word: string }[] = [];
  let lastCall: TimelineCall | null = null;
  let markedSince = false;
  const ms = (t: number) => Math.round(t * 1000);

  for (const u of utterances(heard, { maxGap: SNIPPET_GAP_SECONDS })) {
    // Recognisers write in capitals as often as not; it reads better without.
    const words = u.words.map((x) => x.w.toLowerCase());
    const ws = words.map(cleanWord);
    const snippet: Snippet = { key: `s${ms(u.t)}`, at: ms(u.t), until: ms(u.tEnd), words, calls: [], times: [], nowWord: null, isNow: false };
    const reading = readSnippet(words, list, { finished: (id) => called.has(id), clockAt: (i) => u.words[i].t * 1000, state });
    snippet.times = reading.timeWords;
    for (const t of reading.times) {
      const at = ms(u.words[t.from].t);
      times.push({ key: `t${at}`, at, until: ms(u.words[t.to - 1].t), time: t.time, snippet: snippet.key, from: t.from, to: t.to });
    }
    for (const f of reading.calls) {
      const m = f.match;
      const competitorId = 'entry' in m ? m.entry.id : null;
      const at = ms(u.words[f.from].t);
      const call: TimelineCall = {
        key: `c${at}`,
        at,
        until: ms(u.words[f.to - 1].t),
        heard: words.slice(f.from, f.to).join(' '),
        how: m.how,
        competitorId,
        couldBe: m.how === 'ambiguous' ? m.entries.map((e) => e.id) : [],
        // What fits several competitors is shown as plainly as it can be read.
        digits: m.how === 'ambiguous' ? (digitCandidates(ws.slice(f.from, f.to)).sort((a, b) => a.length - b.length)[0] ?? m.digits) : m.digits,
        again: competitorId !== null && called.has(competitorId),
        maybeTime: f.maybeTime,
        together: f.together ?? null,
        settledBy: null,
        snippet: snippet.key,
        from: f.from,
        to: f.to,
      };
      snippet.calls.push(call);
      calls.push(call);
      if (competitorId) called.add(competitorId);
      lastCall = call;
      markedSince = false;
    }
    const last = snippet.calls[snippet.calls.length - 1];
    const tail = ws[ws.length - 1];
    if (last && last.to === ws.length - 1 && !isNumberish(tail) && (last.from === 0 || NOW_WORDS.has(tail))) {
      // "sixteen thirteen now", in one breath; but not "we had forty boats".
      snippet.nowWord = ws.length - 1;
      spoken.push({ at: ms(u.words[ws.length - 1].t), word: tail });
      markedSince = true;
    } else if (snippet.calls.length === 0 && ws.length === 1 && lastCall && !isNumberish(tail)) {
      // A word on its own after a sail number: what the caller says as the
      // competitor finishes, whatever the recogniser took it for.
      if ((!markedSince && snippet.at - lastCall.until <= ANY_WORD_WITHIN) || NOW_WORDS.has(tail)) {
        snippet.isNow = true;
        spoken.push({ at: snippet.at, word: tail });
        markedSince = true;
      }
    }
    snippets.push(snippet);
  }

  settle(calls, snippets, new Map(entries.map((e) => [e.id, e])));

  const nows: TimelineNow[] = input.presses.map((p) => ({ key: `p${p.id}`, at: p.at, pressId: p.id, word: null }));
  for (const s of spoken) {
    const press = nows.find((n) => n.pressId !== null && n.word === null && Math.abs(n.at - s.at) <= SAME_NOW);
    if (press) press.word = s.word;
    else nows.push({ key: `w${s.at}`, at: s.at, pressId: null, word: s.word });
  }
  nows.sort((a, b) => a.at - b.at);
  return { snippets, calls, times, nows, gaps: [...input.gaps].sort((a, b) => a.from - b.from) };
}

/** Why a suggested finish needs a person to check it. */
export type CheckWhy =
  | { why: 'close-match' }
  | { why: 'not-on-list' }
  | { why: 'could-be' }
  | { why: 'no-sail-number' }
  /** The sail numbers and the NOWs around them don't agree in number. */
  | { why: 'counts'; numbers: number; nows: number }
  | { why: 'called-time' }
  /** It fits several, and the class or name called out with it chose one. */
  | { why: 'settled'; by: SettledBy }
  /** More than one sail number run together. */
  | { why: 'run-together'; ways: string[][] }
  /** The words of the sail number could as well be the time. */
  | { why: 'maybe-time' }
  /** A time of day was called out, and it may be for someone else. */
  | { why: 'whose-time' }
  /** Two different times were called out for the one sail number. */
  | { why: 'two-times'; first: number; second: number }
  /** NOW and the time called out don't agree. */
  | { why: 'now-differs'; now: number; time: number };

/** A finish the timeline suggests. Nothing is a finish until a person
 *  accepts it. */
export interface Suggestion {
  /** Stable while the evidence it came from stands. */
  key: string;
  competitorId: string | null;
  /** The digits heard, for a sail number on no entry. */
  sailNumber: string | null;
  couldBe: string[];
  /** The words of the sail number, where there was one. */
  heard: string | null;
  at: number;
  timeFrom: VoiceTimeFrom;
  pressId: string | null;
  /** When the word or the time of day it took its time from was called out. */
  spokenAt: number | null;
  calledAt: number | null;
  callKey: string | null;
  nowKey: string | null;
  /** Null for a clear suggestion: a recognised competitor and one NOW, or
   *  no time needed. */
  check: CheckWhy | null;
}

export interface Suggested {
  suggestions: Suggestion[];
  /** NOWs the sail numbers around them disagree about, by key, with the
   *  calls each could be. */
  offers: Record<string, string[]>;
  /** NOWs that belong to a competitor whose time was called out, by key. */
  nowOf: Record<string, string>;
}

export interface SuggestOptions {
  /** What people have decided so far: their finishes take their evidence,
   *  and nothing dismissed is suggested again. */
  finishes?: readonly VoiceFinish[];
  dismissals?: readonly VoiceDismissal[];
  /** Whether a competitor's finish needs a time (null: one not on the
   *  entry list). A fleet scored on finishing order needs no NOW. */
  takesTime?: (competitorId: string | null) => boolean;
}

interface Group {
  id: string;
  key: string;
  /** The first mention: where the group stands in the order. */
  first: TimelineCall;
  /** The latest mention: what a time taken from the call is taken from. */
  last: TimelineCall;
  mentions: TimelineCall[];
}

/** The time of day called out for a sail number. */
interface GroupTime {
  t: TimelineTime;
  /** It may be for another one. */
  unsure: boolean;
  /** A different time called out for it before. */
  before: TimelineTime | null;
  /** The NOW that went with it. */
  now: TimelineNow | null;
}

const FOR_WORDS = new Set(['for', 'four', 'that', 'was']);
const SORRY_WORDS = new Set(['sorry', 'correction']);

/**
 * Whose each time of day is. A time called out "for" a sail number is for
 * that one; otherwise it is for the one called out before it, as "sixteen
 * thirteen ... eleven thirty seven forty" is how it's said. Worked out over
 * every sail number, decided or not, so a decision takes its time with it.
 */
function whoseTimes(
  tl: Timeline,
  times: readonly TimelineTime[],
  groupOf: ReadonlyMap<TimelineCall, Group>,
  takesTime: (g: Group) => boolean,
): { of: Map<Group, GroupTime>; lone: TimelineTime[] } {
  const of = new Map<Group, GroupTime>();
  const lone: TimelineTime[] = [];
  const snippets = new Map(tl.snippets.map((s) => [s.key, s]));
  // A word or two that made a number on no entry is as likely talk.
  const calls = tl.calls.filter((c) => c.how !== 'unknown' || c.digits.length >= 3);
  const give = (g: Group, t: TimelineTime, unsure: boolean) => {
    const had = of.get(g);
    if (!had) of.set(g, { t, unsure, before: null, now: null });
    else if (had.t.time !== t.time) of.set(g, { t, unsure, before: had.t, now: null });
  };
  for (const [i, t] of times.entries()) {
    const wordsBetween = (from: number, to: number) => (snippets.get(t.snippet)?.words ?? []).slice(from, to).map(cleanWord);
    const nextTime = times[i + 1];
    const before = calls.filter((c) => c.until <= t.at && t.at - c.until <= TIME_AFTER_NUMBER).pop();
    const after = calls.find((c) => c.at > t.until && c.at - t.until <= TIME_THEN_NUMBER);
    const gBefore = before && groupOf.get(before);
    const gAfter = after && groupOf.get(after);

    // "... forty, for 3291"; the recogniser may have "for" in the number.
    if (after && gAfter && after.snippet === t.snippet) {
      const link = wordsBetween(t.to, after.from + 1);
      if (link.length <= 5 && link.some((w) => FOR_WORDS.has(w))) {
        give(gAfter, t, false);
        continue;
      }
    }
    // The next sail number's own time follows it: this one isn't for it.
    const hasOwn = (c: TimelineCall) => nextTime !== undefined && nextTime.at > c.at && calls.filter((x) => x.at > c.at && x.at < nextTime.at && groupOf.get(x) !== groupOf.get(c)).length === 0;
    const had = gBefore && of.get(gBefore);
    // Others called out lately whose time hasn't been: it may be for them.
    const waiting = calls
      .filter((c) => c.until <= t.at && t.at - c.until <= TIME_SOON_AFTER)
      .map((c) => groupOf.get(c)!)
      .filter((g) => g !== gBefore && takesTime(g) && !of.has(g));
    if (gBefore && !had) {
      // "The Finn was 11:32:36. So, Finn 200": one called out earlier, and
      // named again straight after the time.
      if (after && gAfter && gAfter !== gBefore && !of.has(gAfter) && gAfter.first.at < t.at && !hasOwn(after)) {
        give(gAfter, t, false);
        continue;
      }
      if (!takesTime(gBefore)) {
        const timed = waiting.filter((g) => t.at - g.mentions[g.mentions.length - 1].until <= TIME_SOON_AFTER / 2).pop();
        if (timed) {
          give(timed, t, true);
          continue;
        }
        if (after && gAfter && takesTime(gAfter) && !of.has(gAfter) && !hasOwn(after)) {
          give(gAfter, t, true);
          continue;
        }
      }
      const gap = t.at - before.until;
      give(gBefore, t, gap > TIME_SOON_AFTER || (gap > TIME_RIGHT_AFTER && waiting.length > 0));
      continue;
    }
    if (gBefore && had) {
      if (had.t.time === t.time && t.at - had.t.at <= TIME_AGAIN_WITHIN) continue;
      const again = before.at > had.t.at;
      const said = tl.snippets.filter((s) => s.until >= had.t.until && s.at <= t.at).flatMap((s) => s.words.map(cleanWord));
      if (again || said.some((w) => SORRY_WORDS.has(w))) {
        give(gBefore, t, false);
        continue;
      }
    }
    if (after && gAfter && !of.has(gAfter) && !hasOwn(after)) {
      give(gAfter, t, true);
      continue;
    }
    if (waiting.length > 0) {
      give(waiting[waiting.length - 1], t, true);
      continue;
    }
    const last = lone[lone.length - 1];
    if (last && last.time === t.time && t.at - last.at <= TIME_AGAIN_WITHIN) continue;
    lone.push(t);
  }
  return { of, lone };
}

/**
 * The finishes a timeline suggests, given what people have decided.
 *
 *   0. A time of day called out with a sail number is when they finished,
 *      whatever the NOWs say, where their fleet needs times. The NOW that
 *      went with it is theirs too.
 *   1. A sail number called out again before its NOW is the same call.
 *   2. A word called out after a sail number, before the next one, is its
 *      NOW. (A press at the same moment is the same NOW, and the press
 *      gives the time.)
 *   3. Of what is left, sail numbers and NOWs pair in order, run by run,
 *      when their counts agree, however far apart they are. A run is some
 *      sail numbers followed by some NOWs.
 *   4. A NOW with no sail number before it takes one called out a few
 *      seconds after it ("now ... that was 1613").
 *   5. When the counts don't agree, nothing is paired: the sail numbers are
 *      suggested at the time they were called out, to check, and each NOW
 *      offers them.
 *   6. A sail number with no NOW is a finish in the order called: clear for
 *      a fleet that needs no time, to check for one that does.
 */
export function suggestFinishes(tl: Timeline, options: SuggestOptions = {}): Suggested {
  const { finishes = [], dismissals = [], takesTime = () => true } = options;

  // The evidence decisions have taken.
  const pressUsed = new Set<string>();
  const spokenUsed: number[] = [];
  const clockUsed: number[] = [];
  const callUsed: number[] = [];
  const competitorUsed = new Set<string>();
  for (const f of finishes) {
    if (f.pressId) pressUsed.add(f.pressId);
    if (f.timeFrom === 'spoken') spokenUsed.push(f.at);
    if (f.timeFrom === 'clock') clockUsed.push(f.at);
    if (f.calledAt != null) callUsed.push(f.calledAt);
    if (!f.removed && f.competitorId) competitorUsed.add(f.competitorId);
  }
  for (const d of dismissals) {
    if (d.pressId) pressUsed.add(d.pressId);
    if (d.spokenAt != null) spokenUsed.push(d.spokenAt);
    if (d.calledAt != null) callUsed.push(d.calledAt);
  }
  const nowFree = (n: TimelineNow) =>
    n.pressId ? !pressUsed.has(n.pressId) : !spokenUsed.some((t) => Math.abs(t - n.at) <= SAME_SPOKEN);
  const callFree = (c: TimelineCall) =>
    !callUsed.some((t) => Math.abs(t - c.at) <= SAME_CALL) && !(c.competitorId && competitorUsed.has(c.competitorId));

  // Rule 1: mentions of the same competitor close together are one call.
  const groups: Group[] = [];
  for (const c of tl.calls) {
    const id = c.competitorId ?? (c.how === 'ambiguous' ? `~${c.digits}` : `?${c.digits}`);
    let g: Group | undefined;
    for (let i = groups.length - 1; i >= 0; i--) {
      if (groups[i].id === id && c.at - groups[i].last.until <= MENTIONS_WITHIN) { g = groups[i]; break; }
    }
    if (g) { g.mentions.push(c); g.last = c; }
    else groups.push({ id, key: c.key, first: c, last: c, mentions: [c] });
  }
  const groupOf = new Map<TimelineCall, Group>();
  for (const g of groups) for (const m of g.mentions) groupOf.set(m, g);
  // One that could be several competitors needs a time if any of them does.
  const timedOf = (g: Group) => (g.first.couldBe.length > 0 ? g.first.couldBe.some((id) => takesTime(id)) : takesTime(g.first.competitorId));
  const isFree = (g: Group) => g.mentions.every(callFree);

  // Rule 0: times of day, and the NOWs that went with them.
  const nowsOfTimes: Record<string, string> = {};
  const nowsTaken = new Set<string>();
  const { of: timeOf, lone: loneTimes } = whoseTimes(tl, tl.times, groupOf, timedOf);
  for (const [g, x] of timeOf) {
    if (!timedOf(g)) continue;
    const since = tl.calls.filter((c) => c.until <= x.t.at).pop();
    const n = tl.nows
      .filter((n) => nowFree(n) && !nowsTaken.has(n.key) && n.at >= Math.min(since?.at ?? x.t.at, x.t.at) && n.at <= x.t.until + NOW_AGREES)
      .sort((a, b) => Math.abs(a.at - x.t.at) - Math.abs(b.at - x.t.at))[0];
    if (!n) continue;
    x.now = n;
    nowsTaken.add(n.key);
    if (g.first.competitorId) nowsOfTimes[n.key] = g.first.competitorId;
  }
  const withTime = groups.filter((g) => isFree(g) && timedOf(g) && timeOf.has(g));
  const free = groups.filter((g) => isFree(g) && !withTime.includes(g));
  const nows = tl.nows.filter((n) => nowFree(n) && !nowsTaken.has(n.key));

  // Rule 2: a word called out after a sail number, before the next one,
  // belongs to it: the caller's "now" for the competitor just called.
  const pairs = new Map<Group, TimelineNow | null>();
  const counts = new Map<Group, { numbers: number; nows: number }>();
  const taken = new Set<string>();
  for (const n of nows) {
    if (n.word === null) continue;
    let before: TimelineCall | undefined;
    for (const c of tl.calls) if (c.until <= n.at) before = c;
    const g = before && groupOf.get(before);
    if (!g || !free.includes(g) || pairs.has(g) || n.at - before!.until > ANY_WORD_WITHIN) continue;
    pairs.set(g, n);
    taken.add(n.key);
  }

  // Rule 3: runs of sail numbers followed by NOWs.
  type Run = { calls: Group[]; nows: TimelineNow[] };
  const events = [
    ...free.filter((g) => !pairs.has(g)).map((g) => ({ at: g.first.at, g, n: null as TimelineNow | null })),
    ...nows.filter((n) => !taken.has(n.key)).map((n) => ({ at: n.at, g: null as Group | null, n })),
  ].sort((a, b) => a.at - b.at || (a.g ? -1 : 1));
  const runs: Run[] = [];
  let run: Run | null = null;
  for (const e of events) {
    if (e.g) {
      if (!run || run.nows.length > 0) runs.push((run = { calls: [], nows: [] }));
      run.calls.push(e.g);
    } else {
      if (!run) runs.push((run = { calls: [], nows: [] }));
      run.nows.push(e.n!);
    }
  }

  // Rule 4: NOWs with no sail number before them, and the run after them
  // short of exactly that many, its first sail number a few seconds on.
  for (let i = 0; i + 1 < runs.length; i++) {
    const a = runs[i], b = runs[i + 1];
    if (a.calls.length > 0 || a.nows.length === 0) continue;
    if (b.calls.length - b.nows.length !== a.nows.length) continue;
    if (b.calls[0].first.at - a.nows[a.nows.length - 1].at > NOW_THEN_NUMBER) continue;
    a.nows.forEach((n, j) => pairs.set(b.calls[j], n));
    b.calls = b.calls.slice(a.nows.length);
    a.nows = [];
  }

  const offers: Record<string, string[]> = {};
  const lone: TimelineNow[] = [];
  for (const r of runs) {
    if (r.calls.length === r.nows.length) {
      r.calls.forEach((g, j) => pairs.set(g, r.nows[j]));
      continue;
    }
    const timed = r.calls.filter(timedOf);
    if (timed.length > 0 && timed.length === r.nows.length && timed.length < r.calls.length) {
      // The fleets that need no time needed no NOW: the others pair.
      timed.forEach((g, j) => pairs.set(g, r.nows[j]));
      r.calls.filter((g) => !timedOf(g)).forEach((g) => pairs.set(g, null));
      continue;
    }
    if (r.calls.length === 0) {
      lone.push(...r.nows);
      continue;
    }
    for (const g of r.calls) {
      pairs.set(g, null);
      if (r.nows.length > 0) counts.set(g, { numbers: r.calls.length, nows: r.nows.length });
    }
    for (const n of r.nows) offers[n.key] = r.calls.map((g) => g.first.key);
  }

  const out: Suggestion[] = [];
  /** Why the sail number itself needs checking. */
  const checkNumber = (g: Group): CheckWhy | null => {
    const c = g.first;
    if (c.together) return { why: 'run-together', ways: c.together };
    if (c.settledBy) return { why: 'settled', by: c.settledBy };
    if (c.how === 'sounds') return { why: 'close-match' };
    if (c.how === 'ambiguous') return { why: 'could-be' };
    if (c.how === 'unknown') return { why: 'not-on-list' };
    return c.maybeTime ? { why: 'maybe-time' } : null;
  };
  for (const g of withTime) {
    const c = g.first;
    const { t, unsure, before, now } = timeOf.get(g)!;
    let check = checkNumber(g);
    if (!check && unsure) check = { why: 'whose-time' };
    if (!check && before) check = { why: 'two-times', first: before.time, second: t.time };
    if (!check && now && (now.pressId || NOW_WORDS.has(now.word ?? '')) && Math.abs(now.at - t.time) > NOW_AGREES) check = { why: 'now-differs', now: now.at, time: t.time };
    out.push({
      key: g.key,
      competitorId: c.competitorId,
      sailNumber: c.competitorId ? null : c.digits || null,
      couldBe: c.couldBe,
      heard: c.heard,
      at: t.time,
      timeFrom: 'clock',
      pressId: null,
      spokenAt: t.at,
      calledAt: c.at,
      callKey: c.key,
      nowKey: now?.key ?? null,
      check,
    });
  }
  for (const [g, n] of pairs) {
    const c = g.first;
    const timed = timedOf(g);
    const sure = c.how === 'whole' || c.how === 'ending';
    const named = c.competitorId !== null;
    // A sail number on no entry, or fitting several, with no NOW to go on,
    // is as likely talk as a finish where finishes are timed.
    if (!n && !named && timed && !counts.has(g)) continue;
    let check = checkNumber(g);
    if (!n && timed) {
      const disagree = counts.get(g);
      if (disagree) check = { why: 'counts', ...disagree };
      else if (!check || sure) check = { why: 'called-time' };
    }
    out.push({
      key: g.key,
      competitorId: c.competitorId,
      sailNumber: named ? null : c.digits || null,
      couldBe: c.couldBe,
      heard: c.heard,
      at: n ? n.at : g.last.at,
      timeFrom: n ? (n.pressId ? 'press' : 'spoken') : 'called',
      pressId: n?.pressId ?? null,
      spokenAt: n && !n.pressId ? n.at : null,
      calledAt: c.at,
      callKey: c.key,
      nowKey: n?.key ?? null,
      check,
    });
  }
  for (const n of lone) {
    out.push({
      key: n.key,
      competitorId: null,
      sailNumber: null,
      couldBe: [],
      heard: null,
      at: n.at,
      timeFrom: n.pressId ? 'press' : 'spoken',
      pressId: n.pressId,
      spokenAt: n.pressId ? null : n.at,
      calledAt: null,
      callKey: null,
      nowKey: n.key,
      check: { why: 'no-sail-number' },
    });
  }
  for (const t of takesTime(null) ? loneTimes : []) {
    const i = clockUsed.indexOf(t.time);
    if (i >= 0) clockUsed.splice(i, 1);
    if (i >= 0 || spokenUsed.some((at) => Math.abs(at - t.at) <= SAME_SPOKEN)) continue;
    out.push({
      key: t.key,
      competitorId: null,
      sailNumber: null,
      couldBe: [],
      heard: null,
      at: t.time,
      timeFrom: 'clock',
      pressId: null,
      spokenAt: t.at,
      calledAt: null,
      callKey: null,
      nowKey: null,
      check: { why: 'no-sail-number' },
    });
  }

  // One suggestion for a competitor: the one with the best time, or else the
  // latest.
  const worth = (s: Suggestion) => (s.timeFrom === 'clock' ? 2 : s.timeFrom === 'called' ? 0 : 1);
  const best = new Map<string, Suggestion>();
  for (const s of out) {
    if (!s.competitorId) continue;
    const had = best.get(s.competitorId);
    const better = !had || worth(s) > worth(had) || (had.timeFrom === s.timeFrom && s.at > had.at);
    if (better) best.set(s.competitorId, s);
  }
  const suggestions = out
    .filter((s) => !s.competitorId || best.get(s.competitorId) === s)
    .sort((a, b) => a.at - b.at);
  return { suggestions, offers, nowOf: nowsOfTimes };
}

const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const counted = (n: number, one: string, many: string) => `${COUNT[n] ?? n} ${n === 1 ? one : many}`;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Why a suggestion is to check, in words, naming competitors by `name`. */
export function checkText(s: Pick<Suggestion, 'check' | 'heard' | 'couldBe'>, name: (competitorId: string) => string): string {
  const c = s.check;
  if (!c) return '';
  switch (c.why) {
    case 'close-match':
      return `Close match: heard “${s.heard ?? ''}”`;
    case 'not-on-list':
      return `Heard “${s.heard ?? ''}”: not on the entry list`;
    case 'could-be':
      return `Could be ${s.couldBe.map(name).join(' or ')}`;
    case 'no-sail-number':
      return 'Time recorded, but no sail number';
    case 'counts':
      return capital(`${counted(c.nows, 'NOW', 'NOWs')} for ${counted(c.numbers, 'sail number', 'sail numbers')}`);
    case 'called-time':
      return 'Time taken from when the sail number was called out';
    case 'settled':
      return `Could be ${s.couldBe.map(name).join(' or ')}: chosen by the ${c.by} called out`;
    case 'run-together':
      return c.ways.length > 0
        ? `More than one sail number run together: ${c.ways.map((w) => w.map(name).join(' and ')).join(', or ')}`
        : `Heard “${s.heard ?? ''}”: more than one sail number run together`;
    case 'maybe-time':
      return `Heard “${s.heard ?? ''}”: a sail number, or the time`;
    case 'whose-time':
      return 'The time called out may be for another competitor';
    case 'two-times':
      return `Two times called out: ${clockTime(c.first)}, then ${clockTime(c.second)}`;
    case 'now-differs':
      return `NOW was at ${clockTime(c.now)}, but ${clockTime(c.time)} was called out`;
  }
}

/** Where a finish's time came from, in words. */
export function timeFromText(timeFrom: VoiceTimeFrom, word?: string | null): string {
  switch (timeFrom) {
    case 'press':
      return 'NOW button';
    case 'spoken':
      return word ? `Heard “${word}”` : 'A word called out';
    case 'clock':
      return 'Time called out';
    case 'called':
      return 'When called out';
    case 'hand':
      return 'Set by hand';
  }
}

/** The NOW a finish took its time from, if it is one on the timeline. */
export function nowOf(finish: Pick<VoiceFinish, 'pressId' | 'timeFrom' | 'at'>, nows: readonly TimelineNow[]): TimelineNow | undefined {
  if (finish.pressId) return nows.find((n) => n.pressId === finish.pressId);
  if (finish.timeFrom === 'spoken') return nows.find((n) => n.pressId === null && Math.abs(n.at - finish.at) <= SAME_SPOKEN);
  return undefined;
}

/** The call a finish was made from, if it is one on the timeline. */
export function callOf(finish: Pick<VoiceFinish, 'calledAt'>, calls: readonly TimelineCall[]): TimelineCall | undefined {
  if (finish.calledAt == null) return undefined;
  return calls.find((c) => Math.abs(c.at - finish.calledAt!) <= SAME_CALL);
}
