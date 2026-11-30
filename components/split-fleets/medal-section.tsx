'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import { useState } from 'react';
import Link from 'next/link';
import { Trash2 } from 'lucide-react';
import {
  RoundFleetChip,
} from './boat-draw';
import {
  splitFleetRaceLabel as raceLabel,
  splitFleetWords as words,
  type FleetMeta,
} from '@/components/split-fleet-standings';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  useAddSplitStageRaces,
  useApplySplitOverride,
  useDeleteSplitRound,
} from '@/hooks/use-split-fleets';
import { useConfirm } from '@/components/confirm-dialog';
import {
  fleetMembers,
  physicalRaceCompleted,
  stageRaceRefs,
  type SplitFleetData,
  type SplitRound,
} from '@/lib/split-fleets';
import { BoatsNotDrawn } from './boats-not-drawn';
import { PromoteForm } from './promote-form';

// ─── Medal ──────────────────────────────────────────────────────────────────

export function MedalSection({
  seriesId,
  data,
  fleetMeta,
  round,
  canManage,
}: {
  seriesId: string;
  data: SplitFleetData;
  fleetMeta: Map<string, FleetMeta>;
  round: SplitRound;
  canManage: boolean;
}) {
  const confirm = useConfirm();
  const addRaces = useAddSplitStageRaces(seriesId);
  const deleteRound = useDeleteSplitRound(seriesId);
  const override = useApplySplitOverride(seriesId);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [overrideWarning, setOverrideWarning] = useState<string | null>(null);
  // A selected medal fleet keeps its stage: the server refuses to remove it.
  const medalConfig = data.config.medal!;
  const w = words(data.config);
  const medalFleetSize = round.fleetIds[0]
    ? fleetMembers(data.competitors, round.fleetIds[0]).length
    : 0;
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {words(data.config).title('medal')} score ×{medalConfig.multiplier} and cannot be
        discarded.{' '}
        {data.config.split.kind === 'none'
          ? `The boats who missed the cut are not scored for this race, and rank below these boats whatever the points say. If the sailing instructions give them one more race, add it from the ${words(data.config).qualifying.name} card as the companion race: it scores from ${medalConfig.size + 1}.`
          : `The boats who missed the cut sail on with their own fleet — add that race from the ${words(data.config).final.name} section. In the fleet they left it scores from ${medalConfig.size + 1} — first finisher ${medalConfig.size + 1}, second ${medalConfig.size + 2}, and so on — since that many boats are elsewhere; the other fleets score it from 1.`}
      </p>
      <BoatsNotDrawn data={data} round={round} />
      {round.fleetIds.map((fid, i) => {
        const refs = stageRaceRefs(data, 'medal')
          .filter((ref) => ref.fleetId === fid)
          .sort((a, b) => (a.start.stageRaceNumber ?? 0) - (b.start.stageRaceNumber ?? 0));
        const meta = fleetMeta.get(fid) ?? { label: '?', color: '#888' };
        const nextN = refs.length
          ? Math.max(...refs.map((ref) => ref.start.stageRaceNumber ?? 0)) + 1
          : 1;
        const isMedal = i === 0;
        // The medal fleet adds races as the sailing instructions say.
        const canAddMore = isMedal || refs.length < 1;
        return (
          <div key={fid} className="flex flex-wrap items-center gap-2">
            <span className="w-40">
              <RoundFleetChip
                seriesId={seriesId}
                data={data}
                round={round}
                fleetId={fid}
                meta={meta}
                canEdit={canManage}
              />
            </span>
            {refs.map((ref) => {
              const done = physicalRaceCompleted(ref, data.competitors, data.finishes);
              return (
                <Link
                  key={ref.start.id}
                  href={`/series/${seriesId}/races/${ref.race.id}`}
                  className="rounded-md border px-2 py-0.5 text-xs font-medium hover:bg-background/70"
                  style={{
                    borderColor: meta.color,
                    backgroundColor: done ? `${meta.color}33` : undefined,
                  }}
                >
                  {raceLabel(data, 'medal', ref.start.stageRaceNumber ?? 0)}{' '}
                  {isMedal ? `·×${medalConfig.multiplier}` : ''}{' '}
                  {done ? '✓' : '· enter finishes'}
                </Link>
              );
            })}
            {canManage && canAddMore && (
              <Button
                variant="outline"
                size="xs"
                disabled={addRaces.isPending}
                onClick={() =>
                  addRaces.mutate({
                    roundId: round.id,
                    stageRaceNumbers: [nextN],
                    fleetIds: [fid],
                  })
                }
              >
                Add {isMedal ? `race ${raceLabel(data, 'medal', nextN)}` : 'last race'}
              </Button>
            )}
          </div>
        );
      })}
      {/* A protest committee can direct that a boat be added to the deciding
          fleet as redress; she keeps the membership she is still ranked in. */}
      {canManage && (
        <Button variant="ghost" size="sm" onClick={() => setPromoteOpen(true)}>
          Promote (redress)…
        </Button>
      )}
      {overrideWarning && (
        <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          {overrideWarning}
        </p>
      )}
      {promoteOpen && (
        <Dialog open onOpenChange={(o) => !o && setPromoteOpen(false)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Promote a boat (redress)</DialogTitle>
              <DialogDescription>
                A redress decision may add a boat to the {w.medal.fleetNoun}; she
                keeps her place in the fleet she came from, and nobody is removed
                to make room. With {medalFleetSize + 1} boats, a {w.final.raceNoun}{' '}
                added afterwards for the fleet she left would score from{' '}
                {medalFleetSize + 2} — check that against the committee&rsquo;s
                decision where the sailing instructions fix that number instead.
              </DialogDescription>
            </DialogHeader>
            <PromoteForm
              data={data}
              fleetMeta={fleetMeta}
              round={round}
              pending={override.isPending}
              onSubmit={async (competitorId, toFleetId) => {
                const res = await override.mutateAsync({ roundId: round.id, competitorId, toFleetId });
                setOverrideWarning(res.warning);
                setPromoteOpen(false);
              }}
            />
          </DialogContent>
        </Dialog>
      )}
      {/* The way back from a wrong or overtaken selection — a jury extending
          the cutoff, a mis-set fleet size. */}
      {canManage && (
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive"
          disabled={deleteRound.isPending}
          onClick={async () => {
            const ok = await confirm({
              title: `Delete the ${w.medal.fleetNoun}?`,
              description:
                `The ${w.medal.fleetNoun} goes, with its memberships and every ${w.medal.raceNoun} created with it — finishes included. ` +
                `The ${w.series} standings stand as before the selection. ` +
                'Fleets dropped when it was committed were deleted then and do not come back.',
              confirmLabel: `Delete the ${w.medal.fleetNoun}`,
              destructive: true,
            });
            if (ok) deleteRound.mutate(round.id);
          }}
        >
          <Trash2 className="h-3.5 w-3.5" />
          Delete the {w.medal.fleetNoun}…
        </Button>
      )}
    </div>
  );
}
