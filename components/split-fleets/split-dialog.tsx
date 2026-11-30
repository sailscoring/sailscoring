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
} from '@/components/split-fleet-standings';
import {
  finalBlockSizes,
  splitFleetStandings,
  type SplitFleetData,
} from '@/lib/split-fleets';
import { allSyntheticNames, deletableLeftoverFleets } from '@/lib/split-fleets-page';
import { AssignmentPreviewTable } from './assignment-preview-table';
import { CeremonyDialog, useCommit } from './ceremony-dialog';
import { CreateRacesChoice } from './create-races-choice';
import { DeleteLeftoverFleetsChoice } from './delete-leftover-fleets-choice';

export function SplitDialog({
  seriesId,
  data,
  throughStageRace,
  onClose,
}: {
  seriesId: string;
  data: SplitFleetData;
  throughStageRace: number;
  onClose: () => void;
}) {
  const { commit, run } = useCommit(seriesId, onClose);
  const fFleets = data.config.finalFleets;
  const rows = useMemo(() => splitFleetStandings(data), [data]);
  const defaultTop = finalBlockSizes(rows.length, fFleets.length)[0];
  const [topSize, setTopSize] = useState(defaultTop);
  const [moves, setMoves] = useState<Record<string, number>>({});
  const [createRaces, setCreateRaces] = useState(false);
  const leftovers = useMemo(() => deletableLeftoverFleets(data), [data]);
  const [dropLeftovers, setDropLeftovers] = useState(() => allSyntheticNames(leftovers));

  const preview = useMemo(() => {
    // Top fleet takes `topSize`; the remainder splits near-equally. The deal
    // runs down the ranking, a shared rank in entry order.
    const dealt = rows;
    const rest = finalBlockSizes(Math.max(0, rows.length - topSize), Math.max(1, fFleets.length - 1));
    const sizes = [topSize, ...rest];
    let assignments: Record<string, number> = {};
    let idx = 0;
    sizes.forEach((size, fleetIdx) => {
      for (let k = 0; k < size && idx < dealt.length; k++, idx++) {
        assignments[dealt[idx].competitor.id] = fleetIdx;
      }
    });
    assignments = { ...assignments, ...moves };
    const table = dealt.map((r) => ({
      id: r.competitor.id,
      sail: r.competitor.sailNumber,
      name: r.competitor.names.join(' & '),
      rank: r.rank,
      to: fFleets[assignments[r.competitor.id]].label,
      overridden: moves[r.competitor.id] != null,
    }));
    // Boundary-tie diagnostics: equal nets across a fleet boundary. A shared
    // rank means RRS A8 could not separate the boats — the boundary between
    // them is a choice, not a ranking, and the scorer must see which rule
    // made it.
    const boundaryTies: string[] = [];
    let cum = 0;
    for (let i = 0; i < sizes.length - 1; i++) {
      cum += sizes[i];
      const a = dealt[cum - 1];
      const b = dealt[cum];
      if (!a || !b || a.net !== b.net) continue;
      const boundary = `${fFleets[i].label}/${fFleets[i + 1].label}`;
      boundaryTies.push(
        a.rank === b.rank
          ? `${a.competitor.sailNumber} and ${b.competitor.sailNumber} tie on ${a.net} and RRS A8 cannot separate them — the last ${boundary} place is dealt by entry order, not by the ranking. Move a boat by hand if the SIs direct otherwise.`
          : `Ranks ${cum}/${cum + 1} (${a.competitor.sailNumber}, ${b.competitor.sailNumber}) tie on ${a.net} — separated by RRS A8; the ${boundary} boundary depends on it.`,
      );
    }
    const counted = Object.values(assignments);
    return {
      assignments,
      table,
      sizes: fFleets.map((_, i) => counted.filter((v) => v === i).length),
      boundaryTies,
    };
  }, [rows, topSize, moves, fFleets]);
  const drawBoats = data.config.boatAssignments === true;
  const draw = useBoatDraw(preview.table.map((r) => r.id));
  const clashes = boatClashes(preview.table, draw.values);

  return (
    <CeremonyDialog
      title={`Split into ${words(data.config).final.fleetNoun}s`}
      description={`Basis: the ${words(data.config).qualifying.name} ranking after ${raceLabel(data, 'qualifying', throughStageRace)}. The split is frozen once committed — later rescoring will not change it (a redress decision may promote). Creates the ${words(data.config).final.fleetNoun}s; their ${words(data.config).final.raceNoun}s are added as they are sailed.`}
      error={commit.isError ? String(commit.error) : null}
      pending={commit.isPending}
      commitLabel={`Commit split (${preview.sizes.join(' / ')})`}
      blockedReason={drawBoats ? clashes.message : null}
      onClose={onClose}
      onCommit={() =>
        run({
          stage: 'final',
          fromStageRace: 1,
          method: 'split',
          basis: { throughStageRace },
          fleets: fFleets,
          assignments: preview.assignments,
          overrideCompetitorIds: Object.keys(moves),
          stageRaceNumbers: createRaces ? [1] : [],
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
        labels={[raceLabel(data, 'final', 1)]}
        checked={createRaces}
        onChange={setCreateRaces}
      />
      <div className="flex items-center gap-2">
        <label className="text-sm" htmlFor="sf-top-size">
          {fFleets[0]?.label ?? 'Gold'} fleet size
        </label>
        <input
          id="sf-top-size"
          type="number"
          min={1}
          max={rows.length}
          className="w-20 rounded-md border bg-background px-2 py-1 text-sm"
          value={topSize}
          onChange={(e) => { setTopSize(Number(e.target.value)); setMoves({}); }}
        />
        <span className="text-xs text-muted-foreground">
          near-equal blocks; adjust if the SIs direct
        </span>
      </div>
      {preview.boundaryTies.map((t) => (
        <p key={t} className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          ⚠ {t}
        </p>
      ))}
      <AssignmentPreviewTable
        rows={preview.table}
        boats={drawBoats ? draw.column(clashes.duplicateIds) : undefined}
        fleetLabels={fFleets.map((f) => f.label)}
        onMove={(cid, label) =>
          setMoves((m) => ({ ...m, [cid]: fFleets.findIndex((f) => f.label === label) }))
        }
      />
    </CeremonyDialog>
  );
}
