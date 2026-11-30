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
  assignByRankPattern,
  assignFromInitialFleet,
  seedOrder,
  type SeedOrder,
  type SeedTailOrder,
  type SplitFleetData,
} from '@/lib/split-fleets';
import { compareSailNumbersIgnoringPrefix } from '@/lib/sail-number-sort';
import { FIRST_ROUND_RACES, allSyntheticNames, deletableLeftoverFleets } from '@/lib/split-fleets-page';
import { AssignmentPreviewTable } from './assignment-preview-table';
import { CeremonyDialog, useCommit } from './ceremony-dialog';
import { CreateRacesChoice } from './create-races-choice';
import { DeleteLeftoverFleetsChoice } from './delete-leftover-fleets-choice';

export function SeedRoundDialog({
  seriesId,
  data,
  onClose,
}: {
  seriesId: string;
  data: SplitFleetData;
  onClose: () => void;
}) {
  const { commit, run } = useCommit(seriesId, onClose);
  /** Where the assignment comes from. `imported` is not an order at all — it
   *  is the assignment the seeding committee already made, carried on the
   *  entry list; `by-hand` is the scorer placing every boat themselves (a
   *  draw at the briefing, read off a sheet); the rest are orders dealt
   *  through the reassignment pattern. */
  type Source = 'imported' | 'by-hand' | SeedOrder;
  const [source, setSource] = useState<Source>(() =>
    data.competitors.some((c) => c.initialFleet) ? 'imported' : 'seed-rank',
  );
  const byHand = source === 'by-hand';
  // Neither the committee's assignment nor the scorer's own is dealt, so
  // neither is a set of moves against a computed assignment.
  const asGiven = source === 'imported' || byHand;
  const order: SeedOrder = source === 'imported' || byHand ? 'seed-rank' : source;
  // Sailors the ranking didn't reach sort below it either way; this decides
  // the order within that tail. Defaulted to sail number to agree with
  // `seedOrder` — when *no one* carries a seeding rank, "seeding rank" order
  // is the tail order and nothing else, and that is no place to spring a
  // different assignment on a scorer. Spreading by nation is the better
  // choice at a charter event, so it's offered, not assumed.
  const [tailOrder, setTailOrder] = useState<SeedTailOrder>('sail-number');
  const [createRaces, setCreateRaces] = useState(false);
  const [moves, setMoves] = useState<Record<string, number | null>>({});
  const qFleets = data.config.qualifyingFleets;
  const anyImported = data.competitors.some((c) => c.initialFleet);
  const leftovers = useMemo(() => deletableLeftoverFleets(data), [data]);
  const [dropLeftovers, setDropLeftovers] = useState(() => allSyntheticNames(leftovers));

  const preview = useMemo(() => {
    const byId = new Map(data.competitors.map((c) => [c.id, c]));
    const computed: Record<string, number> = {};
    let ordered: string[];
    let unknownLabels: string[] = [];
    if (byHand) {
      // Nothing placed until the scorer places it, in sail number order —
      // how a draw sheet is read out.
      ordered = [...data.competitors]
        .sort((a, b) => compareSailNumbersIgnoringPrefix(a.sailNumber, b.sailNumber))
        .map((c) => c.id);
    } else if (source === 'imported') {
      const read = assignFromInitialFleet(data.competitors, qFleets);
      Object.assign(computed, read.assignments);
      unknownLabels = read.unknownLabels;
      // Fleet order, then sail number within each — how the committee's own
      // lists read, and how the scorer checks them. Boats it placed nowhere
      // come last, where they can't be missed.
      ordered = [...data.competitors]
        .sort(
          (a, b) =>
            (computed[a.id] ?? qFleets.length) - (computed[b.id] ?? qFleets.length) ||
            compareSailNumbersIgnoringPrefix(a.sailNumber, b.sailNumber),
        )
        .map((c) => c.id);
    } else {
      ordered = seedOrder(data.competitors, order, tailOrder);
      assignByRankPattern(ordered, qFleets.length).forEach((ids, i) =>
        ids.forEach((cid) => (computed[cid] = i)),
      );
    }
    // Hand-moves layer on top; a move to "not assigned" is stored as null.
    const assignments: Record<string, number> = { ...computed };
    for (const [cid, idx] of Object.entries(moves)) {
      if (idx == null) delete assignments[cid];
      else assignments[cid] = idx;
    }
    const unassigned = ordered.filter((cid) => assignments[cid] == null);
    return {
      assignments,
      unassigned,
      unknownLabels,
      rows: ordered.map((cid) => {
        const c = byId.get(cid)!;
        const idx = assignments[cid];
        return {
          id: cid,
          sail: c.sailNumber,
          name: c.names.join(' & '),
          to: idx == null ? '' : qFleets[idx].label,
          overridden: !byHand && moves[cid] !== undefined,
        };
      }),
      sizes: qFleets.map((_, i) => Object.values(assignments).filter((v) => v === i).length),
    };
  }, [data.competitors, source, byHand, order, tailOrder, moves, qFleets]);
  const drawBoats = data.config.boatAssignments === true;
  const draw = useBoatDraw(preview.rows.map((r) => r.id));
  const clashes = boatClashes(preview.rows, draw.values);

  return (
    <CeremonyDialog
      title={`Assign ${words(data.config).qualifying.fleetNoun}s (Round 1)`}
      description="Make the initial assignment — normally from the seeding committee's ranking. Races are added as they are sailed."
      error={commit.isError ? String(commit.error) : null}
      pending={commit.isPending}
      commitLabel={`Commit Round 1 (${preview.sizes.join(' / ')})`}
      blockedReason={
        preview.unassigned.length > 0
          ? `${preview.unassigned.length} ${preview.unassigned.length === 1 ? 'boat is' : 'boats are'} in no fleet — place ${preview.unassigned.length === 1 ? 'it' : 'them'} to commit.`
          : drawBoats
            ? clashes.message
            : null
      }
      onClose={onClose}
      onCommit={() =>
        run({
          stage: 'qualifying',
          fromStageRace: 1,
          // The committee's own assignment is not a seeding this app
          // performed, and the round says so.
          method: asGiven ? 'manual' : 'seeded',
          basis: null,
          fleets: qFleets,
          assignments: preview.assignments,
          overrideCompetitorIds: byHand ? [] : Object.keys(moves).filter((cid) => moves[cid] != null),
          stageRaceNumbers: createRaces ? FIRST_ROUND_RACES : [],
          deleteFleetIds: dropLeftovers ? leftovers.map((f) => f.id) : [],
          ...(drawBoats ? { boats: draw.payload(preview.assignments) } : {}),
        })
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm" htmlFor="sf-seed-order">
          Assign from
        </label>
        <select
          id="sf-seed-order"
          className="rounded-md border bg-background px-2 py-1 text-sm"
          value={source}
          onChange={(e) => { setSource(e.target.value as Source); setMoves({}); }}
        >
          {anyImported && <option value="imported">The entry list&rsquo;s initial fleet</option>}
          <option value="by-hand">By hand — place every boat yourself</option>
          <option value="seed-rank">Seeding rank</option>
          <option value="nationality-spread">Nationality, then sail number</option>
          <option value="sail-number">Sail number</option>
        </select>
        {source === 'imported' && (
          <span className="text-xs text-muted-foreground">
            Taken as given — the pattern deals the other three.
          </span>
        )}
        {byHand && (
          <span className="text-xs text-muted-foreground">
            Nothing is placed for you: pick each boat&rsquo;s fleet, as drawn.
          </span>
        )}
        {source === 'seed-rank' && data.competitors.some((c) => c.seed == null) && (
          <>
            <label className="text-sm" htmlFor="sf-seed-tail">
              Sailors with no seeding rank
            </label>
            <select
              id="sf-seed-tail"
              className="rounded-md border bg-background px-2 py-1 text-sm"
              value={tailOrder}
              onChange={(e) => { setTailOrder(e.target.value as SeedTailOrder); setMoves({}); }}
            >
              <option value="sail-number">Sail number</option>
              <option value="nationality-spread">Nationality, then sail number</option>
            </select>
          </>
        )}
      </div>
      {source === 'imported' && preview.unknownLabels.length > 0 && (
        <p className="rounded-md border border-amber-400 bg-amber-50 p-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          No fleet is called{' '}
          {preview.unknownLabels.map((l) => `“${l}”`).join(', ')} — those boats
          are listed below with no fleet. Place them by hand, or rename the
          fleets on the Settings tab to match the entry list.
        </p>
      )}
      <DeleteLeftoverFleetsChoice
        fleets={leftovers}
        checked={dropLeftovers}
        onChange={setDropLeftovers}
      />
      <CreateRacesChoice
        labels={FIRST_ROUND_RACES.map((n) => raceLabel(data, 'qualifying', n))}
        checked={createRaces}
        onChange={setCreateRaces}
      />
      <AssignmentPreviewTable
        rows={preview.rows}
        boats={drawBoats ? draw.column(clashes.duplicateIds) : undefined}
        fleetLabels={qFleets.map((f) => f.label)}
        allowUnassigned={asGiven}
        onMove={(cid, label) =>
          setMoves((m) => ({
            ...m,
            [cid]: label ? qFleets.findIndex((f) => f.label === label) : null,
          }))
        }
      />
    </CeremonyDialog>
  );
}
