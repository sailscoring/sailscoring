// @vitest-environment node

/**
 * Calls to Blob that never get an answer end at the limit, through Blob's own
 * client and against a real server. Only writes and deletes: the client takes
 * its API's address from the environment, but not that of the store it reads
 * from. Reads go through the same `withTimeLimit`, whose tests below cover a
 * body that stops half way.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { deletePublishedObject, putPublishedHtml, readPublishedHtml } from '@/lib/blob-storage';
import { isUnavailable, UnavailableError, withTimeLimit } from '@/lib/time-limits';

vi.mock('@/lib/time-limits', async (original) => ({
  ...(await original<typeof import('@/lib/time-limits')>()),
  BLOB_LIMIT_MS: 300,
}));

describe('a Blob store that stops answering', () => {
  let server!: http.Server;
  let origin!: string;
  let requests = 0;
  let answer: 'nothing' | 'half a body' | 'a server error' = 'nothing';

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      requests++;
      req.resume();
      if (answer === 'half a body') {
        res.writeHead(200, { 'content-length': '100' });
        res.write('half');
      } else if (answer === 'a server error') {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end('{}');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    vi.stubEnv('VERCEL_BLOB_API_URL', origin);
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', 'vercel_blob_rw_teststore_notasecret');
    vi.stubEnv('BLOB_PRIVATE_READ_WRITE_TOKEN', 'vercel_blob_rw_privatestore_notasecret');
  });

  beforeEach(() => {
    requests = 0;
    answer = 'nothing';
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  async function failure(call: Promise<unknown>): Promise<unknown> {
    const startedAt = Date.now();
    const err = await call.then(() => null, (e: unknown) => e);
    expect(Date.now() - startedAt).toBeLessThan(2_000);
    return err;
  }

  it('fails a write, and does not send it again', async () => {
    const err = await failure(putPublishedHtml('p/club/page.html', '<p>'));
    expect(isUnavailable(err)).toBe(true);
    expect((err as Error).message).toContain('p/club/page.html');
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(requests).toBe(1);
  });

  it('fails a delete', async () => {
    expect(isUnavailable(await failure(deletePublishedObject('api/v1/id/standings.json')))).toBe(true);
  });

  it('ends the client’s own retries of an error, even between two of them', async () => {
    answer = 'a server error';
    expect(isUnavailable(await failure(putPublishedHtml('p/club/page.html', '<p>')))).toBe(true);
    const sent = requests;
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(requests).toBe(sent);
  });

  it('fails a read whose body stops half way', async () => {
    answer = 'half a body';
    expect(isUnavailable(await failure(readPublishedHtml(`${origin}/page.html`)))).toBe(true);
  });
});

describe('withTimeLimit', () => {
  it('passes on what the call returns or throws in time', async () => {
    await expect(withTimeLimit(1_000, 'it', async () => 'done')).resolves.toBe('done');
    const boom = new Error('boom');
    await expect(withTimeLimit(1_000, 'it', () => Promise.reject(boom))).rejects.toBe(boom);
  });

  it('gives up on a call that ignores its signal', async () => {
    let signal!: AbortSignal;
    const call = withTimeLimit(20, 'purging', (s) => {
      signal = s;
      return new Promise(() => {});
    });
    await expect(call).rejects.toThrow(UnavailableError);
    expect(signal.reason).toMatchObject({ name: 'AbortError' });
  });
});
