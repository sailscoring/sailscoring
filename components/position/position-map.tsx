'use client';

import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  drawLayers,
  fitView,
  fromPixel,
  layersFor,
  loadLayers,
  toPixel,
  viewBounds,
  type BasemapLayers,
  type LatLng,
  type MapView,
} from '@/lib/basemap';
import { clubsWithPosition } from '@/lib/canonical-logos';

/** The map's own units; the page scales it to the width it has. */
const SIZE = { width: 480, height: 340 };

/** Degrees of longitude across: a harbour, and the whole world. */
const CLOSEST = 0.15;
const WIDEST = 360;

/** How far a press may move and still be a click, and how near a club it must
 *  be to choose the club, in pixels: a finger is less exact than a mouse. */
const CLICK_SLOP = 6;
const CLUB_REACH = { mouse: 10, touch: 20 };

/** The coastline files loaded so far, shared by every map on the page. */
const loaded = new Map<string, BasemapLayers>();

function useCoastline(view: MapView) {
  const names = layersFor(viewBounds(view));
  const key = names.join(' ');
  const [, redraw] = useState(0);
  useEffect(() => {
    let live = true;
    for (const name of key.split(' ')) {
      if (!name || loaded.has(name)) continue;
      loadLayers(name).then(
        (layers) => {
          loaded.set(name, layers);
          if (live) redraw((n) => n + 1);
        },
        // Without its coastline the map still shows the pin and the clubs.
        () => {},
      );
    }
    return () => {
      live = false;
    };
  }, [key]);
  const ready = names.filter((n) => loaded.has(n)).join(' ');
  return useMemo(
    () => drawLayers(view, ready.split(' ').flatMap((n) => loaded.get(n) ?? [])),
    [view, ready],
  );
}

function startingView(value: LatLng | null, across: number): MapView {
  const around = value ? [value] : clubsWithPosition().map((c) => c.position);
  return fitView(around.length > 0 ? around : [{ lat: 53.4, lng: -7.9 }], {
    ...SIZE,
    padding: 30,
    minSpan: value ? across : 4,
  });
}

/** Coastline, and whatever is drawn over it. Panning and zooming move the
 *  coastline already drawn at once; it is redrawn when the browser has time. */
function Coastline({ view }: { view: MapView }) {
  const drawn = useDeferredValue(view);
  const { land, lakes } = useCoastline(drawn);
  const k = view.scale / drawn.scale;
  const origin = toPixel(view, fromPixel(drawn, { x: 0, y: 0 }));
  return (
    <g
      transform={`translate(${origin.x} ${origin.y}) scale(${k})`}
      fillRule="evenodd"
      strokeWidth={0.8}
      className="stroke-slate-400"
    >
      <path d={land} className="fill-stone-50 dark:fill-stone-700" />
      <path d={lakes} className="fill-sky-100 dark:fill-slate-900" />
    </g>
  );
}

function Pin({ view, at, px = 1 }: { view: MapView; at: LatLng; px?: number }) {
  const { x, y } = toPixel(view, at);
  return (
    <g data-testid="position-map-pin">
      <circle cx={x} cy={y} r={8 * px} className="fill-red-500 stroke-white" strokeWidth={2.5 * px} />
    </g>
  );
}

const FRAME = 'block w-full h-auto rounded-md border bg-sky-100 dark:bg-slate-900';

/** A small map showing where a position is, wide enough to recognise. */
export function PositionMap({ position }: { position: LatLng }) {
  const view = useMemo(
    () => startingView({ lat: position.lat, lng: position.lng }, 6),
    [position.lat, position.lng],
  );
  return (
    <svg
      viewBox={`0 0 ${SIZE.width} ${SIZE.height}`}
      className={FRAME}
      role="img"
      aria-label="Map showing the position"
      data-testid="position-map"
    >
      <Coastline view={view} />
      <Pin view={view} at={position} />
    </svg>
  );
}

/** The clubs in view, named where there is room for the name. `px` is a pixel
 *  in the map's units. */
function clubsInView(view: MapView, px: number) {
  const taken: { left: number; right: number; y: number }[] = [];
  return clubsWithPosition().flatMap((club) => {
    const at = toPixel(view, club.position);
    if (at.x < 0 || at.y < 0 || at.x > view.width || at.y > view.height) return [];
    const box = { left: at.x - 6 * px, right: at.x + (12 + club.displayName.length * 6) * px, y: at.y };
    const fits =
      box.right < view.width &&
      !taken.some((t) => Math.abs(t.y - box.y) < 14 * px && t.left < box.right && box.left < t.right);
    taken.push(fits ? box : { ...box, right: at.x + 6 * px });
    return [{ club, at, named: fits }];
  });
}

/**
 * A map to choose a position on: drag to move it, scroll, pinch or press the
 * buttons to zoom, and click to put the pin down. The clubs whose positions
 * are known are marked, both to find the way by and to choose.
 */
export function PositionPicker({
  value,
  onPick,
}: {
  value: LatLng | null;
  onPick: (position: LatLng) => void;
}) {
  const [view, setView] = useState(() => startingView(value, 1.5));
  const svg = useRef<SVGSVGElement>(null);
  // A pixel in the map's units, so that names and dots stay the same size
  // when the map is drawn small on a phone.
  const [px, setPx] = useState(1);
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setPx(SIZE.width / entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(0);

  /** Zoom by `factor`, keeping what is under `at` where it is. */
  function zoom(factor: number, at = { x: SIZE.width / 2, y: SIZE.height / 2 }) {
    setView((v) => {
      const scale = Math.min(
        SIZE.width / CLOSEST,
        Math.max(SIZE.width / WIDEST, v.scale * factor),
      );
      const k = v.scale / scale;
      const center = fromPixel(v, {
        x: at.x + (SIZE.width / 2 - at.x) * k,
        y: at.y + (SIZE.height / 2 - at.y) * k,
      });
      return { ...v, scale, center };
    });
  }

  function pan(dx: number, dy: number) {
    setView((v) => ({
      ...v,
      center: fromPixel(v, { x: v.width / 2 - dx, y: v.height / 2 - dy }),
    }));
  }

  function toUnits(e: { clientX: number; clientY: number }) {
    const box = svg.current!.getBoundingClientRect();
    const k = SIZE.width / box.width;
    return { x: (e.clientX - box.left) * k, y: (e.clientY - box.top) * k };
  }

  // React's own wheel listener is passive, so it couldn't stop the dialog
  // scrolling along with the zoom.
  const zoomRef = useRef(zoom);
  useEffect(() => {
    zoomRef.current = zoom;
  });
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomRef.current(Math.exp(-e.deltaY / 400), toUnits(e));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  function onPointerDown(e: React.PointerEvent) {
    e.currentTarget.setPointerCapture(e.pointerId);
    if (pointers.current.size === 0) moved.current = 0;
    pointers.current.set(e.pointerId, toUnits(e));
  }

  function onPointerMove(e: React.PointerEvent) {
    const was = pointers.current.get(e.pointerId);
    if (!was) return;
    const now = toUnits(e);
    moved.current += Math.hypot(now.x - was.x, now.y - was.y);
    const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
    pointers.current.set(e.pointerId, now);
    if (other) {
      const before = Math.hypot(was.x - other.x, was.y - other.y);
      const after = Math.hypot(now.x - other.x, now.y - other.y);
      moved.current += CLICK_SLOP * px;
      if (before > 0) zoom(after / before, other);
    } else if (moved.current > CLICK_SLOP * px) {
      pan(now.x - was.x, now.y - was.y);
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    const wasDown = pointers.current.delete(e.pointerId);
    if (!wasDown || pointers.current.size > 0 || moved.current > CLICK_SLOP * px) return;
    const at = toUnits(e);
    const reach = (e.pointerType === 'touch' ? CLUB_REACH.touch : CLUB_REACH.mouse) * px;
    const nearest = clubsInView(view, px)
      .map((c) => ({ position: c.club.position, away: Math.hypot(c.at.x - at.x, c.at.y - at.y) }))
      .sort((a, b) => a.away - b.away)[0];
    const { lat, lng } =
      nearest && nearest.away < reach ? nearest.position : fromPixel(view, at);
    // Four decimal places is about ten metres, finer than the map can show.
    onPick({ lat: Number(lat.toFixed(4)), lng: Number(lng.toFixed(4)) });
  }

  return (
    <div className="relative">
      <svg
        ref={svg}
        viewBox={`0 0 ${SIZE.width} ${SIZE.height}`}
        className={`${FRAME} cursor-crosshair touch-none select-none`}
        role="img"
        aria-label="Map to choose a position on"
        data-testid="position-picker"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
      >
        <Coastline view={view} />
        {clubsInView(view, px).map(({ club, at, named }) => (
          <g key={club.id}>
            <title>{club.displayName}</title>
            <circle cx={at.x} cy={at.y} r={4 * px} className="fill-sky-800 dark:fill-sky-300" />
            {named && (
              <text
                x={at.x + 8 * px}
                y={at.y + 4 * px}
                fontSize={11 * px}
                className="fill-slate-700 dark:fill-slate-200"
              >
                {club.displayName}
              </text>
            )}
          </g>
        ))}
        {value && <Pin view={view} at={value} px={px} />}
      </svg>
      <div className="absolute right-2 top-2 flex flex-col gap-1">
        <Button type="button" size="icon" variant="outline" aria-label="Zoom in" onClick={() => zoom(2)}>
          <Plus className="h-4 w-4" />
        </Button>
        <Button type="button" size="icon" variant="outline" aria-label="Zoom out" onClick={() => zoom(0.5)}>
          <Minus className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
