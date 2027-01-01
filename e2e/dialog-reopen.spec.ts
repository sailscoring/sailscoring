import { signedInTest as test, expect } from './fixtures';
import { addCompetitor, createSeriesQuick } from './helpers';

/**
 * A dialog opened the moment the one before it lets go of the page stays
 * open. A scorer working down a list saves one row and clicks the next
 * straight away, and a dialog that is still fading out must not dismiss it.
 *
 * The click is a bare mouse click, made in the first frame the row is what
 * the pointer would hit: a locator click would wait out part of the fade.
 */
test('a row clicked as the last dialog fades out opens, and stays open', async ({ page }) => {
  await createSeriesQuick(page, { name: 'Quick Hands' });
  await page.getByRole('navigation').getByRole('link', { name: 'Competitors' }).click();
  await addCompetitor(page, { sailNumber: '1405', name: 'Kestrel' });
  await addCompetitor(page, { sailNumber: '1410', name: 'Marlin' });

  const openDialog = page.locator('[data-slot="dialog-content"][data-state="open"]');
  const row = page.locator('tbody tr', { hasText: '1410' });
  await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0);
  const box = (await row.boundingBox())!;
  const point = { x: box.x + 60, y: box.y + box.height / 2 };

  for (let i = 0; i < 3; i++) {
    await page.locator('tbody tr', { hasText: '1405' }).click();
    await expect(openDialog.getByLabel('Sail number')).toHaveValue('1405');
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      ({ x, y }) => !!document.elementFromPoint(x, y)?.closest('tbody tr'),
      point,
      { polling: 'raf' },
    );
    await page.mouse.click(point.x, point.y);
    // Long enough for a dismissal to have landed: a dialog that flashed open
    // would satisfy an assertion made straight away.
    await page.waitForTimeout(400);
    await expect(openDialog.getByLabel('Sail number')).toHaveValue('1410');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0);
  }
});
