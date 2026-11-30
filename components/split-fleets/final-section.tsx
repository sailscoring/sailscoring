'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import { useState } from 'react';
import Link from 'next/link';
import { Ban, Trash2 } from 'lucide-react';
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
  useAbandonSplitStart,
  useAddSplitStageRaces,
  useApplySplitOverride,
  useDeleteSplitRound,
} from '@/hooks/use-split-fleets';
import { useConfirm } from '@/components/confirm-dialog';
import {
  capitaliseStage,
  finishSheetsInUse,
  physicalRaceCompleted,
  stageRaceRefs,
  type FinishSheets,
  type SplitFleetData,
  type SplitRound,
  type SplitStandingRow,
} from '@/lib/split-fleets';
import { repechagePending } from '@/lib/split-fleets-page';
import { BoatsNotDrawn } from './boats-not-drawn';
import { CompanionWaitsNote } from './companion-waits-note';
import { MedalSelectDialog } from './medal-select-dialog';
import { PromoteForm } from './promote-form';
import { SheetLayoutChoice } from './sheet-layout-choice';

// ─── Stage 2: fleets locked (the "final"/Elimination series) ────────────────

export function FinalSection({
  seriesId,
  data,
  fleetMeta,
  round,
  medalRound,
  standings,
  canManage,
}: {
  seriesId: string;
  data: SplitFleetData;
  fleetMeta: Map<string, FleetMeta>;
  round: SplitRound;
  medalRound: SplitRound | null;
  standings: SplitStandingRow[];
  canManage: boolean;
}) {
  const confirm = useConfirm();
  const abandon = useAbandonSplitStart(seriesId);
  const addRaces = useAddSplitStageRaces(seriesId);
  const override = useApplySplitOverride(seriesId);
  const deleteRound = useDeleteSplitRound(seriesId);
  const [medalOpen, setMedalOpen] = useState(false);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [overrideWarning, setOverrideWarning] = useState<string | null>(null);
  const medalConfig = data.config.medal;
  const [sheets, setSheets] = useState<FinishSheets>(() => finishSheetsInUse(data));
  const perFleet = sheets === 'per-fleet';
  const w = words(data.config);

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Split committed{' '}
        {round.basis
          ? `from the ${w.qualifying.name} ranking after ${raceLabel(data, 'qualifying', round.basis.throughStageRace)}`
          : ''}
        . {capitaliseStage(w.final.fleetNoun)}s{' '}
        {perFleet
          ? 'start in sequence and each finishes onto a sheet of its own'
          : 'usually start in sequence and finish onto one combined sheet'}
        , but need not complete the same number of races — a fleet a race behind simply
        sails its own next number in the sequence.
        {medalRound
          ? ` The boats of the ${w.medal.fleetNoun} have left these fleets’ racing, so a race added now is for the rest — which is what sailing instructions mean by one more race for the boats who did not qualify.`
          : ''}
      </p>
      {canManage && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="xs"
            disabled={addRaces.isPending}
            onClick={() =>
              addRaces.mutate({
                roundId: round.id,
                // Every fleet's next race at once — each start at its own next
                // stage race number, so out-of-step fleets stay out of step.
                // One race carrying them all, or a race each, as chosen beside.
                starts: round.fleetIds.map((fid) => {
                  const ns = stageRaceRefs(data, 'final')
                    .filter((ref) => ref.fleetId === fid)
                    .map((ref) => ref.start.stageRaceNumber ?? 0);
                  return { fleetId: fid, stageRaceNumber: (ns.length ? Math.max(...ns) : 0) + 1 };
                }),
                finishSheets: sheets,
              })
            }
          >
            {/* Once the medal fleet is selected, the next race for everyone
                else is the one more race the sailing instructions give them. */}
            {medalRound ? 'Add companion race' : 'Add next race'}
          </Button>
          {repechagePending(data, medalRound) && <CompanionWaitsNote data={data} />}
          {!data.config.boatAssignments && <SheetLayoutChoice value={sheets} onChange={setSheets} />}
        </div>
      )}
      <BoatsNotDrawn data={data} round={round} />
      {round.fleetIds.map((fid) => {
        const refs = stageRaceRefs(data, 'final')
          .filter((ref) => ref.fleetId === fid)
          .sort((a, b) => (a.start.stageRaceNumber ?? 0) - (b.start.stageRaceNumber ?? 0));
        const meta = fleetMeta.get(fid) ?? { label: '?', color: '#888' };
        const nextN = refs.length
          ? Math.max(...refs.map((ref) => ref.start.stageRaceNumber ?? 0)) + 1
          : 1;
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
                <span key={ref.start.id} className="inline-flex items-center gap-0.5">
                  <Link
                    href={`/series/${seriesId}/races/${ref.race.id}`}
                    className="rounded-md border px-2 py-0.5 text-xs font-medium hover:bg-background/70"
                    style={{
                      borderColor: meta.color,
                      backgroundColor: done ? `${meta.color}33` : undefined,
                    }}
                  >
                    {raceLabel(data, 'final', ref.start.stageRaceNumber ?? 0)}{' '}
                    {done ? '✓' : '· enter finishes'}
                  </Link>
                  {canManage && !done && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Abandon ${meta.label}'s F${ref.start.stageRaceNumber}`}
                      title={`Abandon ${meta.label}'s F${ref.start.stageRaceNumber}`}
                      disabled={abandon.isPending}
                      onClick={async () => {
                        const ok = await confirm({
                          title: `Abandon ${meta.label}'s F${ref.start.stageRaceNumber}?`,
                          description: `This removes ${meta.label} from the start sequence and voids any of its rows on the sheet; the other fleets stand.`,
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
            {canManage && (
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
                Add {raceLabel(data, 'final', nextN)}
              </Button>
            )}
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-2">
        {canManage && medalConfig && !medalRound && (
          <Button variant="outline" onClick={() => setMedalOpen(true)}>
            Select {words(data.config).medal.fleetNoun}…
          </Button>
        )}
        {canManage && (
          <Button variant="ghost" size="sm" onClick={() => setPromoteOpen(true)}>
            Promote (redress)…
          </Button>
        )}
        {/* The way back from a wrong cut or an extended cutoff. Gated the way
            the server gates it: the split can only go while nothing later
            stands on it. */}
        {canManage && !medalRound && (
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive"
            disabled={deleteRound.isPending}
            onClick={async () => {
              const ok = await confirm({
                title: 'Delete the split?',
                description:
                  `The ${w.final.fleetNoun}s go, with their memberships, every ${w.final.raceNoun} — finishes included — and any hand promotions. ` +
                  `The series returns to the ${w.qualifying.name}. ` +
                  'Fleets dropped when the split was committed were deleted then and do not come back.',
                confirmLabel: 'Delete the split',
                destructive: true,
              });
              if (ok) deleteRound.mutate(round.id);
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete the split…
          </Button>
        )}
      </div>
      {overrideWarning && (
        <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          {overrideWarning}
        </p>
      )}
      {medalOpen && medalConfig && (
        <MedalSelectDialog
          seriesId={seriesId}
          data={data}
          fleetMeta={fleetMeta}
          round={round}
          standings={standings}
          onClose={() => setMedalOpen(false)}
        />
      )}
      {promoteOpen && (
        <Dialog open onOpenChange={(o) => !o && setPromoteOpen(false)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Promote a boat (redress)</DialogTitle>
              <DialogDescription>
                A redress decision may promote a boat to a higher fleet; nobody
                is demoted to make room, so fleets may end unequal. Clean before
                the first {w.final.raceNoun}; after that the boat&rsquo;s existing
                scores in the {w.final.name} need the protest committee&rsquo;s
                direction.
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
    </div>
  );
}
