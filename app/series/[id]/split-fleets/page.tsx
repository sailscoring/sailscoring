'use client';

// Split Fleets — the guided championship workflow.
// See docs/design/ux/flows/split-fleets.md.
//
// Every stage word on this page comes from `words(config)`: sailing
// instructions use two vocabularies that share terms for different stages, so
// writing "qualifying series" or "medal race" into a string here makes the
// page wrong for half its users. `tests/split-fleets-vocabulary.test.ts`
// enforces it.

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';

import { FinaliseResultsDialog } from '@/components/finalise-results-dialog';
import { SeriesTabFallback } from '@/components/series-tab-fallback';
import {
  AddMedalStage,
  MedalSettings,
  OpeningSettings,
  SailingInstructionsDrawer,
  SailingInstructionsToggle,
  Stage1Settings,
  Stage2Settings,
  type StageLocks,
} from '@/components/split-fleet-stage-settings';
import { useSeriesReadOnly } from '@/components/series-read-only';
import {
  buildFleetMeta,
  splitFleetWords as words,
  SplitFleetStandings,
} from '@/components/split-fleet-standings';
import { useFeatures } from '@/components/features-provider';
import { Button } from '@/components/ui/button';
import { useSeriesData } from '@/hooks/use-series-data';
import { queryKeys } from '@/hooks/query-keys';
import {
  useSplitFleetState,
} from '@/hooks/use-split-fleets';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import {
  capitaliseStage,
  dropNonEntrants,
  repechageRound,
  roundsForStage,
  splitFleetStandings,
  unequalQualifyingScores,
  type SplitFleetData,
} from '@/lib/split-fleets';
import { computeNextAction, medalPhaseComplete } from '@/lib/split-fleets-page';
import { DayStrip } from '@/components/split-fleets/day-strip';
import { DemoCompetitorsCard } from '@/components/split-fleets/demo-competitors-card';
import { FinalSection } from '@/components/split-fleets/final-section';
import { SplitFleetsFrame } from '@/components/split-fleets/frame';
import { MedalSection } from '@/components/split-fleets/medal-section';
import { MedalSelectDialog } from '@/components/split-fleets/medal-select-dialog';
import { QualifyingScoreWarning } from '@/components/split-fleets/qualifying-score-warning';
import { QualifyingSection } from '@/components/split-fleets/qualifying-section';
import { RepechageSection } from '@/components/split-fleets/repechage-section';
import { StageSection } from '@/components/split-fleets/stage-section';

// ─── Page ───────────────────────────────────────────────────────────────────

export default function SplitFleetsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: seriesId } = use(params);
  const data = useSeriesData(seriesId, { finishes: true, raceStarts: true });
  const { data: sfState } = useSplitFleetState(seriesId);
  const readOnly = useSeriesReadOnly();
  const { can } = useWorkspacePermissions();
  const qc = useQueryClient();
  const [showFinalise, setShowFinalise] = useState(false);
  // The medal cut, where the championship never bands its fleet and so has no
  // second stage to offer it from. Held here rather than in a section
  // component because there is no section that always exists to hold it.
  const [medalOpen, setMedalOpen] = useState(false);
  const { has } = useFeatures();

  // The scorer bounces between this view and finish entry all day; the
  // global 30s staleTime would otherwise show a just-entered sheet as
  // still pending on return.
  useEffect(() => {
    qc.invalidateQueries({ queryKey: queryKeys.finishes.bySeries(seriesId) });
  }, [qc, seriesId]);

  if (data.status !== 'ready' || sfState === undefined) {
    return <SeriesTabFallback status={data.status === 'missing' ? 'missing' : 'loading'} />;
  }

  const canManage = !readOnly && can('manage-series');
  // Results lifecycle mirrors the Standings page: the chip and finalise
  // affordance are feature-gated, but a series already marked final always
  // shows its state.
  const isFinal = data.series.resultsStatus === 'final';
  const showResultsStatus = has('results-status') || isFinal;
  const { competitors, fleets, races } = data;
  const allFinishes = data.finishes ?? [];
  const raceStarts = data.raceStarts ?? [];

  if (!sfState.config) {
    // Normally unreachable — the tab only shows for configured series. A
    // direct URL lands here on a series that isn't one.
    return (
      <div className="bg-card border rounded-lg p-5 max-w-xl">
        <p className="text-sm text-muted-foreground">
          This isn&rsquo;t a split-fleet championship. A series is one from the
          start: the choice is made in the setup wizard when the series is
          created. Its results are on{' '}
          <Link href={`/series/${seriesId}/standings`} className="underline">Standings</Link>.
        </p>
      </div>
    );
  }

  const sfData: SplitFleetData = dropNonEntrants({
    config: sfState.config,
    rounds: sfState.rounds,
    fleets,
    competitors,
    races,
    raceStarts,
    finishes: allFinishes,
    dnfScoring: data.series.dnfScoring,
    scoringCodes: data.series.scoringCodes,
  });

  const fleetMeta = buildFleetMeta(sfData, fleets);
  const qualifyingRounds = roundsForStage(sfState.rounds, 'qualifying');
  const splitRound = roundsForStage(sfState.rounds, 'final')[0] ?? null;
  const medalRound = roundsForStage(sfState.rounds, 'medal')[0] ?? null;
  const standings = splitFleetStandings(sfData);
  const medalConfig = sfState.config.medal;
  const scoreMismatches = unequalQualifyingScores(sfData);
  // One fleet, never banded: no middle stage, and the cut into the deciding
  // fleet comes straight off the opening series.
  const unbanded = sfState.config.split.kind === 'none';

  const nextAction = computeNextAction(sfData, sfState.config, qualifyingRounds, splitRound, medalRound, fleetMeta);
  const w = words(sfState.config);
  // Whether the racing is over is the scorer's call, made by declaring the
  // results final: the medal races can be entered before the companion race
  // the rest sail alongside them. The cards stay open until then.
  const medalDone = !!medalRound && medalPhaseComplete(sfData, medalRound);
  const secondStageDone = medalDone;
  // What the settings may still change, given what has been sailed.
  const locks: StageLocks = {
    words: raceStarts.some((s) => s.stage),
    qualifyingFleets: qualifyingRounds.length > 0,
    division: splitRound !== null,
  };

  return (
    <SplitFleetsFrame>
      {competitors.length === 0 && canManage && (
        <DemoCompetitorsCard seriesId={seriesId} defaultFleetId={fleets[0]?.id ?? null} />
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <DayStrip data={sfData} />
        <SailingInstructionsToggle />
      </div>
      {nextAction && (
        <div className="flex items-center justify-between gap-3 rounded-lg border bg-card px-4 py-2 text-sm" data-testid="sf-next-action">
          <span>
            <span className="text-muted-foreground">Next:</span> {nextAction.label}
          </span>
          {nextAction.href && (
            <Link href={nextAction.href} className="text-sm font-medium underline">
              Open
            </Link>
          )}
        </div>
      )}
      {scoreMismatches.length > 0 && (
        <QualifyingScoreWarning config={sfState.config} mismatches={scoreMismatches} />
      )}
      {unbanded ? (
        <StageSection
          title={w.title('qualifying')}
          status={qualifyingRounds.length === 0 ? 'Not started' : medalDone ? 'Complete' : 'In progress'}
          defaultOpen={!isFinal}
        >
          <OpeningSettings
            seriesId={seriesId}
            config={sfState.config}
            dnfScoring={data.series.dnfScoring}
            scoringCodes={data.series.scoringCodes}
            locks={locks}
            canEdit={canManage}
            medalSelected={medalRound !== null}
            current={qualifyingRounds.length === 0}
          />
          <QualifyingSection
            seriesId={seriesId}
            data={sfData}
            fleetMeta={fleetMeta}
            rounds={qualifyingRounds}
            split={false}
            medalSelected={medalRound !== null}
            canManage={canManage}
          />
          {medalRound && medalConfig && (
            <RepechageSection
              seriesId={seriesId}
              data={sfData}
              fleetMeta={fleetMeta}
              medalRound={medalRound}
              canManage={canManage}
            />
          )}
        </StageSection>
      ) : (
        <StageSection
          title={capitaliseStage(w.series)}
          status={secondStageDone ? 'Complete' : qualifyingRounds.length ? 'In progress' : 'Not started'}
          defaultOpen={!isFinal}
        >
          <OpeningSettings
            seriesId={seriesId}
            config={sfState.config}
            dnfScoring={data.series.dnfScoring}
            scoringCodes={data.series.scoringCodes}
            locks={locks}
            canEdit={canManage}
            current={qualifyingRounds.length === 0}
          />
          <StageSection
            title={w.title('qualifying')}
            status={
              qualifyingRounds.length === 0
                ? 'Not started'
                : splitRound
                  ? 'Complete'
                  : 'In progress'
            }
            defaultOpen={!splitRound}
          >
            <Stage1Settings
              seriesId={seriesId}
              config={sfState.config}
              dnfScoring={data.series.dnfScoring}
              scoringCodes={data.series.scoringCodes}
              locks={locks}
              canEdit={canManage}
              current={qualifyingRounds.length === 0}
            />
            <QualifyingSection
              seriesId={seriesId}
              data={sfData}
              fleetMeta={fleetMeta}
              rounds={qualifyingRounds}
              split={splitRound !== null}
              medalSelected={false}
              canManage={canManage}
            />
          </StageSection>
          <StageSection
            title={w.title('final')}
            status={splitRound ? (secondStageDone ? 'Complete' : 'In progress') : 'Not started'}
            // Open while it is being raced, and while the championship is
            // still being set up and every card's settings are in play.
            defaultOpen={(!!splitRound && !isFinal) || qualifyingRounds.length === 0}
          >
            <Stage2Settings
              seriesId={seriesId}
              config={sfState.config}
              dnfScoring={data.series.dnfScoring}
              scoringCodes={data.series.scoringCodes}
              locks={locks}
              canEdit={canManage}
              medalSelected={medalRound !== null}
              // Its fleets are settled when the split is dealt, so they are
              // the next thing to set once the first part is under way.
              current={qualifyingRounds.length > 0 && !splitRound}
            />
            {splitRound ? (
              <FinalSection
                seriesId={seriesId}
                data={sfData}
                fleetMeta={fleetMeta}
                round={splitRound}
                medalRound={medalRound}
                standings={standings}
                canManage={canManage}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                The {w.final.name} begins when the {w.qualifying.name} ends and the fleet is
                split.
              </p>
            )}
            {medalRound && medalConfig && (
              <RepechageSection
                seriesId={seriesId}
                data={sfData}
                fleetMeta={fleetMeta}
                medalRound={medalRound}
                canManage={canManage}
              />
            )}

          </StageSection>
        </StageSection>
      )}

      {medalConfig ? (
        <StageSection
          title={w.title('medal')}
          status={
            medalRound
              ? medalPhaseComplete(sfData, medalRound)
                ? 'Complete'
                : 'In progress'
              : 'Not started'
          }
          // Open while it is the stage the scorer is working in — which,
          // where the fleet is never divided, includes before the cut is made:
          // there is no second stage holding their attention instead.
          // Open while being raced, and from when it is next: the medal fleet is
          // selected off the opening series where it is never divided, and
          // off the split otherwise.
          defaultOpen={
            medalRound
              ? !isFinal
              : unbanded || splitRound !== null || qualifyingRounds.length === 0
          }
        >
          <MedalSettings
            seriesId={seriesId}
            config={sfState.config}
            canEdit={canManage}
            // The size draws the cut and sets the selection, so it is settled
            // before the fleet is selected: open once the stage before it has
            // begun.
            current={!medalRound && (unbanded ? qualifyingRounds.length > 0 : splitRound !== null)}
            medalSelected={medalRound !== null}
          />
          {medalRound ? (
            <MedalSection
              seriesId={seriesId}
              data={sfData}
              fleetMeta={fleetMeta}
              round={medalRound}
              canManage={canManage}
            />
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                The top {medalConfig.size} after the{' '}
                {unbanded ? w.qualifying.name : w.series} sail the {w.medal.name}.
              </p>
              {/* Where the fleet is never divided there is no second stage to
                  offer the cut from, so it is offered here. */}
              {unbanded && canManage && (
                <Button variant="outline" onClick={() => setMedalOpen(true)}>
                  Select {w.medal.fleetNoun}…
                </Button>
              )}
            </div>
          )}

        </StageSection>
      ) : (
        <AddMedalStage seriesId={seriesId} config={sfState.config} canEdit={canManage} />
      )}


      {unbanded && medalOpen && (
        <MedalSelectDialog
          seriesId={seriesId}
          data={sfData}
          fleetMeta={fleetMeta}
          round={null}
          standings={standings}
          onClose={() => setMedalOpen(false)}
        />
      )}

      <SplitFleetStandings
        data={sfData}
        fleetMeta={fleetMeta}
        standings={standings}
        splitRound={splitRound}
        enabledFields={data.series.enabledCompetitorFields ?? []}
        entryListPublishable={has('entry-list')}
        resultsStatus={
          showResultsStatus
            ? {
                isFinal,
                finalisedAt: data.series.finalisedAt,
                onMarkFinal:
                  can('score') && !readOnly && !isFinal
                    ? () => setShowFinalise(true)
                    : undefined,
              }
            : undefined
        }
      />
      <FinaliseResultsDialog
        series={data.series}
        races={races}
        finishes={allFinishes}
        raceStarts={raceStarts}
        open={showFinalise}
        onClose={() => setShowFinalise(false)}
      />

      <SailingInstructionsDrawer
        config={sfState.config}
        repechage={repechageRound(sfData) !== null}
        dnfScoring={data.series.dnfScoring}
        scoringCodes={data.series.scoringCodes}
      />
    </SplitFleetsFrame>
  );
}
