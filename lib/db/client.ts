import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { DB_CONNECT_SECONDS, DB_QUERY_SECONDS, DB_QUEUE_SECONDS } from '../time-limits';
import * as schema from './schema';

export type SailScoringDb = PostgresJsDatabase<typeof schema>;

let cachedClient: Sql | null = null;
let cachedDb: SailScoringDb | null = null;

function ensureDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is required for server-side database access');
  }
  return url;
}

/**
 * A connection pool. A query that runs past its limit is cancelled, and if the
 * server doesn't answer the cancel within 5s (the client's default) the
 * connection is closed, so the next query gets a new one rather than waiting
 * on the same dead one. Whether a write on it took effect is then unknown.
 */
function connect(): Sql {
  return postgres(ensureDatabaseUrl(), {
    prepare: false,
    idle_timeout: 30,
    connect_timeout: DB_CONNECT_SECONDS,
    query_timeout: DB_QUERY_SECONDS,
    queue_timeout: DB_QUEUE_SECONDS,
  });
}

/**
 * Lazily-initialised Drizzle client. Defers connection setup until the
 * first call so `next build` and `next dev` don't require DATABASE_URL
 * during ADR-008 Phase 1 (where the server backend is wired but not yet
 * consumed by the UI).
 */
export function getDb(): SailScoringDb {
  if (!cachedDb) {
    cachedDb = drizzle(getDbClient(), { schema });
  }
  return cachedDb;
}

export function getDbClient(): Sql {
  if (!cachedClient) {
    cachedClient = connect();
  }
  return cachedClient;
}
