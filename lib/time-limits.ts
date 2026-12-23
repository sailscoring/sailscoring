/**
 * How long the app waits on the services it depends on before giving up on
 * them, and what every caller can tell from the error.
 *
 * A connection can stop answering without closing: the operating system then
 * takes many minutes to notice, and a request waiting on it ran to Vercel's
 * 300s limit with nothing logged. The database's own 60s limits (DEPLOY.md,
 * *Database timeouts*) can't help, since its answer never arrives, and Blob's
 * client waits 300s for a reply. These are the limits on our side.
 */

/** Next.js sets this while building the app's server code, so a script run
 *  with `tsx` doesn't have it. */
const inApp = Boolean(process.env.NEXT_RUNTIME);

/**
 * Seconds a query may take, waiting for a connection included. In the app,
 * far above what any request's query needs. A script gets longer than the
 * database's own 60s: deleting a workspace takes everything in it along in
 * one statement, and an operator is there to watch, so there it is only the
 * backstop for a connection that has stopped answering.
 */
export const DB_QUERY_SECONDS = inApp ? 15 : 75;

/** Seconds a transaction may wait for a connection of its own. Its queries
 *  then each have {@link DB_QUERY_SECONDS}. */
export const DB_QUEUE_SECONDS = inApp ? 10 : 75;

/**
 * Seconds one attempt at opening a connection may take. Shorter than a query's
 * limit: while an attempt is stuck, the client doesn't start another for the
 * next query, which would fail in its turn.
 */
export const DB_CONNECT_SECONDS = inApp ? 10 : 30;

/** One read, write or delete of a stored page, its whole body included. */
export const BLOB_LIMIT_MS = 10_000;

/** One purge of pages from the CDN. */
export const PURGE_LIMIT_MS = 5_000;

/** Something the app depends on didn't answer, or not in time. Trying the
 *  same request again shortly may work, so the APIs answer it with a 503. */
export class UnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'UnavailableError';
  }
}

/** The Postgres client's codes for a query or a connection it gave up on.
 *  Every query on a connection it closes fails with one of the last two. */
const GAVE_UP = new Set([
  'QUERY_TIMEOUT',
  'QUEUE_TIMEOUT',
  'CONNECT_TIMEOUT',
  'CONNECTION_CLOSED',
  'CONNECTION_DESTROYED',
]);

/** Whether an error, or anything that caused it, is a dependency not
 *  answering: Drizzle and Better Auth both wrap the client's error. */
export function isUnavailable(err: unknown): boolean {
  let e = err;
  for (let depth = 0; e instanceof Error && depth < 8; depth++) {
    if (e instanceof UnavailableError) return true;
    if (GAVE_UP.has((e as { code?: string }).code ?? '')) return true;
    e = e.cause;
  }
  return false;
}

/**
 * Run `fn`, failing with an {@link UnavailableError} once `ms` is up, whether
 * or not `fn` stops when its signal aborts.
 *
 * The signal aborts with an `AbortError`, and `AbortSignal.timeout` is not a
 * substitute: Blob's client takes its `TimeoutError` for a network failure and
 * goes on retrying, for minutes, with a signal that has already fired.
 */
export async function withTimeLimit<T>(
  ms: number,
  what: string,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new UnavailableError(`${what} took longer than ${ms / 1000}s`));
      controller.abort();
    }, ms);
  });
  try {
    return await Promise.race([fn(controller.signal), limit]);
  } finally {
    clearTimeout(timer);
  }
}
