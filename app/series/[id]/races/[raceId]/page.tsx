'use client';

import { highPointOf, pointsSystemFields } from '@/lib/high-point';
import { HighPointRaceLine } from '@/components/race-entry/high-point-race-line';
import { use, useState, useRef, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useIsMutating, useQueryClient } from '@tanstack/react-query';
import { RowConflictDialog } from '@/components/row-conflict-dialog';
import { useFinishConflictDialog } from '@/hooks/use-finish-conflict-dialog';
import { useFinishInput } from '@/hooks/use-finish-input';
import { useFinishRowOps } from '@/hooks/use-finish-row-ops';
import { useStartCheckIn } from '@/hooks/use-start-check-in';
import { seriesRowMutationKey, useSeries } from '@/hooks/use-series';
import { competitorRowMutationKey, useCompetitorsBySeries, useUpdateCompetitorsField } from '@/hooks/use-competitors';
import { useFleetsBySeries } from '@/hooks/use-fleets';
import { useRace, useRacesBySeries, useSaveRaceFields } from '@/hooks/use-races';
import { useSeriesReadOnly } from '@/components/series-read-only';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import {
  useDeleteFinish,
  useFinishCachePatch,
  useFinishesByRace,
  useSaveFinish,
  useSaveFinishes,
} from '@/hooks/use-finishes';
import { useRaceStartsByRace, useRaceStartsBySeries } from '@/hooks/use-race-starts';
import { useSplitFleetState } from '@/hooks/use-split-fleets';
import { boatsOutsideCompanionRace, resolveVocabulary, stageRaceLabel } from '@/lib/split-fleets';
import { competitorsInRace, raceFleetIds, withRaceSailNumbers } from '@/lib/race-membership';
import type { Competitor, Fleet, Race, RaceStart } from '@/lib/types';
import {
  defaultEnabledCompetitorFields,
  DEFAULT_PRIMARY_PERSON_LABEL,
  PRIMARY_PERSON_LABEL_TEXT,
} from '@/lib/competitor-fields';
import { Badge } from '@/components/ui/badge';
import {
  deriveFinishState,
  deriveNonFinishers,
  finishedCompetitorIds,
} from '@/lib/finish-entry';
import { useCsvFinishImport } from '@/hooks/use-csv-finish-import';
import { isInputFocused, useGlobalKeyDown, useShortcutHelp } from '@/hooks/use-keyboard-shortcut';
import { useFeatures } from '@/components/features-provider';
import { type FinishSheetImportHandle } from '@/components/finish-sheet-import';
import { RaceEntryHeader } from '@/components/race-entry/race-entry-header';
import { RaceLastFinisher } from '@/components/race-entry/race-last-finisher';
import { RaceScoringOptions } from '@/components/race-entry/race-scoring-options';
import { RaceMetadata } from '@/components/race-entry/race-metadata';
import { RaceSwitcher } from '@/components/race-entry/race-switcher';
import { RaceEntryTabs } from '@/components/race-entry/race-entry-tabs';
import { adjacentRaces } from '@/lib/race-navigation';
import {
  RaceStartsSection,
  type RaceStartsSectionHandle,
} from '@/components/race-entry/race-starts-section';
import {
  PenaltyEditorController,
  type PenaltyEditorHandle,
} from '@/components/race-entry/penalty-editor-controller';
import {
  RedressController,
  type RedressControllerHandle,
  type RedressPoolRace,
} from '@/components/race-entry/redress-controller';
import {
  ResolveUnknownController,
  type ResolveUnknownHandle,
} from '@/components/race-entry/resolve-unknown-controller';
import { CheckInTab } from '@/components/check-in-tab';
import { FinishSubmissionsPanel } from '@/components/race-entry/finish-submissions-panel';
import { RaceVoiceRecordings } from '@/components/voice/race-recordings';
import { FinishTab, type RaceFleetControls } from '@/components/finish-tab';
import { queryKeys } from '@/hooks/query-keys';
import { RatingsTab } from '@/components/ratings-tab';
import { RaceFleetsSection } from '@/components/race-fleets-section';
import { fleetChangeFor, setFleetInRace, withRaceFleets } from '@/lib/race-fleets';
import { SeriesTabFallback } from '@/components/series-tab-fallback';

/** One empty list, so a page still loading its fleets doesn't redo its work. */
const NO_FLEETS: readonly Fleet[] = [];

export default function ResultEntryPage({
  params,
}: {
  params: Promise<{ id: string; raceId: string }>;
}) {
  const { id: seriesId, raceId } = use(params);
  const router = useRouter();

  const { data: storedCompetitors } = useCompetitorsBySeries(seriesId);
  const { data: series } = useSeries(seriesId);
  const enabledCompetitorFields =
    series?.enabledCompetitorFields ?? defaultEnabledCompetitorFields();
  const showCrew = enabledCompetitorFields.includes('crewName');
  const primaryFieldLabel =
    PRIMARY_PERSON_LABEL_TEXT[series?.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL];
  const { data: race } = useRace(raceId);
  const { data: savedFinishes } = useFinishesByRace(raceId);
  const { data: fleets } = useFleetsBySeries(seriesId);
  const { data: allSeriesRaces } = useRacesBySeries(seriesId);
  const { data: raceStartsData } = useRaceStartsByRace(raceId);
  const raceStarts = useMemo(() => raceStartsData ?? [], [raceStartsData]);
  // The competitors as this race sees them: each carries its fleets in this
  // race (a two-handed boat sailing it crewed is out of Two-Handed here), and
  // at a championship that draws boats for each fleet, the sail number of the
  // boat she sails here, which is the number the race committee hails and the
  // one every matcher below looks for. Only for matching and display: a
  // competitor is saved from `storedCompetitors`, never from this list.
  const competitors = useMemo(
    () => storedCompetitors && withRaceSailNumbers(withRaceFleets(storedCompetitors, race ?? undefined), raceStarts),
    [storedCompetitors, race, raceStarts],
  );
  const { has } = useFeatures();
  const { data: sfState } = useSplitFleetState(seriesId, { enabled: has('split-fleets') });
  // A split-fleet companion race is not for the medal boats: they are still
  // assigned to the fleet it is sailed in, but have left its racing. They are
  // kept off this sheet's browsable surfaces, and typing one's sail number is
  // refused with the reason.
  const outsideRace = useMemo(
    () =>
      boatsOutsideCompanionRace({
        raceStarts,
        rounds: sfState?.rounds ?? [],
        competitors: competitors ?? [],
      }),
    [raceStarts, sfState, competitors],
  );

  // Scope the browsable surfaces to the boats actually in this race: those in
  // a fleet with a start (timed or membership-only). With no starts recorded
  // every fleet is implied, so this is the full series list. Drives the
  // nonFinishers list (the finish autocomplete suggestions and — crucially —
  // the implicit-DNC rows), the check-in tab, and the ratings tab, so boats in
  // fleets that didn't start this race no longer flood the sheet. Exact-sail
  // entry still resolves against the full list (see useFinishInput below).
  // Excluded boats are on the list but not entrants: they are no one's
  // non-finisher, so they leave every browsable surface here and gather in
  // the finish tab's own Excluded group instead. Exact-sail entry still finds
  // them and offers to include the boat (see useFinishInput below).
  const inRaceCompetitors = useMemo(
    () =>
      competitorsInRace(
        (competitors ?? []).filter((c) => !c.excluded && !outsideRace.has(c.id)),
        raceStarts,
      ),
    [competitors, raceStarts, outsideRace],
  );
  const excludedInRace = useMemo(
    () => competitorsInRace((competitors ?? []).filter((c) => c.excluded), raceStarts),
    [competitors, raceStarts],
  );
  const updateCompetitorsField = useUpdateCompetitorsField();
  const includeCompetitor = (c: Competitor) =>
    updateCompetitorsField.mutateAsync({
      seriesId,
      ids: [c.id],
      patch: { field: 'excluded', value: false },
    });
  // The fleets with a start in this race — scopes the finish-tab fleet badges
  // to the sheet being entered, so a multi-fleet boat isn't tagged with fleets
  // that aren't racing here (#327). Empty when no starts are recorded.
  const raceFleets = useMemo(() => raceFleetIds(raceStarts), [raceStarts]);

  const saveFinish = useSaveFinish();
  const saveFinishes = useSaveFinishes();
  const deleteFinish = useDeleteFinish();
  // Every header edit goes through this rather than spreading the render's
  // `race`, so two quick edits don't write each other's stale fields back.
  const saveRaceFields = useSaveRaceFields(raceId);
  // Counted into the autosave badge below — these fire from the resolve
  // dialog, which owns its own mutations rather than the page's.
  const competitorSavesInFlight = useIsMutating({ mutationKey: competitorRowMutationKey });
  const seriesSavesInFlight = useIsMutating({ mutationKey: seriesRowMutationKey });
  const { can } = useWorkspacePermissions();
  // Finish entry is a race-day operation: archived series and roles without
  // score view-only.
  const readOnly = useSeriesReadOnly() || !can('score');
  const patchCache = useFinishCachePatch(raceId);

  // Source of truth: every visible "view model" derives from savedFinishes.
  // No parallel useState collections + Save button — each interaction writes
  // through to the server immediately (ADR-008 Phase 6).
  const derived = useMemo(
    () => deriveFinishState(savedFinishes ?? []),
    [savedFinishes],
  );
  const { finishingOrder, finishByCompetitorId } = derived;

  // What the redress dialog's pool pickers offer: every series race, named
  // the way the scorer knows it — the stage race and fleet on a split-fleet
  // series ("Q6 Gold"), the race name or number otherwise — with the fleets
  // its starts declared, so the dialog can put the boat's own races first.
  const { data: seriesStarts } = useRaceStartsBySeries(seriesId);
  const redressPoolRaces = useMemo<RedressPoolRace[]>(() => {
    const startsByRace = new Map<string, RaceStart[]>();
    for (const s of seriesStarts ?? []) {
      const list = startsByRace.get(s.raceId);
      if (list) list.push(s);
      else startsByRace.set(s.raceId, [s]);
    }
    const fleetNameById = new Map((fleets ?? []).map((f) => [f.id, f.name]));
    const config = sfState?.config ?? null;
    return (allSeriesRaces ?? []).map((r) => {
      const starts = startsByRace.get(r.id) ?? [];
      // A race is one start sequence, so it can hold several stage races
      // (Gold F2 + Silver F1): label each and join them.
      const stageParts = config
        ? [...new Set(
            starts
              .filter((s) => s.stage && s.stageRaceNumber != null)
              .sort((a, b) => (a.stageRaceNumber ?? 0) - (b.stageRaceNumber ?? 0))
              .map((s) => {
                const names = s.fleetIds
                  .map((fid) => fleetNameById.get(fid))
                  .filter(Boolean)
                  .join(' + ');
                return `${stageRaceLabel(config, s.stage!, s.stageRaceNumber!)}${names ? ` ${names}` : ''}`;
              }),
          )]
        : [];
      return {
        id: r.id,
        label: stageParts.length ? stageParts.join(' · ') : r.name || `R${r.raceNumber}`,
        fleetIds: [...new Set(starts.flatMap((s) => s.fleetIds))],
      };
    });
  }, [allSeriesRaces, seriesStarts, sfState, fleets]);

  const [activeTab, setActiveTab] = useState<'finish' | 'checkin' | 'ratings'>('finish');
  const [scoringOptionsOpen, setScoringOptionsOpen] = useState(false);
  const [raceRecordOpen, setRaceRecordOpen] = useState(false);
  const finishSheetImportRef = useRef<FinishSheetImportHandle>(null);
  const startsRef = useRef<RaceStartsSectionHandle>(null);
  const penaltyRef = useRef<PenaltyEditorHandle>(null);
  const redressRef = useRef<RedressControllerHandle>(null);
  const resolveRef = useRef<ResolveUnknownHandle>(null);

  const conflictDialog = useFinishConflictDialog({
    raceId,
    competitors,
    finishingOrder,
    saveFinish,
    deleteFinish,
  });

  const fleetById = new Map((fleets ?? []).map((f) => [f.id, f]));
  const isHandicapSeries = series?.scoringMode === 'handicap';
  // The fleets a boat can be moved in or out of race by race: split-fleet
  // rounds manage their own fleets' membership.
  const changeableFleets = useMemo(() => (fleets ?? []).filter((f) => !f.splitRoundId), [fleets]);
  const showRaceFleets = has('race-fleet-membership') && changeableFleets.length > 1;
  const queryClient = useQueryClient();
  // The finish sheet's view of the same: a fleet a boat is out of is struck
  // through on its badges whether or not the gate is on (the race scores it
  // either way), and with the gate on the row menu toggles each fleet.
  const finishRaceFleets = useMemo((): RaceFleetControls | undefined => {
    if (!storedCompetitors || (!showRaceFleets && !race?.fleetChanges?.length)) return undefined;
    const storedById = new Map(storedCompetitors.map((c) => [c.id, c]));
    const changeable = new Set(changeableFleets.map((f) => f.id));
    return {
      droppedOf: (id) => fleetChangeFor(race ?? undefined, id)?.drop ?? [],
      toggleableOf: (id) => {
        const c = storedById.get(id);
        if (!c) return [];
        return [...new Set([...c.fleetIds, ...(fleetChangeFor(race ?? undefined, id)?.add ?? [])])].filter((f) =>
          changeable.has(f),
        );
      },
      setInFleet:
        showRaceFleets && !readOnly
          ? (id, fleetId, inFleet) => {
              const c = storedById.get(id);
              if (!c) return;
              const current = queryClient.getQueryData<Race | null>(queryKeys.races.detail(raceId));
              void saveRaceFields({ fleetChanges: setFleetInRace(current?.fleetChanges, c, fleetId, inFleet) });
            }
          : undefined,
    };
  }, [storedCompetitors, showRaceFleets, race, changeableFleets, readOnly, queryClient, raceId, saveRaceFields]);
  // The race fleets section lists every boat that could be on the sheet,
  // by its series fleets or by this race's, so a boat taken out of its only
  // racing fleet stays on the list to be put back.
  const raceFleetCompetitors = useMemo(() => {
    if (!showRaceFleets || !storedCompetitors || !competitors) return [];
    const inRaceIds = new Set(inRaceCompetitors.map((c) => c.id));
    const bySeriesFleets = new Set(
      competitorsInRace(storedCompetitors.filter((c) => !c.excluded && !outsideRace.has(c.id)), raceStarts).map((c) => c.id),
    );
    return storedCompetitors.filter((c) => inRaceIds.has(c.id) || bySeriesFleets.has(c.id));
  }, [showRaceFleets, storedCompetitors, competitors, inRaceCompetitors, outsideRace, raceStarts]);
  // Starts are available to handicap series (for gun times) and to any
  // multi-fleet series (to declare, via membership-only starts, which fleets
  // are in a race — the scoping signal #226 relies on).
  const canManageStarts = isHandicapSeries || (fleets?.length ?? 0) > 1;

  const finishedIds = finishedCompetitorIds(finishingOrder);
  const nonFinishers = deriveNonFinishers(
    inRaceCompetitors,
    finishedIds,
    derived.nonFinisherCodes,
    savedFinishes,
  );

  const rowOps = useFinishRowOps({
    raceId,
    derived,
    saveFinish,
    deleteFinish,
    patchCache,
  });
  const finishInput = useFinishInput({
    raceId,
    isHandicapSeries,
    finishRecording: race?.finishRecording,
    // Full list: exact-sail resolution still finds any boat, so a scorer can
    // force-enter one outside the started fleets (and the handicap "no start"
    // block still fires). Browsable surfaces below are scoped via nonFinishers.
    competitors: competitors ?? [],
    fleetById,
    raceStarts,
    notInRace:
      outsideRace.size > 0 && sfState?.config
        ? {
            ids: outsideRace,
            reason: `is in the ${resolveVocabulary(sfState.config).stages.medal.fleetNoun} — this race is for the boats outside it`,
          }
        : undefined,
    derived,
    nonFinishers,
    finishedIds,
    saveFinish,
    patchCache,
    commitOrderChange: rowOps.commitOrderChange,
    flashRow: rowOps.flashRow,
    ready: race != null && competitors != null,
    onIncludeCompetitor: readOnly ? undefined : includeCompetitor,
  });

  const { presentCount, effectivelyPresent, toggleStartPresent } = useStartCheckIn({
    raceId,
    competitors: inRaceCompetitors,
    savedFinishes,
    finishedIds,
    saveFinish,
    deleteFinish,
  });

  const applyCsvImport = useCsvFinishImport({
    raceId,
    savedFinishes,
    saveFinishes,
    deleteFinish,
    patchCache,
    onApplied: finishInput.reset,
  });

  // No isDirty / leave-confirm — every interaction persists immediately.
  function leave() {
    router.push(`/series/${seriesId}/races`);
  }

  const orderedRaces = allSeriesRaces ?? [];
  const { prev: prevRace, next: nextRace } = adjacentRaces(orderedRaces, raceId);
  function goToRace(id: string) {
    router.push(`/series/${seriesId}/races/${id}`);
  }

  // Esc to leave; c to toggle check-in tab; s to add a start; i to import;
  // o for the per-race scoring options; r for the race record.
  // A raw handler rather than useShortcuts: the conditions mix tab state,
  // fleet shape, and feature gates per key. The help rows register below.
  useGlobalKeyDown((e) => {
    if (e.key === 'Escape' && !isInputFocused()) {
      e.preventDefault();
      leave();
    } else if (e.key === 'c' && !isInputFocused()) {
      e.preventDefault();
      setActiveTab((t) => t === 'checkin' ? 'finish' : 'checkin');
    } else if (
      e.key === 's' &&
      !isInputFocused() &&
      canManageStarts
    ) {
      e.preventDefault();
      startsRef.current?.openAddStart();
    } else if (
      e.key === 'i' &&
      has('csv-finish-import') &&
      !isInputFocused() &&
      activeTab === 'finish'
    ) {
      e.preventDefault();
      finishSheetImportRef.current?.trigger();
    } else if (
      e.key === 'o' &&
      has('race-scoring-options') &&
      !isInputFocused() &&
      !readOnly
    ) {
      e.preventDefault();
      setScoringOptionsOpen(true);
    } else if (
      e.key === 'r' &&
      has('race-management-metadata') &&
      !isInputFocused() &&
      !readOnly
    ) {
      e.preventDefault();
      setRaceRecordOpen(true);
    } else if (e.key === '[' && !isInputFocused() && prevRace) {
      e.preventDefault();
      goToRace(prevRace.id);
    } else if (e.key === ']' && !isInputFocused() && nextRace) {
      e.preventDefault();
      goToRace(nextRace.id);
    }
  });
  useShortcutHelp([
    { key: '↑', displayKeys: ['↑', '↓'], description: 'Navigate autocomplete (incl. record-as-unknown)', section: 'Finish entry' },
    { key: '↵', description: 'Add finisher — a full or unambiguous partial sail number', section: 'Finish entry' },
    { key: '⇧↵', description: 'Record the typed number as an unknown boat', section: 'Finish entry' },
    { key: 'Esc', description: 'Clear input or go back', section: 'Finish entry' },
    { key: 'Tab', description: 'Move between fields', section: 'Finish entry' },
    { key: '[', displayKeys: ['[', ']'], description: 'Previous / next race', section: 'Finish entry' },
    { key: 'c', description: 'Toggle start check-in tab', section: 'Finish entry' },
    ...(has('csv-finish-import')
      ? [{ key: 'i', description: 'Import finish sheet from CSV or Excel', section: 'Finish entry' }]
      : []),
    ...(canManageStarts
      ? [{ key: 's', description: 'Add start (gun time, or fleets-only to scope the race)', section: 'Finish entry' }]
      : []),
    ...(has('race-scoring-options') && !readOnly
      ? [{ key: 'o', description: 'Scoring options for this race (weighting, discard behaviour)', section: 'Finish entry' }]
      : []),
    ...(has('race-management-metadata') && !readOnly
      ? [{ key: 'r', description: 'Race record (conditions, course, who ran the race)', section: 'Finish entry' }]
      : []),
  ]);

  if (race === undefined || competitors === undefined) {
    return <SeriesTabFallback status="loading" />;
  }
  if (race === null) {
    return <p className="text-muted-foreground">Race not found.</p>;
  }

  const competitorMap = new Map(competitors.map((c) => [c.id, c]));
  const showFleetBadge = (fleets ?? []).length > 1 || (fleets ?? []).some((f) => f.name !== 'Default');

  const unknownCount = finishingOrder.filter((e) => e.kind === 'unknown').length;

  // Finish entry writes more than finishes: resolving an unknown sail number
  // records the number on the competitor and switches the series' alternative-
  // numbers field on. Counting only the finish mutations made the badge read
  // "All changes saved" while those were still in flight, so a scorer could
  // close the tab — or navigate to a tab rendering off them — over a write
  // that hadn't landed.
  const isSaving =
    saveFinish.isPending ||
    saveFinishes.isPending ||
    deleteFinish.isPending ||
    competitorSavesInFlight > 0 ||
    seriesSavesInFlight > 0;

  return (
    <div className="space-y-6">
      <RaceEntryHeader
        race={race}
        readOnly={readOnly}
        onSaveName={async (name) => {
          await saveRaceFields({ name });
        }}
        onSaveDate={async (date) => {
          await saveRaceFields({ date });
        }}
        isSaving={isSaving}
        lastFinisher={
          has('results-status') ? (
            <RaceLastFinisher
              race={race}
              finishes={savedFinishes ?? []}
              raceStarts={raceStarts}
              readOnly={readOnly}
              onSave={async (lastFinisherTime) => {
                await saveRaceFields({ lastFinisherTime });
              }}
            />
          ) : undefined
        }
        scoringOptions={
          has('race-scoring-options') ? (
            <RaceScoringOptions
              race={race}
              readOnly={readOnly}
              open={scoringOptionsOpen}
              onOpenChange={setScoringOptionsOpen}
              onSave={async ({ discardPolicy, pointsMultiplier }) => {
                await saveRaceFields({
                  discardPolicy: discardPolicy === 'normal' ? undefined : discardPolicy,
                  pointsMultiplier: pointsMultiplier === 1 ? undefined : pointsMultiplier,
                });
              }}
            />
          ) : undefined
        }
        highPoint={
          series && fleets && highPointOf(series) ? (
            <HighPointRaceLine
              series={series}
              race={race}
              fleets={fleets}
              competitors={inRaceCompetitors}
              finishes={savedFinishes ?? []}
              readOnly={readOnly}
              onMark={async (marked) => {
                if (marked.length > 0) await saveFinishes.mutateAsync(marked);
              }}
            />
          ) : undefined
        }
        raceRecord={
          has('race-management-metadata') ? (
            <RaceMetadata
              race={race}
              readOnly={readOnly}
              open={raceRecordOpen}
              onOpenChange={setRaceRecordOpen}
              onSave={async ({ conditions, officials }) => {
                await saveRaceFields({ conditions, officials });
              }}
            />
          ) : undefined
        }
        switcher={
          orderedRaces.length > 1 ? (
            <RaceSwitcher races={orderedRaces} currentRaceId={raceId} onSelect={goToRace} />
          ) : undefined
        }
      />

      <RaceEntryTabs
        activeTab={activeTab}
        onSelect={setActiveTab}
        presentCount={presentCount}
        showRatings={isHandicapSeries || showRaceFleets}
        ratingsLabel={isHandicapSeries ? (showRaceFleets ? 'Ratings & fleets' : 'Ratings') : 'Fleets'}
      />

      {activeTab === 'checkin' && (
        <div className="bg-card border rounded-lg p-5">
        <CheckInTab
          competitors={inRaceCompetitors}
          showCrew={showCrew}
          enabledCompetitorFields={enabledCompetitorFields}
          presentCount={presentCount}
          effectivelyPresent={effectivelyPresent}
          toggleStartPresent={toggleStartPresent}
          readOnly={readOnly}
        />
        </div>
      )}

      {activeTab === 'ratings' && (
        <div className="bg-card border rounded-lg p-5 space-y-6">
        {showRaceFleets && race && (
          <RaceFleetsSection
            race={race}
            competitors={raceFleetCompetitors}
            fleets={changeableFleets}
            readOnly={readOnly}
            onSave={(fleetChanges) => saveRaceFields({ fleetChanges })}
          />
        )}
        {isHandicapSeries && (
          <RatingsTab
            seriesId={seriesId}
            raceId={raceId}
            competitors={inRaceCompetitors}
            fleets={fleets ?? []}
            readOnly={readOnly}
            declareCertificates={has('per-race-certificates')}
          />
        )}
        </div>
      )}

      <RaceStartsSection
        ref={startsRef}
        seriesId={seriesId}
        raceId={raceId}
        race={race ? { date: race.date, raceNumber: race.raceNumber } : undefined}
        raceStarts={raceStarts}
        fleets={fleets ?? []}
        fleetById={fleetById}
        competitors={competitors ?? []}
        visible={activeTab === 'finish' && canManageStarts && !readOnly}
      />

      {activeTab === 'finish' && has('finish-submissions') && !readOnly && competitors && (
        <FinishSubmissionsPanel
          raceId={raceId}
          competitors={competitors}
          raceStarts={raceStarts}
          fleets={fleets ?? []}
          savedFinishes={savedFinishes ?? []}
          needsFinishTime={finishInput.needsFinishTime}
          applyImport={applyCsvImport}
          seriesCodes={series?.scoringCodes}
        />
      )}

      {activeTab === 'finish' && has('voice-recording') && competitors && (
        <RaceVoiceRecordings raceId={raceId} competitors={competitors} fleets={fleets ?? NO_FLEETS} />
      )}

      {activeTab === 'finish' && (
        <div className="bg-card border rounded-lg p-5">
        <FinishTab
          finishInput={finishInput}
          rowOps={rowOps}
          nonFinishers={nonFinishers}
          excludedCompetitors={excludedInRace}
          onIncludeCompetitor={readOnly ? undefined : includeCompetitor}
          competitors={competitors}
          competitorMap={competitorMap}
          fleetById={fleetById}
          raceFleetIds={raceFleets}
          raceStarts={raceStarts}
          showFleetBadge={showFleetBadge}
          showCrew={showCrew}
          enabledCompetitorFields={enabledCompetitorFields}
          finishRecording={race?.finishRecording}
          onSetFinishRecording={readOnly ? undefined : (mode) => {
            void saveRaceFields({ finishRecording: mode });
          }}
          derived={derived}
          savedFinishes={savedFinishes}
          readOnly={readOnly}
          finishSheetImportRef={finishSheetImportRef}
          applyCsvImport={applyCsvImport}
          setEditingPenaltyEntryId={(id) => penaltyRef.current?.open(id)}
          openRedressDialog={(id, isFinisher) => redressRef.current?.open(id, isFinisher)}
          setResolvingEntry={(entry) => resolveRef.current?.open(entry)}
          patchCache={patchCache}
          saveFinish={saveFinish}
          leave={leave}
          seriesScoring={series ? { dnfScoring: series.dnfScoring, scoringCodes: series.scoringCodes, ...pointsSystemFields(series) } : undefined}
          raceFleets={finishRaceFleets}
        />
        </div>
      )}

      <div className="flex gap-3 items-center border-t pt-4">
        <div className="text-sm text-muted-foreground">
          {finishingOrder.length} finisher{finishingOrder.length === 1 ? '' : 's'}
          {unknownCount > 0 && ` (${unknownCount} unknown)`},{' '}
          {nonFinishers.length} non-finisher{nonFinishers.length === 1 ? '' : 's'}
        </div>
      </div>

      <RowConflictDialog {...conflictDialog.dialogProps} />

      <ResolveUnknownController
        ref={resolveRef}
        seriesId={seriesId}
        storedCompetitors={storedCompetitors ?? []}
        finishByEntryKey={derived.finishByEntryKey}
        finishByCompetitorId={finishByCompetitorId}
        nonFinishers={nonFinishers}
        fleets={fleets ?? []}
        primaryFieldLabel={primaryFieldLabel}
        showCrew={showCrew}
        enabledCompetitorFields={enabledCompetitorFields}
        patchCache={patchCache}
        saveFinish={saveFinish}
        deleteFinish={deleteFinish}
        onClosed={() => finishInput.input.ref.current?.focus()}
      />

      <PenaltyEditorController
        ref={penaltyRef}
        finishByCompetitorId={finishByCompetitorId}
        finisherPenalties={derived.finisherPenalties}
        competitorMap={competitorMap}
        fleets={fleets ?? []}
        patchCache={patchCache}
        saveFinish={saveFinish}
        raceFinishes={savedFinishes ?? []}
        seriesCodes={series?.scoringCodes}
        series={series ?? undefined}
        raceCompetitors={inRaceCompetitors}
        raceWeight={race.pointsMultiplier}
      />

      <RedressController
        ref={redressRef}
        raceId={raceId}
        currentRaceLabel={
          redressPoolRaces.find((r) => r.id === raceId)?.label ??
          (race.name || `R${race.raceNumber}`)
        }
        finishingOrder={finishingOrder}
        redressEntries={derived.redressEntries}
        finishByCompetitorId={finishByCompetitorId}
        competitorMap={competitorMap}
        availableRaces={redressPoolRaces}
        fleets={fleets ?? []}
        patchCache={patchCache}
        saveFinish={saveFinish}
        deleteFinish={deleteFinish}
      />

      {/* Summary badges */}
      {nonFinishers.some((nf) => nf.code !== 'implicit-dnc') && (
        <div className="flex flex-wrap gap-1.5">
          {nonFinishers
            .filter((nf) => nf.code !== 'implicit-dnc')
            .map(({ competitor, code }) => (
              <Badge key={competitor.id} variant="secondary">
                {competitor.sailNumber} — {code}
              </Badge>
            ))}
        </div>
      )}
    </div>
  );
}
