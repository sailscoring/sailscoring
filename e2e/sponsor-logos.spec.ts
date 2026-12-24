import { test, expect } from './fixtures';

/**
 * The sponsors' logos are on every page the suite opens, so where they load
 * from decides whether a test run reaches production: it must be the app
 * under test, never the logo host production uses.
 *
 * playwright.config.ts keeps the browser from resolving that host, so a page
 * that names it shows a broken image rather than reaching it. Nothing else
 * would report that — the fixture passes over "Failed to load resource" —
 * which is why this checks that each logo really loaded.
 */
const LOGO_HOST = 'logos.sailscoring.ie';

for (const { path, what, logos } of [
  { path: '/sign-in', what: 'the sign-in page and the footer', logos: 4 },
  { path: '/p', what: 'a published page', logos: 2 },
]) {
  test(`the sponsor logos on ${what} come from the app`, async ({ page, baseURL }) => {
    const toLogoHost: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).hostname === LOGO_HOST) toLogoHost.push(request.url());
    });

    await page.goto(path);

    const images = page.locator('a[title*="Founding Sponsor"] img');
    await expect(images).toHaveCount(logos);
    for (const image of await images.all()) {
      const src = await image.getAttribute('src');
      expect(src).toMatch(new RegExp(`^${baseURL}/canonical-logos/`));
      await expect
        .poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), {
          message: `${src} loads`,
        })
        .toBeGreaterThan(0);
    }
    expect(toLogoHost).toEqual([]);
  });
}
