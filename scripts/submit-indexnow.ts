/**
 * Send IndexNow every page in the public sitemaps, or in those of the
 * workspaces named.
 *
 *   pnpm indexnow:submit:prod                    # say what would be sent
 *   pnpm indexnow:submit:prod --send             # send it
 *   pnpm indexnow:submit:prod --send hyc rcyc    # those workspaces' pages only
 *
 * Publishing sends the pages it changes by itself (`lib/indexnow.ts`). This is
 * for when many addresses changed some other way. IndexNow asks sites not to
 * send pages that haven't changed since they adopted it, and leaves those to
 * the sitemap; a migration or a redesign is the exception it makes.
 *
 * Reads the sitemaps over HTTP, as an engine would, so it needs no database:
 * only INDEXNOW_KEY and NEXT_PUBLIC_APP_URL. Checks first that the site
 * serves the key, since nothing sent would count otherwise.
 */

import { indexNowKey, keyFileName, MAX_URLS_PER_REQUEST, submitToIndexNow } from '@/lib/indexnow';
import { sitemapLocations } from '@/lib/published-sitemap';

async function get(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.text();
}

export async function main(args: string[]): Promise<number> {
  const send = args.includes('--send');
  const slugs = args.filter((a) => a !== '--send');
  if (slugs.some((a) => a.startsWith('-'))) {
    console.error('usage: indexnow:submit:prod [--send] [workspace-slug…]');
    return 2;
  }

  const key = indexNowKey();
  const origin = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/+$/, '');
  if (!key || !origin) {
    console.error('INDEXNOW_KEY (8 to 128 letters, digits and hyphens) and NEXT_PUBLIC_APP_URL must be set.');
    return 1;
  }

  // A workspace the index doesn't name is unlisted, or has published nothing.
  const sitemaps = new Map(
    sitemapLocations(await get(`${origin}/p/sitemap.xml`)).map((loc) => [
      new URL(loc).pathname.split('/')[2] ?? '',
      loc,
    ]),
  );
  const unknown = slugs.filter((s) => !sitemaps.has(s));
  if (unknown.length > 0) {
    console.error(`not in the sitemap index: ${unknown.join(', ')}`);
    return 1;
  }

  const urls: string[] = [];
  for (const slug of slugs.length > 0 ? slugs : sitemaps.keys()) {
    const found = sitemapLocations(await get(sitemaps.get(slug)!));
    console.log(`${String(found.length).padStart(6)}  ${slug}`);
    urls.push(...found);
  }
  const requests = Math.ceil(urls.length / MAX_URLS_PER_REQUEST);
  console.log(`${String(urls.length).padStart(6)}  in ${requests} request(s)`);
  if (!send) {
    console.log('Nothing sent. Add --send to send them.');
    return 0;
  }

  const served = (await get(`${origin}/p/${keyFileName(key)}`)).trim();
  if (served !== key) {
    console.error('The site serves a different key from INDEXNOW_KEY.');
    return 1;
  }
  await submitToIndexNow({ origin, key }, urls);
  console.log('Sent.');
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(`indexnow:submit: ${(err as Error).message}`);
      process.exit(1);
    },
  );
}
