'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import Link from 'next/link';
import { Ban } from 'lucide-react';
import {
  splitFleetRaceLabel as raceLabel,
  type FleetMeta,
} from '@/components/split-fleet-standings';
import { Button } from '@/components/ui/button';
import {
  useAbandonSplitStart,
  useAddSplitStageRaces,
} from '@/hooks/use-split-fleets';
import { useConfirm } from '@/components/confirm-dialog';
import {
  physicalRaceCompleted,
  stageRaceRefs,
  type StoredStage,
  type SplitFleetData,
  type SplitRound,
} from '@/lib/split-fleets';

export function LogicalRaceRow({
  seriesId,
  data,
  fleetMeta,
  round,
  stage,
  stageRaceNumber,
  canManage,
}: {
  seriesId: string;
  data: SplitFleetData;
  fleetMeta: Map<string, FleetMeta>;
  round: SplitRound;
  stage: StoredStage;
  stageRaceNumber: number;
  canManage: boolean;
}) {
  const confirm = useConfirm();
  const abandon = useAbandonSplitStart(seriesId);
  const addRaces = useAddSplitStageRaces(seriesId);
  const refs = new Map(
    stageRaceRefs(data, stage)
      .filter((ref) => ref.start.stageRaceNumber === stageRaceNumber)
      .map((ref) => [ref.fleetId, ref]),
  );
  const missing = round.fleetIds.filter((fid) => {
    const ref = refs.get(fid);
    return !ref || !physicalRaceCompleted(ref, data.competitors, data.finishes);
  });
  const valid = missing.length === 0;
  return (
    <div
      className="flex flex-wrap items-center gap-2 text-sm"
      data-testid={`logical-race-${stage}-${stageRaceNumber}`}
    >
      {/* Wide enough for the longest label a notice board writes ("QE10"),
          so the fleet chips beside it stay in a column. */}
      <span className="w-12 font-medium">{raceLabel(data, stage, stageRaceNumber)}</span>
      {round.fleetIds.map((fid) => {
        const ref = refs.get(fid);
        const meta = fleetMeta.get(fid) ?? { label: '?', color: '#888' };
        if (!ref) {
          // Abandoned (or never created): offer the catch-up race — its own
          // one-start sequence, usually sailed first the next day.
          return (
            <span key={fid} className="inline-flex items-center gap-1">
              <span className="rounded-md border border-dashed px-2 py-0.5 text-xs text-muted-foreground">
                {meta.label} — no race
              </span>
              {canManage && (
                <Button
                  variant="outline"
                  size="xs"
                  disabled={addRaces.isPending}
                  onClick={() =>
                    addRaces.mutate({
                      roundId: round.id,
                      stageRaceNumbers: [stageRaceNumber],
                      fleetIds: [fid],
                    })
                  }
                >
                  Add catch-up race
                </Button>
              )}
            </span>
          );
        }
        const done = physicalRaceCompleted(ref, data.competitors, data.finishes);
        return (
          <span key={fid} className="inline-flex items-center gap-0.5">
            <Link
              href={`/series/${seriesId}/races/${ref.race.id}`}
              className="rounded-md border px-2 py-0.5 text-xs font-medium hover:bg-background/70"
              style={{
                borderColor: meta.color,
                backgroundColor: done ? `${meta.color}33` : undefined,
              }}
            >
              {meta.label} {done ? '✓' : '· enter finishes'}
            </Link>
            {canManage && !done && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Abandon ${meta.label}'s race`}
                title={`Abandon ${meta.label}'s race`}
                disabled={abandon.isPending}
                onClick={async () => {
                  const ok = await confirm({
                    title: `Abandon ${meta.label}'s ${raceLabel(data, stage, stageRaceNumber)}?`,
                    description: `This removes ${meta.label} from the start sequence and voids any of its rows on the sheet; the other fleets stand. Re-race it with “Add catch-up race”.`,
                    confirmLabel: 'Abandon',
                    destructive: true,
                  });
                  if (ok) abandon.mutate({ raceId: ref.race.id, fleetId: fid });
                }}
              >
                <Ban className="h-3 w-3" />
              </Button>
            )}
          </span>
        );
      })}
      {stage === 'qualifying' && (
        <span className={`text-xs ${valid ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground'}`}>
          {valid ? 'counts' : 'does not count yet'}
        </span>
      )}
    </div>
  );
}
