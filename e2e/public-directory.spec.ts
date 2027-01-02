import type { Page } from '@playwright/test';

import { signedInTest as test, expect } from './fixtures';
import {
  addMemberByEmail,
  createOrgWorkspace,
  createSeriesQuick,
  setActiveWorkspace,
  publishFirstTime,
  publicationLink,
} from './helpers';

/** Something published in the active workspace: one boat, one race. */
async function publishASeries(page: Page) {
  await createSeriesQuick(page, { name: 'Bay Series', date: '2026-09-06' });
  await page.getByRole('button', { name: 'Add competitor' }).click();
  await page.getByLabel('Sail number').fill('7');
  await page.getByLabel('Competitor name').fill('Aurelia');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByText('Race 1').click();
  await page.getByLabel('Sail number').fill('7');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByTestId('autosave-status')).toHaveText('All changes saved');
  await page.getByRole('link', { name: 'Standings' }).click();
  await publishFirstTime(page);
  await expect(publicationLink(page.getByTestId('publishing-tab'))).toBeVisible();
}

/**
 * The public directory of club workspaces at `/p` (#670): a club that has
 * published appears with its card — description, latest event, a link into
 * its results — the page needs no sign-in, its JSON twin lists the club, and
 * unlisting from Workspace settings takes it out while its own results stay
 * up.
 *
 * The directory spans every workspace in the test database, so the spec
 * finds its own club's card by slug rather than reading the whole page.
 */
test('a club that publishes appears in the directory until it opts out', async ({
  page,
  browser,
  signedInEmail,
}) => {
  const orgName = `Directory Club ${Date.now()}`;
  const org = await createOrgWorkspace(orgName);
  await addMemberByEmail(org.id, signedInEmail, 'owner');
  await setActiveWorkspace(page, org.id);

  await publishASeries(page);

  // Listed by default; give it a line under its name.
  await page.goto('/workspace');
  const card = page.getByTestId('directory-card');
  await expect(card.getByRole('switch', { name: 'List this workspace in the directory' })).toBeChecked();
  await card.getByLabel('Description').fill('Racing on the bay');
  await card.getByRole('button', { name: 'Save' }).click();
  // Save is disabled while the save is in flight as well as after it, so it
  // alone doesn't say the description is stored; the field coming back
  // enabled does.
  await expect(card.getByRole('button', { name: 'Save' })).toBeDisabled();
  await expect(card.getByLabel('Description')).toBeEnabled();

  // The directory needs no account.
  const anon = await browser.newContext();
  const reader = await anon.newPage();
  await reader.goto('/p');
  await expect(reader).toHaveURL(/\/p$/);
  await expect(reader.getByRole('heading', { name: 'Results scored with Sail Scoring' })).toBeVisible();
  const entry = reader.locator(`li.card[data-workspace="${org.slug}"]`);
  await expect(entry).toContainText('Racing on the bay');
  await expect(entry).toContainText('Season 2026');
  // A club publishes into its season folder; the link lands on the event.
  await entry.getByRole('link', { name: 'Bay Series' }).click();
  await expect(reader).toHaveURL(new RegExp(`/p/${org.slug}/2026/bay-series$`));
  // What a search engine shows under its link to the page.
  await expect(reader.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    `Results for Bay Series 2026 from ${orgName}.`,
  );
  // Every public page names itself as the address to keep (#794).
  await expect(reader.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    new RegExp(`^https?://[^/]+/p/${org.slug}/2026/bay-series$`),
  );

  // A results page says what the event is and who ran it, with the
  // absolute address it is served at.
  await reader.getByRole('link', { name: 'Standings' }).first().click();
  await expect(reader).toHaveURL(new RegExp(`/p/${org.slug}/2026/bay-series/standings$`));
  const event = JSON.parse(
    (await reader.locator('script[type="application/ld+json"]').textContent())!,
  );
  expect(event).toMatchObject({
    '@type': 'SportsEvent',
    name: 'Bay Series',
    organizer: { name: orgName },
  });
  expect(event.url).toBe(reader.url());

  const json = await (await reader.request.get('/p/index.json')).json();
  expect(json.timeZone).toBe('Europe/Dublin');
  const listed = json.workspaces.find((w: { slug: string }) => w.slug === org.slug);
  expect(listed).toMatchObject({ description: 'Racing on the bay', counts: { series: 1, races: 1, entries: 1 } });
  expect(listed.index).toMatch(new RegExp(`/p/${org.slug}/index\\.json$`));

  // Search engines are given the same list (#794): the sitemap index names
  // the club's sitemap, which names the event and its pages.
  const sitemapAt = `/p/${org.slug}/sitemap.xml`;
  const index = await reader.request.get('/p/sitemap.xml');
  expect(index.headers()['content-type']).toContain('application/xml');
  expect(await index.text()).toContain(`${sitemapAt}</loc>`);
  const sitemap = await (await reader.request.get(sitemapAt)).text();
  expect(sitemap).toContain(`/p/${org.slug}</loc>`);
  expect(sitemap).toContain(`/p/${org.slug}/2026/bay-series</loc>`);
  expect(sitemap).toMatch(new RegExp(`/p/${org.slug}/2026/bay-series/[^<]+</loc>`));

  // Unlisting takes it out of the directory; its results stay public.
  await card.getByRole('switch', { name: 'List this workspace in the directory' }).click();
  await expect(card.getByRole('switch', { name: 'List this workspace in the directory' })).not.toBeChecked();
  await reader.goto('/p');
  await expect(reader.getByRole('heading', { name: 'Results scored with Sail Scoring' })).toBeVisible();
  await expect(reader.locator(`li.card[data-workspace="${org.slug}"]`)).toHaveCount(0);
  expect((await reader.request.get(`/p/${org.slug}`)).status()).toBe(200);
  // An unlisted club is left out of the sitemap index too.
  expect(await (await reader.request.get('/p/sitemap.xml')).text()).not.toContain(
    `${sitemapAt}</loc>`,
  );
  await anon.close();
});

/**
 * Clubs that have said where they are get a pin on the directory's map
 * (#801), and their published pages give the position to search engines.
 */
test('clubs that have set a position are on the directory’s map', async ({
  page,
  browser,
  signedInEmail,
}) => {
  const clubs: { slug: string; name: string }[] = [];
  // Far from any real club, so that no other workspace shares their pins.
  for (const [i, position] of ['-46.60, 168.35', '-41.28, 174.78'].entries()) {
    const name = `Map Club ${i + 1} ${Date.now()}`;
    const org = await createOrgWorkspace(name);
    await addMemberByEmail(org.id, signedInEmail, 'owner');
    await setActiveWorkspace(page, org.id);
    const put = await page.request.put('/api/v1/workspace/position', {
      data: {
        position: { lat: Number(position.split(', ')[0]), lng: Number(position.split(', ')[1]) },
      },
    });
    expect(put.ok()).toBe(true);
    await page.goto('/');
    await publishASeries(page);
    clubs.push({ slug: org.slug, name });
  }

  const anon = await browser.newContext();
  const reader = await anon.newPage();
  await reader.goto('/p');
  const map = reader.locator('section.map');
  for (const club of clubs) {
    const pin = map.locator('details', { has: reader.locator(`a[href$="/p/${club.slug}"]`) });
    await pin.locator('summary').click();
    await expect(pin.getByRole('link', { name: club.name })).toBeVisible();
  }

  const json = await (await reader.request.get('/p/index.json')).json();
  expect(
    json.workspaces.find((w: { slug: string }) => w.slug === clubs[0].slug).position,
  ).toEqual({ lat: -46.6, lng: 168.35 });

  // The club's page and its results both say where that is.
  const geo = { '@type': 'GeoCoordinates', latitude: -46.6, longitude: 168.35 };
  for (const path of ['', '/2026/bay-series/standings']) {
    await reader.goto(`/p/${clubs[0].slug}${path}`);
    const data = await reader.locator('script[type="application/ld+json"]').allTextContents();
    expect(data.map((d) => JSON.parse(d))).toContainEqual(
      expect.objectContaining({ location: expect.objectContaining({ geo }) }),
    );
  }

  // Clearing it takes the club off the map, not out of the directory.
  const cleared = await page.request.put('/api/v1/workspace/position', { data: { position: null } });
  expect(cleared.ok()).toBe(true);
  await reader.goto('/p');
  await expect(reader.locator(`li.card[data-workspace="${clubs[1].slug}"]`)).toBeVisible();
  await expect(map.locator(`a[href$="/p/${clubs[1].slug}"]`)).toHaveCount(0);
  await anon.close();
});
