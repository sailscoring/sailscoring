// @vitest-environment node

/**
 * Every call to Blob says which store it is for. Blob's client otherwise looks
 * for a credential itself, and takes Vercel's own sign-in to whatever store
 * `BLOB_STORE_ID` names ahead of our token.
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import {
  deletePublishedHtml,
  deletePublishedObject,
  putPublishedHtml,
  putPublishedObject,
  readPublishedObject,
  readPublishedObjectIfChanged,
} from '@/lib/blob-storage';
import { deleteLogo, putLogo } from '@/lib/flag-locker-storage';
import { FakeStore, startFakeBlob, type FakeBlob } from './fake-blob-stores';

const ours = new FakeStore('ours', 'public');
const oursPrivate = new FakeStore('oursprivate', 'private');
let blob: FakeBlob;

beforeAll(async () => {
  blob = await startFakeBlob(ours, oursPrivate);
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', ours.token);
  vi.stubEnv('BLOB_PRIVATE_READ_WRITE_TOKEN', oursPrivate.token);
  vi.stubEnv('BLOB_STORE_ID', 'store_another');
  const claims = Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 3600 })).toString('base64url');
  vi.stubEnv('VERCEL_OIDC_TOKEN', `header.${claims}.signature`);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await blob.close();
});
beforeEach(() => {
  ours.files.clear();
  oursPrivate.files.clear();
});

it('uses the public store’s token for pages', async () => {
  const url = await putPublishedHtml('p/club/page.html', '<p>one</p>');
  expect(url).toBe('https://ours.public.blob.vercel-storage.com/p/club/page.html');
  await deletePublishedHtml(url);
  expect(ours.keys()).toEqual([]);
});

it('uses the private store’s token for the files only the app reads', async () => {
  await putPublishedObject('api/v1/id/standings.json', '{}');
  expect(oursPrivate.keys()).toEqual(['api/v1/id/standings.json']);
  expect(await readPublishedObject('api/v1/id/standings.json')).toBe('{}');
  expect(await readPublishedObjectIfChanged('api/v1/id/standings.json')).toMatchObject({ text: '{}' });
  await deletePublishedObject('api/v1/id/standings.json');
  expect(oursPrivate.keys()).toEqual([]);
});

it('uses our token for logos', async () => {
  const url = await putLogo('logo.png', Buffer.from('png'), 'image/png');
  expect(ours.keys()).toEqual(['logo.png']);
  await deleteLogo(url);
  expect(ours.keys()).toEqual([]);
});
