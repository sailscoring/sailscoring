import { afterEach, describe, expect, it, vi } from 'vitest';

import { isUnavailable, UnavailableError } from '@/lib/time-limits';

describe('the database limits', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('are short in the app, and longer than the database’s own 60s in a script', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.resetModules();
    const app = await import('@/lib/time-limits');
    expect(app.DB_QUERY_SECONDS).toBeLessThan(60);
    expect(app.DB_QUEUE_SECONDS).toBeLessThan(60);

    vi.stubEnv('NEXT_RUNTIME', undefined);
    vi.resetModules();
    const script = await import('@/lib/time-limits');
    expect(script.DB_QUERY_SECONDS).toBeGreaterThan(60);
  });
});

describe('isUnavailable', () => {
  const gaveUp = Object.assign(new Error('gave up'), { code: 'QUERY_TIMEOUT' });

  it('finds the client’s error however deep it is wrapped', () => {
    expect(isUnavailable(gaveUp)).toBe(true);
    expect(isUnavailable(new Error('a', { cause: new Error('b', { cause: gaveUp }) }))).toBe(true);
    expect(isUnavailable(new UnavailableError('no answer'))).toBe(true);
  });

  it('leaves every other error alone', () => {
    const constraint = Object.assign(new Error('duplicate key'), { code: '23505' });
    expect(isUnavailable(new Error('failed query', { cause: constraint }))).toBe(false);
    expect(isUnavailable(null)).toBe(false);
    const loop = new Error('loop');
    loop.cause = loop;
    expect(isUnavailable(loop)).toBe(false);
  });
});
