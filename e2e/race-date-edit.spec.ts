import { signedInTest as test, expect } from './fixtures';
import { createSeriesQuick } from './helpers';

/**
 * A scorer can correct a race's date from the race results page. This verifies
 * the inline editor persists a change, that it survives a reload, and that it
 * shows up back on the Races list. (What a new race is dated by default is
 * race-default-date.spec.ts.)
 */
test('edit a race date from the race results page', async ({ page }) => {
  await createSeriesQuick(page, { name: 'Tuesday Evening Series', venue: 'Howth Yacht Club' });

  // Add a race and open it.
  await page.getByRole('link', { name: 'Races' }).click();
  await expect(page).toHaveURL(/\/races$/);
  await page.getByRole('button', { name: 'Add race' }).click();
  await expect(page.getByText('Race 1')).toBeVisible();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();

  // Edit the date: click the inline editor, set a new value, commit with Enter.
  await page.getByRole('button', { name: 'Edit date for Race 1' }).click();
  const input = page.getByLabel('Date for Race 1');
  await input.fill('2026-05-19');
  await input.press('Enter');

  // The editor collapses back to a button showing the saved date.
  await expect(page.getByRole('button', { name: 'Edit date for Race 1' })).toContainText(
    '2026-05-19',
  );

  // It survives a reload (i.e. it was persisted, not just local state).
  await page.reload();
  await expect(page.getByRole('button', { name: 'Edit date for Race 1' })).toContainText(
    '2026-05-19',
  );

  // And it shows on the Races list, as the heading over that day's races. The
  // list never shows the date as 2026-05-19: only the race page being left
  // does, and it stays mounted until the navigation lands.
  await page.getByRole('link', { name: 'Races' }).click();
  await expect(page.getByTestId('race-row')).toHaveAttribute('data-race-date', '2026-05-19');
  await expect(page.getByRole('heading', { name: 'Tue 19 May' })).toBeVisible();
});
