'use client';

import { useState, type ReactNode } from 'react';
import { formatPosition, parsePosition } from '@sailscoring/course-cards';

import { PositionMap, PositionPicker } from '@/components/position/position-map';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { LatLng } from '@/lib/basemap';
import { formatVariation, todayIso, variationAt } from '@/lib/bearings';
import type { PositionSuggestion } from '@/lib/venue-suggestions';
import { describeWriteFailure } from '@/lib/write-failure';

const show = (p: LatLng) => formatPosition(p, { minuteDecimals: 3 });

/** The same place on a street map, for checking it closer than ours can. */
function openStreetMapUrl({ lat, lng }: LatLng): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=14/${lat}/${lng}`;
}

function locationError(err: GeolocationPositionError): string {
  return err.code === err.PERMISSION_DENIED
    ? 'Your browser isn’t allowed to give your location. Allow it for this site, or type the position.'
    : 'Couldn’t find your location. Try again outdoors, or type the position.';
}

function PickerDialog({
  value,
  onClose,
  onUse,
}: {
  value: LatLng | null;
  onClose: () => void;
  onUse: (position: LatLng) => void;
}) {
  const [picked, setPicked] = useState(value);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Choose on the map</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-2">
          <PositionPicker value={picked} onPick={setPicked} />
          <p className="text-sm font-mono" data-testid="position-picked">
            {picked ? show(picked) : <span className="font-sans text-muted-foreground">No position chosen yet.</span>}
          </p>
          <p className="text-xs text-muted-foreground">
            Click where the racing is, or one of the clubs marked with a dot. Drag to move the map.
          </p>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={!picked} onClick={() => picked && onUse(picked)}>
            Use this position
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A position and the ways to set one: typed or pasted in any form a chart or
 * a phone gives, picked on a map, read from the device, or taken from
 * `suggestions`. Shared by a series' venue position and its workspace's.
 *
 * What is typed is shown on a small map before it is saved, because the
 * mistake to catch — a dropped minus sign — still reads as a good position.
 */
export function PositionCard({
  value,
  onSave,
  suggestions = [],
  children,
  testId,
}: {
  value: LatLng | null;
  onSave: (position: LatLng | null) => Promise<unknown>;
  suggestions?: PositionSuggestion[];
  /** What the position is used for. */
  children: ReactNode;
  testId: string;
}) {
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [locating, setLocating] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  const typed = editing ? (parsePosition(text) ?? null) : value;

  function start() {
    setText(value ? show(value) : '');
    setError('');
    setEditing(true);
  }

  async function save(position: LatLng | null) {
    setError('');
    try {
      await onSave(position);
      setEditing(false);
    } catch (err) {
      setError(describeWriteFailure(err));
    }
  }

  function submit() {
    if (!text.trim()) {
      void save(null);
      return;
    }
    const parsed = parsePosition(text);
    if (!parsed) {
      setError('Enter a position as latitude and longitude, e.g. 51° 48.000′ N 008° 18.000′ W or 51.8, -8.3.');
      return;
    }
    void save(parsed);
  }

  function locate() {
    setError('');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        setText(show({ lat: coords.latitude, lng: coords.longitude }));
      },
      (err) => {
        setLocating(false);
        setError(locationError(err));
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  return (
    <div className="bg-card border rounded-lg p-5 space-y-3" data-testid={testId}>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium">Venue position</h2>
        {!editing && (
          <Button variant="ghost" size="sm" onClick={start} data-testid={`${testId}-edit`}>
            Edit ▸
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{children}</p>
      {editing ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              aria-label="Venue position"
              className="flex h-8 min-w-[16rem] flex-1 rounded-md border border-input bg-transparent px-2 text-sm font-mono"
              value={text}
              placeholder="Latitude and longitude"
              onChange={(e) => { setText(e.target.value); setError(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
              autoFocus
            />
            <Button type="button" size="sm" onClick={submit} data-testid={`${testId}-save`}>Save</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setPicking(true)}>
              Choose on the map…
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={locate} disabled={locating}>
              {locating ? 'Finding your location…' : 'Use my location'}
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {value ? (
            <>
              <span className="font-mono">{show(value)}</span>
              {' '}· variation {formatVariation(variationAt(value, todayIso()))} today
            </>
          ) : (
            'Not set'
          )}
        </p>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {(editing || !value) && suggestions.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">Or use:</p>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <Button
                key={s.label}
                type="button"
                variant="secondary"
                size="sm"
                wrap
                onClick={() => void save(s.position)}
              >
                {s.label}
              </Button>
            ))}
          </div>
        </div>
      )}
      {typed && (
        <div className="space-y-1">
          <PositionMap position={typed} />
          <a
            href={openStreetMapUrl(typed)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-muted-foreground underline"
          >
            See it on OpenStreetMap
          </a>
        </div>
      )}
      {picking && (
        <PickerDialog
          value={typed}
          onClose={() => setPicking(false)}
          onUse={(position) => {
            setPicking(false);
            void save(position);
          }}
        />
      )}
    </div>
  );
}
