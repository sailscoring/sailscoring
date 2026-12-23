import { describe, expect, it } from 'vitest';
import { packetSteps, readCritique } from '@/scripts/ux/critique';

const TASK = `# Publish tonight's results

A single packet.

**Goal:** get the results out.

## Route and files

A file ending \`-scrolled\` shows more.

1. They press **Publish…**.
   - \`1-add-desktop.png\`
   - \`1-add-desktop-scrolled-1.png\`
   - \`1-add-phone.png\`
2. It finishes.
   - \`2-add-page-desktop.png\`
   - \`2-add-page-phone.png\`
`;

const CRITIQUE = `# publish-1

**Route:** ...

## What the screens ask
- 1-add: 12.

## Findings

1. **slows** The dialog hardly says so. (2-add-page-desktop and -phone, "Up to date"; principle 6)
2. **cosmetic** Repeats the name. (1-add-phone, "URL";
   principle 1)
3. **blocks** No way back. (everywhere; principle 2)

**Can't tell from these screenshots:**
- What it shows if it fails.

## Keep
- The two presses.
`;

describe('packetSteps', () => {
  it('reads each step’s caption and files by width', () => {
    expect(packetSteps(TASK)).toEqual([
      {
        id: '1-add',
        caption: 'They press **Publish…**.',
        desktop: ['1-add-desktop.png', '1-add-desktop-scrolled-1.png'],
        phone: ['1-add-phone.png'],
      },
      { id: '2-add-page', caption: 'It finishes.', desktop: ['2-add-page-desktop.png'], phone: ['2-add-page-phone.png'] },
    ]);
  });
});

describe('readCritique', () => {
  const { findings, sections } = readCritique(CRITIQUE, ['1-add', '2-add-page']);

  it('gives each finding its severity and the screens it names', () => {
    expect(findings.map((f) => [f.number, f.severity, f.steps])).toEqual([
      [1, 'slows', ['2-add-page']],
      [2, 'cosmetic', ['1-add']],
      [3, 'blocks', []],
    ]);
    expect(findings[1].text).toContain('principle 1)');
  });

  it('keeps what follows the findings out of the last one', () => {
    expect(findings[2].text).not.toContain('fails');
    expect(sections.map((s) => s.title)).toEqual(['Can’t tell from the screenshots', 'What the screens ask', 'Keep']);
  });

  it('has no findings without a critique', () => {
    expect(readCritique('', ['1-add'])).toEqual({ findings: [], sections: [] });
  });
});
