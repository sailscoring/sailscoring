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
import {
  splitFleetRaceLabel as raceLabel,
  splitFleetWords as words,
  type FleetMeta,
} from '@/components/split-fleet-standings';
import { Button } from '@/components/ui/button';
import {
  useAddSplitStageRaces,
  useApplySplitOverride,
  useDeleteSplitRound,
  useWithdrawPromotion,
} from '@/hooks/use-split-fleets';
import { useConfirm } from '@/components/confirm-dialog';
import {
  capitaliseStage,
  cutFromStandings,
  finishSheetsInUse,
  fleetMembers,
  logicalRaces,
  medalSeatsOpen,
  REPECHAGE_WORDS,
  repechageEligibleIds,
  repechageRound,
  type FinishSheets,
  type SplitFleetData,
  type SplitRound,
} from '@/lib/split-fleets';
import { cutFromName } from '@/lib/split-fleets-page';
import { AddRepechageDialog } from './add-repechage-dialog';
import { LogicalRaceRow } from './logical-race-row';
import { PromoteDialog } from './promote-dialog';
import { SheetLayoutChoice } from './sheet-layout-choice';

/**
 * The repêchage: a short series for boats who missed the medal cut, sat at
 * the foot of the card they were cut from. Its boats are picked by hand, it
 * is ranked on its own races, and it fills the medal fleet's last seats only
 * by promotion. Promoting from the cut ranking — the fallback where there is
 * no time to sail it — lives here too.
 */
export function RepechageSection({
  seriesId,
  data,
  fleetMeta,
  medalRound,
  canManage,
}: {
  seriesId: string;
  data: SplitFleetData;
  fleetMeta: Map<string, FleetMeta>;
  medalRound: SplitRound;
  canManage: boolean;
}) {
  const w = words(data.config);
  const confirm = useConfirm();
  const deleteRound = useDeleteSplitRound(seriesId);
  const addRaces = useAddSplitStageRaces(seriesId);
  const withdraw = useWithdrawPromotion(seriesId);
  const override = useApplySplitOverride(seriesId);
  const [dialog, setDialog] = useState<'add' | 'promote' | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [sheets, setSheets] = useState<FinishSheets>(() => finishSheetsInUse(data));
  const [addBoat, setAddBoat] = useState('');
  const round = repechageRound(data);
  const seatsOpen = medalSeatsOpen(data);
  const byId = new Map(data.competitors.map((c) => [c.id, c]));
  const promoted = Object.entries(medalRound.overrideReasons ?? {}).filter(
    ([id, reason]) => (reason === 'repechage' || reason === 'cut-ranking') && byId.has(id),
  );
  const promotedFromIt = promoted.some(([, reason]) => reason === 'repechage');
  const lrs = round ? logicalRaces(data, 'repechage') : [];
  const nextN = lrs.length ? Math.max(...lrs.map((l) => l.stageRaceNumber)) + 1 : 1;
  const membershipOpen = !!round && canManage && !promotedFromIt;
  const eligible = repechageEligibleIds(data);
  const addable = round
    ? cutFromStandings(data).filter(
        (r) => eligible.has(r.competitor.id) && !round.fleetIds.some((fid) => r.competitor.fleetIds.includes(fid)),
      )
    : [];

  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-4" data-testid="sf-repechage">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{capitaliseStage(REPECHAGE_WORDS.name)}</h3>
        <span className="text-xs text-muted-foreground" data-testid="sf-seats-open">
          {seatsOpen === null
            ? `Promote as many competitors as the sailing instructions say`
            : `${seatsOpen === 1 ? '1 seat' : `${seatsOpen} seats`} open in the ${w.medal.fleetNoun}`}
        </span>
      </div>
      {!round ? (
        <p className="text-xs text-muted-foreground">
          Boats who missed the cut can sail a {REPECHAGE_WORDS.name} of their own, ranked on
          its races alone; its leaders are then promoted into the {w.medal.fleetNoun}. Where
          there is no time to sail one, promote from the {cutFromName(data)} ranking instead.
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            Ranked on its own races alone, every competitor starting on zero, nothing excluded.
            Nothing it scores counts in the championship.
          </p>
          <div className="space-y-1.5">
            {round.fleetIds.map((fid) => {
              const meta = fleetMeta.get(fid) ?? { label: '?', color: '#888' };
              return (
                <div key={fid} className="flex flex-wrap items-center gap-1.5">
                  <RoundFleetChip
                    seriesId={seriesId}
                    data={data}
                    round={round}
                    fleetId={fid}
                    meta={meta}
                    canEdit={canManage}
                  />
                  {fleetMembers(data.competitors, fid).map((c) => (
                    <span
                      key={c.id}
                      className="inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-xs"
                    >
                      {c.sailNumber}
                      {membershipOpen && (
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-destructive"
                          aria-label={`Take ${c.sailNumber} out of the ${REPECHAGE_WORDS.name}`}
                          disabled={override.isPending}
                          onClick={() =>
                            override.mutate({ roundId: round.id, competitorId: c.id, toFleetId: null })
                          }
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              );
            })}
            {membershipOpen && addable.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={`Add a competitor to the ${REPECHAGE_WORDS.name}`}
                  className="rounded-md border bg-background px-2 py-1 text-xs"
                  value={addBoat}
                  onChange={(e) => setAddBoat(e.target.value)}
                >
                  <option value="">Add a competitor…</option>
                  {addable.map((r) => (
                    <option key={r.competitor.id} value={r.competitor.id}>
                      {r.rank}. {r.competitor.sailNumber} {r.competitor.names.join(' & ')}
                    </option>
                  ))}
                </select>
                {round.fleetIds.map((fid) => (
                  <Button
                    key={fid}
                    variant="outline"
                    size="xs"
                    disabled={!addBoat || override.isPending}
                    onClick={() => {
                      override.mutate({ roundId: round.id, competitorId: addBoat, toFleetId: fid });
                      setAddBoat('');
                    }}
                  >
                    {round.fleetIds.length > 1 ? `Add to ${fleetMeta.get(fid)?.label ?? '?'}` : 'Add'}
                  </Button>
                ))}
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            {lrs.map((lr) => (
              <LogicalRaceRow
                key={lr.stageRaceNumber}
                seriesId={seriesId}
                data={data}
                fleetMeta={fleetMeta}
                round={round}
                stage="repechage"
                stageRaceNumber={lr.stageRaceNumber}
                canManage={canManage}
              />
            ))}
          </div>
        </>
      )}
      {canManage && (
        <div className="flex flex-wrap items-center gap-2">
          {!round ? (
            <Button variant="outline" onClick={() => setDialog('add')}>
              Add a {REPECHAGE_WORDS.name}…
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                disabled={addRaces.isPending}
                onClick={() =>
                  addRaces.mutate({
                    roundId: round.id,
                    stageRaceNumbers: [nextN],
                    ...(round.fleetIds.length > 1 ? { finishSheets: sheets } : {}),
                  })
                }
              >
                Add {raceLabel(data, 'repechage', nextN)}
              </Button>
              {round.fleetIds.length > 1 && !data.config.boatAssignments && (
                <SheetLayoutChoice value={sheets} onChange={setSheets} />
              )}
            </>
          )}
          <Button wrap onClick={() => setDialog('promote')} data-testid="sf-promote-open">
            {round ? `Promote from the ${REPECHAGE_WORDS.name}…` : `Promote from the ${cutFromName(data)} ranking…`}
          </Button>
          {round && !promotedFromIt && (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              disabled={deleteRound.isPending}
              onClick={async () => {
                const ok = await confirm({
                  title: `Delete the ${REPECHAGE_WORDS.name}?`,
                  description: `Its fleets go, with their memberships and every ${REPECHAGE_WORDS.raceNoun} — finishes included. Nothing in the championship changes.`,
                  confirmLabel: `Delete the ${REPECHAGE_WORDS.name}`,
                  destructive: true,
                });
                if (ok) deleteRound.mutate(round.id);
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete the {REPECHAGE_WORDS.name}…
            </Button>
          )}
        </div>
      )}
      {promoted.length > 0 && (
        <div className="space-y-1" data-testid="sf-promoted">
          <p className="text-xs font-medium">Promoted into the {w.medal.fleetNoun}</p>
          {promoted.map(([id, reason]) => {
            const c = byId.get(id)!;
            return (
              <div key={id} className="flex flex-wrap items-center gap-2 text-xs">
                <span>
                  {c.sailNumber} {c.names.join(' & ')}
                </span>
                <span className="text-muted-foreground">
                  {reason === 'repechage'
                    ? `from the ${REPECHAGE_WORDS.name}`
                    : `from the ${cutFromName(data)} ranking`}
                </span>
                {canManage && (
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={withdraw.isPending}
                    onClick={async () => {
                      const ok = await confirm({
                        title: `Withdraw ${c.sailNumber}’s promotion?`,
                        description: `She leaves the ${w.medal.fleetNoun}, and her seat is open again.`,
                        confirmLabel: 'Withdraw',
                        destructive: true,
                      });
                      if (!ok) return;
                      const res = await withdraw.mutateAsync(id);
                      setWarning(res.warning);
                    }}
                  >
                    Withdraw
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {warning && (
        <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          {warning}
        </p>
      )}
      {dialog === 'add' && (
        <AddRepechageDialog
          seriesId={seriesId}
          data={data}
          fleetMeta={fleetMeta}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'promote' && (
        <PromoteDialog
          seriesId={seriesId}
          data={data}
          fleetMeta={fleetMeta}
          onClose={(w2) => {
            setDialog(null);
            if (w2 !== undefined) setWarning(w2);
          }}
        />
      )}
    </div>
  );
}
