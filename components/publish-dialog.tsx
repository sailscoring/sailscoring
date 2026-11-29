'use client';

import { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { FtpSettingsPane } from '@/components/ftp-settings-pane';
import {
  FtpPublishNote,
  HeldRacesNotice,
  PublicationLocationFields,
  PublishedStatusLine,
  PublishPageRows,
  SeriesNoteRows,
} from '@/components/publishing/publish-page-rows';
import { usePublication } from '@/components/publishing/use-publication';
import type { Fleet, Series, UnscoredRaceNote } from '@/lib/types';

export type { UnscoredRaceNote } from '@/lib/types';

export interface PublishDialogProps {
  series: Series;
  fleets: Fleet[];
  open: boolean;
  onClose: () => void;
  /** Whether the scorer can set where pages go on the club's own web server
   *  (feature-gated + manage-workspace: the server rows carry credentials).
   *  When true the dialog offers the FTP tab. Anyone who can publish sends
   *  pages to the paths it holds. */
  canFtp: boolean;
  /** Races waiting for a course. Pages carrying the fleets these belong to are
   *  refused by the server, so the dialog marks them before Publish is pressed
   *  rather than letting the refusal be the first news of it. */
  unscored?: UnscoredRaceNote[];
}

/**
 * In-app results publishing (ADR-008 Phase 9/10, the bilge replacement — #153):
 * the publication's state and actions (`usePublication`) in a dialog, with the
 * club's own website (FTP) on a tab of its own.
 */
export function PublishDialog({ series, fleets, open, onClose, canFtp, unscored = [] }: PublishDialogProps) {
  const pub = usePublication({ series, fleets, open, canFtp, unscored });
  const {
    pages, lonePageLabel, hasBlocks, isLoading, isPublished, error,
    handleUnpublish, handlePublish, isPublishing, isUnpublishing, isRetracting, publishBlocked,
  } = pub;
  // The FTP tab holds where pages go on the club's own site; publishing is
  // always from the Pages tab, which is where the dialog opens.
  const [tab, setTab] = useState<'pages' | 'ftp'>('pages');
  // Every open starts on the Pages tab.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (open) setTab('pages');
  }, [open]);
  /* eslint-enable react-hooks/set-state-in-effect */

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Publish results</DialogTitle>
          {canFtp && (
            <div
              role="tablist"
              aria-label="Publish settings"
              className="mt-1 inline-flex self-start rounded-md bg-muted p-0.5 text-sm"
            >
              {(
                [
                  ['pages', 'Pages'],
                  ['ftp', 'Your website (FTP)'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={tab === value}
                  onClick={() => setTab(value)}
                  className={`rounded px-3 py-1 font-medium transition-colors ${
                    tab === value
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </DialogHeader>

        {tab === 'ftp' ? (
          <>
            <FtpSettingsPane
              series={series}
              pages={pages}
              lonePageLabel={lonePageLabel}
              hasBlocks={hasBlocks}
              onClose={onClose}
            />
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              <Button onClick={() => setTab('pages')}>Back to pages</Button>
            </DialogFooter>
          </>
        ) : (
        <>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <div className="space-y-3 min-w-0">
            {isPublished ? <PublishedStatusLine pub={pub} /> : <PublicationLocationFields pub={pub} />}
            <PublishPageRows pub={pub} />
            <SeriesNoteRows pub={pub} />
            <HeldRacesNotice pub={pub} />
            <FtpPublishNote pub={pub} />
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          {isPublished && (
            <Button
              variant="destructive"
              onClick={handleUnpublish}
              disabled={isPublishing || isUnpublishing || isRetracting}
            >
              {isUnpublishing ? 'Unpublishing…' : 'Unpublish'}
            </Button>
          )}
          <Button onClick={() => handlePublish()} disabled={publishBlocked}>
            {isPublishing ? 'Publishing…' : isPublished ? 'Re-publish' : 'Publish'}
          </Button>
        </DialogFooter>
        </>
        )}
      </DialogContent>
    </Dialog>
  );
}
