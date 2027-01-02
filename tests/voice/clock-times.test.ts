import { describe, expect, it } from 'vitest';

import { clockTime } from '@/lib/voice/clock-times';
import { createLiveReader, type Cue } from '@/lib/voice/live';
import { checkText, readTimeline, suggestFinishes } from '@/lib/voice/timeline';
import { timelineRows } from '@/lib/voice/timeline-rows';
import type { VoiceDismissal, VoiceFinish, VoicePress, VoiceWord } from '@/lib/voice/types';

const ENTRIES = [
  { id: 'kestrel', sailNumber: 'IRL 1613' },
  { id: 'osprey', sailNumber: '4523' },
  { id: 'heron', sailNumber: '211171' },
  { id: 'egret', sailNumber: '60' },
  { id: 'plover', sailNumber: '3291' },
  { id: 'curlew', sailNumber: '200' },
  { id: 'teal', sailNumber: '1139' },
  { id: 'wigeon', sailNumber: '44' },
];

/** A time on the day, as the phone's clock has it. */
const on = (time: string) => new Date(`2026-11-22T${time}`).getTime();

/** Things said (words 0.3 s apart) and NOW presses, by the phone's clock. */
function read(
  script: [string, string][],
  options: { finishes?: VoiceFinish[]; dismissals?: VoiceDismissal[]; takesTime?: (id: string | null) => boolean } = {},
) {
  const words: VoiceWord[] = [];
  const presses: VoicePress[] = [];
  for (const [time, what] of script) {
    if (what === 'NOW') presses.push({ id: `p${presses.length + 1}`, at: on(time) });
    else what.split(' ').forEach((w, i) => words.push({ w, at: on(time) + i * 300 }));
  }
  const tl = readTimeline({ words, presses, gaps: [] }, ENTRIES, { lagSeconds: 0 });
  const suggested = suggestFinishes(tl, options);
  return {
    tl,
    suggested,
    brief: suggested.suggestions.map((s) => [s.competitorId ?? s.sailNumber, clockTime(s.at), s.timeFrom, s.check?.why ?? null]),
    times: tl.times.map((t) => clockTime(t.time)),
  };
}

describe('times of day called out', () => {
  it('reads one on its own as a time, not a sail number', () => {
    const { tl, times } = read([['11:37:42', 'eleven thirty seven forty']]);
    expect(times).toEqual(['11:37:40']);
    expect(tl.calls).toEqual([]);
  });

  it('reads an hour and minute as part of a time, not a close match', () => {
    const { tl, times } = read([['11:31:10', 'eleven thirty one']]);
    expect(tl.calls).toEqual([]);
    expect(times).toEqual([]);
    expect(tl.snippets[0].times).toEqual([[0, 3]]);
  });

  it('reads the sail number beside one', () => {
    const { brief } = read([['11:31:38', 'four five two three eleven thirty one thirty seven']]);
    expect(brief).toEqual([['osprey', '11:31:37', 'clock', null]]);
  });

  it('gives a time to the sail number before it, or the one it was called out for', () => {
    expect(read([['11:31:30', 'four five two three'], ['11:31:39', 'eleven thirty one thirty seven']]).brief).toEqual([
      ['osprey', '11:31:37', 'clock', null],
    ]);
    expect(read([['11:32:50', 'eleven thirty two forty eight for three two nine one']]).brief).toEqual([
      ['plover', '11:32:48', 'clock', null],
    ]);
  });

  it('joins seconds called out later to their hour and minute', () => {
    const { brief } = read([
      ['11:37:20', 'sixteen thirteen'],
      ['11:37:25', 'eleven thirty seven'],
      ['11:37:41', 'forty'],
    ]);
    expect(brief).toEqual([['kestrel', '11:37:40', 'clock', null]]);
  });

  it('takes seconds said ahead of the whole time, and “oh one”', () => {
    expect(read([['11:37:42', 'forty eleven thirty seven forty']]).tl.calls).toEqual([]);
    expect(read([['11:36:03', 'eleven thirty six oh one']]).times).toEqual(['11:36:01']);
  });

  it('takes seconds said ahead of an hour and minute, and again after a pause', () => {
    const { brief } = read([['11:37:20', 'sixteen thirteen'], ['11:37:41', '40, 1137,'], ['11:37:44', '40.']]);
    expect(brief).toEqual([['kestrel', '11:37:40', 'clock', null]]);
  });

  it('marks a time that was corrected to check, and keeps the second', () => {
    const { brief, suggested } = read([
      ['11:31:38', 'four five two three eleven thirty one thirty six'],
      ['11:31:43', 'sorry eleven thirty one thirty seven'],
    ]);
    expect(brief).toEqual([['osprey', '11:31:37', 'clock', 'two-times']]);
    expect(checkText(suggested.suggestions[0], String)).toBe('Two times called out: 11:31:36, then 11:31:37');
  });

  it('reads times written as digits, run together or not', () => {
    for (const said of ['60 11:3320', '60 113320', '60 11.33.20', '60 11, 33, 20', '60113320']) {
      expect(read([['11:33:22', said]]).brief, said).toEqual([['egret', '11:33:20', 'clock', null]]);
    }
  });

  it('reads a twelve-hour time in the afternoon, and one either side of midnight', () => {
    expect(read([['14:05:12', 'two oh five ten']]).times).toEqual(['14:05:10']);
    const { tl } = read([['00:00:05', 'eleven fifty nine fifty eight']]);
    expect(tl.times.map((t) => t.time)).toEqual([on('00:00:00') - 2000]);
  });

  it('leaves a number that is nowhere near the time as a sail number', () => {
    const { tl, times } = read([['15:20:00', 'eleven thirty nine'], ['15:20:10', 'four five two three']]);
    expect(times).toEqual([]);
    expect(tl.calls.map((c) => c.competitorId)).toEqual(['teal', 'osprey']);
  });

  it('keeps a competitor’s whole sail number, to check, when it could be the time', () => {
    const { brief, suggested } = read([['11:39:10', 'eleven thirty nine'], ['11:39:14', 'NOW']]);
    expect(brief).toEqual([['teal', '11:39:14', 'press', 'maybe-time']]);
    expect(checkText(suggested.suggestions[0], String)).toBe('Heard “eleven thirty nine”: a sail number, or the time');
  });
});

describe('a time called out and the rest of the evidence', () => {
  it('uses the time called out over a NOW, and says when they don’t agree', () => {
    const close = read([['11:31:36', 'four five two three'], ['11:31:38', 'NOW'], ['11:31:40', 'eleven thirty one thirty seven']]);
    expect(close.brief).toEqual([['osprey', '11:31:37', 'clock', null]]);
    const apart = read([['11:31:46', 'four five two three'], ['11:31:48', 'NOW'], ['11:31:50', 'eleven thirty one thirty seven']]);
    expect(apart.brief).toEqual([['osprey', '11:31:37', 'clock', 'now-differs']]);
    expect(checkText(apart.suggested.suggestions[0], String)).toBe('NOW was at 11:31:48, but 11:31:37 was called out');
  });

  it('marks a time called out long after its sail number to check', () => {
    expect(read([['11:36:15', 'four five two three'], ['11:37:41', 'eleven thirty seven forty']]).brief).toEqual([
      ['osprey', '11:37:40', 'clock', 'whose-time'],
    ]);
  });

  it('marks times to check when two competitors were waiting for them', () => {
    const { brief } = read([
      ['11:31:20', 'four five two three'],
      ['11:31:24', 'three two nine one'],
      ['11:31:39', 'eleven thirty one thirty seven'],
      ['11:31:50', 'eleven thirty one forty eight'],
    ]);
    expect(brief.map((b) => [b[0], b[3]]).sort()).toEqual([['osprey', 'whose-time'], ['plover', 'whose-time']]);
  });

  it('suggests a time with no sail number on its own', () => {
    const { brief } = read([['11:31:38', 'eleven thirty one thirty seven']]);
    expect(brief).toEqual([[null, '11:31:37', 'clock', 'no-sail-number']]);
  });

  it('keeps a competitor scored on finishing order at the moment they were called out', () => {
    const { brief, tl } = read([['11:31:30', 'four five two three'], ['11:31:39', 'eleven thirty one thirty seven']], { takesTime: () => false });
    expect(brief).toEqual([['osprey', '11:31:30', 'called', null]]);
    expect(tl.times).toHaveLength(1);
  });

  it('doesn’t suggest a time again once it is accepted or said not to be a finish', () => {
    const script: [string, string][] = [['11:31:36', 'four five two three'], ['11:31:38', 'NOW'], ['11:31:40', 'eleven thirty one thirty seven']];
    const { suggested, tl } = read(script);
    const s = suggested.suggestions[0];
    const finish: VoiceFinish = { id: 'f1', competitorId: s.competitorId, sailNumber: null, at: s.at, timeFrom: s.timeFrom, pressId: null, calledAt: s.calledAt, removed: false };
    const accepted = read(script, { finishes: [finish] });
    expect(accepted.brief).toEqual([]);
    const rows = timelineRows({ timeline: tl, suggested: accepted.suggested, finishes: [finish], dismissals: [] });
    expect(rows.map((r) => (r.kind === 'now' ? `now: ${r.state.kind}` : r.kind))).toEqual(['snippet', 'now: finish', 'snippet']);

    const alone: [string, string][] = [['11:31:38', 'eleven thirty one thirty seven']];
    const lone = read(alone).suggested.suggestions[0];
    expect(read(alone, { dismissals: [{ pressId: null, spokenAt: lone.spokenAt, calledAt: null }] }).brief).toEqual([]);
  });

  it('sounds the click for a time, not the tone for a sail number in doubt', () => {
    const cues: Cue[] = [];
    const reader = createLiveReader({ entries: ENTRIES, lagSeconds: 0, onCue: (c) => cues.push(c) });
    reader.beginTake(on('11:31:30'));
    const say = (text: string, t: number) => {
      const words = text.split(' ').map((w, i) => ({ w, t: t + i * 0.3 }));
      reader.heard({ words, closed: true, heard: t + words.length * 0.3 + 0.1 });
      reader.heard({ words: [], closed: false, heard: t + words.length * 0.3 + 3 });
    };
    say('four five two three', 1);
    say('eleven thirty one thirty seven', 8);
    expect(cues).toEqual(['ok', 'mark']);
  });
});
