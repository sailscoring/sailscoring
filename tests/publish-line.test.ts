import { describe, expect, it } from 'vitest';
import { publishedAtLabel, publishedTimeLabel } from '@/components/publishing/publish-format';
import {
  AFTER_SAVE_MS,
  BETWEEN_CHECKS_MS,
  latestAnswer,
  nextCheckAt,
  publishLineState,
  type PublishLineInput,
} from '@/lib/publish-line';
import type { PageStates, PublicationStatus, PublishPageStatus, PublishResult } from '@/lib/types';

const PUBLISHED = 1_000_000;
const published = (publishedAt = PUBLISHED) => ({ publishedAt }) as PublishResult;
const statusAt = (
  at: number,
  checked: PublicationStatus['checked'] = null,
  publishedAt: number | null = PUBLISHED,
) => ({ data: { published: publishedAt === null ? null : published(publishedAt), checked }, at });
const statesAt = (at: number, version: number, state: PublishPageStatus['state'], publishedAt = PUBLISHED) => ({
  data: { version, publishedAt, pages: [{ fleetName: 'IRC', state, url: null, held: [] }] } as PageStates,
  at,
});

describe('latestAnswer', () => {
  it('takes the answer kept with the publication until the pages have been checked here', () => {
    expect(latestAnswer(statusAt(1, { version: 4, result: 'none' }), null)).toEqual({ version: 4, result: 'none' });
    expect(latestAnswer(statusAt(1), null)).toBeNull();
  });

  it('takes the page states when they came last', () => {
    expect(latestAnswer(statusAt(1, { version: 4, result: 'none' }), statesAt(2, 5, 'changed'))).toEqual({
      version: 5,
      result: 'changes',
    });
  });

  it('drops page states once a later status has no answer: something has changed since', () => {
    expect(latestAnswer(statusAt(3), statesAt(2, 5, 'changed'))).toBeNull();
  });

  it('drops page states compared with some other publish', () => {
    expect(latestAnswer(statusAt(1, null, PUBLISHED + 60_000), statesAt(2, 5, 'changed'))).toBeNull();
    expect(latestAnswer(statusAt(1), statesAt(2, 5, 'up-to-date', PUBLISHED + 60_000))).toBeNull();
  });

  it('has no answer for a series that is not published', () => {
    expect(latestAnswer(statusAt(1, null, null), statesAt(2, 5, 'not-published'))).toBeNull();
  });
});

const base: PublishLineInput = { version: 5, answer: null, saving: false, failed: false };

describe('publishLineState', () => {
  it('claims nothing until the pages have been checked', () => {
    expect(publishLineState(base)).toBe('published');
  });

  it('says what the check found, for this version or a later one', () => {
    for (const version of [5, 6]) {
      expect(publishLineState({ ...base, answer: { version, result: 'none' } })).toBe('up-to-date');
      expect(publishLineState({ ...base, answer: { version, result: 'changes' } })).toBe('changes');
      expect(publishLineState({ ...base, answer: { version, result: 'unsure' } })).toBe('published');
    }
  });

  it('stops saying up to date as soon as an edit is being saved, and until it is checked', () => {
    const answer = { version: 5, result: 'none' as const };
    expect(publishLineState({ ...base, answer, saving: true })).toBe('published');
    expect(publishLineState({ ...base, answer, version: 6 })).toBe('published');
  });

  it('goes on saying there are changes while more are entered', () => {
    const answer = { version: 5, result: 'changes' as const };
    expect(publishLineState({ ...base, answer, saving: true })).toBe('changes');
    expect(publishLineState({ ...base, answer, version: 6 })).toBe('changes');
  });

  it('falls back to the time alone when a check fails', () => {
    for (const result of ['changes', 'none'] as const) {
      expect(publishLineState({ ...base, version: 6, answer: { version: 5, result }, failed: true })).toBe('published');
    }
  });
});

describe('nextCheckAt', () => {
  const ask = { ...base, savedAt: 100_000, askedAt: null, gaveUpOn: null };

  it('asks a little after the last save', () => {
    expect(nextCheckAt(ask)).toBe(100_000 + AFTER_SAVE_MS);
    expect(nextCheckAt({ ...ask, answer: { version: 4, result: 'none' } })).toBe(100_000 + AFTER_SAVE_MS);
  });

  it('leaves a while between checks', () => {
    expect(nextCheckAt({ ...ask, askedAt: 95_000 })).toBe(95_000 + BETWEEN_CHECKS_MS);
    expect(nextCheckAt({ ...ask, askedAt: 10_000 })).toBe(100_000 + AFTER_SAVE_MS);
  });

  it('waits longer once there are changes, so that entering a race is not a check per finish', () => {
    expect(nextCheckAt({ ...ask, answer: { version: 4, result: 'changes' } })).toBe(100_000 + BETWEEN_CHECKS_MS);
  });

  it('does not ask while saving, or for what it knows', () => {
    expect(nextCheckAt({ ...ask, saving: true })).toBeNull();
    for (const result of ['changes', 'none', 'unsure'] as const) {
      expect(nextCheckAt({ ...ask, answer: { version: 5, result } })).toBeNull();
    }
  });

  it('does not ask again after a failure until there is another edit', () => {
    expect(nextCheckAt({ ...ask, failed: true, gaveUpOn: 5 })).toBeNull();
    expect(nextCheckAt({ ...ask, version: 6, failed: true, gaveUpOn: 5 })).toBe(100_000 + AFTER_SAVE_MS);
  });
});

describe('publishedTimeLabel', () => {
  const at = new Date(2026, 5, 2, 20, 52);

  it('gives the time alone on the day, and the date after it', () => {
    expect(publishedTimeLabel(at.getTime(), new Date(2026, 5, 2, 23, 59))).toBe(
      at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
    );
    const next = new Date(2026, 5, 3, 0, 1);
    expect(publishedTimeLabel(at.getTime(), next)).toBe(publishedAtLabel(at.getTime(), next));
  });
});
