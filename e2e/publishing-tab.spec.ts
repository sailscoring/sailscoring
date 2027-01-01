import { signedInTest as test, expect } from './fixtures';
import {
  addCompetitor,
  createFleets,
  createSeriesQuick,
  enableFeatures,
  publishFirstTime,
  publishButton,
  pageLink,
  publicationLink,
  choosePageAction,
} from './helpers';

/**
 * The Publishing tab: a series' published pages in one place, each with
 * whether publishing would change it.
 */

/** A two-fleet series — IRC and Cruiser, one boat each finishing race 1. */
async function createTwoFleetSeries(page: import('@playwright/test').Page, name: string, date?: string): Promise<void> {
  await createSeriesQuick(page, { name, date });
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
  await createTwoFleetSeries(page, 'Tab League 2026', '2026-06-06');

  await page.getByRole('link', { name: 'Publishing', exact: true }).click();
  const tab = page.getByTestId('publishing-tab');
  await expect(tab.getByTestId('publication-status')).toHaveText(/Not published yet/);
  await expect(tab.getByTestId('page-state-IRC')).toHaveText('Not published');
  await expect(tab.getByTestId('page-state-Cruiser')).toHaveText('Not published');

  await publishFirstTime(page, { folder: 'tab-league' });
  await expect(tab.getByTestId('just-published')).toHaveText('Published 2 pages');
  await expect(publicationLink(tab)).toHaveAttribute('href', /\/2026\/tab-league$/);
  await expect(tab.getByTestId('publication-status')).toContainText('Last published');
  await expect(tab.getByTestId('page-state-IRC')).toHaveText('Up to date');
  await expect(tab.getByTestId('page-state-Cruiser')).toHaveText('Up to date');
  await expect(pageLink(tab, /\/tab-league\/irc$/)).toBeVisible();

  // The ticks choose what to publish next: with both pages just published
  // there is nothing to choose, and both are still linked.
  const choice = tab.getByRole('group', { name: 'Select pages to publish' });
  const all = choice.getByRole('checkbox', { name: 'Publish all pages' });
  await expect(choice.getByRole('checkbox', { name: 'Publish IRC' })).not.toBeChecked();
  await expect(choice.getByRole('checkbox', { name: 'Publish Cruiser' })).not.toBeChecked();
  await expect(pageLink(tab, /\/tab-league\/cruiser$/)).toBeVisible();
  await all.check();
  await expect(choice.getByRole('checkbox', { name: 'Publish IRC' })).toBeChecked();
  await expect(choice.getByRole('checkbox', { name: 'Publish Cruiser' })).toBeChecked();
  await expect(publishButton(tab)).toHaveText('Publish 2 pages');
  await all.uncheck();
  await expect(publishButton(tab)).toBeDisabled();

  // A second IRC boat, who didn't sail race 1: IRC's page changes,
  // Cruiser's does not.
  await page.getByRole('link', { name: 'Competitors' }).click();
  await addCompetitor(page, { sailNumber: '33', name: 'Carol', fleet: 'IRC' });
  await page.getByRole('link', { name: 'Publishing', exact: true }).click();
  await expect(tab.getByTestId('page-state-IRC')).toHaveText('Changed');
  await expect(tab.getByTestId('page-state-Cruiser')).toHaveText('Up to date');

  // Only the changed page starts ticked, and publishing it on its own gives
  // out its own URL.
  await expect(tab.getByRole('checkbox', { name: 'Publish IRC' })).toBeChecked();
  await expect(tab.getByRole('checkbox', { name: 'Publish Cruiser' })).not.toBeChecked();
  await tab.getByRole('button', { name: 'Publish 1 page', exact: true }).click();
  await expect(tab.getByTestId('just-published')).toHaveText('Published IRC');
  await expect(publicationLink(tab)).toHaveAttribute('href', /\/tab-league\/irc$/);
  await expect(tab.getByTestId('page-state-IRC')).toHaveText('Up to date');
  // Nothing is left to publish, and this is the only Publish button here.
  await expect(tab.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Publish…' })).toHaveCount(0);
});

test('with nothing to publish on any page, no box can be ticked', async ({ page }) => {
  // Two fleets and no competitors.
  await createSeriesQuick(page, { name: 'Tab Empty 2026' });
  await createFleets(page, ['IRC', 'Cruiser']);
  await page.getByRole('link', { name: 'Publishing', exact: true }).click();
  const tab = page.getByTestId('publishing-tab');
  await expect(tab.getByTestId('page-state-IRC')).toHaveText('Nothing to publish yet');
  await expect(tab.getByTestId('page-state-Cruiser')).toHaveText('Nothing to publish yet');
  await expect(tab.getByRole('checkbox', { name: 'Publish IRC' })).toBeDisabled();
  await expect(tab.getByRole('checkbox', { name: 'Publish all pages' })).toBeDisabled();
  await expect(publishButton(tab)).toBeDisabled();
});

test('an unpublished page stays unpublished until it is ticked', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['entry-list']);
  await createTwoFleetSeries(page, 'Tab Unpublish 2026');
  await publishFirstTime(page, { folder: 'take-down' });
  const tab = page.getByTestId('publishing-tab');
  await expect(tab.getByTestId('page-state-Entries')).toHaveText('Up to date');

  await choosePageAction(tab, 'Entries', 'Unpublish page…');
  const confirm = page.getByRole('dialog', { name: 'Unpublish Entries?' });
  await confirm.getByRole('button', { name: 'Unpublish page' }).click();
  await expect(tab.getByTestId('page-state-Entries')).toHaveText('Not published');
  await expect(tab.getByRole('checkbox', { name: 'Publish Entries' })).not.toBeChecked();

  // Publishing leaves it out…
  await tab.getByRole('checkbox', { name: 'Publish IRC' }).check();
  await publishButton(tab).click();
  await expect(tab.getByTestId('just-published')).toHaveText('Published IRC');
  await expect(tab.getByTestId('page-state-Entries')).toHaveText('Not published');
  await expect(tab.getByTestId('page-state-IRC')).toHaveText('Up to date');

  // …until it is ticked.
  await tab.getByRole('checkbox', { name: 'Publish Entries' }).check();
  await publishButton(tab).click();
  await expect(tab.getByTestId('page-state-Entries')).toHaveText('Up to date');
  await expect(pageLink(tab, /\/take-down\/entries$/)).toBeVisible();
});

test("a row's Preview opens on that row's page", async ({ page }) => {
  await createTwoFleetSeries(page, 'Tab Preview 2026');
  await page.getByRole('link', { name: 'Publishing', exact: true }).click();
  const tab = page.getByTestId('publishing-tab');
  await choosePageAction(tab, 'Cruiser', 'Preview');
  const preview = page.getByRole('dialog', { name: /Preview/ });
  await expect(preview).toBeVisible();
  await expect(preview.locator('iframe')).toBeVisible();
  await expect(preview.frameLocator('iframe').getByRole('heading', { name: 'Cruiser' })).toBeVisible();
});

test('g u opens the Publishing tab', async ({ page }) => {
  await createSeriesQuick(page, { name: 'Tab Chord 2026' });
  // The URL changes before the page that listens for the keys is there.
  await expect(page.getByRole('link', { name: 'Publishing', exact: true })).toBeVisible();
  await page.keyboard.press('g');
  await page.keyboard.press('u');
  await expect(page).toHaveURL(/\/publishing$/);
  await expect(page.getByTestId('publishing-tab')).toBeVisible();
});
