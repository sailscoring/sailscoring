'use client';

import { useRef, useState } from 'react';
import type { CSSProperties, HTMLAttributes } from 'react';
import { useRouter } from 'next/navigation';
import { Trash2, MoreVertical } from 'lucide-react';
import { useConfirm } from '@/components/confirm-dialog';
import { useSeriesReadOnly } from '@/components/series-read-only';
import { useFeatures } from '@/components/features-provider';
import { RaceScoringOptionsDialog } from '@/components/race-scoring-options-dialog';
import { RaceMetadataDialog } from '@/components/race-metadata-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DragHandle } from '@/components/ui/sortable-list';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { useDeleteRace, useSaveRace } from '@/hooks/use-races';
import { useFinishesByRace } from '@/hooks/use-finishes';
import { usePendingSeriesSubmissions } from '@/hooks/use-finish-submissions';
import { formatConditions, hasConditions } from '@/lib/race-conditions';
import { hasScoringOptions, scoringOptionsSummary } from '@/lib/race-scoring-options';
import { hasTrackData } from '@/lib/track-data';
import type { Race } from '@/lib/types';
import { cn } from '@/lib/utils';

/** One race in the Races tab's list: its number, name and badges, finisher
 *  count, and the actions menu, with the row's own keyboard handling. */
export function RaceRow({
  race,
  seriesId,
  rowRef,
  rowStyle,
  dragHandle,
  rovingProps,
  onNudge,
  onInsert,
  onDeleted,
}: {
  race: Race;
  seriesId: string;
  rowRef?: (node: HTMLElement | null) => void;
  rowStyle?: CSSProperties;
  dragHandle?: HTMLAttributes<HTMLElement> | null;
  /** Roving-tabindex bookkeeping: which row holds the list's one tab stop. */
  rovingProps: { 'data-roving-id': string; tabIndex: number; onFocus: () => void };
  onNudge?: (direction: -1 | 1) => void;
  onInsert?: (position: 'above' | 'below') => void;
  /** Called with this row's index before the delete lands, so the page can
   *  put focus on the row that takes its place. A row can't focus its own
   *  successor after unmounting itself. */
  onDeleted?: () => void;
}) {
  const router = useRouter();
  const { can } = useWorkspacePermissions();
  const confirm = useConfirm();
  const readOnly = useSeriesReadOnly() || !can('score');
  const { data: finishes } = useFinishesByRace(race.id);
  const deleteRace = useDeleteRace();
  const saveRace = useSaveRace();
  const { has } = useFeatures();
  const scoringOptionsGated = has('race-scoring-options');
  const raceRecordGated = has('race-management-metadata');
  const raceSenseGated = has('racesense-import');
  // One query for the whole list: every row reads the series' waiting
  // submissions from the same cache entry.
  const { data: waitingSubmissions } = usePendingSeriesSubmissions(seriesId, {
    enabled: has('finish-submissions') && !readOnly,
  });
  const waitingCount = waitingSubmissions?.filter((s) => s.raceId === race.id).length ?? 0;
  const [scoringOptionsOpen, setScoringOptionsOpen] = useState(false);
  const [raceRecordOpen, setRaceRecordOpen] = useState(false);
  // Controlled so the row can open it from the keyboard: the trigger is out
  // of the tab order, which would otherwise leave its items mouse-only.
  const [actionsOpen, setActionsOpen] = useState(false);
  const rowElRef = useRef<HTMLDivElement | null>(null);
  const finisherCount = finishes?.filter((f) => f.sortOrder !== null).length;
  // Every boat with a row in this race against the ones the device recorded.
  // A bare count says the import captured the race whole; a fraction is the
  // only place a boat the device missed shows up, since the finish sheet
  // marks the rows that have data rather than the ones that don't.
  const rowCount = finishes?.length ?? 0;
  const trackDataCount = finishes?.filter((f) => hasTrackData(f.trackData)).length ?? 0;
  const showScoringBadge = scoringOptionsGated && hasScoringOptions(race);
  const showTrackDataBadge = raceSenseGated && trackDataCount > 0;
  const showConditionsBadge = raceRecordGated && hasConditions(race.conditions);
  // Whether the name-and-badges track has anything in it. At phone width the
  // finisher count goes under it when it does, and beside the number when
  // it doesn't, rather than under an empty line.
  const hasDetail =
    Boolean(race.name) || showScoringBadge || waitingCount > 0 || showTrackDataBadge || showConditionsBadge;

  async function handleDelete() {
    const ok = await confirm({
      title: `Delete Race ${race.raceNumber}?`,
      description: 'Every result recorded for this race is deleted with it.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    onDeleted?.();
    // Finishes / race-starts cascade with the race row in Postgres.
    await deleteRace.mutateAsync({ id: race.id, seriesId });
  }

  return (
    <div
      ref={(node) => { rowElRef.current = node; rowRef?.(node); }}
      style={rowStyle}
      data-testid="race-row"
      // The date shows on the day heading above, not on the row; this keeps
      // it on the row for anything that needs to read it back.
      data-race-date={race.date || undefined}
      // A grid with fixed tracks rather than a flex row, so the number,
      // finisher count and menu line up down the list whatever a race's name
      // and badges add. At phone width the count drops under the name, and
      // the number sits level with the name's first line rather than halfway
      // down a wrapped one.
      className={cn(
        'grid cursor-pointer items-start gap-x-3 gap-y-0.5 bg-card sm:items-center px-4 py-2 hover:bg-muted/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        readOnly
          ? 'grid-cols-[4rem_minmax(0,1fr)] sm:grid-cols-[4.5rem_minmax(0,1fr)_7rem]'
          : 'grid-cols-[auto_4rem_minmax(0,1fr)_auto] sm:grid-cols-[auto_4.5rem_minmax(0,1fr)_7rem_auto]',
      )}
      {...rovingProps}
      onClick={() => router.push(`/series/${seriesId}/races/${race.id}`)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          router.push(`/series/${seriesId}/races/${race.id}`);
        } else if (e.key === 'a' && !readOnly) {
          // The actions trigger is out of the tab order, so this is how its
          // menu is reached without a mouse.
          e.preventDefault();
          setActionsOpen(true);
        } else if ((e.key === 'd' || e.key === 'Delete') && !readOnly) {
          e.preventDefault();
          handleDelete();
        } else if (e.altKey && e.key === 'ArrowDown' && onNudge) {
          // Alt+↓/↑ nudges the race one place later/earlier (Sailwave's
          // "move race right/left"); plain arrows just move focus.
          e.preventDefault();
          onNudge(1);
        } else if (e.altKey && e.key === 'ArrowUp' && onNudge) {
          e.preventDefault();
          onNudge(-1);
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          // By row, not by sibling: the day headings sit between rows.
          e.preventDefault();
          const rows = Array.from(
            e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[data-roving-id]') ?? [],
          );
          const at = rows.indexOf(e.currentTarget);
          rows[at + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
        }
      }}
    >
      {!readOnly && (
        // Every editable row gets the grip's track, so its tracks match its
        // neighbours'.
        <span className="flex self-center max-sm:row-span-2">
          {dragHandle && <DragHandle {...dragHandle} tabIndex={-1} aria-label={`Reorder Race ${race.raceNumber}`} />}
        </span>
      )}
      <span className="font-medium whitespace-nowrap">Race {race.raceNumber}</span>
      <div className={cn('flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1', !hasDetail && 'max-sm:hidden')}>
        {race.name && <span className="min-w-0 break-words">{race.name}</span>}
        {/* Named, because a bare "×0.7" means nothing until you know what
            it is; and a way into the dialog that sets it, where the row
            can be edited. */}
        {showScoringBadge && (readOnly ? (
          <Badge variant="outline" className="font-normal" data-testid="race-scoring-badge">
            Scoring: {scoringOptionsSummary(race)}
          </Badge>
        ) : (
          <Badge asChild variant="outline" className="font-normal">
            <button
              type="button"
              tabIndex={-1}
              data-testid="race-scoring-badge"
              title="Scoring options"
              className="cursor-pointer hover:bg-accent hover:text-accent-foreground"
              onClick={(e) => { e.stopPropagation(); setScoringOptionsOpen(true); }}
            >
              Scoring: {scoringOptionsSummary(race)}
            </button>
          </Badge>
        ))}
        {waitingCount > 0 && (
          <Badge className="font-normal" data-testid="race-submissions-badge">
            {waitingCount === 1 ? 'Finish sheet to review' : `${waitingCount} finish sheets to review`}
          </Badge>
        )}
        {showTrackDataBadge && (
          <Badge variant="outline" className="font-normal" data-testid="race-track-data-badge">
            Track data {trackDataCount === rowCount ? trackDataCount : `${trackDataCount}/${rowCount}`}
          </Badge>
        )}
        {/* Conditions earn a badge; the team doesn't. A wind range is the
            thing a scorer scans a race list for, and a row carrying every
            official's name would crowd out the date and finisher count. */}
        {showConditionsBadge && (
          <Badge variant="outline" className="font-normal" data-testid="race-conditions-badge">
            {formatConditions(race.conditions)}
          </Badge>
        )}
      </div>
      {/* Always rendered, even while loading, so the menu keeps its own track. */}
      <span
        className={cn(
          'text-sm text-muted-foreground tabular-nums sm:text-right',
          readOnly ? 'max-sm:col-start-2' : 'max-sm:col-start-3',
          hasDetail && 'max-sm:row-start-2',
        )}
      >
        {/* Nothing recorded reads differently from a race where every boat
            was coded: a scheduled race isn't one nobody finished. */}
        {finisherCount !== undefined && (rowCount === 0
          ? 'No results yet'
          : <>{finisherCount} {finisherCount === 1 ? 'finisher' : 'finishers'}</>
        )}
      </span>
      {!readOnly && (
        <div className="flex justify-end self-center max-sm:row-span-2">
          <DropdownMenu open={actionsOpen} onOpenChange={setActionsOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                tabIndex={-1}
                aria-label={`Actions for Race ${race.raceNumber}`}
                onClick={(e) => e.stopPropagation()}
              >
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            {/* Back to the row, not to the trigger: the trigger is out of the
                tab order, so leaving focus on it strands the keyboard between
                the row's keys and the page's. */}
            <DropdownMenuContent
              align="end"
              onClick={(e) => e.stopPropagation()}
              onCloseAutoFocus={(e) => { e.preventDefault(); rowElRef.current?.focus(); }}
            >
              {onInsert && (
                <>
                  <DropdownMenuItem onClick={() => onInsert('above')}>
                    Insert race above
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onInsert('below')}>
                    Insert race below
                  </DropdownMenuItem>
                </>
              )}
              {scoringOptionsGated && (
                <DropdownMenuItem onClick={() => setScoringOptionsOpen(true)}>
                  Scoring options…
                </DropdownMenuItem>
              )}
              {raceRecordGated && (
                <DropdownMenuItem onClick={() => setRaceRecordOpen(true)}>
                  Race record…
                </DropdownMenuItem>
              )}
              {(onInsert || scoringOptionsGated || raceRecordGated) && <DropdownMenuSeparator />}
              <DropdownMenuItem variant="destructive" onClick={handleDelete}>
                <Trash2 />
                Delete race…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {/* Stop the row's own click handler from navigating away underneath the
          open dialog. `contents` keeps this wrapper out of the row's layout:
          the dialogs portal out, so as a box it would be an empty flex item
          that pushes the row's buttons off its right edge. */}
      <div className="contents" onClick={(e) => e.stopPropagation()}>
        <RaceScoringOptionsDialog
          race={race}
          open={scoringOptionsOpen}
          onOpenChange={setScoringOptionsOpen}
          onSave={async ({ discardPolicy, pointsMultiplier }) => {
            await saveRace.mutateAsync({
              ...race,
              discardPolicy: discardPolicy === 'normal' ? undefined : discardPolicy,
              pointsMultiplier: pointsMultiplier === 1 ? undefined : pointsMultiplier,
            });
          }}
        />
        <RaceMetadataDialog
          race={race}
          open={raceRecordOpen}
          onOpenChange={setRaceRecordOpen}
          onSave={async ({ conditions, officials }) => {
            await saveRace.mutateAsync({ ...race, conditions, officials });
          }}
        />
      </div>
    </div>
  );
}

/** A race-day heading in the race list, or nothing between races of one day. */
export function RaceDayHeading({ label }: { label: string | null }) {
  if (!label) return null;
  return (
    <h3 className="bg-muted/50 px-4 py-1.5 text-xs font-medium text-muted-foreground">{label}</h3>
  );
}
