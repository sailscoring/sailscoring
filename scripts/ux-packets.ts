/**
 * Build review packets for the `ux-critic` subagent from the scenarios in
 * docs/design/ux/flows/publish-results.md:
 *
 *   pnpm db:up && pnpm db:migrate:test
 *   E2E_DISABLE_RATE_LIMIT=1 pnpm start:test   # in another terminal
 *   pnpm ux-packets                            # every scenario captured here
 *   pnpm ux-packets 1 9                        # or the ones named
 *
 * Each scenario gets a fresh user and its own series at each width, is set up
 * through the API, and is then walked through in the browser the way its
 * scorer would. The packet goes to `.ux-review/<name>/` (gitignored),
 * replacing the last one of that name: numbered screenshots, and a `task.md`
 * holding the scenario's text word for word, the route and the file list.
 *
 * Captions become part of what the critic reads. They say what the scorer
 * did, never what a screen is for or how it is meant to work.
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { chromium, devices, type Browser, type Locator, type Page } from '@playwright/test';

import { enableFeatures, signInFreshUser } from '../e2e/helpers';
import type { FeatureKey } from '../lib/features';

const ROOT = resolve(__dirname, '..');
const BASE = `http://localhost:${process.env.SS_APP_PORT ?? '3000'}`;
const SCENARIOS_DOC = join(ROOT, 'docs', 'design', 'ux', 'flows', 'publish-results.md');
const SAMPLES = join(ROOT, 'lib', 'sample-series');
const OUT = join(ROOT, '.ux-review');

const LEAGUE = 'Sample Tuesday Evening League 2026';

const WIDTHS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { ...devices['Pixel 7'], viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 },
} as const;
type Width = keyof typeof WIDTHS;

// ── Scenarios ────────────────────────────────────────────────────────────────

interface Walk {
  page: Page;
  email: string;
  /**
   * Capture what the scorer now sees, as one step of the route. A screen that
   * runs past the window is captured a window at a time, so what shows without
   * scrolling stays distinguishable; `firstScreenOnly` stops after the first,
   * for a long table the scenario isn't about.
   */
  step(name: string, caption: string, opts?: { firstScreenOnly?: boolean }): Promise<void>;
}

interface Scenario {
  /** The scenario's number in the doc. */
  number: number;
  /** The packet's directory name. */
  packet: string;
  walk(w: Walk): Promise<void>;
}

const SCENARIOS: Scenario[] = [
  {
    number: 1,
    packet: 'publish-1-tonights-results',
    async walk({ page, step }) {
      const id = await seriesIdByName(page, LEAGUE);
      // Published after Race 5; Race 6 entered since.
      const races = await getJson<{ id: string; raceNumber: number }[]>(page, `/api/v1/series/${id}/races`);
      const race6 = races.find((r) => r.raceNumber === 6);
      if (!race6) throw new Error('the sample league has no Race 6');
      const finishes = await getJson<unknown[]>(page, `/api/v1/races/${race6.id}/finishes`);
      await send(page, 'DELETE', `/api/v1/races/${race6.id}/finishes`);
      await publishFirst(page, id);
      await send(page, 'POST', `/api/v1/races/${race6.id}/finishes`, { finishes });

      await page.goto(`/series/${id}/races/${race6.id}`);
      await settle(page);
      await step('finish-sheet', 'The scorer has just entered the last finish of Race 6.', { firstScreenOnly: true });

      const dialog = await openPublishDialog(page);
      await step('publish-pressed', 'They press **Publish…** at the top of the page.');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });

      await pageStates(await openPublishingTab(page, id));
      await step(
        'publishing-tab-instead',
        'Not on the route: what they would see if they opened the **Publishing** tab instead of pressing **Publish…**.',
      );

      await page.goto(`/series/${id}/races/${race6.id}`);
      await settle(page);
      await openPublishDialog(page);
      await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
      await dialog
        .getByTestId(/^page-state-/)
        .filter({ hasText: 'Changed' })
        .first()
        .waitFor({ state: 'detached', timeout: 60_000 });
      await settle(page);
      await step('published', 'Back on the route: they press **Publish** in the dialog, and wait for it to finish.');
    },
  },
  {
    number: 7,
    packet: 'publish-7-first-publish-one-fleet',
    async walk({ page, step }) {
      const id = await importOneFleetSeries(page);
      await page.goto(`/series/${id}/standings`);
      await settle(page);
      await step('standings', 'The scorer has checked the standings.', { firstScreenOnly: true });

      await page.getByRole('button', { name: 'Publish…', exact: true }).click();
      await page.waitForURL(/\/publishing$/);
      const tab = page.getByTestId('publishing-tab');
      await pageStates(tab);
      await settle(page);
      await step('publish-pressed', 'They press **Publish…** at the top of the page, which brings them here.');

      await tab.getByRole('button', { name: 'Publish', exact: true }).click();
      await tab.getByTestId('publication-status').filter({ hasText: 'Published to' }).waitFor({ timeout: 60_000 });
      await pageStates(tab);
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await step('published', 'They press **Publish**, leaving everything else as it was, and wait for it to finish.');
    },
  },
  {
    number: 9,
    packet: 'publish-9-every-class-on-one-page',
    async walk({ page, email, step }) {
      await setFeatures(page, email, ['combined-pages']);
      const id = await seriesIdByName(page, LEAGUE);
      await publishFirst(page, id);

      await page.goto(`/series/${id}/standings`);
      await settle(page);
      await step('standings', 'The scorer opens the series and is on the standings.', { firstScreenOnly: true });

      const dialog = await openPublishDialog(page);
      await step(
        'publish-pressed-instead',
        'Not on the route: what they would see if they pressed **Publish…** at the top of the page first.',
      );
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });

      const tab = await openPublishingTab(page, id);
      await pageStates(tab);
      await step('publishing-tab', 'Back on the route: they open the **Publishing** tab.');

      await tab.getByRole('button', { name: '+ Add page' }).click();
      const editor = tab.getByTestId('combined-page-row');
      await editor.waitFor();
      await editor.scrollIntoViewIfNeeded();
      await settle(page);
      await step('add-page-pressed', 'They press **+ Add page**.');

      await editor.getByLabel('Combined page name').fill('IRC Overall');
      await editor.getByLabel('Combined page name').press('Enter');
      await editor.getByRole('button', { name: 'Choose fleets' }).click();
      // Each choice shows once it is saved, so click and wait, not check().
      for (const n of [1, 2, 3]) {
        const box = editor.getByRole('checkbox', { name: `Class ${n} IRC`, exact: true });
        await box.click();
        await editor.locator('input[type=checkbox]:checked').nth(n - 1).waitFor();
      }
      await settle(page);
      await editor.scrollIntoViewIfNeeded();
      await step('page-described', 'They name the page and choose the three IRC fleets.');

      await editor.getByRole('button', { name: 'Done' }).click();
      await settle(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await step('page-done', 'They press **Done** and go back to the top of the page.');

      const box = tab.getByRole('checkbox', { name: 'Publish IRC Overall', exact: true });
      if (!(await box.isChecked())) await box.check();
      await tab.getByRole('button', { name: 'Publish', exact: true }).click();
      await tab.getByTestId('page-state-IRC Overall').filter({ hasText: 'Up to date' }).waitFor({ timeout: 60_000 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await step('published', 'With **IRC Overall** ticked, they press **Publish** and wait for it to finish.');
    },
  },
];

// ── Setting a scenario up ────────────────────────────────────────────────────

async function getJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(path);
  if (!res.ok()) throw new Error(`GET ${path}: ${res.status()}`);
  return (await res.json()) as T;
}

async function send(page: Page, method: 'POST' | 'DELETE', path: string, data?: unknown): Promise<unknown> {
  const res = await page.request.fetch(path, { method, ...(data === undefined ? {} : { data }) });
  if (!res.ok()) throw new Error(`${method} ${path}: ${res.status()} ${await res.text()}`);
  return res.json().catch(() => null);
}

/** A sample series of the fresh user's workspace, seeded just after sign-in. */
async function seriesIdByName(page: Page, name: string): Promise<string> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const { items } = await getJson<{ items: { id: string; name: string }[] }>(page, '/api/v1/series');
    const found = items.find((s) => s.name === name);
    if (found) return found.id;
    await page.waitForTimeout(250);
  }
  throw new Error(`no series called “${name}”`);
}

async function setFeatures(page: Page, email: string, features: FeatureKey[]): Promise<void> {
  await enableFeatures(page, email, features);
  await settle(page);
}

/** The sample regatta with only its ILCA 6 fleet and first three races. */
async function importOneFleetSeries(page: Page): Promise<string> {
  type File = {
    series: Record<string, unknown>;
    fleets: { id: string }[];
    competitors: { id: string; fleetIds: string[] }[];
    races: { raceNumber: number; starts: { fleetIds: string[] }[]; finishes: { competitorId?: string }[] }[];
  };
  const file = JSON.parse(await readFile(join(SAMPLES, 'regatta.sailscoring'), 'utf8')) as File;
  const fleet = 'rf-ilca6';
  const competitors = file.competitors.filter((c) => c.fleetIds.includes(fleet));
  const ids = new Set(competitors.map((c) => c.id));
  const content = JSON.stringify({
    ...file,
    series: { ...file.series, name: 'ILCA 6 Spring Series 2026', enabledCompetitorFields: ['club'] },
    fleets: file.fleets.filter((f) => f.id === fleet),
    competitors,
    races: file.races
      .filter((r) => r.raceNumber <= 3)
      .map((r) => ({
        ...r,
        starts: r.starts.filter((s) => s.fleetIds.includes(fleet)),
        finishes: r.finishes.filter((f) => f.competitorId !== undefined && ids.has(f.competitorId)),
      })),
  });
  return ((await send(page, 'POST', '/api/v1/series/import', { content })) as { id: string }).id;
}

/** The series' first publish, made on the Publishing tab as suggested. */
async function publishFirst(page: Page, id: string): Promise<void> {
  const tab = await openPublishingTab(page, id);
  await tab.getByRole('button', { name: 'Publish', exact: true }).click();
  await tab.getByTestId('publication-status').filter({ hasText: 'Published to' }).waitFor({ timeout: 60_000 });
}

// ── Walking the route ────────────────────────────────────────────────────────

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(400);
}

/** The pages' states arrive after the rest of the tab or dialog. */
async function pageStates(within: Locator): Promise<void> {
  await within.getByTestId(/^page-state-/).first().waitFor({ timeout: 30_000 });
}

async function openPublishingTab(page: Page, id: string): Promise<Locator> {
  await page.goto(`/series/${id}/publishing`);
  const tab = page.getByTestId('publishing-tab');
  await tab.getByTestId('publication-status').waitFor({ timeout: 30_000 });
  await settle(page);
  return tab;
}

async function openPublishDialog(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Publish…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish results' });
  await dialog.waitFor();
  await pageStates(dialog);
  await settle(page);
  return dialog;
}

// ── Capturing ────────────────────────────────────────────────────────────────

/** Hide what gives away a throwaway local user: a club's scorer sees neither
 *  the personal-workspace banner nor a generated address or email. */
async function present(page: Page): Promise<void> {
  // Nothing looks pointed at that the scorer isn't pointing at.
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('[data-testid="personal-workspace-banner"]')) {
      el.style.display = 'none';
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent ?? '';
      const shown = text
        .replace(/\bu-[A-Za-z0-9]{16}\b/g, 'my-club')
        .replace(/[\w.-]+@sailscoring\.test/g, 'scorer@example.ie');
      if (shown !== text) n.textContent = shown;
    }
  });
}

/** What a screen can be scrolled through, a window at a time: the open
 *  dialog's own scrolling part if there is one, else the page. */
async function scrollBy(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const inside = dialog
      ? [dialog, ...dialog.querySelectorAll('*')].find(
          (el) =>
            el.scrollHeight > el.clientHeight + 8 && /auto|scroll/.test(getComputedStyle(el).overflowY),
        )
      : document.scrollingElement;
    if (!inside) return false;
    const before = inside.scrollTop;
    // A little less than a window, so nothing is cut in both captures.
    inside.scrollTop = before + inside.clientHeight * 0.9;
    return inside.scrollTop > before + 8;
  });
}

interface Shot {
  step: number;
  caption: string;
  files: string[];
}

async function capture(browser: Browser, scenario: Scenario, width: Width, dir: string): Promise<Shot[]> {
  const context = await browser.newContext({ baseURL: BASE, ...WIDTHS[width] });
  const page = await context.newPage();
  const shots: Shot[] = [];
  try {
    const email = await signInFreshUser(page, 'ux');
    await scenario.walk({
      page,
      email,
      step: async (name, caption, opts = {}) => {
        const step = shots.length + 1;
        const files: string[] = [];
        const most = opts.firstScreenOnly ? 1 : 4;
        for (let i = 1; i <= most; i++) {
          if (i > 1) {
            if (!(await scrollBy(page))) break;
            await page.waitForTimeout(300);
          }
          await present(page);
          const file = `${step}-${name}-${width}${i > 1 ? `-scrolled-${i - 1}` : ''}.png`;
          await page.screenshot({ path: join(dir, file) });
          files.push(file);
        }
        shots.push({ step, caption, files });
      },
    });
  } catch (err) {
    await page.screenshot({ path: join(dir, `failed-${width}.png`) }).catch(() => {});
    throw err;
  } finally {
    await context.close();
  }
  return shots;
}

/** The text under a scenario's heading, as the doc has it. */
async function scenarioText(number: number): Promise<{ title: string; body: string }> {
  const doc = await readFile(SCENARIOS_DOC, 'utf8');
  const match = new RegExp(`^### ${number}\\. (.+)\\n([\\s\\S]*?)(?=^#{2,3} |^---$)`, 'm').exec(doc);
  if (!match) throw new Error(`no scenario ${number} in ${SCENARIOS_DOC}`);
  return { title: match[1], body: match[2].trim() };
}

function taskFile(title: string, body: string, byWidth: Record<Width, Shot[]>): string {
  const route = byWidth.desktop.map((shot, i) => {
    const files = [...shot.files, ...byWidth.phone[i].files].map((f) => `   - \`${f}\``);
    return `${shot.step}. ${shot.caption}\n${files.join('\n')}`;
  });
  return `# ${title}

A single packet.

${body}

## Route and files

Each step was captured at desktop width (1440 by 900) and again on a phone
(390 wide). A file ending \`-scrolled\` shows more of the same screen, a
window further down. The series and its boats are sample data, and
\`my-club\` stands for the club's own name in addresses.

${route.join('\n')}
`;
}

async function main() {
  const requested = process.argv.slice(2).map(Number);
  const unknown = requested.filter((n) => !SCENARIOS.some((s) => s.number === n));
  if (unknown.length) {
    console.error(`Not captured yet: ${unknown.join(', ')}. Captured: ${SCENARIOS.map((s) => s.number).join(', ')}`);
    process.exit(1);
  }
  const toRun = requested.length ? SCENARIOS.filter((s) => requested.includes(s.number)) : SCENARIOS;
  const browser = await chromium.launch();
  // Every scenario and width has a user and series of its own, so they can
  // all run at once.
  const build = async (scenario: Scenario): Promise<boolean> => {
    const { title, body } = await scenarioText(scenario.number);
    const dir = join(OUT, scenario.packet);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    const [desktop, phone] = await Promise.allSettled([
      capture(browser, scenario, 'desktop', dir),
      capture(browser, scenario, 'phone', dir),
    ]);
    if (desktop.status === 'fulfilled' && phone.status === 'fulfilled') {
      await writeFile(join(dir, 'task.md'), taskFile(title, body, { desktop: desktop.value, phone: phone.value }));
      console.log(`✓ ${scenario.number}. ${title}: ${dir}`);
      return true;
    }
    for (const [width, result] of Object.entries({ desktop, phone })) {
      if (result.status === 'rejected') console.error(`✗ ${scenario.number}. ${title}, ${width}: ${result.reason}`);
    }
    return false;
  };
  let failed = false;
  try {
    failed = (await Promise.all(toRun.map(build))).includes(false);
  } finally {
    await browser.close();
  }
  if (failed) process.exit(1);
}

void main();
