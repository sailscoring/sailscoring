import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { signedInTest as test, expect } from './fixtures';
import { createFleets, createSeriesQuick, downloadFleetHtml, enableFeatures, setFleetOrcOption, setScoringMode, openPublishingTab } from './helpers';

/**
 * E2E for ORC certificate import and scoring — APHT time-on-time and
 * windward/leeward Performance Curve Scoring. The ORC database fetch is
 * stubbed from the boats' real 2026 IRL certificates (the AL 2025 report's
 * Class 2 boats — Impetuous APHT 0.9631, Mojo 1.0089 — complete with their
 * time-allowance matrices, which PCS needs).
 *
 * ORC is a gated, opt-in feature, so the workspace enables it first.
 */

const SAMPLE = JSON.parse(
  readFileSync(join(__dirname, '../tests/fixtures/orc/downrms-irl-sample.json'), 'utf-8').replace(/^﻿/, ''),
) as {
  rms: Array<Record<string, unknown>>;
  ScoringOptions: Array<Record<string, unknown>>;
};

function cert(yachtName: string) {
  const record = SAMPLE.rms.find((r) => r.YachtName === yachtName);
  if (!record) throw new Error(`no fixture certificate for ${yachtName}`);
  return { record, expiryDate: '2026-12-31T00:00:00.000Z', vppYear: 2026 };
}

const LISTING_FIXTURE = {
  updatedAt: '19/08/2026',
  countryId: 'IRL',
  family: 'ORC',
  records: [cert('IMPETUOUS'), cert('MOJO')],
  // The payload's own catalog: what ORC calls each rating field (#602). The
  // real download carries it, so the stub does too — without it the pickers
  // and the published pages fall back to raw field names and nothing about
  // the naming is exercised.
  scoringOptions: SAMPLE.ScoringOptions,
};

/** Mojo's non-spinnaker certificate: a separate issue, at its own rating.
 *  Impetuous holds no non-spinnaker certificate. */
function nsListing() {
  const mojo = cert('MOJO');
  return {
    ...LISTING_FIXTURE,
    family: 'NS',
    records: [
      {
        ...mojo,
        record: { ...mojo.record, RefNo: '051800051NS', Family: 'NS', APHT: 0.9712 },
      },
    ],
  };
}

test.beforeEach(async ({ page, signedInEmail }) => {
  await enableFeatures(page, signedInEmail, ['orc']);
  // Stub the server fetch of the ORC active-certificates listing, per family.
  await page.route('**/api/v1/handicap-sources/orc?*', (route) =>
    route.fulfill({
      json: new URL(route.request().url()).searchParams.get('family') === 'NS'
        ? nsListing()
        : LISTING_FIXTURE,
    }),
  );
});

/** Create an ORC-scored fleet and the given boats. */
async function setUpOrcFleet(
  page: import('@playwright/test').Page,
  boats: { sailNumber: string; name: string }[],
) {
  await createFleets(page, ['Class 2']);
  await setScoringMode(page, 'handicap');
  await page.locator('h2', { hasText: 'Fleets' }).locator('..').locator('button').click();
  await page.getByRole('combobox').filter({ hasText: /Scratch/i }).click();
  await page.getByRole('option', { name: 'ORC' }).click();
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('link', { name: 'Competitors' }).click();
  for (const c of boats) {
    await page.getByRole('button', { name: 'Add competitor' }).click();
    await page.getByLabel('Sail number').fill(c.sailNumber);
    await page.getByLabel('Competitor name').fill(c.name);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('cell', { name: c.sailNumber })).toBeVisible();
  }
}

/** Run the Update-handicaps ORC source and apply everything it proposes. */
async function importCertificates(page: import('@playwright/test').Page, expected: number) {
  await page.getByRole('button', { name: 'Update handicaps' }).click();
  await page.getByText('ORC certificates', { exact: true }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('ORC certificates as of 19/08/2026')).toBeVisible();
  await page.getByRole('button', { name: /^Apply/ }).click();
  await expect(page.getByText('Handicaps updated')).toBeVisible();
  await expect(page.getByText(`${expected} ORC`)).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
}

test('import seeds whole certificates by sail number', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC Import Test 2026' });
  // Exact match, country-code-less match (1551 ↔ IRL 1551), and one unlisted.
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: '1551', name: 'Mojo' },
    { sailNumber: 'IRL9999', name: 'Unlisted' },
  ]);

  await page.getByRole('button', { name: 'Update handicaps' }).click();
  await page.getByText('ORC certificates', { exact: true }).click();
  await page.getByRole('button', { name: 'Next' }).click();

  // The issuing-country control defaults to the instance's country.
  await expect(page.getByLabel('Issuing country')).toHaveValue('IRL');
  // Preview shows the fleet's time-on-time rating (APHT default) as the delta,
  // with the prefix-less match flagged for verification.
  await expect(page.getByText('ORC certificates as of 19/08/2026')).toBeVisible();
  await expect(page.getByRole('cell', { name: '— → 0.9631' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '— → 1.0089' })).toBeVisible();
  // Mojo's certificate registers the hyphenated form of its sail number.
  await expect(page.getByText('matched without country code → IRL-1551')).toBeVisible();

  await page.getByRole('button', { name: /^Apply/ }).click();
  await expect(page.getByText('Handicaps updated')).toBeVisible();
  await expect(page.getByText('2 ORC')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();

  // The listing carries the one rating a scorer reads — the fleet's — and not
  // the class-division numbers beside it.
  await expect(page.getByRole('columnheader', { name: 'CDL' })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'GPH' })).toHaveCount(0);
  const impRow = page.getByRole('row').filter({ hasText: 'IRL 2507' });
  await expect(impRow).toContainText('0.9631');

  // The edit dialog shows the stored certificate, read-only, with its
  // reference number linked to the printable ORC page — and the class-division
  // numbers, which are read per boat rather than scanned down a table.
  await impRow.click();
  await expect(page.getByText('ORC certificate', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '051800048LU' })).toBeVisible();
  await expect(page.getByText(/APHT 0\.9631/)).toBeVisible();
  await expect(page.getByText(/CDL 6\.989/)).toBeVisible();
  await expect(page.getByText(/GPH /)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
});

test('non-spinnaker fleet: a boat with no NS certificate gets its standard one', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC Non-Spin Test 2026' });
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: 'IRL 1551', name: 'Mojo' },
  ]);

  await page.getByRole('button', { name: 'Update handicaps' }).click();
  await page.getByText('ORC certificates', { exact: true }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('ORC certificates as of 19/08/2026')).toBeVisible();

  // Race the fleet under non-spinnaker certificates.
  await page.getByRole('combobox').filter({ hasText: 'Standard (fully crewed)' }).click();
  await page.getByRole('option', { name: 'Non-spinnaker' }).click();

  // Mojo holds one; Impetuous doesn't, and is rated off its standard
  // certificate instead — said once above the table and marked on the row.
  await expect(
    page.getByText('1 boat holds no certificate in its fleet’s family'),
  ).toBeVisible();
  await expect(page.getByRole('cell', { name: '— → 0.9712' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '— → 0.9631' })).toBeVisible();
  const impRow = page.getByRole('row').filter({ hasText: 'IRL 2507' });
  await expect(impRow).toContainText('ORC (standard cert)');
  await expect(page.getByRole('row').filter({ hasText: 'IRL 1551' })).not.toContainText('standard cert');
  // Neither boat is offered for removal — both hold a certificate.
  await expect(page.getByText('Not on the rating list')).toHaveCount(0);

  await page.getByRole('button', { name: /^Apply/ }).click();
  await expect(page.getByText('Handicaps updated')).toBeVisible();
  await expect(page.getByText('2 ORC')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();

  await expect(page.getByRole('row').filter({ hasText: 'IRL 1551' })).toContainText('0.9712');
  await expect(page.getByRole('row').filter({ hasText: 'IRL 2507' })).toContainText('0.9631');

  // The fleet remembers it races non-spinnaker: the next update starts there,
  // with both boats already holding what it proposes.
  await page.getByRole('button', { name: 'Update handicaps' }).click();
  await page.getByText('ORC certificates', { exact: true }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('ORC certificates as of 19/08/2026')).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('combobox').filter({ hasText: 'Non-spinnaker' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Apply 0' })).toBeDisabled();
});

test('Refresh from source is offered though the ORC database gives no date', async ({ page }) => {
  // The ORC database sends no Last-Modified, so the listing has no date of its
  // own: the line says when Sail Scoring fetched it instead. Mojo's
  // certificate is new since the cached copy.
  const cached = {
    ...LISTING_FIXTURE,
    updatedAt: null,
    fetchedAt: '2026-10-10T12:00:00.000Z',
    records: [cert('IMPETUOUS')],
  };
  const refreshed = { ...LISTING_FIXTURE, updatedAt: null, fetchedAt: '2026-10-11T12:00:00.000Z' };
  const asked: string[] = [];
  await page.route('**/api/v1/handicap-sources/orc?*', (route) => {
    const url = new URL(route.request().url());
    asked.push(url.searchParams.get('refresh') ?? '');
    return route.fulfill({ json: url.searchParams.get('refresh') ? refreshed : cached });
  });

  await createSeriesQuick(page, { name: 'ORC Refresh Test 2026' });
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: 'IRL 1551', name: 'Mojo' },
  ]);

  await page.getByRole('button', { name: 'Update handicaps' }).click();
  await page.getByText('ORC certificates', { exact: true }).click();
  await page.getByRole('button', { name: 'Next' }).click();

  await expect(page.getByTestId('source-as-of')).toContainText(
    /ORC certificates fetched at \d\d:\d\d on 10\/10\/2026\./,
  );
  await expect(page.getByRole('cell', { name: '— → 0.9631' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '— → 1.0089' })).toHaveCount(0);

  await page.getByTestId('refresh-source').click();
  await expect(page.getByTestId('refresh-source-message')).toHaveText('Refreshed.');
  await expect(page.getByTestId('source-as-of')).toContainText(/fetched at \d\d:\d\d on 11\/10\/2026\./);
  await expect(page.getByRole('cell', { name: '— → 1.0089' })).toBeVisible();

  expect(asked.at(0)).toBe('');
  expect(asked.at(-1)).toBe('1');
});

test('opening the ORC step gives a series back the option names it lost', async ({ page }) => {
  // The certificates come in without ORC's catalog, as on a series whose
  // copy dropped the names.
  let listing: typeof LISTING_FIXTURE = { ...LISTING_FIXTURE, scoringOptions: [] };
  await page.route('**/api/v1/handicap-sources/orc?*', (route) => route.fulfill({ json: listing }));

  await createSeriesQuick(page, { name: 'ORC Names Test 2026' });
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: 'IRL 1551', name: 'Mojo' },
  ]);
  await importCertificates(page, 2);

  const openFleetOptions = async () => {
    await page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
    await expect(page.locator('h2', { hasText: 'Fleets' })).toBeVisible();
    await page.locator('h2', { hasText: 'Fleets' }).locator('..').locator('button').click();
    await page.locator('[data-testid^="orc-option-"]').click();
  };
  // With no names, the fleet's picker offers raw field names.
  await openFleetOptions();
  await expect(page.getByRole('option', { name: 'IRL_5B_WL_M_TOT' })).toBeVisible();
  await expect(page.getByRole('option', { name: '5-Band 50-50 Windward/Leeward Med · time-on-time' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Done' }).click();

  // Every certificate is current, so there is nothing to apply; opening the
  // step is enough to store the names.
  // A fresh page load, so the wizard doesn't reuse the copy it holds.
  listing = LISTING_FIXTURE;
  await page.reload();
  await page.getByRole('link', { name: 'Competitors' }).click();
  await page.getByRole('button', { name: 'Update handicaps' }).click();
  await page.getByText('ORC certificates', { exact: true }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('ORC certificates as of 19/08/2026')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Apply 0' })).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel' }).click();

  // With the names back, the fleet's option is chosen in rows, the Irish
  // courses named as the certificate names them.
  await openFleetOptions();
  await page.getByRole('dialog').getByTestId('fleet-orc-course').click();
  await expect(page.getByRole('group', { name: 'Custom scoring options for Ireland' })).toBeVisible();
  await page.getByRole('option', { name: '50-50 Windward/Leeward' }).click();
  // Saving with a row still to choose is refused by name.
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText(/Choose how many numbers for this fleet’s scoring option/)).toBeVisible();
  await dialog.getByRole('radio', { name: '5-band' }).click();
  await dialog.getByRole('radio', { name: 'Med', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('[data-testid^="orc-option-"]'))
    .toHaveText('5-Band 50-50 Windward/Leeward Med · time-on-time');
});

test('add to fleet: both divisions are offered, and the fleet picks the certificate', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC Add Test 2026' });

  // A scratch entry fleet holding the boat, so it starts in no ORC fleet.
  await createFleets(page, ['Entries']);
  await setScoringMode(page, 'handicap');
  await page.getByRole('link', { name: 'Competitors' }).click();
  await page.getByRole('button', { name: 'Add competitor' }).click();
  await page.getByLabel('Sail number').fill('IRL 1551');
  await page.getByLabel('Competitor name').fill('Mojo');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: 'IRL 1551' })).toBeVisible();

  // Two ORC divisions: a spinnaker class and a non-spinnaker one.
  await createFleets(page, ['Class 2', 'Non-Spin']);
  await page.locator('h2', { hasText: 'Fleets' }).locator('..').locator('button').click();
  for (const name of ['Class 2', 'Non-Spin']) {
    await page.getByTestId('fleet-row').filter({ hasText: name }).getByRole('combobox').click();
    await page.getByRole('option', { name: 'ORC' }).click();
  }
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('link', { name: 'Competitors' }).click();
  await page.getByRole('button', { name: 'Update handicaps' }).click();
  await page.getByText('ORC certificates', { exact: true }).click();
  await page.getByRole('button', { name: 'Next' }).click();

  // Race the non-spinnaker division under non-spinnaker certificates.
  const familyCard = page.getByText('Certificate family per fleet').locator('..');
  await familyCard.locator('div').filter({ hasText: /^Non-Spin/ }).getByRole('combobox').click();
  await page.getByRole('option', { name: 'Non-spinnaker' }).click();

  // Mojo holds both certificates, so either division could have it — both are
  // on offer, and the spinnaker class is the default with its standard rating.
  await expect(page.getByText('Add to handicap fleet')).toBeVisible();
  const target = page.getByLabel('Target fleet');
  await expect(target.locator('option')).toHaveText(['Class 2', 'Non-Spin']);
  await expect(target).toHaveValue(/.+/);
  const addRow = page.getByRole('row').filter({ hasText: 'IRL 1551' });
  await expect(addRow).toContainText('1.0089');

  // Choosing the non-spinnaker division seeds its non-spinnaker certificate.
  await target.selectOption({ label: 'Non-Spin' });
  await expect(addRow).toContainText('0.9712');

  const addSection = page.getByText('Add to handicap fleet').locator('..');
  await addSection.getByRole('checkbox', { name: /Add IRL 1551/ }).check();
  await page.getByRole('button', { name: /^Apply/ }).click();
  await expect(page.getByText('Handicaps updated')).toBeVisible();
  await expect(page.getByText('1 added to a handicap fleet')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();

  const compRow = page.getByRole('row').filter({ hasText: 'IRL 1551' });
  await expect(compRow).toContainText('Non-Spin');
  await expect(compRow).toContainText('0.9712');
});

test('ORC fleet: standings ordered by APHT corrected time', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC Scoring Test 2026' });
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: 'IRL 1551', name: 'Mojo' },
  ]);
  await importCertificates(page, 2);

  // A race started at 14:00:00. Mojo crosses two minutes ahead:
  //   Mojo      ET 3480 × 1.0089 → CT 3511
  //   Impetuous ET 3600 × 0.9631 → CT 3467 — wins on corrected time.
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await expect(page.getByText('Race 1')).toBeVisible();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  await page.getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('button', { name: 'Add start' }).click();
  await page.getByLabel('Gun time').fill('14:00:00');
  await page.getByRole('checkbox', { name: 'Class 2' }).check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('14:00:00')).toBeVisible();

  for (const { sailNumber, finishTime } of [
    { sailNumber: 'IRL 1551', finishTime: '14:58:00' },
    { sailNumber: 'IRL 2507', finishTime: '15:00:00' },
  ]) {
    await page.getByLabel('Sail number').fill(sailNumber);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('textbox', { name: 'Finish time', exact: true }).fill(finishTime);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByRole('row').nth(1)).toContainText('IRL 2507');
  await expect(page.getByRole('row').nth(2)).toContainText('IRL 1551');
});

test('ORC fleet: performance curve scoring over the W/L model', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC PCS Test 2026' });
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: 'IRL 1551', name: 'Mojo' },
  ]);

  // Windward/leeward performance-curve scoring.
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.locator('h2', { hasText: 'Fleets' }).locator('..').locator('button').click();
  await setFleetOrcOption(page, { applied: 'Performance curves', course: 'Windward/leeward' });
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('link', { name: 'Competitors' }).click();
  await importCertificates(page, 2);

  // A 3.9 NM W/L race, start 14:00:00. From the boats' performance curves:
  // Mojo's implied wind 7.70 kt is the scoring wind; corrected times
  // Mojo 3390 (scratch — its elapsed), Impetuous 3402 — Mojo wins.
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await expect(page.getByText('Race 1')).toBeVisible();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  await page.getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('button', { name: 'Add start' }).click();
  await page.getByLabel('Gun time').fill('14:00:00');
  await page.getByLabel(/Course length/).fill('3.9');
  // The PCS-only scoring-wind override field is offered (and left blank).
  await expect(page.getByLabel(/Scoring wind/)).toBeVisible();
  await page.getByRole('checkbox', { name: 'Class 2' }).check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('14:00:00')).toBeVisible();

  for (const { sailNumber, finishTime } of [
    { sailNumber: 'IRL 1551', finishTime: '14:56:30' },
    { sailNumber: 'IRL 2507', finishTime: '14:58:00' },
  ]) {
    await page.getByLabel('Sail number').fill(sailNumber);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('textbox', { name: 'Finish time', exact: true }).fill(finishTime);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByRole('row').nth(1)).toContainText('IRL 1551');
  await expect(page.getByRole('row').nth(2)).toContainText('IRL 2507');
});

test('ORC fleet: PCS over a constructed course entered leg by leg', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC CC Test 2026' });
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: 'IRL 1551', name: 'Mojo' },
  ]);

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.locator('h2', { hasText: 'Fleets' }).locator('..').locator('button').click();
  await setFleetOrcOption(page, { applied: 'Performance curves', course: 'Constructed course' });
  await page.getByRole('button', { name: 'Done' }).click();

  // The stored selection survives a server round-trip: the profile comes
  // back from jsonb (which re-orders object keys), and the picker must
  // still display it rather than rendering empty.
  await page.reload();
  await page.locator('h2', { hasText: 'Fleets' }).locator('..').locator('button').click();
  await expect(page.locator('[data-testid^="orc-option-"]')).toHaveText('Constructed course · performance curve (PCS)');
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('link', { name: 'Competitors' }).click();
  await importCertificates(page, 2);

  // The ORC Race Management Guide's sample constructed course (8.11 NM),
  // start 14:00:00. From the boats' curves: Impetuous implied wind 18.06 kt
  // (the scoring wind), corrected 5009 vs Mojo 5190 — Impetuous wins on
  // corrected time despite crossing well behind.
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await expect(page.getByText('Race 1')).toBeVisible();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  await page.getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('button', { name: 'Add start' }).click();
  await page.getByLabel('Gun time').fill('14:00:00');

  const legs: Array<[string, string, string]> = [
    ['2.09', '162', '160'],
    ['0.06', '60', '155'],
    ['1.91', '340', '155'],
    ['1.89', '161', '160'],
    ['0.06', '60', '160'],
    ['1.91', '340', '160'],
    ['0.19', '316', '160'],
  ];
  for (let i = 0; i < legs.length; i++) {
    await page.getByRole('button', { name: 'Add leg' }).click();
    const [distance, bearing, wind] = legs[i];
    await page.getByLabel(`Leg ${i + 1} distance`).fill(distance);
    await page.getByLabel(`Leg ${i + 1} bearing`).fill(bearing);
    await page.getByLabel(`Leg ${i + 1} wind direction`).fill(wind);
  }
  await expect(page.getByText('8.11 NM total')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Class 2' }).check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('8.11 NM · 7 legs')).toBeVisible();

  for (const { sailNumber, finishTime } of [
    { sailNumber: 'IRL 1551', finishTime: '15:26:30' },
    { sailNumber: 'IRL 2507', finishTime: '15:28:11' },
  ]) {
    await page.getByLabel('Sail number').fill(sailNumber);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('textbox', { name: 'Finish time', exact: true }).fill(finishTime);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByRole('row').nth(1)).toContainText('IRL 2507');
  await expect(page.getByRole('row').nth(2)).toContainText('IRL 1551');

  // The published page carries the full audit trail: how the corrected
  // times were arrived at, and the course record itself.
  const download = await downloadFleetHtml(page);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const html = Buffer.concat(chunks).toString('utf-8');
  expect(html).toContain('Scored on ORC performance curves');
  expect(html).toContain('Constructed course');
  expect(html).toContain('8.11 NM');
  expect(html).toContain("Scoring wind 18.06 kt (winner's implied wind)");
  expect(html).toContain('<th>Implied wind</th>');
  expect(html).toContain('<td class="leg">1</td><td class="num">2.09 NM</td><td class="num">162°T</td><td class="num">160°T</td></tr>');

  // And, folded away beside the course, what that course bought off the
  // certificate: its own allowance table, every row and column of it, with
  // the share of the rating in each cell.
  expect(html).toContain('<details class="orc-course orc-mix"><summary>Show handicap mix</summary>');
  expect(html).toContain('<th scope="row">Beat VMG</th>');
  expect(html).toContain('<th scope="row">Run VMG</th>');
  expect(html).toContain('<th scope="row">110°</th>');
  expect(html).toContain('certificate, at a scoring wind of 18.06 kt.');
});

test('ORC fleet: a constructed course at the wind the committee recorded', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC Recorded Wind 2026' });
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: 'IRL 1551', name: 'Mojo' },
  ]);

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.locator('h2', { hasText: 'Fleets' }).locator('..').locator('button').click();
  await setFleetOrcOption(page, { applied: 'Time-on-time', course: 'Constructed course at the recorded wind' });
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('link', { name: 'Competitors' }).click();
  await importCertificates(page, 2);

  // The same course and the same finishes as the PCS test above, scored at a
  // recorded 14 kt instead of at a wind derived from the times. From the
  // boats' curves at 14 kt: Impetuous 686.0 s/NM → ToT 0.8747, Mojo 674.0 →
  // 0.8902; corrected 4628 against 4620, so Mojo wins — the opposite of what
  // performance curves make of the identical race.
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await expect(page.getByText('Race 1')).toBeVisible();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  await page.getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('button', { name: 'Add start' }).click();
  await page.getByLabel('Gun time').fill('14:00:00');

  // One figure for the course, which every leg added after it inherits.
  await page.getByLabel('Wind speed', { exact: true }).fill('14');
  const legs: Array<[string, string, string]> = [
    ['2.09', '162', '160'],
    ['0.06', '60', '155'],
    ['1.91', '340', '155'],
    ['1.89', '161', '160'],
    ['0.06', '60', '160'],
    ['1.91', '340', '160'],
    ['0.19', '316', '160'],
  ];
  for (let i = 0; i < legs.length; i++) {
    await page.getByRole('button', { name: 'Add leg' }).click();
    const [distance, bearing, wind] = legs[i];
    await page.getByLabel(`Leg ${i + 1} distance`).fill(distance);
    await page.getByLabel(`Leg ${i + 1} bearing`).fill(bearing);
    await page.getByLabel(`Leg ${i + 1} wind direction`).fill(wind);
    await expect(page.getByLabel(`Leg ${i + 1} wind speed`)).toHaveValue('14');
  }
  await expect(page.getByText('8.11 NM total')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Class 2' }).check();
  await page.getByRole('button', { name: 'Save' }).click();
  // The start row says what the legs record the wind as.
  await expect(page.getByText('8.11 NM · 7 legs · 14 kt')).toBeVisible();

  for (const { sailNumber, finishTime } of [
    { sailNumber: 'IRL 1551', finishTime: '15:26:30' },
    { sailNumber: 'IRL 2507', finishTime: '15:28:11' },
  ]) {
    await page.getByLabel('Sail number').fill(sailNumber);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('textbox', { name: 'Finish time', exact: true }).fill(finishTime);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByRole('row').nth(1)).toContainText('IRL 1551');
  await expect(page.getByRole('row').nth(2)).toContainText('IRL 2507');

  const download = await downloadFleetHtml(page);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const html = Buffer.concat(chunks).toString('utf-8');
  expect(html).toContain('Scored on ORC constructed course at the recorded wind');
  expect(html).toContain('Wind 14.00 kt');
  expect(html).toContain('Time-on-time');
  expect(html).toContain('<td class="leg">1</td><td class="num">2.09 NM</td><td class="num">162°T</td><td class="num">160°T</td><td class="num">14 kt</td>');
  // The rating is a multiplier, published to four decimals; and nothing was
  // inferred from how the boats sailed, so no implied wind is claimed.
  expect(html).toContain('<th>ToT</th>');
  expect(html).toContain('>0.8902</td>');
  expect(html).toContain('>0.8747</td>');
  expect(html).not.toContain('<th>Implied wind</th>');
  expect(html).not.toContain('Scratch allowance');
  expect(html).toContain('at the wind recorded on the course, 14.00 kt.');
});

test('ORC fleet: a recorded-wind race is unscored until every leg has a wind speed', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC Recorded Wind Gap 2026' });
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: 'IRL 1551', name: 'Mojo' },
  ]);

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.locator('h2', { hasText: 'Fleets' }).locator('..').locator('button').click();
  await setFleetOrcOption(page, { applied: 'Time-on-time', course: 'Constructed course at the recorded wind' });
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('link', { name: 'Competitors' }).click();
  await importCertificates(page, 2);

  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await expect(page.getByText('Race 1')).toBeVisible();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  await page.getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('button', { name: 'Add start' }).click();
  await page.getByLabel('Gun time').fill('14:00:00');
  // A course with no wind speed on it: complete-looking, and not enough.
  for (const [i, leg] of ([['2.09', '162', '160'], ['1.91', '340', '160']] as const).entries()) {
    await page.getByRole('button', { name: 'Add leg' }).click();
    await page.getByLabel(`Leg ${i + 1} distance`).fill(leg[0]);
    await page.getByLabel(`Leg ${i + 1} bearing`).fill(leg[1]);
    await page.getByLabel(`Leg ${i + 1} wind direction`).fill(leg[2]);
  }
  await page.getByRole('checkbox', { name: 'Class 2' }).check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('4.00 NM · 2 legs')).toBeVisible();

  for (const { sailNumber, finishTime } of [
    { sailNumber: 'IRL 1551', finishTime: '15:26:30' },
    { sailNumber: 'IRL 2507', finishTime: '15:28:11' },
  ]) {
    await page.getByLabel('Sail number').fill(sailNumber);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('textbox', { name: 'Finish time', exact: true }).fill(finishTime);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(
    page.getByText(/scored on a constructed course at the recorded wind.*no wind speed/),
  ).toBeVisible();

  // Fill the speeds in and the race scores in place, no finishes re-entered.
  // By its row on the races page, not by its name: the standings page we are
  // leaving says "Race 1 is scored on a constructed course at the recorded
  // wind..." in its warning, so a plain-text locator will happily click that
  // paragraph while the old page is still mounted, and then nothing opens.
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByTestId('race-row').filter({ hasText: 'Race 1' }).click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  await page.getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('button', { name: 'Edit start' }).click();
  await page.getByLabel('Wind speed', { exact: true }).fill('14');
  await expect(page.getByLabel('Leg 1 wind speed')).toHaveValue('14');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('4.00 NM · 2 legs · 14 kt')).toBeVisible();

  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByText(/no wind speed/)).toHaveCount(0);
  await expect(page.getByRole('row').nth(1)).toContainText('IRL');
});

test('ORC fleet: the wind band picked on the start re-scores the race', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC Band Test 2026' });
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: 'IRL 1551', name: 'Mojo' },
  ]);
  await importCertificates(page, 2);

  // A race on the APHT default: Impetuous wins 3467 to 3511.
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await expect(page.getByText('Race 1')).toBeVisible();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  await page.getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('button', { name: 'Add start' }).click();
  await page.getByLabel('Gun time').fill('14:00:00');
  await page.getByRole('checkbox', { name: 'Class 2' }).check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('14:00:00')).toBeVisible();

  for (const { sailNumber, finishTime } of [
    { sailNumber: 'IRL 1551', finishTime: '14:58:00' },
    { sailNumber: 'IRL 2507', finishTime: '15:00:00' },
  ]) {
    await page.getByLabel('Sail number').fill(sailNumber);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('textbox', { name: 'Finish time', exact: true }).fill(finishTime);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByRole('row').nth(1)).toContainText('IRL 2507');

  // The race committee announces the Medium band: pick it on the start.
  // The certificates' IRL five-band W/L Medium values flip the race —
  // Mojo corrects to 2917 against Impetuous's 2956 — with no finish
  // re-entered.
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  await page.getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('button', { name: 'Edit start' }).click();
  const dialog = page.getByRole('dialog');
  // Chosen in rows, starting from the fleet's default: time-on-time stays,
  // and the course, the set and the band are what change.
  await dialog.getByRole('radio', { name: 'This start' }).check();
  await expect(dialog.getByRole('radio', { name: 'Time-on-time', exact: true })).toHaveAttribute('aria-checked', 'true');
  await dialog.getByTestId('start-orc-course').click();
  // The courses are named as the certificate names them, under the issuing
  // office's heading.
  await expect(
    page.getByRole('group', { name: 'Custom scoring options for Ireland' }),
  ).toBeVisible();
  await page.getByRole('option', { name: '50-50 Windward/Leeward' }).click();
  // Saving with a row still to choose is refused by name, not saved as the
  // fleet default.
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText(/Choose how many numbers for this start’s scoring option/)).toBeVisible();
  await dialog.getByRole('radio', { name: '5-band' }).click();
  await dialog.getByRole('radio', { name: 'Med', exact: true }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(
    page.getByTitle('ORC scoring option for this start (overrides the fleet default)'),
  ).toHaveText('5-Band 50-50 Windward/Leeward Med · time-on-time');
  await expect(page.getByText('14:00:00')).toBeVisible();

  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByRole('row').nth(1)).toContainText('IRL 1551');
  await expect(page.getByRole('row').nth(2)).toContainText('IRL 2507');
});

test('ORC start: a new start begins from the previous start\'s option', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC Copy Option 2026' });
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: 'IRL 1551', name: 'Mojo' },
  ]);
  await importCertificates(page, 2);

  const optionShown = page.getByTitle('ORC scoring option for this start (overrides the fleet default)');
  const dialog = page.getByRole('dialog');
  await page.getByRole('link', { name: 'Races' }).click();
  for (const [n, setOption] of [
    // Race 1 is set up from the fleet default…
    ['Race 1', async () => {
      await dialog.getByRole('radio', { name: 'This start' }).check();
      await dialog.getByTestId('start-orc-course').click();
      await page.getByRole('option', { name: '50-50 Windward/Leeward' }).click();
      await dialog.getByRole('radio', { name: '5-band' }).click();
      await dialog.getByRole('radio', { name: 'L/M' }).click();
    }],
    // …and race 2 begins where it left off, so the committee's new band is
    // the one change.
    ['Race 2', async () => {
      await expect(dialog.getByRole('radio', { name: 'This start' })).toBeChecked();
      await expect(dialog.getByRole('radio', { name: 'Time-on-time', exact: true })).toHaveAttribute('aria-checked', 'true');
      await expect(dialog.getByRole('radio', { name: 'L/M' })).toHaveAttribute('aria-checked', 'true');
      await dialog.getByRole('radio', { name: 'Med', exact: true }).click();
    }],
  ] as const) {
    await page.getByRole('button', { name: 'Add race' }).click();
    await expect(page.getByText(n)).toBeVisible();
    await page.getByText(n).click();
    await expect(page.getByRole('button', { name: `Edit name for ${n}` })).toBeVisible();
    await page.getByRole('button', { name: 'Edit ▸' }).click();
    await page.getByRole('button', { name: 'Add start' }).click();
    await page.getByLabel('Gun time').fill('12:30:00');
    await page.getByRole('checkbox', { name: 'Class 2' }).check();
    await setOption();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('12:30:00')).toBeVisible();
    await page.getByRole('link', { name: 'Races' }).click();
    await expect(page.getByRole('button', { name: 'Add race' })).toBeVisible();
  }

  await page.getByText('Race 2').click();
  await page.getByRole('button', { name: 'Edit ▸' }).click();
  await expect(optionShown).toHaveText('5-Band 50-50 Windward/Leeward Med · time-on-time');
});

test('ORC fleet: the start option switches one race to performance curves', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC Option Test 2026' });
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: 'IRL 1551', name: 'Mojo' },
  ]);
  await importCertificates(page, 2);

  // A 3.9 NM race scored on the fleet default (APHT time-on-time):
  //   Impetuous ET 3480 × 0.9631 → CT 3352 — wins
  //   Mojo      ET 3390 × 1.0089 → CT 3420
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await expect(page.getByText('Race 1')).toBeVisible();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  await page.getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('button', { name: 'Add start' }).click();
  await page.getByLabel('Gun time').fill('14:00:00');
  await page.getByLabel(/Course length/).fill('3.9');
  await page.getByRole('checkbox', { name: 'Class 2' }).check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('14:00:00')).toBeVisible();

  for (const { sailNumber, finishTime } of [
    { sailNumber: 'IRL 1551', finishTime: '14:56:30' },
    { sailNumber: 'IRL 2507', finishTime: '14:58:00' },
  ]) {
    await page.getByLabel('Sail number').fill(sailNumber);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('textbox', { name: 'Finish time', exact: true }).fill(finishTime);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByRole('row').nth(1)).toContainText('IRL 2507');

  // The race committee had announced performance-curve scoring for this
  // race: pick the W/L PCS option on the start. The whole method switches —
  // Mojo's implied wind 7.70 kt becomes the scoring wind and it corrects
  // out ahead (3390 scratch vs 3402) — with no finish re-entered.
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  await page.getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('button', { name: 'Edit start' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'This start' }).check();
  // Curves keep the default's all-purpose course; the race was on a
  // windward/leeward one.
  await dialog.getByRole('radio', { name: 'Performance curves' }).click();
  await expect(dialog.getByTestId('start-orc-course')).toHaveText('All-purpose');
  await dialog.getByTestId('start-orc-course').click();
  await page.getByRole('option', { name: 'Windward/leeward', exact: true }).click();
  // Choosing a PCS option surfaces the scoring-wind override field.
  await expect(page.getByLabel(/Scoring wind/)).toBeVisible();
  await page.getByRole('button', { name: 'Save' }).click();
  // The start listing names the option it overrides the fleet default with.
  await expect(
    page.getByTitle('ORC scoring option for this start (overrides the fleet default)'),
  ).toHaveText('Windward/leeward · performance curve (PCS)');

  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByRole('row').nth(1)).toContainText('IRL 1551');
  await expect(page.getByRole('row').nth(2)).toContainText('IRL 2507');

  // The published page states the method the race was actually scored on.
  const download = await downloadFleetHtml(page);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const html = Buffer.concat(chunks).toString('utf-8');
  expect(html).toContain('Scored on ORC performance curves');
  expect(html).toContain("Scoring wind 7.70 kt (winner's implied wind)");
});

test('ORC fleet: time-on-distance over the start course length', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC ToD Test 2026' });
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: 'IRL 1551', name: 'Mojo' },
  ]);

  // Switch the fleet's rating option to all-purpose time-on-distance (APHD).
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.locator('h2', { hasText: 'Fleets' }).locator('..').locator('button').click();
  await setFleetOrcOption(page, { applied: 'Time-on-distance' });
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('link', { name: 'Competitors' }).click();
  await importCertificates(page, 2);

  // A 3.24 NM course, start 15:15:00 (the 16-orc-aphd-tod fixture numbers):
  //   Mojo (APHD 594.7, scratch) ET 2151 → CT 2151
  //   Impetuous (APHD 623.0)     ET 2209 → CT 2209 − 28.3 × 3.24 = 2117 — wins.
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await expect(page.getByText('Race 1')).toBeVisible();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  await page.getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('button', { name: 'Add start' }).click();
  await page.getByLabel('Gun time').fill('15:15:00');
  await page.getByLabel(/Course length/).fill('3.24');
  await page.getByRole('checkbox', { name: 'Class 2' }).check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('15:15:00')).toBeVisible();
  await expect(page.getByText('3.24 NM')).toBeVisible();

  for (const { sailNumber, finishTime } of [
    { sailNumber: 'IRL 1551', finishTime: '15:50:51' },
    { sailNumber: 'IRL 2507', finishTime: '15:51:49' },
  ]) {
    await page.getByLabel('Sail number').fill(sailNumber);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('textbox', { name: 'Finish time', exact: true }).fill(finishTime);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');

  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByRole('row').nth(1)).toContainText('IRL 2507');
  await expect(page.getByRole('row').nth(2)).toContainText('IRL 1551');
});

test('ORC start: the course length is set aside when the start is scored on a constructed course', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC Length Unused 2026' });
  await setUpOrcFleet(page, [{ sailNumber: 'IRL 2507', name: 'Impetuous' }]);

  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  await expect(page.getByText('Race 1 — results')).toBeVisible();
  await page.getByRole('button', { name: 'Edit ▸' }).click();
  await page.getByRole('button', { name: 'Add start' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Class 2' }).check();

  // The fleet's default option isn't a constructed course: the length is asked for.
  await expect(dialog.getByText('Required to score a time-on-distance fleet')).toBeVisible();
  await dialog.getByLabel(/Course length/).fill('3.24');

  // Scored on a constructed course, a length typed in is kept in view, marked unused…
  await dialog.getByRole('radio', { name: 'This start' }).check();
  await dialog.getByTestId('start-orc-course').click();
  await page.getByRole('option', { name: 'Constructed course at the recorded wind' }).click();
  await expect(dialog.getByTestId('distance-unused')).toContainText('Not used');
  // …and once cleared, the dialog shows no course length but the legs'.
  await dialog.getByLabel(/Course length/).fill('');
  await expect(dialog.getByLabel(/Course length/)).toHaveCount(0);

  await dialog.getByRole('radio', { name: /Fleet default/ }).check();
  await expect(dialog.getByLabel(/Course length/)).toBeVisible();
});

test('a race waiting on its course holds the publish until the scorer publishes without it', async ({ page }) => {
  await createSeriesQuick(page, { name: 'ORC Autumn League 2026' });
  await setUpOrcFleet(page, [
    { sailNumber: 'IRL 2507', name: 'Impetuous' },
    { sailNumber: 'IRL 1551', name: 'Mojo' },
  ]);
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.locator('h2', { hasText: 'Fleets' }).locator('..').locator('button').click();
  await setFleetOrcOption(page, { applied: 'Time-on-distance' });
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('link', { name: 'Competitors' }).click();
  await importCertificates(page, 2);

  // Two races on the night. Race 1 gets its course; race 2's finishes are in
  // before anyone has said how long the course was — the offshore-league order
  // of events, and the reason publishing has to have something to say about it.
  await page.getByRole('link', { name: 'Races' }).click();
  for (const [n, distance, times] of [
    ['Race 1', '3.24', ['15:50:51', '15:51:49']],
    ['Race 2', '', ['17:05:00', '17:06:00']],
  ] as const) {
    await page.getByRole('button', { name: 'Add race' }).click();
    await expect(page.getByText(n)).toBeVisible();
    await page.getByText(n).click();
    // With a second race on the page the heading becomes a race switcher, so
    // the stable landmark is the race's own name control rather than a title.
    await expect(page.getByRole('button', { name: `Edit name for ${n}` })).toBeVisible();
    await page.getByRole('button', { name: 'Edit ▸' }).click();
    await page.getByRole('button', { name: 'Add start' }).click();
    await page.getByLabel('Gun time').fill('15:15:00');
    if (distance) await page.getByLabel(/Course length/).fill(distance);
    await page.getByRole('checkbox', { name: 'Class 2' }).check();
    await page.getByRole('button', { name: 'Save' }).click();
    // The start row, not the dialog's absence: the finish sheet below only
    // takes entries once the start it belongs to is on the page.
    await expect(page.getByText('15:15:00')).toBeVisible();
    if (distance) await expect(page.getByText(`${distance} NM`)).toBeVisible();
    for (const [i, sailNumber] of ['IRL 1551', 'IRL 2507'].entries()) {
      await page.getByLabel('Sail number').fill(sailNumber);
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await page.getByRole('textbox', { name: 'Finish time', exact: true }).fill(times[i]);
      await page.getByRole('button', { name: 'Add', exact: true }).click();
    }
    await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');
    await page.getByRole('link', { name: 'Races' }).click();
    await expect(page.getByRole('button', { name: 'Add race' })).toBeVisible();
  }

  // The standings show race 2 as a dash, not a DNC against boats that sailed,
  // and the totals are race 1's scores alone.
  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByText(/its start records none/)).toBeVisible();
  const impetuous = page.getByRole('row').filter({ hasText: 'IRL 2507' });
  await expect(impetuous).not.toContainText('DNC');
  await expect(impetuous).toContainText('—');

  // Publishing says which race is holding it, before the button is pressed —
  // here on the Publishing tab, where the first publish is made. It names the
  // option, says it corrects over the course, and names the start by its gun
  // time.
  const tab = await openPublishingTab(page);
  await expect(tab.getByText(
    'Race 2 (Class 2) is not scored yet: it is scored on All-purpose · time-on-distance (APHD), which corrects over the course distance, but its 15:15 start records none.',
    { exact: false },
  )).toBeVisible();
  const publish = tab.getByRole('button', { name: 'Publish', exact: true });
  await expect(publish).toBeDisabled();

  await tab.getByRole('checkbox', { name: /Publish without Race 2/ }).check();
  await expect(publish).toBeEnabled();
  await publish.click();

  const link = tab.getByRole('link', { name: /\/p\// });
  await expect(link).toBeVisible();
  const path = new URL((await link.getAttribute('href')) ?? '').pathname;

  // The race-day dialog says the same from the race's own finish sheet: the
  // scorer who has just entered the finishes hears it there, not from the
  // refusal.
  await page.getByRole('navigation').getByRole('link', { name: 'Races' }).click();
  await expect(page.getByRole('button', { name: 'Add race' })).toBeVisible();
  await page.getByText('Race 2').click();
  await expect(page.getByRole('button', { name: 'Edit name for Race 2' })).toBeVisible();
  await page.getByRole('button', { name: 'Publish…' }).click();
  const fromSheet = page.getByRole('dialog', { name: 'Publish results' });
  await fromSheet.getByRole('checkbox', { name: 'Publish Standings' }).check();
  await expect(fromSheet.getByText(/Race 2 \(Class 2\) is not scored yet/)).toBeVisible();
  await expect(fromSheet.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');

  await page.goto(path);
  // The page publishes race 1's standings and says what race 2 is waiting for.
  await expect(page.getByText('IRL 2507').first()).toBeVisible();
  await expect(page.getByText(/R2 is not scored yet — waiting for the course/)).toBeVisible();
});
