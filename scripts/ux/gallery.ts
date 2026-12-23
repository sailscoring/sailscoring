/**
 * Lay review packets out on one page, with what the critic found under the
 * screens it is about:
 *
 *   pnpm ux-gallery publish-1-tonights-results publish-7-first-publish-one-fleet
 *
 * Each packet's critique is read from its `critique.md`, where whoever ran the
 * critic saves its reply; a packet without one is shown without findings,
 * which is how to look a packet over before the run. The page is
 * `.ux-review/index.html`.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { packetSteps, readCritique, type Finding } from './critique';
import { escapeHtml, galleryPage, REVIEW_DIR, type Section } from './kit';

/** The little Markdown that tasks and critiques use. */
function html(markdown: string): string {
  const inline = (s: string) =>
    escapeHtml(s)
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  return markdown
    .split(/\n\s*\n/)
    .map((block) =>
      /^(```|\s*[-\d])/.test(block) ? `<pre style="font:inherit">${inline(block)}</pre>` : `<p>${inline(block)}</p>`,
    )
    .join('');
}

const note = (f: Finding) =>
  `<b class="${f.severity ?? 'cosmetic'}">${f.number}. ${f.severity ?? 'finding'}</b> ${html(f.text).replace(/^<p>|<\/p>$/g, '')}`;

async function section(packet: string): Promise<Section> {
  const task = await readFile(join(REVIEW_DIR, packet, 'task.md'), 'utf8');
  const critique = await readFile(join(REVIEW_DIR, packet, 'critique.md'), 'utf8').catch(() => null);
  const steps = packetSteps(task);
  const { findings, sections } = readCritique(critique ?? '', steps.map((s) => s.id));
  const unplaced = findings.filter((f) => f.steps.length === 0);
  const path = (f: string) => `${packet}/${f}`;
  return {
    id: packet,
    title: /^# (.+)$/m.exec(task)?.[1] ?? packet,
    intro: html(task.slice(task.indexOf('\n'), task.indexOf('## Route and files')).replace('A single packet.', '').trim()),
    figures: steps.map((s, i) => ({
      caption: `${i + 1}. ${html(s.caption).replace(/<\/?p>/g, '')}`,
      images: { desktop: s.desktop.map(path), phone: s.phone.map(path) },
      // In full where it is first named; after that, a pointer to it.
      notes: findings.flatMap((f) =>
        f.steps[0] === s.id
          ? [note(f)]
          : f.steps.includes(s.id)
            ? [`<b class="${f.severity ?? 'cosmetic'}">${f.number}. ${f.severity ?? 'finding'}</b> See step ${steps.findIndex((x) => x.id === f.steps[0]) + 1}.`]
            : [],
      ),
    })),
    after: [
      ...(unplaced.length > 0 ? [`<h3>About no one screen</h3>${unplaced.map((f) => `<div class="note">${note(f)}</div>`).join('')}`] : []),
      ...sections.map((s) => `<h3>${escapeHtml(s.title)}</h3>${html(s.body)}`),
      ...(critique === null ? ['<p>Not reviewed yet.</p>'] : []),
    ].join(''),
  };
}

async function main() {
  const packets = process.argv.slice(2).map((p) => p.replace(/^\.ux-review\/|\/$/g, ''));
  if (packets.length === 0) throw new Error('usage: pnpm ux-gallery <packet>…');
  const out = join(REVIEW_DIR, 'index.html');
  await writeFile(out, galleryPage('UX review', await Promise.all(packets.map(section))));
  console.log(`file://${out}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
