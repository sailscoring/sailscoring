'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import {
  splitFleetRaceLabel as raceLabel,
} from '@/components/split-fleet-standings';
import {
  physicalRaceCompleted,
  stageRaceRefs,
  STORED_STAGES,
  type SplitFleetData,
} from '@/lib/split-fleets';

export function DayStrip({ data }: { data: SplitFleetData }) {
  // The races that exist, in event order; completed ones tick.
  const stageOrder = STORED_STAGES;
  const sorted = stageRaceRefs(data).sort(
    (a, b) =>
      stageOrder.indexOf(a.start.stage!) - stageOrder.indexOf(b.start.stage!) ||
      (a.start.stageRaceNumber ?? 0) - (b.start.stageRaceNumber ?? 0) ||
      a.fleetId.localeCompare(b.fleetId),
  );
  // One chip per logical race (stage+number), ticked when all its physical
  // races are complete.
  const chips: { key: string; label: string; state: 'done' | 'part' | 'todo' }[] = [];
  const seen = new Set<string>();
  for (const ref of sorted) {
    const key = `${ref.start.stage}:${ref.start.stageRaceNumber}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const group = sorted.filter((x) => `${x.start.stage}:${x.start.stageRaceNumber}` === key);
    const done = group.filter((x) => physicalRaceCompleted(x, data.competitors, data.finishes)).length;
    chips.push({
      key,
      label: raceLabel(data, ref.start.stage!, ref.start.stageRaceNumber!),
      state: done === group.length ? 'done' : done > 0 ? 'part' : 'todo',
    });
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="sf-day-strip">
      {chips.map((c) => (
        <span
          key={c.key}
          className={`rounded-md border px-2 py-0.5 text-xs font-medium ${
            c.state === 'done'
              ? 'border-green-600/40 bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-400'
              : c.state === 'part'
                ? 'border-amber-300 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                : 'text-muted-foreground'
          }`}
        >
          {c.label}
          {c.state === 'done' ? ' ✓' : c.state === 'part' ? ' ◐' : ''}
        </span>
      ))}
    </div>
  );
}
