/**
 * Build review packets for the `ux-critic` subagent from the scenarios in
 * docs/design/ux/flows/:
 *
 *   pnpm db:up && pnpm db:migrate:test
 *   E2E_DISABLE_RATE_LIMIT=1 pnpm start:test   # in another terminal
 *   pnpm ux-packets publish-results            # every scenario captured here
 *   pnpm ux-packets publish-results 1 9        # or the ones named
 *
 * Each scenario gets a fresh user and its own series at each width, is set up
 * through the API, and is then walked through in the browser the way its
 * scorer would. The packet goes to `.ux-review/<name>/` (gitignored),
 * replacing the last one of that name: numbered screenshots, and a `task.md`
 * holding the scenario's text word for word, the route and the file list.
 *
 * Captions become part of what the critic reads. They say what the scorer
 * did, never what a screen is for or how it is meant to work.
 *
 * A new area of the app gets a doc in docs/design/ux/flows/ and a file of the
 * same name in scripts/ux/flows/, listed in FLOWS below.
 */

import { join } from 'node:path';

import { chromium, type Browser, type Page } from '@playwright/test';

import { publishResults } from './flows/publish-results';
import { captureScreen, freshDir, scenarioText, signIn, writeTask, type Shot, type Width } from './kit';

export interface Walk {
  page: Page;
  email: string;
  /**
   * Capture what the scorer now sees, as one step of the route. A screen that
   * runs past the window is captured a window at a time; `firstScreenOnly`
   * stops after the first, for a long table the scenario isn't about.
   */
  step(name: string, caption: string, opts?: { firstScreenOnly?: boolean }): Promise<void>;
}

export interface Scenario {
  /** The scenario's number in the doc. */
  number: number;
  /** The packet's directory name. */
  packet: string;
  walk(w: Walk): Promise<void>;
}

export interface Flow {
  /** The doc's name in docs/design/ux/flows/, without `.md`. */
  name: string;
  scenarios: Scenario[];
}

const FLOWS: Flow[] = [publishResults];

async function capture(browser: Browser, scenario: Scenario, width: Width, dir: string): Promise<Shot[]> {
  const { page, email } = await signIn(browser, width);
  const shots: Shot[] = [];
  try {
    await scenario.walk({
      page,
      email,
      step: async (name, caption, opts = {}) => {
        const step = shots.length + 1;
        const files = await captureScreen(page, dir, { step, name, width, most: opts.firstScreenOnly ? 1 : 4 });
        shots.push({ step, caption, files });
      },
    });
  } catch (err) {
    await page.screenshot({ path: join(dir, `failed-${width}.png`) }).catch(() => {});
    throw err;
  } finally {
    await page.context().close();
  }
  return shots;
}

async function build(browser: Browser, flow: Flow, scenario: Scenario): Promise<boolean> {
  const text = await scenarioText(flow.name, scenario.number);
  const dir = await freshDir(scenario.packet);
  const [desktop, phone] = await Promise.allSettled([
    capture(browser, scenario, 'desktop', dir),
    capture(browser, scenario, 'phone', dir),
  ]);
  if (desktop.status === 'fulfilled' && phone.status === 'fulfilled') {
    await writeTask(dir, text, { desktop: desktop.value, phone: phone.value });
    console.log(`✓ ${scenario.number}. ${text.title}: ${dir}`);
    return true;
  }
  for (const [width, result] of Object.entries({ desktop, phone })) {
    if (result.status === 'rejected') console.error(`✗ ${scenario.number}. ${text.title}, ${width}: ${result.reason}`);
  }
  return false;
}

async function main() {
  const [name, ...numbers] = process.argv.slice(2);
  const flow = FLOWS.find((f) => f.name === name);
  if (!flow) {
    console.error(`Name a flow: ${FLOWS.map((f) => f.name).join(', ')}`);
    process.exit(1);
  }
  const requested = numbers.map(Number);
  const captured = flow.scenarios.map((s) => s.number);
  const unknown = requested.filter((n) => !captured.includes(n));
  if (unknown.length) {
    console.error(`Not captured yet: ${unknown.join(', ')}. Captured: ${captured.join(', ')}`);
    process.exit(1);
  }
  const toRun = flow.scenarios.filter((s) => requested.length === 0 || requested.includes(s.number));
  const browser = await chromium.launch();
  try {
    // Every scenario and width has a user and series of its own, so they can
    // all run at once.
    const done = await Promise.all(toRun.map((s) => build(browser, flow, s)));
    if (done.includes(false)) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

void main();
