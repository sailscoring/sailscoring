import type { Page } from '@playwright/test';
import { signedInTest as test, expect } from './fixtures';
import { addCompetitor, createSeriesQuick, enableFeatures, keyboardReorder } from './helpers';

/**
 * Prizes happy path (#240), modelled on a one-design event whose NoR awards
 * 1st/2nd/3rd overall in each of the Gold and Silver Divisions: set up a
 * Division subdivision axis, add prizes with an axis condition on the Prizes
 * tab, watch recipients allocate live from the standings, and publish the
 * prize sheet as its own page beside the standings page, with its
 * prize-giving sheet view.
 *
 * Series: "GP14 Ulsters 2026", 6 boats, 1 race finishing in sail order.
 *   Gold:   1 (rank 1), 3 (rank 3), 5 (rank 5)  → Gold podium  1, 3, 5
 *   Silver: 2 (rank 2), 4 (rank 4), 6 (rank 6)  → Silver podium 2, 4, 6
 */

const competitors = [
  { sailNumber: '1', name: 'Aoife Byrne', division: 'Gold' },
  { sailNumber: '2', name: 'Brian Doyle', division: 'Silver' },
  { sailNumber: '3', name: 'Clodagh Nolan', division: 'Gold' },
  { sailNumber: '4', name: 'Dara Hughes', division: 'Silver' },
  { sailNumber: '5', name: 'Emer Lynch', division: 'Gold' },
  { sailNumber: '6', name: 'Finn Casey', division: 'Silver' },
];

/** Steps 1–3 of both tests: the series, its Division axis, the six boats and
 *  one race finishing in sail order. */
async function setUpUlsters(page: Page) {
  // ── 1. Series with a Division axis ────────────────────────────────────────
  await createSeriesQuick(page, { name: 'GP14 Ulsters 2026', venue: 'Sligo YC' });
  await page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('heading', { name: 'Competitor fields' }).locator('..').getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('checkbox', { name: 'Division' }).check();
  await expect(page.getByLabel('Axis 1 label')).toHaveValue('Division');
  await page.getByRole('button', { name: 'Done' }).click();

  // ── 2. Competitors with Division values ──────────────────────────────────
  await page.getByRole('link', { name: 'Competitors' }).click();
  for (const c of competitors) {
    await page.getByRole('button', { name: 'Add competitor' }).click();
    await page.getByLabel('Sail number').fill(c.sailNumber);
    await page.getByLabel('Competitor name').fill(c.name);
    await page.getByLabel('Division', { exact: true }).fill(c.division);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('row', { name: new RegExp(c.name) })).toBeVisible();
  }

  // ── 3. One race, finishing in sail order ─────────────────────────────────
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  for (const c of competitors) {
    await page.getByLabel('Sail number').fill(c.sailNumber);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');
}

test('prizes: division podiums allocate live and publish as a prize sheet', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['prizes']);
  await setUpUlsters(page);

  // ── 4. Prizes tab: two division podiums, recipients allocate live ────────
  await page.getByRole('navigation').getByRole('link', { name: 'Prizes' }).click();
  await expect(page).toHaveURL(/\/prizes$/);

  const addPrize = async (name: string, divisionValue: string, viaOther = false) => {
    await page.getByRole('button', { name: /Add (prize|the first prize)/ }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Add prize' });
    await dialog.getByLabel('Name').fill(name);
    // Places awarded defaults to 3 — exactly the NoR's podium.
    await expect(dialog.getByLabel('Places awarded')).toHaveValue('3');
    await dialog.getByRole('button', { name: 'Add condition' }).click();
    // The condition field defaults to the first subdivision axis (Division).
    await expect(dialog.getByLabel('Condition field')).toContainText('Division');
    if (viaOther) {
      // The free-entry escape, for a value no competitor carries yet (#275).
      await dialog.getByLabel('Axis value').click();
      await page.getByRole('option', { name: 'Other…' }).click();
      await dialog.getByLabel('Axis value').fill(divisionValue);
    } else {
      // Recorded values are a dropdown (#275).
      await dialog.getByLabel('Axis value').click();
      await page.getByRole('option', { name: divisionValue }).click();
    }
    await dialog.getByRole('button', { name: 'Add prize' }).click();
    await expect(dialog).toBeHidden();
  };

  await addPrize('Gold Fleet 1st, 2nd, 3rd', 'Gold');
  await expect(page.getByRole('heading', { name: 'Gold Fleet 1st, 2nd, 3rd' })).toBeVisible();
  await expect(page.getByText('Division is Gold · top 3')).toBeVisible();
  const goldRows = page.getByRole('row');
  await expect(goldRows.filter({ hasText: 'Aoife Byrne' })).toContainText('1st');
  await expect(goldRows.filter({ hasText: 'Clodagh Nolan' })).toContainText('2nd');
  await expect(goldRows.filter({ hasText: 'Emer Lynch' })).toContainText('3rd');
  // Silver boats aren't in the Gold prize.
  await expect(goldRows.filter({ hasText: 'Brian Doyle' })).toHaveCount(0);

  await addPrize('Silver Fleet 1st, 2nd, 3rd', 'Silver', true);
  await expect(page.getByRole('heading', { name: 'Silver Fleet 1st, 2nd, 3rd' })).toBeVisible();
  const silverRows = page.getByRole('row').filter({ hasText: 'Brian Doyle' });
  await expect(silverRows).toContainText('1st');

  // ── 5. Publish: the prize sheet is one more page ─────────────────────────
  await page.getByRole('link', { name: 'Standings' }).click();
  await page.getByRole('button', { name: 'Publish' }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish results' });
  await expect(dialog).toBeVisible();
  // Single-fleet series: the lone results page plus the optional Prizes row,
  // ticked by default on first publish with its editable `prizes` sub-path.
  await expect(dialog.getByRole('checkbox', { name: 'Publish Prizes' })).toBeChecked();
  await expect(dialog.getByLabel('URL for Prizes')).toHaveValue('prizes');
  await dialog.getByRole('button', { name: 'Publish', exact: true }).click();

  const link = dialog.getByRole('link', { name: /standings$/ });
  await expect(link).toBeVisible();
  // Once published, the frozen Prizes row shows its full URL, symmetric with
  // the standings line above it.
  await expect(dialog.getByRole('link', { name: /\/prizes$/ })).toBeVisible();
  const standingsPath = new URL((await link.getAttribute('href')) ?? '').pathname;
  const indexPath = standingsPath.replace(/\/standings$/, '');

  // The series index lists the standings page and the prize sheet.
  await page.goto(indexPath);
  await expect(page.getByRole('link', { name: 'Standings' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Prizes' })).toBeVisible();

  // The published prize sheet: every prize, its eligibility line, recipients.
  await page.goto(`${indexPath}/prizes`);
  await expect(page.getByRole('heading', { name: 'Prizes' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Gold Fleet 1st, 2nd, 3rd' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Silver Fleet 1st, 2nd, 3rd' })).toBeVisible();
  await expect(page.getByText('Division is Gold')).toBeVisible();
  // The prize page proper — the prize-giving sheet below it is hidden.
  const sheet = page.locator('.prizesheet');
  await expect(sheet.getByText('Aoife Byrne')).toBeVisible();
  await expect(sheet.getByText('Finn Casey')).toBeVisible();

  // ── 6. The prize-giving sheet: a view of the prize page, its own address ──
  await page.getByRole('link', { name: 'Prize-giving sheet' }).click();
  await expect(page).toHaveURL(/#prize-giving$/);
  await expect(page.getByRole('heading', { name: 'Running order' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'By boat' })).toBeVisible();
  // The prize page itself gives way to the sheet.
  await expect(page.getByText('Division is Gold')).toBeHidden();
  const gold = page.locator('.pgprize').filter({ hasText: 'Gold Fleet 1st, 2nd, 3rd' });
  await expect(gold.getByRole('row').nth(0)).toContainText('1st');
  await expect(gold.getByRole('row').nth(0)).toContainText('Aoife Byrne');
  await expect(page.locator('table.pgboats').getByRole('row').filter({ hasText: 'Finn Casey' }))
    .toContainText('3rd — Silver Fleet 1st, 2nd, 3rd');
  await expect(page).toHaveTitle(/^Prize-giving sheet/);
  await page.getByRole('link', { name: 'Back to the prizes' }).click();
  await expect(page.getByText('Division is Gold')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Running order' })).toBeHidden();
});

/**
 * A boat already placed in one prize is passed over for another (DBSC NoR
 * 9.2's shape, here within one fleet): Overall takes 1, 2, 3; the Gold prize
 * excludes Overall's prize-winners, so Gold's 1 and 3 are skipped and 5 wins
 * it. Moving Gold above Overall changes nothing — the condition names its
 * prize — and deleting Overall takes the condition with it.
 */
test('prizes: a boat placed in one prize is passed over for another', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['prizes']);
  await setUpUlsters(page);

  await page.getByRole('navigation').getByRole('link', { name: 'Prizes' }).click();
  await expect(page).toHaveURL(/\/prizes$/);

  await page.getByRole('button', { name: 'Add the first prize' }).click();
  let dialog = page.getByRole('dialog', { name: 'Add prize' });
  await dialog.getByLabel('Name').fill('Overall 1st, 2nd, 3rd');
  await dialog.getByRole('button', { name: 'Add prize' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Add prize' }).click();
  dialog = page.getByRole('dialog', { name: 'Add prize' });
  await dialog.getByLabel('Name').fill('Gold Fleet 1st');
  await dialog.getByLabel('Places awarded').fill('1');
  await dialog.getByRole('button', { name: 'Add condition' }).click();
  await dialog.getByLabel('Axis value').click();
  await page.getByRole('option', { name: 'Gold' }).click();
  await dialog.getByRole('button', { name: 'Add condition' }).click();
  await dialog.getByLabel('Condition field').nth(1).click();
  await page.getByRole('option', { name: 'Not a prize-winner in' }).click();
  // The other prize is the default, at any place.
  await expect(dialog.getByLabel('Prize', { exact: true })).toContainText('Overall 1st, 2nd, 3rd');
  await expect(dialog.getByLabel('Places', { exact: true })).toContainText('Any place');
  await dialog.getByRole('button', { name: 'Add prize' }).click();
  await expect(dialog).toBeHidden();

  await expect(
    page.getByText('Division is Gold · Not a prize-winner in Overall 1st, 2nd, 3rd · top finisher'),
  ).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Emer Lynch' })).toContainText('1st');
  const skipped = page.getByRole('list', { name: 'Skipped' });
  await expect(skipped).toContainText('Skipped Aoife Byrne (1) — 1st in Overall 1st, 2nd, 3rd');
  await expect(skipped).toContainText('Skipped Clodagh Nolan (3) — 3rd in Overall 1st, 2nd, 3rd');

  // Presented first, Gold is still awarded after Overall.
  await keyboardReorder(page, page.getByLabel('Drag to reorder').nth(1), 'ArrowUp');
  await expect(page.getByRole('heading', { level: 3 }).first()).toHaveText('Gold Fleet 1st');
  await expect(page.getByRole('row').filter({ hasText: 'Emer Lynch' })).toContainText('1st');

  // Deleting Overall says it takes the condition with it; Gold then goes to 1.
  await page.getByRole('button', { name: 'Delete Overall 1st, 2nd, 3rd' }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete prize?' });
  await expect(confirm).toContainText('The condition naming it on “Gold Fleet 1st” will be removed too');
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Division is Gold · top finisher')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Aoife Byrne' })).toContainText('1st');
  await expect(page.getByRole('list', { name: 'Skipped' })).toHaveCount(0);
});

/**
 * The first of each class in a mixed handicap fleet (RCYC Dinghy Frostbites:
 * ILCA 4s and Topper 5.3s racing together). Finishing in sail order, the
 * Topper 5.3s are 1 and 3, the ILCA 4s 2 and 4.
 */
test('prizes: the first of a class', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['prizes']);
  await createSeriesQuick(page, { name: 'Dinghy Frostbites 2026', venue: 'Crosshaven' });
  await page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('heading', { name: 'Competitor fields' }).locator('..').getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('checkbox', { name: 'Class', exact: true }).check();
  await page.getByRole('button', { name: 'Done' }).click();

  const boats = [
    { sailNumber: '1', name: 'Aoife Byrne', boatClass: 'Topper 5.3' },
    { sailNumber: '2', name: 'Brian Doyle', boatClass: 'ILCA 4' },
    { sailNumber: '3', name: 'Clodagh Nolan', boatClass: 'Topper 5.3' },
    { sailNumber: '4', name: 'Dara Hughes', boatClass: 'ILCA 4' },
  ];
  await page.getByRole('navigation').getByRole('link', { name: 'Competitors' }).click();
  for (const b of boats) await addCompetitor(page, b);

  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  for (const b of boats) {
    await page.getByLabel('Sail number').fill(b.sailNumber);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('navigation').getByRole('link', { name: 'Prizes' }).click();
  await expect(page).toHaveURL(/\/prizes$/);
  await page.getByRole('button', { name: 'Add the first prize' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add prize' });
  await dialog.getByLabel('Name').fill('First ILCA 4');
  await dialog.getByLabel('Places awarded').fill('1');
  await dialog.getByRole('button', { name: 'Add condition' }).click();
  await dialog.getByLabel('Condition field').click();
  await page.getByRole('option', { name: 'Class' }).click();
  // The classes the entries record are the choices.
  await dialog.getByLabel('Class', { exact: true }).click();
  await expect(page.getByRole('option', { name: 'Topper 5.3' })).toBeVisible();
  await page.getByRole('option', { name: 'ILCA 4' }).click();
  await dialog.getByRole('button', { name: 'Add prize' }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByText('Class is ILCA 4 · top finisher')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Brian Doyle' })).toContainText('1st');
  await expect(page.getByRole('row').filter({ hasText: 'Aoife Byrne' })).toHaveCount(0);
});
