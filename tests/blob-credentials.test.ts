// @vitest-environment node

/**
 * Every call to Blob names the store it is for. Blob's client otherwise looks
 * for a credential itself, and takes Vercel's own sign-in to whatever store
 * `BLOB_STORE_ID` names ahead of our token.
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import {
  deletePublishedHtml,
  deletePublishedObject,
  putPublishedHtml,
  readPublishedObject,
  readPublishedObjectIfChanged,
} from '@/lib/blob-storage';
import { deleteLogo, putLogo } from '@/lib/flag-locker-storage';
import { FakeStore, startFakeBlob, type FakeBlob } from './fake-blob-stores';

const ours = new FakeStore('ours', 'public');
let blob: FakeBlob;

beforeAll(async () => {
  blob = await startFakeBlob(ours);
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', ours.token);
  vi.stubEnv('BLOB_STORE_ID', 'store_another');
  const claims = Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 3600 })).toString('base64url');
  vi.stubEnv('VERCEL_OIDC_TOKEN', `header.${claims}.signature`);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await blob.close();
});
beforeEach(() => ours.files.clear());

it('uses our token for pages and data', async () => {
  const url = await putPublishedHtml('p/club/page.html', '<p>one</p>');
  expect(url).toBe('https://ours.public.blob.vercel-storage.com/p/club/page.html');
  expect(await readPublishedObject('p/club/page.html')).toBe('<p>one</p>');
  expect(await readPublishedObjectIfChanged('p/club/page.html')).toMatchObject({ text: '<p>one</p>' });
  await deletePublishedHtml(url);
  expect(ours.keys()).toEqual([]);

  await putPublishedHtml('data.json', '{}');
  await deletePublishedObject('data.json');
  expect(ours.keys()).toEqual([]);
});

it('uses our token for logos', async () => {
  const url = await putLogo('logo.png', Buffer.from('png'), 'image/png');
  expect(ours.keys()).toEqual(['logo.png']);
  await deleteLogo(url);
  expect(ours.keys()).toEqual([]);
});
