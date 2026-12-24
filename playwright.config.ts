import { defineConfig, devices } from '@playwright/test';

/**
 * Server-mode Playwright suite. Every spec runs against the full
 * Postgres + Better Auth backend.
 *
 * `webServer.command` is `pnpm start:test`, a small bash wrapper
 * (scripts/start-test.sh) that sources .env.test for BETTER_AUTH_SECRET,
 * BETTER_AUTH_URL, NEXT_PUBLIC_APP_URL, defaults DATABASE_URL to the
 * local Postgres URL, then runs `pnpm build && pnpm start`. See
 * docs/local-dev-scripts.md.
 */

// Per-checkout app port. `pnpm test:e2e` goes through scripts/local-env.sh,
// which exports SS_APP_PORT (3000 unless overridden by a worktree's
// .env.worktree); start-test.sh derives the same value, so the server
// really listens where baseURL points.
const appPort = process.env.SS_APP_PORT ?? '3000';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // Retries everywhere, including locally: a test that fails then passes is
  // reported "flaky" and the run still exits 0 (good enough to push). The
  // flaky ones are triaged into `flake`-labelled issues by `pnpm
  // test:e2e:triage` (scripts/flake-triage.ts) so they're tracked, not hidden.
  // When actively debugging a test and you want the fast honest failure,
  // override per-run with `--retries=0`.
  retries: 2,
  // `list` for humans; `json` so the triage step can read per-test flaky status
  // (test-results/ is gitignored). A raw trace file appears on any retried
  // attempt — flaky *and* hard-failed — so the JSON status is the real signal.
  // `clock-watch-reporter` records any window where the machine stopped (a
  // laptop suspend), so the triage can tell a load-sensitive test from one that
  // merely slept through its own timeout.
  reporter: [
    ['list'],
    ['json', { outputFile: 'test-results/report.json' }],
    ['./e2e/clock-watch-reporter.ts', { outputFile: 'test-results/clock-gaps.json' }],
  ],
  // One budget for the whole suite instead of `test.slow()` scattered over the
  // heavy tests. Playwright's 30s default is too tight here — the heaviest specs
  // legitimately spend ~28s building two scored series before they assert
  // anything — and a test-level cap is the WRONG detector anyway: it reports an
  // anonymous "test timeout exceeded" with no locator, while `actionTimeout` and
  // `expect.timeout` below fail at the operation that actually hung. So this is
  // a backstop, not the primary signal, and it is set high enough that raising
  // it per-test is never the answer to a flake. Playwright's `reportSlowTests`
  // still surfaces the slowest tests, which is a better perf guard than a cap.
  timeout: 60_000,
  // Pin 4 workers locally instead of taking Playwright's default of half the
  // cores. Every worker carries its own headless Chromium, but they all queue
  // behind the single `next start` serving them — which saturates a core by
  // itself — so concurrency past ~4 buys little wall clock and mostly starves
  // whatever else is on the machine. An investigation in August 2026 caught a
  // 12-core laptop at load 27 mid-suite (six workers, 36 Chromium processes),
  // with the desktop browser unusable; the tighter cap also takes pressure off
  // the load-sensitive flake classes. CI keeps the default — that runner is
  // smaller and has nothing else to do, so half its cores is already right.
  // Override either way for a one-off run with `pnpm test:e2e --workers=N`.
  workers: process.env.CI ? undefined : 4,
  // The whole suite runs those workers against one `next start` + Postgres on
  // one machine, so a single save→refetch→render round-trip can exceed the 5s
  // default under load. 15s only slows assertions that were going to fail;
  // passing runs are unaffected.
  expect: { timeout: 15_000 },
  use: {
    baseURL: `http://localhost:${appPort}`,
    // Now fires locally too (retries > 0): every flaky test leaves a trace on
    // its retry, and the repro command in each filed issue captures a fresh one.
    trace: 'on-first-retry',
    // Unbounded actions (the Playwright default) turn a swallowed click or a
    // dialog that never opened into an anonymous "test timeout exceeded" with
    // no locator in the report. Bounding them keeps the failure attached to
    // the action that actually hung.
    actionTimeout: 20_000,
    // Keep the browser off the production logo host. The build under test
    // serves the built-in logos itself (NEXT_PUBLIC_CANONICAL_LOGOS_URL is
    // empty in .env.test), so nothing should ask for it; this makes sure of
    // it when a URL is hardcoded, or when a local run reuses a server built
    // with other settings. The host sees a request for every page the suite
    // opens otherwise, and they are billed. At launch rather than with
    // `route()`, because that covers every context a spec opens for itself
    // and leaves the HTTP cache on. e2e/sponsor-logos.spec.ts checks that the
    // logos still show.
    launchOptions: {
      args: ['--host-resolver-rules=MAP logos.sailscoring.ie ~NOTFOUND'],
    },
  },
  // One project per run: the desktop one (`pnpm test:e2e`), or the whole
  // suite again at phone size (`pnpm test:e2e:mobile`, which sets
  // E2E_MOBILE), where the fixture adds the phone checks
  // (e2e/phone-checks.ts). The phone is a Pixel 7, which honours the page's
  // viewport meta and reports touch, at the height a phone actually shows
  // once the browser's own bars are drawn rather than its full screen. Kept
  // apart so the local pre-push run doesn't double; CI runs both.
  projects: process.env.E2E_MOBILE === '1'
    ? [{ name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 664 } } }]
    : [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm start:test',
    url: `http://localhost:${appPort}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      // Disable Better Auth rate limiting — many parallel sign-ins
      // from one IP would otherwise trip the 3-req/10-s default.
      E2E_DISABLE_RATE_LIMIT: '1',
      // Don't seed new workspaces with the sample series — the suite
      // asserts an empty baseline on a fresh sign-in.
      E2E_DISABLE_SAMPLE_SEED: '1',
      // Turn the feedback feature on for e2e. The `.test` TLD makes
      // `lib/feedback/email.ts` route to `tests/.feedback.log`
      // instead of Resend, even if RESEND_API_KEY is set.
      FEEDBACK_TO: 'feedback@sailscoring.test',
    },
  },
});
