/**
 * Capture feature screenshots for the marketing site and help docs, driven by
 * the inventory in docs/design/feature-inventory.md. Each shot in the registry
 * below is keyed by a slug and states the inventory row it illustrates; run
 * them all or name the ones you want:
 *
 *   pnpm feature-shots                       # every registered shot
 *   pnpm feature-shots publish-dialog redress
 *
 * Output: full-resolution PNGs to screenshots/features/ (gitignored), and
 * web-ready WebPs (2000px wide, matching the existing marketing shots) to the
 * marketing repo at ../sailscoring.ie/public/screenshots/features/. Override
 * with SCREENSHOT_OUT / WEBP_OUT.
 *
 * ── TWO MODES ──────────────────────────────────────────────────────────────
 * Local (preferred, fully reproducible):
 *
 *   pnpm db:up && pnpm db:migrate:test
 *   pnpm start:test          # in another terminal; builds, then serves
 *   pnpm feature-shots:local
 *
 * Signs a fresh user in through the local magic-link stub (the same
 * tests/.magic-links.log flow the e2e suite uses), which arrives with the
 * seeded sample series. Each run is a fresh sign-in, and magic links are
 * rate-limited to 5 per 10 minutes per IP (lib/auth.ts) — the e2e webServer
 * avoids this with E2E_DISABLE_RATE_LIMIT=1, so after a burst of runs either
 * restart `pnpm start:test` with that set, or clear the counter:
 *
 *   pnpm db:psql:test -c 'DELETE FROM rate_limit;' Because the data is disposable, local mode also does
 * one piece of prep the shots need: it actually publishes the sample series
 * (right after capturing the pristine publish dialog) so the public
 * publication-tree pages exist.
 *
 * Production (`pnpm feature-shots`) runs against the live app with the saved
 * session at scripts/.auth/app.json, shared with scripts/screenshots.ts. To
 * (re)create it:
 *
 *   npx playwright codegen --save-storage=scripts/.auth/app.json \
 *     https://app.sailscoring.ie/sign-in
 *
 * A run whose shots are all marked `signedOut` (public pages only, such as
 * `public-directory`) skips the session and the workspace switch.
 *
 * ── READ-ONLY AGAINST PRODUCTION ───────────────────────────────────────────
 * In production mode, captures may open dialogs, menus, and dropdowns, and
 * may type into a dialog to make it show a preview — but must NEVER commit
 * anything: no Save, Add, Create, Publish, or Delete. Every dialog is
 * dismissed with Escape. Mutations (like the publish prep above) must be
 * gated on LOCAL. Keep it that way when adding shots.
 *
 * ── DATA ───────────────────────────────────────────────────────────────────
 * Shots are framed against the sample series in the personal workspace
 * (WORKSPACE_NAME / SERIES_NAME to override). Note the script switches the
 * account's active workspace, like an org run of scripts/screenshots.ts does.
 * A shot whose flow can't be satisfied by the data it finds fails on its own;
 * the run continues and reports which shots need attention.
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, access, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';

import { chromium, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import sharp from 'sharp';

import * as schema from '../lib/db/schema';
import { type FeatureKey } from '../lib/features';
import { VOCABULARIES, capitaliseStage, type VocabularyKey } from '../lib/split-fleets';
import { setOrgFeature } from './provision-org';

// ── Config ───────────────────────────────────────────────────────────────────

/** `--local`: capture from a locally running `pnpm start:test` server with a
 *  fresh throwaway user instead of the saved production session. */
const LOCAL = process.argv.includes('--local');

const BASE =
  process.env.SCREENSHOT_BASE_URL ??
  (LOCAL
    ? `http://localhost:${process.env.SS_APP_PORT ?? '3000'}`
    : 'https://app.sailscoring.ie');
const AUTH_STATE = resolve(__dirname, '.auth', 'app.json');

const PNG_OUT =
  process.env.SCREENSHOT_OUT ?? resolve(__dirname, '..', 'screenshots', 'features');
const WEBP_OUT =
  process.env.WEBP_OUT ??
  resolve(__dirname, '..', '..', 'sailscoring.ie', 'public', 'screenshots', 'features');
/** The in-app help docs embed the same captures at a lighter width (the help
 *  column is ~672px, so 1400px covers retina). */
const HELP_OUT =
  process.env.HELP_WEBP_OUT ?? resolve(__dirname, '..', 'public', 'help', 'shots');

const WORKSPACE_NAME = process.env.WORKSPACE_NAME ?? 'My Workspace';
const SERIES_NAME = process.env.SERIES_NAME ?? 'Sample Tuesday Evening League 2026';

/** Same frame as scripts/screenshots.ts: retina-crisp desktop. */
const VIEWPORT = { width: 1440, height: 900 };
const SCALE = 2;
/** Marketing images ship at this width (see the existing five). */
const WEBP_WIDTH = 2000;

// ── Shot registry ────────────────────────────────────────────────────────────

interface ShotContext {
  page: Page;
  /** Anonymous context for public (signed-out) captures. */
  anon: BrowserContext;
  /** Resolved id of SERIES_NAME, fetched lazily on first use. */
  seriesId(): Promise<string>;
  shot(
    name: string,
    opts?: {
      fullPage?: boolean;
      page?: Page;
      /** Written for the help docs only — a capture the marketing site has
       *  no use for, such as a second view of a feature it already shows. */
      helpOnly?: boolean;
    },
  ): Promise<void>;
}

interface Shot {
  /** Matches the feature's slug-ish name in docs/design/feature-inventory.md. */
  slug: string;
  /** Inventory group, for the run report. */
  group: string;
  /** Uses only the anonymous context. A production run made up entirely of
   *  such shots needs no saved session, so it can run from any machine. */
  signedOut?: boolean;
  capture(ctx: ShotContext): Promise<void>;
}

const SHOTS: Shot[] = [
  {
    // Inventory: Series list, categories, ordering.
    slug: 'series-list',
    group: 'Running a series',
    async capture({ page, shot }) {
      await page.goto(`${BASE}/`);
      await settle(page);
      await shot('series-list.png');
    },
  },
  {
    // Inventory: Competitor list and fields.
    slug: 'competitor-list',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      await shot('competitor-list.png');
    },
  },
  {
    // Inventory: Alternative sail numbers. The competitor dialog carries the
    // field; the finish-row tag needs a race entered under one, which the
    // sample series doesn't have, so this shows the entry side.
    slug: 'alternative-sail-numbers',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      await page
        .getByRole('heading', { name: 'Competitor fields' })
        .locator('..')
        .getByRole('button', { name: 'Edit ▸' })
        .click();
      await page.getByRole('checkbox', { name: 'Alternative sail numbers' }).check();
      await page.getByRole('button', { name: 'Done' }).click();
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      await page.getByRole('cell', { name: 'IRL2046' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByLabel('Alternative sail numbers').fill('IRL 99, 7');
      await settle(page);
      await shot('alternative-sail-numbers.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Excluded competitors. Ticks the first row's Excluded box so
    // the muted row, the column heading, and the header count all sit in one
    // frame at the top of the page, then unticks it — the sample series is
    // left as it was.
    slug: 'excluded-competitors',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      const box = page.getByRole('checkbox', { name: 'Excluded from the series' }).first();
      await box.check();
      await page.getByText(/· 1 excluded/).waitFor();
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      await shot('excluded-competitors.png');
      await box.uncheck();
      await page.getByText(/· 1 excluded/).waitFor({ state: 'hidden' });
    },
  },
  {
    // Inventory: Sorting the competitor list. Stacks two keys so the shot
    // shows the position badges, which are the part that needs explaining.
    slug: 'competitor-sorting',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      await page.getByRole('columnheader', { name: 'Club' }).getByRole('button').click();
      await page
        .getByRole('columnheader', { name: 'Sail no.' })
        .getByRole('button')
        .click({ modifiers: ['Shift'] });
      await settle(page);
      await shot('competitor-sorting.png');
    },
  },
  {
    // Inventory: Adding races, bulk add. Fills the generator dialog to make
    // the date preview render, then Escapes without creating anything.
    slug: 'add-races-bulk',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/races`);
      await settle(page);
      await page.getByRole('button', { name: 'More add-race options' }).click();
      await page.getByRole('menuitem', { name: 'Add multiple races…' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByText('Add multiple races').waitFor();
      await dialog.getByLabel('First race date').fill('2026-11-08'); // a Sunday
      await dialog.getByLabel('Races each day').fill('3');
      await dialog.getByRole('spinbutton', { name: 'Number of race days' }).fill('4');
      await dialog.getByText('12 races on 4 days will be created:').waitFor();
      await shot('add-races-bulk.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Importing a race schedule — the preview of a spreadsheet
    // schedule, cancelled before anything is created.
    slug: 'schedule-import',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'schedule-import');
      await page.goto(`${BASE}/series/${await seriesId()}/races`);
      await settle(page);
      const csv = [
        'Race,Date,Name,Class 1 IRC,Class 1 ECHO,Class 2 IRC,Class 2 ECHO,Class 3 IRC,Class 3 ECHO',
        '1,Sat 5 Sep 2026,Autumn League,10:55,10:55,11:00,11:00,11:05,11:05',
        '2,Sat 5 Sep 2026,Autumn League,ASAP,ASAP,ASAP,ASAP,—,—',
        '3,Sat 12 Sep 2026,Autumn League,10:55,10:55,11:00,11:00,11:05,11:05',
        '4,Sat 26 Sep 2026,Round the Island,10:30,10:30,10:30,10:30,10:40,10:40',
        '5,Sat 3 Oct 2026,Autumn League,10:55,10:55,11:00,11:00,11:05,11:05',
        '6,Sat 3 Oct 2026,Autumn League,ASAP,ASAP,ASAP,ASAP,—,—',
      ].join('\n');
      await page.getByTestId('schedule-import-input').setInputFiles({
        name: 'autumn-league.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csv),
      });
      await page.getByRole('heading', { name: /map columns/i }).waitFor();
      await page.getByRole('button', { name: /Preview \d+ rows/i }).click();
      await page.getByRole('heading', { name: /confirm schedule import/i }).waitFor();
      await settle(page);
      await shot('schedule-import.png');
      await page.keyboard.press('Escape');
    },
  },
  {
    // Inventory: Result codes — the grouped dropdown on a non-finisher.
    slug: 'result-codes',
    group: 'Entering results',
    async capture({ page, seriesId, shot }) {
      // Race 2 of the sample carries a DNF, so its non-finisher list is live.
      await openRace(page, await seriesId(), 2);
      const rows = page.getByTestId(/^non-finisher-/);
      const count = await rows.count();
      if (count === 0) throw new Error('the race has no non-finisher rows to open a code dropdown on');
      // Frame the non-finisher panel, then open the dropdown and ring it.
      await scrollTo(page.getByText('Non-finishers', { exact: false }).first());
      const combo = rows.first().getByRole('combobox');
      await combo.click();
      const listbox = page.getByRole('listbox');
      await listbox.waitFor();
      await highlight(listbox);
      await shot('result-codes.png');
      await page.keyboard.press('Escape');
    },
  },
  {
    // Inventory: Redress — the RRS A9 dialog, opened from a finisher's row
    // actions and dismissed without saving.
    slug: 'redress',
    group: 'Entering results',
    async capture({ page, seriesId, shot }) {
      await openRace(page, await seriesId(), 1);
      await page.getByRole('button', { name: /^Row actions for / }).first().click();
      await page.getByRole('menuitem', { name: /redress/i }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await settle(page);
      await shot('redress.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: One-click publish — the Publishing tab of a published
    // multi-fleet series, one page changed since it was published. In local
    // mode this makes the first publish the later shots rely on, and the
    // change, undone afterwards; in production it only looks.
    slug: 'publishing-tab',
    group: 'Publishing',
    async capture({ page, seriesId, shot }) {
      const id = await seriesId();
      if (LOCAL) await publishSeriesOnce(page, id);
      const frame = async () => {
        const tab = await openPublishingTab(page, id);
        await tab.getByTestId(/^page-state-/).first().waitFor();
        await settle(page);
        await shot('publishing-tab.png');
      };
      if (LOCAL) await withOneFleetChanged(page, id, frame);
      else await frame();
    },
  },
  {
    // Inventory: One-click publish — the race-day dialog over a published
    // series, the one changed page ticked. Escapes without publishing.
    slug: 'publish-dialog',
    group: 'Publishing',
    async capture({ page, seriesId, shot }) {
      const id = await seriesId();
      if (LOCAL) await publishSeriesOnce(page, id);
      const frame = async () => {
        await page.goto(`${BASE}/series/${id}/standings`);
        await settle(page);
        await page.getByRole('button', { name: 'Publish…', exact: true }).click();
        const dialog = page.getByRole('dialog');
        await dialog.waitFor();
        // The ticks follow the page states, which arrive after the dialog;
        // the pages with nothing to publish then say so.
        await dialog.getByTestId(/^page-state-/).first().waitFor();
        await settle(page);
        await shot('publish-dialog.png');
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' }).catch(() => {});
      };
      if (LOCAL) await withOneFleetChanged(page, id, frame);
      else await frame();
    },
  },
  {
    // Inventory: One-click publish — a race's finish sheet, the series header
    // saying there are changes to publish. The app checks up to half a minute
    // after it last did, hence the wait.
    slug: 'publish-line',
    group: 'Publishing',
    async capture({ page, seriesId, shot }) {
      const id = await seriesId();
      if (LOCAL) await publishSeriesOnce(page, id);
      const frame = async () => {
        await openRace(page, id, 1);
        await page
          .getByTestId('publish-line')
          .getByRole('status')
          .filter({ hasText: 'Changes not published' })
          .waitFor({ timeout: 45_000 });
        await shot('publish-line.png');
      };
      if (LOCAL) await withOneFleetChanged(page, id, frame);
      else await frame();
    },
  },
  {
    // Inventory: The publication tree — the workspace's public index, found
    // via the in-app Published tab and captured signed-out, full page.
    slug: 'publication-tree',
    group: 'Publishing',
    async capture({ page, anon, shot }) {
      if (LOCAL) {
        // Give the index a second event: publish the other seeded sample too.
        await publishSeries(page, 'Sample Junior Regatta 2026');
      }
      await page.goto(`${BASE}/workspace/published`);
      await settle(page);
      const href = await page
        .locator('a[href*="/p/"]')
        .first()
        .getAttribute('href', { timeout: 10_000 });
      if (!href) throw new Error('no published page link found on /workspace/published');
      const ws = new URL(href, BASE).pathname.split('/')[2];
      const pub = await anon.newPage();
      await pub.goto(`${BASE}/p/${ws}`);
      await settle(pub);
      await shot('publication-tree.png', { fullPage: true, page: pub });
      await pub.close();
    },
  },

  {
    // Inventory: Category pages — one category's events across every season.
    // Production captures the live archive this was built for (Royal Cork's
    // Cork Weeks, 2004 on), signed out. Local mode has no archive: it
    // publishes both seeded samples, which share the seeded "Samples"
    // category, and captures that category's page.
    slug: 'category-pages',
    group: 'Publishing',
    // Production needs no session: it captures a public page only.
    signedOut: true,
    async capture({ page, anon, shot }) {
      let href: string;
      if (LOCAL) {
        for (const name of ['Sample Tuesday Evening League 2026', 'Sample Junior Regatta 2026']) {
          await publishSeriesOnce(page, name);
        }
        await page.goto(`${BASE}/workspace`);
        await settle(page);
        const link = page.getByRole('link', { name: 'Samples — open its public page' });
        const found = await link.getAttribute('href', { timeout: 10_000 });
        if (!found) throw new Error('no public page link for the Samples category');
        href = found;
      } else {
        href = '/p/rcyc/-/cork-week';
      }
      const pub = await anon.newPage();
      await pub.goto(new URL(href, BASE).toString());
      await settle(pub);
      await shot('category-pages.png', { page: pub, helpOnly: true });
      await pub.close();
    },
  },

  // ── Batch 2 ────────────────────────────────────────────────────────────────
  // Registry order matters within a full run: the feature-toggles shot below
  // switches the batch's self-service gates on, so it (and everything gated)
  // comes after the ungated batch-1 shots, which capture the default UI.
  {
    // Inventory: Feature toggles — doubles as the prep that enables the
    // gates the rest of this batch needs.
    slug: 'feature-toggles',
    group: 'Collaboration and accounts',
    async capture({ page, shot }) {
      for (const key of BATCH_GATES) await ensureFeature(page, key);
      await page.goto(`${BASE}/workspace`);
      await settle(page);
      await page
        .getByTestId(`feature-toggle-${BATCH_GATES[0]}`)
        .scrollIntoViewIfNeeded()
        .catch(() => {});
      await shot('feature-toggles.png');
    },
  },
  {
    // Inventory: Series creation — the wizard filled in, nothing submitted.
    slug: 'series-creation',
    group: 'Running a series',
    async capture({ page, shot }) {
      await page.goto(`${BASE}/`);
      await settle(page);
      await page.getByRole('link', { name: 'New series' }).click();
      await settle(page);
      const name = page.getByLabel('Name');
      if (await name.isVisible().catch(() => false)) await name.fill('Autumn League 2026');
      const venue = page.getByLabel('Venue');
      if (await venue.isVisible().catch(() => false)) await venue.fill('Howth Yacht Club');
      await shot('series-creation.png');
    },
  },
  {
    // Inventory: Fleets — the Settings card summarising fleets and their
    // scoring systems.
    slug: 'fleets',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      await openCardEdit(page, 'Fleets');
      await page.getByTestId('fleet-row').first().waitFor();
      await scrollTo(page.getByText('Fleets', { exact: true }).first());
      await shot('fleets.png');
    },
  },
  {
    // Inventory: Start sequences — the editor open on the sample's three
    // staggered class starts.
    slug: 'start-sequences',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      await openCardEdit(page, 'Fleets');
      // The sample carries per-race starts but no series default, so build
      // the classic three-class sequence in the editor — shown, not saved.
      const editor = page.getByText('Default start sequence').locator('..');
      for (let n = 1; n <= 3; n++) {
        await editor.getByRole('button', { name: '+ Add start group' }).click();
        await editor.getByRole('combobox').last().click();
        await page.getByRole('option', { name: `Class ${n} IRC` }).click();
        await editor.getByRole('combobox').last().click();
        await page.getByRole('option', { name: `Class ${n} ECHO` }).click();
        if (n > 1) await editor.locator('input[type="number"]').last().fill('5');
      }
      await editor.getByText(/min after Start 2/).waitFor();
      await scrollTo(page.getByText('Default start sequence', { exact: false }).first());
      await shot('start-sequences.png');
    },
  },
  {
    // Inventory: Discard rules — the Scoring card with the sample's rule.
    slug: 'discard-rules',
    group: 'Scoring correctness',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      await openCardEdit(page, 'Scoring');
      await scrollTo(page.getByText('Scoring', { exact: true }).first());
      await shot('discard-rules.png');
    },
  },
  {
    // Inventory: Sub-series — the Races tab of the demo the gate seeds.
    slug: 'sub-series',
    group: 'Running a series',
    async capture({ page, shot }) {
      await ensureFeature(page, 'sub-series');
      await page.goto(`${BASE}/`);
      await settle(page);
      await page.getByRole('link', { name: 'Sample Club League 2026' }).click({ timeout: 30_000 });
      await page.waitForURL(/\/series\/[^/]+/);
      await page.getByRole('navigation').getByRole('link', { name: 'Races' }).click();
      await page.getByRole('button', { name: 'New sub-series' }).waitFor();
      await settle(page);
      await shot('sub-series.png');
    },
  },
  {
    // Inventory: Follow-on series — the create dialog, cancelled unsaved.
    slug: 'follow-on-series',
    group: 'Running a series',
    async capture({ page, shot }) {
      await page.goto(`${BASE}/`);
      await settle(page);
      await page.getByRole('button', { name: `Actions for ${SERIES_NAME}` }).click();
      await page.getByRole('menuitem', { name: 'Create follow-on series…' }).click();
      await page.getByLabel('Name').waitFor();
      await settle(page);
      await shot('follow-on-series.png');
      await page.keyboard.press('Escape');
    },
  },
  {
    // Inventory: Race conditions and management team — the record dialog
    // filled in but never saved.
    slug: 'race-management',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'race-management-metadata');
      await openRace(page, await seriesId(), 1);
      await page.getByTestId('race-metadata').click();
      const dialog = page.getByTestId('race-metadata-dialog');
      await dialog.waitFor();
      await dialog.getByLabel('Minimum wind speed in knots').fill('12');
      await dialog.getByLabel('Maximum wind speed in knots').fill('18');
      await dialog.getByTestId('race-conditions-notes').fill('Windward-leeward, ebb tide');
      await dialog.getByTestId('race-add-official').click();
      await dialog.getByLabel('Name for team member 1').fill('Jane Smith');
      await shot('race-management.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Scoring penalties — the ZFP/SCP/DPI editor on a finisher.
    slug: 'scoring-penalties',
    group: 'Entering results',
    async capture({ page, seriesId, shot }) {
      await openRace(page, await seriesId(), 1);
      await page.getByRole('button', { name: /^Row actions for / }).first().click();
      await page.getByRole('menuitem', { name: 'Set scoring penalty' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      // Show a penalty actually chosen, not the "No penalty" default.
      await dialog.getByRole('combobox').click();
      await page.getByRole('option', { name: /SCP/ }).click();
      await settle(page);
      await shot('scoring-penalties.png');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Start check-in — the sample race's 45 checked-in boats.
    slug: 'start-check-in',
    group: 'Entering results',
    async capture({ page, seriesId, shot }) {
      await openRace(page, await seriesId(), 1);
      await page.getByRole('button', { name: /Start check-in/ }).click();
      await settle(page);
      await shot('start-check-in.png');
    },
  },
  {
    // Inventory: Finish-sheet import — the confirm step of a CSV import,
    // cancelled before it replaces anything.
    slug: 'finish-sheet-import',
    group: 'Entering results',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'csv-finish-import');
      await openRace(page, await seriesId(), 3);
      const csv = [
        'sailNumber,finishTime,resultCode',
        'IRL2046,19:38:12,',
        'IRL7887,19:40:41,',
        'IRL3429,19:41:57,',
        'IRL32032,19:43:05,',
        'IRL2237,,DNF',
      ].join('\n');
      await page.getByTestId('finish-sheet-csv-input').setInputFiles({
        name: 'race-3-finish-sheet.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csv),
      });
      await page.getByRole('heading', { name: /map columns/i }).waitFor();
      await page.getByRole('button', { name: /Preview \d+ rows/i }).click();
      await page.getByRole('heading', { name: /confirm finish sheet import/i }).waitFor();
      await settle(page);
      await shot('finish-sheet-import.png');
      await page.keyboard.press('Escape');
    },
  },
  {
    // Inventory: Per-fleet race exclusion — the column-header menu naming
    // the underlying race.
    slug: 'race-exclusion',
    group: 'Reading and checking',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/standings`);
      await settle(page);
      await page
        .getByRole('table')
        .first()
        .getByRole('button', { name: 'R5', exact: true })
        .click();
      await page.getByRole('menuitem', { name: 'Exclude from this fleet' }).waitFor();
      await shot('race-exclusion.png');
      await page.keyboard.press('Escape');
    },
  },
  {
    // Inventory: IRC — the Update-handicaps dialog on the worldwide rating
    // list, previewed only. Needs network to fetch the list; matches are the
    // sample's realistic Irish sail numbers.
    slug: 'update-handicaps-irc',
    group: 'Rating and handicap systems',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      await page.getByRole('button', { name: 'Update handicaps' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByText(/IRC TCC/i).first().click();
      await dialog.getByRole('button', { name: 'Next' }).click();
      await dialog.getByText(/Preview:/i).waitFor({ timeout: 90_000 });
      await settle(page);
      await shot('update-handicaps-irc.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: YTC — the Update-handicaps dialog on the RORC's YTC listing,
    // previewed only, for a Cruisers YTC fleet of Mayo Sailing Club's boats
    // entered as the club enters them, by bare sail number. Needs network to
    // fetch the listing; one boat already carries the number it raced the
    // spring on, so the preview shows a reissued certificate's change.
    slug: 'update-handicaps-ytc',
    group: 'Rating and handicap systems',
    async capture({ page, shot }) {
      await ensureFeature(page, 'ytc');
      const id = await importYtcSample(page);
      await page.goto(`${BASE}/series/${id}/competitors`);
      await settle(page);
      await page.getByRole('button', { name: 'Update handicaps' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByText('YTC numbers', { exact: true }).click();
      await dialog.getByRole('button', { name: 'Next' }).click();
      await dialog.getByText(/Preview:/i).waitFor({ timeout: 90_000 });
      await settle(page);
      await shot('update-handicaps-ytc.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Rating transparency — a published ECHO page with the
    // calculation columns revealed.
    slug: 'rating-transparency',
    group: 'Rating and handicap systems',
    async capture({ page, anon, shot }) {
      // Find the fleet page from the public workspace index, where each event
      // row links its results tables.
      await page.goto(`${BASE}/workspace/published`);
      await settle(page);
      const anyHref = await page
        .locator('a[href*="/p/"]')
        .first()
        .getAttribute('href', { timeout: 10_000 });
      if (!anyHref) throw new Error('no published pages found');
      const ws = new URL(anyHref, BASE).pathname.split('/')[2];
      const pub = await anon.newPage();
      await pub.goto(`${BASE}/p/${ws}`);
      await settle(pub);
      const echoHref = await pub
        .locator('a[href*="class-1-echo"]')
        .first()
        .getAttribute('href', { timeout: 10_000 });
      if (!echoHref) throw new Error('no class-1-echo link on the public index');
      await pub.goto(new URL(echoHref, BASE).toString());
      await settle(pub);
      await pub.getByText('Show ECHO rating calculations').click();
      await pub.getByText('New H', { exact: true }).first().scrollIntoViewIfNeeded();
      await settle(pub);
      await shot('rating-transparency.png', { page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: ORC — the published performance-curve race table of the
    // seeded demo: the audit header (constructed course, scoring wind and
    // its source, scratch allowance) and the ToD and Implied wind columns,
    // with the course and its legs folded away under Show course.
    slug: 'orc',
    group: 'Rating and handicap systems',
    async capture({ page, anon, shot }) {
      await ensureFeature(page, 'orc');
      if (LOCAL) await publishSeries(page, 'Sample ORC Series 2026');
      // Find the fleet page from the public workspace index, where each
      // event row links its results tables.
      await page.goto(`${BASE}/workspace/published`);
      await settle(page);
      const anyHref = await page
        .locator('a[href*="/p/"]')
        .first()
        .getAttribute('href', { timeout: 10_000 });
      if (!anyHref) throw new Error('no published pages found');
      const ws = new URL(anyHref, BASE).pathname.split('/')[2];
      const pub = await anon.newPage();
      await pub.goto(`${BASE}/p/${ws}`);
      await settle(pub);
      const orcHref = await pub
        .locator('a[href*="cruisers-orc"]')
        .first()
        .getAttribute('href', { timeout: 10_000 });
      if (!orcHref) throw new Error('no cruisers-orc link on the public index');
      await pub.goto(new URL(orcHref, BASE).toString());
      await settle(pub);
      // Frame the constructed-course race: its audit header and race table.
      await pub.locator('#r3').scrollIntoViewIfNeeded();
      await settle(pub);
      await shot('orc.png', { page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: ORC — the same published constructed course scored at the
    // wind the race committee recorded instead: the audit line names the
    // wind and the correction, the rating column is a ToT, and there is no
    // implied wind because nothing was derived from the finish times.
    slug: 'orc-recorded-wind',
    group: 'Rating and handicap systems',
    async capture({ page, anon, shot }) {
      await ensureFeature(page, 'orc');
      if (LOCAL) await publishSeries(page, 'Sample ORC Series 2026');
      await page.goto(`${BASE}/workspace/published`);
      await settle(page);
      const anyHref = await page
        .locator('a[href*="/p/"]')
        .first()
        .getAttribute('href', { timeout: 10_000 });
      if (!anyHref) throw new Error('no published pages found');
      const ws = new URL(anyHref, BASE).pathname.split('/')[2];
      const pub = await anon.newPage();
      await pub.goto(`${BASE}/p/${ws}`);
      await settle(pub);
      const orcHref = await pub
        .locator('a[href*="cruisers-orc"]')
        .first()
        .getAttribute('href', { timeout: 10_000 });
      if (!orcHref) throw new Error('no cruisers-orc link on the public index');
      await pub.goto(new URL(orcHref, BASE).toString());
      await settle(pub);
      // Race 5 is race 3's course scored at the recorded wind.
      await pub.locator('#r5').scrollIntoViewIfNeeded();
      await settle(pub);
      await shot('orc-recorded-wind.png', { page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: ORC handicap mix — the grid folded away beside the course
    // on the same published constructed-course race, opened.
    slug: 'orc-handicap-mix',
    group: 'Rating and handicap systems',
    async capture({ page, anon, shot }) {
      await ensureFeature(page, 'orc');
      if (LOCAL) await publishSeries(page, 'Sample ORC Series 2026');
      await page.goto(`${BASE}/workspace/published`);
      await settle(page);
      const anyHref = await page
        .locator('a[href*="/p/"]')
        .first()
        .getAttribute('href', { timeout: 10_000 });
      if (!anyHref) throw new Error('no published pages found');
      const ws = new URL(anyHref, BASE).pathname.split('/')[2];
      const pub = await anon.newPage();
      await pub.goto(`${BASE}/p/${ws}`);
      await settle(pub);
      const orcHref = await pub
        .locator('a[href*="cruisers-orc"]')
        .first()
        .getAttribute('href', { timeout: 10_000 });
      if (!orcHref) throw new Error('no cruisers-orc link on the public index');
      await pub.goto(new URL(orcHref, BASE).toString());
      await settle(pub);
      // The fold is closed on the page as published; open it, since the
      // grid is the thing being shown.
      const fold = pub.locator('details.orc-mix').first();
      await fold.locator('summary').click();
      await settle(pub);
      await fold.scrollIntoViewIfNeeded();
      await shot('orc-handicap-mix.png', { page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: Importing a constructed course — a race start on the seeded
    // ORC sample with a course from an app that builds courses pasted in: its
    // name, legs and length, and the drawing on the club's chart from where
    // its first leg starts, before it is used. Race 3's start is opened and
    // the import only previewed, so nothing is saved.
    slug: 'course-import',
    group: 'Rating and handicap systems',
    async capture({ page, shot }) {
      await ensureFeature(page, 'orc');
      await page.goto(`${BASE}/`);
      await settle(page);
      await page.getByRole('link', { name: 'Sample ORC Series 2026' }).first().click();
      await page.waitForURL(/\/series\/[^/]+/);
      const orcSeriesId = new URL(page.url()).pathname.split('/')[2];
      await openRace(page, orcSeriesId, 3);
      await page.getByRole('button', { name: 'Edit ▸' }).click();
      await page.getByRole('button', { name: 'Edit start' }).first().click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByTestId('import-course-disclosure').click();
      // A triangle northwest of Ireland's Eye, where the Autumn League
      // starts, as a race officer's page would hand it over.
      const course = {
        format: 'orc-constructed-course',
        version: 1,
        name: 'Autumn League, Sat 3 Oct, Race 2, Class 1',
        north: 'magnetic',
        anchor: { lat: 53.4215, lng: -6.0800 },
        legs: [
          { name: 'Start – Windward', distance: 1.0, course: 282, windDirection: 280, windSpeed: 11.5 },
          { name: 'Windward – Gybe', distance: 0.8, course: 150, windDirection: 280, windSpeed: 11.5 },
          { name: 'Gybe – Leeward', distance: 0.7, course: 50, windDirection: 285, windSpeed: 12 },
          { name: 'Leeward – Finish', distance: 0.35, course: 300, windDirection: 285, windSpeed: 12 },
        ],
      };
      const textarea = dialog.getByLabel('Course to import', { exact: true });
      await textarea.fill(JSON.stringify(course, null, 2));
      // Typing leaves the box scrolled to its end; the document reads from
      // the top.
      await textarea.evaluate((el) => { el.scrollTop = 0; });
      const panel = dialog.getByTestId('import-course');
      await panel.locator('[data-testid="course-drawing"][data-chart="set"]').waitFor();
      // The document at the top, then what was made of it.
      await panel.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await settle(page);
      await shot('course-import.png');
      await page.keyboard.press('Escape');
    },
  },
  {
    // Inventory: Published competitor list — the sample league's classes are
    // each scored under IRC and ECHO at once, so the page is a table per
    // class with a rating column per fleet.
    slug: 'published-competitor-list',
    group: 'Publishing',
    async capture({ page, anon, seriesId, shot }) {
      await ensureFeature(page, 'entry-list');
      const href = await publishEntriesPage(page, await seriesId());
      const pub = await anon.newPage();
      await pub.goto(new URL(href, BASE).toString());
      await settle(pub);
      await shot('published-competitor-list.png', { page: pub, fullPage: true });
      await pub.close();
    },
  },
  {
    // Inventory: Prizes — the sample league's Class 1 scored under IRC and
    // ECHO at once, with DBSC NoR 9.2's rule: a boat placed in the IRC prize
    // is passed over for the ECHO one. The tab shows both podiums and the
    // boats the ECHO prize skipped.
    slug: 'prizes',
    group: 'Publishing',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'prizes');
      const id = await seriesId();
      await withSamplePrizes(page, id, async () => {
        await page.goto(`${BASE}/series/${id}/prizes`);
        await page.getByRole('heading', { name: 'Class 1 ECHO 1st, 2nd, 3rd' }).waitFor();
        await settle(page);
        // Full page: the skipped boats sit under the second podium.
        await shot('prizes.png', { fullPage: true });
      });
    },
  },
  {
    // Inventory: Prize-giving sheet — the same two prizes' running order as
    // it prints. Taken from Preview's rendering of the Prizes page rather than
    // a publish, so the sample league's public pages stay as the other shots
    // expect; the view is the body class its address sets.
    slug: 'prize-giving-sheet',
    group: 'Publishing',
    async capture({ page, anon, seriesId, shot }) {
      await ensureFeature(page, 'prizes');
      const id = await seriesId();
      await withSamplePrizes(page, id, async () => {
        await page.goto(`${BASE}/series/${id}/standings`);
        await settle(page);
        await page.getByRole('button', { name: 'Preview', exact: true }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('heading', { name: 'Preview results' }).waitFor();
        await dialog.getByRole('combobox').last().click();
        await page.getByRole('option', { name: 'Prizes', exact: true }).click();
        const frameEl = page.locator('iframe[title="Results preview"]');
        await page.frameLocator('iframe[title="Results preview"]').locator('.pgsheet').waitFor({ state: 'attached' });
        const frame = await (await frameEl.elementHandle())!.contentFrame();
        const html = await frame!.content();
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' }).catch(() => {});

        const pub = await anon.newPage();
        await pub.setContent(html);
        await pub.evaluate(() => document.body.classList.add('prizegiving'));
        await pub.emulateMedia({ media: 'print' });
        await settle(pub);
        await shot('prize-giving-sheet.png', { page: pub });
        await pub.close();
      });
    },
  },
  {
    // Inventory: Starters checklist — the published competitor list as it
    // prints for the committee boat: one table per start, tick boxes, the
    // helm's name in grey. The
    // sheet is a view of the page with its own address, so the capture goes
    // to it; print media is emulated for the two-column paper layout.
    slug: 'starters-checklist',
    group: 'Publishing',
    async capture({ page, anon, seriesId, shot }) {
      await ensureFeature(page, 'entry-list');
      const entriesHref = await publishEntriesPage(page, await seriesId());

      const pub = await anon.newPage();
      await pub.goto(`${new URL(entriesHref, BASE).toString()}#starters`);
      await settle(pub);
      // The sheet plans its own columns, so print media alone lays it out as
      // it prints; the capture is the top of the first page.
      await pub.emulateMedia({ media: 'print' });
      await settle(pub);
      await shot('starters-checklist.png', { page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: Sign in/out sheet — the published competitor list as the
    // office prints it for helms to sign: one table, the column headings
    // across the top, a heading row per fleet, and Out / In boxes to tick.
    slug: 'sign-in-out-sheet',
    group: 'Publishing',
    async capture({ page, anon, seriesId, shot }) {
      await ensureFeature(page, 'entry-list');
      const entriesHref = await publishEntriesPage(page, await seriesId());

      const pub = await anon.newPage();
      await pub.goto(`${new URL(entriesHref, BASE).toString()}#sign-in-out`);
      await settle(pub);
      await pub.emulateMedia({ media: 'print' });
      await settle(pub);
      await shot('sign-in-out-sheet.png', { page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: Published race schedule — the Schedule page (ADR-014,
    // Decision 4): the sample league's races by date, grouped by month, each
    // start's gun and fleets, and a link to the results of every race sailed.
    slug: 'race-schedule',
    group: 'Publishing',
    async capture({ page, anon, seriesId, shot }) {
      await ensureFeature(page, 'schedule-page');
      const href = await publishEntriesPage(page, await seriesId(), '/schedule');
      const pub = await anon.newPage();
      await pub.goto(new URL(href, BASE).toString());
      await settle(pub);
      await shot('race-schedule.png', { page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: FTP upload to your own site — the Publish dialog's FTP tab,
    // with a remote path per published page. Sits after the entry-list shots
    // on purpose: their gate is on by then, so the picture shows every page
    // the series publishes, the entry list among them, not just the fleets.
    //
    // Operator-gated, and it needs a server to upload to, so local mode
    // flips the gate and adds a throwaway one. The paths are typed in to
    // show what the rows are for — and save as they are typed, so they are
    // cleared again afterwards: a later shot that publishes would otherwise
    // try to upload to a server that isn't there.
    slug: 'ftp-upload',
    group: 'Publishing',
    async capture({ page, seriesId, shot }) {
      await dbEnableOperatorFeature('ftp-upload');
      await page.evaluate(() => localStorage.clear());
      // Asked for by name rather than inherited from the entry-list shots
      // above, so the picture is the same whether the rig runs this slug on
      // its own or the whole registry.
      await ensureFeature(page, 'entry-list');
      const host = 'results.example.ie';
      await page.goto(`${BASE}/workspace`);
      await settle(page);
      const server = page.getByText(`ftp://${host}:21`);
      if (!(await server.isVisible().catch(() => false))) {
        await page.getByRole('button', { name: 'Add server' }).click();
        await page.getByLabel('Host').fill(host);
        await page.getByLabel('Username').fill('scorer');
        await page.locator('#ftp-password').fill('not-a-real-password');
        await page.getByRole('button', { name: 'Save' }).click();
        await server.waitFor();
      }

      // A published series, as a club setting up its website would have.
      if (LOCAL) await publishSeriesOnce(page, await seriesId());
      const tab = await openPublishingTab(page, await seriesId());
      await tab.getByTestId('your-website').getByRole('combobox').click();
      await page.getByRole('option', { name: new RegExp(host.replace('.', '\\.')) }).click();

      // A path for each page, named the way a club site would name them —
      // the page's own label, which is what the row is offering to send.
      const paths = tab.locator('input[aria-label$=" path"]');
      await paths.first().waitFor({ timeout: 10_000 });
      const rows = await paths.all();
      for (const input of rows) {
        const label = (await input.getAttribute('aria-label'))!.replace(/ path$/, '');
        const leaf = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        await input.fill(`/public_html/results/tuesday-${leaf}.html`);
      }
      // Typed-in text leaves a focus ring on the last row; the picture is of
      // the list, not of a field being edited.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await settle(page);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      // The whole tab: the pages, and below them the server and their paths.
      await shot('ftp-upload.png', { fullPage: true });

      // Leave the series as it was found: no page bound for the club site.
      for (const input of rows) await input.fill('');
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await settle(page);
    },
  },
  {
    // Inventory: Notes on published pages — the note strip above the preview,
    // with the note it wrote showing in the page below it. Written through
    // the UI so the shot is of the real affordance, then cleared, so a
    // re-run of the rig does not leave the sample series carrying a note.
    slug: 'page-notes',
    group: 'Publishing',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'page-notes');
      await page.goto(`${BASE}/series/${await seriesId()}/standings`);
      await settle(page);
      await page.getByRole('button', { name: 'Preview', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('heading', { name: 'Preview results' }).waitFor();
      await page.frameLocator('iframe[title="Results preview"]').locator('body').waitFor();
      await dialog.getByRole('button', { name: 'Add a note' }).click();
      await dialog
        .getByTestId('page-note-text')
        .fill(
          'Race 3 was abandoned after the first beat and resailed the same evening; the resail is the race scored here.',
        );
      await dialog.getByRole('button', { name: 'Save' }).click();
      await dialog.getByRole('button', { name: 'Edit' }).waitFor();
      await settle(page);
      await shot('page-notes.png');
      await dialog.getByRole('button', { name: 'Remove' }).click();
      await dialog.getByRole('button', { name: 'Add a note' }).waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Sponsors and trophy donors — the sample league's Preview
    // with two sponsors' logos and a donor's line under the header.
    slug: 'series-sponsors',
    group: 'Publishing',
    async capture({ page, seriesId, shot }) {
      const id = await seriesId();
      await withSampleSponsors(page, id, async () => {
        await page.goto(`${BASE}/series/${id}/standings`);
        await settle(page);
        await page.getByRole('button', { name: 'Preview', exact: true }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('heading', { name: 'Preview results' }).waitFor();
        await page.frameLocator('iframe[title="Results preview"]').locator('.sponsors').waitFor();
        await settle(page);
        await shot('series-sponsors.png');
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' }).catch(() => {});
      });
    },
  },
  {
    // Inventory: Provisional and final results — the finalise checklist,
    // cancelled unconfirmed.
    slug: 'results-status-final',
    group: 'Publishing',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'results-status');
      await page.goto(`${BASE}/series/${await seriesId()}/standings`);
      await settle(page);
      await page.getByRole('button', { name: 'Mark as final' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await settle(page);
      await shot('results-status-final.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Competitor spreadsheet import — the column-mapping dialog
    // with samples, cancelled before importing.
    slug: 'competitor-import',
    group: 'Data in and out',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      // A plain club entry list: boats grouped by class, with IRC TCCs. The
      // Fleets step infers an IRC fleet per group from the rating column,
      // which is the shape worth teaching — a fleet column that already names
      // the system ("Class 2 IRC") teaches nothing about how fleets are
      // decided.
      const csv = [
        'Sail Number,Boat,Class,Owner,Club,Fleet,IRC TCC',
        'IRL1234,Windshift,J/109,Sarah Byrne,Howth Yacht Club,Class 1,1.021',
        'GBR8871R,Meridian Blue,First 40.7,Tom Nolan,Royal Cork Yacht Club,Class 1,1.048',
        'IRL355,Slipstream,Sigma 33,Anne Kelly,Howth Yacht Club,Class 2,0.912',
        'IRL9021,Tempo,X-332,Mick Dwyer,Royal Irish Yacht Club,Class 2,0.935',
      ].join('\n');
      await page.getByTestId('competitor-import-input').setInputFiles({
        name: 'entries.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csv),
      });
      await page.getByRole('dialog').waitFor();
      await settle(page);
      // The import opens on its Fleets step; capture that, then the mapping.
      await shot('fleet-planning-import.png');
      await page.getByRole('button', { name: /Next: map columns/i }).click();
      await settle(page);
      await shot('competitor-import.png');
      await page.keyboard.press('Escape');
    },
  },
  {
    // Inventory: Per-race scoring options — the dialog with a weighting and
    // discard behaviour chosen, cancelled unsaved.
    slug: 'race-scoring-options',
    group: 'Scoring correctness',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'race-scoring-options');
      await openRace(page, await seriesId(), 4);
      await page.getByTestId('race-scoring-options').click();
      const dialog = page.getByTestId('race-scoring-options-dialog');
      await dialog.waitFor();
      await dialog.getByRole('radio', { name: /Must count/ }).check();
      await dialog.getByLabel('Points multiplier').fill('2');
      await settle(page);
      await shot('race-scoring-options.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Published-page management — the workspace Published tab
    // after this run's publishes.
    slug: 'published-management',
    group: 'Publishing',
    async capture({ page, shot }) {
      await page.goto(`${BASE}/workspace/published`);
      await settle(page);
      await shot('published-management.png');
    },
  },
  {
    // Inventory: Passwordless sign-in — captured signed out.
    slug: 'sign-in',
    group: 'Collaboration and accounts',
    async capture({ anon, shot }) {
      const pub = await anon.newPage();
      await pub.goto(`${BASE}/sign-in`);
      await settle(pub);
      await shot('sign-in.png', { page: pub });
      await pub.close();
    },
  },
  // ── Batch 3 — the rest of the inventory ────────────────────────────────────
  {
    // Inventory: Standings (and the Low Point row it illustrates).
    slug: 'standings',
    group: 'Reading and checking',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/standings`);
      await settle(page);
      await shot('standings.png');
    },
  },
  {
    // Inventory: Preview — the in-app render of the exact published page.
    slug: 'preview',
    group: 'Reading and checking',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/standings`);
      await settle(page);
      await page.getByRole('button', { name: 'Preview', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('heading', { name: 'Preview results' }).waitFor();
      await page.frameLocator('iframe[title="Results preview"]').locator('body').waitFor();
      await settle(page);
      await shot('preview.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Finish entry — the core entry screen, refreshed.
    slug: 'finish-entry',
    group: 'Entering results',
    async capture({ page, seriesId, shot }) {
      await openRace(page, await seriesId(), 1);
      await scrollTo(page.getByText('Finishing order', { exact: true }).first());
      await shot('finish-entry.png');
    },
  },
  {
    // Inventory: Keyboard-first workflow — the ? reference dialog.
    slug: 'keyboard-shortcuts',
    group: 'Entering results',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/races`);
      await settle(page);
      await page.keyboard.press('?');
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await settle(page);
      await shot('keyboard-shortcuts.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Race-scoped fleets — the Race starts editor.
    slug: 'race-starts',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await openRace(page, await seriesId(), 1);
      await page.evaluate(() => {
        const heads = [...document.querySelectorAll<HTMLElement>('h1,h2,h3,h4,div,span')].filter(
          (e) => e.childElementCount === 0 && e.textContent?.trim() === 'Race starts',
        );
        for (const h of heads) {
          for (let node = h.parentElement, i = 0; node && i < 8; node = node.parentElement, i++) {
            const btn = [...node.querySelectorAll('button')].find(
              (b) => b.textContent?.trim() === 'Edit ▸',
            );
            if (btn) {
              btn.click();
              return;
            }
          }
        }
        throw new Error('Race starts Edit ▸ not found');
      });
      await settle(page);
      await shot('race-starts.png');
    },
  },
  {
    // Inventory: Race-by-race fleets — race 1's Ratings & fleets tab with one
    // boat's second fleet unticked for the race. The tick is put back after
    // the shot, so the demo series scores as before.
    slug: 'race-by-race-fleets',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'race-fleet-membership');
      await openRace(page, await seriesId(), 1);
      await page.getByRole('button', { name: /^(Ratings & fleets|Fleets)$/ }).click();
      const section = page.getByTestId('race-fleets');
      await section.waitFor();
      // The first boat in two fleets: untick the second.
      const rows = section.locator('li');
      let box = null;
      for (let i = 0; i < (await rows.count()); i++) {
        const boxes = rows.nth(i).getByRole('checkbox');
        if ((await boxes.count()) >= 2) {
          box = boxes.nth(1);
          break;
        }
      }
      if (!box) throw new Error('No boat in two fleets on race 1');
      await box.uncheck();
      await section.getByText(/in this race: \d+ of \d+ boats/).waitFor();
      await settle(page);
      await scrollTo(section);
      await shot('race-by-race-fleets.png');
      await box.check();
      await section.getByText(/in this race: \d+ of \d+ boats/).waitFor({ state: 'hidden' });
    },
  },
  {
    // Inventory: Primary and secondary certificates — race 1's Ratings tab
    // with one Class 1 IRC boat declared on its secondary. The demo boats
    // hold one certificate each, so the capture gives one a secondary for
    // the shot and takes it away again afterwards.
    slug: 'irc-secondary-certificates',
    group: 'Rating and handicap systems',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'per-race-certificates');
      const id = await seriesId();
      const competitorsUrl = `${BASE}/api/v1/series/${id}/competitors`;
      const fleets = (await (await page.request.get(`${BASE}/api/v1/series/${id}/fleets`)).json()) as { id: string; name: string }[];
      const irc = fleets.find((f) => f.name === 'Class 1 IRC');
      if (!irc) throw new Error('irc-secondary-certificates: no Class 1 IRC fleet');
      type Row = { id: string; sailNumber: string; fleetIds: string[]; ircTcc?: number; ircSecondaryTcc?: number };
      const all = (await (await page.request.get(competitorsUrl)).json()) as Row[];
      const boat = all.find((c) => c.fleetIds.includes(irc.id) && c.ircTcc != null);
      if (!boat) throw new Error('irc-secondary-certificates: no rated Class 1 IRC boat');
      const put = async (patch: Partial<Row>) => {
        const current = (await (await page.request.get(`${competitorsUrl}/${boat.id}`)).json()) as Row;
        const next: Record<string, unknown> = { ...current, ...patch };
        if (patch.ircSecondaryTcc === undefined) delete next.ircSecondaryTcc;
        const res = await page.request.put(`${competitorsUrl}/${boat.id}`, { data: next });
        if (!res.ok()) throw new Error(`irc-secondary-certificates: PUT competitor ${res.status()}`);
      };
      await put({ ircSecondaryTcc: Math.round((boat.ircTcc! - 0.012) * 1000) / 1000 });
      try {
        await openRace(page, id, 1);
        await page.getByRole('button', { name: /^Ratings( & fleets)?$/ }).click();
        const choice = page.getByRole('group', { name: `${boat.sailNumber} certificate` }).first();
        await choice.getByRole('button', { name: /^Secondary/ }).click();
        await page.getByTitle('Declared on the secondary certificate').first().waitFor();
        await settle(page);
        // From the tab's heading, so the Declarations… button is in frame.
        await scrollTo(page.getByText('Ratings for this race', { exact: true }));
        await shot('irc-secondary-certificates.png');
        await choice.getByRole('button', { name: /^Primary/ }).click();
        await page.getByTitle('Declared on the secondary certificate').first().waitFor({ state: 'hidden' });
      } finally {
        await put({ ircSecondaryTcc: undefined });
      }
    },
  },
  {
    // Inventory: Bulk clean-up — Set field over a header-checkbox selection.
    slug: 'bulk-cleanup',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      await page.getByRole('checkbox', { name: 'Select all shown competitors' }).check();
      await page.getByRole('button', { name: /Set field/ }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await settle(page);
      await shot('bulk-cleanup.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: .sailscoring files — the series actions menu with Save to
    // File / Update from File / Duplicate / Copy to workspace.
    slug: 'series-actions',
    group: 'Data in and out',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      await page.getByRole('button', { name: 'Series actions' }).click();
      await page.getByRole('menuitem', { name: /Save to File/ }).waitFor();
      // Past the menu's fade-in, when the page still shows through it.
      await settle(page);
      await shot('series-actions.png');
      await page.keyboard.press('Escape');
    },
  },
  {
    // Inventory: A5.3 starting-area scoring — the Scoring card's options.
    slug: 'a53-scoring',
    group: 'Scoring correctness',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      const heading = page.getByRole('heading', { name: 'Scoring', exact: true });
      await heading.locator('..').getByRole('button', { name: 'Edit ▸' }).click();
      await scrollTo(
        page.getByLabel('Boats in the starting area (RRS A5.3 — alternative)'),
        'center',
      );
      await shot('a53-scoring.png');
    },
  },
  {
    // Inventory: Custom scoring codes — the Scoring codes dialog's table with a
    // code of the series' own (TLE) and a changed RRS code (BFD made
    // non-discardable). Reset to the RRS afterwards, so the demo series every
    // other shot uses scores its codes as it did.
    slug: 'custom-scoring-codes',
    group: 'Scoring correctness',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'custom-scoring-codes');
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      const heading = page.getByRole('heading', { name: 'Scoring', exact: true });
      await heading.locator('..').getByRole('button', { name: 'Edit ▸' }).click();
      await page.getByRole('button', { name: /^(Change|Edit) scoring codes…$/ }).click();
      const dialog = page.getByTestId('scoring-codes-dialog');
      const intro = dialog.getByRole('button', { name: 'Change scoring codes' });
      if (await intro.isVisible()) await intro.click();
      const editor = dialog.getByTestId('scoring-code-editor');
      if ((await dialog.getByTestId('code-row-TLE').count()) === 0) {
        await dialog.getByRole('button', { name: 'Add a code' }).click();
        await editor.getByLabel('Code').fill('TLE');
        await editor.getByLabel('Description').fill('Time limit expired (SI 16.1)');
        await editor.getByRole('button', { name: 'Save' }).click();
        await dialog.getByTestId('code-row-TLE').waitFor();
      }
      await dialog.getByTestId('code-row-BFD').click();
      await editor.getByLabel('Can be discarded').uncheck();
      await editor.getByRole('button', { name: 'Save' }).click();
      await dialog.getByText('(RRS: as DNF)').waitFor();
      await dialog.getByTestId('code-row-DNF').scrollIntoViewIfNeeded();
      await shot('custom-scoring-codes.png');
      await dialog.getByRole('button', { name: 'Reset all to the RRS' }).click();
      await dialog.getByTestId('reset-all-confirm').getByRole('button', { name: 'Reset all to the RRS' }).click();
      await dialog.getByTestId('code-row-TLE').waitFor({ state: 'detached' });
    },
  },
  {
    // Inventory: Custom results columns — the Results columns dialog after a
    // custom field (Rig) is added and the sail number retitled "Bib Number".
    // Back to automatic columns and no field afterwards, so the demo series
    // every other shot uses publishes as it did.
    slug: 'custom-results-columns',
    group: 'Publishing',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'custom-columns');
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      const heading = page.getByRole('heading', { name: 'Competitor fields' });
      await heading.locator('..').getByRole('button', { name: 'Edit ▸' }).click();
      if ((await page.getByLabel('Rig field name').count()) === 0) {
        await page.getByRole('button', { name: 'Add a field' }).click();
        await page.getByLabel('Name of the new field').fill('Rig');
        await page.getByRole('button', { name: 'Add', exact: true }).click();
        await page.getByLabel('Rig field name').waitFor();
      }
      await page.getByRole('button', { name: /^(Change|Edit) results columns…$/ }).click();
      const dialog = page.getByTestId('results-columns-dialog');
      const intro = dialog.getByRole('button', { name: 'Set this series’ columns' });
      if (await intro.isVisible()) await intro.click();
      await dialog.getByTestId('open-column-sailNumber').click();
      const editor = dialog.getByTestId('column-editor');
      await editor.getByLabel('Title').fill('Bib Number');
      await editor.getByRole('button', { name: 'Save' }).click();
      await dialog.getByTestId('column-row-sailNumber').getByText('Bib Number').waitFor();
      await shot('custom-results-columns.png');
      await dialog.getByRole('button', { name: 'Use automatic columns' }).click();
      await dialog.getByTestId('automatic-confirm').getByRole('button', { name: 'Use automatic columns' }).click();
      await dialog.waitFor({ state: 'hidden' });
      await page.getByLabel('Rig field name').locator('..').getByRole('button', { name: 'Delete' }).click();
      await page.getByLabel('Rig field name').waitFor({ state: 'detached' });
    },
  },
  {
    // Inventory: Proportional discards — the One-per-so-many mode with its
    // steps-up readback, left unsaved.
    slug: 'proportional-discards',
    group: 'Scoring correctness',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'proportional-discards');
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      const heading = page.getByRole('heading', { name: 'Scoring', exact: true });
      await heading.locator('..').getByRole('button', { name: 'Edit ▸' }).click();
      await page.getByRole('radio', { name: 'One per so many races' }).check();
      await page.getByText(/steps up at/).waitFor();
      await scrollTo(page.getByText('Scoring', { exact: true }).first());
      await shot('proportional-discards.png');
    },
  },
  {
    // Inventory: Count the best races — the mode with its readback of what the
    // rule gives the demo series' races. Choosing a mode saves it, so the card
    // goes back to the step rules the sample carries before the next shot.
    slug: 'count-best-discards',
    group: 'Scoring correctness',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'proportional-discards');
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      const heading = page.getByRole('heading', { name: 'Scoring', exact: true });
      await heading.locator('..').getByRole('button', { name: 'Edit ▸' }).click();
      await page.getByRole('radio', { name: 'Count the best races' }).check();
      await page.getByLabel('Races that count').fill('4');
      await page.getByText(/^With \d+ races?:/).waitFor();
      await scrollTo(page.getByText('Scoring', { exact: true }).first());
      await shot('count-best-discards.png');
      await page.getByRole('radio', { name: 'A rule per step' }).check();
      await page.getByRole('button', { name: 'Done', exact: true }).click();
    },
  },
  {
    // Inventory: High-point scoring — the Scoring card set to high point,
    // boats beaten with the point for coming to the start, and the table of
    // what a race scores. Operator-gated, so local mode flips the gate. The
    // demo series has races, so each switch asks first; the capture puts the
    // series back to low point before the next shot reads its standings.
    slug: 'high-point-scoring',
    group: 'Scoring correctness',
    async capture({ page, seriesId, shot }) {
      await dbEnableOperatorFeature('high-point-scoring');
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      const heading = page.getByRole('heading', { name: 'Scoring', exact: true });
      await heading.locator('..').getByRole('button', { name: 'Edit ▸' }).click();
      await page.getByRole('radio', { name: /^High point/ }).click();
      await page.getByRole('button', { name: 'Rescore' }).click();
      await page.getByRole('checkbox', { name: /And 1 point for coming to the start/ }).click();
      await page.getByRole('button', { name: 'Rescore' }).click();
      await page.getByTestId('high-point-preview').waitFor();
      await settle(page);
      await scrollTo(page.getByText('Scoring', { exact: true }).first());
      await shot('high-point-scoring.png');
      await page.getByRole('radio', { name: /^Low point/ }).click();
      await page.getByRole('button', { name: 'Rescore' }).click();
      await page.getByRole('button', { name: 'Done', exact: true }).click();
    },
  },
  {
    // Inventory: ECHO — the Update-handicaps dialog on the Irish Sailing
    // national list, previewed only. Needs network.
    slug: 'update-handicaps-echo',
    group: 'Rating and handicap systems',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      await page.getByRole('button', { name: 'Update handicaps' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByText(/Irish Sailing/i).first().click();
      await dialog.getByRole('button', { name: 'Next' }).click();
      await dialog.getByText(/Preview:/i).waitFor({ timeout: 90_000 });
      await settle(page);
      await shot('update-handicaps-echo.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Scratch — a one-design fleet's per-race table on the
    // published regatta.
    slug: 'scratch-results',
    group: 'Rating and handicap systems',
    async capture({ page, anon, shot }) {
      const pub = await openPublicFleetPage(page, anon, 'optimist');
      await pub
        .getByText('Race 1', { exact: false })
        .first()
        .scrollIntoViewIfNeeded({ timeout: 10_000 })
        .catch(() => {}); // fall back to the top of the page
      await settle(pub);
      await shot('scratch-results.png', { page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: Public results pages — a full fleet page, refreshed.
    slug: 'public-results-page',
    group: 'Publishing',
    async capture({ page, anon, shot }) {
      const pub = await openPublicFleetPage(page, anon, 'class-1-irc');
      await shot('public-results-page.png', { fullPage: true, page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: Results on a club's website — a class's results in the frame
    // view, inside a made-up club's page. The frame is fitted by the snippet
    // in docs/embedding-results.md, as a real club's would be.
    slug: 'embed-results',
    group: 'For the technical',
    async capture({ page, anon, seriesId, shot }) {
      if (LOCAL) await publishSeriesOnce(page, await seriesId());
      const pub = await openPublicFleetPage(page, anon, 'class-1-irc');
      const src = `${pub.url()}?embed=1`;
      const doc = await readFile(resolve(__dirname, '..', 'docs', 'embedding-results.md'), 'utf8');
      const snippet = /```html\n([\s\S]*?)```/.exec(doc)?.[1];
      if (!snippet) throw new Error('no snippet in docs/embedding-results.md');
      const club = clubWebsite(
        snippet
          .replace(/src="[^"]*"/, `src="${src}"`)
          .replaceAll('https://app.sailscoring.ie', new URL(BASE).origin),
      );
      // Really served, as the browser refuses a frame of localhost to a page
      // that isn't itself on this machine.
      const server = createServer((_req, res) => {
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.end(club);
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
      try {
        await pub.goto(address);
        await pub.frameLocator('iframe.sailscoring').locator('table.summarytable').first().waitFor();
        await pub.waitForFunction(
          () => (document.querySelector('iframe.sailscoring')?.clientHeight ?? 0) > 400,
        );
        await settle(pub);
        await shot('embed-results.png', { page: pub });
      } finally {
        server.close();
      }
      await pub.close();
    },
  },
  {
    // Inventory: the public directory (#670) — every club scoring with Sail
    // Scoring, on one page. Read-only, and a page of other people's clubs: in
    // local mode it shows whatever club workspaces the database holds (the
    // fresh user's personal workspace is never listed), so the production
    // run is the one to keep.
    slug: 'public-directory',
    group: 'Publishing',
    signedOut: true,
    async capture({ anon, shot }) {
      const dir = await anon.newPage();
      await dir.goto(`${BASE}/p`);
      await settle(dir);
      await shot('public-directory.png', { page: dir });
      await dir.close();
    },
  },
  {
    // Inventory: JSON export and Open in Sail Scoring — the public footer.
    slug: 'open-in-sailscoring',
    group: 'Data in and out',
    async capture({ page, anon, shot }) {
      const pub = await openPublicFleetPage(page, anon, 'class-1-irc');
      const link = pub.getByText('Open in Sail Scoring');
      await scrollTo(link, 'center');
      await highlight(link);
      await settle(pub);
      await shot('open-in-sailscoring.png', { page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: the published data file (ADR-012) — the results data linked
    // from every page footer, for anyone who wants to build on it.
    slug: 'results-data-file',
    group: 'Data in and out',
    async capture({ page, anon, shot }) {
      const pub = await openPublicFleetPage(page, anon, 'class-1-irc');
      const link = pub.getByRole('link', { name: 'Data (.sailscoring.json)' });
      await scrollTo(link, 'center');
      await highlight(link);
      await settle(pub);
      await shot('results-data-file.png', { page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: the spectator viewer (#475) — published results opened in
    // the app by a reader with no account, read-only.
    slug: 'spectator-view',
    group: 'Data in and out',
    async capture({ page, anon, shot }) {
      const pub = await openPublicFleetPage(page, anon, 'class-1-irc');
      const href = await pub
        .getByRole('link', { name: 'Open in Sail Scoring' })
        .getAttribute('href', { timeout: 10_000 });
      await pub.close();
      if (!href) throw new Error('no Open in Sail Scoring link on the public page');
      const view = await anon.newPage();
      await view.goto(new URL(href, BASE).toString());
      await view.waitForURL(/\/series\/spectator-/, { timeout: 15_000 });
      await settle(view);
      // Viewport, not full page: the story is the top of the screen — the
      // read-only banner over real standings, in the app's own chrome with
      // nobody signed in. The whole page is a very long results table, which
      // would shrink all of that to nothing.
      await highlight(view.getByTestId('spectator-banner'));
      await settle(view);
      await shot('spectator-view.png', { page: view });
      await view.close();
    },
  },
  {
    // Inventory: Venue position — choosing it on the map, clubs marked.
    slug: 'venue-position',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      const card = page.getByTestId('venue-position');
      await card.getByTestId('venue-position-edit').click();
      await card.getByLabel('Venue position').fill('53.3886, -6.0676');
      await scrollTo(card, 'center');
      await card.getByRole('button', { name: 'Choose on the map…' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByTestId('position-map-pin').waitFor();
      await settle(page);
      await shot('venue-position.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Logo library — the picker with the built-in canonical set.
    slug: 'logo-library',
    group: 'Publishing',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      await page
        .locator('h2', { hasText: 'Basic' })
        .locator('..')
        .getByRole('button', { name: /Edit/ })
        .click();
      await page.getByRole('button', { name: 'Choose Event logo from library' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await settle(page);
      await shot('logo-library.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Sailwave import — the wizard's detected preview, abandoned
    // without creating the series.
    slug: 'sailwave-import',
    group: 'Data in and out',
    async capture({ page, shot }) {
      await ensureFeature(page, 'sailwave-import');
      await page.goto(`${BASE}/`);
      await settle(page);
      await page.getByRole('button', { name: 'Import Series' }).click();
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.getByTestId('import-format-sailwave').click(),
      ]);
      await chooser.setFiles(
        resolve(__dirname, '..', 'tests', 'fixtures', 'sailwave', '2026 ILCA Leinsters results.blw'),
      );
      await page.getByRole('heading', { name: 'Import from Sailwave' }).waitFor();
      await settle(page);
      await shot('sailwave-import.png');
      await page.goto(`${BASE}/`); // walk away — nothing was created
    },
  },
  {
    // Inventory: Sailwave export — the pre-download dialog listing what the
    // Sailwave copy will not carry. The sample series scores ECHO fleets, so
    // the dialog always has something to say; nothing is downloaded.
    slug: 'sailwave-export',
    group: 'Data in and out',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'sailwave-export');
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      await page.getByRole('button', { name: 'Series actions' }).click();
      await page.getByTestId('export-to-sailwave').click();
      const dialog = page.getByRole('dialog', { name: 'Export to Sailwave' });
      await dialog.waitFor();
      await settle(page);
      await shot('sailwave-export.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Spreadsheet export — the workbook itself, not the menu item
    // that makes it. The capture runs the real export, reads the downloaded
    // file back, and draws its Results sheet as a spreadsheet grid, so the
    // picture is the sample series' actual rows.
    slug: 'spreadsheet-export',
    group: 'Data in and out',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'spreadsheet-export');
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Series actions' }).click();
      await page.getByTestId('export-to-spreadsheet').click();
      const path = await (await download).path();
      const { default: readXlsxFile } = await import('read-excel-file/node');
      const sheets = await readXlsxFile(await readFile(path));
      const grid = await page.context().newPage();
      await grid.setContent(renderWorkbookGrid(sheets, 'Results'));
      await shot('spreadsheet-export.png', { page: grid });
      await grid.close();
    },
  },
  {
    // Inventory: rrs.org competitor push — the import dialog's rrs section.
    slug: 'rrs-push',
    group: 'Data in and out',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'rrs-import');
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      // With the gate on, the button is plain "Import" and opens an options
      // step (spreadsheet / rrs.org) before any file is chosen.
      await page.getByRole('button', { name: 'Import', exact: true }).click();
      await page.getByRole('heading', { name: 'Import competitors' }).waitFor();
      await page.getByRole('checkbox', { name: 'rrs.org' }).check();
      await page.getByLabel('Event UUID').fill('2f6d4c8a-91b3-4e5f-8a07-c3d1e9b64a20');
      await settle(page);
      await shot('rrs-push.png');
      await page.keyboard.press('Escape');
    },
  },
  {
    // Inventory: World Sailing Sailor IDs — the ID field on a competitor,
    // typed but unsaved.
    slug: 'world-sailing-id',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'world-sailing-id');
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      await page
        .getByRole('heading', { name: 'Competitor fields' })
        .locator('..')
        .getByRole('button', { name: 'Edit ▸' })
        .click();
      await page.getByRole('checkbox', { name: 'World Sailing ID' }).check();
      await page.getByRole('button', { name: 'Done' }).click();
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      await page.getByRole('cell', { name: 'IRL2046' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByLabel('World Sailing ID').fill('IRLPS7');
      await shot('world-sailing-id.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Multi-person fields — a full crew list in the dialog,
    // unsaved.
    slug: 'multi-person-fields',
    group: 'Running a series',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'multi-person-fields');
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      await page
        .getByRole('heading', { name: 'Competitor fields' })
        .locator('..')
        .getByRole('button', { name: 'Edit ▸' })
        .click();
      await page.getByRole('checkbox', { name: 'Crew', exact: true }).check();
      await page.getByRole('checkbox', { name: 'Allow multiple Crew' }).check();
      await page.getByRole('button', { name: 'Done' }).click();
      await page.goto(`${BASE}/series/${await seriesId()}/competitors`);
      await settle(page);
      await page.getByRole('cell', { name: 'IRL2046' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByLabel('Crew 1').fill('Aoife Byrne');
      await dialog.getByRole('button', { name: 'Add crew' }).click();
      await dialog.getByLabel('Crew 2').fill('Conor Walsh');
      await dialog.getByRole('button', { name: 'Add crew' }).click();
      await dialog.getByLabel('Crew 3').fill('Niamh Doyle');
      await shot('multi-person-fields.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Combined pages — define an Overall page, publish it, and
    // capture the published composite.
    slug: 'combined-pages',
    group: 'Publishing',
    async capture({ page, anon, seriesId, shot }) {
      await ensureFeature(page, 'combined-pages');
      const card = await openPublishingTab(page, await seriesId());
      await describePage(page, card, 'Overall', async (dialog) => {
        const all = dialog.getByRole('button', { name: 'Select all' });
        if (await all.isVisible()) await all.click();
      });
      const href = await publishPageOnTab(page, card, 'Overall', /\/overall$/);
      const pub = await anon.newPage();
      await pub.goto(new URL(href!, BASE).toString());
      await settle(pub);
      await shot('combined-pages.png', { fullPage: true, page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: Added pages — the Add page dialog, every IRC fleet on one
    // page, with the page below the choices. Escapes without adding it.
    slug: 'add-page',
    group: 'Publishing',
    async capture({ page, seriesId, shot }) {
      await ensureFeature(page, 'combined-pages');
      const tab = await openPublishingTab(page, await seriesId());
      await tab.getByRole('button', { name: '+ Add page' }).click();
      const dialog = page.getByTestId('page-dialog');
      await dialog.getByLabel('Page name').fill('All classes IRC');
      for (const box of await dialog.getByRole('group', { name: 'Fleets' }).getByRole('checkbox', { name: /IRC$/ }).all()) {
        await box.check();
      }
      await dialog.frameLocator('iframe[title="Page preview"]').getByText('Class 3 IRC').first().waitFor({ state: 'attached' });
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await settle(page);
      await shot('add-page.png');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: Race grid — a full-detail combined page that opens its race
    // tables from a grid of fleets and races. LOCAL-only: it adds a page to
    // the sample series and publishes it.
    slug: 'race-grid',
    group: 'Publishing',
    async capture({ page, anon, seriesId, shot }) {
      if (!LOCAL) throw new Error('race-grid publishes a page and is local-mode only');
      await ensureFeature(page, 'combined-pages');
      const id = await seriesId();

      const card = await openPublishingTab(page, id);
      await describePage(page, card, 'Overall', async (dialog) => {
        const all = dialog.getByRole('button', { name: 'Select all' });
        if (await all.isVisible()) await all.click();
        // The grid switches between race tables, so the page needs them.
        await dialog.getByRole('radio', { name: 'Standings and race results' }).check();
        await dialog.getByRole('checkbox', { name: 'Show a race grid' }).check();
      });
      const href = await publishPageOnTab(page, card, 'Overall', /\/overall$/);
      const pub = await anon.newPage();
      await pub.goto(new URL(href!, BASE).toString());
      await settle(pub);
      // Not fullPage: the grid is the subject, and the standings beneath it
      // run for pages.
      await shot('race-grid.png', { page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: Per-division pages — give the fleet a Division, publish a
    // page sectioned by it, and capture the public per-division tables.
    // LOCAL-only: stages competitor data on the sample series.
    slug: 'per-division-pages',
    group: 'Publishing',
    async capture({ page, anon, seriesId, shot }) {
      if (!LOCAL) throw new Error('per-division-pages stages data and is local-mode only');
      await ensureFeature(page, 'combined-pages');
      const id = await seriesId();
      // Enabling the Division field seeds its first axis, so no axis editing
      // is needed — the default label is the one the shot wants.
      await page.goto(`${BASE}/series/${id}/settings`);
      await settle(page);
      // The heading's parent is the card's header row (which holds Edit), not
      // the card body the field checkboxes live in — so only Edit is scoped.
      await page
        .getByRole('heading', { name: 'Competitor fields' })
        .locator('..')
        .getByRole('button', { name: 'Edit ▸' })
        .click();
      const division = page.getByRole('checkbox', { name: 'Division' });
      if (!(await division.isChecked())) await division.check();
      // The axis editor appearing is the signal that the field is on and its
      // first axis is seeded — leaving before that loses both.
      await page.getByLabel('Axis 1 label').waitFor();
      await page.getByRole('button', { name: 'Done' }).click();

      // Divisions are awarded on merit, and the page leads with the division
      // of the leading boat — so a sample split by anything other than the
      // standings would publish "Silver, Bronze, Gold" and read as a bug.
      // Take the first fleet's standings order and cut it into tiers.
      await page.goto(`${BASE}/series/${id}/standings`);
      await settle(page);
      const standingsRows = page.locator('table').first().locator('tbody tr');
      const ranked: string[] = [];
      for (let i = 0; i < (await standingsRows.count()); i++) {
        const sail = (await standingsRows.nth(i).locator('td').nth(1).innerText()).trim();
        if (sail) ranked.push(sail);
      }
      const tier = Math.max(1, Math.round(ranked.length / 3));
      const tiers: Array<[string, string[]]> = [
        ['Gold', ranked.slice(0, tier)],
        ['Silver', ranked.slice(tier, tier * 2)],
        ['Bronze', ranked.slice(tier * 2)],
      ];

      // Row order on the competitors page is stable, so one pass builds the
      // sail-number → row-index map that every tier then selects through.
      await page.goto(`${BASE}/series/${id}/competitors`);
      await settle(page);
      const rows = page.locator('tbody tr');
      const rowIndexBySail = new Map<string, number>();
      for (let i = 0; i < (await rows.count()); i++) {
        const sail = (await rows.nth(i).locator('td').nth(1).innerText()).trim();
        if (sail) rowIndexBySail.set(sail, i);
      }

      const setDivision = async (value: string, sails: string[]) => {
        await page.goto(`${BASE}/series/${id}/competitors`);
        await settle(page);
        const boxes = page.getByRole('checkbox', { name: 'Select row' });
        for (const sail of sails) {
          const i = rowIndexBySail.get(sail);
          if (i !== undefined) await boxes.nth(i).check();
        }
        await page.getByRole('button', { name: /Set field/ }).click();
        const dialog = page.getByRole('dialog');
        await dialog.waitFor();
        await dialog.getByRole('combobox').first().click();
        await page.getByRole('option', { name: 'Division', exact: true }).click();
        await dialog.getByLabel('Value').fill(value);
        await dialog.getByRole('button', { name: /^Apply to/ }).click();
        await dialog.waitFor({ state: 'hidden' }).catch(() => {});
      };
      for (const [value, sails] of tiers) await setDivision(value, sails);

      const card = await openPublishingTab(page, id);
      // Scoped to the first fleet: the shot is about the division split, and
      // a page spanning six fleets would be ten sections of "fleet — value".
      await describePage(page, card, 'By division', async (dialog) => {
        await dialog.getByRole('group', { name: 'Fleets' }).getByRole('checkbox').first().check();
        await dialog.getByRole('radio', { name: 'One per Division' }).check();
      });
      const href = await publishPageOnTab(page, card, 'By division', /\/by-division$/);
      const pub = await anon.newPage();
      await pub.goto(new URL(href!, BASE).toString());
      await settle(pub);
      await shot('per-division-pages.png', { fullPage: true, page: pub });
      await pub.close();
    },
  },
  {
    // Inventory: Split-fleet championships — the guided tab of the worked
    // championship sample. Operator-gated, so local mode flips the gate at
    // the database like provision-org would, then imports the demo.
    slug: 'split-fleets',
    group: 'Running a series',
    async capture({ page, shot }) {
      // Flip the operator gate through provision-org's seam (which seeds the
      // worked championship demo), then bust the persisted client cache so
      // the fresh feature set — and the Split Fleets tab — actually renders.
      // Enabling only now keeps the wizard's kind-of-series question out of
      // every other setup shot. (The in-app `.sailscoring` import can NOT be
      // used here: it silently drops the file's splitFleets block.)
      await dbEnableOperatorFeature('split-fleets');
      await page.evaluate(() => localStorage.clear());
      await page.goto(`${BASE}/`);
      await settle(page);
      await page.getByRole('link', { name: 'Sample Championship 2026' }).first().click();
      await page.waitForURL(/\/series\/[^/]+/);
      await page.getByRole('navigation').getByRole('link', { name: 'Split Fleets' }).click();
      await settle(page);
      // Open the opening series card and its settings: the card is the
      // feature, and the sample's may start collapsed.
      const openCards = async (key: VocabularyKey) => {
        const series = capitaliseStage(VOCABULARIES[key].seriesName);
        // Open whichever of the card and its settings are closed: the cards
        // stay open until the results are declared final.
        for (const toggle of [
          page.getByRole('button', { name: new RegExp(`^${series}\\s*(Complete|In progress)`) }),
          page.getByRole('button', { name: `${series} settings` }),
        ]) {
          if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
        }
        await settle(page);
      };
      await openCards('opening-medal');
      await shot('split-fleets.png');

      // The help section switches its picture with the vocabulary it is
      // read in, so the tab is captured once more in the other wording. The
      // sample has raced, which settles its words in the app, so the capture
      // sets them at the database (local mode only) and puts the sample back
      // as seeded, so nothing downstream sees it changed. The tab's stage
      // headings confirm the words have landed before the shot. The marketing
      // site shows one view, so this capture is for the help docs alone.
      const seriesId = new URL(page.url()).pathname.split('/')[2];
      const setVocabulary = async (key: VocabularyKey) => {
        await dbSetSplitFleetVocabulary(seriesId, key);
        await page.reload();
        await settle(page);
      };
      await setVocabulary('qualification-final');
      await openCards('qualification-final');
      await shot('split-fleets-qualification-final.png', { helpOnly: true });
      await setVocabulary('opening-medal');
    },
  },
  {
    // Inventory: Boats drawn for each fleet — a fleet's list of boats, opened
    // from its chip on the round. Switches the worked championship to drawn
    // boats, types part of a draw into the list without saving it, and puts
    // the setting back: the sample is left as seeded.
    slug: 'split-fleet-boats',
    group: 'Running a series',
    async capture({ page, shot }) {
      await dbEnableOperatorFeature('split-fleets');
      await page.evaluate(() => localStorage.clear());
      await page.goto(`${BASE}/`);
      await settle(page);
      await page.getByRole('link', { name: 'Sample Championship 2026' }).first().click();
      await page.waitForURL(/\/series\/[^/]+/);
      await page.getByRole('navigation').getByRole('link', { name: 'Split Fleets' }).click();
      await settle(page);
      const series = capitaliseStage(VOCABULARIES['opening-medal'].seriesName);
      for (const toggle of [
        page.getByRole('button', { name: new RegExp(`^${series}\\s*(Complete|In progress)`) }),
        page.getByRole('button', { name: `${series} settings` }),
      ]) {
        if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
      }
      await settle(page);
      const setting = page.locator('#sf-boats');
      await setting.selectOption('drawn');
      await page.getByText('boats drawn per fleet').first().waitFor();
      await settle(page);

      await page.getByRole('button', { name: /^\S+ boats$/ }).first().click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      const cells = dialog.locator('[data-boat-cell]');
      const n = Math.min(await cells.count(), 12);
      for (let i = 0; i < n; i++) await cells.nth(i).fill(String(401 + i));
      await cells.nth(n - 1).blur();
      await settle(page);
      await shot('split-fleet-boats.png');

      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
      await setting.selectOption('own');
      await page.getByText('boats drawn per fleet').first().waitFor({ state: 'hidden' });
      await settle(page);
    },
  },
  {
    // Inventory: A repêchage for the last seats — the Add a repêchage dialog
    // on the worked championship, whose medal fleet is already selected. A
    // few boats are ticked and the dialog is dismissed: nothing is written,
    // so the sample is left as seeded.
    slug: 'split-fleet-repechage',
    group: 'Running a series',
    async capture({ page, shot }) {
      await dbEnableOperatorFeature('split-fleets');
      await page.evaluate(() => localStorage.clear());
      await page.goto(`${BASE}/`);
      await settle(page);
      await page.getByRole('link', { name: 'Sample Championship 2026' }).first().click();
      await page.waitForURL(/\/series\/[^/]+/);
      await page.getByRole('navigation').getByRole('link', { name: 'Split Fleets' }).click();
      await settle(page);
      const series = capitaliseStage(VOCABULARIES['opening-medal'].seriesName);
      const toggle = page.getByRole('button', { name: new RegExp(`^${series}\\s*(Complete|In progress)`) });
      if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
      await settle(page);

      await page.getByTestId('sf-repechage').getByRole('button', { name: 'Add a repêchage…' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      const boxes = dialog.getByRole('checkbox', { name: /sails the repêchage$/ });
      const n = Math.min(await boxes.count(), 4);
      for (let i = 0; i < n; i++) await boxes.nth(i).check();
      await settle(page);
      await shot('split-fleet-repechage.png');

      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' }).catch(() => {});
    },
  },
  {
    // Inventory: RaceSense import — the plan dialog over the sample league.
    // Operator-gated, so local mode flips the gate at the database.
    //
    // The fixture workbook reproduces the sample series' own first three
    // races, except that race 3's sheet disagrees with what's entered. So the
    // dialog shows the states the feature exists for — two races confirming
    // themselves, one that would change three boats and is left unticked —
    // and the shot mutates nothing: the sample series is already scored, and
    // importing over it would wreck every standings shot in the run.
    slug: 'racesense-import',
    group: 'Entering results',
    async capture({ page, seriesId, shot }) {
      await dbEnableOperatorFeature('racesense-import');
      await page.evaluate(() => localStorage.clear());
      await page.goto(`${BASE}/series/${await seriesId()}/races`);
      await settle(page);

      await page
        .getByTestId('racesense-input')
        .setInputFiles(join(__dirname, '../tests/fixtures/xlsx/racesense-sample-league.xlsx'));
      await page.getByTestId('racesense-plan').waitFor();
      // Open race 3's diff and tick it: the picture worth having is the
      // scorer deciding to take a disagreeing sheet, having read what it
      // would change. Escape closes the dialog without writing any of it.
      await page
        .getByTestId('racesense-row-3')
        .getByRole('button', { name: /^Show \d+ changes?$/ })
        .click();
      await page.getByRole('checkbox', { name: 'Import Race 3' }).check();
      await settle(page);
      await shot('racesense-import.png');
      await page.keyboard.press('Escape');
    },
  },
  {
    // Inventory: Workspace requests — the Account page's request card.
    slug: 'workspace-request',
    group: 'Collaboration and accounts',
    async capture({ page, shot }) {
      await page.goto(`${BASE}/account`);
      await settle(page);
      await shot('workspace-request.png');
    },
  },
  {
    // Inventory: Help panel. The point of the shot is that both things are
    // on screen at once, so it captures the standings with the panel open on
    // the section covering them.
    slug: 'help-panel',
    group: 'Collaboration and accounts',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/series/${await seriesId()}/standings`);
      await settle(page);
      await page.getByRole('button', { name: 'Help' }).click();
      const panel = page.getByTestId('help-panel');
      await panel.getByText('For this page').waitFor();
      // The pinned For-this-page entry, not the same title in the index below.
      await panel.getByRole('button', { name: 'Reading the standings' }).first().click();
      await panel.getByRole('heading', { name: 'Reading the standings' }).waitFor();
      await settle(page);
      await shot('help-panel.png');
      await panel.getByRole('button', { name: 'Minimise help' }).click();
    },
  },
  {
    // Inventory: Searching help. The point is the narrowing, so it captures
    // the index with a query typed and the results under the box.
    slug: 'help-search',
    group: 'Collaboration and accounts',
    async capture({ page, shot }) {
      await page.goto(`${BASE}/help`);
      await settle(page);
      await page.getByTestId('help-search').fill('discard');
      await page.getByTestId('help-search-results').waitFor();
      await settle(page);
      await shot('help-search.png');
    },
  },
  {
    // Inventory: Send feedback — the dialog with its attached context.
    slug: 'send-feedback',
    group: 'Collaboration and accounts',
    async capture({ page, shot }) {
      await page.goto(`${BASE}/`);
      await settle(page);
      await page.getByTestId('user-menu').click();
      await page.getByTestId('user-menu-feedback').click();
      const dialog = page.getByTestId('feedback-dialog');
      await dialog.waitFor();
      await page
        .getByTestId('feedback-message')
        .fill('The finish-entry screen is a joy — could the race switcher remember my last fleet filter?');
      await settle(page);
      await shot('send-feedback.png');
      await page.keyboard.press('Escape');
    },
  },
  {
    // Inventory: Tie-breaking — two boats crossing together, tied per A8.
    // LOCAL-only mutation: adds an empty race and two tied finishers.
    slug: 'tied-finishes',
    group: 'Entering results',
    async capture({ page, shot }) {
      if (!LOCAL) throw new Error('tied-finishes stages data and is local-mode only');
      // Use the scratch regatta: no start times, so rows commit instantly and
      // carry the tie affordance.
      await page.goto(`${BASE}/`);
      await settle(page);
      await page.getByRole('link', { name: 'Sample Junior Regatta 2026' }).click();
      await page.waitForURL(/\/series\/[^/]+/);
      const id = new URL(page.url()).pathname.split('/')[2];
      await page.goto(`${BASE}/series/${id}/races`);
      await settle(page);
      const rows = page.getByTestId('race-row');
      const before = await rows.count();
      await page.getByRole('button', { name: 'Add race', exact: true }).click();
      for (let i = 0; i < 40 && (await rows.count()) === before; i++) {
        await page.waitForTimeout(250);
      }
      await openRace(page, id, before + 1);
      // Two boats picked from the suggestions, then tie the second.
      for (let n = 0; n < 2; n++) {
        await page.getByLabel('Sail number').fill('1');
        await page.getByRole('option').first().click();
        await page.getByRole('listitem').nth(n).waitFor();
      }
      await page.getByRole('checkbox', { name: /^Tie / }).last().check();
      await settle(page);
      await shot('tied-finishes.png');
    },
  },
  {
    // Inventory: Unknown sail numbers — an unknown crossing recorded in the
    // finishing order, ready to Resolve. LOCAL-only mutation: adds an empty
    // race on the league to type into. Late in the registry so the extra
    // race stays out of every other shot.
    slug: 'unknown-sail',
    group: 'Entering results',
    async capture({ page, seriesId, shot }) {
      if (!LOCAL) throw new Error('unknown-sail stages data and is local-mode only');
      const id = await seriesId();
      await page.goto(`${BASE}/series/${id}/races`);
      await settle(page);
      const rows = page.getByTestId('race-row');
      const before = await rows.count();
      await page.getByRole('button', { name: 'Add race', exact: true }).click();
      for (let i = 0; i < 40 && (await rows.count()) === before; i++) {
        await page.waitForTimeout(250);
      }
      await openRace(page, id, before + 1);
      // A value that prefixes registered boats without matching one exactly,
      // filed as unknown with Shift+Enter — the recorded row is the shot.
      const input = page.getByLabel('Sail number');
      await input.fill('IRL2');
      await page.getByTestId('record-unknown-option').waitFor();
      await input.press('Shift+Enter');
      const unknownRow = page
        .getByRole('listitem')
        .filter({ hasText: /not registered|Unknown/i })
        .first();
      await unknownRow.waitFor();
      await scrollTo(page.getByText('Finishing order', { exact: true }).first());
      await highlight(unknownRow);
      await shot('unknown-sail.png');
    },
  },
  {
    // Inventory: Version history — the History tab with real texture: the
    // run's publishes and edits, plus a named checkpoint staged here.
    // LOCAL-only (the checkpoint is a mutation); late so the entries exist.
    slug: 'version-history',
    group: 'Reading and checking',
    async capture({ page, seriesId, shot }) {
      const id = await seriesId();
      if (LOCAL) {
        await page.goto(`${BASE}/series/${id}/history`);
        await settle(page);
        await page.getByRole('button', { name: 'Name this version' }).click();
        const dialog = page.getByRole('dialog');
        await dialog.waitFor();
        await dialog.getByRole('textbox').fill('Before protest hearing — R4');
        await dialog.getByRole('button', { name: /Name|Save/ }).click();
        await dialog.waitFor({ state: 'hidden' }).catch(() => {});
      }
      await page.goto(`${BASE}/series/${id}/history`);
      await settle(page);
      const list = page.getByTestId('revision-list');
      await list.waitFor();
      // Expand the newest expandable version's change detail.
      await list.getByRole('button').first().click().catch(() => {});
      await settle(page);
      await shot('version-history.png');
    },
  },
  {
    // Inventory: Fixed club handicap — the Fleets card with a fleet scored on
    // a club handicap and the club's own name for the number beside it.
    // LOCAL-only mutation: adds a fleet to the league, so it sits late in the
    // registry, after every shot that frames the fleet list.
    slug: 'fixed-tcf',
    group: 'Rating and handicap systems',
    async capture({ page, seriesId, shot }) {
      if (!LOCAL) throw new Error('fixed-tcf adds a fleet, so it is local-mode only');
      await page.goto(`${BASE}/series/${await seriesId()}/settings`);
      await settle(page);
      await page.locator('h2', { hasText: 'Fleets' }).locator('..').locator('button').click();
      await page.getByRole('button', { name: '+ Add fleet' }).click();
      await page.getByPlaceholder('Fleet name').fill('Class 1 HPH');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      const row = page.getByTestId('fleet-row').filter({ hasText: 'Class 1 HPH' });
      await row.getByRole('combobox').first().click();
      await page.getByRole('option', { name: 'Fixed TCF', exact: true }).click();
      const label = row.getByPlaceholder('TCF');
      await label.fill('HPH');
      await label.blur();
      await settle(page);
      await scrollTo(page.locator('h2', { hasText: 'Fleets' }));
      await shot('fixed-tcf.png');
    },
  },
  {
    // Inventory: Archive and trash — the foot of the series list with both
    // sections populated. LOCAL-only mutations, deliberately dead last.
    slug: 'archive-trash',
    group: 'Running a series',
    async capture({ page, shot }) {
      if (!LOCAL) throw new Error('archive-trash stages data and is local-mode only');
      // Archive the regatta and delete it into the Trash, then archive the
      // championship so both foot sections are populated. All from the home
      // page, mirroring the archive-series / delete-series e2e flows.
      await page.goto(`${BASE}/`);
      await settle(page);
      const regatta = 'Sample Junior Regatta 2026';
      await page.getByRole('button', { name: `Actions for ${regatta}` }).click();
      await page.getByRole('menuitem', { name: 'Archive' }).click();
      await page.getByRole('button', { name: /Archived \(1\)/ }).click();
      await page.getByRole('button', { name: `Actions for ${regatta}` }).click();
      await page.getByRole('menuitem', { name: /Delete/ }).click();
      await page.getByRole('button', { name: 'Delete series' }).click();
      await page.getByRole('button', { name: 'Actions for Sample Championship 2026' }).click();
      await page.getByRole('menuitem', { name: 'Archive' }).click();
      // Expand both sections and frame the foot of the list.
      await page.getByRole('button', { name: /Archived \(1\)/ }).click();
      await page.getByRole('button', { name: /Trash \(1\)/ }).click();
      await settle(page);
      await page.getByRole('button', { name: /Trash \(1\)/ }).scrollIntoViewIfNeeded();
      await shot('archive-trash.png');
    },
  },
  {
    // Inventory: Series search — a search on the home list finding a series
    // in the archive. Runs after archive-trash, which leaves the championship
    // archived; a single-shot run, which has only the sign-up samples,
    // archives the regatta instead and searches for the venue it shares with
    // the active league. LOCAL-only.
    slug: 'series-search',
    group: 'Running a series',
    async capture({ page, shot }) {
      if (!LOCAL) throw new Error('series-search stages data and is local-mode only');
      await page.goto(`${BASE}/`);
      await settle(page);
      let query = 'championship';
      if ((await page.getByRole('button', { name: /Archived \(/ }).count()) === 0) {
        await page.getByRole('button', { name: 'Actions for Sample Junior Regatta 2026' }).click();
        await page.getByRole('menuitem', { name: 'Archive' }).click();
        await page.getByRole('button', { name: /Archived \(/ }).waitFor();
        query = 'howth';
      }
      await page.getByLabel('Search series').fill(query);
      await page.getByRole('heading', { name: /Archived \(\d+ of \d+\)/ }).waitFor();
      await settle(page);
      await shot('series-search.png');
    },
  },
  {
    // Inventory: Workspace activity log — the workspace Activity tab after
    // everything this run has done, archive-trash's deletion included, so the
    // feed carries a workspace-level entry among the series-scoped ones.
    slug: 'workspace-activity',
    group: 'Collaboration and accounts',
    async capture({ page, seriesId, shot }) {
      await page.goto(`${BASE}/workspace/activity`);
      await settle(page);
      if (LOCAL && (await page.getByTestId('workspace-activity-empty').count()) > 0) {
        // A single-shot run: a fresh user with nothing logged yet. Stage a
        // race-day edit on the league (a series-linked entry) and the same
        // archive-and-delete the archive-trash shot performs (a
        // workspace-level one).
        await page.goto(`${BASE}/series/${await seriesId()}/races`);
        await settle(page);
        await page.getByRole('button', { name: 'Add race' }).click();
        await settle(page);
        await page.goto(`${BASE}/`);
        await settle(page);
        const regatta = 'Sample Junior Regatta 2026';
        await page.getByRole('button', { name: `Actions for ${regatta}` }).click();
        await page.getByRole('menuitem', { name: 'Archive' }).click();
        await page.getByRole('button', { name: /Archived \(1\)/ }).click();
        await page.getByRole('button', { name: `Actions for ${regatta}` }).click();
        await page.getByRole('menuitem', { name: /Delete/ }).click();
        await page.getByRole('button', { name: 'Delete series' }).click();
        await page.getByText(regatta).first().waitFor({ state: 'hidden' });
        await page.goto(`${BASE}/workspace/activity`);
        await settle(page);
      }
      await page.getByTestId('workspace-activity').waitFor();
      await shot('workspace-activity.png');
    },
  },
  {
    // Inventory: Connected apps — the consent page an outside app's user
    // sees: the app, the workspace chosen a step before, and what it may do.
    // Local mode only: the gate is operator-managed and the app is
    // registered straight into the database.
    slug: 'connected-apps',
    group: 'Collaboration and accounts',
    async capture({ page, shot }) {
      await dbEnableOperatorFeature('connected-apps');
      const clientId = await dbRegisterOAuthApp('Course Plotter', 'https://courseplotter.example.com');
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: 'http://127.0.0.1:9999/callback',
        scope: 'read races offline_access',
        state: 'shot',
        code_challenge: createHash('sha256').update(randomBytes(32).toString('base64url')).digest('base64url'),
        code_challenge_method: 'S256',
      });
      await page.goto(`${BASE}/api/auth/oauth2/authorize?${query}`);
      await page.getByTestId('oauth-workspace').waitFor();
      await page.getByRole('button', { name: 'Continue' }).click();
      await page.getByTestId('oauth-consent').waitFor();
      await settle(page);
      await shot('connected-apps.png');
    },
  },
  {
    // Inventory: Elapsed-time recording — a finish sheet kept on a stopwatch.
    //
    // Builds its own race rather than borrowing one: the recording mode locks
    // once a sheet carries times, and every race in the sample already does.
    // Last in the list so the extra race can't disturb anything downstream —
    // the local run seeds a fresh sample each time, so nothing needs undoing.
    slug: 'elapsed-times',
    group: 'Entering results',
    async capture({ page, seriesId, shot }) {
      if (!LOCAL) throw new Error('elapsed-times builds a race, so it is local-mode only');
      const id = await seriesId();
      await page.goto(`${BASE}/series/${id}/races`);
      await settle(page);
      const raceNumbers = async () =>
        (await page.getByText(/^Race \d+\b/).allTextContents())
          .map((t) => Number(/^Race (\d+)/.exec(t)?.[1]))
          .filter((n) => Number.isFinite(n));
      const highest = Math.max(...await raceNumbers());
      await page.getByRole('button', { name: 'Add race' }).click();
      await settle(page);
      // Open the race just added by its number — the sample's races are all
      // fully entered, and this one has to start empty for the mode to be
      // changeable.
      await openRace(page, id, highest + 1);
      await page.getByRole('button', { name: 'Edit ▸' }).click();
      await page.getByRole('button', { name: 'Add start' }).click();
      const startDialog = page.getByRole('dialog');
      await startDialog.waitFor();
      await startDialog.getByLabel('Gun time').fill('19:00:00');
      await startDialog.getByRole('checkbox', { name: /^Class 1 IRC/ }).check();
      await startDialog.getByRole('button', { name: 'Save' }).click();
      await startDialog.waitFor({ state: 'hidden' });
      const done = page.getByRole('button', { name: 'Done' });
      if (await done.isVisible().catch(() => false)) await done.click();
      const finishTab = page.getByRole('button', { name: 'Finish entry' });
      if (await finishTab.isVisible().catch(() => false)) await finishTab.click();
      await settle(page);

      const mode = page.getByTestId('finish-recording-mode');
      await mode.waitFor();
      await mode.click();
      await page.getByRole('option', { name: 'Elapsed times' }).click();
      await settle(page);

      // Four boats off the entry list, in crossing order, as a stopwatch
      // recorder would read them out.
      const sails = (await page.getByTestId(/^non-finisher-/).evaluateAll((els) =>
        els.map((e) => e.getAttribute('data-testid')!.replace('non-finisher-', '')),
      )).slice(0, 4);
      const elapsed = ['1:48:12', '1:51:04', '1:52:37', '1:58:20'];
      for (const [i, sail] of sails.entries()) {
        await page.getByLabel('Sail number').fill(sail);
        await page.getByRole('button', { name: 'Add', exact: true }).click();
        const prompt = page.getByRole('textbox', { name: 'Elapsed time', exact: true });
        await prompt.waitFor();
        await prompt.fill(elapsed[i]);
        await page.getByRole('button', { name: 'Add', exact: true }).click();
      }
      await settle(page);
      await scrollTo(page.getByText('Finishing order', { exact: true }).first());
      await shot('elapsed-times.png');
    },
  },
  {
    // Inventory: Finish sheet submissions — the scorer's review of a sheet
    // the committee boat submitted for Race 3: two boats the other way round
    // from the current sheet, one the recorder couldn't place, a start time
    // taken on the water. LOCAL-only mutation: stages the submission, and
    // dismisses it afterwards so Race 3 is left as it was.
    slug: 'finish-submissions',
    group: 'Entering results',
    async capture({ page, seriesId, shot }) {
      if (!LOCAL) throw new Error('finish-submissions stages a submission and is local-mode only');
      await dbEnableOperatorFeature('finish-submissions');
      const id = await seriesId();
      const races = (await (await page.request.get(`${BASE}/api/v1/series/${id}/races`)).json()) as { id: string; raceNumber: number }[];
      const raceId = races.find((r) => r.raceNumber === 3)!.id;
      const current = (await (await page.request.get(`${BASE}/api/v1/races/${raceId}/finishes`)).json()) as {
        competitorId: string | null; sortOrder: number | null; finishTime?: string; resultCode: string | null;
      }[];
      const starts = (await (await page.request.get(`${BASE}/api/v1/races/${raceId}/starts`)).json()) as { id: string; startTime?: string }[];
      const order = current.filter((f) => f.sortOrder !== null && f.competitorId).sort((a, b) => a.sortOrder! - b.sortOrder!);
      [order[2], order[3]] = [order[3], order[2]];
      const submissionId = crypto.randomUUID();
      const sent = await page.request.put(`${BASE}/api/v1/races/${raceId}/submissions/${submissionId}`, {
        data: {
          revision: 1,
          recordedBy: 'Committee boat',
          starts: starts.filter((st) => st.startTime).slice(0, 1).map((st) => ({ startId: st.id, startTime: '19:00:20' })),
          finishes: [
            ...order.map((f, i) => ({ id: `f${i + 1}`, competitorId: f.competitorId, finishTime: f.finishTime ?? null })),
            { id: 'x', sailNumber: 'IRL 4411', finishTime: null },
          ],
          complete: true,
        },
      });
      if (!sent.ok()) throw new Error(`staging the submission: ${sent.status()} ${await sent.text()}`);
      await openRace(page, id, 3);
      const panel = page.getByTestId('finish-submissions-panel');
      await panel.waitFor();
      await panel.getByRole('button', { name: 'Review' }).click();
      await page.getByTestId('submission-diff').waitFor();
      await settle(page);
      await shot('finish-submissions.png');
      await page.keyboard.press('Escape');
      await page.request.post(`${BASE}/api/v1/races/${raceId}/submissions/${submissionId}/review`, {
        data: { status: 'dismissed', revision: 1 },
      });
    },
  },
  {
    // Inventory: Mixed laps — a Laps column on the finish sheet, the slowest
    // boat sent round once while the rest sailed two.
    //
    // Builds its own race, like elapsed-times, so the sample's races are left
    // alone; last in the list for the same reason.
    slug: 'mixed-laps',
    group: 'Entering results',
    async capture({ page, seriesId, shot }) {
      if (!LOCAL) throw new Error('mixed-laps builds a race, so it is local-mode only');
      await ensureFeature(page, 'mixed-laps');
      const id = await seriesId();
      await page.goto(`${BASE}/series/${id}/races`);
      await settle(page);
      const raceNumbers = async () =>
        (await page.getByText(/^Race \d+\b/).allTextContents())
          .map((t) => Number(/^Race (\d+)/.exec(t)?.[1]))
          .filter((n) => Number.isFinite(n));
      const highest = Math.max(...await raceNumbers());
      await page.getByRole('button', { name: 'Add race' }).click();
      await settle(page);
      await openRace(page, id, highest + 1);
      await page.getByRole('button', { name: 'Edit ▸' }).click();
      await page.getByRole('button', { name: 'Add start' }).click();
      const startDialog = page.getByRole('dialog');
      await startDialog.waitFor();
      await startDialog.getByLabel('Gun time').fill('19:00:00');
      await startDialog.getByRole('checkbox', { name: /^Class 3 IRC/ }).check();
      await startDialog.getByRole('button', { name: 'Save' }).click();
      await startDialog.waitFor({ state: 'hidden' });
      const done = page.getByRole('button', { name: 'Done' });
      if (await done.isVisible().catch(() => false)) await done.click();
      const finishTab = page.getByRole('button', { name: 'Finish entry' });
      if (await finishTab.isVisible().catch(() => false)) await finishTab.click();
      await settle(page);

      // Four boats in crossing order; the first across sailed one lap of two.
      const sails = (await page.getByTestId(/^non-finisher-/).evaluateAll((els) =>
        els.map((e) => e.getAttribute('data-testid')!.replace('non-finisher-', '')),
      )).slice(0, 4);
      const times = ['19:41:20', '20:08:45', '20:11:02', '20:16:38'];
      for (const [i, sail] of sails.entries()) {
        await page.getByLabel('Sail number').fill(sail);
        await page.getByRole('button', { name: 'Add', exact: true }).click();
        const prompt = page.getByRole('textbox', { name: 'Finish time', exact: true });
        await prompt.waitFor();
        await prompt.fill(times[i]);
        await page.getByRole('button', { name: 'Add', exact: true }).click();
      }
      await page.getByTestId('turn-on-laps').click();
      await page.getByTestId('full-course-laps').fill('2');
      await page.getByRole('button', { name: 'Set', exact: true }).click();
      const short = page.getByTestId(`laps-${sails[0]}`);
      await short.fill('1');
      await short.press('Enter');
      await settle(page);
      await scrollTo(page.getByText('Finishing order', { exact: true }).first());
      await shot('mixed-laps.png');
    },
  },
  {
    // Inventory: Time to win, rating to win and speed — an IRC race table in
    // Preview with the three columns on. Sets the series' own columns and
    // gives race 1's starts a course length, then puts both back.
    slug: 'race-time-to-win',
    group: 'Publishing',
    async capture({ page, seriesId, shot }) {
      if (!LOCAL) throw new Error('race-time-to-win changes the series, so it is local-mode only');
      await ensureFeature(page, 'custom-columns');
      const id = await seriesId();
      await page.goto(`${BASE}/series/${id}/settings`);
      await settle(page);
      const heading = page.getByRole('heading', { name: 'Competitor fields' });
      await heading.locator('..').getByRole('button', { name: 'Edit ▸' }).click();
      await page.getByRole('button', { name: /^(Change|Edit) results columns…$/ }).click();
      const dialog = page.getByTestId('results-columns-dialog');
      const intro = dialog.getByRole('button', { name: 'Set this series’ columns' });
      if (await intro.isVisible()) await intro.click();
      for (const name of ['Time to win', 'Rating to win', 'Speed (kn)']) {
        const box = dialog.getByRole('checkbox', { name: `Show ${name}` });
        if (!(await box.isChecked())) {
          await box.click();
          await expectChecked(box);
        }
      }
      await dialog.getByRole('button', { name: 'Done' }).click();
      await dialog.waitFor({ state: 'hidden' });
      await dbSetRaceDistance(id, 1, 6.4);
      try {
        await page.goto(`${BASE}/series/${id}/standings`);
        await settle(page);
        await page.getByRole('button', { name: 'Preview', exact: true }).click();
        const preview = page.getByRole('dialog');
        await preview.getByRole('heading', { name: 'Preview results' }).waitFor();
        const frame = page.frameLocator('iframe[title="Results preview"]');
        const table = frame.locator('#r1');
        await table.waitFor();
        // The race's heading at the top of the preview, its table below.
        await table.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await settle(page);
        await shot('race-time-to-win.png');
        await page.keyboard.press('Escape');
        await preview.waitFor({ state: 'hidden' }).catch(() => {});
      } finally {
        await dbSetRaceDistance(id, 1, null);
        await page.goto(`${BASE}/series/${id}/settings`);
        await settle(page);
        await heading.locator('..').getByRole('button', { name: 'Edit ▸' }).click();
        await page.getByRole('button', { name: /^(Change|Edit) results columns…$/ }).click();
        await dialog.getByRole('button', { name: 'Use automatic columns' }).click();
        await dialog.getByTestId('automatic-confirm').getByRole('button', { name: 'Use automatic columns' }).click();
        await dialog.waitFor({ state: 'hidden' });
      }
    },
  },
];

/** Wait for a controlled checkbox to show the state its save settled on. */
async function expectChecked(box: ReturnType<Page['locator']>): Promise<void> {
  for (let i = 0; i < 50 && !(await box.isChecked()); i++) await box.page().waitForTimeout(100);
  if (!(await box.isChecked())) throw new Error('checkbox did not turn on');
}

/** Set (or, with null, clear) the course length of a race's starts at the
 *  database: the sample's starts carry none, and the start dialog's edit
 *  path is not what the shot is of. Local mode only. */
async function dbSetRaceDistance(seriesId: string, raceNumber: number, distanceNm: number | null): Promise<void> {
  if (!LOCAL) throw new Error('dbSetRaceDistance is local-mode prep only');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL not set — run via pnpm feature-shots:local');
  const sql = postgres(url, { max: 1 });
  try {
    await sql`update race_starts set distance_nm = ${distanceNm} where race_id in (select id from races where series_id = ${seriesId} and race_number = ${raceNumber})`;
  } finally {
    await sql.end();
  }
}

/** A made-up league's results page, with `content` where its results go. */
function clubWebsite(content: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Results</title>
<style>
body { margin: 0; font-family: Georgia, serif; color: #22302a; background: #fff; }
header { background: #1f5a46; color: #fff; padding: 26px 60px 0; }
header strong { font-size: 30px; font-weight: 600; }
nav { display: flex; gap: 34px; padding: 20px 0 0; font: 16px system-ui, sans-serif; }
nav span { padding-bottom: 14px; }
nav .here { border-bottom: 4px solid #f2c14e; }
main { max-width: 1240px; margin: 0 auto; padding: 26px 40px 60px; }
main > h1 { font-size: 26px; font-weight: 600; margin: 0 0 18px; }
</style></head><body>
<header><strong>Fingal Cruiser League</strong>
<nav><span>The league</span><span>Calendar</span><span class="here">Results</span><span>Classes</span><span>Enter</span><span>Contact</span></nav></header>
<main><h1>Results</h1>
${content}
</main></body></html>`;
}

/** Open a published fleet page (by URL substring) in the anonymous context,
 *  resolved via the workspace's public index. */
async function openPublicFleetPage(
  page: Page,
  anon: BrowserContext,
  urlPart: string,
): Promise<Page> {
  await page.goto(`${BASE}/workspace/published`);
  await settle(page);
  const anyHref = await page
    .locator('a[href*="/p/"]')
    .first()
    .getAttribute('href', { timeout: 10_000 });
  if (!anyHref) throw new Error('no published pages found');
  const ws = new URL(anyHref, BASE).pathname.split('/')[2];
  const pub = await anon.newPage();
  await pub.goto(`${BASE}/p/${ws}`);
  await settle(pub);
  const href = await pub
    .locator(`a[href*="${urlPart}"]`)
    .first()
    .getAttribute('href', { timeout: 10_000 });
  if (!href) throw new Error(`no ${urlPart} link on the public index`);
  await pub.goto(new URL(href, BASE).toString());
  await settle(pub);
  return pub;
}

/** The self-service gates batch 2 needs — switched on through the real
 *  Features card (which is itself the feature-toggles shot). */
const BATCH_GATES = [
  'sub-series',
  'race-management-metadata',
  'csv-finish-import',
  'race-scoring-options',
  'results-status',
] as const;

const enabledGates = new Set<string>();

/** LOCAL-only: switch an operator-managed feature (selfService: false) on for
 *  the throwaway user's personal workspace through provision-org's
 *  `setOrgFeature` — the operator seam — which also seeds the feature's demo
 *  sample (the split-fleets championship) exactly as a real provisioning
 *  would. Needs DATABASE_URL (feature-shots:local wraps the script in
 *  `local-env.sh --local-db`). */
async function dbEnableOperatorFeature(key: FeatureKey): Promise<void> {
  if (!LOCAL) throw new Error('dbEnableOperatorFeature is local-mode prep only');
  if (enabledGates.has(key)) return;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL not set — run via pnpm feature-shots:local');
  const sql = postgres(url, { max: 1 });
  try {
    const db = drizzle(sql, { schema });
    const [u] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.email, localUserEmail.toLowerCase()))
      .limit(1);
    if (!u) throw new Error(`user ${localUserEmail} not found`);
    const slug = `u-${u.id.slice(0, 16)}`;
    await setOrgFeature(db, { orgSlugOrId: slug, feature: key, enabled: true });
  } finally {
    await sql.end();
  }
  enabledGates.add(key);
}

/** Register an outside app straight into `oauth_client`, as the operator's
 *  `oauth-client create` would through the provider, with a loopback
 *  redirect the capture never follows. Local mode only. */
async function dbRegisterOAuthApp(name: string, uri: string): Promise<string> {
  if (!LOCAL) throw new Error('dbRegisterOAuthApp is local-mode prep only');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL not set — run via pnpm feature-shots:local');
  const sql = postgres(url, { max: 1 });
  const clientId = randomBytes(16).toString('hex');
  try {
    const db = drizzle(sql, { schema });
    const now = new Date();
    await db.insert(schema.oauthClient).values({
      id: `oac_${randomBytes(16).toString('hex')}`,
      clientId,
      name,
      uri,
      redirectUris: ['http://127.0.0.1:9999/callback'],
      scopes: ['read', 'races', 'publish', 'offline_access'],
      grantTypes: ['authorization_code', 'refresh_token'],
      responseTypes: ['code'],
      tokenEndpointAuthMethod: 'none',
      applicationType: 'native',
      metadata: JSON.stringify({ firstParty: false }),
      createdAt: now,
      updatedAt: now,
    });
  } finally {
    await sql.end();
  }
  return clientId;
}

/** Set a championship's words at the database. The app settles them once a
 *  race exists, and a capture of the same raced sample in the other wording
 *  has to get past that. Local mode only. */
async function dbSetSplitFleetVocabulary(seriesId: string, key: VocabularyKey): Promise<void> {
  if (!LOCAL) throw new Error('dbSetSplitFleetVocabulary is local-mode prep only');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL not set — run via pnpm feature-shots:local');
  const sql = postgres(url, { max: 1 });
  try {
    await sql`update series set qf_config = jsonb_set(qf_config, '{vocabulary}', to_jsonb(${key}::text)) where id = ${seriesId}`;
  } finally {
    await sql.end();
  }
}

/** Switch a self-service feature on via the Workspace-settings Features card.
 *  Idempotent; no-op when the toggle is already on (e.g. production mode with
 *  a pre-configured workspace). */
/**
 * A Cruisers YTC series of Mayo Sailing Club's boats, imported as a
 * .sailscoring file: the boats and sail numbers as the RORC lists them
 * (entered bare, as the club enters them), with invented helms. Crozz carries
 * 920, the number it raced the spring on before its certificate was reissued.
 */
async function importYtcSample(page: Page): Promise<string> {
  const fleetId = randomUUID();
  const boats: Array<[string, string, string, number?]> = [
    ['3062', 'Crozz', 'Aoife Walsh', 920],
    ['2552', 'Fusion', 'Ciarán Burke'],
    ['1552', 'Movita', 'Niamh Gallagher'],
    ['7059', 'Humdinger', 'Declan Moran'],
    ['930', 'Uforia', 'Sinéad Kelly'],
    ['8598', 'Elixir', 'Pádraig Joyce'],
    ['1558', 'Freebird', 'Orla Heneghan'],
  ];
  const file = {
    formatVersion: 76,
    seriesId: randomUUID(),
    exportedAt: new Date().toISOString(),
    series: {
      name: 'Cruisers YTC Autumn Series 2026',
      venue: 'Mayo Sailing Club',
      startDate: '2026-07-23',
      endDate: '2026-08-27',
      venueLogoUrl: '',
      eventLogoUrl: '',
      discardThresholds: [],
      dnfScoring: 'startingArea',
      ftpHost: '',
      ftpPath: '',
      includeJsonExport: true,
      enabledCompetitorFields: ['boatName'],
      primaryPersonLabel: 'helm',
      scoringMode: 'handicap',
    },
    fleets: [{ id: fleetId, name: 'Cruisers YTC', displayOrder: 0, scoringSystem: 'ytc' }],
    competitors: boats.map(([sailNumber, boatName, helm, ytcNumber]) => ({
      id: randomUUID(),
      fleetIds: [fleetId],
      sailNumber,
      boatName,
      names: [helm],
      clubs: ['Mayo Sailing Club'],
      gender: '',
      age: null,
      ...(ytcNumber != null ? { ytcNumber } : {}),
    })),
    races: [],
  };
  const res = await page.request.post(`${BASE}/api/v1/series/import`, {
    data: { content: JSON.stringify(file) },
  });
  if (!res.ok()) throw new Error(`YTC sample import failed: HTTP ${res.status()} ${await res.text()}`);
  return ((await res.json()) as { id: string }).id;
}

/**
 * One sheet of a workbook drawn the way a spreadsheet program shows it —
 * column letters, row numbers, the sheet tabs along the bottom — for the
 * spreadsheet-export shot. Cells print as the program would print them:
 * a spreadsheet time as h:mm:ss, true/false as TRUE/FALSE.
 */
function renderWorkbookGrid(
  sheets: Array<{ sheet: string; data: unknown[][] }>,
  active: string,
): string {
  const data = sheets.find((s) => s.sheet === active)?.data ?? [];
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const cell = (v: unknown): { text: string; right: boolean } => {
    if (v == null) return { text: '', right: false };
    if (v instanceof Date) {
      // A time or duration comes back as a time on Excel's day zero, the
      // "1900-01-00" Excel shows, which is 1899-12-31.
      const secs = Math.round((v.getTime() - Date.UTC(1899, 11, 31)) / 1000);
      if (secs >= 0 && secs < 10 * 86_400) {
        const h = Math.floor(secs / 3600);
        const mm = String(Math.floor((secs % 3600) / 60)).padStart(2, '0');
        const ss = String(secs % 60).padStart(2, '0');
        return { text: `${h}:${mm}:${ss}`, right: true };
      }
      return { text: v.toISOString().slice(0, 10), right: true };
    }
    if (typeof v === 'boolean') return { text: v ? 'TRUE' : 'FALSE', right: false };
    if (typeof v === 'number') return { text: String(Number(v.toFixed(4))), right: true };
    return { text: String(v), right: false };
  };
  const letter = (i: number): string => (i < 26 ? '' : letter(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));
  const width = Math.max(...data.map((r) => r.length), 0);
  const rows = data.slice(0, 40).map((row, r) => {
    const tds = Array.from({ length: width }, (_, c) => {
      const { text, right } = cell(row[c]);
      return `<td class="${r === 0 ? 'head' : right ? 'num' : ''}">${esc(text)}</td>`;
    }).join('');
    return `<tr><th class="rownum">${r + 1}</th>${tds}</tr>`;
  });
  const letters = Array.from({ length: width }, (_, c) => `<th>${letter(c)}</th>`).join('');
  const tabs = sheets.map((s) => `<span class="tab${s.sheet === active ? ' on' : ''}">${esc(s.sheet)}</span>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 0; font: 13px/1.2 Calibri, Carlito, 'Segoe UI', Arial, sans-serif; color: #222; background: #fff; }
    .grid { height: calc(100vh - 34px); overflow: hidden; }
    table { border-collapse: collapse; white-space: nowrap; }
    th { background: #f3f3f3; color: #555; font-weight: normal; border: 1px solid #d4d4d4; padding: 3px 6px; }
    th.rownum { text-align: right; min-width: 26px; }
    td { border: 1px solid #e1e1e1; padding: 3px 6px; max-width: 170px; overflow: hidden; text-overflow: clip; }
    td.head { font-weight: bold; background: #fafafa; }
    td.num { text-align: right; font-variant-numeric: tabular-nums; }
    .tabs { position: fixed; bottom: 0; left: 0; right: 0; height: 34px; background: #f3f3f3; border-top: 1px solid #d4d4d4; display: flex; align-items: stretch; padding-left: 36px; }
    .tab { padding: 8px 16px; color: #444; border-right: 1px solid #d4d4d4; }
    .tab.on { background: #fff; color: #1d6f42; font-weight: bold; border-bottom: 3px solid #1d6f42; }
  </style></head><body><div class="grid"><table><tr><th></th>${letters}</tr>${rows.join('')}</table></div><div class="tabs">${tabs}</div></body></html>`;
}

async function ensureFeature(page: Page, key: string): Promise<void> {
  if (enabledGates.has(key)) return;
  await page.goto(`${BASE}/workspace`);
  await settle(page);
  const toggle = page.getByTestId(`feature-toggle-${key}`);
  await toggle.waitFor({ timeout: 15_000 });
  if (!(await toggle.isChecked())) {
    await toggle.click();
    // Checked = the PATCH resolved (and any demo sample was seeded).
    for (let i = 0; i < 40 && !(await toggle.isChecked()); i++) {
      await page.waitForTimeout(250);
    }
  }
  enabledGates.add(key);
}

// ── Helpers ──────────────────────────────────────────────────────────────────

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Settle: network quiet, then a beat for fonts/animations. */
async function settle(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(400);
}

/** Scroll the shot's subject to lead the frame — 'start' pins it to the top
 *  of the viewport, 'center' frames it with context around. */
async function scrollTo(
  locator: ReturnType<Page['locator']>,
  block: 'start' | 'center' = 'start',
) {
  await locator.evaluate(
    (el, b) => el.scrollIntoView({ block: b as ScrollLogicalPosition, behavior: 'instant' }),
    block,
  );
  await locator.page().waitForTimeout(300);
}

/** Draw a presentation ring around the shot's subject — for features whose
 *  UI is a small affordance that would otherwise be easy to miss. */
async function highlight(locator: ReturnType<Page['locator']>) {
  const box = await locator.boundingBox();
  if (!box) return;
  await locator.page().evaluate(({ x, y, width, height }) => {
    const ring = document.createElement('div');
    // Fixed positioning: boundingBox is viewport-relative, and the shot is
    // taken with no further scrolling, so no document-coordinate math.
    Object.assign(ring.style, {
      position: 'fixed',
      left: `${x - 10}px`,
      top: `${y - 10}px`,
      width: `${width + 20}px`,
      height: `${height + 20}px`,
      border: '3px solid #fb3a3b',
      borderRadius: '10px',
      boxShadow: '0 0 0 6px rgba(251, 58, 59, 0.15)',
      pointerEvents: 'none',
      zIndex: '99999',
    });
    document.body.append(ring);
  }, box);
}

/** Open a settings card's inline editor by its heading text — every card has
 *  an identical "Edit ▸", so walk up from the heading to its card. */
async function openCardEdit(page: Page, heading: string) {
  await page.evaluate((title) => {
    const heads = [...document.querySelectorAll<HTMLElement>('h1,h2,h3,h4,div,span')].filter(
      (e) => e.childElementCount === 0 && e.textContent?.trim() === title,
    );
    for (const h of heads) {
      for (let node = h.parentElement, i = 0; node && i < 8; node = node.parentElement, i++) {
        const btn = [...node.querySelectorAll('button')].find(
          (b) => b.textContent?.trim() === 'Edit ▸',
        );
        if (btn) {
          btn.click();
          return;
        }
      }
    }
    throw new Error(`${title} card Edit ▸ not found`);
  }, heading);
  await settle(page);
}

/** A race's finish-entry screen — shared by the result-entry shots. */
async function openRace(page: Page, seriesId: string, raceNumber: number) {
  await page.goto(`${BASE}/series/${seriesId}/races`);
  await settle(page);
  await page.getByText(new RegExp(`^Race ${raceNumber}\\b`)).first().click();
  await page.waitForURL(/\/races\/[^/]+/);
  const finishTab = page.getByRole('button', { name: 'Finish entry' });
  if (await finishTab.isVisible().catch(() => false)) await finishTab.click();
  await settle(page);
}

/**
 * Publish the series' Entries page and hand back its public href.
 *
 * In a full run the sample league was published before the entry-list gate
 * went on, so its Entries page does not exist yet — hence publishing again
 * with it ticked, which is why the dialog's button reads Re-publish the
 * second time round.
 */
/** A small wordmark standing in for a sponsor's logo: made-up names, so the
 *  shot implies no real company's backing. */
function sampleWordmark(text: string, fill: string): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='240' height='64'><rect width='240' height='64' rx='10' fill='${fill}'/><text x='120' y='41' font-family='Georgia,serif' font-size='22' fill='white' text-anchor='middle'>${text}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Give the sample league sponsors and a trophy donor for the length of
 *  `body`, then put its list back. */
async function withSampleSponsors(page: Page, id: string, body: () => Promise<void>): Promise<void> {
  const original = (await (await page.request.get(`${BASE}/api/v1/series/${id}`)).json()) as { sponsors?: unknown };
  const putSponsors = async (sponsors: unknown) => {
    const current = (await (await page.request.get(`${BASE}/api/v1/series/${id}`)).json()) as Record<string, unknown>;
    const res = await page.request.put(`${BASE}/api/v1/series/${id}`, { data: { ...current, sponsors } });
    if (!res.ok()) throw new Error(`sample sponsors: PUT series ${res.status()}`);
  };
  await putSponsors([
    { name: 'Harbour Chandlery', kind: 'sponsor', logoUrl: sampleWordmark('Harbour Chandlery', '#0b5d7a') },
    { name: 'Lighthouse Marine', kind: 'sponsor', logoUrl: sampleWordmark('Lighthouse Marine', '#8a3b12') },
    { name: 'The Quay Bar', kind: 'sponsor' },
    { name: 'the Murphy family', kind: 'donor' },
  ]);
  try {
    await body();
  } finally {
    await putSponsors(original.sponsors ?? []);
  }
}

/** Give the sample league two prizes for the length of `body`, then put its
 *  prize list back: Class 1's IRC podium, and its ECHO podium passing over
 *  the IRC prize-winners (DBSC NoR 9.2). */
async function withSamplePrizes(page: Page, id: string, body: () => Promise<void>): Promise<void> {
  const original = (await (await page.request.get(`${BASE}/api/v1/series/${id}`)).json()) as { prizes?: unknown };
  const fleets = (await (await page.request.get(`${BASE}/api/v1/series/${id}/fleets`)).json()) as { id: string; name: string }[];
  const fleetId = (name: string) => {
    const fleet = fleets.find((f) => f.name === name);
    if (!fleet) throw new Error(`sample prizes: no fleet named ${name}`);
    return fleet.id;
  };
  const putPrizes = async (prizes: unknown) => {
    const current = (await (await page.request.get(`${BASE}/api/v1/series/${id}`)).json()) as Record<string, unknown>;
    const res = await page.request.put(`${BASE}/api/v1/series/${id}`, { data: { ...current, prizes } });
    if (!res.ok()) throw new Error(`sample prizes: PUT series ${res.status()}`);
  };
  const ircId = crypto.randomUUID();
  await putPrizes([
    {
      id: ircId,
      name: 'Class 1 IRC 1st, 2nd, 3rd',
      recipientCount: 3,
      clauses: [{ kind: 'fleet', fleetId: fleetId('Class 1 IRC') }],
    },
    {
      id: crypto.randomUUID(),
      name: 'Class 1 ECHO 1st, 2nd, 3rd',
      recipientCount: 3,
      clauses: [
        { kind: 'fleet', fleetId: fleetId('Class 1 ECHO') },
        { kind: 'not-awarded', prizeId: ircId },
      ],
    },
  ]);
  try {
    await body();
  } finally {
    await putPrizes(original.prizes ?? []);
  }
}

/** The series' Publishing tab, once it has loaded the publication. */
async function openPublishingTab(page: Page, seriesId: string): Promise<Locator> {
  await page.goto(`${BASE}/series/${seriesId}/publishing`);
  const tab = page.getByTestId('publishing-tab');
  await tab.getByTestId('publication-status').waitFor({ timeout: 30_000 });
  await settle(page);
  return tab;
}

/** Publish, on the Publishing tab: the button counts the ticked pages. */
const PUBLISH = /^Publish( \d+ pages?)?$/;

/** LOCAL-mode prep only: add a page to the series, or change it if an earlier
 *  shot in the run added it. */
async function describePage(
  page: Page,
  tab: Locator,
  name: string,
  fill: (dialog: Locator) => Promise<void>,
): Promise<void> {
  if (!LOCAL) throw new Error('describePage is local-mode prep only');
  const actions = tab.getByRole('button', { name: `Actions for ${name}`, exact: true });
  const adding = !(await actions.isVisible());
  if (adding) {
    await tab.getByRole('button', { name: '+ Add page' }).click();
  } else {
    await actions.click();
    await page.getByRole('menuitem', { name: 'Edit page…' }).click();
  }
  const dialog = page.getByTestId('page-dialog');
  await dialog.getByLabel('Page name').fill(name);
  await fill(dialog);
  await dialog.getByRole('button', { name: adding ? 'Add page' : 'Save', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await actions.waitFor();
  await settle(page);
}

/** LOCAL-mode prep only: tick one page on the Publishing tab, publish, and
 *  return the URL the page went to. */
async function publishPageOnTab(page: Page, tab: Locator, name: string, url: RegExp): Promise<string> {
  if (!LOCAL) throw new Error('publishPageOnTab is local-mode prep only');
  const box = tab.getByRole('checkbox', { name: `Publish ${name}`, exact: true });
  if (!(await box.isChecked())) await box.check();
  await tab.getByRole('button', { name: PUBLISH }).click();
  await tab.getByTestId('just-published').waitFor({ timeout: 30_000 });
  const link = tab.getByTestId('page-list').getByRole('link', { name: url });
  await link.waitFor({ timeout: 30_000 });
  const href = await link.getAttribute('href');
  if (!href) throw new Error(`no ${url} link after publishing`);
  return href;
}

async function publishEntriesPage(page: Page, seriesId: string, suffix = '/entries'): Promise<string> {
  const tab = await openPublishingTab(page, seriesId);
  const name = suffix === '/schedule' ? 'Schedule' : 'Entries';
  return publishPageOnTab(page, tab, name, new RegExp(`${suffix.replace('/', '\\/')}$`));
}

/** The id of a series in the workspace, by name. */
async function seriesIdByName(page: Page, name: string): Promise<string> {
  await page.goto(`${BASE}/`);
  await settle(page);
  await page.getByRole('link', { name }).first().click();
  await page.waitForURL(/\/series\/[^/]+/);
  return new URL(page.url()).pathname.split('/')[2];
}

/** LOCAL-mode prep only: publish a series by name from its Publishing tab.
 *  Mutates data, so it must never be called in production mode. */
async function publishSeries(page: Page, name: string) {
  if (!LOCAL) throw new Error('publishSeries is local-mode prep only');
  const tab = await openPublishingTab(page, await seriesIdByName(page, name));
  await tab.getByRole('button', { name: PUBLISH }).click();
  await tab.getByTestId('just-published').waitFor({ timeout: 30_000 });
}

/** LOCAL-mode prep only: publish a series — by id, or by name — unless an
 *  earlier shot in the run already has, in which case it is left alone. */
async function publishSeriesOnce(page: Page, idOrName: string) {
  if (!LOCAL) throw new Error('publishSeriesOnce is local-mode prep only');
  const id = /^[0-9a-f-]{36}$/.test(idOrName) ? idOrName : await seriesIdByName(page, idOrName);
  const tab = await openPublishingTab(page, id);
  const status = tab.getByTestId('publication-status');
  if ((await status.innerText()).includes('Not published yet')) {
    await tab.getByRole('button', { name: PUBLISH }).click();
    await tab.getByTestId('just-published').waitFor({ timeout: 30_000 });
  }
}

/** LOCAL-mode prep only: give one boat of the series' first fleet another
 *  helm for the length of `body`, so that fleet's page reads as changed
 *  since it was published and the others don't. Put back afterwards. */
async function withOneFleetChanged(page: Page, seriesId: string, body: () => Promise<void>) {
  if (!LOCAL) throw new Error('withOneFleetChanged is local-mode prep only');
  const competitorsUrl = `${BASE}/api/v1/series/${seriesId}/competitors`;
  const fleets = (await (await page.request.get(`${BASE}/api/v1/series/${seriesId}/fleets`)).json()) as {
    id: string;
    displayOrder: number;
  }[];
  const first = [...fleets].sort((a, b) => a.displayOrder - b.displayOrder)[0];
  type Row = { id: string; fleetIds: string[]; names: string[] };
  const all = (await (await page.request.get(competitorsUrl)).json()) as Row[];
  const boat = all.find((c) => first && c.fleetIds.includes(first.id) && c.names.length > 0);
  if (!boat) throw new Error('withOneFleetChanged: no boat in the first fleet');
  const put = async (names: string[]) => {
    const current = (await (await page.request.get(`${competitorsUrl}/${boat.id}`)).json()) as Row;
    const res = await page.request.put(`${competitorsUrl}/${boat.id}`, { data: { ...current, names } });
    if (!res.ok()) throw new Error(`withOneFleetChanged: PUT competitor ${res.status()}`);
  };
  await put(['Aoife Brennan', ...boat.names.slice(1)]);
  try {
    await body();
  } finally {
    await put(boat.names);
  }
}

/** Local sign-in: the same magic-link flow the e2e suite drives, via the
 *  dev/CI Resend stub's TSV log (see e2e/helpers.ts readLatestMagicLink). */
const MAGIC_LINKS_LOG = resolve(process.cwd(), 'tests', '.magic-links.log');

/** The throwaway local user's email, for DB-side prep (operator gates). */
let localUserEmail = '';

async function signInLocalUser(page: Page): Promise<void> {
  const email = `shots-${Date.now()}-${Math.floor(Math.random() * 1e9)}@sailscoring.test`;
  localUserEmail = email;
  await page.goto(`${BASE}/sign-in`);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send sign-in link' }).click();
  let link: string | undefined;
  for (let attempt = 0; attempt < 60 && !link; attempt++) {
    const content = await readFile(MAGIC_LINKS_LOG, 'utf8').catch(() => '');
    for (const line of content.trim().split('\n').reverse()) {
      const [, forEmail, url] = line.split('\t');
      if (forEmail === email && url) {
        link = url;
        break;
      }
    }
    if (!link) await page.waitForTimeout(250);
  }
  if (!link) throw new Error(`no magic link appeared for ${email} in ${MAGIC_LINKS_LOG}`);
  await page.goto(link);
  // First-time sign-ups land on the welcome (name) step. Give the throwaway
  // user a presentable display name — it's what activity and history lines
  // show in place of the shots-<timestamp> email.
  if (new URL(page.url()).pathname === '/welcome') {
    await page.getByTestId('welcome-name').fill('Sam Scorer');
    await page.getByTestId('welcome-save').click();
  }
  await page.waitForURL(/\/$/);
  await settle(page);
}

/** Same switcher walk as scripts/screenshots.ts. */
async function switchWorkspace(page: Page, name: string): Promise<void> {
  await page.goto(`${BASE}/`);
  await settle(page);
  const switcher = page.getByTestId('workspace-switcher');
  if (!(await switcher.isVisible().catch(() => false))) {
    throw new Error(
      `not signed in — refresh the session:\n` +
        `  npx playwright codegen --save-storage=${AUTH_STATE} ${BASE}/sign-in`,
    );
  }
  if ((await switcher.textContent())?.includes(name)) return;
  await switcher.click();
  await page.getByRole('menuitem').filter({ hasText: name }).first().click();
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(250);
    if ((await switcher.textContent().catch(() => null))?.includes(name)) {
      await settle(page);
      return;
    }
  }
  throw new Error(`workspace switch to "${name}" did not take effect`);
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const requested = process.argv.slice(2).filter((a) => a !== '--local');
  const unknown = requested.filter((s) => !SHOTS.some((shot) => shot.slug === s));
  if (unknown.length) {
    console.error(`Unknown shot(s): ${unknown.join(', ')}`);
    console.error(`Registered: ${SHOTS.map((s) => s.slug).join(', ')}`);
    process.exit(1);
  }
  const toRun = requested.length ? SHOTS.filter((s) => requested.includes(s.slug)) : SHOTS;
  const signedOut = !LOCAL && toRun.every((s) => s.signedOut);

  if (!LOCAL && !signedOut && !(await exists(AUTH_STATE))) {
    console.error(
      `No session at ${AUTH_STATE}.\n` +
        `Create one:  npx playwright codegen --save-storage=${AUTH_STATE} ${BASE}/sign-in`,
    );
    process.exit(1);
  }

  await mkdir(PNG_OUT, { recursive: true });
  await mkdir(WEBP_OUT, { recursive: true });
  await mkdir(HELP_OUT, { recursive: true });
  console.log(`Base:  ${BASE}`);
  console.log(`PNG:   ${PNG_OUT}`);
  console.log(`WebP:  ${WEBP_OUT}`);

  const browser = await chromium.launch();
  const failures: Array<[string, string]> = [];
  try {
    const ctx = await browser.newContext({
      ...(LOCAL || signedOut ? {} : { storageState: AUTH_STATE }),
      viewport: VIEWPORT,
      deviceScaleFactor: SCALE,
    });
    const anon = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: SCALE });
    const page = await ctx.newPage();

    if (LOCAL) {
      console.log('\nSigning in a fresh local user (seeded sample series)');
      await signInLocalUser(page);
    } else if (signedOut) {
      console.log('\nSigned-out shots only: no session needed');
    } else {
      console.log(`\nSwitching workspace → "${WORKSPACE_NAME}"`);
      await switchWorkspace(page, WORKSPACE_NAME);
    }

    // Resolve the series id once, on first use.
    let cachedSeriesId: string | null = null;
    const seriesId = async () => {
      if (cachedSeriesId) return cachedSeriesId;
      await page.goto(`${BASE}/`);
      await settle(page);
      await page.getByRole('link', { name: SERIES_NAME }).first().click();
      await page.waitForURL(/\/series\/[^/]+/);
      cachedSeriesId = new URL(page.url()).pathname.split('/')[2];
      return cachedSeriesId;
    };

    const shotCtx: ShotContext = {
      page,
      anon,
      seriesId,
      shot: async (name, opts = {}) => {
        const target = opts.page ?? page;
        if (LOCAL) {
          // Presentation only, applied at the moment of capture: the
          // throwaway session shouldn't show in marketing shots. Hide the
          // personal-workspace banner (a club on a shared workspace never
          // sees it) and give the user menu a neutral address in place of
          // the shots-<timestamp> email.
          await target.evaluate(() => {
            for (const el of document.querySelectorAll<HTMLElement>(
              '[data-testid="personal-workspace-banner"]',
            )) {
              el.style.display = 'none';
            }
            for (const span of document.querySelectorAll('[data-testid="user-menu"] span')) {
              if (/@sailscoring\.test/.test(span.textContent ?? '')) {
                span.textContent = 'scorer@example.ie';
              }
            }
            // The throwaway user's personal-workspace slug (u-<userid>) reads
            // as noise in public URLs; a real club shows its own slug there.
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
              const text = n.textContent;
              if (!text) continue;
              // An address may be split at its slashes, so that it wraps there.
              const shown = text
                .replace(/\blocalhost:\d+/g, 'app.sailscoring.ie')
                .replace(/\bu-[A-Za-z0-9]{16}\b/g, 'my-club')
                .replace(/[\w.-]+@sailscoring\.test/g, 'scorer@example.ie');
              if (shown !== text) n.textContent = shown;
            }
          });
        }
        const pngPath = join(PNG_OUT, name);
        await target.screenshot({ path: pngPath, fullPage: opts.fullPage ?? false });
        const webpName = name.replace(/\.png$/, '.webp');
        if (!opts.helpOnly) {
          await sharp(pngPath)
            .resize({ width: WEBP_WIDTH })
            .webp({ quality: 82 })
            .toFile(join(WEBP_OUT, webpName));
        }
        await sharp(pngPath)
          .resize({ width: 1400 })
          .webp({ quality: 78 })
          .toFile(join(HELP_OUT, webpName));
        console.log(`  ✓ ${name}`);
      },
    };

    for (const shot of toRun) {
      console.log(`\n[${shot.group}] ${shot.slug}`);
      try {
        await shot.capture(shotCtx);
      } catch (err) {
        const msg = err instanceof Error ? err.message.split('\n')[0] : String(err);
        failures.push([shot.slug, msg]);
        console.error(`  ✗ ${shot.slug}: ${msg}`);
        // Freeze the failure state for diagnosis, then recover for the next
        // shot by dismissing any open overlay.
        await page
          .screenshot({ path: join(PNG_OUT, `_fail-${shot.slug}.png`) })
          .catch(() => {});
        await page.keyboard.press('Escape').catch(() => {});
      }
    }

    await anon.close();
    await ctx.close();
  } finally {
    await browser.close();
  }

  if (failures.length) {
    console.error(`\n${failures.length} shot(s) failed:`);
    for (const [slug, msg] of failures) console.error(`  ${slug}: ${msg}`);
    process.exit(1);
  }
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
