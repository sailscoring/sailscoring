import { afterEach, describe, it, expect, vi } from 'vitest';

import robots from '@/app/robots';

type Rule = Exclude<ReturnType<typeof robots>['rules'], unknown[]>;

function rule(): Rule {
  const { rules } = robots();
  expect(Array.isArray(rules)).toBe(false);
  return rules as Rule;
}

describe('robots.txt', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('keeps every crawler out of the app outside the public results tree', () => {
    const r = rule();
    expect(r.userAgent).toBe('*');
    expect(r.disallow).toContain('/');
  });

  it('opens the directory, everything beneath /p/, and llms.txt', () => {
    // `/p$` is anchored: an unanchored `/p` would also open any other path
    // that happens to start with those letters.
    expect(rule().allow).toEqual(['/p$', '/p/', '/llms.txt']);
  });

  it('keeps the competitor index and timelines closed', () => {
    const { disallow } = rule();
    expect(disallow).toContain('/p/*/competitors');
    expect(disallow).toContain('/p/*/competitor/');
  });

  it('names the sitemap index at the configured origin', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example/');
    expect(robots().sitemap).toBe('https://app.example/p/sitemap.xml');
  });

  it('names no sitemap without a configured origin', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
    expect(robots().sitemap).toBeUndefined();
  });
});
