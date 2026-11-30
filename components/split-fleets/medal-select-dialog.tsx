'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import { useMemo, useState } from 'react';
import {
  boatClashes,
  useBoatDraw,
} from './boat-draw';
import {
  splitFleetRaceLabel as raceLabel,
  splitFleetWords as words,
  type FleetMeta,
} from '@/components/split-fleet-standings';
import {
  capitaliseStage,
  directSeatsPerFleet,
  MEDAL_FLEET_COLORS,
  ranksEachFleet,
  roundsForStage,
  type SplitFleetData,
  type SplitRound,
  type SplitStandingRow,
} from '@/lib/split-fleets';
import { allSyntheticNames, deletableLeftoverFleets } from '@/lib/split-fleets-page';
import { AssignmentPreviewTable } from './assignment-preview-table';
import { CeremonyDialog, useCommit } from './ceremony-dialog';
import { CreateRacesChoice } from './create-races-choice';
import { DeleteLeftoverFleetsChoice } from './delete-leftover-fleets-choice';

export function MedalSelectDialog({
  seriesId,
  data,
  fleetMeta,
  round,
  standings,
  onClose,
}: {
  seriesId: string;
  data: SplitFleetData;
  fleetMeta: Map<string, FleetMeta>;
  /** The split round the cut comes off, or null where the championship never
   *  splits and the cut comes off the whole fleet. */
  round: SplitRound | null;
  standings: SplitStandingRow[];
  onClose: () => void;
}) {
  const { commit, run } = useCommit(seriesId, onClose);
  const medalConfig = data.config.medal!;
  const w = words(data.config);
  const [size, setSize] = useState(medalConfig.size);
  const [createRaces, setCreateRaces] = useState(false);
  const leftovers = useMemo(() => deletableLeftoverFleets(data), [data]);
  const [dropLeftovers, setDropLeftovers] = useState(() => allSyntheticNames(leftovers));
  const goldId = round?.fleetIds[0] ?? null;
  // With a split, the cut comes off the top fleet; without one there is only
  // the fleet, so it comes off the standings as they stand.
  const goldRows = goldId ? standings.filter((r) => r.finalFleetId === goldId) : standings;
  // Where each fleet is ranked on its own, the cut comes off every fleet:
  // the top so many of each.
  const perFleet = ranksEachFleet(data.config);
  const [each, setEach] = useState(() => directSeatsPerFleet(data.config));
  const fleetOrder = roundsForStage(data.rounds, 'qualifying').at(-1)?.fleetIds ?? [];
  const byFleet = fleetOrder.map((fid) => standings.filter((r) => r.rankedInFleetId === fid));
  const medalists = perFleet ? byFleet.flatMap((rows) => rows.slice(0, each)) : goldRows.slice(0, size);
  // A tie A8 cannot break across a fleet's cut: the ranking does not decide
  // who goes through, and the scorer has to.
  const tiedAtCut = perFleet
    ? fleetOrder.filter((_, i) => {
        const rows = byFleet[i];
        return rows.length > each && rows[each - 1]?.rank === rows[each]?.rank;
      })
    : [];
  const goldLabel = (goldId && fleetMeta.get(goldId)?.label) || 'Gold';

  // The ceremony deals one fleet and one only. Selecting the medal boats
  // does not move anyone else: where the opening series is divided, the
  // boats who miss the cut stay in the fleet they are in and sail its
  // remaining race there; where it is not, they have finished racing.
  const stops = data.config.split.kind === 'none';
  const medalAssignments = useMemo(() => {
    const assignments: Record<string, number> = {};
    for (const r of medalists) assignments[r.competitor.id] = 0;
    return assignments;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [standings, size, goldId, each, perFleet]);
  const medalRows = medalists.map((r) => ({
    id: r.competitor.id,
    sail: r.competitor.sailNumber,
    name: r.competitor.names.join(' & '),
    ...(perFleet
      ? { rank: r.rank, from: fleetMeta.get(r.rankedInFleetId ?? '')?.label ?? '' }
      : {}),
    to: capitaliseStage(w.medal.name),
  }));
  const drawBoats = data.config.boatAssignments === true;
  const draw = useBoatDraw(medalRows.map((r) => r.id));
  const clashes = boatClashes(medalRows, draw.values);

  return (
    <CeremonyDialog
      title={`Select the ${w.medal.fleetNoun}`}
      description={`The top boats of the ${w.series} sail the ${w.medal.name} (points ×${medalConfig.multiplier}, never discardable); ${
        stops
          ? perFleet
            ? `everyone else has no score for it, and in any one more race of the ${w.qualifying.name} they sail, each fleet scores from just below the boats who left it`
            : `everyone else has no score for it, and any one more race of the ${w.qualifying.name} they sail scores from ${size + 1}`
          : `everyone else stays in their fleet and sails its remaining races, ${goldLabel}'s scored from ${size + 1}`
      }. Based on the ranking as it stands — the SIs fix a cutoff time the jury may extend.`}
      error={commit.isError ? String(commit.error) : null}
      pending={commit.isPending}
      commitLabel={
        perFleet
          ? `Commit ${w.medal.fleetNoun} (top ${each} of each fleet)`
          : `Commit ${w.medal.fleetNoun} (top ${size})`
      }
      blockedReason={drawBoats ? clashes.message : null}
      onClose={onClose}
      onCommit={() =>
        run({
          stage: 'medal',
          fromStageRace: 1,
          method: 'medal-select',
          basis: { throughStageRace: 0 },
          fleets: [{ label: capitaliseStage(w.medal.name), color: MEDAL_FLEET_COLORS[0] }],
          assignments: medalAssignments,
          stageRaceNumbers: createRaces ? [1] : [],
          deleteFleetIds: dropLeftovers ? leftovers.map((f) => f.id) : [],
          ...(drawBoats ? { boats: draw.payload(medalAssignments) } : {}),
        })
      }
    >
      <DeleteLeftoverFleetsChoice
        fleets={leftovers}
        checked={dropLeftovers}
        onChange={setDropLeftovers}
      />
      <CreateRacesChoice
        labels={[raceLabel(data, 'medal', 1)]}
        checked={createRaces}
        onChange={setCreateRaces}
      />
      {perFleet ? (
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm">
            <label htmlFor="sf-medal-each">Take the top</label>
            <input
              id="sf-medal-each"
              type="number"
              min={1}
              className="w-16 rounded-md border bg-background px-2 py-1 text-sm"
              value={each}
              onChange={(e) => setEach(Math.max(1, Number(e.target.value)))}
            />
            <span>of each fleet</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Each fleet is ranked on its own, so each fleet&rsquo;s leaders go through. Any
            more are promoted afterwards, from a repêchage or the ranking they were cut from.
          </p>
          {tiedAtCut.length > 0 && (
            <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200" data-testid="sf-medal-cut-tie">
              {tiedAtCut.map((fid) => fleetMeta.get(fid)?.label).join(' and ')}: the boats either side
              of the cut are tied, and rule A8 cannot separate them. The ranking does not decide this
              seat.
            </p>
          )}
        </div>
      ) : (
      <div className="flex items-center gap-2">
        <label className="text-sm" htmlFor="sf-medal-size">
          {capitaliseStage(w.medal.fleetNoun)} size
        </label>
        <input
          id="sf-medal-size"
          type="number"
          min={2}
          max={goldRows.length}
          className="w-20 rounded-md border bg-background px-2 py-1 text-sm"
          value={size}
          onChange={(e) => setSize(Number(e.target.value))}
        />
        <span className="text-xs text-muted-foreground">SIs usually say ten; juries vary it</span>
      </div>
      )}
      <AssignmentPreviewTable
        rows={medalRows}
        boats={drawBoats ? draw.column(clashes.duplicateIds) : undefined}
      />
    </CeremonyDialog>
  );
}
