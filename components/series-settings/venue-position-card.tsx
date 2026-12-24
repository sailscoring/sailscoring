'use client';

import { useMemo } from 'react';

import { PositionCard } from '@/components/position/position-card';
import { useSeriesList, useUpdateSeries } from '@/hooks/use-series';
import { useWorkspacePosition } from '@/hooks/use-workspace-position';
import type { Series } from '@/lib/types';
import { suggestPositions } from '@/lib/venue-suggestions';

/**
 * Where the racing is. Published pages give it to search engines as the
 * event's location, and course legs with no position of their own take their
 * magnetic variation from it — legs typed into a start, or a course imported
 * without saying where it starts. Shown with the variation it gives today, so
 * the scorer can see what the conversion will apply.
 */
export function VenuePositionCard({
  seriesId,
  series,
  hasCourseLegs,
}: {
  seriesId: string;
  series: Series;
  /** Whether the series is scored over typed course legs, which are what the
   *  magnetic variation is for. */
  hasCourseLegs: boolean;
}) {
  const updateSeries = useUpdateSeries();
  const { data: all } = useSeriesList();
  const { data: workspacePosition } = useWorkspacePosition();
  const suggestions = useMemo(
    () => suggestPositions(series, all ?? [], workspacePosition ?? null),
    [series, all, workspacePosition],
  );

  return (
    <PositionCard
      testId="venue-position"
      value={series.venuePosition ?? null}
      suggestions={suggestions}
      onSave={(position) =>
        updateSeries.mutateAsync({
          id: seriesId,
          patch: { venuePosition: position ?? undefined, lastModifiedAt: Date.now() },
        })
      }
    >
      Where the racing is; the club’s position is close enough. Published pages
      give it to search engines as the event’s location.
      {hasCourseLegs && (
        <>
          {' '}Legs typed into a start, or a course imported without saying where
          it starts, take their magnetic variation from here. Until it is set,
          typed legs are entered and shown in °T.
        </>
      )}
    </PositionCard>
  );
}
