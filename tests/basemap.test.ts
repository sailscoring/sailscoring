import { describe, expect, test } from 'vitest';

import {
  drawLayers,
  fitView,
  fromPixel,
  layersFor,
  loadLayers,
  toPixel,
  viewBounds,
} from '@/lib/basemap';
import { clipRing, decodeRing, encodeRing, type Point } from '@/lib/basemap/format';

const HOWTH = { lat: 53.392, lng: -6.066 };
const KINSALE = { lat: 51.703, lng: -8.522 };
const size = { width: 400, height: 300, padding: 20, minSpan: 1 };

describe('map views', () => {
  test('a pixel and its position are each other’s inverse', () => {
    const view = fitView([HOWTH, KINSALE], size);
    for (const p of [HOWTH, KINSALE, { lat: 54.9, lng: -10 }]) {
      const back = fromPixel(view, toPixel(view, p));
      expect(back.lat).toBeCloseTo(p.lat, 6);
      expect(back.lng).toBeCloseTo(p.lng, 6);
    }
  });

  test('fitting shows every position inside the padding, north up', () => {
    const view = fitView([HOWTH, KINSALE], size);
    const [h, k] = [toPixel(view, HOWTH), toPixel(view, KINSALE)];
    for (const { x, y } of [h, k]) {
      expect(x).toBeGreaterThanOrEqual(19.999);
      expect(x).toBeLessThanOrEqual(380.001);
      expect(y).toBeGreaterThanOrEqual(19.999);
      expect(y).toBeLessThanOrEqual(280.001);
    }
    expect(h.y).toBeLessThan(k.y);
    expect(h.x).toBeGreaterThan(k.x);
  });

  test('one position is centred, no closer than the least span', () => {
    const view = fitView([HOWTH], size);
    expect(toPixel(view, HOWTH)).toEqual({ x: 200, y: 150 });
    const { west, east } = viewBounds(view);
    expect(east - west).toBeCloseTo(1, 6);
  });
});

describe('the coastline', () => {
  test('a ring survives storage to a thousandth of a degree', () => {
    const ring: Point[] = [[-6.0661, 53.3921], [-6.05, 53.4], [-6.1, 53.41]];
    decodeRing(encodeRing(ring)).forEach(([lng, lat], i) => {
      expect(lng).toBeCloseTo(ring[i][0], 2);
      expect(lat).toBeCloseTo(ring[i][1], 2);
    });
  });

  test('a ring is cut to a box, and is empty outside it', () => {
    const square: Point[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const half = clipRing(square, { west: 5, south: -5, east: 15, north: 15 });
    expect(Math.min(...half.map(([x]) => x))).toBe(5);
    expect(Math.max(...half.map(([x]) => x))).toBe(10);
    expect(clipRing(square, { west: 20, south: 20, east: 30, north: 30 })).toEqual([]);
  });

  test('a close map loads the cells it covers, a wide one the world', () => {
    expect(layersFor({ west: -11, south: 51, east: -5, north: 56 })).toEqual(['w20n40']);
    expect(layersFor({ west: -5, south: 51, east: 5, north: 56 })).toEqual(['w20n40', 'e0n40']);
    expect(layersFor({ west: -180, south: -60, east: 180, north: 80 })).toEqual(['world']);
    // Open ocean has no file.
    expect(layersFor({ west: -135, south: -55, east: -130, north: -50 })).toEqual([]);
  });

  /** Whether a position is on land, by the same even-odd rule the page fills
   *  the coastline with. */
  function onLand(rings: string[], { lat, lng }: { lat: number; lng: number }): boolean {
    let inside = false;
    for (const ring of rings.map(decodeRing)) {
      ring.forEach(([x1, y1], i) => {
        const [x2, y2] = ring[(i + 1) % ring.length];
        if (y1 > lat !== y2 > lat && lng < x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1)) {
          inside = !inside;
        }
      });
    }
    return inside;
  }

  test.each(['w20n40', 'world'])('%s has Ireland where Ireland is', async (name) => {
    const { land } = await loadLayers(name);
    expect(onLand(land, { lat: 53.42, lng: -7.94 })).toBe(true); // Athlone
    expect(onLand(land, { lat: 53.5, lng: -5.3 })).toBe(false); // the Irish Sea
  });

  test('the lakes inland clubs sail on are drawn', async () => {
    const { lakes } = await loadLayers('w20n40');
    expect(onLand(lakes, { lat: 52.95, lng: -8.33 })).toBe(true); // Lough Derg
  });

  test('a view is drawn as closed paths within its frame', async () => {
    const view = fitView([HOWTH, KINSALE], size);
    const { land } = drawLayers(view, [await loadLayers('w20n40')]);
    expect(land).toMatch(/^M[-\d. L]+Z/);
    const numbers = land.match(/-?\d+\.\d/g)!.map(Number);
    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(-9);
    expect(Math.max(...numbers)).toBeLessThanOrEqual(409);
  });
});
