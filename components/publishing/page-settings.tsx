'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { useFeatures } from '@/components/features-provider';
import { useFinishesBySeries } from '@/hooks/use-finishes';
import { useFleetsBySeries } from '@/hooks/use-fleets';
import { useUpdateSeries } from '@/hooks/use-series';
import { useSplitFleetState } from '@/hooks/use-split-fleets';
import { describePageNoteKey, PAGE_NOTE_MAX_LENGTH } from '@/lib/page-note';
import { describePageSettings } from '@/lib/publish-rows';
import { hasTrackData } from '@/lib/track-data';
import { scoringColumnShown } from '@/lib/results-columns';
import type { Series } from '@/lib/types';
import type { Publication } from './use-publication';

/**
 * What every page of the publication has in common: the note on all of them,
 * whether they carry standings or race results only, whether each fleet has a
 * page, and what is published beside the results. Shown as a line saying what
 * is set, and opened to change it.
 *
 * `editable` is `manage-series` on a series that is neither archived nor
 * final. The note is a scorer's to write whenever they may publish.
 */
export function PageSettingsCard({ pub, editable }: { pub: Publication; editable: boolean }) {
  const { series, orphanNotes } = pub;
  const seriesId = series.id;
  const updateSeries = useUpdateSeries();
  const { has } = useFeatures();
  const [open, setOpen] = useState(false);
  const canNote = has('page-notes') && pub.canPublish;
  const { data: fleets } = useFleetsBySeries(seriesId);
  const progressive = (fleets ?? []).some((f) => f.scoringSystem === 'nhc' || f.scoringSystem === 'echo');
  // A split-fleet championship publishes tiered standings from its own
  // renderer, which the choice of results has no say over.
  const { data: sfState } = useSplitFleetState(seriesId, { enabled: has('split-fleets') });
  const showResults = !sfState?.config;
  const racesOnly = series.publishDetail === 'races';
  const dataExport = series.includeJsonExport ?? true;
  const fleetPages = series.publishIndividualFleetPages ?? true;
  // Only a series with pages of its own to offer instead has the choice.
  const showFleetPages = (series.publishingGroups?.length ?? 0) > 0;
  // The setting shows only where the RaceSense import can have recorded the
  // data; the columns themselves also need it (and the data) to render.
  const showTrackData = has('racesense-import');
  const trackData = series.publishTrackData === true;
  // How much data the setting is about: with nothing imported it publishes
  // no columns at all, which looks like it not working.
  const { data: finishes } = useFinishesBySeries(seriesId, { enabled: showTrackData && open });
  const racesWithTrackData = new Set(
    (finishes ?? []).filter((f) => hasTrackData(f.trackData)).map((f) => f.raceId),
  ).size;
  // A series that sets its own results columns decides these two there.
  const ownColumns = series.resultsColumns != null;
  const ratingCalculations = scoringColumnShown(series, 'ratingCalculations');
  const perRaceRatings = scoringColumnShown(series, 'perRaceRatings');

  const set = (patch: Partial<Series>) =>
    updateSeries.mutate({ id: seriesId, patch: () => ({ ...patch, lastModifiedAt: Date.now() }) });

  const summary = describePageSettings({
    ...(canNote || series.seriesNote?.trim() ? { note: series.seriesNote ?? '' } : {}),
    ...(showResults ? { racesOnly } : {}),
    ...(showFleetPages ? { fleetPages } : {}),
    dataExport,
    ...(showTrackData && trackData ? { trackData } : {}),
    ...(progressive && ratingCalculations ? { ratingCalculations } : {}),
    ...(progressive && perRaceRatings ? { perRaceRatings } : {}),
  });

  return (
    <section className="space-y-4 rounded-lg border bg-card p-5" data-testid="page-settings">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-[1_1_12rem]">
          <h2 className="font-medium">Settings for all pages</h2>
          {!open && <p className="text-[13px] text-muted-foreground">{summary}</p>}
        </div>
        {!open && (editable || canNote) && (
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            Edit settings…
          </Button>
        )}
      </div>
      {open && (
        <>
          {canNote && <SeriesNote series={series} onSave={pub.saveSeriesNote} />}
          {orphanNotes.length > 0 && (
            <div className="space-y-1 text-[13px] text-muted-foreground">
              <p>Notes for pages this series no longer has:</p>
              {orphanNotes.map((note) => (
                <div key={note.page} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {describePageNoteKey(note.page)}: {note.text}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => pub.removeNote(note.page)}>
                    Remove
                  </Button>
                </div>
              ))}
            </div>
          )}
          {editable && (
            <>
              {showResults && (
                <div data-testid="publish-detail">
                  <p className="mb-2 text-sm font-medium" id="page-settings-results">
                    Results to publish
                  </p>
                  <div className="space-y-2" role="radiogroup" aria-labelledby="page-settings-results">
                    {(
                      [
                        ['full', 'Standings and race results', undefined],
                        ['races', 'Race results only', 'For a single-race event: no totals or discards.'],
                      ] as const
                    ).map(([value, label, hint]) => (
                      <Choice
                        key={value}
                        type="radio"
                        name="publishDetail"
                        label={label}
                        hint={hint}
                        checked={racesOnly === (value === 'races')}
                        onChange={() => set({ publishDetail: value })}
                      />
                    ))}
                  </div>
                </div>
              )}
              <div className="space-y-2">
                {showFleetPages && (
                  <Choice
                    label="Publish a page for each fleet"
                    hint={
                      fleetPages ? undefined : 'Only the pages you added are published.'
                    }
                    checked={fleetPages}
                    onChange={(on) => set({ publishIndividualFleetPages: on })}
                  />
                )}
                <Choice
                  label="Publish a data export"
                  hint="Lets readers download the results as a file or open them in Sail Scoring."
                  checked={dataExport}
                  onChange={(on) => updateSeries.mutate({ id: seriesId, patch: { includeJsonExport: on } })}
                />
                {showTrackData && (
                  <Choice
                    label="Publish RaceSense track data"
                    hint={
                      <>
                        Adds distance sailed, speeds and distance to the line at the start to race
                        results, and the times RaceSense recorded.
                        {finishes && (
                          <span className="block" data-testid="track-data-coverage">
                            {racesWithTrackData === 0
                              ? 'No race in this series has track data yet.'
                              : `${racesWithTrackData} ${racesWithTrackData === 1 ? 'race has' : 'races have'} track data.`}
                          </span>
                        )}
                      </>
                    }
                    checked={trackData}
                    onChange={(on) => set({ publishTrackData: on })}
                  />
                )}
                {progressive && !ownColumns && (
                  <>
                    <Choice
                      label="Publish rating calculations"
                      hint="Shows how each NHC or ECHO rating was worked out after each race, so competitors can check it."
                      checked={ratingCalculations}
                      onChange={(on) =>
                        updateSeries.mutate({ id: seriesId, patch: { publishRatingCalculations: on } })
                      }
                    />
                    <Choice
                      label="Show each race’s rating in the standings"
                      hint="For NHC and ECHO fleets."
                      checked={perRaceRatings}
                      onChange={(on) =>
                        updateSeries.mutate({ id: seriesId, patch: { showPerRaceRatingsInSummary: on } })
                      }
                    />
                  </>
                )}
              </div>
              {progressive && ownColumns && (
                <p className="text-[13px] text-muted-foreground" data-testid="rating-columns-moved">
                  Rating calculations and each race’s rating are results columns in this series.
                </p>
              )}
              <p className="text-[13px] text-muted-foreground">
                <SettingsLink seriesId={seriesId} at="basic">
                  Logos
                </SettingsLink>
                ,{' '}
                <SettingsLink seriesId={seriesId} at="sponsors">
                  sponsors
                </SettingsLink>{' '}
                and{' '}
                <SettingsLink seriesId={seriesId} at="competitor-fields">
                  results columns
                </SettingsLink>{' '}
                are on the Settings tab.
              </p>
            </>
          )}
          <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
            Done
          </Button>
        </>
      )}
    </section>
  );
}

function SettingsLink({ seriesId, at, children }: { seriesId: string; at: string; children: string }) {
  return (
    <Link href={`/series/${seriesId}/settings#${at}`} className="underline underline-offset-4">
      {children}
    </Link>
  );
}

function Choice({
  type = 'checkbox',
  name,
  label,
  hint,
  checked,
  onChange,
}: {
  type?: 'checkbox' | 'radio';
  name?: string;
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = `page-setting-${label.toLowerCase().replace(/[^a-z]+/g, '-')}`;
  return (
    <div className="flex items-start gap-2 text-sm">
      <input
        id={id}
        type={type}
        name={name}
        checked={checked}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0"
      />
      <div className="min-w-0">
        <label htmlFor={id} className="cursor-pointer">
          {label}
        </label>
        {hint && (
          <div id={`${id}-hint`} className="text-[13px] text-muted-foreground">
            {hint}
          </div>
        )}
      </div>
    </div>
  );
}

/** The note on every page. Saved when the field is left, like the paths. */
function SeriesNote({ series, onSave }: { series: Series; onSave: (text: string) => void }) {
  const [text, setText] = useState(series.seriesNote ?? '');
  return (
    <div className="space-y-2">
      <label htmlFor="series-note" className="text-sm font-medium">
        Note on every page
      </label>
      <textarea
        id="series-note"
        value={text}
        rows={2}
        maxLength={PAGE_NOTE_MAX_LENGTH}
        placeholder="e.g. Corrected at 16:40"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text.trim() !== (series.seriesNote ?? '').trim()) onSave(text.trim());
        }}
        className="mt-1 w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm"
      />
    </div>
  );
}
