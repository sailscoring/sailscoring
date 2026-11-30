'use client';

import { Fragment, use, useMemo, useRef, useEffect, useState } from 'react';
import { raceRepo } from '@/lib/api-repository';
import { useSeries } from '@/hooks/use-series';
import { WRITE_FAILURE_NOTICE_MS, useNotice } from '@/components/notice';
import { useSeriesReadOnly } from '@/components/series-read-only';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { useFeatures } from '@/components/features-provider';
import {
  useGenerateRaces,
  useRacesBySeries,
  useReorderRaces,
} from '@/hooks/use-races';
import { useFleetsBySeries } from '@/hooks/use-fleets';
import { useCompetitorsBySeries } from '@/hooks/use-competitors';
import { useRaceStartsBySeries } from '@/hooks/use-race-starts';
import { useFinishesBySeries } from '@/hooks/use-finishes';
import { LastFinisherStrip } from '@/components/last-finisher-strip';
import {
  useSubSeriesBySeries,
} from '@/hooks/use-sub-series';
import { Button } from '@/components/ui/button';
import { SortableList } from '@/components/ui/sortable-list';
import type { Race, SubSeries } from '@/lib/types';
import { log } from '@/lib/debug';
import { useShortcutHelp, useShortcuts } from '@/hooks/use-keyboard-shortcut';
import { useRovingFocus } from '@/hooks/use-roving-focus';
import { describeWriteFailure } from '@/lib/write-failure';
import { nextRaceDate } from '@/lib/race-schedule';
import { groupRacesBySubSeries } from '@/lib/scoring';
import { type RaceSenseImportHandle } from '@/components/racesense-import';
import { ScheduleImport, type ScheduleImportHandle } from '@/components/schedule-import';
import { planImportedRaces, type ImportedRace } from '@/lib/schedule-import';
import { raceDayHeadings } from '@/lib/race-days';
import { RaceDayHeading, RaceRow } from '@/components/races/race-row';
import { AddRaceMenu } from '@/components/races/add-race-menu';
import { NewRaceDialog } from '@/components/races/new-race-dialog';
import { GenerateRacesDialog } from '@/components/races/generate-races-dialog';
import { SubSeriesDialog } from '@/components/races/sub-series-dialog';
import { SubSeriesList } from '@/components/races/sub-series-list';
import { RaceSenseImportButton } from '@/components/races/racesense-import-button';

export default function RacesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: seriesId } = use(params);
  const { can } = useWorkspacePermissions();
  const { show, dismissError } = useNotice();
  const { has } = useFeatures();
  // Race-day operations: archived series and roles without score view-only.
  const readOnly = useSeriesReadOnly() || !can('score');
  // Sub-series gestures restructure the series, so they follow the
  // series-configuration permission, not the race-day one.
  const canManageBlocks = !useSeriesReadOnly() && can('manage-series');
  const subSeriesEnabled = has('sub-series');
  const { data: races } = useRacesBySeries(seriesId);
  const dayHeadings = useMemo(() => races && raceDayHeadings(races), [races]);
  const { data: series } = useSeries(seriesId);
  const { data: fleets } = useFleetsBySeries(seriesId);
  const { data: subSeriesList } = useSubSeriesBySeries(seriesId);
  const generateRaces = useGenerateRaces(seriesId);
  const reorderRaces = useReorderRaces(seriesId);
  const didAutoFocus = useRef(false);
  const raceIds = useMemo(() => (races ?? []).map((r) => r.id), [races]);
  const {
    containerRef: raceListRef,
    rowProps: raceRowProps,
    focusActive: focusRaceList,
    focusIndexAfterChange: focusRaceAfterChange,
  } = useRovingFocus<HTMLDivElement>(raceIds);
  const raceSenseRef = useRef<RaceSenseImportHandle>(null);
  const scheduleImportRef = useRef<ScheduleImportHandle>(null);

  // The New race dialog (a handicap series with a start sequence asks for the
  // first gun). `insertAt` null appends; a number splices the race in at
  // that index (Insert race above / below).
  const [showNewRaceDialog, setShowNewRaceDialog] = useState(false);
  const [insertAt, setInsertAt] = useState<number | null>(null);
  // Local in-flight guard for Add race. Covers the `listBySeries` →
  // `generateRaces.mutateAsync` window where the mutation's own `isPending`
  // is still false, so a double click can't create two races.
  const [addingRace, setAddingRace] = useState(false);
  const [showGenerateDialog, setShowGenerateDialog] = useState(false);
  // The sub-series editor. `editingSubSeries` null while open = create.
  const [showSubSeriesDialog, setShowSubSeriesDialog] = useState(false);
  const [editingSubSeries, setEditingSubSeries] = useState<SubSeries | null>(null);
  // Bumped each time a dialog opens, so it remounts fresh rather than
  // carrying over what was typed into it last time.
  const [dialogKey, setDialogKey] = useState(0);

  // The last-finisher recency strip (results-status feature) needs the whole
  // series' finishes; so does the RaceSense import, to tell a race that's
  // already been entered from one that hasn't. Only fetched while one of the
  // two gates is on.
  const showResultsStatus = has('results-status');
  const raceSenseEnabled = has('racesense-import') && !readOnly;
  const scheduleImportEnabled = has('schedule-import') && !readOnly;
  const { data: allFinishes } = useFinishesBySeries(seriesId, {
    enabled: showResultsStatus || raceSenseEnabled,
  });
  const { data: competitors } = useCompetitorsBySeries(seriesId);
  const { data: raceStarts } = useRaceStartsBySeries(seriesId, {
    enabled: raceSenseEnabled,
  });
  const isHandicap = series?.scoringMode === 'handicap';
  const startSequence = series?.defaultStartSequence;
  const hasStartSequence = startSequence && startSequence.length > 0;

  // Sub-series (named selections of races), with their resolved race lists for
  // the count display. Shown whenever any exist, even if the feature is later
  // switched off; the gate controls creation/editing.
  const blocks =
    subSeriesList && subSeriesList.length > 0 && races
      ? groupRacesBySubSeries(subSeriesList, races)
      : null;

  // Whether new races get the default start sequence's starts: a handicap
  // series with a sequence set.
  const usesStartSequence = Boolean(isHandicap && hasStartSequence);
  const existingCount = races?.length ?? 0;

  // Move a race one place earlier (-1) or later (+1) in the series, renumbering
  // to match. Backs the Alt+↑/↓ row shortcut and reuses the drag reorder path.
  function nudgeRace(raceId: string, direction: -1 | 1) {
    if (!races) return;
    const ids = races.map((r) => r.id);
    const idx = ids.indexOf(raceId);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= ids.length) return;
    const next = [...ids];
    [next[idx], next[target]] = [next[target], next[idx]];
    reorderRaces.mutate(next);
  }

  // Insert a race at a position. A handicap series with a default start
  // sequence asks for the first gun the way New race does, and generates the
  // starts: inserting mid-series is exactly the case where the sequence
  // should match the races either side of it, and rebuilding one by hand
  // from the race-entry page is the long way round.
  async function insertRaceAt(index: number) {
    if (!races || addingRace) return;
    if (usesStartSequence) {
      openNewRaceDialog(index);
      return;
    }
    await insertPlainRaceAt(index);
  }

  /**
   * Report a failed add/insert on the notice banner. The writes inside these
   * handlers put themselves there, but the read each one starts with doesn't,
   * and a gesture that dies on that read is just as invisible: the scorer
   * pressed Add race and no race appeared. Re-showing an error the banner is
   * already carrying costs nothing — there is only ever one banner.
   */
  function reportAddFailure(err: unknown) {
    show({
      tone: 'error',
      message: describeWriteFailure(err),
      dismissAfterMs: WRITE_FAILURE_NOTICE_MS,
      error: err,
    });
  }

  // Create the race appended, then reorder with its id spliced into place so
  // the tail renumbers.
  async function insertPlainRaceAt(index: number) {
    if (!races || addingRace) return;
    setAddingRace(true);
    try {
      const newId = crypto.randomUUID();
      // Dated from the races the new one lands after — or, inserting above
      // the first race, from that first race.
      const before = index > 0 ? races.slice(0, index) : races.slice(0, 1);
      await generateRaces.mutateAsync({
        races: [{
          id: newId,
          seriesId,
          // The server numbers an appended race from the series' current
          // max; this is only an ordering hint.
          raceNumber: races.length + 1,
          name: null,
          date: nextRaceDate(series, before),
          createdAt: Date.now(),
        }],
        starts: [],
      });
      const ids = races.map((r) => r.id);
      ids.splice(index, 0, newId);
      // Focus follows the new row rather than staying on the one the menu was
      // opened from, which is now a row later.
      focusRaceAfterChange(index);
      await reorderRaces.mutateAsync(ids);
    } catch (err) {
      reportAddFailure(err);
    } finally {
      setAddingRace(false);
    }
  }

  // Auto-focus the first row when the list first loads. Fires once per mount,
  // so `l` below rather than this is what gets you back in after an action
  // has moved focus elsewhere.
  useEffect(() => {
    if (didAutoFocus.current || !races?.length) return;
    didAutoFocus.current = true;
    focusRaceList();
  }, [races, focusRaceList]);

  useShortcuts([
    {
      key: 'n',
      description: 'Add race',
      section: 'Races',
      // Same series-row wait as the button: the branch is decided from it.
      when: () => !readOnly && series !== undefined,
      handler: handleAddRaceClick,
    },
    {
      key: 'm',
      description: 'Add multiple races',
      section: 'Races',
      when: () => !readOnly,
      handler: openGenerateDialog,
    },
    {
      key: 't',
      description: 'Import a race schedule',
      section: 'Races',
      when: () => scheduleImportEnabled && series !== undefined,
      handler: () => scheduleImportRef.current?.trigger(),
    },
    {
      key: 'i',
      description: 'Import finishes from RaceSense',
      section: 'Races',
      when: () => raceSenseEnabled,
      handler: () => raceSenseRef.current?.trigger(),
    },
    {
      key: 'I',
      displayKeys: ['Shift+I'],
      description: 'Read finishes from the RaceSense player',
      section: 'Races',
      when: () => raceSenseEnabled,
      handler: () => raceSenseRef.current?.triggerPlayer(),
    },
    {
      key: 'l',
      description: 'Jump to the race list',
      section: 'Races',
      when: () => (races?.length ?? 0) > 0,
      handler: () => focusRaceList(),
    },
  ]);
  // Row-level keys bound on the focused race row itself.
  useShortcutHelp([
    { key: '↵', description: 'Open focused race', section: 'Races' },
    { key: 'a', description: 'Actions for focused race', section: 'Races' },
    { key: 'd', description: 'Delete focused race', section: 'Races' },
    { key: 'Alt+↑ / Alt+↓', description: 'Move focused race earlier / later', section: 'Races' },
  ]);

  async function handleAddRaceScratch() {
    if (addingRace) return;
    setAddingRace(true);
    try {
      const existingRaces = await raceRepo.listBySeries(seriesId);
      // Inserting: dated from the races the new one lands after — or, going
      // in above the first race, from that first race.
      const datedFrom = insertAt === null
        ? existingRaces
        : insertAt > 0 ? existingRaces.slice(0, insertAt) : existingRaces.slice(0, 1);
      const race: Race = {
        id: crypto.randomUUID(),
        seriesId,
        // Hint only — the server assigns the authoritative number.
        raceNumber: existingRaces.length + 1,
        name: null,
        date: nextRaceDate(series, datedFrom),
        createdAt: Date.now(),
      };
      log('races', 'adding', race);
      await generateRaces.mutateAsync({ races: [race], starts: [] });
    } catch (err) {
      reportAddFailure(err);
    } finally {
      setAddingRace(false);
    }
  }

  function handleAddRaceClick() {
    if (usesStartSequence) {
      openNewRaceDialog(null);
    } else {
      handleAddRaceScratch();
    }
  }

  function openNewRaceDialog(at: number | null) {
    setInsertAt(at);
    setDialogKey((k) => k + 1);
    setShowNewRaceDialog(true);
  }

  function openGenerateDialog() {
    setDialogKey((k) => k + 1);
    setShowGenerateDialog(true);
  }

  // Append a spreadsheet schedule's races with their starts, in one call so
  // they land together or not at all. Throws for the import dialog to report.
  async function handleImportSchedule(imported: ImportedRace[]) {
    const { races: newRaces, starts } = planImportedRaces(imported, seriesId, existingCount);
    log('races', 'importing schedule', { count: newRaces.length, starts: starts.length });
    try {
      await generateRaces.mutateAsync({ races: newRaces, starts, source: 'schedule' });
    } catch (err) {
      dismissError(err);
      throw err;
    }
  }

  function openSubSeriesDialog(ss: SubSeries | null) {
    setEditingSubSeries(ss);
    setDialogKey((k) => k + 1);
    setShowSubSeriesDialog(true);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {races === undefined
            ? 'Loading…'
            : `${races.length} race${races.length === 1 ? '' : 's'}`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {subSeriesEnabled && canManageBlocks && races !== undefined && races.length > 0 && (
            <Button variant="outline" onClick={() => openSubSeriesDialog(null)}>
              New sub-series
            </Button>
          )}
          {raceSenseEnabled && (
            <RaceSenseImportButton
              ref={raceSenseRef}
              seriesId={seriesId}
              series={series}
              races={races}
              raceStarts={raceStarts}
              fleets={fleets}
              competitors={competitors}
              finishes={allFinishes}
            />
          )}
          {!readOnly && (
            <AddRaceMenu
              onAddRace={handleAddRaceClick}
              onGenerate={openGenerateDialog}
              onImportSchedule={
                scheduleImportEnabled ? () => scheduleImportRef.current?.trigger() : undefined
              }
              // Also wait for the series row: the handicap branch (start-time
              // dialog) versus the scratch branch (create immediately) is
              // decided from it, so a click before it loads would silently
              // create a race with no start sequence.
              disabled={addingRace || series === undefined}
            />
          )}
          {scheduleImportEnabled && (
            <ScheduleImport
              ref={scheduleImportRef}
              fleets={fleets ?? []}
              startSequence={startSequence ?? []}
              untimedSequenceWhenNoStarts={usesStartSequence}
              existingCount={existingCount}
              onConfirm={handleImportSchedule}
              describeFailure={describeWriteFailure}
            />
          )}
        </div>
      </div>

      {races !== undefined && races.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No races yet. Add the first race above.
        </p>
      )}

      {showResultsStatus && series && races && allFinishes && (
        <LastFinisherStrip
          series={series}
          races={races}
          finishes={allFinishes}
          raceStarts={raceStarts ?? []}
        />
      )}

      {/* Sub-series: named selections of races, each scored on its own. */}
      {blocks && blocks.length > 0 && (
        <SubSeriesList
          seriesId={seriesId}
          blocks={blocks}
          subSeriesList={subSeriesList}
          canManage={canManageBlocks}
          onEdit={openSubSeriesDialog}
        />
      )}

      {races !== undefined && races.length > 0 && dayHeadings && (
        // One bordered list rather than a stack of cards: a series runs to
        // dozens of races, and a card each spends a screen on a handful.
        <div className="divide-y overflow-hidden rounded-lg border bg-card" ref={raceListRef}>
          {readOnly ? (
            races.map((race, index) => (
              <Fragment key={race.id}>
                <RaceDayHeading label={dayHeadings[index]} />
                <RaceRow
                  race={race}
                  seriesId={seriesId}
                  rovingProps={raceRowProps(race.id)}
                />
              </Fragment>
            ))
          ) : (
            <SortableList items={races} onReorder={(orderedIds) => reorderRaces.mutate(orderedIds)}>
              {(race, { ref, style, handleProps }) => {
                const index = races.findIndex((r) => r.id === race.id);
                return (
                  <>
                    <RaceDayHeading label={dayHeadings[index]} />
                    <RaceRow
                      race={race}
                      seriesId={seriesId}
                      rowRef={ref}
                      rowStyle={style}
                      dragHandle={handleProps}
                      rovingProps={raceRowProps(race.id)}
                      onNudge={(direction) => nudgeRace(race.id, direction)}
                      onInsert={(position) => insertRaceAt(position === 'above' ? index : index + 1)}
                      // The row that takes this one's place keeps the focus; a
                      // confirm dialog would otherwise restore it to an element
                      // that has just unmounted, i.e. to <body>.
                      onDeleted={() => focusRaceAfterChange(index)}
                    />
                  </>
                );
              }}
            </SortableList>
          )}
        </div>
      )}

      <NewRaceDialog
        key={`new-race-${dialogKey}`}
        seriesId={seriesId}
        series={series}
        fleets={fleets}
        insertAt={insertAt}
        open={showNewRaceDialog}
        onOpenChange={(open) => { if (!open) { setShowNewRaceDialog(false); setInsertAt(null); } }}
        onInserted={focusRaceAfterChange}
      />
      <GenerateRacesDialog
        key={`generate-${dialogKey}`}
        seriesId={seriesId}
        series={series}
        races={races}
        open={showGenerateDialog}
        onOpenChange={setShowGenerateDialog}
      />
      <SubSeriesDialog
        key={`sub-series-${dialogKey}`}
        seriesId={seriesId}
        series={series}
        races={races}
        fleets={fleets}
        competitors={competitors}
        subSeriesList={subSeriesList}
        editing={editingSubSeries}
        open={showSubSeriesDialog}
        onOpenChange={setShowSubSeriesDialog}
      />
    </div>
  );
}
