/**
 * ADR-009 M3 — the CLI's `/api/v1` client. A thin typed wrapper over `fetch`
 * that presents the Bearer token and the workspace header. `fetch` is
 * injectable so tests can route calls at the real route handler without a
 * network.
 */

import { readConfig, writeConfig, type OAuthSession } from './config';

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{
  status: number;
  text: () => Promise<string>;
  /** Read for a stored file's ETag; absent from callers that need none. */
  headers?: { get(name: string): string | null };
}>;

export interface ClientOptions {
  baseUrl: string;
  token: string;
  /** Default workspace (slug or id) sent as `x-sailscoring-workspace`. */
  workspace?: string;
  fetch?: FetchLike;
  /** A device sign-in's refresh details (ADR-016): when the access token is
   *  refused, it's renewed once and the call retried. */
  oauth?: OAuthSession;
  /** Where a renewed sign-in goes; by default, the stored config. */
  onRenew?: (token: string, oauth: OAuthSession) => void;
}

/** A non-2xx response from the API, carrying the parsed error envelope. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: unknown,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export class SailscoringClient {
  private readonly baseUrl: string;
  private token: string;
  private readonly workspace?: string;
  private readonly doFetch: FetchLike;
  private oauth?: OAuthSession;
  private readonly onRenew: (token: string, oauth: OAuthSession) => void;

  constructor(opts: ClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.token = opts.token;
    this.workspace = opts.workspace;
    this.doFetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.oauth = opts.oauth;
    this.onRenew =
      opts.onRenew ?? ((token, oauth) => writeConfig({ ...readConfig(), baseUrl: this.baseUrl, token, oauth }));
  }

  /** Renew a device sign-in's access token with its refresh token. */
  private async renew(): Promise<boolean> {
    if (!this.oauth) return false;
    const res = await this.doFetch(`${this.baseUrl}/api/auth/oauth2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: this.oauth.refreshToken,
        client_id: this.oauth.clientId,
      }).toString(),
    });
    const body = safeJson(await res.text()) as { access_token?: string; refresh_token?: string } | undefined;
    if (res.status !== 200 || !body?.access_token) return false;
    this.token = body.access_token;
    this.oauth = { ...this.oauth, refreshToken: body.refresh_token ?? this.oauth.refreshToken };
    this.onRenew(this.token, this.oauth);
    return true;
  }

  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.token}`,
    };
    if (this.workspace) headers['x-sailscoring-workspace'] = this.workspace;
    return headers;
  }

  private async request(
    method: string,
    path: string,
    opts?: { body?: unknown; idempotencyKey?: string },
    renewed = false,
  ): Promise<unknown> {
    const headers = this.authHeaders();
    if (opts?.body !== undefined) headers['content-type'] = 'application/json';
    if (opts?.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;

    const res = await this.doFetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      ...(opts?.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
    const raw = await res.text();
    const parsed = raw ? safeJson(raw) : undefined;
    // An access token lasts an hour; a refused one is renewed once.
    if (res.status === 401 && !renewed && (await this.renew())) {
      return this.request(method, path, opts, true);
    }
    if (res.status < 200 || res.status >= 300) {
      if (res.status === 401 && this.oauth) {
        throw new ApiError(401, parsed, 'signed out — run `sailscoring auth login` again');
      }
      throw new ApiError(res.status, parsed, errorMessage(res.status, parsed));
    }
    return parsed;
  }

  /** Cheap authenticated read used to validate a token at login. */
  async verify(): Promise<void> {
    await this.request('GET', '/api/v1/series');
  }

  /** Import one `.sailscoring` file's text; returns the new series id. */
  async importSeries(
    content: string,
    opts: { idempotencyKey: string },
  ): Promise<{ id: string }> {
    const result = (await this.request('POST', '/api/v1/series/import', {
      body: { content },
      idempotencyKey: opts.idempotencyKey,
    })) as { id: string };
    return result;
  }

  /**
   * Upsert a `.sailscoring` file at the id the file itself carries. Unlike
   * `importSeries`, a re-run updates that series rather than adding another —
   * for generators whose ids are derived from stable keys.
   */
  async putSeriesFile(
    seriesId: string,
    content: string,
    opts: { idempotencyKey: string },
  ): Promise<{ id: string; created: boolean }> {
    return (await this.request('PUT', `/api/v1/series/${seriesId}/file`, {
      body: { content },
      idempotencyKey: opts.idempotencyKey,
    })) as { id: string; created: boolean };
  }

  /**
   * Publish a series' current standings. `input.slug` co-publishes into a
   * shared namespace; `input.join` confirms joining a slug that already holds
   * other series. Returns the slug and per-fleet public URLs.
   */
  async publishSeries(
    seriesId: string,
    input: PublishRequest,
  ): Promise<PublishResponse> {
    return (await this.request('POST', `/api/v1/series/${seriesId}/publish`, {
      body: input,
    })) as PublishResponse;
  }

  /** Remove a series' published pages. A series with no publication is a no-op. */
  async unpublishSeries(seriesId: string): Promise<void> {
    await this.request('DELETE', `/api/v1/series/${seriesId}/publish`);
  }

  /** Workspace categories (series-list organisation). */
  async listCategories(): Promise<{ items: Category[] }> {
    return (await this.request('GET', '/api/v1/categories')) as { items: Category[] };
  }

  /** Create a category; returns it. */
  async createCategory(name: string): Promise<Category> {
    return (await this.request('POST', '/api/v1/categories', { body: { name } })) as Category;
  }

  /** Move a series into a category (or `null` for uncategorised). Blocked on an
   *  archived series — categorise before you archive. */
  async setSeriesCategory(seriesId: string, categoryId: string | null): Promise<void> {
    await this.request('POST', `/api/v1/series/${seriesId}/category`, {
      body: { categoryId },
    });
  }

  /** The workspace's cross-series competitor identities (#212). Requires
   *  the workspace to have the competitor-reconcile feature. */
  async listIdentities(): Promise<{ items: IdentityListItem[] }> {
    return (await this.request(
      'GET',
      '/api/v1/competitor-identities',
    )) as { items: IdentityListItem[] };
  }

  /** Upsert one as-published series from its ingest document (ADR-010).
   *  `convert` replaces an existing full-fidelity series (the migration
   *  path); `force` re-applies an unchanged document; `deferRefresh` leaves
   *  the public site to {@link refreshArchive}. */
  async putArchiveSeries(
    seriesId: string,
    doc: unknown,
    opts: { convert?: boolean; force?: boolean; deferRefresh?: boolean } = {},
  ): Promise<ArchiveIngestResponse> {
    const params = new URLSearchParams();
    if (opts.convert) params.set('convert', '1');
    if (opts.force) params.set('force', '1');
    if (opts.deferRefresh) params.set('refresh', '0');
    const qs = params.size > 0 ? `?${params.toString()}` : '';
    return (await this.request(
      'PUT',
      `/api/v1/archive/series/${seriesId}${qs}`,
      { body: doc },
    )) as ArchiveIngestResponse;
  }

  /** Remove an as-published series (publication and all). */
  async deleteArchiveSeries(seriesId: string): Promise<void> {
    await this.request('DELETE', `/api/v1/archive/series/${seriesId}`);
  }

  /** Delete a series and every child row (the schema cascades). */
  async deleteSeries(seriesId: string): Promise<void> {
    await this.request('DELETE', `/api/v1/series/${seriesId}`);
  }

  /** Apply the archive repo's identity manifest + the scoped auto-pass. */
  async applyArchiveIdentities(
    manifest: unknown,
    opts: { deferRefresh?: boolean } = {},
  ): Promise<ArchiveIdentitiesResponse> {
    const q = opts.deferRefresh ? '?refresh=0' : '';
    return (await this.request('POST', `/api/v1/archive/identities${q}`, {
      body: manifest,
    })) as ArchiveIdentitiesResponse;
  }

  /** Bring the workspace's public site up to date after archive writes
   *  made with `deferRefresh`. */
  async refreshArchive(): Promise<void> {
    await this.request('POST', '/api/v1/archive/refresh');
  }

  /** Archive or unarchive a series. */
  async setSeriesArchived(seriesId: string, archived: boolean): Promise<void> {
    await this.request('POST', `/api/v1/series/${seriesId}/archive`, {
      body: { archived },
    });
  }

  /** Rewrite the workspace's series `displayOrder` to match `orderedIds`. Ids
   *  not listed keep their current order, so pass the full set for a clean
   *  total order. Drives the series-list order and the shared-slug published
   *  index order. */
  async reorderSeries(orderedIds: string[]): Promise<void> {
    await this.request('POST', '/api/v1/series/reorder', {
      body: { orderedIds },
    });
  }

  // ── Reads (ADR-009 M4). Returned shapes are passed straight to output, so
  //    they stay `unknown` here; the generated TS SDK (M6) will type them. ──

  /** The caller's identity + active workspace (role, features). */
  whoami(): Promise<unknown> {
    return this.request('GET', '/api/v1/workspace');
  }

  listSeries(): Promise<unknown> {
    return this.request('GET', '/api/v1/series');
  }

  getSeries(seriesId: string): Promise<unknown> {
    return this.request('GET', `/api/v1/series/${seriesId}`);
  }

  listFleets(seriesId: string): Promise<unknown> {
    return this.request('GET', `/api/v1/series/${seriesId}/fleets`);
  }

  listCompetitors(seriesId: string): Promise<unknown> {
    return this.request('GET', `/api/v1/series/${seriesId}/competitors`);
  }

  listRaces(seriesId: string): Promise<unknown> {
    return this.request('GET', `/api/v1/series/${seriesId}/races`);
  }

  listSubSeries(seriesId: string): Promise<unknown> {
    return this.request('GET', `/api/v1/series/${seriesId}/sub-series`);
  }

  /** Computed standings (the public-export JSON). */
  getStandings(seriesId: string): Promise<unknown> {
    return this.request('GET', `/api/v1/series/${seriesId}/standings`);
  }

  /** This series' publication status (slug + live fleet URLs), if any. */
  getPublication(seriesId: string): Promise<unknown> {
    return this.request('GET', `/api/v1/series/${seriesId}/publish`);
  }

  listPublished(): Promise<unknown> {
    return this.request('GET', '/api/v1/published');
  }

  /** Every publication with its stored pages and data file. */
  listPublishedFiles(): Promise<unknown> {
    return this.request('GET', '/api/v1/published/files');
  }

  /** One stored file of a publication, by the `url` the listing gives it,
   *  with the publication's content hash it was served at. */
  async fetchPublishedFile(
    url: string,
    renewed = false,
  ): Promise<{ body: string; etag: string | null }> {
    const res = await this.doFetch(`${this.baseUrl}${url}`, {
      method: 'GET',
      headers: this.authHeaders(),
    });
    if (res.status === 401 && !renewed && (await this.renew())) {
      return this.fetchPublishedFile(url, true);
    }
    const body = await res.text();
    if (res.status !== 200) {
      const parsed = body ? safeJson(body) : undefined;
      throw new ApiError(res.status, parsed, errorMessage(res.status, parsed));
    }
    return { body, etag: res.headers?.get('etag') ?? null };
  }

  listActivity(seriesId?: string): Promise<unknown> {
    const q = seriesId ? `?seriesId=${encodeURIComponent(seriesId)}` : '';
    return this.request('GET', `/api/v1/activity${q}`);
  }

  /** Upsert one as-published season ranking (#309). Archivist credential. */
  async putArchiveRanking(
    rankingId: string,
    doc: unknown,
    opts: { force?: boolean; deferRefresh?: boolean } = {},
  ): Promise<{
    rankingId: string;
    unchanged: boolean;
    linkedRows: number;
    rankedCount: number;
  }> {
    const params = new URLSearchParams();
    if (opts.force) params.set('force', '1');
    if (opts.deferRefresh) params.set('refresh', '0');
    const q = params.size > 0 ? `?${params.toString()}` : '';
    return (await this.request(
      'PUT',
      `/api/v1/archive/rankings/${rankingId}${q}`,
      { body: doc },
    )) as {
      rankingId: string;
      unchanged: boolean;
      linkedRows: number;
      rankedCount: number;
    };
  }

  async deleteArchiveRanking(rankingId: string): Promise<void> {
    await this.request('DELETE', `/api/v1/archive/rankings/${rankingId}`);
  }

  /** Workspace cross-series rankings (#209). Requires the rankings feature. */
  async listRankings(): Promise<{ items: RankingItem[] }> {
    return (await this.request('GET', '/api/v1/rankings')) as {
      items: RankingItem[];
    };
  }

  async getRanking(id: string): Promise<RankingItem> {
    return (await this.request(
      'GET',
      `/api/v1/rankings/${id}`,
    )) as RankingItem;
  }

  async createRanking(name: string): Promise<RankingItem> {
    return (await this.request('POST', '/api/v1/rankings', {
      body: { name },
    })) as RankingItem;
  }

  /** Full update — name, config, public toggle, and (while private) slug. */
  async putRanking(
    id: string,
    body: {
      name: string;
      config: unknown;
      published: boolean;
      slug?: string;
    },
  ): Promise<RankingItem> {
    return (await this.request('PUT', `/api/v1/rankings/${id}`, {
      body,
    })) as RankingItem;
  }

  /** The computed ladder (every config series counts, published or not). */
  rankingStandings(id: string): Promise<unknown> {
    return this.request('GET', `/api/v1/rankings/${id}/standings`);
  }
}

export interface Category {
  id: string;
  name: string;
}

/** A ranking as the CLI consumes it; `config` (buckets, filters,
 *  adjustments) flows through untouched. */
export interface RankingItem {
  id: string;
  name: string;
  slug: string | null;
  config: unknown;
  published: boolean;
  createdAt: string;
}

/** The identity list's row shape as the CLI consumes it (a subset of the
 *  server's IdentityWithArc; extra fields flow through untouched in --json). */
export interface IdentityListItem {
  id: string;
  slug: string | null;
  label: string;
  club: string | null;
  managedBy: string;
  firstYear: number | null;
  lastYear: number | null;
  entries: Array<{ seriesId: string; seriesName: string; sailNumber: string }>;
}

export interface ArchiveIngestResponse {
  seriesId: string;
  unchanged: boolean;
  published: {
    slug: string;
    pages: Array<{ fleetName: string; subPath: string }>;
  } | null;
}

export interface ArchiveIdentitiesResponse {
  manifest: {
    identitiesWritten: number;
    competitorsLinked: number;
    unresolvedMembers: number;
    duplicateSlugs: string[];
  };
  autoPass: {
    identitiesCreated: number;
    competitorsLinked: number;
    conflictsSkipped: number;
  };
  slugsBackfilled: number;
  orphansRemoved: number;
}

export interface PublishRequest {
  slug?: string;
  join?: boolean;
  fleets?: string[];
  subPaths?: Record<string, string>;
  defaultSubPath?: string;
}

export interface PublishResponse {
  slug: string;
  pages: { fleetName: string; subSeriesName?: string; url: string }[];
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function errorMessage(status: number, body: unknown): string {
  if (status === 401) return 'unauthenticated — check the token (sailscoring auth login)';
  if (status === 403) {
    // The server distinguishes the two ways a 403 happens — a token outside the
    // workspace, and one inside it that lacks the permission
    // (`permission-denied:<permission>`) — so pass its answer through. A fixed
    // "not a member" for both sends you auditing workspace membership when the
    // token is a member and simply isn't allowed to make that call.
    const reason =
      body && typeof body === 'object' && 'reason' in body
        ? String((body as { reason: unknown }).reason)
        : '';
    if (reason.startsWith('permission-denied:')) {
      const permission = reason.slice('permission-denied:'.length);
      return `forbidden — the token's role lacks the \`${permission}\` permission`;
    }
    return reason
      ? `forbidden — ${reason}`
      : 'forbidden — the token is not a member of that workspace';
  }
  if (body && typeof body === 'object' && 'message' in body) {
    return `request failed (${status}): ${String((body as { message: unknown }).message)}`;
  }
  if (body && typeof body === 'object' && 'error' in body) {
    return `request failed (${status}): ${String((body as { error: unknown }).error)}`;
  }
  return `request failed (${status})`;
}
