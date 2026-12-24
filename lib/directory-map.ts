/**
 * The map of clubs on the public directory at `/p/`: a pin for each listed
 * workspace that has a position, over a coastline the server draws into the
 * page. Nothing is fetched to show it, from us or from anyone else.
 *
 * Clubs too close together to tap apart share one pin, which carries their
 * number: Dublin Bay alone has half a dozen. Every pin opens a list of its
 * clubs, each a link to its results, so a pin never sends a reader somewhere
 * they weren't told about. It is a `<details>`, so it works without script,
 * by touch and from the keyboard.
 */

import { drawLayers, fitView, layersFor, loadLayers, toPixel, viewBounds, type LatLng } from './basemap';
import { escapeHtml as esc } from './html';

/** The map's own units. The page scales it to the width it has. */
const WIDTH = 680;
const HEIGHT = 560;

/** How close two pins may be, in those units. A phone shows the map at about
 *  half size, where this is still a finger's width. */
const PIN_GAP = 40;

/** A map is never closer in than this many degrees of longitude across. */
const MIN_SPAN = 2;

export interface MappedWorkspace {
  slug: string;
  name: string;
  position?: LatLng;
}

interface Pin {
  x: number;
  y: number;
  workspaces: MappedWorkspace[];
}

/** Put each workspace on the pin nearest it, or a pin of its own when there
 *  is none within {@link PIN_GAP}. A pin sits at the middle of its clubs. */
export function groupPins(placed: { x: number; y: number; workspace: MappedWorkspace }[]): Pin[] {
  let pins: Pin[] = placed.map((p) => ({ x: p.x, y: p.y, workspaces: [p.workspace] }));
  // Join the closest pair until every pair is far enough apart. Joining moves
  // a pin, so each round looks at them all again.
  for (;;) {
    let best: [Pin, Pin] | null = null;
    let bestD = PIN_GAP;
    pins.forEach((a, i) => {
      for (const b of pins.slice(i + 1)) {
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < bestD) [best, bestD] = [[a, b], d];
      }
    });
    if (!best) return pins;
    const [a, b] = best as [Pin, Pin];
    const [n, m] = [a.workspaces.length, b.workspaces.length];
    const joined: Pin = {
      x: (a.x * n + b.x * m) / (n + m),
      y: (a.y * n + b.y * m) / (n + m),
      workspaces: [...a.workspaces, ...b.workspaces],
    };
    pins = pins.filter((p) => p !== a && p !== b).concat(joined);
  }
}

function pinHtml(pin: Pin): string {
  const left = (100 * pin.x) / WIDTH;
  const top = (100 * pin.y) / HEIGHT;
  const clubs = [...pin.workspaces].sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const names = clubs.map((c) => c.name).join(', ');
  // The list opens towards the middle of the map, so it stays on the page.
  const side = left < 35 ? ' from-left' : left > 65 ? ' from-right' : '';
  const above = top > 60 ? ' above' : '';
  return (
    `<details class="pin${side}${above}" name="club-map" style="left:${left.toFixed(2)}%;top:${top.toFixed(2)}%">` +
    `<summary title="${esc(names)}" aria-label="${esc(names)}"${clubs.length > 1 ? ' class="many"' : ''}>` +
    `${clubs.length > 1 ? clubs.length : ''}</summary>` +
    `<ul>${clubs.map((c) => `<li><a href="/p/${esc(c.slug)}">${esc(c.name)}</a></li>`).join('')}</ul></details>`
  );
}

/** The map section, or an empty string when fewer than two of the workspaces
 *  have a position: one pin is not worth a map. */
export async function renderDirectoryMap(workspaces: readonly MappedWorkspace[]): Promise<string> {
  const mapped = workspaces.flatMap((w) => (w.position ? [{ ...w, position: w.position }] : []));
  if (mapped.length < 2) return '';
  const view = fitView(
    mapped.map((w) => w.position),
    { width: WIDTH, height: HEIGHT, padding: 48, minSpan: MIN_SPAN },
  );
  const layers = await Promise.all(layersFor(viewBounds(view)).map(loadLayers));
  const { land, lakes } = drawLayers(view, layers);
  const pins = groupPins(mapped.map((w) => ({ ...toPixel(view, w.position), workspace: w })))
    // Top to bottom, which is the order the keyboard then takes them in.
    .sort((a, b) => a.y - b.y);
  return `<section class="map" aria-labelledby="map-h"><h2 id="map-h">Where they sail</h2><div class="chart">
<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" aria-hidden="true"><path class="land" d="${land}"/><path class="lake" d="${lakes}"/></svg>
${pins.map(pinHtml).join('\n')}
</div></section>
`;
}

export const DIRECTORY_MAP_CSS = `
.map { margin: 0 0 32px; }
.map h2 { font-size: 0.8em; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; margin: 0 0 10px; font-weight: 600; }
.chart { position: relative; border: 1px solid #e2e6ea; border-radius: 10px; background: #dbe8f3; }
.chart svg { display: block; width: 100%; height: auto; border-radius: 9px; }
.chart .land { fill: #fbfaf5; stroke: #a9bccd; stroke-width: 1; fill-rule: evenodd; }
.chart .lake { fill: #dbe8f3; stroke: #a9bccd; stroke-width: 0.7; fill-rule: evenodd; }
.pin { position: absolute; width: 0; height: 0; z-index: 1; }
.pin[open] { z-index: 2; }
.pin summary { position: absolute; left: -14px; top: -14px; width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; cursor: pointer; list-style: none; font-size: 0.74em; font-weight: 700; color: #fff; border-radius: 50%; }
.pin summary::-webkit-details-marker { display: none; }
.pin summary::before { content: ""; position: absolute; inset: 6px; background: #fb3a3b; border: 2px solid #fff; border-radius: 50%; box-shadow: 0 1px 3px rgba(7,51,88,0.45); z-index: -1; }
.pin summary.many::before { inset: 1px; background: #073358; }
.pin summary:hover::before, .pin[open] summary::before { background: #073358; }
.pin summary.many:hover::before, .pin[open] summary.many::before { background: #fb3a3b; }
.pin summary:focus-visible { outline: 2px solid #073358; outline-offset: 1px; }
.pin ul { position: absolute; top: 18px; left: 0; transform: translateX(-50%); margin: 0; padding: 6px 0; list-style: none; width: max-content; max-width: 230px; background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; box-shadow: 0 4px 14px rgba(7,51,88,0.2); }
.pin.from-left ul { left: -14px; transform: none; }
.pin.from-right ul { left: auto; right: -14px; transform: none; }
.pin.above ul { top: auto; bottom: 18px; }
.pin a { display: block; padding: 7px 14px; font-size: 0.9em; font-weight: 600; color: #073358; text-decoration: none; }
.pin a:hover { color: #fb3a3b; }
`;
