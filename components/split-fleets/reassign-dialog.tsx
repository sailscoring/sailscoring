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
  type FleetMeta,
} from '@/components/split-fleet-standings';
import {
  assignByRankPattern,
  splitFleetStandings,
  type SplitFleetData,
} from '@/lib/split-fleets';
import { allSyntheticNames, deletableLeftoverFleets } from '@/lib/split-fleets-page';
import { AssignmentPreviewTable } from './assignment-preview-table';
import { CeremonyDialog, useCommit } from './ceremony-dialog';
import { CreateRacesChoice } from './create-races-choice';
import { DeleteLeftoverFleetsChoice } from './delete-leftover-fleets-choice';

export function ReassignDialog({
  seriesId,
  data,
  fleetMeta,
  roundNumber,
  fromStageRace,
  throughStageRace,
  onClose,
}: {
  seriesId: string;
  data: SplitFleetData;
  fleetMeta: Map<string, FleetMeta>;
  roundNumber: number;
  fromStageRace: number;
  throughStageRace: number;
  onClose: () => void;
}) {
  const { commit, run } = useCommit(seriesId, onClose);
  const [moves, setMoves] = useState<Record<string, number>>({});
  const [createRaces, setCreateRaces] = useState(false);
  const qFleets = data.config.qualifyingFleets;
  const leftovers = useMemo(() => deletableLeftoverFleets(data), [data]);
  const [dropLeftovers, setDropLeftovers] = useState(() => allSyntheticNames(leftovers));
  const preview = useMemo(() => {
    const rows = splitFleetStandings(data);
    const ordered = rows.map((r) => r.competitor.id);
    const byFleet = assignByRankPattern(ordered, qFleets.length);
    const dealt: Record<string, number> = {};
    byFleet.forEach((ids, i) => ids.forEach((cid) => (dealt[cid] = i)));
    // A shared rank the pattern splits across fleets: the boats' order within
    // the tie — not the ranking — decided who got which, and the scorer must
    // see that before committing.
    const tieWarnings: string[] = [];
    for (let i = 0; i < rows.length; ) {
      let j = i + 1;
      while (j < rows.length && rows[j].rank === rows[i].rank) j++;
      const group = rows.slice(i, j);
      const fleets = [...new Set(group.map((r) => qFleets[dealt[r.competitor.id]].label))];
      if (group.length > 1 && fleets.length > 1) {
        tieWarnings.push(
          `${group.map((r) => r.competitor.sailNumber).join(', ')} share rank ${rows[i].rank} and RRS A8 cannot separate them — entry order decides who is dealt ${fleets.join('/')}, not the ranking. Move a boat by hand if the committee assigns otherwise.`,
        );
      }
      i = j;
    }
    const assignments: Record<string, number> = { ...dealt, ...moves };
    let moved = 0;
    const table = rows.map((r) => {
      const currentFleetId = r.competitor.fleetIds.findLast((fid) => fleetMeta.has(fid));
      const from = currentFleetId ? fleetMeta.get(currentFleetId)?.label : undefined;
      const to = qFleets[assignments[r.competitor.id]].label;
      const didMove = from !== undefined && from !== to;
      if (didMove) moved++;
      return {
        id: r.competitor.id,
        sail: r.competitor.sailNumber,
        name: r.competitor.names.join(' & '),
        rank: r.rank,
        from,
        to,
        moved: didMove,
        overridden: moves[r.competitor.id] != null,
      };
    });
    return { assignments, table, moved, tieWarnings };
  }, [data, qFleets, fleetMeta, moves]);
  const drawBoats = data.config.boatAssignments === true;
  const draw = useBoatDraw(preview.table.map((r) => r.id));
  const clashes = boatClashes(preview.table, draw.values);

  return (
    <CeremonyDialog
      title={`Assign Round ${roundNumber} · ${raceLabel(data, 'qualifying', fromStageRace)} onward`}
      description={`From the ranking after ${raceLabel(data, 'qualifying', throughStageRace)} — the races completed by all fleets. Captured now; later rescoring will not change this assignment. Hand-moves (late entries, committee instructions) are recorded as overrides.`}
      error={commit.isError ? String(commit.error) : null}
      pending={commit.isPending}
      commitLabel={`Commit Round ${roundNumber} (${preview.moved} boats change fleet)`}
      blockedReason={drawBoats ? clashes.message : null}
      onClose={onClose}
      onCommit={() =>
        run({
          stage: 'qualifying',
          fromStageRace,
          method: 'rank-pattern',
          basis: { throughStageRace },
          fleets: qFleets,
          assignments: preview.assignments,
          overrideCompetitorIds: Object.keys(moves),
          stageRaceNumbers: createRaces ? [fromStageRace, fromStageRace + 1] : [],
          deleteFleetIds: dropLeftovers ? leftovers.map((f) => f.id) : [],
          ...(drawBoats ? { boats: draw.payload(preview.assignments) } : {}),
        })
      }
    >
      <DeleteLeftoverFleetsChoice
        fleets={leftovers}
        checked={dropLeftovers}
        onChange={setDropLeftovers}
      />
      <CreateRacesChoice
        labels={[fromStageRace, fromStageRace + 1].map((n) =>
          raceLabel(data, 'qualifying', n),
        )}
        checked={createRaces}
        onChange={setCreateRaces}
      />
      {preview.tieWarnings.map((t) => (
        <p key={t} className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          ⚠ {t}
        </p>
      ))}
      <AssignmentPreviewTable
        rows={preview.table}
        boats={drawBoats ? draw.column(clashes.duplicateIds) : undefined}
        fleetLabels={qFleets.map((f) => f.label)}
        onMove={(cid, label) =>
          setMoves((m) => ({ ...m, [cid]: qFleets.findIndex((f) => f.label === label) }))
        }
      />
    </CeremonyDialog>
  );
}
