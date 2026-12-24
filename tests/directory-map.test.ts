import { describe, expect, test } from 'vitest';

import { groupPins, renderDirectoryMap } from '@/lib/directory-map';

const at = (x: number, y: number, slug: string) => ({ x, y, workspace: { slug, name: slug } });

describe('groupPins', () => {
  test('clubs too close to tap apart share a pin, in the middle of them', () => {
    const pins = groupPins([at(100, 100, 'a'), at(110, 100, 'b'), at(300, 100, 'c')]);
    expect(pins.map((p) => p.workspaces.map((w) => w.slug).sort())).toEqual([['c'], ['a', 'b']]);
    expect(pins[1]).toMatchObject({ x: 105, y: 100 });
  });

  test('no two pins are left closer than a finger', () => {
    const pins = groupPins(Array.from({ length: 20 }, (_, i) => at(i * 15, (i % 3) * 20, `c${i}`)));
    pins.forEach((a, i) =>
      pins.slice(i + 1).forEach((b) => {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(40);
      }),
    );
    expect(pins.flatMap((p) => p.workspaces)).toHaveLength(20);
  });
});

describe('renderDirectoryMap', () => {
  const hyc = { slug: 'hyc', name: 'Howth Yacht Club', position: { lat: 53.392, lng: -6.066 } };
  const nyc = { slug: 'nyc', name: 'National Yacht Club', position: { lat: 53.293, lng: -6.127 } };
  const kyc = { slug: 'kyc', name: 'Kinsale <YC>', position: { lat: 51.703, lng: -8.522 } };

  test('pins every club that has a position, linking to its results', async () => {
    const html = await renderDirectoryMap([hyc, nyc, kyc, { slug: 'iodai', name: 'IODAI' }]);
    expect(html.match(/<details class="pin/g)).toHaveLength(2);
    expect(html).toContain('title="Howth Yacht Club, National Yacht Club"');
    expect(html).toContain('class="many">2</summary>');
    for (const slug of ['hyc', 'nyc', 'kyc']) expect(html).toContain(`href="/p/${slug}"`);
    expect(html).not.toContain('iodai');
    expect(html).toContain('Kinsale &lt;YC&gt;');
    expect(html).toMatch(/<path class="land" d="M/);
  });

  test('there is no map until two clubs have a position', async () => {
    expect(await renderDirectoryMap([hyc, { slug: 'iodai', name: 'IODAI' }])).toBe('');
  });

  test('clubs in one harbour still make a map', async () => {
    const html = await renderDirectoryMap([hyc, { ...hyc, slug: 'other', name: 'Other' }]);
    expect(html.match(/<details class="pin/g)).toHaveLength(1);
  });
});
