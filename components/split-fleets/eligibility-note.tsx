'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import {
  splitFleetWords as words,
  type FleetMeta,
} from '@/components/split-fleet-standings';
import {
  roundsForStage,
  type SplitFleetData,
} from '@/lib/split-fleets';

/** Why some boats are absent from the repêchage dialogs, where they are:
 *  the medal races carry a score, so only the fleet the medal fleet is
 *  selected from can join it. */
export function EligibilityNote({ data, fleetMeta }: { data: SplitFleetData; fleetMeta: Map<string, FleetMeta> }) {
  const splitRound = roundsForStage(data.rounds, 'final')[0];
  if (!splitRound || data.config.medal?.carry === 'nothing') return null;
  const w = words(data.config);
  const top = fleetMeta.get(splitRound.fleetIds[0])?.label ?? '';
  return (
    <p className="text-xs text-muted-foreground" data-testid="sf-repechage-eligibility">
      Only {top} competitors are listed: the {w.medal.name} carry a score in, and a score from
      another fleet cannot be set against {top}&rsquo;s.
    </p>
  );
}
