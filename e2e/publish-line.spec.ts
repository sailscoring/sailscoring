import type { Page } from '@playwright/test';
import { signedInTest as test, expect } from './fixtures';
import { addCompetitor, createFleets, createSeriesQuick, publishFirstTime } from './helpers';

/**
 * The line beside Publish… that says whether a published series has changes
 * still to publish.
 */

/** Two fleets, IRC and Cruiser, one competitor each, and race 1 with nobody
 *  recorded in it yet. */
async function createTwoFleetSeries(page: Page, name: string): Promise<void> {
  await createSeriesQuick(page, { name });
  await createFleets(page, ['IRC', 'Cruiser']);
  await page.getByRole('link', { name: 'Competitors' }).click();
  await addCompetitor(page, { sailNumber: '11', name: 'Alice', fleet: 'IRC' });
  await addCompetitor(page, { sailNumber: '22', name: 'Bob', fleet: 'Cruiser' });
  await openRace(page, true);
}

async function openRace(page: Page, add = false): Promise<void> {
  await page.getByRole('link', { name: 'Races', exact: true }).click();
  if (add) await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
}

async function enterFinish(page: Page, sail: string): Promise<void> {
  await page.getByLabel('Sail number').fill(sail);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');
}

const line = (page: Page) => page.getByTestId('publish-line');
/** What the line says, without the copy of it only screen readers hear. */
const words = (page: Page) => line(page).locator('#publish-line');
const UP_TO_DATE = /^Published \d\d:\d\d( [AP]M)? · Up to date$/;

test('the finish sheet says there are changes to publish, until they are published', async ({ page }) => {
  await createTwoFleetSeries(page, 'Line League 2026');
  // Nothing at all for a series that has never been published.
  await expect(page.getByRole('button', { name: 'Publish…' })).toBeEnabled();
  await expect(line(page)).toHaveCount(0);

  // The Publishing tab says it page by page instead.
  await publishFirstTime(page);
  await expect(line(page)).toHaveCount(0);
  await openRace(page);
  await expect(words(page)).toHaveText(UP_TO_DATE);
  await expect(page.getByRole('button', { name: 'Publish…' })).toHaveAccessibleDescription(UP_TO_DATE);

  await enterFinish(page, '11');
  // At once, before the pages have been checked.
  await expect(words(page)).not.toContainText('Up to date');
  await enterFinish(page, '22');
  await expect(words(page)).toHaveText('Changes not published', { timeout: 40_000 });
  await expect(line(page).getByRole('status')).toHaveText('Changes not published');

  await page.getByRole('link', { name: 'Standings', exact: true }).click();
  await expect(words(page)).toHaveText('Changes not published');

  // The answer is kept, so a fresh page load needn't build the pages.
  const checks: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/publish/page-states')) checks.push(r.url());
  });
  await page.reload();
  await expect(words(page)).toHaveText('Changes not published');
  await page.waitForTimeout(4_000);
  expect(checks).toEqual([]);

  // Held back, a page's changes are still not published.
  await page.getByRole('button', { name: 'Publish…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish results' });
  await dialog.getByRole('checkbox', { name: 'Publish IRC' }).uncheck();
  await dialog.getByRole('button', { name: 'Publish 1 page' }).click();
  await expect(dialog.getByTestId('published-page-IRC')).toContainText('Changes not published');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(words(page)).toHaveText('Changes not published');

  await page.getByRole('button', { name: 'Publish…' }).click();
  await dialog.getByRole('button', { name: 'Publish 1 page' }).click();
  await expect(dialog.getByTestId('just-published')).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(words(page)).toHaveText(UP_TO_DATE);
  await expect(line(page).getByRole('status')).toBeEmpty();
});

test('an edit that changes no page is up to date again once checked', async ({ page }) => {
  await createTwoFleetSeries(page, 'Quiet Edit League 2026');
  await publishFirstTime(page);
  await page.getByRole('link', { name: 'Races', exact: true }).click();
  await expect(words(page)).toHaveText(UP_TO_DATE);

  // A race nobody has sailed isn't on any page.
  await page.getByRole('button', { name: 'Add race' }).click();
  await expect(page.getByText('Race 2')).toBeVisible();
  await expect(words(page)).toHaveText(/^Published [\d:]+( [AP]M)?$/);
  await expect(words(page)).toHaveText(UP_TO_DATE, { timeout: 40_000 });
});

test("a check that fails leaves the time alone, and coming back to the page tries again", async ({ page }) => {
  await createTwoFleetSeries(page, 'Failed Check League 2026');
  await publishFirstTime(page);
  await openRace(page);
  await expect(words(page)).toHaveText(UP_TO_DATE);

  let failed = 0;
  await page.route('**/publish/page-states', async (route) => {
    failed += 1;
    await route.abort();
  });
  await enterFinish(page, '22');
  await expect.poll(() => failed, { timeout: 40_000 }).toBe(1);
  await expect(words(page)).toHaveText(/^Published [\d:]+( [AP]M)?$/);

  await page.unroute('**/publish/page-states');
  // Away for six minutes, by the page's own clock.
  await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'));
    const now = Date.now;
    Date.now = () => now() + 6 * 60_000;
    window.dispatchEvent(new Event('focus'));
  });
  await expect(words(page)).toHaveText('Changes not published');
});
