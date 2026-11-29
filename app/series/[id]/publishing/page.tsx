'use client';

import { use } from 'react';
import { useSeries } from '@/hooks/use-series';
import { useSeriesPublish } from '@/components/series-publish';
import { SeriesTabFallback } from '@/components/series-tab-fallback';
import { PublishingTab } from '@/components/publishing/publishing-tab';

/** The Publishing tab: a series' published pages and everything about them. */
export default function PublishingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: series, isLoading } = useSeries(id);
  const publish = useSeriesPublish();
  if (series === null) return <SeriesTabFallback status="missing" />;
  // A spectator view and an as-published archive have no tab: nothing of
  // theirs is published from here.
  if (publish && !publish.previewAvailable) {
    return <p className="text-muted-foreground">This series isn&apos;t published from Sail Scoring.</p>;
  }
  // The page list is seeded from the fleets once, so the tab waits for them.
  if (isLoading || !series || !publish?.fleets) return <SeriesTabFallback status="loading" />;
  return <PublishingTab series={series} fleets={publish.fleets} />;
}
