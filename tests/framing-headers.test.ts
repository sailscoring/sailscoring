import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';

/** The framing headers `next.config.ts` puts on a path. */
async function framing(path: string) {
  const { default: nextConfig } = await import('../next.config');
  const res = await unstable_getResponseFromNextConfig({
    url: `https://app.example${path}`,
    nextConfig,
  });
  return {
    csp: res.headers.get('content-security-policy'),
    xfo: res.headers.get('x-frame-options'),
  };
}

describe('who may show a page in a frame', () => {
  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example'));
  afterEach(() => vi.unstubAllEnvs());

  it('is anyone, for published results', async () => {
    for (const path of ['/p', '/p/hyc', '/p/hyc/2026/league/class-1', '/p/hyc/-/open-events', '/p/index.json']) {
      expect(await framing(path), path).toEqual({ csp: 'frame-ancestors *', xfo: null });
    }
  });

  it('is nobody, for the rest of the app', async () => {
    for (const path of [
      '/', '/sign-in', '/open', '/oauth/consent', '/workspace', '/series/abc/races',
      '/api/v1/series', '/help', '/publish', '/pp/x',
    ]) {
      expect(await framing(path), path).toEqual({ csp: "frame-ancestors 'none'", xfo: 'DENY' });
    }
  });
});
