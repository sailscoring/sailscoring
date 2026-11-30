'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import type { Fleet } from '@/lib/types';

/** A ceremony's offer to shed pre-championship fleets — the "Default" an
 *  entry-list import leaves behind, or a converted series' old fleets. The
 *  server strips memberships and deletes the rows in the same transaction as
 *  the round commit. Offered on every ceremony until the series is clean. */
export function DeleteLeftoverFleetsChoice({
  fleets,
  checked,
  onChange,
}: {
  fleets: Fleet[];
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  if (fleets.length === 0) return null;
  const names = fleets.map((f) => `“${f.name}”`).join(', ');
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5"
      />
      <span>
        Also remove the {fleets.length === 1 ? 'fleet' : 'fleets'} {names}.
        Assignment rounds deal this championship&rsquo;s fleets, so{' '}
        {fleets.length === 1 ? 'it' : 'they'} would sit unused; no boat loses a
        round assignment.
      </span>
    </label>
  );
}
