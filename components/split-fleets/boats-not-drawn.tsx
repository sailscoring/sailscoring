'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import {
  boatsNotDrawn,
} from './boat-draw';
import {
  type SplitFleetData,
  type SplitRound,
} from '@/lib/split-fleets';

/** A round's boats still to be drawn, where the championship draws them:
 *  the draw for a stage often comes after its fleets are committed. */
export function BoatsNotDrawn({ data, round }: { data: SplitFleetData; round: SplitRound }) {
  if (!data.config.boatAssignments) return null;
  const n = boatsNotDrawn(data, round);
  if (n === 0) return null;
  return (
    <span className="text-xs text-amber-700 dark:text-amber-400">
      {n} {n === 1 ? 'boat' : 'boats'} not yet drawn — open a fleet to enter them
    </span>
  );
}
