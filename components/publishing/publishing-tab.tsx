'use client';

import { Button } from '@/components/ui/button';
import { useFeatures } from '@/components/features-provider';
import { useSeriesPublish } from '@/components/series-publish';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import type { Fleet, Series } from '@/lib/types';
import { DisabledFeatureHint } from '@/components/series-settings/disabled-feature-hint';
import { disabledConfigFeatures } from '@/lib/series-feature-hints';
import { PageSettingsCard } from './page-settings';
import { PagesCard } from './pages-card';
import { usePublication } from './use-publication';
import { YourWebsiteCard } from './your-website-card';

/**
 * Everything about a series' published pages in one place: the pages, each
 * with whether publishing would change it, where they go, and what is on
 * them. Anyone who can't publish sees it read-only — the pages, their states,
 * their URLs and Preview.
 */
export function PublishingTab({ series, fleets }: { series: Series; fleets: Fleet[] }) {
  const { has } = useFeatures();
  const { can } = useWorkspacePermissions();
  const publish = useSeriesPublish();
  const canPublish = publish?.available ?? false;
  // The settings on the tab need manage-series, and save nothing on an
  // archived or final series.
  const settingsEditable =
    can('manage-series') && !series.archived && series.resultsStatus !== 'final';
  const pub = usePublication({
    series,
    fleets,
    open: true,
    canFtp: has('ftp-upload') && can('manage-workspace'),
    canPublish,
    canEditPages: has('combined-pages') && settingsEditable,
  });
  // Added pages are gated (#155): only the authoring hides when the feature
  // is off — a series' existing ones keep publishing — so say what is hidden
  // and how to bring it back (#280).
  const hints = disabledConfigFeatures(
    { 'combined-pages': (series.publishingGroups?.length ?? 0) > 0 },
    has,
  );

  return (
    <div className="max-w-3xl space-y-5" data-testid="publishing-tab">
      <PagesCard
        pub={pub}
        {...(publish?.previewAvailable ? { onPreview: (page) => publish.openPreview(page) } : {})}
      />

      {hints.map((h) => (
        <DisabledFeatureHint
          key={h.feature}
          label={h.label}
          noun={h.noun}
          canManageWorkspace={can('manage-workspace')}
        />
      ))}

      <YourWebsiteCard pub={pub} />

      <PageSettingsCard pub={pub} editable={settingsEditable} />

      {pub.isPublished && canPublish && (
        <Button
          variant="link"
          className="h-auto px-1 py-0 underline decoration-primary/40"
          onClick={() => pub.handleUnpublishSeries()}
          disabled={pub.busy}
        >
          Unpublish series…
        </Button>
      )}
    </div>
  );
}
