import { promises as fs } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';
import { signedInTest as test, expect } from './fixtures';
import {
  addCompetitor,
  createFleets,
  createSeriesQuick,
  enableFeatures,
  publishButton,
  pageLink,
  openPublishingTab,
} from './helpers';

/**
 * E2E tests for publishing to a club's own web server.
 *
 * Publishing a page on Sail Scoring also uploads it, server-side, to the FTP
 * path the series holds for it; the Publishing tab is where those paths are
 * set — the server under Your website, each page's path on its row. FTP servers on the RFC 6761 `.test` TLD never reach the
 * relay: the upload is appended to `tests/.ftp-uploads.log`, which is how
 * these tests see what went where — and a `fail.` host fails, for the error
 * path. The relay itself is covered by scupper's own tests.
 *
 * FTP upload is a gated feature (#155), so each test enables it for the
 * signed-in user's personal workspace first.
 */

const FTP_LOG = path.join(process.cwd(), 'tests', '.ftp-uploads.log');

async function uploadsTo(host: string): Promise<{ host: string; path: string; html: string }[]> {
  try {
    const text = await fs.readFile(FTP_LOG, 'utf8');
    return text
      .split('\n')
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l))
      .filter((u) => u.host === host);
  } catch {
    return [];
  }
}

/** A host of this test's own, so parallel tests never read each other's
 *  uploads out of the shared log. */
function testHost(prefix = 'ftp'): string {
  return `${prefix}.${crypto.randomUUID().slice(0, 8)}.club.test`;
}

async function addServer(page: Page, host: string) {
  await page.goto('/workspace');
  await page.getByRole('button', { name: 'Add server' }).click();
  await page.getByLabel('Host').fill(host);
  await page.getByLabel('Username').fill('scorer');
  await page.locator('#ftp-password').fill('s3cret');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(`ftp://${host}:21`)).toBeVisible();
}

const HELMS = ['Alice', 'Bob'];

/** A series with a sailed race, on its Standings tab. Two fleets when asked
 *  for, with a boat in each. */
async function createSailedSeries(page: Page, name: string, fleets?: string[]) {
  await createSeriesQuick(page, { name });
  if (fleets) {
    await createFleets(page, fleets);
    await page.getByRole('link', { name: 'Competitors' }).click();
  }
  const boats = (fleets ?? [undefined]).map((fleet, i) => ({ sailNumber: `${i + 1}`, fleet }));
  for (const [i, boat] of boats.entries()) {
    await addCompetitor(page, { sailNumber: boat.sailNumber, name: HELMS[i], ...(boat.fleet ? { fleet: boat.fleet } : {}) });
  }
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  for (const boat of boats) {
    await page.getByLabel('Sail number').fill(boat.sailNumber);
    await page.getByRole('button', { name: 'Add' }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');
  await page.getByRole('link', { name: 'Standings' }).click();
}

/** Back to a series by name, from wherever the test is. */
async function reopenSeries(page: Page, name: string) {
  await page.goto('/');
  await page.getByText(name).click();
  await expect(page).toHaveURL(/\/series\/[0-9a-f-]{36}\//);
}

async function openPublish(page: Page) {
  await page.getByRole('button', { name: 'Publish…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish results' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Wait for the quiet publish-prefs write a pick or a typed path makes. */
function prefsWrite(page: Page) {
  return page.waitForResponse(
    (r) => /\/api\/v1\/series\/[0-9a-f-]{36}\/publish-prefs$/.test(new URL(r.url()).pathname)
      && r.request().method() === 'PATCH'
      && r.ok(),
  );
}

test.beforeEach(async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['ftp-upload']);
});

test('FTP server settings: add, edit, delete', async ({ page }) => {
  await page.goto('/workspace');
  await expect(
    page.getByRole('heading', { name: /Workspace settings/ }),
  ).toBeVisible();
  await expect(page.getByText('No FTP servers configured.')).toBeVisible();

  // ── Add ──────────────────────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Add server' }).click();
  await page.getByLabel('Host').fill('ftp.example.com');
  // Port defaults to 21 — leave it
  await page.getByLabel('Username').fill('scorer');
  await page.locator('#ftp-password').fill('s3cret');
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(page.getByText('ftp://ftp.example.com:21')).toBeVisible();
  await expect(page.getByText('No FTP servers configured.')).not.toBeVisible();

  // ── Edit ─────────────────────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Edit ftp.example.com' }).click();
  // Host field should be pre-filled
  await expect(page.getByLabel('Host')).toHaveValue('ftp.example.com');
  await page.getByLabel('Host').fill('ftp.hyc.ie');
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(page.getByText('ftp://ftp.hyc.ie:21')).toBeVisible();
  await expect(page.getByText('ftp://ftp.example.com:21')).not.toBeVisible();

  // ── Delete ────────────────────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Delete ftp.hyc.ie' }).click();
  await expect(page.getByText('No FTP servers configured.')).toBeVisible();
});

test('FTP server settings: password visibility toggle', async ({ page }) => {
  await page.goto('/workspace');
  await page.getByRole('button', { name: 'Add server' }).click();
  await page.locator('#ftp-password').fill('s3cret');

  const passwordInput = page.locator('#ftp-password');
  await expect(passwordInput).toHaveAttribute('type', 'password');

  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(passwordInput).toHaveAttribute('type', 'text');

  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(passwordInput).toHaveAttribute('type', 'password');
});

test('Publishing tab · Your website: settings only, with no way to publish to FTP alone', async ({ page }) => {
  await createSailedSeries(page, 'FTP Tab Series');

  // No servers yet: the section points at Workspace Settings, and no page
  // has a path to set.
  let tab = await openPublishingTab(page);
  const website = tab.getByTestId('your-website');
  await expect(website.getByText('No FTP servers configured.')).toBeVisible();
  await expect(website.getByRole('link', { name: 'Add one in Workspace Settings.' })).toBeVisible();
  await expect(tab.getByLabel('Standings path')).toHaveCount(0);

  await addServer(page, testHost());
  await reopenSeries(page, 'FTP Tab Series');

  // With one: a path for the page, and still nothing that uploads by itself.
  tab = await openPublishingTab(page);
  await expect(tab.getByLabel('Standings path')).toBeVisible();
  await expect(tab.getByRole('button', { name: 'Upload' })).toHaveCount(0);

  // Once published, the Publish dialog has no website tab of its own any
  // more.
  await publishButton(tab).click();
  await expect(tab.getByTestId('just-published')).toBeVisible();
  await page.getByRole('link', { name: 'Standings', exact: true }).click();
  const dialog = await openPublish(page);
  await expect(dialog.getByRole('tab', { name: 'Your website (FTP)' })).toHaveCount(0);
});

/**
 * The server choice is remembered on the series, so a scorer who publishes to
 * the same club server week after week never re-picks it. Covers all three
 * ways the section resolves a server: the sole configured one, nothing when
 * several could be meant, and the one the scorer picked.
 */
test('Publishing tab · Your website: the server choice is remembered', async ({ page }) => {
  const first = testHost('first');
  const second = testHost('second');
  await addServer(page, first);
  await createSailedSeries(page, 'Remembered Server');

  // The only server there is, is the one meant: no picking required.
  let tab = await openPublishingTab(page);
  await expect(tab.getByTestId('your-website').getByRole('combobox')).toContainText(first);

  // A second server: now the section can't guess, and says so.
  await addServer(page, second);
  await reopenSeries(page, 'Remembered Server');
  tab = await openPublishingTab(page);
  const picker = tab.getByTestId('your-website').getByRole('combobox');
  await expect(picker).toContainText('Select a server');

  // Pick the second one; the choice is written on the pick.
  const saved = prefsWrite(page);
  await picker.click();
  await page.getByRole('option', { name: new RegExp(second.replace(/\./g, '\\.')) }).click();
  await saved;

  // A fresh load opens on it.
  await reopenSeries(page, 'Remembered Server');
  tab = await openPublishingTab(page);
  await expect(tab.getByTestId('your-website').getByRole('combobox')).toContainText(second);
});

test('Publishing tab · Your website: a path for each page, saved as typed', async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['ftp-upload', 'entry-list']);
  const host = testHost();
  await addServer(page, host);
  await createSailedSeries(page, 'Same Pages', ['Fast', 'Slow']);

  // The entry list is a page like any other, with a path of its own.
  const tab = await openPublishingTab(page);
  await expect(tab.getByRole('checkbox', { name: 'Publish Entries' })).toBeVisible();
  await expect(tab.getByLabel('Fast path')).toBeVisible();
  await expect(tab.getByLabel('Slow path')).toBeVisible();
  await expect(tab.getByLabel('Entries path')).toBeVisible();

  const saved = prefsWrite(page);
  await tab.getByLabel('Fast path').fill('/public_html/results/fast.html');
  await tab.getByLabel('Slow path').focus();
  await saved;

  // The tab says where publishing will send Fast.
  await expect(tab.getByTestId('ftp-publish-hint')).toHaveText(
    `Publishing Fast also uploads it to ${host}.`,
  );
  // Only what is ticked goes there.
  await tab.getByRole('checkbox', { name: 'Publish Fast' }).uncheck();
  await expect(tab.getByTestId('ftp-publish-hint')).toHaveCount(0);
  await tab.getByRole('checkbox', { name: 'Publish Fast' }).check();

  // Remembered across a fresh load.
  await page.reload();
  await expect(tab.getByLabel('Fast path')).toHaveValue('/public_html/results/fast.html');
  await expect(tab.getByLabel('Slow path')).toHaveValue('');
});

/**
 * Setting where results go is not an edit to the series. The pick and the
 * paths are written to the series row — that is how they are remembered —
 * through the quiet publish-prefs write, so nothing on the History tab says a
 * setting changed, and no page reads as changed.
 */
test('Publishing tab · Your website: setting it up is not recorded as a settings edit', async ({ page }) => {
  const host = testHost();
  await addServer(page, host);
  await createSailedSeries(page, 'Quiet Prefs Series');

  const tab = await openPublishingTab(page);
  await expect(tab.getByTestId('your-website').getByRole('combobox')).toContainText(host);
  const saved = prefsWrite(page);
  await tab.getByLabel('Standings path').fill('/public_html/results/quiet.html');
  await tab.getByLabel('Standings path').blur();
  await saved;

  await page.getByRole('navigation').getByRole('link', { name: 'History' }).click();
  await expect(page).toHaveURL(/\/series\/[0-9a-f-]{36}\/history$/);
  const revisions = page.getByTestId('revision-list');
  await expect(revisions).toContainText('Added Race 1');
  await expect(revisions).not.toContainText('Updated series settings');

  await page.goto('/workspace/activity');
  await expect(page.getByTestId('activity-entry').first()).toBeVisible();
  await expect(page.locator('[data-action="series.updated"]')).toHaveCount(0);
});

test('publishing a page also uploads it to the club site', async ({ page }) => {
  const host = testHost();
  await addServer(page, host);
  await createSailedSeries(page, 'Club Site Series', ['Fast', 'Slow']);

  const tab = await openPublishingTab(page);
  const saved = prefsWrite(page);
  await tab.getByLabel('Fast path').fill('/public_html/results/fast.html');
  await tab.getByLabel('Fast path').blur();
  await saved;
  await publishButton(tab).click();

  // Both pages are live here; Fast went to the club site too.
  await expect(pageLink(tab, /\/fast$/)).toBeVisible();
  const outcome = tab.getByTestId('ftp-outcome');
  await expect(outcome).toContainText(`Uploaded Fast to ${host}.`);
  await expect(outcome).toContainText('No path on your website for Slow, so it stays here only.');

  const uploads = await uploadsTo(host);
  expect(uploads.map((u) => u.path)).toEqual(['/public_html/results/fast.html']);
  expect(uploads[0].html).toContain('Alice');
  expect(uploads[0].html).not.toContain('Bob');

  // Publishing it again with nothing changed still sends it.
  await tab.getByRole('checkbox', { name: 'Publish Fast' }).check();
  await publishButton(tab).click();
  await expect.poll(async () => (await uploadsTo(host)).length).toBe(2);
  await expect(tab.getByTestId('ftp-outcome')).toContainText(`Uploaded Fast to ${host}.`);

  // The workspace feed has the upload.
  await page.goto('/workspace/activity');
  await expect(page.locator('[data-action="publish.ftp-uploaded"]').first()).toContainText(
    `Uploaded 1 page to ${host}`,
  );
});

test('a failed upload leaves the results published here, and says so', async ({ page }) => {
  const host = testHost('fail');
  await addServer(page, host);
  await createSailedSeries(page, 'Failing Upload Series');

  const tab = await openPublishingTab(page);
  const saved = prefsWrite(page);
  await tab.getByLabel('Standings path').fill('/public_html/results/standings.html');
  await tab.getByLabel('Standings path').blur();
  await saved;
  await publishButton(tab).click();

  const outcome = tab.getByTestId('ftp-outcome');
  await expect(outcome).toContainText(`Couldn't upload Standings to ${host}: FTP error: 530 Login incorrect`);
  await expect(outcome).toContainText('publish it again from the Publishing tab.');
  // Published on Sail Scoring all the same.
  await expect(tab.getByTestId('just-published')).toBeVisible();
  // …with the page ticked again, so that Publish is the retry.
  await expect(tab.getByRole('checkbox', { name: 'Publish Standings' })).toBeChecked();
});
