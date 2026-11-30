'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import {
  splitFleetWords as words,
} from '@/components/split-fleet-standings';
import {
  REPECHAGE_WORDS,
  type SplitFleetData,
} from '@/lib/split-fleets';

export function CompanionWaitsNote({ data }: { data: SplitFleetData }) {
  return (
    <span className="text-xs text-amber-700 dark:text-amber-400">
      Promote from the {REPECHAGE_WORDS.name} first: this race scores from the{' '}
      {words(data.config).medal.fleetNoun}&rsquo;s size.
    </span>
  );
}
