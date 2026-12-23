/**
 * What the UX review scripts share: signing in and setting series up on the
 * local server, capturing a screen at both widths, writing a review packet,
 * and the gallery page. The process they serve is described in
 * docs/design/ux/review-process.md.
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { devices, type Browser, type Page } from '@playwright/test';

import { enableFeatures, signInFreshUser } from '../../e2e/helpers';
import type { FeatureKey } from '../../lib/features';

export const ROOT = resolve(__dirname, '..', '..');
export const BASE = `http://localhost:${process.env.SS_APP_PORT ?? '3000'}`;
/** Gitignored: packets, mock-ups and critiques last as long as the round. */
export const REVIEW_DIR = join(ROOT, '.ux-review');
const FLOWS_DIR = join(ROOT, 'docs', 'design', 'ux', 'flows');
const SAMPLES = join(ROOT, 'lib', 'sample-series');

export const WIDTHS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { ...devices['Pixel 7'], viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 },
} as const;
export type Width = keyof typeof WIDTHS;
export const WIDTH_NAMES: Width[] = ['desktop', 'phone'];

// ── Signing in and setting series up ─────────────────────────────────────────

export interface Session {
  page: Page;
  email: string;
}

/** A page at one width, signed in as a user of its own. */
export async function signIn(browser: Browser, width: Width): Promise<Session> {
  const context = await browser.newContext({ baseURL: BASE, ...WIDTHS[width] });
  const page = await context.newPage();
  return { page, email: await signInFreshUser(page, 'ux') };
}

export async function getJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(path);
  if (!res.ok()) throw new Error(`GET ${path}: ${res.status()}`);
  return (await res.json()) as T;
}

export async function send(
  page: Page,
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  data?: unknown,
): Promise<unknown> {
  const res = await page.request.fetch(path, { method, ...(data === undefined ? {} : { data }) });
  if (!res.ok()) throw new Error(`${method} ${path}: ${res.status()} ${await res.text()}`);
  return res.json().catch(() => null);
}

/** A sample series of the fresh user's workspace, seeded just after sign-in. */
export async function seriesIdByName(page: Page, name: string): Promise<string> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const { items } = await getJson<{ items: { id: string; name: string }[] }>(page, '/api/v1/series');
    const found = items.find((s) => s.name === name);
    if (found) return found.id;
    await page.waitForTimeout(250);
  }
  throw new Error(`no series called “${name}”`);
}

export async function setFeatures({ page, email }: Session, features: FeatureKey[]): Promise<void> {
  await enableFeatures(page, email, features);
  await settle(page);
}

/** The sample regatta with only its ILCA 6 fleet and first three races. */
export async function importOneFleetSeries(page: Page): Promise<string> {
  type File = {
    series: Record<string, unknown>;
    fleets: { id: string }[];
    competitors: { id: string; fleetIds: string[] }[];
    races: { raceNumber: number; starts: { fleetIds: string[] }[]; finishes: { competitorId?: string }[] }[];
  };
  const file = JSON.parse(await readFile(join(SAMPLES, 'regatta.sailscoring'), 'utf8')) as File;
  const fleet = 'rf-ilca6';
  const competitors = file.competitors.filter((c) => c.fleetIds.includes(fleet));
  const ids = new Set(competitors.map((c) => c.id));
  const content = JSON.stringify({
    ...file,
    series: { ...file.series, name: 'ILCA 6 Spring Series 2026', enabledCompetitorFields: ['club'] },
    fleets: file.fleets.filter((f) => f.id === fleet),
    competitors,
    races: file.races
      .filter((r) => r.raceNumber <= 3)
      .map((r) => ({
        ...r,
        starts: r.starts.filter((s) => s.fleetIds.includes(fleet)),
        finishes: r.finishes.filter((f) => f.competitorId !== undefined && ids.has(f.competitorId)),
      })),
  });
  return ((await send(page, 'POST', '/api/v1/series/import', { content })) as { id: string }).id;
}

// ── Capturing ────────────────────────────────────────────────────────────────

export async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(400);
}

/** Hide what gives away a throwaway local user: a club's scorer sees neither
 *  the personal-workspace banner nor a local or generated address. */
export async function present(page: Page): Promise<void> {
  // Nothing looks pointed at that the scorer isn't pointing at.
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('[data-testid="personal-workspace-banner"]')) {
      el.style.display = 'none';
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent ?? '';
      const shown = text
        .replace(/\blocalhost:\d+/g, 'app.sailscoring.ie')
        .replace(/\bu-[A-Za-z0-9]{16}\b/g, 'my-club')
        .replace(/[\w.-]+@sailscoring\.test/g, 'scorer@example.ie');
      if (shown !== text) n.textContent = shown;
    }
  });
}

/** Scroll what the screen scrolls by a window: the open dialog's own
 *  scrolling part if there is a dialog, else the page. */
async function scrollBy(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const inside = dialog
      ? [dialog, ...dialog.querySelectorAll('*')].find(
          (el) =>
            el.scrollHeight > el.clientHeight + 8 && /auto|scroll/.test(getComputedStyle(el).overflowY),
        )
      : document.scrollingElement;
    if (!inside) return false;
    const before = inside.scrollTop;
    // A little less than a window, so nothing is cut in both captures.
    inside.scrollTop = before + inside.clientHeight * 0.9;
    return inside.scrollTop > before + 8;
  });
}

/** Capture a screen a window at a time, so what shows without scrolling stays
 *  distinguishable. Returns the files' names. */
export async function captureScreen(
  page: Page,
  dir: string,
  { step, name, width, most = 4 }: { step: number; name: string; width: Width; most?: number },
): Promise<string[]> {
  const files: string[] = [];
  for (let i = 1; i <= most; i++) {
    if (i > 1) {
      if (!(await scrollBy(page))) break;
      await page.waitForTimeout(300);
    }
    await present(page);
    const file = `${step}-${name}-${width}${i > 1 ? `-scrolled-${i - 1}` : ''}.png`;
    await page.screenshot({ path: join(dir, file) });
    files.push(file);
  }
  return files;
}

// ── Packets ──────────────────────────────────────────────────────────────────

/** One step of a packet's route. */
export interface Shot {
  step: number;
  caption: string;
  files: string[];
}

/** The text under a scenario's heading, as the flow's doc has it. */
export async function scenarioText(flow: string, number: number): Promise<{ title: string; body: string }> {
  const path = join(FLOWS_DIR, `${flow}.md`);
  const doc = await readFile(path, 'utf8');
  const match = new RegExp(`^### ${number}\\. (.+)\\n([\\s\\S]*?)(?=^#{2,3} |^---$)`, 'm').exec(doc);
  if (!match) throw new Error(`no scenario ${number} in ${path}`);
  return { title: match[1], body: match[2].trim() };
}

/** An empty directory for a packet, replacing the last one of that name. */
export async function freshDir(name: string): Promise<string> {
  const dir = join(REVIEW_DIR, name);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  return dir;
}

/** The `task.md` the critic starts from: the scenario's text word for word,
 *  then the route and its files. */
export async function writeTask(
  dir: string,
  { title, body }: { title: string; body: string },
  byWidth: Record<Width, Shot[]>,
): Promise<void> {
  const route = byWidth.desktop.map((shot, i) => {
    const files = [...shot.files, ...(byWidth.phone[i]?.files ?? [])].map((f) => `   - \`${f}\``);
    return `${shot.step}. ${shot.caption}\n${files.join('\n')}`;
  });
  await writeFile(
    join(dir, 'task.md'),
    `# ${title}

A single packet.

${body}

## Route and files

Each step was captured at desktop width (1440 by 900) and again on a phone
(390 wide). A file ending \`-scrolled\` shows more of the same screen, a
window further down. The series and its competitors are sample data, and
\`my-club\` stands for the club's own name in addresses.

${route.join('\n')}
`,
  );
}

// ── The gallery page ─────────────────────────────────────────────────────────

export interface Figure {
  /** HTML. */
  caption: string;
  /** Image paths relative to the page, by width; a width with none is left
   *  out of that width's row. */
  images: Partial<Record<Width, string[]>>;
  /** HTML shown under the picture: the findings about it. */
  notes?: string[];
}

export interface Section {
  id: string;
  title: string;
  /** HTML above the pictures. */
  intro?: string;
  figures: Figure[];
  /** HTML below them. */
  after?: string;
}

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Rows of screens in the order they are met, desktop or phone, each linking
 *  to its full size. */
export function galleryPage(title: string, sections: Section[]): string {
  const row = (section: Section, width: Width) => {
    const figures = section.figures.filter((f) => f.images[width]?.length);
    return `<div class="strip ${width}">${figures
      .map(
        (f) =>
          `<figure><figcaption>${f.caption}</figcaption>${f.images[width]!
            .map((src) => `<a href="${src}" target="_blank"><img loading="lazy" src="${src}" alt=""></a>`)
            .join('')}${(f.notes ?? []).map((n) => `<div class="note">${n}</div>`).join('')}</figure>`,
      )
      .join('')}</div>`;
  };
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${escapeHtml(title)}</title>
<style>
body{font:15px/1.45 system-ui;margin:0 0 4rem;background:#f4f5f7;color:#111}
header{position:sticky;top:0;z-index:2;background:#fff;border-bottom:1px solid #ddd;padding:.7rem 1.5rem;display:flex;flex-wrap:wrap;gap:.5rem 1.2rem;align-items:center}
h2{margin:2.2rem 1.5rem .7rem;font-size:1.2rem;scroll-margin-top:4rem}
.text{margin:0 1.5rem 1rem;max-width:60rem}.text h3{font-size:1rem;margin:1rem 0 .3rem}.text pre{white-space:pre-wrap}
.strip{display:flex;gap:1rem;overflow-x:auto;padding:0 1.5rem 1rem;align-items:flex-start}
figure{margin:0;flex:none;width:620px}.phone figure{width:300px}
figure img{width:100%;max-height:640px;object-fit:cover;object-position:top;border:1px solid #ccc;display:block;background:#fff;margin-bottom:.4rem}
figcaption{font-size:14px;margin-bottom:.35rem;min-height:2.6em}
.note{font-size:13px;background:#fff;border:1px solid #ddd;border-left:4px solid #888;border-radius:4px;padding:.5rem .7rem;margin-top:.45rem}
.note:has(.blocks){border-left-color:#c22}.note:has(.slows){border-left-color:#d97706}
.blocks{color:#c22}.slows{color:#b45309}.cosmetic{color:#555}
body.show-desktop .phone,body.show-phone .desktop{display:none}
table{margin:0 1.5rem;border-collapse:collapse;background:#fff}td,th{border:1px solid #ddd;padding:.45rem .8rem;text-align:left}
</style>
<body class="show-desktop"><header><b>${escapeHtml(title)}</b>${sections
    .map((s) => `<a href="#${s.id}">${escapeHtml(s.title)}</a>`)
    .join('')}<button onclick="document.body.className=document.body.className==='show-desktop'?'show-phone':'show-desktop'">Desktop / phone</button><span>Click a picture for full size</span></header>
${sections
  .map(
    (s) =>
      `<h2 id="${s.id}">${escapeHtml(s.title)}</h2>${s.intro ? `<div class="text">${s.intro}</div>` : ''}${WIDTH_NAMES.map((w) => row(s, w)).join('')}${s.after ? `<div class="text">${s.after}</div>` : ''}`,
  )
  .join('\n')}
</body></html>
`;
}
