/**
 * One piece of work at a time under a Postgres advisory lock, without the
 * holders keeping connections from the work they cover.
 */
import { describe, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';

import { tryWithLock, withLock } from '@/lib/db/advisory-lock';
import { getDb } from '@/lib/db/client';
import { isUnavailable } from '@/lib/time-limits';

const lockName = () => `test:${crypto.randomUUID()}`;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A lock held until `release` is called. */
async function held(name: string): Promise<{ release: () => Promise<void> }> {
  let letGo!: () => void;
  const until = new Promise<void>((resolve) => (letGo = resolve));
  let started!: () => void;
  const running = new Promise<void>((resolve) => (started = resolve));
  const done = withLock(name, 1_000, async () => {
    started();
    await until;
  });
  await running;
  return {
    release: async () => {
      letGo();
      await done;
    },
  };
}

describe.skipIf(!process.env.DATABASE_URL)('advisory locks', () => {
  test('work under one name runs one at a time', async () => {
    const name = lockName();
    let running = 0;
    let most = 0;
    const results = await Promise.all(
      [1, 2, 3, 4].map((n) =>
        withLock(name, 10_000, async () => {
          most = Math.max(most, ++running);
          await pause(50);
          running--;
          return n;
        }),
      ),
    );
    expect(results).toEqual([1, 2, 3, 4]);
    expect(most).toBe(1);
  });

  test('a lock that is taken is not waited for unless asked, and holds up no other', async () => {
    const name = lockName();
    const holder = await held(name);
    try {
      expect(await tryWithLock(name, async () => 'ran')).toEqual({ ran: false });
      expect(await tryWithLock(lockName(), async () => 'ran')).toEqual({ ran: true, value: 'ran' });
      const err = await withLock(name, 200, async () => 'ran').catch((e: unknown) => e);
      expect(isUnavailable(err)).toBe(true);
    } finally {
      await holder.release();
    }
    expect(await tryWithLock(name, async () => 'ran')).toEqual({ ran: true, value: 'ran' });
  });

  test('work that fails lets go of the lock', async () => {
    const name = lockName();
    await expect(
      withLock(name, 1_000, async () => {
        throw new Error('no wind');
      }),
    ).rejects.toThrow('no wind');
    expect(await tryWithLock(name, async () => 'ran')).toEqual({ ran: true, value: 'ran' });
  });

  test('as many holders as there are connections can all still query', async () => {
    let holding = 0;
    const rows = await Promise.all(
      Array.from({ length: 10 }, () =>
        withLock(lockName(), 1_000, async () => {
          holding++;
          while (holding < 10) await pause(10);
          return getDb().execute(sql`select 1 as one`);
        }),
      ),
    );
    expect(rows).toHaveLength(10);
  });
});
