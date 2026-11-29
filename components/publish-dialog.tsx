'use client';

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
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
  /** Whether the scorer can see the club's FTP servers (feature-gated +
   *  manage-workspace: the server rows carry credentials), so the website
   *  note can name the one in use. Anyone who can publish sends pages to the
   *  paths the series holds; they are set on the Publishing tab. */
  canFtp: boolean;
  /** Races waiting for a course. Pages carrying the fleets these belong to are
   *  refused by the server, so the dialog marks them before Publish is pressed
   *  rather than letting the refusal be the first news of it. */
  unscored?: UnscoredRaceNote[];
}

/**
 * In-app results publishing (ADR-008 Phase 9/10, the bilge replacement — #153):
 * the publication's state and actions (`usePublication`) in a dialog.
 */
export function PublishDialog({ series, fleets, open, onClose, canFtp, unscored = [] }: PublishDialogProps) {
  const pub = usePublication({ series, fleets, open, canFtp, unscored });
  const {
    isLoading, isPublished, error,
    handleUnpublish, handlePublish, isPublishing, isUnpublishing, isRetracting, publishBlocked,
  } = pub;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Publish results</DialogTitle>
        </DialogHeader>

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
      </DialogContent>
    </Dialog>
  );
}
