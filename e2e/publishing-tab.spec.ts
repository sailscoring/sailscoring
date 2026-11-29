import { signedInTest as test, expect } from './fixtures';
import { addCompetitor, createFleets, createSeriesQuick, enableFeatures, publishFirstTime } from './helpers';

/**
 * The Publishing tab: a series' published pages in one place, each with
 * whether publishing would change it.
 */

/** A two-fleet series — IRC and Cruiser, one boat each finishing race 1. */
async function createTwoFleetSeries(page: import('@playwright/test').Page, name: string): Promise<void> {
  await createSeriesQuick(page, { name });
  await createFleets(page, ['IRC', 'Cruiser']);
  await page.getByRole('link', { name: 'Competitors' }).click();
  await addCompetitor(page, { sailNumber: '11', name: 'Alice', fleet: 'IRC' });
  await addCompetitor(page, { sailNumber: '22', name: 'Bob', fleet: 'Cruiser' });
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  for (const sail of ['11', '22']) {
    await page.getByLabel('Sail number').fill(sail);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');
}

test('a first publish from the tab, then an edit marks only the pages that show it changed', async ({ page }) => {
  await createTwoFleetSeries(page, 'Tab League 2026');

  await page.getByRole('link', { name: 'Publishing', exact: true }).click();
  const tab = page.getByTestId('publishing-tab');
  await expect(tab.getByTestId('publication-status')).toHaveText(/Not published yet/);
  await expect(tab.getByTestId('page-state-IRC')).toHaveText('Not published');
  await expect(tab.getByTestId('page-state-Cruiser')).toHaveText('Not published');

  await publishFirstTime(page, { folder: 'tab-league' });
  await expect(tab.getByTestId('publication-status')).toContainText('/tab-league');
  await expect(tab.getByTestId('page-state-IRC')).toHaveText('Up to date');
  await expect(tab.getByTestId('page-state-Cruiser')).toHaveText('Up to date');
  // Published pages keep their URL: a link, no longer a field.
  await expect(tab.getByLabel('URL for IRC', { exact: true })).toHaveCount(0);
  await expect(tab.getByRole('link', { name: /\/tab-league\/irc$/ })).toBeVisible();

  // A second IRC boat, who didn't sail race 1: IRC's page changes,
  // Cruiser's does not.
  await page.getByRole('link', { name: 'Competitors' }).click();
  await addCompetitor(page, { sailNumber: '33', name: 'Carol', fleet: 'IRC' });
  await page.getByRole('link', { name: 'Publishing', exact: true }).click();
  await expect(tab.getByTestId('page-state-IRC')).toHaveText('Changed');
  await expect(tab.getByTestId('page-state-Cruiser')).toHaveText('Up to date');

  await tab.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(tab.getByTestId('page-state-IRC')).toHaveText('Up to date');
});

test('a live page taken down reads not published, and the next publish leaves it down unless it is ticked', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['entry-list']);
  await createTwoFleetSeries(page, 'Tab Take Down 2026');
  await publishFirstTime(page, { folder: 'take-down' });
  const tab = page.getByTestId('publishing-tab');
  await expect(tab.getByTestId('page-state-Entries')).toHaveText('Up to date');

  await tab.getByRole('button', { name: 'Take down Entries' }).click();
  await page.getByRole('button', { name: 'Take the page down' }).click();
  await expect(tab.getByTestId('page-state-Entries')).toHaveText('Not published');
  await expect(tab.getByRole('checkbox', { name: 'Publish Entries' })).not.toBeChecked();
  // Its old URL is back in the field, in case it is ticked again.
  await expect(tab.getByLabel('URL for Entries', { exact: true })).toHaveValue('entries');

  // Publishing leaves it down…
  await tab.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(tab.getByTestId('publication-status')).toContainText('Published to');
  await expect(tab.getByTestId('page-state-Entries')).toHaveText('Not published');
  await expect(tab.getByTestId('page-state-IRC')).toHaveText('Up to date');

  // …until it is ticked.
  await tab.getByRole('checkbox', { name: 'Publish Entries' }).check();
  await tab.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(tab.getByTestId('page-state-Entries')).toHaveText('Up to date');
  await expect(tab.getByRole('link', { name: /\/take-down\/entries$/ })).toBeVisible();
});

test("a row's Preview opens on that row's page", async ({ page }) => {
  await createTwoFleetSeries(page, 'Tab Preview 2026');
  await page.getByRole('link', { name: 'Publishing', exact: true }).click();
  const tab = page.getByTestId('publishing-tab');
  await tab.getByRole('button', { name: 'Preview Cruiser' }).click();
  const preview = page.getByRole('dialog', { name: /Preview/ });
  await expect(preview).toBeVisible();
  await expect(preview.locator('iframe')).toBeVisible();
  await expect(preview.frameLocator('iframe').getByRole('heading', { name: 'Cruiser' })).toBeVisible();
});

test('g u opens the Publishing tab', async ({ page }) => {
  await createSeriesQuick(page, { name: 'Tab Chord 2026' });
  await page.keyboard.press('g');
  await page.keyboard.press('u');
  await expect(page).toHaveURL(/\/publishing$/);
  await expect(page.getByTestId('publishing-tab')).toBeVisible();
});
