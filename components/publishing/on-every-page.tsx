'use client';

import { useState } from 'react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { useFeatures } from '@/components/features-provider';
import { useFinishesBySeries } from '@/hooks/use-finishes';
import { useFleetsBySeries } from '@/hooks/use-fleets';
import { useUpdateSeries } from '@/hooks/use-series';
import { useSplitFleetState } from '@/hooks/use-split-fleets';
import { hasTrackData } from '@/lib/track-data';
import { scoringColumnShown } from '@/lib/results-columns';
import { PageNoteEditor } from '@/components/page-note-editor';
import { describePageNoteKey } from '@/lib/page-note';
import type { Publication } from './use-publication';

/**
 * What goes on every page of the publication: the note on every page, how
 * much a page carries (publish detail, the data file, track data, rating
 * calculations), and links to the settings that shape every page but stay
 * on Settings because they shape more than the pages — logos and websites,
 * sponsors, results columns.
 *
 * `editable` is `manage-series` on a series that is neither archived nor
 * final; without it the settings read as their summary.
 */
export function OnEveryPageCard({ pub, editable }: { pub: Publication; editable: boolean }) {
  const { series } = pub;
  const seriesId = series.id;
  const updateSeries = useUpdateSeries();
  const { has } = useFeatures();
  const [expanded, setExpanded] = useState(false);
  const { data: fleets } = useFleetsBySeries(seriesId);
  const anyProgressiveFleet = (fleets ?? []).some(
    (f) => f.scoringSystem === 'nhc' || f.scoringSystem === 'echo',
  );
  // A split-fleet championship publishes tiered standings from its own
  // renderer, which the publish-detail choice has no say over (#347).
  const { data: sfState } = useSplitFleetState(seriesId, { enabled: has('split-fleets') });
  const splitFleets = !!sfState?.config;

  const includeJson = series.includeJsonExport ?? true;
  // A series that sets its own results columns decides these two there:
  // they are columns, and the dialog lists them with the rest.
  const ownColumns = series.resultsColumns != null;
  const publishRatingCalcs = scoringColumnShown(series, 'ratingCalculations');
  const showPerRaceRatings = scoringColumnShown(series, 'perRaceRatings');
  const publishDetail = series.publishDetail ?? 'full';
  const showDetail = !splitFleets;
  // The toggle shows only where the RaceSense import can have recorded the
  // data; the columns themselves also need it (and the data) to render.
  const showTrackDataToggle = has('racesense-import');
  const publishTrackData = series.publishTrackData === true;
  // How much data the toggle is actually about. Without this the scorer is
  // deciding to publish something they have no way to know exists — and a
  // switched-on series with nothing imported publishes no columns at all,
  // which looks like the setting not working.
  const { data: seriesFinishes } = useFinishesBySeries(seriesId, { enabled: showTrackDataToggle });
  const racesWithTrackData = new Set(
    (seriesFinishes ?? []).filter((f) => hasTrackData(f.trackData)).map((f) => f.raceId),
  ).size;
  const summaryParts = [
    ...(showDetail && publishDetail === 'races' ? ['race results only'] : []),
    ...(showTrackDataToggle && publishTrackData ? ['track data published'] : []),
    includeJson ? 'JSON export included' : 'JSON export excluded',
    ...(anyProgressiveFleet
      ? [
          publishRatingCalcs ? 'rating calculations published' : 'rating calculations hidden',
          showPerRaceRatings ? 'per-race ratings shown in summary' : 'per-race ratings hidden in summary',
        ]
      : []),
  ];
  const summary = summaryParts.join(' · ');

  return (
    <section className="bg-card border rounded-lg p-5 space-y-4" data-testid="on-every-page">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium">On every page</h2>
        {!expanded && editable && (
          <Button variant="ghost" size="sm" onClick={() => setExpanded(true)}>
            Edit ▸
          </Button>
        )}
      </div>
      <SeriesNoteRows pub={pub} />
      {editable && (series.publishingGroups?.length ?? 0) > 0 && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={series.publishIndividualFleetPages ?? true}
            onChange={(e) =>
              updateSeries.mutate({
                id: seriesId,
                patch: { publishIndividualFleetPages: e.target.checked, lastModifiedAt: Date.now() },
              })
            }
            className="h-4 w-4"
          />
          Publish a page for each fleet
        </label>
      )}
      {!expanded || !editable ? (
        <p className="text-sm text-muted-foreground">{summary}</p>
      ) : (
        <div className="space-y-4">
          {showDetail && (
          <div className="space-y-1.5" data-testid="publish-detail">
            <p className="text-sm font-medium">Publish detail</p>
            <div className="flex flex-wrap gap-x-5 gap-y-1" role="radiogroup" aria-label="Publish detail">
              {(
                [
                  ['full', 'Series standings + race results'],
                  ['races', 'Race results only'],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="flex items-center gap-1.5 text-sm cursor-pointer">
                  <input
                    type="radio"
                    name="publishDetail"
                    checked={publishDetail === value}
                    onChange={() => {
                      updateSeries.mutate({
                        id: seriesId,
                        patch: { publishDetail: value, lastModifiedAt: Date.now() },
                      });
                    }}
                    className="h-4 w-4"
                  />
                  {label}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              For a single-race event — a trophy race, a one-off open — publish
              just the race table. No series summary, no Total, Nett or discard
              columns. Leave this on the default for a series that happens to
              have sailed one race so far.
            </p>
          </div>
          )}
          <div className="flex items-start gap-2.5">
            <input
              id="includeJsonExport"
              type="checkbox"
              checked={includeJson}
              onChange={(e) => {
                updateSeries.mutate({ id: seriesId, patch: { includeJsonExport: e.target.checked } });
              }}
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <div>
              <label htmlFor="includeJsonExport" className="text-sm font-medium cursor-pointer">
                Include data export in published results
              </label>
              <p className="text-xs text-muted-foreground mt-0.5">
                Publishes the results data alongside the pages as a{' '}
                <code>.sailscoring.json</code> file, powering the
                “Open in Sail Scoring” and data links in the footer
                (downloaded and FTP-only pages embed the data instead, so
                they stay self-contained). Disable if you prefer to share
                results without the underlying data; the footer links go with it.
              </p>
            </div>
          </div>
          {showTrackDataToggle && (
            <div className="flex items-start gap-2.5">
              <input
                id="publishTrackData"
                type="checkbox"
                checked={publishTrackData}
                onChange={(e) => {
                  updateSeries.mutate({
                    id: seriesId,
                    patch: { publishTrackData: e.target.checked, lastModifiedAt: Date.now() },
                  });
                }}
                className="mt-0.5 h-4 w-4 shrink-0"
              />
              <div>
                <label htmlFor="publishTrackData" className="text-sm font-medium cursor-pointer">
                  Publish RaceSense track data on race results
                </label>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Adds distance sailed, average and max speed, and distance to
                  line at the start as sortable columns on the per-race tables,
                  for races imported from RaceSense. Off by default: the data is
                  captured for race management, so publishing it is your call.
                  A boat’s finish and elapsed times are part of that record, so
                  they wait on this too — times you recorded yourself publish
                  either way.
                </p>
                {seriesFinishes && (
                  <p className="text-xs text-muted-foreground mt-1" data-testid="track-data-coverage">
                    {racesWithTrackData === 0
                      ? 'No race in this series has track data imported yet, so this publishes nothing.'
                      : `${racesWithTrackData} ${racesWithTrackData === 1 ? 'race carries' : 'races carry'} track data.`}
                  </p>
                )}
              </div>
            </div>
          )}
          {anyProgressiveFleet && ownColumns && (
            <p className="text-xs text-muted-foreground" data-testid="rating-columns-moved">
              Rating calculations and per-race ratings: set in Results columns, on the Competitor fields card.
            </p>
          )}
          {anyProgressiveFleet && !ownColumns && (
            <div className="flex items-start gap-2.5">
              <input
                id="publishRatingCalculations"
                type="checkbox"
                checked={publishRatingCalcs}
                onChange={(e) => {
                  updateSeries.mutate({ id: seriesId, patch: { publishRatingCalculations: e.target.checked } });
                }}
                className="mt-0.5 h-4 w-4 shrink-0"
              />
              <div>
                <label htmlFor="publishRatingCalculations" className="text-sm font-medium cursor-pointer">
                  Publish progressive rating calculations alongside results
                </label>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Adds per-race rating-calculation columns and a brief explainer so competitors can
                  verify each rating update with a calculator. NHC fleets get CT ratio, Fair TCF,
                  and Adjustment; ECHO fleets get 1/T_E, PI, and Adjustment. The rating, finish,
                  elapsed, corrected-time, and next-rating columns are always shown.
                </p>
              </div>
            </div>
          )}
          {anyProgressiveFleet && !ownColumns && (
            <div className="flex items-start gap-2.5">
              <input
                id="showPerRaceRatingsInSummary"
                type="checkbox"
                checked={showPerRaceRatings}
                onChange={(e) => {
                  updateSeries.mutate({ id: seriesId, patch: { showPerRaceRatingsInSummary: e.target.checked } });
                }}
                className="mt-0.5 h-4 w-4 shrink-0"
              />
              <div>
                <label htmlFor="showPerRaceRatingsInSummary" className="text-sm font-medium cursor-pointer">
                  Show per-race ratings in summary table
                </label>
                <p className="text-xs text-muted-foreground mt-0.5">
                  For NHC and ECHO fleets, adds a seed-rating column to the summary table and
                  prints the applied rating in small text beneath each score from race 2 onwards.
                  Race 1&rsquo;s rating is the seed, shown in the dedicated column.
                </p>
              </div>
            </div>
          )}
          <Button variant="outline" size="sm" onClick={() => setExpanded(false)}>
            Done
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Also on every page, and set on Settings:{' '}
        <Link href={`/series/${seriesId}/settings#basic`} className="underline">
          logos and websites
        </Link>
        ,{' '}
        <Link href={`/series/${seriesId}/settings#sponsors`} className="underline">
          sponsors
        </Link>{' '}
        and the{' '}
        <Link href={`/series/${seriesId}/settings#competitor-fields`} className="underline">
          results columns
        </Link>
        .
      </p>
    </section>
  );
}

/** The note that goes on every page, and any left by a page the series no
 *  longer has. */
function SeriesNoteRows({ pub }: { pub: Publication }) {
  const { canNote, orphanNotes, series } = pub;
  const [editing, setEditing] = useState(false);
  if (!canNote) return null;
  if (editing) {
    return (
      <PageNoteEditor
        value={series.seriesNote ?? ''}
        label="every page"
        onSave={(text) => {
          pub.saveSeriesNote(text);
          setEditing(false);
        }}
        onCancel={() => setEditing(false)}
      />
    );
  }
  return (
    <div className="space-y-1 text-sm">
      <button type="button" className="underline" onClick={() => setEditing(true)}>
        {series.seriesNote?.trim() || 'No note on every page'}
      </button>
      {orphanNotes.map((note) => (
        <p key={note.page} className="text-muted-foreground">
          {describePageNoteKey(note.page)}: {note.text}{' '}
          <button type="button" className="underline" onClick={() => pub.removeNote(note.page)}>
            Remove
          </button>
        </p>
      ))}
    </div>
  );
}
