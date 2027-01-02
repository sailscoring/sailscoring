import { describe, expect, it } from 'vitest';

import { voiceEntries } from '@/lib/voice/descriptions';
import { checkText, readTimeline, suggestFinishes } from '@/lib/voice/timeline';

const ENTRIES = voiceEntries(
  [
    { id: 'm798', sailNumber: '798', boatClass: 'Melges 15', names: ['Avril Kestrel'], fleetIds: ['m15'] },
    { id: 'r798', sailNumber: '798', boatClass: 'RS 600', names: ['Tristan Osprey'], fleetIds: ['py'] },
    { id: 'm635', sailNumber: '635', boatClass: 'Melges 15', names: ['Robin Merlin'], fleetIds: ['m15'] },
    { id: 'i119', sailNumber: '119', boatClass: 'IDRA 14', names: ['Sam Teal'], fleetIds: ['py'] },
    { id: 's219', sailNumber: '219', boatClass: 'Squib', names: ['Pat Dunlin'], fleetIds: ['py'] },
    { id: 'i181204', sailNumber: '181204', boatClass: 'ILCA 7', names: ['Lee Heron'], fleetIds: ['ilca7'] },
    { id: 'i212204', sailNumber: '212204', boatClass: 'ILCA 6', names: ['Kim Egret'], fleetIds: ['ilca6'] },
    { id: 'i214523', sailNumber: '214523', boatClass: 'ILCA 4', names: ['Jo Plover'], fleetIds: ['ilca4'] },
    { id: 'a4523', sailNumber: '4523', boatClass: 'RS Aero 6', names: ['Ali Skua'], fleetIds: ['py'] },
  ],
  (id) => ({ m15: 'Melges 15', py: 'PY Fleet', ilca7: 'ILCA 7', ilca6: 'ILCA 6', ilca4: 'ILCA 4' })[id],
);
const T0 = new Date('2026-11-22T15:00:00').getTime();

function read(script: [number, string][]) {
  const words = script.flatMap(([s, what]) => what.split(' ').map((w, i) => ({ w, at: T0 + s * 1000 + i * 300 })));
  const tl = readTimeline({ words, presses: [], gaps: [] }, ENTRIES, { lagSeconds: 0 });
  return { tl, calls: tl.calls.map((c) => [c.competitorId, c.how, c.settledBy]), ...suggestFinishes(tl, { takesTime: () => false }) };
}

describe('a class or a name called out with a sail number', () => {
  it('chooses between two competitors with the same sail number, and says so', () => {
    const { calls, suggestions } = read([[0, 'melges fifteen seven nine eight']]);
    expect(calls).toEqual([['m798', 'settled', 'class']]);
    expect(suggestions[0].check).toEqual({ why: 'settled', by: 'class' });
    expect(checkText(suggestions[0], (id) => ENTRIES.find((e) => e.id === id)!.boatClass!)).toBe(
      'Could be Melges 15 or RS 600: chosen by the class called out',
    );
  });

  it('takes the class from either side of the number, and from the next breath', () => {
    expect(read([[0, 'seven nine eight the rs six hundred']]).calls).toEqual([['r798', 'settled', 'class']]);
    expect(read([[0, '798'], [2.5, 'the RS600.']]).calls).toEqual([['r798', 'settled', 'class']]);
    expect(read([[0, 'here comes the melges'], [2.5, 'seven nine eight']]).calls).toEqual([['m798', 'settled', 'class']]);
  });

  it('takes a name, as it was heard', () => {
    expect(read([[0, "seven nine eight which is tristram's"]]).calls).toEqual([['r798', 'settled', 'name']]);
  });

  it('keeps the same choice when the number is called out again', () => {
    expect(read([[0, 'seven nine eight which is tristan'], [20, 'seven nine eight now']]).calls.map((c) => c[0])).toEqual(['r798', 'r798']);
  });

  it('leaves it open where nothing is said, or what is said fits both or disagrees', () => {
    expect(read([[0, 'seven nine eight']]).calls).toEqual([[null, 'ambiguous', null]]);
    expect(read([[0, 'melges seven nine eight tristan']]).calls).toEqual([[null, 'ambiguous', null]]);
  });

  it('doesn’t take the class of the next sail number', () => {
    expect(read([[0, 'seven nine eight'], [2.5, 'melges fifteen six three five']]).calls[0]).toEqual([null, 'ambiguous', null]);
  });

  it('chooses between close matches by class', () => {
    expect(read([[0, 'two oh four']]).calls[0][1]).toBe('ambiguous');
    expect(read([[0, 'radial two oh four']]).calls).toEqual([['i212204', 'settled', 'class']]);
  });

  it('suggests nothing from a class or a name alone', () => {
    expect(read([[0, 'the melges is coming'], [5, 'and tristan']]).calls).toEqual([]);
  });
});

describe('a class’s own number', () => {
  it('is not part of the sail number', () => {
    expect(read([[0, 'melges fifteen six three five']]).calls).toEqual([['m635', 'whole', null]]);
    expect(read([[0, 'malages 15, 635,']]).calls).toEqual([['m635', 'whole', null]]);
    expect(read([[0, 'the rs six hundred is next']]).calls).toEqual([]);
  });

  it('stays part of a sail number that starts with it', () => {
    expect(read([[0, 'ilca four five two three']]).calls.map((c) => c.slice(0, 2))).toEqual([['a4523', 'whole']]);
  });
});
