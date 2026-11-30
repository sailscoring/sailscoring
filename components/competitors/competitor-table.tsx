'use client';

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { AlertTriangle } from 'lucide-react';
import { SortableTableHead } from '@/components/sortable-table-head';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  stripedRowClass,
} from '@/components/ui/table';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useUpdateCompetitorsField } from '@/hooks/use-competitors';
import { useRovingFocus } from '@/hooks/use-roving-focus';
import {
  competitorFleetNames,
  defaultEnabledCompetitorFields,
  DEFAULT_PRIMARY_PERSON_LABEL,
  formatAlternativeSailNumbers,
  formatClubs,
  isFieldDisabledByPrimary,
  personFieldHeader,
  primaryPersonHeader,
  subdivisionAxes,
  subdivisionAxisLabel,
} from '@/lib/competitor-fields';
import {
  competitorRatings,
  configuredRatingSystems,
  formatMissingRatings,
  missingRatings,
  type MissingRating,
} from '@/lib/competitor-ratings';
import { compareSailNumbers } from '@/lib/sail-number-sort';
import {
  comparatorFor,
  compareNumeric,
  compareText,
  toggleSortKey,
  type SortableColumn,
  type SortKey,
} from '@/lib/table-sort';
import type { Competitor, Fleet, Series } from '@/lib/types';
import { cn } from '@/lib/utils';
import { worldSailingProfileUrl } from '@/lib/world-sailing';

function TruncatedCell({ value }: { value: string | null | undefined }) {
  const text = value ?? '';
  return (
    <TableCell>
      {text ? (
        <div className="max-w-[24ch] truncate" title={text}>
          {text}
        </div>
      ) : null}
    </TableCell>
  );
}

function MissingRatingIcon({ missing }: { missing: MissingRating[] }) {
  if (missing.length === 0) return null;
  const label = formatMissingRatings(missing);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex align-middle mr-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs">
          <AlertTriangle className="h-3.5 w-3.5 text-amber-500 -mt-0.5" aria-label={label} />
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** What the page reaches the table through: its keyboard shortcut back into
 *  the list. */
export interface CompetitorTableHandle {
  focus(): void;
}

/**
 * The Competitors tab's table: a column for each field the series shows,
 * click-to-sort headers, a selection checkbox per row, and the Excluded box.
 * Rows open the edit dialog on a click or `e`/Enter, `x` selects one, and the
 * arrows move between them; the table is one tab stop, with roving focus.
 */
export function CompetitorTable({
  ref,
  seriesId,
  series,
  fleets,
  competitors,
  readOnly,
  selectedIds,
  onSelect,
  autoExcluded,
  onEdit,
}: {
  ref: Ref<CompetitorTableHandle>;
  seriesId: string;
  series: Series | null | undefined;
  fleets: Fleet[] | undefined;
  /** The rows to show: the competitors the filter leaves. */
  competitors: Competitor[];
  readOnly: boolean;
  selectedIds: Set<string>;
  onSelect: (update: (prev: Set<string>) => Set<string>) => void;
  /** Boats out by the series' all-DNC rule rather than by the scorer. */
  autoExcluded: Set<string>;
  /** Open the edit dialog on a row, which focus returns to when it closes. */
  onEdit: (c: Competitor, row: HTMLTableRowElement) => void;
}) {
  const updateCompetitorsField = useUpdateCompetitorsField();
  const enabledFields = series?.enabledCompetitorFields ?? defaultEnabledCompetitorFields();
  const primaryLabel = series?.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL;
  const axes = series ? subdivisionAxes(series) : [];
  const customFields = series?.customFields ?? [];
  const multiPersonFields = series?.multiPersonFields ?? [];
  const primaryHeader = primaryPersonHeader(primaryLabel, multiPersonFields);
  const fleetById = new Map((fleets ?? []).map((f) => [f.id, f]));
  const multipleFleets = (fleets ?? []).length > 1;
  const ratingSystems = configuredRatingSystems(fleets ?? []);
  const showRating = ratingSystems.length > 0;
  const showRatingLabels = ratingSystems.length > 1;
  const headerCheckboxRef = useRef<HTMLInputElement>(null);
  // Click-to-sort stack. View state: deliberately not persisted, so leaving
  // the tab returns the list to its default sail-number order.
  const [sortKeys, setSortKeys] = useState<SortKey[]>([]);

  const visibleSelectedCount = competitors.filter((c) => selectedIds.has(c.id)).length;
  const allVisibleSelected = competitors.length > 0 && visibleSelectedCount === competitors.length;

  // `indeterminate` is a DOM property, not an attribute, so it needs a ref.
  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate =
        visibleSelectedCount > 0 && !allVisibleSelected;
    }
  });

  // The Excluded box is a controlled input over query data, and React puts a
  // controlled box back to its prop value the moment the click handler ends —
  // a beat before the mutation's optimistic cache patch lands. This holds the
  // clicked value across that beat, so the box moves on the click; the entry
  // is dropped once the write settles and the cache is authoritative again.
  const [pendingExcluded, setPendingExcluded] = useState<Map<string, boolean>>(new Map());
  const isExcluded = (c: Competitor) => pendingExcluded.get(c.id) ?? c.excluded ?? false;

  /** Flip one boat between entered and excluded. Goes through the field-set
   *  endpoint rather than a full save: it is a one-field change, and it must
   *  not trip a version conflict on a row the scorer hasn't otherwise touched. */
  function toggleExcluded(c: Competitor) {
    const next = !isExcluded(c);
    setPendingExcluded((m) => new Map(m).set(c.id, next));
    updateCompetitorsField.mutate(
      { seriesId, ids: [c.id], patch: { field: 'excluded', value: next } },
      {
        onSettled: () =>
          setPendingExcluded((m) => {
            const rest = new Map(m);
            rest.delete(c.id);
            return rest;
          }),
      },
    );
  }

  function toggleSelected(id: string) {
    onSelect((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllVisible() {
    onSelect((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const c of competitors) next.delete(c.id);
      } else {
        for (const c of competitors) next.add(c.id);
      }
      return next;
    });
  }

  const showBow = enabledFields.includes('bowNumber');
  const showAlternatives = enabledFields.includes('alternativeSailNumbers');
  const showEntryNumber = enabledFields.includes('entryNumber');
  const showTallyNumber = enabledFields.includes('tallyNumber');
  const showSeed = enabledFields.includes('seed');
  const showInitialFleet = enabledFields.includes('initialFleet');
  const showWorldSailingId = enabledFields.includes('worldSailingId');
  const showBoat = enabledFields.includes('boatName');
  const showClass = enabledFields.includes('boatClass');
  const showOwner = enabledFields.includes('owner') && !isFieldDisabledByPrimary('owner', primaryLabel);
  const showHelm = enabledFields.includes('helm') && !isFieldDisabledByPrimary('helm', primaryLabel);
  const showCrew = enabledFields.includes('crewName');
  const showClub = enabledFields.includes('club');
  const showNationality = enabledFields.includes('nationality');
  const showGender = enabledFields.includes('gender');
  const showAge = enabledFields.includes('age');
  const visibleAxes = enabledFields.includes('subdivision') ? axes : [];

  // One comparator per column the table can show. Only shown columns are
  // listed, so a sort key left over from a column the series has since turned
  // off is ignored rather than sorting on something invisible.
  const col = (
    id: string,
    compare: (a: Competitor, b: Competitor) => number,
  ): SortableColumn<Competitor> => ({ id, compare });
  const names = (values: string[] | undefined) => (values ?? []).filter((n) => n.trim()).join(' ');
  // Sorted on what the cell shows — the fleets in the series' own order, not
  // in the order this boat's membership happened to be written.
  const fleetNames = (c: Competitor) =>
    competitorFleetNames(c.fleetIds, fleetById).join(', ');
  // The rating cell renders a display string, with an em dash where the boat
  // has no certificate. Sort on the number behind it, and treat the dash as
  // the blank it stands for.
  const ratingValue = (c: Competitor) => {
    const shown = Number(competitorRatings(c, fleetById)[0]?.value);
    return Number.isFinite(shown) ? shown : null;
  };
  const sortColumns: SortableColumn<Competitor>[] = [
    col('sailNumber', (a, b) => compareSailNumbers(a.sailNumber, b.sailNumber)),
    ...(showBow ? [col('bowNumber', (a, b) => compareSailNumbers(a.bowNumber ?? '', b.bowNumber ?? ''))] : []),
    ...(showAlternatives
      ? [col('alternativeSailNumbers', (a, b) =>
          compareText(
            formatAlternativeSailNumbers(a.alternativeSailNumbers),
            formatAlternativeSailNumbers(b.alternativeSailNumbers),
          ),
        )]
      : []),
    ...(showEntryNumber
      ? [col('entryNumber', (a, b) => compareSailNumbers(a.entryNumber ?? '', b.entryNumber ?? ''))]
      : []),
    ...(showTallyNumber
      ? [col('tallyNumber', (a, b) => compareSailNumbers(a.tallyNumber ?? '', b.tallyNumber ?? ''))]
      : []),
    ...(showSeed ? [col('seed', (a, b) => compareNumeric(a.seed, b.seed))] : []),
    ...(showInitialFleet
      ? [col('initialFleet', (a, b) => compareText(a.initialFleet, b.initialFleet))]
      : []),
    ...(showWorldSailingId ? [col('worldSailingId', (a, b) => compareText(a.worldSailingId, b.worldSailingId))] : []),
    ...(showBoat ? [col('boatName', (a, b) => compareText(a.boatName, b.boatName))] : []),
    ...(showClass ? [col('boatClass', (a, b) => compareText(a.boatClass, b.boatClass))] : []),
    col('names', (a, b) => compareText(names(a.names), names(b.names))),
    ...(showHelm ? [col('helms', (a, b) => compareText(names(a.helms), names(b.helms)))] : []),
    ...(showOwner ? [col('owners', (a, b) => compareText(names(a.owners), names(b.owners)))] : []),
    ...(showCrew ? [col('crewNames', (a, b) => compareText(names(a.crewNames), names(b.crewNames)))] : []),
    ...(showClub ? [col('club', (a, b) => compareText(formatClubs(a.clubs), formatClubs(b.clubs)))] : []),
    ...(showNationality ? [col('nationality', (a, b) => compareText(a.nationality, b.nationality))] : []),
    ...(multipleFleets ? [col('fleets', (a, b) => compareText(fleetNames(a), fleetNames(b)))] : []),
    // A boat can carry more than one rating; sort on the one the cell shows
    // first, since mixed systems have no single scale to order across.
    ...(showRating ? [col('rating', (a, b) => compareNumeric(ratingValue(a), ratingValue(b)))] : []),
    ...(showGender ? [col('gender', (a, b) => compareText(a.gender, b.gender))] : []),
    ...(showAge ? [col('age', (a, b) => compareNumeric(a.age, b.age))] : []),
    ...visibleAxes.map((axis) =>
      col(`axis:${axis.id}`, (a, b) =>
        compareText(a.subdivisions?.[axis.id], b.subdivisions?.[axis.id]),
      ),
    ),
    ...customFields.map((field) =>
      col(`field:${field.id}`, (a, b) =>
        compareText(a.customFields?.[field.id], b.customFields?.[field.id]),
      ),
    ),
  ];

  const sortComparator = comparatorFor(sortKeys, sortColumns);
  // Sorting a list the server already returned in sail-number order, so a
  // stable sort leaves ties in that order rather than an arbitrary one.
  const sortedCompetitors = sortComparator
    ? [...competitors].sort(sortComparator)
    : competitors;
  const handleSort = (columnId: string, additive: boolean) =>
    setSortKeys((keys) => toggleSortKey(keys, columnId, additive));

  // Roving tabindex over the rendered rows: the table is one tab stop rather
  // than two per row (the row and its select checkbox), and tabbing back in
  // returns to the row you left. Declared here because it takes the rows in
  // the order they render, which is the sorted, filtered list.
  const {
    containerRef: competitorListRef,
    rowProps: competitorRowProps,
    focusActive: focusCompetitorList,
  } = useRovingFocus<HTMLTableSectionElement>(sortedCompetitors.map((c) => c.id));

  useImperativeHandle(ref, () => ({ focus: () => focusCompetitorList() }), [focusCompetitorList]);

  return (
    <div className="overflow-hidden rounded-lg border bg-card">
    <Table>
      <TableHeader>
        <TableRow>
          {!readOnly && (
            <TableHead className="w-8">
              <input
                ref={headerCheckboxRef}
                type="checkbox"
                checked={allVisibleSelected}
                onChange={toggleAllVisible}
                aria-label="Select all shown competitors"
              />
            </TableHead>
          )}
          <SortableTableHead columnId="sailNumber" sortKeys={sortKeys} onSort={handleSort}>Sail no.</SortableTableHead>
          {showBow && <SortableTableHead columnId="bowNumber" sortKeys={sortKeys} onSort={handleSort}>Bow no.</SortableTableHead>}
          {showAlternatives && <SortableTableHead columnId="alternativeSailNumbers" sortKeys={sortKeys} onSort={handleSort} className="whitespace-normal break-words">Also sails as</SortableTableHead>}
          {showEntryNumber && <SortableTableHead columnId="entryNumber" sortKeys={sortKeys} onSort={handleSort}>Entry no.</SortableTableHead>}
          {showTallyNumber && <SortableTableHead columnId="tallyNumber" sortKeys={sortKeys} onSort={handleSort}>Tally</SortableTableHead>}
          {showSeed && <SortableTableHead columnId="seed" sortKeys={sortKeys} onSort={handleSort}>Seeding rank</SortableTableHead>}
          {showInitialFleet && <SortableTableHead columnId="initialFleet" sortKeys={sortKeys} onSort={handleSort}>Initial fleet</SortableTableHead>}
          {showWorldSailingId && <SortableTableHead columnId="worldSailingId" sortKeys={sortKeys} onSort={handleSort}>WS ID</SortableTableHead>}
          {showBoat && <SortableTableHead columnId="boatName" sortKeys={sortKeys} onSort={handleSort}>Boat</SortableTableHead>}
          {showClass && <SortableTableHead columnId="boatClass" sortKeys={sortKeys} onSort={handleSort}>Class</SortableTableHead>}
          <SortableTableHead columnId="names" sortKeys={sortKeys} onSort={handleSort} className="whitespace-normal break-words">{primaryHeader}</SortableTableHead>
          {showHelm && <SortableTableHead columnId="helms" sortKeys={sortKeys} onSort={handleSort} className="whitespace-normal break-words">{personFieldHeader('helm', multiPersonFields)}</SortableTableHead>}
          {showOwner && <SortableTableHead columnId="owners" sortKeys={sortKeys} onSort={handleSort} className="whitespace-normal break-words">{personFieldHeader('owner', multiPersonFields)}</SortableTableHead>}
          {showCrew && <SortableTableHead columnId="crewNames" sortKeys={sortKeys} onSort={handleSort} className="whitespace-normal break-words">{personFieldHeader('crewName', multiPersonFields)}</SortableTableHead>}
          {showClub && <SortableTableHead columnId="club" sortKeys={sortKeys} onSort={handleSort}>Club</SortableTableHead>}
          {showNationality && <SortableTableHead columnId="nationality" sortKeys={sortKeys} onSort={handleSort}>Nat</SortableTableHead>}
          {multipleFleets && <SortableTableHead columnId="fleets" sortKeys={sortKeys} onSort={handleSort} className="whitespace-normal break-words">Fleet</SortableTableHead>}
          {showRating && <SortableTableHead columnId="rating" sortKeys={sortKeys} onSort={handleSort}>Rating</SortableTableHead>}
          {showGender && <SortableTableHead columnId="gender" sortKeys={sortKeys} onSort={handleSort}>Gender</SortableTableHead>}
          {showAge && <SortableTableHead columnId="age" sortKeys={sortKeys} onSort={handleSort}>Age</SortableTableHead>}
          {visibleAxes.map((axis) => (
            <SortableTableHead key={axis.id} columnId={`axis:${axis.id}`} sortKeys={sortKeys} onSort={handleSort} className="whitespace-normal break-words">{subdivisionAxisLabel(axis)}</SortableTableHead>
          ))}
          {customFields.map((field) => (
            <SortableTableHead key={field.id} columnId={`field:${field.id}`} sortKeys={sortKeys} onSort={handleSort} className="whitespace-normal break-words">{field.label}</SortableTableHead>
          ))}
          <TableHead
            className="w-20"
            title="An excluded boat is on the list but not an entrant: not scored, not counted for DNC points, not published"
          >
            Excluded
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody ref={competitorListRef}>
        {sortedCompetitors.map((c, index) => (
          <TableRow
            key={c.id}
            {...competitorRowProps(c.id)}
            className={cn(
              'group/row focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
              stripedRowClass(index),
              !readOnly && 'cursor-pointer',
              (isExcluded(c) || autoExcluded.has(c.id)) && 'text-muted-foreground',
            )}
            data-excluded={isExcluded(c) ? 'true' : autoExcluded.has(c.id) ? 'auto' : undefined}
            onClick={(e) => {
              if (readOnly) return;
              onEdit(c, e.currentTarget);
            }}
            onKeyDown={(e) => {
              if (e.key === 'e' || e.key === 'Enter') {
                e.preventDefault();
                onEdit(c, e.currentTarget);
              } else if (e.key === 'x' && !readOnly) {
                e.preventDefault();
                toggleSelected(c.id);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                (e.currentTarget.nextElementSibling as HTMLElement)?.focus();
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                (e.currentTarget.previousElementSibling as HTMLElement)?.focus();
              }
            }}
          >
            {!readOnly && (
              <TableCell onClick={(e) => e.stopPropagation()}>
                {/* Generic label on purpose: a sail number here would leak
                    into the cell's accessible name and collide with the
                    sail-number cell locators used throughout the e2e
                    suite. The row itself provides the context. */}
                <input
                  type="checkbox"
                  tabIndex={-1}
                  checked={selectedIds.has(c.id)}
                  onChange={() => toggleSelected(c.id)}
                  aria-label="Select row"
                />
              </TableCell>
            )}
            <TableCell className="font-mono">
              <MissingRatingIcon missing={missingRatings(c, fleetById)} />
              {c.sailNumber}
            </TableCell>
            {showBow && <TableCell className="font-mono">{c.bowNumber ?? ''}</TableCell>}
            {showAlternatives && (
              <TableCell className="font-mono whitespace-normal break-words">
                {formatAlternativeSailNumbers(c.alternativeSailNumbers)}
              </TableCell>
            )}
            {showEntryNumber && <TableCell className="font-mono">{c.entryNumber ?? ''}</TableCell>}
            {showTallyNumber && <TableCell className="font-mono">{c.tallyNumber ?? ''}</TableCell>}
            {showSeed && <TableCell className="font-mono">{c.seed ?? ''}</TableCell>}
            {showInitialFleet && <TableCell>{c.initialFleet ?? ''}</TableCell>}
            {showWorldSailingId && (
              <TableCell className="font-mono">
                {c.worldSailingId ? (
                  <a
                    href={worldSailingProfileUrl(c.worldSailingId)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2"
                  >
                    {c.worldSailingId}
                  </a>
                ) : ''}
              </TableCell>
            )}
            {showBoat && <TruncatedCell value={c.boatName} />}
            {showClass && <TruncatedCell value={c.boatClass} />}
            <TableCell className="whitespace-normal break-words">{c.names.filter((n) => n.trim()).map((n, i) => <div key={i}>{n}</div>)}</TableCell>
            {showHelm && <TableCell className="whitespace-normal break-words">{(c.helms ?? []).map((n, i) => <div key={i}>{n}</div>)}</TableCell>}
            {showOwner && <TableCell className="whitespace-normal break-words">{(c.owners ?? []).map((n, i) => <div key={i}>{n}</div>)}</TableCell>}
            {showCrew && <TableCell className="whitespace-normal break-words">{(c.crewNames ?? []).map((n, i) => <div key={i}>{n}</div>)}</TableCell>}
            {showClub && <TruncatedCell value={formatClubs(c.clubs)} />}
            {showNationality && <TableCell className="font-mono">{c.nationality ?? ''}</TableCell>}
            {multipleFleets && <TableCell className="whitespace-normal break-words">{fleetNames(c)}</TableCell>}
            {showRating && (
              <TableCell className="font-mono">
                {(() => {
                  const ratings = competitorRatings(c, fleetById);
                  if (ratings.length === 0) return '—';
                  return ratings
                    .map((r) => (showRatingLabels ? `${r.value} ${r.label}` : r.value))
                    .join(' · ');
                })()}
              </TableCell>
            )}
            {showGender && <TableCell>{c.gender}</TableCell>}
            {showAge && <TableCell>{c.age ?? ''}</TableCell>}
            {visibleAxes.map((axis) => (
              <TableCell key={axis.id} className="whitespace-normal break-words">{c.subdivisions?.[axis.id] ?? ''}</TableCell>
            ))}
            {customFields.map((field) => (
              <TableCell key={field.id} className="whitespace-normal break-words">{c.customFields?.[field.id] ?? ''}</TableCell>
            ))}
            <TableCell className="text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
              {readOnly ? (
                isExcluded(c) ? 'Excluded' : autoExcluded.has(c.id) ? 'Auto' : ''
              ) : (
                // Generic label, as with the selection checkbox: a sail
                // number in the accessible name would collide with the
                // sail-number cell locators.
                <input
                  type="checkbox"
                  checked={isExcluded(c)}
                  onChange={() => toggleExcluded(c)}
                  aria-label="Excluded from the series"
                />
              )}
              {!isExcluded(c) && autoExcluded.has(c.id) && (
                // The rule, not the scorer: the box stays free so a boat
                // can still be pinned out before it ever sails.
                <span
                  className="ml-1.5 text-xs text-muted-foreground"
                  title="No results yet — not an entrant while the series ranks only boats that took part"
                >
                  auto
                </span>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
    </div>
  );
}
