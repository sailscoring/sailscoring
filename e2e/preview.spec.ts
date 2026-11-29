import { signedInTest as test, expect } from './fixtures';
import { createFleets, createSeriesQuick, enableFeatures } from './helpers';

/**
 * E2E tests for the in-app Preview modal (#163) — the behaviour unique to the
 * modal itself. The rendered-HTML / Download correctness is covered by the
 * migrated download tests in export-html.spec.ts and friends (all of which now
 * go through Preview → Download); here we cover: the iframe renders the results
 * in-app, Publish hands off to the Publish dialog, and the multi-fleet selector
 * switches which fleet is shown.
 */

test('Preview renders the results page in an in-app iframe', async ({ page }) => {
  await createSeriesQuick(page, { name: 'Preview Cup 2026', venue: 'Howth Yacht Club' });

  for (const [sail, name] of [['42', 'Alice Murphy'], ['7', 'Carol Ryan']]) {
    await page.getByRole('button', { name: 'Add competitor' }).click();
    await page.getByLabel('Sail number').fill(sail);
    await page.getByLabel('Competitor name').fill(name);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('cell', { name: sail })).toBeVisible();
  }

  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  for (const sail of ['42', '7']) {
    await page.getByLabel('Sail number').fill(sail);
    await page.getByRole('button', { name: 'Add' }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('link', { name: 'Standings' }).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Preview results' })).toBeVisible();

  // The rendered results page is shown inside the iframe.
  // Names appear in both the standings summary and the per-race table, so
  // scope visibility checks to the first match.
  const frame = page.frameLocator('iframe[title="Results preview"]');
  await expect(frame.getByText('Preview Cup 2026')).toBeVisible();
  await expect(frame.getByText('Alice Murphy').first()).toBeVisible();
  await expect(frame.getByText('Carol Ryan').first()).toBeVisible();

  // The page ends on its one-line credit; printing is left to the browser.
  await expect(frame.getByRole('link', { name: 'Sail Scoring', exact: true })).toBeVisible();
  await expect(frame.getByRole('button', { name: 'Save as PDF' })).toHaveCount(0);

  // Single-fleet: no fleet selector, just Download + Publish.
  await expect(dialog.getByRole('combobox')).toHaveCount(0);
  // Download is a menu offering HTML or PDF (#207).
  await dialog.getByRole('button', { name: 'Download' }).click();
  await expect(page.getByRole('menuitem', { name: 'HTML' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'PDF' })).toBeVisible();
  await page.keyboard.press('Escape'); // close the menu without printing

  // The race column header in the standings summary is an in-page fragment
  // link (`#r1`). Clicking it must scroll within the preview, not navigate the
  // frame back into the app. (Regression: under `srcdoc` the fragment resolved
  // against the app's URL and loaded the app inside the frame.)
  await frame.getByRole('link', { name: 'R1' }).click();
  await expect(frame.getByRole('heading', { name: /^R1\b/ })).toBeInViewport();
  // Still the results page, not the app shell.
  await expect(frame.getByText('Preview Cup 2026')).toBeVisible();
  await expect(frame.getByRole('button', { name: 'Add competitor' })).toHaveCount(0);
});

test('Preview → Publish goes to the first publish on the Publishing tab', async ({ page }) => {
  await createSeriesQuick(page, { name: 'Handoff Regatta', venue: 'HYC' });

  await page.getByRole('button', { name: 'Add competitor' }).click();
  await page.getByLabel('Sail number').fill('1');
  await page.getByLabel('Competitor name').fill('Alice');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: '1' })).toBeVisible();

  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  await page.getByLabel('Sail number').fill('1');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('link', { name: 'Standings' }).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();

  const preview = page.getByRole('dialog');
  await expect(preview.locator('iframe')).toBeVisible();
  await preview.getByRole('button', { name: 'Publish' }).click();

  // Preview closes and, the series not being published yet, the
  // Publishing tab takes over: the first publish is made there.
  await expect(page).toHaveURL(/\/publishing$/);
  await expect(page.getByTestId('publishing-tab')).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
});

test('Preview sits beside Publish on every tab, including the finish sheet', async ({ page }) => {
  await createSeriesQuick(page, { name: 'Header Preview Cup', venue: 'HYC' });

  await page.getByRole('button', { name: 'Add competitor' }).click();
  await page.getByLabel('Sail number').fill('42');
  await page.getByLabel('Competitor name').fill('Alice Murphy');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: '42' })).toBeVisible();

  // Competitors tab: the header button is there alongside Publish.
  await expect(page.getByRole('button', { name: 'Publish…' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Preview', exact: true })).toBeVisible();

  // A race's finish sheet: the scorer checks the page without leaving it.
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  await page.getByLabel('Sail number').fill('42');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Preview results' })).toBeVisible();
  const frame = page.frameLocator('iframe[title="Results preview"]');
  await expect(frame.getByText('Alice Murphy').first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);

  // The `x` shortcut is the series' own now, so it works here too — once
  // focus is off the sail-number input, where a keypress is typing.
  await page.getByRole('heading', { name: 'Header Preview Cup' }).click();
  await page.keyboard.press('x');
  await expect(page.getByRole('heading', { name: 'Preview results' })).toBeVisible();
});

test('Preview fleet selector switches the rendered fleet', async ({ page }) => {
  await createSeriesQuick(page, { name: 'Multi Preview', venue: 'HYC' });
  await createFleets(page, ['Junior', 'Senior']);

  await page.getByRole('link', { name: 'Competitors' }).click();
  for (const c of [
    { sail: 'J1', name: 'Junior Jane', fleet: 'Junior' },
    { sail: 'S1', name: 'Senior Sam', fleet: 'Senior' },
  ]) {
    await page.getByRole('button', { name: 'Add competitor' }).click();
    await page.getByLabel('Sail number').fill(c.sail);
    await page.getByLabel('Competitor name').fill(c.name);
    await page.getByRole('checkbox', { name: c.fleet }).check();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('cell', { name: c.sail })).toBeVisible();
  }

  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  for (const sail of ['J1', 'S1']) {
    await page.getByLabel('Sail number').fill(sail);
    await page.getByRole('button', { name: 'Add' }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('link', { name: 'Standings' }).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();

  const dialog = page.getByRole('dialog');
  const frame = page.frameLocator('iframe[title="Results preview"]');

  // Defaults to the first fleet (Junior). Names appear in both the standings
  // and per-race tables, so use .first() for the visible check; absence is an
  // exact count of zero.
  await expect(frame.getByText('Junior Jane').first()).toBeVisible();
  await expect(frame.getByText('Senior Sam')).toHaveCount(0);

  // Switch to Senior via the selector.
  await dialog.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Senior' }).click();
  await expect(frame.getByText('Senior Sam').first()).toBeVisible();
  await expect(frame.getByText('Junior Jane')).toHaveCount(0);
});

test('Preview sub-series: separate sub-series and fleet dropdowns (#231)', async ({ page, signedInEmail }) => {
  // The entry list is series-wide: it belongs to no block, and the picker
  // has to list it beside the fleets under every sub-series rather than
  // behind a blank sub-series option.
  await enableFeatures(page, signedInEmail, ['sub-series', 'entry-list']);
  await createSeriesQuick(page, { name: 'Split Preview', venue: 'HYC' });
  await createFleets(page, ['Junior', 'Senior']);

  await page.getByRole('link', { name: 'Competitors' }).click();
  for (const c of [
    { sail: 'J1', name: 'Junior Jane', fleet: 'Junior' },
    { sail: 'S1', name: 'Senior Sam', fleet: 'Senior' },
  ]) {
    await page.getByRole('button', { name: 'Add competitor' }).click();
    await page.getByLabel('Sail number').fill(c.sail);
    await page.getByLabel('Competitor name').fill(c.name);
    await page.getByRole('checkbox', { name: c.fleet }).check();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('cell', { name: c.sail })).toBeVisible();
  }

  // Two races, one sub-series each, so both fleets appear in both sub-series.
  await page.getByRole('link', { name: 'Races' }).click();
  for (let n = 1; n <= 2; n++) {
    await page.getByRole('button', { name: 'Add race' }).click();
    await expect(page.getByText(`Race ${n}`)).toBeVisible();
  }
  const newSubSeries = async (name: string, raceNumber: number) => {
    await page.getByRole('button', { name: 'New sub-series' }).click();
    const subDialog = page.getByRole('dialog', { name: 'New sub-series' });
    await subDialog.getByLabel('Name', { exact: true }).fill(name);
    await subDialog.getByRole('checkbox', { name: new RegExp(`Race ${raceNumber}\\b`) }).check();
    await subDialog.getByRole('button', { name: 'Create sub-series' }).click();
    await expect(subDialog).toBeHidden();
  };
  await newSubSeries('Early', 1);
  await newSubSeries('Late', 2);

  const enterRace = async (raceLabel: string) => {
    await page.getByText(raceLabel, { exact: false }).first().click();
    await expect(page.getByLabel('Sail number')).toBeVisible();
    for (const sail of ['J1', 'S1']) {
      await page.getByLabel('Sail number').fill(sail);
      await page.getByRole('button', { name: 'Add', exact: true }).click();
    }
    await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');
    await page.getByRole('navigation').getByRole('link', { name: 'Races' }).click();
    await expect(page).toHaveURL(/\/races$/);
  };
  await enterRace('Race 1');
  await enterRace('Race 2');

  await page.getByRole('link', { name: 'Standings' }).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();

  const dialog = page.getByRole('dialog');
  const frame = page.frameLocator('iframe[title="Results preview"]');

  // Two dropdowns, not one product-length list: sub-series then fleet. Each
  // option is a bare name, not a joined `Early — Junior` label.
  const subSelect = dialog.getByRole('combobox').nth(0);
  const fleetSelect = dialog.getByRole('combobox').nth(1);
  await expect(dialog.getByRole('combobox')).toHaveCount(2);

  await subSelect.click();
  await expect(page.getByRole('option', { name: 'Early', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Late', exact: true })).toBeVisible();
  await expect(page.getByRole('option')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await fleetSelect.click();
  await expect(page.getByRole('option', { name: 'Junior', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Senior', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Entries', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  // Defaults to the first block's first fleet — Early / Junior.
  await expect(frame.getByText('Split Preview — Early').first()).toBeVisible();
  await expect(frame.getByText('Junior Jane').first()).toBeVisible();

  // Pick the Senior fleet, then switch the sub-series: the fleet choice is kept
  // across the switch (it exists in the Late block too).
  await fleetSelect.click();
  await page.getByRole('option', { name: 'Senior', exact: true }).click();
  await expect(frame.getByText('Senior Sam').first()).toBeVisible();

  await subSelect.click();
  await page.getByRole('option', { name: 'Late', exact: true }).click();
  await expect(frame.getByText('Split Preview — Late').first()).toBeVisible();
  await expect(frame.getByText('Senior Sam').first()).toBeVisible();
  await expect(frame.getByText('Junior Jane')).toHaveCount(0);

  // The entry list is reachable from either block, and stays put when the
  // block changes: it is the same page whichever block is showing.
  await fleetSelect.click();
  await page.getByRole('option', { name: 'Entries', exact: true }).click();
  await expect(frame.getByText('Competitor List')).toBeVisible();
  await expect(frame.getByText('Entries: 2')).toBeVisible();
  await subSelect.click();
  await page.getByRole('option', { name: 'Early', exact: true }).click();
  await expect(frame.getByText('Entries: 2')).toBeVisible();
  await expect(fleetSelect).toHaveText('Entries');
});

test('Preview labels a fleetless series\' results page "Standings", never "Unknown"', async ({ page, signedInEmail }) => {
  // A quick series has no fleets, so its boats score in the engine's
  // synthetic "Unknown" fleet. The entry list gives the picker a second page.
  await enableFeatures(page, signedInEmail, ['entry-list']);
  await createSeriesQuick(page, { name: 'Fleetless Preview', venue: 'HYC' });
  await page.getByRole('button', { name: 'Add competitor' }).click();
  await page.getByLabel('Sail number').fill('42');
  await page.getByLabel('Competitor name').fill('Alice Murphy');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: '42' })).toBeVisible();

  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  await page.getByLabel('Sail number').fill('42');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('link', { name: 'Standings' }).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const picker = dialog.getByRole('combobox');
  await expect(picker).toHaveText('Standings');
  await picker.click();
  await expect(page.getByRole('option', { name: 'Standings', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Entries', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Unknown' })).toHaveCount(0);
});

test('a single-race event previews the race result alone (#347)', async ({ page }) => {
  await createSeriesQuick(page, { name: 'Lambay Race 2026', venue: 'Howth Yacht Club' });

  for (const [sail, name] of [['42', 'Alice Murphy'], ['7', 'Carol Ryan']]) {
    await page.getByRole('button', { name: 'Add competitor' }).click();
    await page.getByLabel('Sail number').fill(sail);
    await page.getByLabel('Competitor name').fill(name);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('cell', { name: sail })).toBeVisible();
  }

  await page.getByRole('link', { name: 'Races' }).click();
  await expect(page.getByRole('button', { name: 'Add race' })).toBeVisible();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  for (const sail of ['42', '7']) {
    await page.getByLabel('Sail number').fill(sail);
    await page.getByRole('button', { name: 'Add' }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  // Default: the summary is there, with its Total column.
  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByRole('button', { name: 'Preview', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  let frame = page.frameLocator('iframe[title="Results preview"]');
  await expect(frame.getByRole('columnheader', { name: 'Total' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Switch the series to race results only.
  await page.getByRole('link', { name: 'Publishing', exact: true }).click();
  const publishing = page.getByTestId('on-every-page');
  await expect(publishing.getByRole('button', { name: 'Edit ▸' })).toBeVisible();
  await publishing.getByRole('button', { name: 'Edit ▸' }).click();
  // The control auto-saves: the click round-trips through the series PATCH
  // before the checked state lands, so poll rather than check().
  await page.getByRole('radio', { name: 'Race results only' }).click();
  await expect(page.getByRole('radio', { name: 'Race results only' })).toBeChecked();
  await publishing.getByRole('button', { name: 'Done' }).click();
  await expect(publishing.getByText('race results only')).toBeVisible();

  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByRole('button', { name: 'Preview', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  frame = page.frameLocator('iframe[title="Results preview"]');
  // The race table alone: no series summary, so no Total or Nett column, and
  // the lone race's heading has shed its "R1" prefix.
  await expect(frame.getByText('Alice Murphy')).toBeVisible();
  await expect(frame.getByRole('columnheader', { name: 'Total' })).toHaveCount(0);
  await expect(frame.getByRole('columnheader', { name: 'Nett' })).toHaveCount(0);
  await expect(frame.getByRole('heading', { name: /^R1\b/ })).toHaveCount(0);
  await expect(frame.getByRole('columnheader', { name: 'Points' })).toBeVisible();
});
