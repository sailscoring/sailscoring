import { describe, expect, it } from 'vitest';

import { prepare, splitRun } from '@/lib/voice/calls';
import { checkText, readTimeline, suggestFinishes } from '@/lib/voice/timeline';

const sailing = (...numbers: string[]) => numbers.map((n) => ({ id: n, sailNumber: n }));
const ENTRIES = sailing('215566', '204045', '141672', '194945', '4523', '60', '43');
const T0 = new Date('2026-11-22T15:00:00').getTime();

/** What some words, said without a pause, are read as. */
function read(text: string, entries = ENTRIES) {
  const words = text.split(' ').map((w, i) => ({ w, at: T0 + i * 300 }));
  const tl = readTimeline({ words, presses: [], gaps: [] }, entries, { lagSeconds: 0 });
  return { tl, calls: tl.calls.map((c) => [c.competitorId, c.how, c.heard]), ...suggestFinishes(tl, { takesTime: () => false }) };
}

describe('sail numbers run together', () => {
  it('reads each of them, by its whole number or its last four digits', () => {
    expect(read('two one five five six six two zero four zero four five').calls).toEqual([
      ['215566', 'whole', 'two one five five six six'],
      ['204045', 'whole', 'two zero four zero four five'],
    ]);
    expect(read('double five double six two zero four zero four five').calls.map((c) => c.slice(0, 2))).toEqual([
      ['215566', 'ending'],
      ['204045', 'whole'],
    ]);
    expect(read('forty three four five two three sixty').calls.map((c) => c[0])).toEqual(['43', '4523', '60']);
  });

  it('suggests a finish for each, in the order they were called out', () => {
    const { suggestions } = read('four five two three one four one six seven two');
    expect(suggestions.map((s) => [s.competitorId, s.check])).toEqual([['4523', null], ['141672', null]]);
  });

  it('reads one said twice in a breath as one call', () => {
    expect(read('one four one six seven two one four one six seven two').calls.map((c) => c[0])).toEqual(['141672']);
  });

  it('prefers the hearing that is on the entry list, and drops a false start', () => {
    expect(read('one nine four eight one nine four nine four five').calls.map((c) => c[0])).toEqual(['194945']);
    expect(read('four five four five two three').calls.map((c) => c[0])).toEqual(['4523']);
    expect(read('six seven two one four one six seven two').calls.map((c) => c[0])).toEqual(['141672']);
  });

  it('offers the choices when there is more than one way to split it', () => {
    const entries = sailing('12', '345', '123', '45');
    const { suggestions } = read('one two three four five', entries);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0].competitorId).toBeNull();
    expect(checkText(suggestions[0], String)).toBe('More than one sail number run together: 12 and 345, or 123 and 45');
  });

  it('keeps a long run it can’t read on the timeline, to check', () => {
    const { tl, suggestions } = read('seven seven one nine nine one eight eight three one');
    expect(tl.calls.map((c) => [c.how, c.digits])).toEqual([['unknown', '']]);
    expect(suggestions.map((s) => [s.competitorId, s.sailNumber, s.check?.why])).toEqual([[null, null, 'run-together']]);
    expect(checkText(suggestions[0], String)).toContain('more than one sail number run together');
  });

  it('leaves one competitor’s sail number whole', () => {
    const entries = sailing('1643', '16', '43');
    expect(read('sixteen forty three', entries).calls).toEqual([['1643', 'whole', 'sixteen forty three']]);
  });

  it('gives up quickly on a very long run', () => {
    const list = prepare(sailing(...Array.from({ length: 80 }, (_, i) => String(10 + i))));
    const words = Array.from({ length: 40 }, (_, i) => ['one', 'two', 'three', 'four'][i % 4]);
    const before = performance.now();
    expect(splitRun(words, list).length).toBeLessThanOrEqual(40);
    expect(performance.now() - before).toBeLessThan(2000);
  });
});
