// @vitest-environment node

/**
 * The files the app overwrites in place and reads back are kept in a private
 * Blob store, and read past Blob's cache. The stores here are faked over HTTP
 * and go on answering cached reads with an old copy, as real ones do for a
 * minute or so; that a real private store never does is Vercel's guarantee,
 * not something these tests can show.
 */
import { spawnSync } from 'node:child_process';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  deletePublishedObject,
  putPublishedHtml,
  putPublishedObject,
  readPublishedObject,
  readPublishedObjectIfChanged,
} from '@/lib/blob-storage';
import { blobTokenProblem, privateBlobToken } from '@/lib/blob-tokens';
import { forgetHeldObjects, putJson, readContent, readCurrent, readFresh } from '@/lib/public-site/store';
import { FakeStore, startFakeBlob, type FakeBlob } from './fake-blob-stores';

const open = new FakeStore('openstore', 'public');
const closed = new FakeStore('closedstore', 'private');
let blob: FakeBlob;

beforeAll(async () => {
  blob = await startFakeBlob(open, closed);
});
afterAll(() => blob.close());
beforeEach(() => {
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', open.token);
  vi.stubEnv('BLOB_PRIVATE_READ_WRITE_TOKEN', closed.token);
  for (const store of blob.stores) {
    store.files.clear();
    store.settle();
  }
  blob.requests.length = 0;
  forgetHeldObjects();
});
afterEach(() => vi.unstubAllEnvs());

describe('which store a file goes in', () => {
  it('keeps pages in the public store and the rest in the private one', async () => {
    await putPublishedHtml('p/club/page.html', '<p>');
    await putPublishedObject('api/v1/id/standings.json', '{}');
    await putJson('site/v1/club/nav.json', '{}');
    expect(open.keys()).toEqual(['p/club/page.html']);
    expect(closed.keys()).toEqual(['api/v1/id/standings.json', 'site/v1/club/nav.json']);
  });
});

describe('reading a file that has changed', () => {
  const key = 'site/v1/club/nav.json';

  it('returns what was written last while the cache holds an old copy', async () => {
    await putPublishedObject(key, '"old"');
    closed.goStale(key);
    await putPublishedObject(key, '"new"');
    expect(await readPublishedObject(key)).toBe('"new"');
    expect(await readCurrent(key)).toBe('new');
  });

  it('is not told an old copy is unchanged', async () => {
    await putPublishedObject(key, '"old"');
    expect(await readFresh(key)).toMatchObject({ value: 'old' });
    closed.goStale(key);
    await putPublishedObject(key, '"new"');
    expect(await readFresh(key)).toMatchObject({ value: 'new' });
  });

  it('transfers a file it holds only when it has changed', async () => {
    await putPublishedObject(key, '"same"');
    const first = await readPublishedObjectIfChanged(key);
    if (!first || first.unchanged) throw new Error('expected the file');
    expect(await readPublishedObjectIfChanged(key, first.etag)).toEqual({ unchanged: true });
  });

  it('finds a deleted file gone, and a new one there', async () => {
    closed.goStale(key);
    await putPublishedObject(key, '"new"');
    expect(await readPublishedObject(key)).toBe('"new"');
    closed.goStale(key);
    await deletePublishedObject(key);
    expect(await readPublishedObject(key)).toBeNull();
    expect(await readFresh(key)).toBeNull();
  });

  it('lets the cache answer only for a file that never changes', async () => {
    await putPublishedObject('site/v1/club/listing.abc.json', '[]');
    await readContent('site/v1/club/listing.abc.json');
    await readCurrent('site/v1/club/listing.abc.json');
    expect(blob.requests.filter((r) => r.startsWith('GET'))).toEqual([
      'GET closedstore.private.blob.vercel-storage.com/site/v1/club/listing.abc.json',
      'GET closedstore.private.blob.vercel-storage.com/site/v1/club/listing.abc.json?cache=0',
    ]);
  });
});

describe('a store without its token', () => {
  it('refuses to read, write or delete, naming the variable', async () => {
    vi.stubEnv('BLOB_PRIVATE_READ_WRITE_TOKEN', '');
    for (const call of [
      () => putPublishedObject('k', '{}'),
      () => readPublishedObject('k'),
      () => readPublishedObjectIfChanged('k'),
      () => deletePublishedObject('k'),
    ]) {
      await expect(call()).rejects.toThrow('BLOB_PRIVATE_READ_WRITE_TOKEN is not');
    }
    expect(blob.requests).toEqual([]);
  });

  it('refuses one store’s token for both', () => {
    vi.stubEnv('BLOB_PRIVATE_READ_WRITE_TOKEN', open.token);
    expect(() => privateBlobToken()).toThrow('are the same');
  });

  it('uses Postgres when there is no public store, whatever the other says', () => {
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', '');
    expect(privateBlobToken()).toBeNull();
    vi.stubEnv('BLOB_PRIVATE_READ_WRITE_TOKEN', '');
    expect(privateBlobToken()).toBeNull();
    expect(blobTokenProblem()).toBeNull();
  });

  it('fails the production build, and no other', () => {
    const build = (publicToken: string, privateToken: string) =>
      spawnSync('node_modules/.bin/tsx', ['scripts/check-blob-tokens.ts'], {
        encoding: 'utf8',
        env: {
          ...process.env,
          BLOB_READ_WRITE_TOKEN: publicToken,
          BLOB_PRIVATE_READ_WRITE_TOKEN: privateToken,
        },
      });
    const production = build(open.token, '');
    expect(production.status).toBe(1);
    expect(production.stderr).toContain('BLOB_PRIVATE_READ_WRITE_TOKEN is not');
    expect(production.stderr).not.toContain('notasecret');
    expect(build(open.token, closed.token).status).toBe(0);
    expect(build('', '').status).toBe(0);
  });
});
