'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import {
  splitFleetWords as words,
} from '@/components/split-fleet-standings';
import {
  stageRaceLabel,
  type QualifyingScoreMismatch,
  type SplitFleetConfig,
} from '@/lib/split-fleets';

/**
 * Boats holding more or fewer qualifying scores than the races that count.
 * Only a fleet assignment can do that, so the notice says which boats and
 * which races, and leaves the correction to the scorer.
 */
export function QualifyingScoreWarning({
  config,
  mismatches,
}: {
  config: SplitFleetConfig;
  mismatches: QualifyingScoreMismatch[];
}) {
  const w = words(config);
  const labels = (ns: number[]) => ns.map((n) => stageRaceLabel(config, 'qualifying', n)).join(', ');
  return (
    <div
      role="alert"
      data-testid="sf-score-mismatch"
      className="rounded-md border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <p>
        These boats don’t have exactly one score for every {w.qualifying.raceNoun} that counts.
        Every boat belongs to exactly one fleet of each round — one who missed a round’s races
        still belongs to a fleet, and is scored DNC in them — so correct the round’s
        assignment.
      </p>
      <ul className="mt-1 list-disc pl-5">
        {mismatches.map((m) => (
          <li key={m.competitor.id}>
            {m.competitor.sailNumber} {m.competitor.names.join(' & ')}
            {m.missing.length > 0 && <> — in no fleet for {labels(m.missing)}</>}
            {m.doubled.length > 0 && <> — in more than one fleet for {labels(m.doubled)}</>}
          </li>
        ))}
      </ul>
    </div>
  );
}
