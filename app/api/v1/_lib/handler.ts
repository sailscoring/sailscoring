import 'server-only';
import type { NextRequest } from 'next/server';
import { withPublicSiteRefresh } from '@/lib/public-site/refresh';
import { APIError } from 'better-auth/api';
import { ZodError } from 'zod';

import {
  ForbiddenError,
  GrantRateLimitedError,
  UnauthenticatedError,
  requirePermission,
  requireWorkspace,
  type Permission,
  type WorkspaceContext,
} from '@/lib/auth/require-workspace';
import { ConflictError } from '@/lib/repository';
import { RefusedSettingError } from '@/lib/refused-setting-error';
import { isUnavailable } from '@/lib/time-limits';

import {
  lookupIdempotency,
  readIdempotencyKey,
  storeIdempotency,
} from './idempotency';

export { ConflictError };

/**
 * Common wrapper for `/api/v1` route handlers.
 *
 * - Resolves the active workspace via `requireWorkspace`. The repository
 *   layer is the second line of tenancy enforcement (CVE-2025-29927 made
 *   middleware-only auth a known failure mode).
 * - Awaits Next.js 16's Promise-shaped `params` once at the top so route
 *   logic stays sync about its inputs.
 * - Maps thrown errors to canonical HTTP responses: 401 unauthenticated,
 *   403 forbidden, 404 not-found, 409 conflict, 400 invalid (Zod issues, or
 *   a stored series the upgrader refused), 503 a dependency that didn't answer.
 * - A handler that returns `undefined` becomes a 204 No Content; any other
 *   value becomes a JSON 200.
 */

export class NotFoundError extends Error {
  constructor(public readonly resource?: string) {
    super(resource ? `not-found: ${resource}` : 'not-found');
    this.name = 'NotFoundError';
  }
}

export class BadRequestError extends Error {
  constructor(message: string, public readonly issues?: unknown) {
    super(message);
    this.name = 'BadRequestError';
  }
}

/**
 * Thrown when a well-formed write would undo something already there that
 * the caller hasn't said it means to replace: a start's legs, say. Mapped to
 * 409 with the message, which says what to send instead. Distinct from
 * `ConflictError`, the optimistic-concurrency conflict, whose 409 carries the
 * winning write's version for the app's row-conflict dialog.
 */
export class WouldReplaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WouldReplaceError';
  }
}

/**
 * Thrown when a read of a third-party source fails for a reason the user
 * should hear in full: the source refused, is down, or answered with
 * something else. Mapped to 502 with the message intact — it's a sentence
 * written for the scorer, not a stack trace.
 */
export class UpstreamError extends Error {
  constructor(message: string, public readonly source: string) {
    super(message);
    this.name = 'UpstreamError';
  }
}

/**
 * Thrown when the caller asks for something deliberately throttled in the
 * app — today, forcing a handicap source to refetch (#594). Distinct from
 * Better Auth's own limiter below, which guards the door rather than a
 * particular action, and carries the wait in seconds so the UI can say how
 * long rather than only that it refused.
 */
export class RateLimitedError extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super('rate-limited');
    this.name = 'RateLimitedError';
  }
}

/**
 * Thrown when a write targets a read-only series: archived (#154), an
 * as-published archive (ADR-010), or one whose results have been marked
 * final. Mapped to 423 Locked — deliberately *not* 409, so it doesn't collide
 * with the optimistic-concurrency conflict path the client routes into its
 * row-conflict dialog. Editing requires unarchiving / reopening first (or
 * copying to another workspace).
 */
export class ArchivedError extends Error {
  constructor(
    public readonly reason:
      | 'series-archived'
      | 'series-as-published'
      | 'series-final' = 'series-archived',
  ) {
    super(reason);
    this.name = 'ArchivedError';
  }
}

export interface HandlerCtx<P> {
  workspace: WorkspaceContext;
  params: P;
}

export type RouteHandler<P, R> = (
  req: NextRequest,
  ctx: HandlerCtx<P>,
) => Promise<R>;

export type RouteEntrypoint<P> = (
  req: NextRequest,
  raw: { params: Promise<P> },
) => Promise<Response>;

export interface RouteOptions {
  /**
   * The workspace permission this route demands. When omitted, GET requires
   * `read` and every other method requires `manage-series` — the strictest
   * common write level, so a write route that forgets to declare itself
   * fails closed against the narrower roles rather than silently allowing
   * them. Race-day routes declare `score`; workspace-configuration routes
   * declare `manage-workspace`; user-scoped writes any member may make
   * (feedback, org requests) declare `read` explicitly.
   */
  requires?: Permission;
}

export function workspaceRoute<P, R>(
  handler: RouteHandler<P, R>,
  options?: RouteOptions,
): RouteEntrypoint<P> {
  return async (req, raw) => {
    try {
      const workspace = await requireWorkspace();
      requirePermission(
        workspace,
        options?.requires ?? (req.method === 'GET' ? 'read' : 'manage-series'),
      );
      const params = await raw.params;

      // Idempotency-Key replay (write methods only). The header is
      // ignored on GET because reads are naturally idempotent.
      const idemKey =
        req.method !== 'GET' ? readIdempotencyKey(req) : null;
      if (idemKey) {
        const hit = await lookupIdempotency(workspace.workspaceId, idemKey);
        if (hit) return jsonResponse(hit.status, hit.body);
      }

      // Every write the handler makes that changes the public site is
      // refreshed once, when it is done (see `withPublicSiteRefresh`).
      const result = await withPublicSiteRefresh(() => handler(req, { workspace, params }));
      // A handler that serves something other than JSON — a stored file —
      // builds its own response. Reads only: a write's reply is what an
      // Idempotency-Key replays, and that is stored as JSON.
      if (result instanceof Response && !idemKey) return result;
      const status = result === undefined || result === null ? 204 : 200;
      const body = status === 204 ? null : result;
      if (idemKey) {
        await storeIdempotency(workspace.workspaceId, idemKey, status, body);
      }
      return jsonResponse(status, body);
    } catch (err) {
      const res = errorToResponse(err);
      res.headers.set('cache-control', NO_STORE);
      return res;
    }
  };
}

/**
 * Every response here is workspace data read under one session's credentials,
 * and mutable — a series list is stale the moment the next series lands. The
 * responses carried no cache directive at all, leaving reuse to whatever
 * heuristic a browser or intermediary applies.
 */
const NO_STORE = 'no-store';

function jsonResponse(status: number, body: unknown): Response {
  if (status === 204 || body === null) {
    return new Response(null, { status, headers: { 'cache-control': NO_STORE } });
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': NO_STORE },
  });
}

export function errorToResponse(err: unknown): Response {
  if (err instanceof UnauthenticatedError) {
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  }
  if (err instanceof ForbiddenError) {
    return Response.json({ error: 'forbidden', reason: err.reason }, { status: 403 });
  }
  if (err instanceof NotFoundError) {
    return Response.json({ error: 'not-found', resource: err.resource }, { status: 404 });
  }
  if (err instanceof ConflictError) {
    return Response.json({ error: 'conflict', detail: err.detail }, { status: 409 });
  }
  if (err instanceof WouldReplaceError) {
    return Response.json({ error: 'conflict', message: err.message }, { status: 409 });
  }
  if (err instanceof ArchivedError) {
    return Response.json({ error: 'archived', reason: err.reason }, { status: 423 });
  }
  if (err instanceof BadRequestError) {
    return Response.json({ error: 'invalid', issues: err.issues, message: err.message }, { status: 400 });
  }
  // A stored series the upgrader refused, from whichever entry point read it:
  // retrying won't help, and the message names the setting for the scorer.
  if (err instanceof RefusedSettingError) {
    return Response.json({ error: 'invalid', message: err.message }, { status: 400 });
  }
  if (err instanceof UpstreamError) {
    return Response.json({ error: 'upstream', source: err.source, message: err.message }, { status: 502 });
  }
  if (err instanceof ZodError) {
    return Response.json({ error: 'invalid', issues: err.issues }, { status: 400 });
  }
  if (err instanceof RateLimitedError || err instanceof GrantRateLimitedError) {
    return Response.json(
      { error: 'rate-limited', retryAfter: err.retryAfterSeconds },
      { status: 429, headers: { 'retry-after': String(err.retryAfterSeconds) } },
    );
  }
  // Better Auth throws an APIError when a request trips a rate limit (notably
  // the api-key plugin's per-key cap, reached during a Bearer-token request).
  // Surface it as a real 429 with Retry-After rather than letting it fall
  // through to the catch-all 500 — a masked 500 here once made a bulk CLI
  // import look like a server outage.
  if (err instanceof APIError && (err.status === 'TOO_MANY_REQUESTS' || err.statusCode === 429)) {
    const tryAgainIn = (err.body as { details?: { tryAgainIn?: unknown } } | undefined)
      ?.details?.tryAgainIn;
    const retryAfter =
      typeof tryAgainIn === 'number' && tryAgainIn > 0
        ? Math.ceil(tryAgainIn / 1000)
        : undefined;
    return Response.json(
      { error: 'rate-limited', retryAfter },
      {
        status: 429,
        headers: retryAfter ? { 'retry-after': String(retryAfter) } : undefined,
      },
    );
  }
  // The database, or something else the request needed, didn't answer in
  // time. A 503 rather than a 500 says that trying again may work, which the
  // CLI does by itself.
  if (isUnavailable(err)) {
    console.error('route gave up waiting:', err);
    return Response.json(
      { error: 'unavailable', message: 'The server didn’t answer in time. Try again in a moment.' },
      { status: 503, headers: { 'retry-after': '5' } },
    );
  }
  console.error('unhandled route error:', err);
  return Response.json({ error: 'internal' }, { status: 500 });
}

/**
 * Read `If-Match` from the request and parse it as the optimistic-concurrency
 * `expectedVersion`. Returns `undefined` when the header is absent (no CAS
 * check requested). Returns `undefined` for malformed values rather than
 * throwing — a missing CAS is identical to an unconditional save, and the
 * UI is the only legitimate caller.
 */
export function parseIfMatch(req: NextRequest): number | undefined {
  const raw = req.headers.get('if-match');
  if (!raw) return undefined;
  // Strip quotes (RFC 7232 strong ETag form) — clients commonly send a
  // bare integer, but a quoted form must round-trip cleanly.
  const trimmed = raw.replace(/^"|"$/g, '').trim();
  const n = Number(trimmed);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** Parse a JSON body and validate with the given Zod schema; throws BadRequestError. */
export async function readJson<T>(req: NextRequest, schema: { parse: (v: unknown) => T }): Promise<T> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new BadRequestError('invalid json body');
  }
  try {
    return schema.parse(body);
  } catch (err) {
    if (err instanceof ZodError) {
      throw new BadRequestError('schema validation failed', err.issues);
    }
    throw err;
  }
}
