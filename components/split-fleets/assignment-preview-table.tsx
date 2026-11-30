'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import {
  BoatCell,
  type BoatColumn,
} from './boat-draw';

export function AssignmentPreviewTable({
  rows,
  fleetLabels,
  allowUnassigned,
  onMove,
  boats,
}: {
  rows: { id: string; sail: string; name: string; rank?: number; from?: string; to: string; moved?: boolean; overridden?: boolean }[];
  /** When set (with onMove), each row gets a fleet select — the editable
   *  preview: hand-moves are recorded as overrides on commit. */
  fleetLabels?: string[];
  /** Offer an empty choice, for a boat the entry list placed nowhere. Such a
   *  row carries `to: ''` until the scorer picks. */
  allowUnassigned?: boolean;
  onMove?: (competitorId: string, toLabel: string) => void;
  /** Where the championship draws boats: the Boat column, and the entry's
   *  own number is headed Entry, not Sail. */
  boats?: BoatColumn;
}) {
  const hasFrom = rows.some((r) => r.from !== undefined);
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-muted-foreground">
          <th className="py-1 pr-2 font-medium">#</th>
          <th className="py-1 pr-2 font-medium">{boats ? 'Entry' : 'Sail'}</th>
          <th className="py-1 pr-2 font-medium">Name</th>
          {hasFrom && <th className="py-1 pr-2 font-medium">From</th>}
          <th className="py-1 pr-2 font-medium">Fleet</th>
          {boats && <th className="py-1 font-medium">Boat</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.id}>
            {/* The standings rank where one exists (shared on a tie A8 could
                not break); the row's list position otherwise — a seeding has
                no ranking yet. Never the deal position: numbering a tied pair
                140/141 here would present the deal's choice as a ranking. */}
            <td className="py-1 pr-2 text-muted-foreground">{r.rank ?? i + 1}</td>
            <td className="py-1 pr-2 whitespace-nowrap">{r.sail}</td>
            <td className="py-1 pr-2">{r.name}</td>
            {hasFrom && <td className="py-1 pr-2 text-muted-foreground">{r.from}</td>}
            <td className={`py-1 pr-2 ${r.moved ? 'font-semibold' : ''}`}>
              {fleetLabels && onMove ? (
                <select
                  className={`rounded border bg-background px-1 py-0.5 text-xs${
                    r.to ? '' : ' border-amber-500 text-amber-700 dark:text-amber-400'
                  }`}
                  aria-label={`Fleet for ${r.sail}`}
                  value={r.to}
                  onChange={(e) => onMove(r.id, e.target.value)}
                >
                  {allowUnassigned && <option value="">— not assigned —</option>}
                  {fleetLabels.map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              ) : (
                r.to
              )}
              {r.overridden && (
                <span className="ml-1 rounded-full border border-amber-400 px-1 text-[10px] text-amber-600 dark:text-amber-400">
                  moved by hand
                </span>
              )}
            </td>
            {boats && (
              <td className="py-1">
                <BoatCell competitorId={r.id} label={`${r.sail} ${r.name}`} column={boats} />
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
