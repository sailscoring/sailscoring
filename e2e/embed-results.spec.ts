import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { signedInTest as test, expect } from './fixtures';
import { type Page } from '@playwright/test';
import {
  addCompetitor,
  createSeriesQuick,
  publicationLink,
  publishFirstTime,
  settleFinish,
} from './helpers';

/**
 * Published results framed in a club's own website.
 *
 * The club's page is on another origin (127.0.0.1, where the app is on
 * localhost), and its HTML is the snippet in docs/embedding-results.md with
 * the address swapped: what we tell website builders to paste is what is
 * tested.
 */

const HEADER_HEIGHT = 300;

function clubPage(appOrigin: string, src: string): string {
  const doc = readFileSync(join(__dirname, '..', 'docs', 'embedding-results.md'), 'utf8');
  const snippet = /```html\n([\s\S]*?)```/.exec(doc)?.[1];
  if (!snippet) throw new Error('No snippet in docs/embedding-results.md');
  const body = snippet
    .replace(/src="[^"]*"/, `src="${src}"`)
    .replaceAll('https://app.sailscoring.ie', appOrigin);
  return `<!doctype html><html lang="en"><head><title>Club</title><link rel="icon" href="data:,">
<meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0">
<header style="height:${HEADER_HEIGHT}px">Our club</header>
${body}
<footer id="club-footer" style="height:900px">Club footer</footer></body></html>`;
}

/** The club's website, showing whichever address `?show=` names. */
async function serveClub(appOrigin: string): Promise<{ server: Server; origin: string }> {
  const server = createServer((req, res) => {
    const show = new URL(req.url ?? '/', 'http://club').searchParams.get('show') ?? '';
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(clubPage(appOrigin, show));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

async function publishLeague(page: Page): Promise<string> {
  await createSeriesQuick(page, { name: 'Framed League' });
  for (const [sailNumber, name] of [['7', 'Alice'], ['8', 'Bob'], ['9', 'Carol']]) {
    await addCompetitor(page, { sailNumber, name });
  }
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await page.getByRole('button', { name: 'Add race' }).click();
  await expect(page.getByText('Race 2')).toBeVisible();
  await page.getByText('Race 1').click();
  for (const sail of ['7', '8', '9']) {
    await page.getByLabel('Sail number').fill(sail);
    await settleFinish(page, () => page.getByRole('button', { name: 'Add', exact: true }).click());
  }
  await page.getByRole('link', { name: 'Races' }).click();
  await page.getByText('Race 2').click();
  for (const sail of ['9', '8', '7']) {
    await page.getByLabel('Sail number').fill(sail);
    await settleFinish(page, () => page.getByRole('button', { name: 'Add', exact: true }).click());
  }
  await page.getByRole('link', { name: 'Standings' }).click();
  await expect(page.getByRole('table')).toBeVisible();
  await publishFirstTime(page);
  return (await publicationLink(page.getByTestId('publishing-tab')).getAttribute('href')) ?? '';
}

test.describe('published results in a club website', () => {
  let club: { server: Server; origin: string };

  test.beforeEach(async ({ baseURL }) => {
    club = await serveClub(new URL(baseURL!).origin);
  });
  test.afterEach(() => {
    club.server.close();
  });

  test('the frame fits the results, follows them, and lets links out', async ({ page }) => {
    const url = await publishLeague(page);
    await page.goto(`${club.origin}/?show=${encodeURIComponent(`${url}?embed=1`)}`);

    const iframe = page.locator('iframe.sailscoring');
    const results = page.frameLocator('iframe.sailscoring');
    await expect(results.getByRole('heading', { name: 'Framed League' })).toBeVisible();
    await expect(results.locator('.breadcrumb')).toHaveCount(0);

    const frame = page.frames().find((f) => f.url().startsWith(url))!;
    /** How far the frame is from exactly fitting: 0, give or take rounding. */
    const misfit = async () => {
      const box = await iframe.boundingBox();
      const content = await frame.evaluate(() => document.documentElement.getBoundingClientRect().height);
      return Math.abs(box!.height - content);
    };
    await expect.poll(misfit).toBeLessThanOrEqual(1);
    // Taller than the 150px a browser gives a frame it isn't told about.
    const fitted = (await iframe.boundingBox())!.height;
    expect(fitted).toBeGreaterThan(300);

    // It grows with the page, and shrinks back again.
    await frame.evaluate(() => {
      const more = document.createElement('div');
      more.id = 'more';
      more.style.height = '1200px';
      document.body.append(more);
    });
    await expect.poll(async () => (await iframe.boundingBox())!.height).toBeGreaterThanOrEqual(fitted + 1200);
    await expect.poll(misfit).toBeLessThanOrEqual(1);
    await frame.evaluate(() => document.getElementById('more')!.remove());
    await expect.poll(async () => (await iframe.boundingBox())!.height).toBeLessThanOrEqual(fitted + 1);

    // A race column scrolls the club's page to that race's results, and does
    // so again once the reader has scrolled away.
    const raceLink = results.locator('a.racelink').last();
    const anchor = (await raceLink.getAttribute('href'))!.slice(1);
    const target = results.locator(`[id="${anchor}"]`);
    for (let visit = 0; visit < 2; visit++) {
      await page.evaluate(() => window.scrollTo({ top: 0 }));
      await raceLink.click();
      await expect.poll(async () => Math.abs((await target.boundingBox())!.y)).toBeLessThanOrEqual(2);
    }

    // A link to the rest of Sail Scoring takes over the window.
    await results.getByRole('link', { name: 'Open in Sail Scoring' }).click();
    await expect(page).toHaveURL(/\/(?:open|series\/spectator-)/);
  });

  test('a listing can be framed, and its links lead to the full pages', async ({ page }) => {
    const url = await publishLeague(page);
    const event = url.replace(/\/[^/]+$/, '');
    await page.goto(`${club.origin}/?show=${encodeURIComponent(`${event}?embed=1`)}`);
    const listing = page.frameLocator('iframe.sailscoring');
    await expect(listing.locator('p.back')).toHaveCount(0);
    await listing.getByRole('link', { name: 'Standings' }).click();
    await expect(page).toHaveURL(url);
    await expect(page.locator('.breadcrumb')).toBeVisible();
  });

  test('the rating calculations can be shown where the frame has no storage', async ({ page }) => {
    // A sandboxed frame has none; nor does any frame where the reader's
    // browser blocks third-party storage. The page's scripts must still run.
    const url = await publishLeague(page);
    const src = `${url}?embed=1`;
    await page.goto(club.origin);
    await page.setContent(`<iframe sandbox="allow-scripts" title="Results" src="${src}"></iframe>`);
    await expect(page.frameLocator('iframe').getByRole('heading', { name: 'Framed League' })).toBeVisible();
    const frame = page.frames().find((f) => f.url() === src)!;
    expect(await frame.evaluate(() => localStorage.getItem('anything'))).toBeNull();
  });

  test('the app itself cannot be framed', async ({ page, request }) => {
    for (const path of ['/', '/sign-in', '/open', '/help', '/api/health']) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.headers()['content-security-policy'], path).toBe("frame-ancestors 'none'");
      expect(res.headers()['x-frame-options'], path).toBe('DENY');
    }
    const published = await request.get('/p');
    expect(published.headers()['content-security-policy']).toBe('frame-ancestors *');
    expect(published.headers()['x-frame-options']).toBeUndefined();
  });
});
