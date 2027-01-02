/**
 * What is called out about a competitor besides their sail number: their
 * class, a helm's name, the boat name. It is used only to choose between
 * competitors a sail number already fits, never to name one on its own, and
 * what it chose is still marked to check. Pure, as the rest of the reading is.
 */

import { cleanWord, digitCandidates, digitsOf, isNumberWord, waysToSay, wordDistance, type CallEntry } from './calls';

/**
 * How classes are said, and how recognisers write it, where that isn't the
 * class's own name. Every line that fits a class adds to its words.
 */
const CLASS_WORDS: [RegExp, string[]][] = [
  [/\b(ilca|laser)\b/i, ['ilca', 'ilka', 'elka', 'laser', 'lasers']],
  [/\b(ilca ?7|laser standard)\b/i, ['full rig', 'standard']],
  [/\b(ilca ?6|radial)\b/i, ['radial', 'radials', 'radio']],
  [/\b(ilca ?4|4\.7)\b/i, ['four seven', '4.7', '47']],
  [/\baero\b/i, ['aero', 'arrow', 'hero']],
  [/\bidra\b/i, ['idra', 'idea', 'hydra']],
  [/\bfinn\b/i, ['finn', 'fin']],
  [/\b49er/i, ['forty niner', '49er']],
  [/\b29er/i, ['twenty niner', '29er']],
  [/\bmelges\b/i, ['melges']],
];

/** Names that are said for other reasons while finishes are called out. */
const NOT_NAMES = new Set(['will', 'mark', 'may', 'finn', 'laser', 'first', 'last', 'next', 'race', 'boat', 'time', 'than', 'that', 'this', 'then', 'there', 'they', 'with', 'here', 'have', 'over', 'line', 'come', 'coming', 'finish', 'start']);

type Phrase = string[];
interface Description {
  class: Phrase[];
  /** The number in the class's own name, and the words before it. */
  classNumber: { digits: string; before: string[] } | null;
  name: Phrase[];
}

const phrase = (text: string): Phrase => text.split(/[\s/-]+/).map(cleanWord).filter(Boolean);

const described = new WeakMap<CallEntry, Description>();
function describe(entry: CallEntry): Description {
  const had = described.get(entry);
  if (had) return had;
  const classes = [entry.boatClass ?? '', ...(entry.fleetNames ?? [])].filter(Boolean);
  const classPhrases: Phrase[] = [];
  for (const c of classes) {
    const words = phrase(c);
    // "RS 600", "RS600", and the number as it is said.
    if (words.length > 1) classPhrases.push([words.join('')]);
    const lettered = words.filter((w) => !/^\d+$/.test(w) && w.length >= 3);
    for (const w of lettered) if (w !== 'fleet') classPhrases.push([w]);
    const number = words.find((w) => /^\d{3,}$/.test(w));
    if (number) classPhrases.push([number], ...waysToSay(number));
    if (number && /^[1-9]00$/.test(number)) classPhrases.push([waysToSay(number[0])[0][0], 'hundred']);
    for (const [is, said] of CLASS_WORDS) if (is.test(c)) classPhrases.push(...said.map(phrase));
  }
  const own = phrase(entry.boatClass ?? '');
  const numberAt = own.findIndex((w) => /^\d+$/.test(w));
  const beforeWords = new Set(own.slice(0, Math.max(numberAt, 0)));
  for (const [is, said] of CLASS_WORDS) if (is.test(entry.boatClass ?? '')) for (const s of said) if (!/[\s\d]/.test(s)) beforeWords.add(s);
  const names = [...(entry.names ?? []).flatMap((n) => phrase(n)).filter((w) => w.length >= 4 && !/\d/.test(w)).map((w) => [w])];
  const boat = phrase(entry.boatName ?? '');
  if (boat.length > 1 || (boat[0]?.length ?? 0) >= 4) names.push(boat);
  const out: Description = {
    class: unique(classPhrases),
    classNumber: numberAt > 0 ? { digits: own[numberAt], before: [...beforeWords] } : null,
    name: unique(names).filter((p) => p.length > 1 || !NOT_NAMES.has(p[0])),
  };
  described.set(entry, out);
  return out;
}

const unique = (ps: Phrase[]) => [...new Map(ps.map((p) => [p.join(' '), p])).values()];

/** Whether a phrase is among some words, said near enough. */
function heardIn(ws: readonly string[], p: Phrase): boolean {
  for (let i = 0; i + p.length <= ws.length; i++) {
    if (p.every((w, j) => sameWord(ws[i + j], w))) return true;
  }
  return false;
}

function sameWord(heard: string, word: string): boolean {
  if (heard === word) return true;
  // A number is that number or it isn't; short words are too alike to guess.
  if (/\d/.test(word) || isNumberWord(word) || isNumberWord(heard) || word.length < 5) return heard === `${word}s`;
  // "Tristan's", as heard: "tristrams".
  const bare = heard.length > word.length ? heard.replace(/s$/, '') : heard;
  return wordDistance(bare, word) <= (word.length >= 6 ? 0.3 : 0.2);
}

/** Competitors as the reading takes them: a sail number, and what else may be
 *  called out about them. */
export function voiceEntries(
  competitors: readonly (CallEntry & { fleetIds: readonly string[] })[],
  fleetName: (fleetId: string) => string | undefined,
): CallEntry[] {
  return competitors.map((c) => ({
    id: c.id,
    sailNumber: c.sailNumber,
    boatClass: c.boatClass,
    boatName: c.boatName,
    names: c.names,
    fleetNames: c.fleetIds.flatMap((id) => fleetName(id) ?? []),
  }));
}

/** What settled which competitor was called out. */
export type SettledBy = 'class' | 'name';

/**
 * Which of the competitors a sail number fits the words around it describe:
 * the one more of the words fit than any other. Null when they don't say, or
 * when what came before and what came after disagree.
 */
export function whichDescribed<E extends CallEntry>(
  candidates: readonly E[],
  before: readonly string[],
  after: readonly string[],
): { entry: E; by: SettledBy } | null {
  const pick = (words: readonly string[]) => {
    const ws = words.map(cleanWord).filter(Boolean);
    if (ws.length === 0) return null;
    const scored = candidates
      .map((entry) => {
        const d = describe(entry);
        const count = (ps: Phrase[]) => ps.filter((p) => heardIn(ws, p)).length;
        return { entry, class: count(d.class), name: count(d.name) };
      })
      .sort((a, b) => b.class + b.name - (a.class + a.name));
    const [best, next] = scored;
    if (!best || best.class + best.name === 0) return null;
    if (next && next.class + next.name === best.class + best.name) return null;
    return { entry: best.entry, by: best.class > (next?.class ?? 0) ? ('class' as const) : ('name' as const) };
  };
  const a = pick(before);
  const b = pick(after);
  if (a && b && a.entry.id !== b.entry.id) return null;
  return a ?? b;
}

/**
 * The words of a run of numbers that are a class's own number: the "fifteen"
 * of "Melges fifteen, six three five", the "six hundred" of "the RS six
 * hundred". Zero when there are none. `sail` says whether some words are a
 * sail number on the entry list, which comes first.
 */
export function classNumberWords(
  ws: readonly string[],
  from: number,
  to: number,
  entries: readonly CallEntry[],
  sail: (words: readonly string[]) => boolean,
): number {
  if (sail(ws.slice(from, to))) return 0;
  const before = ws[from - 1] ?? '';
  for (let n = Math.min(3, to - from); n > 0; n--) {
    const said = ws.slice(from, from + n);
    if (!said.every(isNumberWord)) continue;
    const digits = digitCandidates(said);
    const fits = entries.some((e) => {
      const number = describe(e).classNumber;
      if (!number || !digits.includes(digitsOf(number.digits))) return false;
      return number.digits.length >= 3 || number.before.some((w) => before === w || (w.length >= 5 && before.length >= 5 && wordDistance(before, w) <= 0.45));
    });
    if (fits && (from + n === to || sail(ws.slice(from + n, to)))) return n;
  }
  return 0;
}
