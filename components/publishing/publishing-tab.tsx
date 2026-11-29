'use client';

import { Button } from '@/components/ui/button';
import { useFeatures } from '@/components/features-provider';
import { useSeriesPublish } from '@/components/series-publish';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import type { Fleet, Series } from '@/lib/types';
import { DisabledFeatureHint } from '@/components/series-settings/disabled-feature-hint';
import { disabledConfigFeatures } from '@/lib/series-feature-hints';
import {
  ExtraPagesControls,
  FtpPublishNote,
  HeldRacesNotice,
  PublicationLocationFields,
  PublishPageRows,
  YourWebsiteCard,
} from './publish-page-rows';
import { OnEveryPageCard } from './on-every-page';
import { usePublication, type Publication } from './use-publication';

/**
 * Everything about a series' published pages in one place: where they go,
 * which pages there are and whether publishing would change each one, the
 * notes on them, and Publish and Unpublish. Anyone who can't publish sees it
 * read-only — the pages, their states, their URLs and Preview.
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
    context: 'tab',
    canPublish,
    onPreview: publish?.previewAvailable ? (page) => publish.openPreview(page) : undefined,
    canEditPages: has('combined-pages') && settingsEditable,
  });
  // Extra pages are gated (#155): only the authoring hides when the feature
  // is off — a series' existing extra pages keep publishing — so say what is
  // hidden and how to bring it back (#280).
  const hints = disabledConfigFeatures(
    { 'combined-pages': (series.publishingGroups?.length ?? 0) > 0 },
    has,
  );
  const {
    isLoading, isPublished, isPublishing, isUnpublishing, isRetracting,
    error, handlePublish, handleUnpublish, publishBlocked,
  } = pub;

  return (
    <div className="max-w-3xl space-y-6" data-testid="publishing-tab">
      <section className="bg-card border rounded-lg p-5 space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium">Published pages</h2>
          {canPublish && (
            <Button size="sm" onClick={() => handlePublish()} disabled={publishBlocked}>
              {isPublishing ? 'Publishing…' : 'Publish'}
            </Button>
          )}
        </div>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            <PublicationStatus pub={pub} />
            {!isPublished && canPublish && <PublicationLocationFields pub={pub} />}
            <PublishPageRows pub={pub} />
            <ExtraPagesControls pub={pub} />
            <HeldRacesNotice pub={pub} />
            <FtpPublishNote pub={pub} />
            {error && <p className="text-sm text-destructive">{error}</p>}
          </>
        )}
      </section>

      {hints.map((h) => (
        <DisabledFeatureHint
          key={h.feature}
          label={h.label}
          noun={h.noun}
          canManageWorkspace={can('manage-workspace')}
        />
      ))}

      <YourWebsiteCard pub={pub} />

      <OnEveryPageCard pub={pub} editable={settingsEditable} />

      {isPublished && canPublish && (
        <section className="bg-card border rounded-lg p-5 space-y-2">
          <h2 className="text-sm font-medium">Unpublish</h2>
          <p className="text-sm text-muted-foreground">
            Takes every page of this series down. Their URLs stop working and free up
            for another series.
          </p>
          <Button
            size="sm"
            variant="destructive"
            onClick={handleUnpublish}
            disabled={isPublishing || isUnpublishing || isRetracting}
          >
            {isUnpublishing ? 'Unpublishing…' : 'Unpublish'}
          </Button>
        </section>
      )}
    </div>
  );
}

/** Where the pages are, when they last went out, and whether the results
 *  are provisional or final; before the first publish, that there are none
 *  yet. */
function PublicationStatus({ pub }: { pub: Publication }) {
  const { published, series, pagesPrefix, canPublish } = pub;
  if (!published) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="publication-status">
        Not published yet.
        {canPublish && ' Choose the season and the folder the pages go in, then publish.'}
      </p>
    );
  }
  const final = series.resultsStatus === 'final';
  return (
    <p className="text-sm text-muted-foreground" data-testid="publication-status">
      Published to{' '}
      <a
        href={pagesPrefix}
        target="_blank"
        rel="noreferrer"
        aria-label="The event's folder"
        className="font-mono hover:underline break-all"
      >
        {pagesPrefix.replace(/^https?:\/\/[^/]+/, '')}
      </a>{' '}
      · last published {new Date(published.publishedAt).toLocaleString()} ·{' '}
      {final ? 'final results' : 'provisional results'}
    </p>
  );
}
