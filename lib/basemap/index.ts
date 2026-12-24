/**
 * The app's own maps: a coastline, drawn as SVG from public-domain data the
 * app carries (see scripts/generate-basemap.ts), with nothing fetched from a
 * map service. Used for the club map on the public directory, which the
 * server draws, and for choosing a venue position, which the browser does.
 *
 * A map is a {@link MapView}: a centre, a scale and a size. Longitude and
 * latitude are placed on it by the Mercator projection, so north is up and
 * shapes are right at any latitude anyone races at.
 */

import { CELL_DEG, cellName, clipRing, decodeRing, type BasemapLayers, type Bounds } from './format';
import { CELL_LOADERS, loadWorld } from './generated';

export type { BasemapLayers, Bounds };

export interface LatLng {
  lat: number;
  lng: number;
}

export interface MapView {
  center: LatLng;
  /** Pixels per degree of longitude. */
  scale: number;
  width: number;
  height: number;
}

/** Past this, Mercator stretches off to infinity. */
const MAX_LAT = 80;
const RAD = Math.PI / 180;

/** Mercator's vertical, in degrees, so it has the same scale as longitude. */
function mercator(lat: number): number {
  const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
  return Math.log(Math.tan(Math.PI / 4 + (clamped * RAD) / 2)) / RAD;
}

function unmercator(y: number): number {
  return (2 * Math.atan(Math.exp(y * RAD)) - Math.PI / 2) / RAD;
}

/** Where a position falls on the map, in pixels from its top left. */
export function toPixel(view: MapView, p: LatLng): { x: number; y: number } {
  return {
    x: view.width / 2 + (p.lng - view.center.lng) * view.scale,
    y: view.height / 2 - (mercator(p.lat) - mercator(view.center.lat)) * view.scale,
  };
}

/** The position under a pixel. */
export function fromPixel(view: MapView, px: { x: number; y: number }): LatLng {
  const lng = view.center.lng + (px.x - view.width / 2) / view.scale;
  const lat = unmercator(mercator(view.center.lat) - (px.y - view.height / 2) / view.scale);
  return {
    lat: Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)),
    lng: Math.max(-180, Math.min(180, lng)),
  };
}

export function viewBounds(view: MapView): Bounds {
  const nw = fromPixel(view, { x: 0, y: 0 });
  const se = fromPixel(view, { x: view.width, y: view.height });
  return { west: nw.lng, north: nw.lat, east: se.lng, south: se.lat };
}

/** The closest view that shows every position, with `padding` pixels to
 *  spare and never less than `minSpan` degrees of longitude across. */
export function fitView(
  positions: readonly LatLng[],
  size: { width: number; height: number; padding: number; minSpan: number },
): MapView {
  const xs = positions.map((p) => p.lng);
  const ys = positions.map((p) => mercator(p.lat));
  const [w, e] = [Math.min(...xs), Math.max(...xs)];
  const [s, n] = [Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(
    (size.width - 2 * size.padding) / Math.max(e - w, 1e-9),
    (size.height - 2 * size.padding) / Math.max(n - s, 1e-9),
    size.width / size.minSpan,
  );
  return {
    center: { lng: (w + e) / 2, lat: unmercator((s + n) / 2) },
    scale,
    width: size.width,
    height: size.height,
  };
}

/** Wider than this, in degrees of longitude, a map is drawn from the coarse
 *  world rather than from every detailed cell it covers. */
const DETAIL_SPAN = 40;

/** The files that hold what `bounds` shows: `['world']`, or its cells. */
export function layersFor(bounds: Bounds): string[] {
  if (bounds.east - bounds.west > DETAIL_SPAN) return ['world'];
  const names: string[] = [];
  const from = (deg: number) => Math.floor(deg / CELL_DEG) * CELL_DEG;
  for (let south = from(bounds.south); south < bounds.north; south += CELL_DEG) {
    for (let west = from(bounds.west); west < bounds.east; west += CELL_DEG) {
      const name = cellName(west, south);
      // A cell with no file is open sea.
      if (name in CELL_LOADERS) names.push(name);
    }
  }
  return names;
}

/** Load one of the files {@link layersFor} names. */
export async function loadLayers(name: string): Promise<BasemapLayers> {
  const { default: layers } = await (name === 'world' ? loadWorld() : CELL_LOADERS[name]());
  return layers;
}

/** The land and the lakes a view shows, each as an SVG path's `d`. Paths are
 *  in the view's own pixels, cut to it, and leave out any point too close to
 *  the last to see. */
export function drawLayers(
  view: MapView,
  layers: readonly BasemapLayers[],
): { land: string; lakes: string } {
  // Cut a little outside the frame, so the cut edge itself is never seen.
  const m = 8;
  const nw = fromPixel(view, { x: -m, y: -m });
  const se = fromPixel(view, { x: view.width + m, y: view.height + m });
  const box: Bounds = { west: nw.lng, north: nw.lat, east: se.lng, south: se.lat };

  const path = (rings: string[]): string => {
    let d = '';
    for (const ring of rings) {
      let last: { x: number; y: number } | null = null;
      const points: string[] = [];
      for (const [lng, lat] of clipRing(decodeRing(ring), box)) {
        const p = toPixel(view, { lng, lat });
        if (last && Math.hypot(p.x - last.x, p.y - last.y) < 0.7) continue;
        points.push(`${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
        last = p;
      }
      if (points.length >= 3) d += `M${points.join('L')}Z`;
    }
    return d;
  };
  return {
    land: path(layers.flatMap((l) => l.land)),
    lakes: path(layers.flatMap((l) => l.lakes)),
  };
}
