/**
 * How the coastline data in `generated/` is stored (written by
 * scripts/generate-basemap.ts). A ring is a string of whole numbers: its
 * first point's longitude and latitude, then each next point's difference
 * from the one before, all in units of {@link UNIT_DEG}. That is a third of
 * the size of the same ring as GeoJSON, and a string costs the type checker
 * nothing.
 */

export type Point = [lng: number, lat: number];

/** A box of longitudes and latitudes. */
export interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Closed rings, filled with the even-odd rule so an inner ring is a hole. */
export interface BasemapLayers {
  land: string[];
  lakes: string[];
}

/** The unit coordinates are stored in: about 100 m of latitude. */
export const UNIT_DEG = 0.001;

/** How big the detailed cells are, on each side. */
export const CELL_DEG = 20;

/** The cell whose south-west corner is at `west`, `south`, e.g. `w20n40`. */
export function cellName(west: number, south: number): string {
  return `${west < 0 ? 'w' : 'e'}${Math.abs(west)}${south < 0 ? 's' : 'n'}${Math.abs(south)}`;
}

export function encodeRing(ring: readonly Point[]): string {
  const out: number[] = [];
  let x = 0;
  let y = 0;
  for (const [lng, lat] of ring) {
    const nx = Math.round(lng / UNIT_DEG);
    const ny = Math.round(lat / UNIT_DEG);
    if (out.length > 0 && nx === x && ny === y) continue;
    out.push(nx - x, ny - y);
    x = nx;
    y = ny;
  }
  return out.join(' ');
}

export function decodeRing(ring: string): Point[] {
  const values = ring.split(' ').map(Number);
  const out: Point[] = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i + 1 < values.length; i += 2) {
    x += values[i];
    y += values[i + 1];
    out.push([x * UNIT_DEG, y * UNIT_DEG]);
  }
  return out;
}

/** Sutherland–Hodgman: the part of a ring inside a box. */
export function clipRing(ring: readonly Point[], box: Bounds): Point[] {
  const atX = (x: number) => (a: Point, b: Point): Point => [
    x,
    a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]),
  ];
  const atY = (y: number) => (a: Point, b: Point): Point => [
    a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]),
    y,
  ];
  const edges: [inside: (p: Point) => boolean, cross: (a: Point, b: Point) => Point][] = [
    [(p) => p[0] >= box.west, atX(box.west)],
    [(p) => p[0] <= box.east, atX(box.east)],
    [(p) => p[1] >= box.south, atY(box.south)],
    [(p) => p[1] <= box.north, atY(box.north)],
  ];
  let out = [...ring];
  for (const [inside, cross] of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      if (inside(cur)) {
        if (!inside(prev)) out.push(cross(prev, cur));
        out.push(cur);
      } else if (inside(prev)) {
        out.push(cross(prev, cur));
      }
    }
    if (out.length === 0) break;
  }
  return out;
}
