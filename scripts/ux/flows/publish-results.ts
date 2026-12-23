/**
 * The publishing scenarios (docs/design/ux/flows/publish-results.md), set up
 * and walked through for the `ux-critic`.
 */

import type { Locator, Page } from '@playwright/test';

import { getJson, importOneFleetSeries, send, seriesIdByName, setFeatures, settle } from '../kit';
import type { Flow, Scenario } from '../packets';

const LEAGUE = 'Sample Tuesday Evening League 2026';

const scenarios: Scenario[] = [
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
      await publish(dialog);
      await step('published', 'Back on the route: they press the publish button in the dialog, and wait for it to finish.');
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

      await publish(tab);
      await page.evaluate(() => window.scrollTo(0, 0));
      await step('published', 'They press the publish button, leaving everything else as it was, and wait for it to finish.');
    },
  },
  {
    number: 9,
    packet: 'publish-9-every-class-on-one-page',
    async walk({ page, email, step }) {
      await setFeatures({ page, email }, ['combined-pages']);
      const id = await seriesIdByName(page, LEAGUE);
      await publishFirst(page, id);

      await page.goto(`/series/${id}/standings`);
      await settle(page);
      await step('standings', 'The scorer opens the series and is on the standings.', { firstScreenOnly: true });

      const publishDialog = await openPublishDialog(page);
      await step(
        'publish-pressed-instead',
        'Not on the route: what they would see if they pressed **Publish…** at the top of the page first.',
      );
      await page.keyboard.press('Escape');
      await publishDialog.waitFor({ state: 'hidden' });

      const tab = await openPublishingTab(page, id);
      await pageStates(tab);
      await step('publishing-tab', 'Back on the route: they open the **Publishing** tab.');

      await tab.getByRole('button', { name: '+ Add page' }).click();
      const dialog = page.getByTestId('page-dialog');
      await dialog.waitFor();
      await settle(page);
      await step('add-page-pressed', 'They press **+ Add page**.');

      await dialog.getByLabel('Page name').fill('IRC Overall');
      for (const n of [1, 2, 3]) {
        await dialog.getByRole('checkbox', { name: `Class ${n} IRC`, exact: true }).check();
      }
      await settle(page);
      await step('page-described', 'They name the page and choose the three IRC fleets.');

      await dialog.getByRole('button', { name: 'Add page', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await step('page-added', 'They press **Add page**.');

      await publish(tab);
      await page.evaluate(() => window.scrollTo(0, 0));
      await step('published', 'They press the publish button, and wait for it to finish.');
    },
  },
];

/** The publish button counts the ticked pages. */
async function publish(within: Locator): Promise<void> {
  await within.getByRole('button', { name: /^Publish( \d+ pages?)?$/ }).click();
  await within.getByTestId('just-published').waitFor({ timeout: 60_000 });
  await settle(within.page());
}

/** The series' first publish, made on the Publishing tab as suggested. */
async function publishFirst(page: Page, id: string): Promise<void> {
  await publish(await openPublishingTab(page, id));
}

/** The pages' states arrive after the rest of the tab. */
async function pageStates(tab: Locator): Promise<void> {
  await tab.getByTestId(/^page-state-/).first().waitFor({ timeout: 30_000 });
}

async function openPublishingTab(page: Page, id: string): Promise<Locator> {
  await page.goto(`/series/${id}/publishing`);
  const tab = page.getByTestId('publishing-tab');
  await tab.getByTestId('publication-address').waitFor({ timeout: 30_000 });
  await settle(page);
  return tab;
}

async function openPublishDialog(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Publish…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish results' });
  // The pages to publish, or that there are none.
  await dialog.getByText(/^(Last published|No changes since) /).waitFor({ timeout: 30_000 });
  await settle(page);
  return dialog;
}

export const publishResults: Flow = { name: 'publish-results', scenarios };
