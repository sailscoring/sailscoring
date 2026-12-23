import { signedInTest as test, expect } from './fixtures';
import { type Locator, type Page } from '@playwright/test';
import {
  createFleets,
  createSeriesQuick,
  enableFeatures,
  publishFirstTime,
  openPublishingTab,
  publishButton,
  pageLink,
  choosePageAction,
  publicationLink,
} from './helpers';

/**
 * E2E for combined published pages (#255, gated `combined-pages`): define a
 * page on the Publishing tab, publish it, and read the combined public page. Covers the two headline layouts —
 * an all-fleets standings-only "Overall" page alongside the fleet pages,
 * and a full-detail page that replaces its members' standalone pages
 * (retracting the previously-published ones).
 */

/** New two-fleet (scratch) series — fleets "IRC" and "Cruiser", one boat each
 *  finishing one race. Leaves the page on the Standings tab. */
async function createTwoFleetSeries(page: Page, name: string): Promise<void> {
  await createSeriesQuick(page, { name });
  await createFleets(page, ['IRC', 'Cruiser']);

  await page.getByRole('link', { name: 'Competitors' }).click();
  for (const c of [
    { sail: '11', name: 'Alice', fleet: 'IRC' },
    { sail: '22', name: 'Bob', fleet: 'Cruiser' },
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
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  for (const sail of ['11', '22']) {
    await page.getByLabel('Sail number').fill(sail);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByRole('heading', { name: 'IRC' })).toBeVisible();
}

/** Add a page from the Publishing tab with Add page. */
async function addPage(
  tab: Locator,
  { name, fleets, races }: { name: string; fleets: string[]; races?: (dialog: Locator) => Promise<void> },
): Promise<void> {
  await tab.getByRole('button', { name: '+ Add page' }).click();
  const dialog = tab.page().getByRole('dialog', { name: 'Add page' });
  await dialog.getByLabel('Page name').fill(name);
  for (const fleet of fleets) await dialog.getByRole('checkbox', { name: fleet }).check();
  if (races) {
    await dialog.getByRole('radio', { name: 'Standings and race results' }).check();
    await races(dialog);
  }
  await dialog.getByRole('button', { name: 'Add page' }).click();
  await expect(dialog).toBeHidden();
  await expect(tab.getByRole('checkbox', { name: `Publish ${name}`, exact: true })).toBeChecked();
}

test('Overall page: all fleets, standings only, alongside the fleet pages', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['combined-pages']);
  await createTwoFleetSeries(page, 'Overall League 2026');

  // A new page starts blank: it can't be added until it has a name and a
  // fleet, and a name a fleet has is refused.
  const tab = await openPublishingTab(page);
  await tab.getByRole('button', { name: '+ Add page' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add page' });
  const add = dialog.getByRole('button', { name: 'Add page' });
  await expect(add).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'IRC' }).check();
  await dialog.getByLabel('Page name').fill('Cruiser');
  await expect(dialog.getByText('A fleet has this name. Give the page its own.')).toBeVisible();
  await expect(add).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(tab.getByTestId('page-row-Cruiser')).toHaveCount(1);

  // The page shows as it is put together, before anything is added: on a
  // wide screen, a phone having no room for it.
  await tab.getByRole('button', { name: '+ Add page' }).click();
  await expect(dialog.getByLabel('Page name')).toBeVisible();
  const preview = dialog.getByTestId('page-preview');
  if (page.viewportSize()!.width >= 1024) {
    await expect(preview).toHaveText('Choose a fleet to see the page.');
    await dialog.getByRole('checkbox', { name: 'IRC' }).check();
    const shown = dialog.frameLocator('iframe[title="Page preview"]');
    await expect(shown.getByRole('heading', { name: 'IRC', exact: true })).toBeVisible();
    await expect(shown.locator('table.summarytable')).toHaveCount(1);
    await dialog.getByRole('checkbox', { name: 'Cruiser' }).check();
    await expect(shown.locator('table.summarytable')).toHaveCount(2);
  } else {
    await expect(preview).toHaveCount(0);
  }
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Standings of both fleets, listed above the fleets' own pages and ticked.
  await addPage(tab, { name: 'Overall', fleets: ['IRC', 'Cruiser'] });
  await expect(tab.getByTestId('page-list').getByRole('listitem').first()).toContainText('Overall');
  await publishButton(tab).click();

  // Three live pages: the combined page first, then the fleets.
  const overallLink = pageLink(tab, /\/overall$/);
  await expect(overallLink).toBeVisible();
  await expect(pageLink(tab, /\/irc$/)).toBeVisible();
  await expect(pageLink(tab, /\/cruiser$/)).toBeVisible();
  const overallPath = new URL((await overallLink.getAttribute('href')) ?? '').pathname;

  // The public combined page: both fleets' standings sections, no race tables.
  await page.goto(overallPath);
  await expect(page.getByRole('heading', { name: 'Overall', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'IRC', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Cruiser', exact: true })).toBeVisible();
  await expect(page.locator('table.summarytable')).toHaveCount(2);
  await expect(page.locator('table.racetable')).toHaveCount(0);
  // Standings-only race headers are plain text, not links to detail tables.
  await expect(page.locator('a.racelink')).toHaveCount(0);
});

test('replace-members page: full detail, standalone fleet pages retracted', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['combined-pages']);
  await createTwoFleetSeries(page, 'Puppeteer League 2026');
  const seriesUrl = page.url();

  // First publish with no groups: two standalone fleet pages go live.
  await publishFirstTime(page);
  const tab = page.getByTestId('publishing-tab');
  const ircLink = pageLink(tab, /\/irc$/);
  await expect(ircLink).toBeVisible();
  const ircPath = new URL((await ircLink.getAttribute('href')) ?? '').pathname;
  const cruiserLink = pageLink(tab, /\/cruiser$/);
  const cruiserPath = new URL((await cruiserLink.getAttribute('href')) ?? '').pathname;

  // Define a full-detail combined page that replaces both fleets' pages, by
  // turning off the setting that gives each fleet its own.
  await addPage(tab, { name: 'Both Fleets', fleets: ['IRC', 'Cruiser'], races: async () => {} });
  const settings = tab.getByTestId('page-settings');
  await settings.getByRole('button', { name: 'Edit settings…' }).click();
  // The setting saves as it is clicked, so click and poll rather than
  // uncheck(), which expects it to change at once.
  const fleetPages = settings.getByRole('checkbox', { name: 'Publish a page for each fleet' });
  await fleetPages.click();
  await expect(fleetPages).not.toBeChecked();
  await settings.getByRole('button', { name: 'Done' }).click();

  // The list says where each fleet's results are instead, and that its own
  // page is to come down.
  await expect(tab.getByTestId('suppressed-fleet-IRC')).toContainText('On Both Fleets');
  await expect(tab.getByTestId('page-state-IRC')).toHaveText('Will be unpublished');
  await expect(tab.getByTestId('suppressed-fleet-Cruiser')).toBeVisible();

  // The race-day dialog publishes the new page, and says what goes with it.
  await page.goto(seriesUrl);
  await page.getByRole('button', { name: 'Publish…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish results' });
  await expect(dialog.getByRole('checkbox', { name: 'Publish Both Fleets' })).toBeChecked();
  await expect(dialog.getByText('2 fleet pages will be unpublished.')).toBeVisible();
  await publishButton(dialog).click();

  const bothLink = publicationLink(dialog);
  await expect(bothLink).toBeVisible();
  const bothPath = new URL((await bothLink.getAttribute('href')) ?? '').pathname;

  // The standalone fleet pages are retracted.
  expect((await page.request.get(ircPath)).status()).toBe(404);
  expect((await page.request.get(cruiserPath)).status()).toBe(404);

  // The combined page carries both fleets in full detail: summary tables and
  // race tables per section, with per-section race anchors.
  await page.goto(bothPath);
  await expect(page.getByRole('heading', { name: 'Both Fleets' })).toBeVisible();
  await expect(page.locator('table.summarytable')).toHaveCount(2);
  await expect(page.locator('table.racetable')).toHaveCount(2);
  await expect(page.locator('#irc-r1')).toBeVisible();
  await expect(page.locator('#cruiser-r1')).toBeVisible();

  // Standings first, then one delineated race section per fleet.
  await expect(page.locator('#irc-races')).toBeVisible();
  await expect(page.locator('#cruiser-races')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'IRC — race results' }),
  ).toBeVisible();
  await expect(page.locator('section.fleetraces table.summarytable')).toHaveCount(0);
});

test('full-detail page: only the last N races’ results are published', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['combined-pages']);
  await createTwoFleetSeries(page, 'Trimmed League 2026');

  // A second race, so a limit of one has something to trim.
  await page.getByRole('link', { name: 'Races' }).click();
  await expect(page).toHaveURL(/\/races$/);
  await page.getByRole('button', { name: 'Add race' }).click();
  await expect(page.getByText('Race 2')).toBeVisible();
  await page.getByText('Race 2').click();
  await expect(page.getByRole('button', { name: 'Switch race' })).toHaveText('Race 2');
  for (const sail of ['11', '22']) {
    await page.getByLabel('Sail number').fill(sail);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  const tab = await openPublishingTab(page);
  await addPage(tab, {
    name: 'Recent',
    fleets: ['IRC', 'Cruiser'],
    races: async (dialog) => {
      // The number is inert until the box beside it is ticked.
      const limitBox = dialog.getByLabel('How many races');
      await expect(limitBox).toBeDisabled();
      await dialog.getByRole('checkbox', { name: 'Only the last' }).check();
      await expect(limitBox).toBeEnabled();
      await limitBox.fill('1');
    },
  });
  await publishButton(tab).click();
  const link = pageLink(tab, /\/recent$/);
  await expect(link).toBeVisible();
  await page.goto(new URL((await link.getAttribute('href')) ?? '').pathname);

  // Both fleets' full standings, but only race 2's detail tables.
  await expect(page.locator('table.summarytable')).toHaveCount(2);
  await expect(page.locator('table.racetable')).toHaveCount(2);
  await expect(page.locator('#irc-r2')).toBeVisible();
  await expect(page.locator('#irc-r1')).toHaveCount(0);
  await expect(page.locator('p.racelimitnote')).toContainText('last race');
});

test('full-detail page: a race grid opens one fleet’s race at a time', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['combined-pages']);
  await createTwoFleetSeries(page, 'Gridded League 2026');

  // Added with standings only, which has no race tables to choose between,
  // then edited to have them, and a grid.
  const tab = await openPublishingTab(page);
  await addPage(tab, { name: 'Overall', fleets: ['IRC', 'Cruiser'] });
  await choosePageAction(tab, 'Overall', 'Edit page…');
  const dialog = page.getByRole('dialog', { name: 'Edit Overall' });
  await expect(dialog.getByRole('checkbox', { name: 'IRC' })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Show a race grid' })).toHaveCount(0);
  await dialog.getByRole('radio', { name: 'Standings and race results' }).check();
  await dialog.getByRole('checkbox', { name: 'Show a race grid' }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await publishButton(tab).click();
  const link = pageLink(tab, /\/overall$/);
  await expect(link).toBeVisible();
  await page.goto(new URL((await link.getAttribute('href')) ?? '').pathname);

  // A row per fleet, with a Standings cell and a cell for the one race.
  const grid = page.locator('table.racegrid');
  await expect(grid).toBeVisible();
  await expect(grid.locator('tbody tr')).toHaveCount(2);
  await expect(grid.getByRole('link', { name: 'Series' })).toHaveCount(2);
  await expect(grid.getByRole('link', { name: 'R1' })).toHaveCount(2);

  // Nothing is dropped: every table is on the page, whatever is on screen.
  await expect(page.locator('table.summarytable')).toHaveCount(2);
  await expect(page.locator('table.racetable')).toHaveCount(2);

  // Every cell's href resolves to an anchor the page carries, and the anchors
  // sit at the top rather than beside their tables.
  for (const cell of await grid.getByRole('link').all()) {
    const href = (await cell.getAttribute('href')) ?? '';
    await expect(page.locator(href)).toHaveCount(1);
  }
  await expect(page.locator('h3.racetitle[id]')).toHaveCount(0);

  // Untargeted, the standings show and the race tables are folded away.
  await expect(page.locator('section.gsec-standings').first()).toBeVisible();
  await expect(page.locator('section.gblock').first()).toBeHidden();

  // Following a cell swaps that race in and the standings out.
  await grid.getByRole('link', { name: 'R1' }).first().click();
  await expect(page.locator('section.gblock').first()).toBeVisible();
  await expect(page.locator('section.gsec-standings').first()).toBeHidden();

  // …and All standings brings them back.
  await page.getByRole('link', { name: 'All standings' }).click();
  await expect(page.locator('section.gsec-standings').first()).toBeVisible();
});

test('block series: each sub-series gets its own combined page', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['combined-pages', 'sub-series']);
  await createSeriesQuick(page, { name: 'Block League 2026' });
  await createFleets(page, ['IRC', 'Cruiser']);

  await page.getByRole('link', { name: 'Competitors' }).click();
  for (const c of [
    { sail: '11', name: 'Alice', fleet: 'IRC' },
    { sail: '22', name: 'Bob', fleet: 'Cruiser' },
  ]) {
    await page.getByRole('button', { name: 'Add competitor' }).click();
    await page.getByLabel('Sail number').fill(c.sail);
    await page.getByLabel('Competitor name').fill(c.name);
    await page.getByRole('checkbox', { name: c.fleet }).check();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('cell', { name: c.sail })).toBeVisible();
  }

  // Two races, one sub-series each.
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
  await newSubSeries('Winter', 1);
  await newSubSeries('Spring', 2);
  const enterRace = async (raceLabel: string) => {
    await page.getByText(raceLabel, { exact: false }).first().click();
    await expect(page.getByLabel('Sail number')).toBeVisible();
    for (const sail of ['11', '22']) {
      await page.getByLabel('Sail number').fill(sail);
      await page.getByRole('button', { name: 'Add', exact: true }).click();
    }
    await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');
    await page.getByRole('navigation').getByRole('link', { name: 'Races' }).click();
    await expect(page).toHaveURL(/\/races$/);
  };
  await enterRace('Race 1');
  await enterRace('Race 2');

  // The added page reads like a fleet's on a series with sub-series: one
  // page for each of them.
  const tab = await openPublishingTab(page);
  await addPage(tab, { name: 'Overall', fleets: ['IRC', 'Cruiser'] });
  await expect(tab.getByTestId('page-row-Overall')).toContainText('One page per sub-series');
  // Three rows for each of two sub-series.
  await expect(publishButton(tab)).toHaveText('Publish 6 pages');
  await publishButton(tab).click();

  // Each block serves its own combined page at {block}/overall.
  const indexLink = publicationLink(tab);
  await expect(indexLink).toBeVisible();
  const base = new URL((await indexLink.getAttribute('href')) ?? '').pathname;
  for (const block of ['winter', 'spring']) {
    await page.goto(`${base}/${block}/overall`);
    await expect(page.getByRole('heading', { name: 'Overall', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'IRC', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Cruiser', exact: true })).toBeVisible();
    await expect(page.locator('table.summarytable')).toHaveCount(2);
  }
});

test('per-division page: one table per division from a single fleet', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['combined-pages']);

  // One fleet, one scoring pool, three divisions — the GP14 Munsters shape.
  await createSeriesQuick(page, { name: 'GP14 Munsters 2026', venue: 'Lough Derg' });
  await page.getByRole('link', { name: 'Settings' }).click();
  await page
    .getByRole('heading', { name: 'Competitor fields' })
    .locator('..')
    .getByRole('button', { name: 'Edit ▸' })
    .click();
  await page.getByRole('checkbox', { name: 'Division' }).check();
  await expect(page.getByLabel('Axis 1 label')).toHaveValue('Division');
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('link', { name: 'Competitors' }).click();
  for (const c of [
    { sail: '14256', name: 'Ger Owens', division: 'Gold' },
    { sail: '14203', name: 'David Evans', division: 'Silver' },
    { sail: '14', name: 'Colman Grimes', division: 'Gold' },
    { sail: '14171', name: 'Robbie Richardson', division: 'Bronze' },
  ]) {
    await page.getByRole('button', { name: 'Add competitor' }).click();
    await page.getByLabel('Sail number').fill(c.sail);
    await page.getByLabel('Competitor name').fill(c.name);
    await page.getByLabel('Division', { exact: true }).fill(c.division);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('cell', { name: c.sail, exact: true })).toBeVisible();
  }

  // One race, finishing in the order they were entered.
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  for (const sail of ['14256', '14203', '14', '14171']) {
    await page.getByLabel('Sail number').fill(sail);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  // Add a page by Division, the only way to add one here: one fleet, so no
  // fleets to choose, and standings only.
  const tab = await openPublishingTab(page);
  await expect(tab.getByText('e.g. a table for each Division')).toBeVisible();
  await tab.getByRole('button', { name: '+ Add page' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add page' });
  await dialog.getByLabel('Page name').fill('By division');
  await expect(dialog.getByRole('radio', { name: 'One per Division' })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Default' })).toHaveCount(0);
  await expect(dialog.getByText(/A table each for Bronze, Gold, Silver/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Add page' }).click();
  await expect(dialog).toBeHidden();
  await publishButton(tab).click();
  const link = pageLink(tab, /\/by-division$/);
  await expect(link).toBeVisible();
  const path = new URL((await link.getAttribute('href')) ?? '').pathname;

  // The public page: a table per division, best-placed division first, each
  // ranked among its own boats — and no Division column, the heading has it.
  await page.goto(path);
  await expect(page.locator('table.summarytable')).toHaveCount(3);
  await expect(page.locator('h2').filter({ hasText: /^(Gold|Silver|Bronze)$/ })).toHaveText([
    'Gold',
    'Silver',
    'Bronze',
  ]);
  await expect(page.locator('th', { hasText: 'Division' })).toHaveCount(0);
  // Colman Grimes is 3rd overall but 2nd in Gold.
  const gold = page.locator('table.summarytable').first();
  await expect(gold.locator('tr.summaryrow')).toHaveCount(2);
  await expect(gold.locator('tr.summaryrow').nth(1).locator('td').first()).toHaveText('2nd');
});

test('a renamed page leaves its old one live until it is unpublished', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['combined-pages', 'page-notes']);
  await createTwoFleetSeries(page, 'Leftover League 2026');

  // Publish an Overall page alongside the fleet pages.
  const tab = await openPublishingTab(page);
  await addPage(tab, { name: 'Overall', fleets: ['IRC', 'Cruiser'] });
  await publishFirstTime(page);
  const overallPath = new URL((await pageLink(tab, /\/overall$/).getAttribute('href')) ?? '').pathname;
  const ircPath = new URL((await pageLink(tab, /\/irc$/).getAttribute('href')) ?? '').pathname;
  await expect(tab.getByTestId('leftover-page')).toHaveCount(0);

  // Give it another name: that is a new page to publish, and the old one is
  // still live, listed as no longer updated.
  await choosePageAction(tab, 'Overall', 'Edit page…');
  const edit = page.getByRole('dialog', { name: 'Edit Overall' });
  await edit.getByLabel('Page name').fill('All classes');
  await edit.getByLabel('Note').fill('Sailed in fog.');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(tab.getByRole('checkbox', { name: 'Publish All classes' })).toBeChecked();
  const leftover = tab.getByTestId('leftover-page');
  await expect(leftover).toContainText('No longer updated');

  // Publishing the new one leaves the old one up.
  await publishButton(tab).click();
  await expect(tab.getByTestId('just-published')).toHaveText('Published All classes');
  expect((await page.request.get(overallPath)).status()).toBe(200);
  const renamed = await page.request.get(overallPath.replace(/overall$/, 'all-classes'));
  expect(await renamed.text()).toContain('Sailed in fog.');

  // Unpublish it: it goes, and the fleet pages stop linking to it.
  await leftover.getByRole('button', { name: 'Actions for Overall' }).click();
  await page.getByRole('menuitem', { name: 'Unpublish page…' }).click();
  await page.getByRole('dialog', { name: 'Unpublish Overall?' })
    .getByRole('button', { name: 'Unpublish page' }).click();
  await expect(leftover).toHaveCount(0);
  expect((await page.request.get(overallPath)).status()).toBe(404);
  const irc = await page.request.get(ircPath);
  expect(irc.status()).toBe(200);
  expect(await irc.text()).not.toContain(overallPath);
});

test('an added page can be unpublished, then deleted', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['combined-pages']);
  await createTwoFleetSeries(page, 'Deleted Page League 2026');
  const tab = await openPublishingTab(page);
  await addPage(tab, { name: 'Overall', fleets: ['IRC'] });
  await publishFirstTime(page);

  // A live page has no Delete: it is unpublished first.
  await tab.getByRole('button', { name: 'Actions for Overall' }).click();
  await expect(page.getByRole('menuitem', { name: 'Unpublish page…' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Delete page…' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Unpublish page…' }).click();
  await page.getByRole('dialog', { name: 'Unpublish Overall?' })
    .getByRole('button', { name: 'Unpublish page' }).click();
  await expect(tab.getByTestId('page-state-Overall')).toHaveText('Not published');

  await choosePageAction(tab, 'Overall', 'Delete page…');
  await page.getByRole('dialog', { name: 'Delete Overall?' })
    .getByRole('button', { name: 'Delete page' }).click();
  await expect(tab.getByTestId('page-row-Overall')).toHaveCount(0);
});
