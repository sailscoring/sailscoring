'use client';

/**
 * The series-level Publish action.
 *
 * Publish used to be mounted per page — on Standings, on Competitors, and on
 * Split Fleets — which meant a scorer who had just finished entering a race
 * had to navigate away from the finish sheet to find it. It belongs to the
 * series rather than to any one tab, so it lives in the series header beside
 * the ⋯ menu and is reachable from every tab, including a race's finish
 * sheet.
 *
 * The dialog itself decides *what* goes out — entry list, standings, per-race
 * pages — from the series and its own page selection, and asks the server
 * which races hold which pages, so one mount serves every tab.
 *
 * Preview follows Publish into the header for the same reason: checking what
 * is about to go out belongs wherever sending it does. It asks for no
 * permission — anyone looking at a series may see what its pages would look
 * like — so it has its own availability, wider than Publish's.
 */

import { createContext, useCallback, useContext, useMemo, useState } from 'react';

import { PreviewDialog } from '@/components/preview-dialog';
import { PublishDialog } from '@/components/publish-dialog';
import { PUBLISH_LINE_ID } from '@/components/publishing/publish-format';
import { Button } from '@/components/ui/button';
import { useFeatures } from '@/components/features-provider';
import { useFleetsBySeries } from '@/hooks/use-fleets';
import { useShortcuts } from '@/hooks/use-keyboard-shortcut';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { usePublicationStatus } from '@/hooks/use-published';
import { usePathname, useRouter } from 'next/navigation';
import type { Fleet, Series } from '@/lib/types';

interface SeriesPublishValue {
  /** Whether this series can be published at all — permission, and a regime
   *  that has something to publish. False leaves the header button off. */
  available: boolean;
  /** Whether the fleets the dialog builds its page list from are in hand. The
   *  dialog seeds that list once, when it opens, so opening it early would
   *  seed it from no fleets and leave it with nothing to publish. */
  ready: boolean;
  open: () => void;
  /** Whether the header says beside Publish… when the series was published. */
  hasLine: boolean;
  /** Whether this series has pages to preview — false for a spectator view
   *  and an as-published archive, which leaves the header button off. */
  previewAvailable: boolean;
  /** Open Preview — on a given page when one is named, else on the first. */
  openPreview: (page?: { fleetName: string; isDefault?: boolean }) => void;
  /** The fleets the series' pages are built from: none for a split-fleet
   *  championship, which publishes its own pages rather than one per fleet.
   *  Undefined until they load. */
  fleets: Fleet[] | undefined;
}

const SeriesPublishContext = createContext<SeriesPublishValue | null>(null);

export function SeriesPublishProvider({
  series,
  available,
  previewAvailable,
  isSplitFleetSeries,
  children,
}: {
  series: Series;
  available: boolean;
  previewAvailable: boolean;
  /** Whether this is a split-fleet championship — see `dialogFleets`. */
  isSplitFleetSeries: boolean;
  children: React.ReactNode;
}) {
  const { has } = useFeatures();
  const { can } = useWorkspacePermissions();
  const [open, setOpen] = useState(false);
  const router = useRouter();
  // Whether the series is published yet: a first publish is made on the
  // Publishing tab, so Publish… goes there until there is one. Kept current
  // by the tab and the dialog as they publish and unpublish.
  const { data: status } = usePublicationStatus(available ? series.id : null);
  const openPublish = useCallback(() => {
    if (status && !status.published) router.push(`/series/${series.id}/publishing`);
    else setOpen(true);
  }, [status, router, series.id]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewPage, setPreviewPage] = useState<{ fleetName: string; isDefault?: boolean } | null>(null);
  const { data: fleets } = useFleetsBySeries(series.id, { enabled: available || previewAvailable });
  // The queries start with the series page, long before anyone reaches for
  // Publish, so this is all but always true by the time it is read.
  const ready = fleets !== undefined && status !== undefined;

  // A split-fleet championship publishes its own pages — the championship
  // standings, the per-race results, the assignments — rather than one page
  // per fleet, so the dialog runs in single-default-page mode. Memoised
  // because a fresh array each render is a fresh identity, and the dialog
  // warns that one re-seeds it.
  const dialogFleets = useMemo(
    () => (isSplitFleetSeries ? [] : (fleets ?? [])),
    [isSplitFleetSeries, fleets],
  );

  // `p` was the per-page binding on Standings and Competitors; it is now the
  // series' own, so it works from the finish sheet too. The tab chords are
  // `g`-prefixed, so there is no collision.
  useShortcuts([
    {
      key: 'p',
      description: 'Publish',
      section: 'Series',
      when: () => available && ready,
      handler: openPublish,
    },
    {
      key: 'x',
      description: 'Preview results',
      section: 'Series',
      when: () => previewAvailable,
      handler: () => {
        setPreviewPage(null);
        setPreviewOpen(true);
      },
    },
  ]);

  const hasLine = available && !series.archived && !!status?.published;
  const value = useMemo<SeriesPublishValue>(
    () => ({
      available,
      ready,
      open: openPublish,
      hasLine,
      previewAvailable,
      openPreview: (page) => {
        setPreviewPage(page ?? null);
        setPreviewOpen(true);
      },
      fleets: fleets === undefined ? undefined : dialogFleets,
    }),
    [available, ready, hasLine, previewAvailable, fleets, dialogFleets, openPublish],
  );

  return (
    <SeriesPublishContext.Provider value={value}>
      {children}
      {available && ready && (
        <PublishDialog
          series={series}
          fleets={dialogFleets}
          open={open}
          onClose={() => setOpen(false)}
          canFtp={has('ftp-upload') && can('manage-workspace')}
        />
      )}
      {previewAvailable && (
        <PreviewDialog
          series={series}
          fleets={dialogFleets}
          open={previewOpen}
          onClose={() => setPreviewOpen(false)}
          onPublish={
            available && ready
              ? () => {
                  setPreviewOpen(false);
                  openPublish();
                }
              : undefined
          }
          canEditNotes={can('score')}
          initialPage={previewPage}
        />
      )}
    </SeriesPublishContext.Provider>
  );
}

/** The series-level Publish and Preview actions. Null outside a series. */
export function useSeriesPublish(): SeriesPublishValue | null {
  return useContext(SeriesPublishContext);
}

/** The Publish button as the series header renders it. Not on the Publishing
 *  tab, which has its own. */
export function SeriesPublishButton() {
  const publish = useSeriesPublish();
  const open = publish?.open;
  const onClick = useCallback(() => open?.(), [open]);
  const onPublishingTab = usePathname()?.endsWith('/publishing') ?? false;
  if (!publish?.available || onPublishingTab) return null;
  // Disabled rather than hidden until the fleets land: a button that appears a
  // moment later is one the eye has to find twice, and the wait is a frame or
  // two on anything but a cold, loaded page.
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={onClick}
      disabled={!publish.ready}
      title="Publish (p)"
      aria-describedby={publish.hasLine ? PUBLISH_LINE_ID : undefined}
    >
      Publish…
    </Button>
  );
}

/** The Preview button as the series header renders it. */
export function SeriesPreviewButton() {
  const publish = useSeriesPublish();
  const openPreview = publish?.openPreview;
  const onClick = useCallback(() => openPreview?.(), [openPreview]);
  if (!publish?.previewAvailable) return null;
  return (
    <Button size="sm" variant="outline" onClick={onClick} title="Preview results (x)">
      Preview
    </Button>
  );
}
