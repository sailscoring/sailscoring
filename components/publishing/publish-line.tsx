'use client';

import { usePathname } from 'next/navigation';
import { useSeriesPublish } from '@/components/series-publish';
import { usePublishLine } from '@/hooks/use-publish-line';
import { CHANGES_NOT_PUBLISHED } from '@/lib/publish-rows';
import type { Series } from '@/lib/types';
import { cn } from '@/lib/utils';
import { publishedTimeLabel, PUBLISH_LINE_ID } from './publish-format';

/**
 * Whether a published series has changes still to publish, said beside
 * Publish… on every tab. Not on the Publishing tab, which says it page by
 * page, and not on an archived series, where an edit is rarely a publish
 * somebody forgot.
 */
export function PublishLine({ series }: { series: Series }) {
  const publish = useSeriesPublish();
  const onPublishingTab = usePathname()?.endsWith('/publishing') ?? false;
  if (!publish?.available || series.archived || onPublishingTab) return null;
  return <Line key={series.id} series={series} />;
}

function Line({ series }: { series: Series }) {
  const line = usePublishLine(series);
  if (!line) return null;
  const changes = line.state === 'changes';
  return (
    // On a phone the buttons fill the row, so it goes under them. Wider, it
    // keeps room for the longest it can say: words that wrapped or not as they
    // changed would move the page under a scorer entering finishes.
    <p className="basis-full text-[13px] sm:min-w-72 sm:basis-auto" data-testid="publish-line">
      <span
        id={PUBLISH_LINE_ID}
        // Read from the status below instead.
        aria-hidden={changes || undefined}
        className={cn(
          changes ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground',
        )}
      >
        {changes
          ? CHANGES_NOT_PUBLISHED
          : `Published ${publishedTimeLabel(line.publishedAt, line.now)}${line.state === 'up-to-date' ? ' · Up to date' : ''}`}
      </span>
      {/* Only this is announced. The rest would interrupt finish entry to say
          what the scorer has just done. */}
      <span role="status" className="sr-only">
        {changes && CHANGES_NOT_PUBLISHED}
      </span>
    </p>
  );
}
