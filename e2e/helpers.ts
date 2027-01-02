import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import type { Download, Locator, Page, Response } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, desc, eq } from 'drizzle-orm';
import postgres from 'postgres';

import * as schema from '@/lib/db/schema';
import { competitorSlugCandidate } from '@/lib/competitor-slug';
import { fulfilRequest } from '@/scripts/provision-org';
import { serializeOrgMetadata, type FeatureKey } from '@/lib/features';

/**
 * The dev/CI Resend stub appends each magic-link issuance to this file as
 * a TSV: `<timestamp>\t<email>\t<url>`. Tests poll it after triggering a
 * sign-in to retrieve the link instead of going through real email.
 */
const MAGIC_LINKS_LOG = path.join(process.cwd(), 'tests', '.magic-links.log');

/**
 * Wait for the most recent magic-link issued to `forEmail` to appear in
 * the local TSV log and return its URL. Polls for ~15 seconds — the link
 * is written server-side during the sign-in POST, which can lag well past
 * 5s under full-suite load. Pass `excludeUrl` when re-requesting a link
 * for the same address so the poll waits for the *new* issuance instead
 * of returning the one that already failed.
 */
export async function readLatestMagicLink(
  forEmail: string,
  excludeUrl?: string,
): Promise<string> {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const content = await fs.readFile(MAGIC_LINKS_LOG, 'utf8');
      const lines = content.trim().split('\n').reverse();
      for (const line of lines) {
        const [, email, url] = line.split('\t');
        if (email === forEmail && url && url !== excludeUrl) return url;
      }
    } catch {
      // file may not exist yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No magic link found for ${forEmail}`);
}

/**
 * Sign a fresh user into the app via the magic-link flow. Used by every
 * server-mode e2e test — server mode has no anonymous browsing, so each
 * test starts from /sign-in and lands on the home page before any series
 * work.
 *
 * Returns the email that was used so callers can assert against it.
 */
/**
 * Mint a unique @sailscoring.test address. Digits-only random suffix: the
 * UserMenu button's accessible name is this email, and getByRole's name
 * matcher is substring-by-default, so a base36 suffix could spell a button
 * label ("add", "done", …) and trip strict-mode violations in unrelated
 * locators. Digits can't spell anything, but they can contain a sail number:
 * look for a bare number inside `main`, not the whole page, because the header
 * shows this address.
 */
export function freshTestEmail(prefix: string): string {
  const suffix = Math.floor(Math.random() * 1e9).toString().padStart(9, '0');
  return `${prefix}-${Date.now()}-${suffix}@sailscoring.test`;
}

export async function signInFreshUser(page: Page, prefix: string): Promise<string> {
  const email = freshTestEmail(prefix);
  // The verify GET consumes its token server-side even when the response is
  // lost — under load the navigation can abort (a client-side router update
  // cancelling it, a dropped connection) and a browser-level retry of the
  // same link then lands on /sign-in?error=INVALID_TOKEN. The user identity
  // is the email, so requesting a fresh link and verifying again reaches the
  // exact same signed-in state.
  let previousLink: string | undefined;
  for (let attempt = 0; ; attempt++) {
    await page.goto('/sign-in');
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Send sign-in link' }).click();
    const link = await readLatestMagicLink(email, previousLink);
    previousLink = link;
    try {
      await page.goto(link);
      const url = new URL(page.url());
      if (url.pathname === '/sign-in' && url.searchParams.has('error')) {
        throw new Error(`magic-link verify failed: ${url.searchParams.get('error')}`);
      }
      // First-time sign-ups land on the welcome (name) step; skip through it
      // so callers see the same "signed in on the home page" baseline as before.
      if (url.pathname === '/welcome') {
        await page.getByTestId('welcome-skip').click();
      }
      await expect(page).toHaveURL(/\/$/);
      return email;
    } catch (err) {
      if (attempt >= 2) throw err;
      // The failed verify may still have signed us in (cookie set, response
      // lost). Probe before requesting another link: an authenticated '/'
      // stays put, an anonymous one bounces to /sign-in.
      await page.goto('/');
      if (new URL(page.url()).pathname === '/') return email;
    }
  }
}

/**
 * Chromium navigation failures that mean the environment moved under the
 * browser rather than that the page is broken:
 *
 *  - ERR_ABORTED — a client-side navigation committed mid-reload. Right after
 *    sign-in the App Router can still be settling (the welcome step's push,
 *    callbackURL redirects) and cancels the reload under way.
 *  - ERR_NETWORK_CHANGED / ERR_NETWORK_IO_SUSPENDED — the *host's* network
 *    interface changed: a wifi roam, a VPN going up or down, a link flap, a
 *    resume from suspend. Chromium's network-change notifier tears down every
 *    request in flight when that happens, loopback included, so a laptop on an
 *    unsteady link loses navigations to a server running on the same machine.
 *  - ERR_CONNECTION_RESET / ERR_CONNECTION_CLOSED — a keep-alive socket closed
 *    just as it was being reused.
 *
 * Every one of them clears immediately, so repeating the navigation is the
 * whole fix. Anything else is a real failure and rethrows on the spot.
 */
const TRANSIENT_NAV_ERRORS = [
  'ERR_ABORTED',
  'ERR_NETWORK_CHANGED',
  'ERR_NETWORK_IO_SUSPENDED',
  'ERR_CONNECTION_RESET',
  'ERR_CONNECTION_CLOSED',
  'ERR_INTERNET_DISCONNECTED',
];

function isTransientNavError(err: unknown): boolean {
  const text = String(err);
  return TRANSIENT_NAV_ERRORS.some((code) => text.includes(code));
}

/** Run a navigation, retrying while it fails for one of the reasons above. */
async function retryTransientNav<T>(navigate: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await navigate();
    } catch (err) {
      if (attempt >= 2 || !isTransientNavError(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

/**
 * Wrap `goto` and `reload` on a page so every navigation it makes rides out a
 * transient environmental failure. Installed by the `page` fixture, which is
 * why most specs never call the two helpers below directly.
 */
export function hardenNavigation(page: Page): void {
  const goto = page.goto.bind(page);
  const reload = page.reload.bind(page);
  page.goto = (url, options) => retryTransientNav(() => goto(url, options));
  page.reload = (options) => retryTransientNav(() => reload(options));
}

/**
 * Reload, riding out a transient navigation failure. Specs that drive their
 * own pages (`server-mode-org-collab` and the other multi-context specs import
 * Playwright's `test` directly) don't get the fixture's hardening, so the
 * helpers here retry in their own right. On a hardened page that nests one
 * retry loop inside another, which is harmless: each attempt is an ordinary
 * localhost reload and the outer loop only ever sees the inner one's verdict.
 */
export async function reloadRetryingTransient(page: Page): Promise<void> {
  await retryTransientNav(() => page.reload());
}

/** `page.goto`, riding out a transient navigation failure. */
export async function gotoRetryingTransient(page: Page, url: string): Promise<void> {
  await retryTransientNav(() => page.goto(url));
}

/**
 * Create a new series using the quick-create form (bypasses the wizard).
 * Returns after the page navigates to the competitors tab.
 */
export async function createSeriesQuick(
  page: Page,
  data: { name: string; venue?: string; date?: string },
): Promise<void> {
  await page.goto('/series/new?quick=1');
  await page.getByLabel('Name').fill(data.name);
  if (data.venue) await page.getByLabel('Venue').fill(data.venue);
  if (data.date) await page.getByLabel('Date').fill(data.date);
  await page.getByRole('button', { name: 'Create series' }).click();
  await expect(page).toHaveURL(/\/series\/[0-9a-f-]{36}\/competitors$/);
}

/**
 * Open the sailing-instructions drawer beside a split-fleet championship's
 * stage cards, if it isn't open already, and return the translation in it.
 */
export async function showSailingInstructions(page: Page) {
  const toggle = page.getByRole('button', { name: 'Sailing instructions', exact: true });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  const si = page.getByTestId('sf-si-translation');
  await expect(si).toBeVisible();
  return si;
}

/**
 * Whether this test is running at phone size (the `mobile` project). For the
 * few steps that are desktop behaviour by design, such as a drawer read side
 * by side with the page it describes: on a phone it covers the page.
 */
export function onPhone(): boolean {
  return test.info().project.name === 'mobile';
}

/**
 * Close the sailing-instructions drawer when on a phone, where it covers the
 * page rather than sitting beside it: a scorer reads it, then closes it to
 * carry on. On the desktop it stays open, as a scorer would leave it.
 */
export async function closeSailingInstructionsOnPhone(page: Page): Promise<void> {
  if (!onPhone()) return;
  await page.getByRole('button', { name: 'Close sailing instructions' }).click();
  await expect(page.getByRole('complementary', { name: 'Sailing instructions' })).toHaveCount(0);
}

/**
 * Open (or close) a split-fleet stage card's settings, whichever state they
 * are in now. A stage's settings open by themselves while it is the stage
 * being set up, so a blind click could close them instead.
 */
export async function showStageSettings(page: Page, title: string, open = true): Promise<void> {
  const toggle = page.getByRole('button', { name: `${title} settings` });
  if ((await toggle.getAttribute('aria-expanded')) !== String(open)) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', String(open));
}

/**
 * Create a split-fleet championship the way a scorer does: through the setup
 * wizard, which asks the kind of series and the words its sailing
 * instructions use, and on to the Split Fleets tab's stage cards.
 *
 * One fleet is the championship as created — an undivided opening series and
 * a medal race — in the opening-series wording unless told otherwise. More
 * than one is shaped the way the 2026 ILCA Worlds were: the 2026 wording, the
 * opening series divided with `fleetCount` fleets in each part, and a
 * two-race Final series at single points on a halved score, ties on the last
 * race. Assumes the `split-fleets` feature is on.
 */
export async function createSplitFleetSeries(
  page: Page,
  data: {
    name: string;
    venue?: string;
    fleetCount: number;
    words?: 'opening-medal' | 'qualification-final';
  },
): Promise<void> {
  const words = data.words ?? (data.fleetCount > 1 ? 'qualification-final' : 'opening-medal');
  const saved = () =>
    page.waitForResponse(
      (r) =>
        /\/api\/v1\/series\/[^/]+\/split-fleets$/.test(r.url()) &&
        r.request().method() === 'PUT' &&
        r.ok(),
    );
  await page.goto('/series/new');
  await expect(page).toHaveURL(/\/series\/[0-9a-f-]{36}\/setup$/);
  await page.getByLabel('Name').fill(data.name);
  if (data.venue) await page.getByLabel('Venue').fill(data.venue);
  // The radios are controlled by the saved state, so click rather than check:
  // each reads as chosen only once the configuration has been written.
  await Promise.all([saved(), page.getByRole('radio', { name: /Split-fleet championship/ }).click()]);
  if (words === 'qualification-final') {
    await Promise.all([
      saved(),
      page.getByRole('radio', { name: /Qualification series, then Final series/ }).click(),
    ]);
  }
  await expect(page.getByRole('button', { name: /3\. Fleets/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Next: Competitors/ }).click();
  await page.getByRole('button', { name: /Finish setup/ }).click();
  await expect(page).toHaveURL(/\/split-fleets$/);
  if (data.fleetCount === 1) return;

  const opening = words === 'qualification-final' ? 'Qualification series' : 'Opening series';
  await showStageSettings(page, opening);
  await Promise.all([saved(), page.getByRole('button', { name: /^Divide into/ }).click()]);
  const prelim = words === 'qualification-final' ? 'Preliminary series' : 'Qualifying series';
  const elim = words === 'qualification-final' ? 'Elimination series' : 'Final series';
  const medal = words === 'qualification-final' ? 'Final series' : 'Medal races';
  await showStageSettings(page, prelim);
  await Promise.all([saved(), page.locator('#sf-fleet-count').selectOption(String(data.fleetCount))]);
  if (data.fleetCount !== 2) {
    await showStageSettings(page, elim);
    await Promise.all([
      saved(),
      page.locator('#sf-final-fleet-count').selectOption(String(data.fleetCount)),
    ]);
  }
  await showStageSettings(page, medal);
  await Promise.all([saved(), page.getByRole('radio', { name: 'Single' }).click()]);
  // The final series card offers the same carry and tie choices, so these
  // are found within the medal card's own groups.
  await Promise.all([
    saved(),
    page
      .getByRole('radiogroup', { name: new RegExp(`^Score carried into the ${medal}$`, 'i') })
      .getByRole('radio', { name: 'Net score halved, 0.5 rounded up' })
      .click(),
  ]);
  await Promise.all([
    saved(),
    page
      .getByRole('radiogroup', { name: 'How ties between the top boats are broken' })
      .getByRole('radio', { name: 'The last race alone' })
      .click(),
  ]);
  await showStageSettings(page, medal, false);
}

/**
 * Open the series-header ⋯ menu, returning only once it is really open.
 *
 * A single click is not enough on its own. The trigger can be clicked while
 * the series layout is re-rendering underneath it — a fresh series page, a
 * router refresh remounting the header — and the click is then swallowed with
 * the menu still closed. Every caller's next step is a locator inside the
 * menu, so a swallowed click surfaces as *that* locator timing out, which
 * points at the wrong thing; where the caller asserts an item is absent, it
 * makes the assertion pass for the wrong reason.
 *
 * Radix marks the trigger `data-state="open"` while its menu is open, so the
 * state is readable. Click only while it reads closed: a click that arrived
 * late still counts, and the loop never toggles an open menu shut.
 *
 * The trigger is located by attribute rather than by role because the menu is
 * modal — opening it puts `aria-hidden` on `<main>`, which takes the trigger
 * out of the accessibility tree with it, and `getByRole` then finds nothing.
 */
export async function openSeriesActionsMenu(page: Page): Promise<void> {
  const trigger = page.locator('button[aria-label="Series actions"]');
  await expect(async () => {
    if ((await trigger.getAttribute('data-state')) !== 'open') await trigger.click();
    await expect(trigger).toHaveAttribute('data-state', 'open', { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

/**
 * Create fleets in Settings > Fleets for the current series.
 * Assumes the page is already within a series context (any series tab).
 */
export async function createFleets(page: Page, names: string[]): Promise<void> {
  // Navigate to Settings tab
  const settingsLink = page.getByRole('navigation').getByRole('link', { name: 'Settings' });
  await settingsLink.click();
  // Wait for settings page to load — look for a specific card heading
  await expect(page.locator('h2', { hasText: 'Fleets' })).toBeVisible();
  // Click the Edit button in the Fleets card row
  // The Fleets card has: <div flex><h2>Fleets</h2><Button>Edit ▸</Button></div>
  // Use the test-visible locator for the button next to "Fleets" heading
  const fleetsRow = page.locator('h2', { hasText: 'Fleets' }).locator('..');
  await fleetsRow.locator('button').click();
  // Now the Fleets card is expanded — add fleets
  for (const name of names) {
    await page.getByRole('button', { name: '+ Add fleet' }).click();
    await page.getByPlaceholder('Fleet name').fill(name);
    // "Add" fires a fire-and-forget fleet PUT. Wait for it to persist before the
    // next fleet / Done: callers routinely navigate straight to Competitors and
    // add a competitor, which auto-assigns to the sole fleet by reading the
    // server's fleet list. If that read races an unpersisted fleet it comes back
    // empty and the competitor is saved with no fleet — a silent corruption that
    // only surfaces much later (e.g. a rating field that never renders).
    await Promise.all([
      page.waitForResponse(
        (r) =>
          /\/api\/v1\/series\/[^/]+\/fleets\/[^/]+$/.test(r.url()) &&
          r.request().method() === 'PUT' &&
          r.ok() &&
          (r.request().postData() ?? '').includes(`"name":"${name}"`),
      ),
      page.getByRole('button', { name: 'Add', exact: true }).click(),
    ]);
  }
  await page.getByRole('button', { name: 'Done' }).first().click();
}

/**
 * The competitor import dialog opens on its Fleets step; advance it to
 * column mapping. Idempotent, so a test can call it before each reference to
 * the mapping screen without tracking which stage it is on.
 */
export async function importMapColumns(page: Page): Promise<void> {
  const heading = page.getByRole('heading', { name: /map columns/i });
  if (await heading.isVisible().catch(() => false)) return;
  // Auto-waits for the dialog, which may still be opening after the upload.
  await page.getByRole('button', { name: /Next: map columns/i }).click();
  await expect(heading).toBeVisible();
}

/**
 * Set the series scoring mode in Settings > Scoring Mode.
 * Assumes the page is already within a series context (any series tab).
 */
export async function setScoringMode(page: Page, mode: 'scratch' | 'handicap'): Promise<void> {
  const settingsLink = page.getByRole('navigation').getByRole('link', { name: 'Settings' });
  await settingsLink.click();
  await expect(page.locator('h2', { hasText: 'Scoring mode' })).toBeVisible();
  const scoringRow = page.locator('h2', { hasText: 'Scoring mode' }).locator('..');
  await scoringRow.getByRole('button', { name: /Edit/ }).click();
  const label = mode === 'handicap' ? 'Handicap (time-corrected)' : 'Scratch (position-based)';
  await page.getByText(label).click();
  await page.getByRole('button', { name: 'Done' }).click();
}

/**
 * Direct-write helpers for ADR-008 Phase 7 server-mode tests that need
 * to provision an org workspace and add members programmatically. The
 * Better Auth organization plugin's HTTP endpoints all require a session
 * — direct Drizzle writes mirror what `scripts/provision-org.ts` does
 * for production. The local Postgres URL is hard-wired because every
 * server-mode invocation goes through `pnpm test:e2e:server` which sets
 * the same DATABASE_URL.
 */
const E2E_DB_URL =
  process.env.DATABASE_URL ??
  'postgres://sailscoring:sailscoring@localhost:5432/sailscoring';

function adminDb() {
  const sql = postgres(E2E_DB_URL, { max: 1, prepare: false });
  return { db: drizzle(sql, { schema }), close: () => sql.end() };
}

function randomId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
}

/**
 * Seed a reconciled cross-series competitor identity (#212): one series and one
 * linked competitor per entry, plus the `competitor_identities` row they point
 * at. Bypasses the reconcile clustering (unit/DB-tested separately) to give the
 * UI and the public career-arc page a ready arc to render. Returns the identity
 * id and its minted vanity slug; the most-recent entry's name/sail seed the
 * identity label/sailNumber.
 */
export async function seedCareerArc(
  workspaceId: string,
  opts: {
    label: string;
    club?: string;
    entries: Array<{
      year: number;
      eventName: string;
      sailNumber: string;
      club?: string;
      /** Also seed a 1-race scratch fleet with a filler boat so this entry
       *  ranks (the star wins → "1st of 2"); otherwise the series has no races
       *  and the entry is unplaced. */
      scored?: boolean;
      /** Seed a live publication for this series so it appears on the public
       *  timeline / index. Unpublished series stay private (#223). */
      published?: boolean;
      /** Publish into a named slug with real pages instead of the default
       *  slug-of-its-own-with-no-pages. Lets a test seed the archive shape,
       *  where a season folder holds several events. Implies `published`. */
      publishAt?: { slug: string; pages: Array<{ fleetName: string; subPath: string }> };
      /** Seed this entry as a *crewing* appearance (#348): the boat's primary
       *  name is this person, our sailor is in its crew list, and the
       *  membership is stamped 'crew'. */
      crewFor?: string;
    }>;
  },
): Promise<{ identityId: string; slug: string }> {
  const { db, close } = adminDb();
  try {
    const identityId = crypto.randomUUID();
    const slug = competitorSlugCandidate(opts.label);
    const sorted = [...opts.entries].sort((a, b) => a.year - b.year);
    const latest = sorted[sorted.length - 1];
    await db.insert(schema.competitorIdentities).values({
      id: identityId,
      workspaceId,
      label: opts.label,
      slug,
      sailNumber: latest?.sailNumber ?? '',
      club: opts.club ?? null,
    });
    let order = 0;
    for (const entry of sorted) {
      const seriesId = crypto.randomUUID();
      await db.insert(schema.series).values({
        id: seriesId,
        workspaceId,
        name: entry.eventName,
        startDate: `${entry.year}-05-01`,
        displayOrder: order++,
      });
      const fleetIds: string[] = [];
      let fleetId: string | undefined;
      if (entry.scored) {
        fleetId = crypto.randomUUID();
        fleetIds.push(fleetId);
        await db.insert(schema.fleets).values({
          id: fleetId,
          seriesId,
          workspaceId,
          name: 'Main Fleet',
          displayOrder: 0,
          scoringSystem: 'scratch',
        });
      }
      const starId = crypto.randomUUID();
      await db.insert(schema.competitors).values({
        id: starId,
        seriesId,
        workspaceId,
        fleetIds,
        sailNumber: entry.sailNumber,
        names: [entry.crewFor ?? opts.label],
        crewNames: entry.crewFor ? [opts.label] : null,
        clubs: [entry.club ?? opts.club ?? ''].filter(Boolean),
        gender: '',
        age: null,
      });
      await db.insert(schema.competitorIdentityLinks).values({
        competitorId: starId,
        identityId,
        workspaceId,
        role: entry.crewFor ? 'crew' : 'primary',
      });
      if (entry.scored && fleetId) {
        const fillerId = crypto.randomUUID();
        const raceId = crypto.randomUUID();
        await db.insert(schema.competitors).values({
          id: fillerId,
          seriesId,
          workspaceId,
          fleetIds: [fleetId],
          sailNumber: '9999',
          names: ['Filler Boat'],
          clubs: [],
          gender: '',
          age: null,
        });
        await db.insert(schema.races).values({
          id: raceId,
          seriesId,
          workspaceId,
          raceNumber: 1,
          date: `${entry.year}-05-01`,
        });
        await db.insert(schema.finishes).values([
          { id: crypto.randomUUID(), raceId, competitorId: starId, sortOrder: 0 },
          { id: crypto.randomUUID(), raceId, competitorId: fillerId, sortOrder: 1 },
        ]);
      }
      if (entry.published || entry.publishAt) {
        const pubSlug = `${entry.eventName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')}-${seriesId.slice(0, 4)}`;
        const publicationId = crypto.randomUUID();
        await db.insert(schema.publishedSeries).values({
          id: publicationId,
          workspaceId,
          seriesId,
          slug: entry.publishAt?.slug ?? pubSlug,
          // No blob is uploaded — these seeds exist to be listed and linked,
          // never fetched — so the locator is a marker, not a live URL.
          pages: (entry.publishAt?.pages ?? []).map((p) => ({
            ...p,
            blobUrl: `db:${p.subPath}`,
          })),
          contentHash: crypto.randomUUID(),
          publishedVersion: 1,
        });
        // The placings a publish captures: the public timeline and index
        // read these, not the live series.
        await db.insert(schema.publishedPlacings).values({
          publicationId,
          workspaceId,
          competitorId: starId,
          fleetName: 'Main Fleet',
          rank: entry.scored ? 1 : null,
          fleetSize: entry.scored ? 2 : null,
          sailNumber: entry.sailNumber,
          names: [entry.crewFor ?? opts.label],
          clubs: [entry.club ?? opts.club ?? ''].filter(Boolean),
        });
      }
    }
    return { identityId, slug };
  } finally {
    await close();
  }
}

/**
 * Seed one scored series for the rankings tests (#209): a scratch fleet, one
 * race, and finishes in the given entrant order (index 0 wins). Each entrant
 * links to a workspace identity found by exact label — or freshly minted — so
 * the same name recurs as the same sailor across several seeded series.
 */
export async function seedRankedSeries(
  workspaceId: string,
  opts: {
    name: string;
    year: number;
    published?: boolean;
    entrants: Array<{
      name: string;
      sailNumber: string;
      club?: string;
      nationality?: string;
      /** Fleet the entrant races in; fleets are created on first mention.
       *  Defaults to a single 'Main Fleet'. */
      fleet?: string;
    }>;
  },
): Promise<{ seriesId: string }> {
  const { db, close } = adminDb();
  try {
    const seriesId = crypto.randomUUID();
    await db.insert(schema.series).values({
      id: seriesId,
      workspaceId,
      name: opts.name,
      startDate: `${opts.year}-06-01`,
      displayOrder: 0,
    });
    const fleetIdByName = new Map<string, string>();
    for (const entrant of opts.entrants) {
      const fleetName = entrant.fleet ?? 'Main Fleet';
      if (fleetIdByName.has(fleetName)) continue;
      const fleetId = crypto.randomUUID();
      await db.insert(schema.fleets).values({
        id: fleetId,
        seriesId,
        workspaceId,
        name: fleetName,
        displayOrder: fleetIdByName.size,
        scoringSystem: 'scratch',
      });
      fleetIdByName.set(fleetName, fleetId);
    }
    const raceId = crypto.randomUUID();
    await db.insert(schema.races).values({
      id: raceId,
      seriesId,
      workspaceId,
      raceNumber: 1,
      date: `${opts.year}-06-01`,
    });
    let sortOrder = 0;
    const placings: Array<typeof schema.publishedPlacings.$inferInsert> = [];
    for (const entrant of opts.entrants) {
      const [existing] = await db
        .select({ id: schema.competitorIdentities.id })
        .from(schema.competitorIdentities)
        .where(
          and(
            eq(schema.competitorIdentities.workspaceId, workspaceId),
            eq(schema.competitorIdentities.label, entrant.name),
          ),
        )
        .limit(1);
      let identityId = existing?.id;
      if (!identityId) {
        identityId = crypto.randomUUID();
        await db.insert(schema.competitorIdentities).values({
          id: identityId,
          workspaceId,
          label: entrant.name,
          slug: competitorSlugCandidate(entrant.name),
          sailNumber: entrant.sailNumber,
          club: entrant.club ?? null,
          nationality: entrant.nationality ?? null,
        });
      }
      const competitorId = crypto.randomUUID();
      await db.insert(schema.competitors).values({
        id: competitorId,
        seriesId,
        workspaceId,
        fleetIds: [fleetIdByName.get(entrant.fleet ?? 'Main Fleet')!],
        sailNumber: entrant.sailNumber,
        names: [entrant.name],
        clubs: entrant.club ? [entrant.club] : [],
        nationality: entrant.nationality ?? null,
        gender: '',
        age: null,
      });
      await db.insert(schema.competitorIdentityLinks).values({
        competitorId,
        identityId,
        workspaceId,
      });
      await db.insert(schema.finishes).values({
        id: crypto.randomUUID(),
        raceId,
        competitorId,
        sortOrder: sortOrder++,
      });
      const fleetName = entrant.fleet ?? 'Main Fleet';
      placings.push({
        publicationId: '',
        workspaceId,
        competitorId,
        fleetName,
        // One race, finishers in entrant order: a place within the fleet.
        rank: placings.filter((p) => p.fleetName === fleetName).length + 1,
        fleetSize: opts.entrants.filter((e) => (e.fleet ?? 'Main Fleet') === fleetName).length,
        multiFleet: fleetIdByName.size > 1,
        sailNumber: entrant.sailNumber,
        names: [entrant.name],
        clubs: entrant.club ? [entrant.club] : [],
        nationality: entrant.nationality ?? null,
      });
    }
    if (opts.published) {
      const pubSlug = `${opts.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')}-${seriesId.slice(0, 4)}`;
      const publicationId = crypto.randomUUID();
      await db.insert(schema.publishedSeries).values({
        id: publicationId,
        workspaceId,
        seriesId,
        slug: pubSlug,
        pages: [],
        contentHash: crypto.randomUUID(),
        publishedVersion: 1,
      });
      // The placings a publish captures: the public ladder reads these.
      await db
        .insert(schema.publishedPlacings)
        .values(placings.map((p) => ({ ...p, publicationId })));
    }
    return { seriesId };
  } finally {
    await close();
  }
}

/**
 * Give a workspace one live publication, with no series behind it. The
 * publication tree only asks whether the workspace has published *anything*
 * when it decides to answer `/p/{slug}` at all, so a bare row is enough for a
 * test about that decision.
 */
export async function seedPublication(workspaceId: string, slug: string): Promise<void> {
  const { db, close } = adminDb();
  try {
    await db.insert(schema.publishedSeries).values({
      id: crypto.randomUUID(),
      workspaceId,
      seriesId: null,
      slug,
      pages: [],
      contentHash: crypto.randomUUID(),
      publishedVersion: 1,
    });
  } finally {
    await close();
  }
}

// 1×1 transparent PNG, base64 — the byte payload `logo_blobs` stores locally.
const SEED_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/**
 * Insert a logo straight into a workspace's flag locker (Phase 4 cross-workspace
 * copy tests). Seeds the `logo_blobs` byte row + the `flag_locker_logos`
 * metadata row using the local `db:` locator, so the source workspace has a logo
 * without needing the feature enabled or the upload UI. Returns the logo id.
 */
export async function seedLogo(
  workspaceId: string,
  displayName: string,
): Promise<string> {
  const { db, close } = adminDb();
  try {
    const id = crypto.randomUUID();
    const key = `logos/${workspaceId}/${id}.png`;
    await db.insert(schema.logoBlobs).values({
      key,
      data: SEED_PNG_B64,
      contentType: 'image/png',
      updatedAt: new Date(),
    });
    await db.insert(schema.flagLockerLogos).values({
      id,
      workspaceId,
      displayName,
      logoClass: 'sponsor',
      locator: `db:${key}`,
      contentType: 'image/png',
      byteSize: 70,
      sha256: id,
      sourceUrl: null,
    });
    return id;
  } finally {
    await close();
  }
}

/**
 * Create an organization workspace with a unique slug. Returns the
 * organization id so the caller can pass it to `addMemberByEmail` and
 * use it as the active workspace.
 */
export async function createOrgWorkspace(name: string): Promise<{ id: string; slug: string }> {
  const { db, close } = adminDb();
  try {
    const id = randomId('org');
    const slug = `e2e-${id.slice(4, 16)}`;
    await db.insert(schema.organization).values({
      id,
      name,
      slug,
      createdAt: new Date(),
    });
    return { id, slug };
  } finally {
    await close();
  }
}

/**
 * The personal workspace a signed-in user was given at sign-up, looked up by
 * their email. The one-person sandbox every account gets; an operator joining
 * one is how support works.
 */
export async function personalWorkspaceOf(
  email: string,
): Promise<{ id: string; slug: string }> {
  const { db, close } = adminDb();
  try {
    const [row] = await db
      .select({ id: schema.organization.id, slug: schema.organization.slug })
      .from(schema.member)
      .innerJoin(schema.user, eq(schema.member.userId, schema.user.id))
      .innerJoin(
        schema.organization,
        eq(schema.member.organizationId, schema.organization.id),
      )
      .where(eq(schema.user.email, email.toLowerCase()))
      .limit(1);
    if (!row) throw new Error(`personalWorkspaceOf: nothing for "${email}"`);
    return row;
  } finally {
    await close();
  }
}

/**
 * Add an existing user (looked up by email — they must have signed in
 * once already) to an organization with the given role. Used by the
 * Phase 7 cross-cutting tests to put two users in the same workspace
 * for the actor-attribution conflict scenario.
 */
export async function addMemberByEmail(
  orgId: string,
  email: string,
  role: 'owner' | 'admin' | 'member' | 'scorer' | 'recorder' = 'member',
): Promise<void> {
  const { db, close } = adminDb();
  try {
    const [user] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.email, email.toLowerCase()))
      .limit(1);
    if (!user) {
      throw new Error(`addMemberByEmail: user "${email}" not found`);
    }
    const [existing] = await db
      .select({ id: schema.member.id })
      .from(schema.member)
      .where(
        and(
          eq(schema.member.organizationId, orgId),
          eq(schema.member.userId, user.id),
        ),
      )
      .limit(1);
    if (existing) return;
    await db.insert(schema.member).values({
      id: randomId('mem'),
      organizationId: orgId,
      userId: user.id,
      role,
      createdAt: new Date(),
    });
  } finally {
    await close();
  }
}

/**
 * Set an existing member's role directly in the database — for roles the
 * Members card deliberately doesn't offer, like `archivist` (the
 * archive-repo CI credential role, set by operator tooling in real life).
 */
export async function setMemberRole(
  orgId: string,
  email: string,
  role: string,
): Promise<void> {
  const { db, close } = adminDb();
  try {
    const [user] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.email, email.toLowerCase()))
      .limit(1);
    if (!user) {
      throw new Error(`setMemberRole: user "${email}" not found`);
    }
    await db
      .update(schema.member)
      .set({ role })
      .where(
        and(
          eq(schema.member.organizationId, orgId),
          eq(schema.member.userId, user.id),
        ),
      );
  } finally {
    await close();
  }
}

/**
 * Delete every session row for a user (looked up by email), leaving the
 * browser's session cookie in place. Simulates a server-side revocation /
 * DB wipe so the stale-cookie self-heal can be exercised.
 */
export async function deleteUserSessions(email: string): Promise<void> {
  const { db, close } = adminDb();
  try {
    const [user] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.email, email.toLowerCase()))
      .limit(1);
    if (!user) {
      throw new Error(`deleteUserSessions: user "${email}" not found`);
    }
    await db
      .delete(schema.session)
      .where(eq(schema.session.userId, user.id));
  } finally {
    await close();
  }
}

/**
 * Read the most recent pending invitation id for an email (#153). Invitations
 * are emailed in production; in e2e we pull the id straight from the DB to
 * build the `/accept-invitation/{id}` URL, the same way the magic-link log
 * stub stands in for email. Polls briefly since the invite is created by a UI
 * action.
 */
export async function latestInvitationId(email: string): Promise<string> {
  const { db, close } = adminDb();
  try {
    for (let attempt = 0; attempt < 20; attempt++) {
      const [row] = await db
        .select({ id: schema.invitation.id })
        .from(schema.invitation)
        .where(
          and(
            eq(schema.invitation.email, email.toLowerCase()),
            eq(schema.invitation.status, 'pending'),
          ),
        )
        .orderBy(desc(schema.invitation.createdAt))
        .limit(1);
      if (row) return row.id;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`No pending invitation found for ${email}`);
  } finally {
    await close();
  }
}

/** Make an invitation's link run out, as if its lifetime had passed. */
export async function expireInvitation(invitationId: string): Promise<void> {
  const { db, close } = adminDb();
  try {
    await db
      .update(schema.invitation)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.invitation.id, invitationId));
  } finally {
    await close();
  }
}

/**
 * Fulfil a user's latest pending org-creation request the way the project
 * owner would — via the provision-org `fulfilRequest` path (#153). Returns the
 * new workspace so the test can switch into it.
 */
export async function fulfilOrgRequest(
  email: string,
): Promise<{ id: string; slug: string; name: string }> {
  const { db, close } = adminDb();
  try {
    const [req] = await db
      .select({ id: schema.orgRequest.id })
      .from(schema.orgRequest)
      .where(
        and(
          eq(schema.orgRequest.userEmail, email.toLowerCase()),
          eq(schema.orgRequest.status, 'pending'),
        ),
      )
      .orderBy(desc(schema.orgRequest.createdAt))
      .limit(1);
    if (!req) throw new Error(`no pending org request for ${email}`);
    const { org } = await fulfilRequest(db, { requestId: req.id });
    return org;
  } finally {
    await close();
  }
}

/**
 * Set the signed-in browser's active workspace and reload. The header
 * switcher is the production path; this mirrors the same call so tests
 * can position themselves into a particular workspace deterministically.
 */
export async function setActiveWorkspace(
  page: Page,
  organizationId: string,
): Promise<void> {
  await page.evaluate(async (orgId) => {
    const res = await fetch('/api/auth/organization/set-active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ organizationId: orgId }),
    });
    if (!res.ok) throw new Error(`set-active failed: ${res.status}`);
  }, organizationId);
  await reloadRetryingTransient(page);
}

/**
 * Enable experimental features (#155) for the signed-in user's *personal*
 * workspace, then reload so the layout recomputes the effective set. Most
 * specs run a fresh user in their personal workspace, which has no features by
 * default; gated affordances (Sailwave/finish-CSV import, FTP, ECHO, custom
 * NHC) only appear once enabled. Model B reads the active workspace's own
 * features, so writing them onto the personal org is enough — no club needed.
 */
export async function enableFeatures(
  page: Page,
  email: string,
  features: FeatureKey[],
): Promise<void> {
  const { db, close } = adminDb();
  try {
    const [u] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.email, email.toLowerCase()))
      .limit(1);
    if (!u) throw new Error(`enableFeatures: user "${email}" not found`);
    // Personal workspace slug convention: `u-${userId.slice(0, 16)}`
    // (personalWorkspaceSlug in lib/auth/require-workspace.ts).
    const slug = `u-${u.id.slice(0, 16)}`;
    await db
      .update(schema.organization)
      .set({ metadata: serializeOrgMetadata({ kind: 'personal', enabledFeatures: features, disabledFeatures: [], seededFeatureSamples: [] }) })
      .where(eq(schema.organization.slug, slug));
  } finally {
    await close();
  }
  await reloadRetryingTransient(page);
}

/**
 * Enable experimental features (#155) on an org (club) workspace by id.
 * The org-workspace counterpart of `enableFeatures` above; callers reload
 * affected pages themselves.
 */
/**
 * Rebuild a workspace's public site snapshot, which every `/p` page is served
 * from. The app refreshes it after each write it makes; a test that seeds
 * straight into the database must do so itself before visiting `/p`. Runs the
 * operator script, as the refresh module can't load in this process.
 */
export function refreshPublicSite(orgId: string): void {
  execFileSync('pnpm', ['-s', 'public-site:refresh:test', orgId], { stdio: 'pipe' });
}

export async function enableOrgFeatures(
  orgId: string,
  features: FeatureKey[],
): Promise<void> {
  const { db, close } = adminDb();
  try {
    await db
      .update(schema.organization)
      .set({ metadata: serializeOrgMetadata({ kind: 'club', enabledFeatures: features, disabledFeatures: [], seededFeatureSamples: [] }) })
      .where(eq(schema.organization.id, orgId));
  } finally {
    await close();
  }
}

/**
 * Add a competitor using the competitor form.
 * Assumes the page is on the Competitors tab with the Add form open or about to be opened.
 * If fleet is specified and multiple fleets exist, checks the fleet checkbox.
 */
export async function addCompetitor(
  page: Page,
  data: { sailNumber: string; name: string; boatClass?: string; crew?: string; club?: string; fleet?: string; ircTcc?: string; pyNumber?: string; nhcStartingTcf?: string; echoStartingTcf?: string },
): Promise<void> {
  await page.getByRole('button', { name: 'Add competitor' }).click();
  // Exact label: with the Alternative sail numbers field enabled, a substring
  // match on "Sail number" resolves to two inputs.
  await page.getByLabel('Sail number *').fill(data.sailNumber);
  await page.getByLabel('Competitor name').fill(data.name);
  if (data.boatClass) await page.getByLabel('Class', { exact: true }).fill(data.boatClass);
  if (data.crew) await page.getByLabel('Crew 1').fill(data.crew);
  if (data.club) await page.getByLabel('Club').fill(data.club);
  if (data.fleet) {
    // Multi-fleet series: the fleet checkboxes render once the fleets query
    // resolves. Auto-wait for the checkbox and check it — an earlier
    // `if (isVisible())` guard raced that query (the form opens before fleets
    // load), silently skipped the assignment, and the competitor fell back to
    // the first fleet. Only multi-fleet callers pass `fleet`.
    await page.getByRole('checkbox', { name: data.fleet }).check();
  }
  if (data.ircTcc) await page.getByLabel('IRC TCC', { exact: true }).fill(data.ircTcc);
  if (data.pyNumber) await page.getByLabel('PY number', { exact: true }).fill(data.pyNumber);
  if (data.nhcStartingTcf) await page.getByLabel('NHC starting TCF', { exact: true }).fill(data.nhcStartingTcf);
  if (data.echoStartingTcf) await page.getByLabel('ECHO starting handicap', { exact: true }).fill(data.echoStartingTcf);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: data.sailNumber })).toBeVisible();
}

/**
 * Open the Standings → Preview modal (#163), optionally switch to a named
 * fleet via the in-modal selector, and download that fleet's HTML. Returns the
 * triggered download. Replaces the old "Export HTML" button/dropdown flow.
 */
export async function downloadFleetHtml(page: Page, fleetName?: string): Promise<Download> {
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  // The iframe only mounts once buildFleetHtmlFiles resolves.
  await expect(dialog.locator('iframe')).toBeVisible();
  if (fleetName) {
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: fleetName }).click();
  }
  // Download is a menu (HTML / PDF); the HTML item triggers the file download.
  await dialog.getByRole('button', { name: 'Download' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'HTML' }).click(),
  ]);
  // Close so the helper can be called again (e.g. another fleet) from a clean
  // state. Wait for the Download menu to fully close first: an Escape pressed
  // while its dismissable layer is still tearing down is swallowed by the menu
  // and never reaches the dialog, leaving it open to block the next interaction.
  await expect(page.getByRole('menuitem', { name: 'HTML' })).toBeHidden();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  return download;
}

/**
 * Run a finish-mutating action and wait for it to fully persist (#169). The
 * race result page autosaves each finisher add / reorder / time edit / code set
 * as one or more PUT/POST writes to `…/finishes`. Waiting only on the
 * `autosave-status` pill is racy: it can read "All changes saved" from a *prior*
 * save in the window before this action's writes start. So gate on a matching
 * response (the front edge — a write definitely fired) and then drain the pill
 * (the back edge — every queued write settled). A single reorder or timed add
 * fires several PUTs; `waitForResponse` resolves on the first, the pill drain
 * covers the rest. Reads that rebuild from the server (Preview/export) then see
 * a fully-flushed race rather than dropping a row, time, or rating value.
 */
export async function settleFinish(page: Page, action: () => Promise<void>): Promise<void> {
  const isFinishWrite = (r: Response) =>
    /\/api\/v1\/races\/[^/]+\/finishes(\/[^/]+)?$/.test(new URL(r.url()).pathname) &&
    ['POST', 'PUT'].includes(r.request().method());
  await Promise.all([page.waitForResponse(isFinishWrite), action()]);
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');
}

/**
 * Reorder a sortable row by keyboard via its drag handle (dnd-kit's
 * KeyboardSensor): focus the handle, Space to pick up, arrow `steps` times,
 * Space to drop. Reliable in headless Playwright where pointer drags are flaky.
 *
 * Each step waits for dnd-kit to announce the drag's new position in its live
 * region rather than sleeping. An arrow doesn't always move the row at once:
 * when the target is past the middle of the viewport and the page can scroll,
 * the sensor smooth-scrolls the page instead and the row it is over changes
 * only as the scroll runs. Dropping on a timer then drops the row where it
 * started, as if the arrow had never been pressed.
 */
export async function keyboardReorder(
  page: Page,
  handle: Locator,
  key: 'ArrowUp' | 'ArrowDown',
  steps = 1,
): Promise<void> {
  // dnd-kit keeps its last announcement in the live region until the next, so
  // the text changing is the signal that a step has landed. Every sortable list
  // on the page has a region; only the one being dragged changes.
  const liveRegions = page.locator('[id^="DndLiveRegion-"]');
  const announcement = async () => (await liveRegions.allTextContents()).join('\n');

  await handle.focus();
  // Every keystroke below goes wherever focus actually is, so a handle that
  // didn't take focus — something else on the page claiming it back, a Radix
  // overlay still closing — has to fail here rather than as a silent no-move.
  await expect(handle).toBeFocused();
  await page.keyboard.press('Space'); // pick up
  await expect(handle).toHaveAttribute('aria-pressed', 'true');
  // The sensor starts listening for arrows on a timer after the pick-up, and
  // nothing on the page shows when it has; an arrow sent before then is lost.
  await page.waitForTimeout(100);
  for (let i = 0; i < steps; i++) {
    const before = await announcement();
    await page.keyboard.press(key);
    await expect
      .poll(
        async () => {
          const now = await announcement();
          return now !== before && /was moved over droppable area/.test(now);
        },
        { message: `the row to move on ${key} (step ${i + 1} of ${steps})` },
      )
      .toBe(true);
  }
  const beforeDrop = await announcement();
  await page.keyboard.press('Space'); // drop
  await expect
    .poll(
      async () => {
        const now = await announcement();
        return now !== beforeDrop && /was dropped over/.test(now);
      },
      { message: 'the row to be dropped' },
    )
    .toBe(true);
}

/**
 * Seed one as-published season ranking (#309) plus a ranking-only identity
 * for its first row — the archive-ingest shape, written directly so e2e can
 * exercise the display and career-arc surfaces without the CI pipeline.
 */
export async function seedAsPublishedRanking(
  workspaceId: string,
  opts: {
    name: string;
    slug: string;
    season: number;
    fleetLabel?: string;
    sailorName: string;
    sailorSlug: string;
  },
): Promise<void> {
  const { db, close } = adminDb();
  try {
    await db.insert(schema.competitorIdentities).values({
      id: crypto.randomUUID(),
      workspaceId,
      label: opts.sailorName,
      slug: opts.sailorSlug,
      managedBy: 'archive',
    });
    await db.insert(schema.asPublishedRankings).values({
      id: crypto.randomUUID(),
      workspaceId,
      name: opts.name,
      slug: opts.slug,
      season: opts.season,
      fleetLabel: opts.fleetLabel ?? null,
      ruleNote: 'Nationals (non-discardable) + best 2 of 4 regionals',
      source: {
        url: 'https://example.test/ranking',
        capturedAt: '2013-01-30',
        note: 'seeded for e2e',
      },
      table: {
        caption: 'Sailed: 5, Discards: 2, To count: 3',
        leadColumns: [{ key: 'club', label: 'Club' }],
        eventHeaders: [{ label: 'Leinsters' }, { label: 'Nationals' }],
        summaryColumns: [{ key: 'nett', label: 'Nett' }],
        rows: [
          {
            identity: opts.sailorSlug,
            rank: 1,
            rankLabel: '1st',
            name: opts.sailorName,
            leadCells: ['NYC'],
            eventCells: [{ text: '1.0' }, { text: '(2.0)', discard: true }],
            summaryCells: ['3.0'],
          },
          {
            identity: null,
            rank: 2,
            rankLabel: '2nd',
            name: 'Unlinked Sailor',
            leadCells: ['HYC'],
            eventCells: [{ text: '2.0' }, { text: '1.0' }],
            summaryCells: ['3.0'],
          },
        ],
      },
      rankedCount: 2,
      hash: crypto.randomUUID(),
      updatedBy: null,
    });
  } finally {
    await close();
  }
}

/**
 * Register an OAuth app straight into `oauth_client` (ADR-016), as
 * `pnpm oauth-client` would through the provider: a public outside app with
 * a loopback redirect, or the first-party CLI for the device grant. Returns
 * the client id.
 */
export async function registerOAuthClient(
  kind: 'app' | 'cli',
  redirectUri = 'http://127.0.0.1:9999/callback',
): Promise<string> {
  const clientId = crypto.randomUUID().replace(/-/g, '');
  const now = new Date();
  const { db, close } = adminDb();
  try {
    await db.insert(schema.oauthClient).values({
      id: randomId('oac'),
      clientId,
      name: kind === 'cli' ? 'Sail Scoring CLI' : 'Course plotter',
      redirectUris: kind === 'cli' ? [] : [redirectUri],
      scopes: ['read', 'races', 'publish', 'offline_access'],
      grantTypes:
        kind === 'cli'
          ? ['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token']
          : ['authorization_code', 'refresh_token'],
      responseTypes: kind === 'cli' ? [] : ['code'],
      tokenEndpointAuthMethod: 'none',
      applicationType: 'native',
      skipConsent: kind === 'cli',
      metadata: JSON.stringify({ firstParty: kind === 'cli' }),
      createdAt: now,
      updatedAt: now,
    });
  } finally {
    await close();
  }
  return clientId;
}

/**
 * Click a button on the OAuth workspace or consent page (ADR-016) until its
 * click has taken.
 *
 * Both pages arrive by a full navigation (`window.location.assign`), so the
 * button is server-rendered HTML for a moment before React hydrates it. A
 * click in that window has no handler to land on and is swallowed: the
 * button stays enabled and nothing is sent. The caller's next step, waiting
 * for the app's redirect, then times out (#742).
 *
 * When a hydrated click does land, the handler disables the button while it
 * works and the page then navigates away. So click again only while the
 * button is still there and enabled, and stop once it is busy or gone. The
 * button must still be enabled before each click, so a click that arrived
 * late is never sent a second time.
 */
export async function clickOAuthButton(button: Locator): Promise<void> {
  const ready = button.and(button.page().locator(':enabled'));
  // The page may still be loading; "gone" below must not mean "not here yet".
  await expect(ready).toBeVisible();
  await expect(async () => {
    if ((await ready.count()) > 0) await ready.click({ timeout: 1_000 });
    await expect(ready).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

/** Set the one ORC fleet's default scoring option in its rows dialog, from
 *  the Fleets card while it is open: how the rating is applied, then the
 *  course where it changes. */
export async function setFleetOrcOption(
  page: Page,
  { applied, course }: { applied: 'Time-on-time' | 'Time-on-distance' | 'Performance curves'; course?: string },
) {
  await page.locator('[data-testid^="orc-option-"]').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: applied, exact: true }).click();
  if (course) {
    await dialog.getByTestId('fleet-orc-course').click();
    await page.getByRole('option', { name: course, exact: true }).click();
  }
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

/** Open the series' Publishing tab, once it has loaded the publication. */
export async function openPublishingTab(page: Page): Promise<Locator> {
  await page.getByRole('navigation').getByRole('link', { name: 'Publishing', exact: true }).click();
  const tab = page.getByTestId('publishing-tab');
  await expect(tab.getByTestId('publication-address')).toBeVisible();
  return tab;
}

/** The Publish button of the Publishing tab or the Publish dialog, which says
 *  how many pages it will publish. */
export function publishButton(scope: Locator): Locator {
  return scope.getByRole('button', { name: /^Publish( \d+ pages?)?$/ });
}

/** The link to a live page on its row of the Publishing tab, by its URL. */
export function pageLink(tab: Locator, url: RegExp): Locator {
  return tab.getByTestId('page-list').getByRole('link', { name: url });
}

/** The URL the Publishing tab or the Publish dialog gives out: the one
 *  page's, or the event's where there are several. */
export function publicationLink(scope: Locator): Locator {
  return scope.getByTestId('publication-address').getByRole('link', { name: /\/p\// });
}

/** Choose an action from the menu on a page's row of the Publishing tab. */
export async function choosePageAction(tab: Locator, page: string, action: string): Promise<void> {
  await tab.getByRole('button', { name: `Actions for ${page}`, exact: true }).click();
  await tab.page().getByRole('menuitem', { name: action, exact: true }).click();
}

/** Set where a first publish goes, from the Publishing tab. */
export async function changeLocation(
  tab: Locator,
  { folder, season }: { folder?: string; season?: string },
): Promise<void> {
  await tab.getByRole('button', { name: 'Change URL…' }).click();
  const dialog = tab.page().getByRole('dialog', { name: 'Change URL' });
  if (season) await dialog.getByLabel('Season').selectOption(season);
  if (folder) await dialog.getByLabel('Folder').fill(folder);
  await dialog.getByRole('button', { name: 'Change URL' }).click();
  await expect(dialog).toBeHidden();
}

/** Set one page's URL segment, from its row on the Publishing tab. */
export async function changePageUrl(tab: Locator, page: string, segment: string): Promise<void> {
  await choosePageAction(tab, page, 'Change URL…');
  const dialog = tab.page().getByRole('dialog', { name: `Change ${page} URL` });
  await dialog.getByLabel('Page').fill(segment);
  await dialog.getByRole('button', { name: 'Change URL' }).click();
  await expect(dialog).toBeHidden();
}

/**
 * Make a series' first publish from its Publishing tab — in the season the
 * series dates to and the folder suggested by its name unless given — and
 * wait until it is published. Leaves the page on the Publishing tab.
 */
export async function publishFirstTime(
  page: Page,
  opts: { folder?: string; season?: string } = {},
): Promise<void> {
  const tab = await openPublishingTab(page);
  if (opts.folder || opts.season) await changeLocation(tab, opts);
  await publishButton(tab).click();
  await expect(tab.getByTestId('just-published')).toBeVisible();
}
