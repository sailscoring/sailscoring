/**
 * Positions to offer a series that needs one, so that a venue raced at before
 * is one click: the club its venue names, the workspace's own position, and
 * the positions its other series have.
 */

import { clubWithPositionNamed } from './canonical-logos';
import type { Series } from './types';

export interface PositionSuggestion {
  label: string;
  position: { lat: number; lng: number };
}

type SeriesVenue = Pick<Series, 'id' | 'venue' | 'startDate' | 'createdAt' | 'venuePosition'>;

/** Two positions this close, in degrees, are one place: about 100 m. */
const SAME_PLACE = 0.001;

function samePlace(a: { lat: number; lng: number }, b: { lat: number; lng: number }): boolean {
  return Math.abs(a.lat - b.lat) < SAME_PLACE && Math.abs(a.lng - b.lng) < SAME_PLACE;
}

/** How many places used before are offered. */
const MAX_USED_BEFORE = 6;

export function suggestPositions(
  series: SeriesVenue,
  others: readonly SeriesVenue[],
  workspacePosition: { lat: number; lng: number } | null,
): PositionSuggestion[] {
  const out: PositionSuggestion[] = [];
  const offer = (label: string, position: { lat: number; lng: number }) => {
    if (series.venuePosition && samePlace(series.venuePosition, position)) return false;
    if (out.some((s) => s.label === label || samePlace(s.position, position))) return false;
    out.push({ label, position });
    return true;
  };

  const named = clubWithPositionNamed(series.venue);
  if (named) offer(named.displayName, named.position);
  if (workspacePosition) offer('This workspace’s position', workspacePosition);

  // The newest series at a place gives it its name and its position.
  const when = (s: SeriesVenue) =>
    s.startDate || new Date(s.createdAt).toISOString().slice(0, 10);
  const used = others
    .filter((s) => s.id !== series.id && s.venuePosition && s.venue.trim())
    .sort((a, b) => when(b).localeCompare(when(a)));
  let count = 0;
  for (const s of used) {
    if (count === MAX_USED_BEFORE) break;
    if (offer(s.venue.trim(), s.venuePosition!)) count++;
  }
  return out;
}
