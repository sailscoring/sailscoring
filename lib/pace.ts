import { setTimeout as sleep } from 'node:timers/promises';

/** Runs a call when its turn comes, and again if it is refused. */
export type Pace = <T>(call: () => Promise<T>) => Promise<T>;

/** How many times a call is tried before its error is passed on. */
const ATTEMPTS = 6;

/**
 * Starts calls no more often than `perSecond`, however many are waiting: for a
 * script that would otherwise go over a service's rate limit, and take the
 * running app over it too. `retryAfter` says how many seconds to wait before
 * trying a failed call again, at the least, or null to pass its error on; no
 * other call starts in the meantime.
 */
export function pace(perSecond: number, retryAfter: (err: unknown) => number | null): Pace {
  let nextAt = 0;
  return async (call) => {
    for (let attempt = 1; ; attempt++) {
      const at = Math.max(Date.now(), nextAt);
      nextAt = at + 1000 / perSecond;
      await sleep(Math.max(0, at - Date.now()));
      try {
        return await call();
      } catch (err) {
        const seconds = attempt < ATTEMPTS ? retryAfter(err) : null;
        if (seconds === null) throw err;
        const wait = Math.max(seconds, 2 ** (attempt - 1)) * 1000;
        nextAt = Math.max(nextAt, Date.now() + wait);
      }
    }
  };
}
