/**
 * Draw a round of mock-ups over the running app, and lay them out on one page
 * to look through:
 *
 *   pnpm db:up && pnpm db:migrate:test
 *   E2E_DISABLE_RATE_LIMIT=1 pnpm start:test   # in another terminal
 *   pnpm ux-mockup <name>                      # reads .ux-review/<name>/mock.ts
 *
 * A mock-up is the real app with part of the page replaced, or something laid
 * over it, so everything around the change is as the scorer will see it. A
 * screen with neither is the app as it is now. `mock.ts` is throwaway and
 * gitignored; it says what to draw:
 *
 *   import { defineMockup } from '../../scripts/ux/mockup';
 *   import { button, dialog, field, input } from '../../scripts/ux/pieces';
 *   import { seriesIdByName } from '../../scripts/ux/kit';
 *
 *   export default defineMockup({
 *     title: 'Prizes, round 1',
 *     async draw({ page }) {
 *       const id = await seriesIdByName(page, 'Sample Tuesday Evening League 2026');
 *       return {
 *         groups: [{ id: 'add', title: 'Add a prize', task: { flow: 'prizes', scenario: 2 } }],
 *         screens: [
 *           { group: 'add', name: 'now', caption: 'Now', path: `/series/${id}/prizes` },
 *           {
 *             group: 'add', name: 'dialog', caption: '+ Add prize pressed', path: `/series/${id}/prizes`,
 *             over: dialog('Add prize', field('Name', input('')), button('Cancel') + button('Add', 'primary')),
 *             step: 'They press **+ Add prize**.',
 *           },
 *         ],
 *       };
 *     },
 *   });
 *
 * The page is `.ux-review/<name>/index.html`. Where a group names a `task`,
 * the screens with a `step` also become a packet for the critic, at
 * `.ux-review/<name>-<group>/`. A line is printed for each screen that
 * scrolls sideways, and each dialog that needs to scroll.
 */

import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { chromium, type Browser, type Page } from '@playwright/test';

import {
  BASE, captureScreen, escapeHtml, freshDir, galleryPage, present, REVIEW_DIR, scenarioText, settle, signIn,
  WIDTH_NAMES, WIDTHS, writeTask, type Section, type Session, type Shot, type Width,
} from './kit';
import { PIECES_CSS } from './pieces';

export interface MockScreen {
  group: string;
  /** Short and hyphenated: part of the file's name. */
  name: string;
  /** Shown over the picture. */
  caption: string;
  path: string;
  /** Do something in the real app first: open a menu, wait for a list. */
  before?: (page: Page) => Promise<void>;
  /** HTML to put in place of what a selector finds. */
  replace?: Record<string, string>;
  /** HTML laid over the page: a dialog. */
  over?: string;
  /** Leave the other width out. */
  only?: Width;
  /** Capture the whole page rather than the first window. */
  full?: boolean;
  /** What the user did to get here, for the critic's packet. */
  step?: string;
}

export interface Mockup {
  title: string;
  /** Set up what the screens need, as a signed-in fresh user, and say what
   *  to draw. */
  draw(session: Session): Promise<{
    groups: { id: string; title: string; task?: { flow: string; scenario: number } }[];
    screens: MockScreen[];
    /** Wording that changes: where, now, proposed. */
    words?: [string, string, string][];
    /** Styles of the mock-up's own. */
    css?: string;
  }>;
}

export const defineMockup = (mockup: Mockup): Mockup => mockup;

async function show(page: Page, screen: MockScreen, css: string): Promise<void> {
  await page.goto(screen.path);
  await settle(page);
  await screen.before?.(page);
  await page.addStyleTag({ content: css });
  await page.evaluate(
    ({ replace, over }) => {
      for (const [selector, html] of Object.entries(replace)) {
        const el = document.querySelector(selector);
        if (!el) throw new Error(`nothing on the page matches ${selector}`);
        el.outerHTML = html;
      }
      if (over) {
        const layer = document.createElement('div');
        layer.innerHTML = over;
        document.body.append(layer);
      }
      window.scrollTo(0, 0);
      (document.activeElement as HTMLElement | null)?.blur();
    },
    { replace: screen.replace ?? {}, over: screen.over ?? '' },
  );
  await present(page);
  await page.waitForTimeout(screen.over?.includes('<iframe') ? 700 : 200);
}

/** What the picture alone may not show. */
async function overflow(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) out.push(`page scrolls sideways by ${root.scrollWidth - root.clientWidth}`);
    const dialog = document.querySelector('.mk-dialog');
    if (dialog && dialog.scrollWidth > dialog.clientWidth) out.push('dialog scrolls sideways');
    if (dialog && dialog.scrollHeight > dialog.clientHeight + 1) out.push('dialog scrolls');
    return out;
  });
}

async function main() {
  const name = process.argv[2];
  if (!name) throw new Error('usage: pnpm ux-mockup <name>, for .ux-review/<name>/mock.ts');
  const dir = join(REVIEW_DIR, name);
  const loaded = (await import(join(dir, 'mock.ts'))) as { default: Mockup | { default: Mockup } };
  const mockup = 'draw' in loaded.default ? loaded.default : loaded.default.default;

  const browser: Browser = await chromium.launch();
  try {
    const session = await signIn(browser, 'desktop');
    const { groups, screens, words = [], css = '' } = await mockup.draw(session);
    const storageState = await session.page.context().storageState();
    const unknown = screens.find((s) => !groups.some((g) => g.id === s.group));
    if (unknown) throw new Error(`screen ${unknown.name}: no group called ${unknown.group}`);

    await rm(join(dir, 'shots'), { recursive: true, force: true });
    await mkdir(join(dir, 'shots'), { recursive: true });
    const packets = new Map<string, { dir: string; shots: Record<Width, Shot[]> }>();
    for (const g of groups) {
      if (g.task) packets.set(g.id, { dir: await freshDir(`${name}-${g.id}`), shots: { desktop: [], phone: [] } });
    }

    const file = (i: number, width: Width) =>
      `shots/${String(i + 1).padStart(2, '0')}-${screens[i].group}-${screens[i].name}-${width}.png`;
    const at = (width: Width) => screens.flatMap((s, i) => (!s.only || s.only === width ? [i] : []));
    // Steps are numbered by group and width, in the order they are listed.
    const stepOf = (i: number, width: Width) =>
      at(width).filter((j) => j <= i && screens[j].group === screens[i].group && screens[j].step).length;

    await Promise.all(
      WIDTH_NAMES.flatMap((width) =>
        [0, 1].map(async (part) => {
          const context = await browser.newContext({ baseURL: BASE, storageState, ...WIDTHS[width] });
          const page = await context.newPage();
          for (const i of at(width).filter((_, n) => n % 2 === part)) {
            const screen = screens[i];
            await show(page, screen, PIECES_CSS + css);
            await page.screenshot({ path: join(dir, file(i, width)), fullPage: !!screen.full && !screen.over });
            for (const problem of await overflow(page)) console.log(`${file(i, width)}: ${problem}`);
            const packet = packets.get(screen.group);
            if (packet && screen.step) {
              const step = stepOf(i, width);
              const files = await captureScreen(page, packet.dir, {
                step, name: screen.name, width, most: screen.full ? 4 : 1,
              });
              packet.shots[width][step - 1] = { step, caption: screen.step, files };
            }
          }
          await context.close();
        }),
      ),
    );

    for (const g of groups) {
      const packet = packets.get(g.id);
      if (!packet || !g.task) continue;
      await writeTask(packet.dir, await scenarioText(g.task.flow, g.task.scenario), packet.shots);
      console.log(`packet for the critic: ${packet.dir}`);
    }

    const sections: Section[] = groups.map((g) => ({
      id: g.id,
      title: g.title,
      figures: screens.flatMap((s, i) =>
        s.group !== g.id
          ? []
          : [{
              caption: escapeHtml(s.caption),
              images: Object.fromEntries(
                WIDTH_NAMES.filter((w) => !s.only || s.only === w).map((w) => [w, [file(i, w)]]),
              ),
            }],
      ),
    }));
    if (words.length > 0) {
      const rows = words.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('');
      sections.push({
        id: 'words',
        title: 'Wording',
        figures: [],
        after: `<table><tr><th>Where</th><th>Now</th><th>Proposed</th></tr>${rows}</table>`,
      });
    }
    await writeFile(join(dir, 'index.html'), galleryPage(mockup.title, sections));
    console.log(`file://${join(dir, 'index.html')}`);
  } finally {
    await browser.close();
  }
}

// Also imported, for `defineMockup`, by the mock-ups it runs.
if (process.argv[1]?.endsWith(join('ux', 'mockup.ts'))) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
