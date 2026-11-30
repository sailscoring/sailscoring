'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import {
  type FinishSheets,
} from '@/lib/split-fleets';

/** Whether the race about to be added puts its fleets on one finish sheet or
 *  gives each its own. Starts as the championship's races so far have, so a
 *  RaceSense event sets it once. */
export function SheetLayoutChoice({
  value,
  onChange,
}: {
  value: FinishSheets;
  onChange: (v: FinishSheets) => void;
}) {
  return (
    <select
      aria-label="Finish sheets"
      className="rounded-md border bg-background px-2 py-1 text-xs"
      value={value}
      onChange={(e) => onChange(e.target.value as FinishSheets)}
    >
      <option value="combined">One finish sheet, all fleets on it</option>
      <option value="per-fleet">A sheet per fleet</option>
    </select>
  );
}
