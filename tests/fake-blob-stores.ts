/**
 * Blob stores held in memory, for tests of what the app does with Vercel
 * Blob. Blob's own client runs unchanged: its HTTP requests, to its API and to
 * the stores' own hosts, are sent to a local server instead, which answers as
 * Vercel's documentation and our measurements of real stores say Blob does.
 * Nothing leaves the machine; a request to any other host fails.
 *
 * What it copies of Blob's behaviour:
 *  - a token opens one store, and a store is public or private for good;
 *  - a read of a public file, or an ordinary read of a private one, can be
 *    answered from a cache (`goStale`); a private read with `cache=0` can't.
 */
import { createHash } from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';

type Dispatch = (opts: { origin: string | URL; path: string }, handler: unknown) => boolean;
interface Undici {
  Agent: new () => { compose(wrap: (dispatch: Dispatch) => Dispatch): unknown };
  getGlobalDispatcher(): unknown;
  setGlobalDispatcher(dispatcher: unknown): void;
}
// The copy Blob's client itself uses.
const undici = createRequire(createRequire(import.meta.url).resolve('@vercel/blob'))('undici') as Undici;

interface File {
  body: Buffer;
  type: string;
  etag: string;
  uploadedAt: Date;
}

export class FakeStore {
  readonly files = new Map<string, File>();
  /** What the cache holds in place of the file: null for a remembered 404. */
  private readonly stale = new Map<string, File | null>();

  constructor(
    readonly id: string,
    readonly access: 'public' | 'private',
  ) {}

  get token(): string {
    return `vercel_blob_rw_${this.id}_notasecret`;
  }

  text(key: string): string | null {
    return this.files.get(key)?.body.toString() ?? null;
  }

  keys(prefix = ''): string[] {
    return [...this.files.keys()].filter((k) => k.startsWith(prefix)).sort();
  }

  put(key: string, body: string | Buffer, type = 'application/json; charset=utf-8'): File {
    const file = {
      body: Buffer.from(body),
      type,
      etag: `"${createHash('md5').update(body).digest('hex')}"`,
      uploadedAt: new Date(),
    };
    this.files.set(key, file);
    return file;
  }

  /** From now on the cache answers for `key` with what is there now, whatever
   *  is written, until {@link settle}. */
  goStale(key: string): void {
    this.stale.set(key, this.files.get(key) ?? null);
  }

  settle(): void {
    this.stale.clear();
  }

  read(key: string, pastCache: boolean): File | null {
    if (!pastCache && this.stale.has(key)) return this.stale.get(key)!;
    return this.files.get(key) ?? null;
  }
}

export interface FakeBlob {
  stores: FakeStore[];
  /** Every request, as `METHOD host/path`. */
  requests: string[];
  /** How many of the next writes to refuse as over the rate limit. */
  refuse: { writes: number; retryAfter: number };
  /** Called before each request is answered. */
  onRequest: ((request: string) => Promise<void> | void) | null;
  close(): Promise<void>;
}

const API = 'vercel.com/api/blob';

export async function startFakeBlob(...stores: FakeStore[]): Promise<FakeBlob> {
  const fake: FakeBlob = {
    stores,
    requests: [],
    refuse: { writes: 0, retryAfter: 0 },
    onRequest: null,
    async close() {
      undici.setGlobalDispatcher(before);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const url = new URL(`https:/${req.url}`);
      const request = `${req.method} ${url.host}${url.pathname}${url.search}`;
      fake.requests.push(request);
      await fake.onRequest?.(request);

      const json = (status: number, body: unknown, headers: http.OutgoingHttpHeaders = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(body));
      };
      const token = req.headers.authorization?.replace('Bearer ', '');
      const own = stores.find((s) => s.token === token);

      if (`${url.host}${url.pathname}`.startsWith(API)) {
        if (!own) return json(403, { error: { code: 'forbidden' } });
        const action = `${req.method} ${url.pathname.slice('/api/blob'.length).replace(/^\/$/, '')}`;
        if (action !== 'GET ' && fake.refuse.writes > 0) {
          fake.refuse.writes--;
          return json(429, { error: { code: 'rate_limited' } }, { 'retry-after': String(fake.refuse.retryAfter) });
        }
        const shown = (key: string) => {
          const at = `https://${own.id}.${own.access}.blob.vercel-storage.com/${key}`;
          const file = own.files.get(key)!;
          return {
            url: at,
            downloadUrl: `${at}?download=1`,
            pathname: key,
            size: file.body.length,
            uploadedAt: file.uploadedAt.toISOString(),
            etag: file.etag,
            contentType: file.type,
            contentDisposition: 'inline',
          };
        };
        if (action === 'PUT ') {
          if (req.headers['x-vercel-blob-access'] !== own.access) {
            return json(400, { error: { code: 'bad_request', message: 'wrong access for this store' } });
          }
          const key = url.searchParams.get('pathname')!;
          own.put(key, Buffer.concat(chunks), String(req.headers['x-content-type']));
          return json(200, shown(key));
        }
        if (action === 'POST /delete') {
          const { urls } = JSON.parse(Buffer.concat(chunks).toString()) as { urls: string[] };
          for (const u of urls) own.files.delete(u.replace(/^https:\/\/[^/]+\//, ''));
          return json(200, null);
        }
        if (action === 'GET ') {
          const limit = Number(url.searchParams.get('limit') ?? 1000);
          const from = Number(url.searchParams.get('cursor') ?? 0);
          const keys = own.keys(url.searchParams.get('prefix') ?? '');
          const hasMore = keys.length > from + limit;
          return json(200, {
            blobs: keys.slice(from, from + limit).map(shown),
            hasMore,
            ...(hasMore ? { cursor: String(from + limit) } : {}),
          });
        }
        return json(400, { error: { code: 'bad_request', message: `not faked: ${action}` } });
      }

      const store = stores.find((s) => url.host === `${s.id}.${s.access}.blob.vercel-storage.com`);
      if (!store) return json(502, { error: { message: `not faked: ${request}` } });
      if (store.access === 'private' && own !== store) return json(403, {});
      const pastCache = store.access === 'private' && url.searchParams.get('cache') === '0';
      const file = store.read(decodeURIComponent(url.pathname.slice(1)), pastCache);
      if (!file) return json(404, {});
      const headers = {
        etag: file.etag,
        'content-type': file.type,
        'last-modified': file.uploadedAt.toUTCString(),
      };
      if (req.headers['if-none-match'] === file.etag) {
        res.writeHead(304, headers);
        return res.end();
      }
      res.writeHead(200, headers);
      res.end(file.body);
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const here = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const before = undici.getGlobalDispatcher();
  undici.setGlobalDispatcher(
    new undici.Agent().compose(
      (dispatch) => (opts, handler) =>
        dispatch({ ...opts, origin: here, path: `/${new URL(opts.origin).host}${opts.path}` }, handler),
    ),
  );
  return fake;
}
