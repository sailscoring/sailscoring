import { AsyncLocalStorage } from 'node:async_hooks';

/** How long a step is held for one that doesn't come: with the lock doing
 *  its job, most don't. */
const HOLD_MS = 500;

/**
 * Forcing two pieces of work to overlap in a chosen order. Each runs under a
 * name, the test's mocks report the steps they reach, and a step can be held
 * until another has been reached. A hold gives up after a while, so work that
 * is kept from overlapping still finishes.
 */
export function overlap() {
  const running = new AsyncLocalStorage<string>();
  const reached = new Map<string, { promise: Promise<void>; resolve: () => void }>();
  let holds: Record<string, string> = {};
  const step = (name: string) => {
    let s = reached.get(name);
    if (!s) {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => (resolve = r));
      reached.set(name, (s = { promise, resolve }));
    }
    return s;
  };
  return {
    /** Start again, holding each step named until the other is reached. */
    hold(next: Record<string, string>) {
      reached.clear();
      holds = next;
    },
    /** Run `fn` under a name; `{name} done` is reached when it ends. */
    async as<T>(name: string, fn: () => Promise<T>): Promise<T> {
      try {
        return await running.run(name, fn);
      } finally {
        step(`${name} done`).resolve();
      }
    },
    reached: (name: string) => step(name).promise,
    /** For a mock: `what` is about to happen. */
    async before(what: string) {
      const name = `${running.getStore()} ${what}`;
      const until = holds[name];
      step(`${name} started`).resolve();
      if (!until) return;
      await Promise.race([step(until).promise, new Promise((r) => setTimeout(r, HOLD_MS))]);
    },
    /** For a mock: `what` has happened. */
    after(what: string) {
      step(`${running.getStore()} ${what}`).resolve();
    },
  };
}
