import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const VARS = [
  'NEXT_PUBLIC_APP_URL',
  'VERCEL_ENV',
  'VERCEL_BRANCH_URL',
  'VERCEL_URL',
] as const;

/** The app URL a build with exactly these variables set would use. */
async function appUrlFor(
  env: Partial<Record<(typeof VARS)[number], string>>,
): Promise<string | undefined> {
  for (const name of VARS) vi.stubEnv(name, env[name]);
  const { default: config } = await import('../next.config');
  return config.env?.NEXT_PUBLIC_APP_URL;
}

describe('the app URL a build uses', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllEnvs());

  it('is the setting in production, whatever Vercel calls the deployment', async () => {
    expect(
      await appUrlFor({
        NEXT_PUBLIC_APP_URL: 'https://app.example.com',
        VERCEL_ENV: 'production',
        VERCEL_BRANCH_URL: 'app-git-main.vercel.app',
        VERCEL_URL: 'app-abc123.vercel.app',
      }),
    ).toBe('https://app.example.com');
  });

  it('is the setting off Vercel', async () => {
    expect(
      await appUrlFor({ NEXT_PUBLIC_APP_URL: 'http://localhost:3000' }),
    ).toBe('http://localhost:3000');
  });

  it("is the branch's own address on a preview, even with the setting present", async () => {
    expect(
      await appUrlFor({
        NEXT_PUBLIC_APP_URL: 'https://app.example.com',
        VERCEL_ENV: 'preview',
        VERCEL_BRANCH_URL: 'app-git-topic.vercel.app',
        VERCEL_URL: 'app-abc123.vercel.app',
      }),
    ).toBe('https://app-git-topic.vercel.app');
  });

  it("is the deployment's address on a preview made without a branch", async () => {
    expect(
      await appUrlFor({
        VERCEL_ENV: 'preview',
        VERCEL_URL: 'app-abc123.vercel.app',
      }),
    ).toBe('https://app-abc123.vercel.app');
  });

  it('is required off a preview', async () => {
    await expect(appUrlFor({ VERCEL_ENV: 'production' })).rejects.toThrow(
      'NEXT_PUBLIC_APP_URL is required',
    );
  });
});
