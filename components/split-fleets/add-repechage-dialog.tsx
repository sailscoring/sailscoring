'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import { useMemo, useState } from 'react';
import {
  splitFleetRaceLabel as raceLabel,
  splitFleetWords as words,
  type FleetMeta,
} from '@/components/split-fleet-standings';
import {
  capitaliseStage,
  cutFromStandings,
  finishSheetsInUse,
  REPECHAGE_FLEET_COLORS,
  REPECHAGE_WORDS,
  repechageEligibleIds,
  type FinishSheets,
  type SplitFleetData,
} from '@/lib/split-fleets';
import { cutFromFleetLabel } from '@/lib/split-fleets-page';
import { CeremonyDialog, useCommit } from './ceremony-dialog';
import { CreateRacesChoice } from './create-races-choice';
import { EligibilityNote } from './eligibility-note';
import { SheetLayoutChoice } from './sheet-layout-choice';

export function AddRepechageDialog({
  seriesId,
  data,
  fleetMeta,
  onClose,
}: {
  seriesId: string;
  data: SplitFleetData;
  fleetMeta: Map<string, FleetMeta>;
  onClose: () => void;
}) {
  const { commit, run } = useCommit(seriesId, onClose);
  const [fleetCount, setFleetCount] = useState(1);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [createRaces, setCreateRaces] = useState(false);
  const [sheets, setSheets] = useState<FinishSheets>(() => finishSheetsInUse(data));
  const labels =
    fleetCount === 1
      ? [capitaliseStage(REPECHAGE_WORDS.name)]
      : Array.from({ length: fleetCount }, (_, i) => `Rep ${String.fromCharCode(65 + i)}`);
  const eligible = useMemo(() => repechageEligibleIds(data), [data]);
  const rows = useMemo(
    () => cutFromStandings(data).filter((r) => eligible.has(r.competitor.id)),
    [data, eligible],
  );
  const fromLabel = cutFromFleetLabel(data, fleetMeta);
  const showFrom = new Set(rows.map((r) => fromLabel(r.competitor))).size > 1;
  const count = Object.keys(picked).length;
  const assignments = Object.fromEntries(
    Object.entries(picked).map(([id, i]) => [id, Math.min(i, fleetCount - 1)]),
  );
  const emptyFleet = labels.findIndex((_, i) => !Object.values(assignments).includes(i));

  return (
    <CeremonyDialog
      title={`Add a ${REPECHAGE_WORDS.name}`}
      description={`Pick the competitors the sailing instructions name. The ${REPECHAGE_WORDS.name} is ranked on its own races alone — everyone starts on zero — and nothing it scores counts in the championship; its leaders are promoted into the ${words(data.config).medal.fleetNoun} afterwards.`}
      error={commit.isError ? String(commit.error) : null}
      pending={commit.isPending}
      commitLabel={`Add the ${REPECHAGE_WORDS.name} (${count} ${count === 1 ? 'competitor' : 'competitors'})`}
      blockedReason={
        count === 0
          ? 'Pick the competitors who sail it'
          : emptyFleet >= 0
            ? `${labels[emptyFleet]} has no competitors`
            : null
      }
      onClose={onClose}
      onCommit={() =>
        run({
          stage: 'repechage',
          fromStageRace: 1,
          method: 'manual',
          basis: null,
          fleets: labels.map((label, i) => ({ label, color: REPECHAGE_FLEET_COLORS[i] })),
          assignments,
          stageRaceNumbers: createRaces ? [1] : [],
          ...(fleetCount > 1 ? { finishSheets: sheets } : {}),
        })
      }
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor="sf-rep-fleets">Sailed in</label>
        <select
          id="sf-rep-fleets"
          className="rounded-md border bg-background px-2 py-1 text-sm"
          value={fleetCount}
          onChange={(e) => setFleetCount(Number(e.target.value))}
        >
          <option value={1}>one fleet</option>
          <option value={2}>two fleets</option>
          <option value={3}>three fleets</option>
        </select>
        {fleetCount > 1 && (
          <span className="text-xs text-muted-foreground">
            each ranked on its own; which of them fills a seat is yours to read from the
            sailing instructions
          </span>
        )}
      </div>
      {fleetCount > 1 && !data.config.boatAssignments && createRaces && (
        <SheetLayoutChoice value={sheets} onChange={setSheets} />
      )}
      <EligibilityNote data={data} fleetMeta={fleetMeta} />
      <CreateRacesChoice
        labels={[raceLabel(data, 'repechage', 1)]}
        checked={createRaces}
        onChange={setCreateRaces}
      />
      <table className="w-full text-sm" data-testid="sf-repechage-candidates">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1 pr-2 font-medium" />
            <th className="py-1 pr-2 font-medium">#</th>
            <th className="py-1 pr-2 font-medium">Sail</th>
            <th className="py-1 pr-2 font-medium">Name</th>
            {showFrom && <th className="py-1 pr-2 font-medium">From</th>}
            {fleetCount > 1 && <th className="py-1 font-medium">Fleet</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const id = r.competitor.id;
            const on = picked[id] !== undefined;
            return (
              <tr key={id}>
                <td className="py-1 pr-2">
                  <input
                    type="checkbox"
                    aria-label={`${r.competitor.sailNumber} sails the ${REPECHAGE_WORDS.name}`}
                    checked={on}
                    onChange={(e) =>
                      setPicked((p) => {
                        const { [id]: _drop, ...rest } = p;
                        return e.target.checked ? { ...rest, [id]: 0 } : rest;
                      })
                    }
                  />
                </td>
                <td className="py-1 pr-2 text-muted-foreground">{r.rank}</td>
                <td className="py-1 pr-2 whitespace-nowrap">{r.competitor.sailNumber}</td>
                <td className="py-1 pr-2">{r.competitor.names.join(' & ')}</td>
                {showFrom && (
                  <td className="py-1 pr-2 text-muted-foreground">{fromLabel(r.competitor)}</td>
                )}
                {fleetCount > 1 && (
                  <td className="py-1">
                    {on && (
                      <select
                        aria-label={`Fleet for ${r.competitor.sailNumber}`}
                        className="rounded border bg-background px-1 py-0.5 text-xs"
                        value={Math.min(picked[id], fleetCount - 1)}
                        onChange={(e) => setPicked((p) => ({ ...p, [id]: Number(e.target.value) }))}
                      >
                        {labels.map((l, i) => (
                          <option key={l} value={i}>
                            {l}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </CeremonyDialog>
  );
}
