'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  RoundFleetChip,
} from './boat-draw';
import { PlaceEntryControls } from './place-entry';
import {
  splitFleetRaceLabel as raceLabel,
  splitFleetWords as words,
  type FleetMeta,
} from '@/components/split-fleet-standings';
import { Button } from '@/components/ui/button';
import {
  useAddSplitStageRaces,
  useCommitSplitRound,
  useDeleteSplitRound,
} from '@/hooks/use-split-fleets';
import { useConfirm } from '@/components/confirm-dialog';
import {
  finishSheetsInUse,
  logicalRaces,
  roundsForStage,
  type FinishSheets,
  type SplitFleetData,
  type SplitRound,
} from '@/lib/split-fleets';
import { repechagePending } from '@/lib/split-fleets-page';
import { BoatsNotDrawn } from './boats-not-drawn';
import { CompanionWaitsNote } from './companion-waits-note';
import { LogicalRaceRow } from './logical-race-row';
import { ReassignDialog } from './reassign-dialog';
import { SeedRoundDialog } from './seed-round-dialog';
import { SheetLayoutChoice } from './sheet-layout-choice';
import { SplitDialog } from './split-dialog';

// ─── Qualifying ─────────────────────────────────────────────────────────────

export function QualifyingSection({
  seriesId,
  data,
  fleetMeta,
  rounds,
  split,
  medalSelected,
  canManage,
}: {
  seriesId: string;
  data: SplitFleetData;
  fleetMeta: Map<string, FleetMeta>;
  rounds: SplitRound[];
  split: boolean;
  /** The medal fleet is selected: in a championship that never divides, the
   *  next race of the opening series is the one more race the boats who
   *  missed the cut sail. */
  medalSelected: boolean;
  canManage: boolean;
}) {
  const unbanded = data.config.split.kind === 'none';
  const [dialog, setDialog] = useState<'seed' | 'reassign' | 'split' | null>(null);
  const confirm = useConfirm();
  const deleteRound = useDeleteSplitRound(seriesId);
  const addRaces = useAddSplitStageRaces(seriesId);
  const firstRace = useCommitSplitRound(seriesId);
  const [sheets, setSheets] = useState<FinishSheets>(() => finishSheetsInUse(data));
  const lrs = logicalRaces(data, 'qualifying');
  const currentRound = rounds[rounds.length - 1] ?? null;
  const qFleets = data.config.qualifyingFleets;
  const nextStageRace = lrs.length ? Math.max(...lrs.map((l) => l.stageRaceNumber)) + 1 : 1;
  const validCount = lrs.filter((l) => l.valid).length;

  return (
    <div className="space-y-4">
      {rounds.map((round, i) => {
        const covered = lrs.filter(
          (lr) =>
            lr.round?.id === round.id ||
            // logical races covered by this round (not superseded)
            (lr.stageRaceNumber >= round.fromStageRace &&
              (i === rounds.length - 1 || lr.stageRaceNumber < rounds[i + 1].fromStageRace)),
        );
        const isLatest = i === rounds.length - 1;
        return (
          <div key={round.id} className="space-y-2 rounded-lg border bg-muted/30 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                Round {i + 1} · {raceLabel(data, 'qualifying', round.fromStageRace)}
                {' onward'}
              </h3>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  {round.method === 'seeded'
                    ? 'Initial assignment'
                    : round.method === 'manual' && !round.basis
                      ? 'Initial assignment · from the entry list'
                      : round.basis
                        ? `From ranking after ${raceLabel(data, 'qualifying', round.basis.throughStageRace)} · captured ${new Date(round.basis.capturedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                        : 'Manual'}
                </span>
                {round.publishedAt && (
                  <span
                    className="inline-flex items-center rounded-full border border-green-600/40 bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700 dark:border-green-500/40 dark:bg-green-950/40 dark:text-green-400"
                    title={`Assignment list published ${new Date(round.publishedAt).toLocaleDateString()}`}
                  >
                    Published
                  </span>
                )}
                {canManage && isLatest && !split && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Delete round"
                    disabled={deleteRound.isPending}
                    onClick={async () => {
                      const ok = await confirm({
                        title: 'Delete this round?',
                        description:
                          'Everything it created goes with it — its fleets, races, and finishes.',
                        confirmLabel: 'Delete round',
                        destructive: true,
                      });
                      if (ok) deleteRound.mutate(round.id);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {round.fleetIds.map((fid) => (
                <RoundFleetChip
                  key={fid}
                  seriesId={seriesId}
                  data={data}
                  round={round}
                  fleetId={fid}
                  meta={fleetMeta.get(fid) ?? { label: '?', color: '#888' }}
                  canEdit={canManage}
                />
              ))}
              <BoatsNotDrawn data={data} round={round} />
              {canManage && !split && (
                <PlaceEntryControls
                  seriesId={seriesId}
                  data={data}
                  round={round}
                  fleetMeta={fleetMeta}
                  latest={isLatest}
                />
              )}
            </div>
            <div className="space-y-1.5">
              {covered.map((lr) => (
                <LogicalRaceRow
                  key={lr.stageRaceNumber}
                  seriesId={seriesId}
                  data={data}
                  fleetMeta={fleetMeta}
                  round={round}
                  stage="qualifying"
                  stageRaceNumber={lr.stageRaceNumber}
                  canManage={canManage && !split}
                />
              ))}
            </div>
          </div>
        );
      })}

      {canManage && !split && (
        <div className="flex flex-wrap items-center gap-2">
          {rounds.length === 0 && qFleets.length === 1 ? (
            // One fleet is everyone: there is nothing to deal, so the first
            // race creates the round as it creates the race.
            <Button
              disabled={firstRace.isPending || data.competitors.length === 0}
              onClick={() =>
                firstRace.mutate({
                  stage: 'qualifying',
                  fromStageRace: 1,
                  method: 'seeded',
                  basis: null,
                  fleets: qFleets,
                  assignments: Object.fromEntries(data.competitors.map((c) => [c.id, 0])),
                  stageRaceNumbers: [1],
                })
              }
            >
              Add race {raceLabel(data, 'qualifying', 1)}
            </Button>
          ) : rounds.length === 0 ? (
            <Button onClick={() => setDialog('seed')}>
              Assign {words(data.config).qualifying.fleetNoun}s
            </Button>
          ) : (
            <>
              {/* Both of these deal fleets. With one fleet there is nothing to
                  re-deal and nothing to deal into, so the stage offers only
                  its next race. */}
              {!unbanded && (
                <Button variant="outline" onClick={() => setDialog('reassign')}>
                  Assign Round {rounds.length + 1}
                </Button>
              )}
              <Button
                variant="outline"
                disabled={addRaces.isPending}
                onClick={() =>
                  currentRound &&
                  addRaces.mutate({
                    roundId: currentRound.id,
                    stageRaceNumbers: [nextStageRace],
                    ...(currentRound.fleetIds.length > 1 ? { finishSheets: sheets } : {}),
                  })
                }
              >
                {medalSelected
                  ? `Add companion race ${raceLabel(data, 'qualifying', nextStageRace)}`
                  : `Add race ${raceLabel(data, 'qualifying', nextStageRace)}`}
              </Button>
              {medalSelected &&
                repechagePending(data, roundsForStage(data.rounds, 'medal')[0] ?? null) && (
                  <CompanionWaitsNote data={data} />
                )}
              {/* Fleets sharing drawn boats always race apart. */}
              {currentRound && currentRound.fleetIds.length > 1 && !data.config.boatAssignments && (
                <SheetLayoutChoice value={sheets} onChange={setSheets} />
              )}
              {!unbanded && !medalSelected && (
                <Button onClick={() => setDialog('split')} disabled={validCount === 0}>
                  End the {words(data.config).qualifying.name} → split fleets
                </Button>
              )}
              <span className="text-xs text-muted-foreground">
                {validCount} of {lrs.length} {words(data.config).qualifying.raceNoun}s count
                {data.config.discardThresholds[0]
                  ? ` · SIs typically require ≥${data.config.discardThresholds[0].minRaces}`
                  : ''}
              </span>
            </>
          )}
        </div>
      )}

      {firstRace.isError && <p className="text-sm text-destructive">{String(firstRace.error)}</p>}
      {dialog === 'seed' && (
        <SeedRoundDialog seriesId={seriesId} data={data} onClose={() => setDialog(null)} />
      )}
      {dialog === 'reassign' && currentRound && (
        <ReassignDialog
          seriesId={seriesId}
          data={data}
          fleetMeta={fleetMeta}
          roundNumber={rounds.length + 1}
          fromStageRace={nextStageRace}
          throughStageRace={validCount}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'split' && (
        <SplitDialog
          seriesId={seriesId}
          data={data}
          throughStageRace={validCount}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
