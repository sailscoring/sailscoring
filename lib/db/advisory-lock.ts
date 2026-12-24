import 'server-only';

import { sql } from 'drizzle-orm';

import { UnavailableError } from '../time-limits';
import { getLockDb } from './client';

/**
 * Running one piece of work at a time, across every instance of the app and
 * the operator scripts, under a Postgres advisory lock.
 *
 * The lock is a transaction's, so it is released however the work ends, and it
 * works through a connection pooler, where a session's lock would not. The
 * work runs outside that transaction, on connections of its own: what it
 * writes is committed as it goes, and stays if it fails.
 */

/** How often a caller that found a lock taken tries it again. */
export const LOCK_POLL_MS = 100;

/** How often a holder uses its connection. The database ends a transaction
 *  that has been idle for 60s, and the lock with it. */
const KEEP_ALIVE_MS = 20_000;

/** What came of trying for a lock: the work's result, or that something else
 *  has the lock and the work was not run. */
export type LockAttempt<T> = { ran: true; value: T } | { ran: false };

/**
 * Run `fn` holding the lock called `name`, or not at all if it is taken. If
 * the lock is lost while `fn` runs, this throws once `fn` is done.
 */
export async function tryWithLock<T>(name: string, fn: () => Promise<T>): Promise<LockAttempt<T>> {
  return getLockDb().transaction(async (tx): Promise<LockAttempt<T>> => {
    const rows = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtextextended(${name}, 0)) as locked`,
    );
    if (!rows[0]?.locked) return { ran: false };
    const keepAlive = setInterval(() => {
      // A connection that has gone fails the transaction's commit too.
      tx.execute(sql`select 1`).catch(() => {});
    }, KEEP_ALIVE_MS);
    try {
      return { ran: true, value: await fn() };
    } finally {
      clearInterval(keepAlive);
    }
  });
}

/**
 * Run `fn` holding the lock called `name`, waiting up to `waitMs` for whatever
 * has it, then failing with an {@link UnavailableError}.
 *
 * It tries again rather than queue for the lock: each one queued would keep a
 * connection, and would run into the time limit on a query, which is shorter
 * than the work can take. `fn` must not ask for the same lock.
 */
export async function withLock<T>(name: string, waitMs: number, fn: () => Promise<T>): Promise<T> {
  const giveUpAt = Date.now() + waitMs;
  for (;;) {
    const attempt = await tryWithLock(name, fn);
    if (attempt.ran) return attempt.value;
    if (Date.now() > giveUpAt) {
      throw new UnavailableError(`the lock ${name} was still taken after ${waitMs / 1000}s`);
    }
    await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
  }
}
