// @vitest-environment node
import { expect, it, vi } from 'vitest';

import { pace } from '@/lib/pace';

it('starts calls no faster than asked, however many are waiting', async () => {
  const run = pace(100, () => null);
  const starts: number[] = [];
  await Promise.all(Array.from({ length: 11 }, () => run(async () => starts.push(performance.now()))));
  // Ten gaps of 10ms, less a little for timers that fire early.
  expect(starts.at(-1)! - starts[0]!).toBeGreaterThan(80);
});

it('tries a refused call again, and holds the others back meanwhile', async () => {
  const run = pace(1000, () => 0);
  const log: string[] = [];
  const refusedOnce = run(async () => {
    log.push('first');
    if (log.filter((l) => l === 'first').length === 1) throw new Error('too fast');
    return 'done';
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const startedAt = performance.now();
  await run(async () => log.push('second'));
  expect(performance.now() - startedAt).toBeGreaterThan(700);
  expect(await refusedOnce).toBe('done');
  expect(log.filter((l) => l === 'first')).toHaveLength(2);
});

it('passes on an error it is not told to try again', async () => {
  let calls = 0;
  const run = pace(1000, () => null);
  await expect(
    run(async () => {
      calls++;
      throw new Error('no such store');
    }),
  ).rejects.toThrow('no such store');
  expect(calls).toBe(1);
});

it('never asks for a negative wait when the clock moves on between two looks at it', async () => {
  let now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now++);
  const warnings: string[] = [];
  const onWarning = (w: Error) => warnings.push(w.name);
  process.on('warning', onWarning);
  try {
    expect(await pace(30, () => null)(async () => 'done')).toBe('done');
    // Node emits its warnings a tick later.
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    process.off('warning', onWarning);
    clock.mockRestore();
  }
  expect(warnings).toEqual([]);
});
