'use client';

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import Link from 'next/link';
import {
  FtpPublishNote,
  HeldRacesNotice,
  PublishedStatusLine,
  PublishPageRows,
  SeriesNoteRows,
} from '@/components/publishing/publish-page-rows';
import { usePublication } from '@/components/publishing/use-publication';
import type { Fleet, Series } from '@/lib/types';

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
}

/**
 * The race-day publish (ADR-008 Phase 9/10, the bilge replacement — #153),
 * from the series header on every tab: the pages with their states, the
 * changed ones ticked; their notes; the races holding a page; which pages go
 * to the club's website; and Publish. Everything else about the publication —
 * where it goes, URLs, extra pages, taking pages down, Unpublish — is on the
 * Publishing tab, where a series' first publish is made too; the dialog says
 * so when it is opened on a series not yet published.
 */
export function PublishDialog({ series, fleets, open, onClose, canFtp }: PublishDialogProps) {
  const pub = usePublication({ series, fleets, open, canFtp, onLeave: onClose });
  const { isLoading, isPublished, isPublishing, error, handlePublish, publishBlocked } = pub;
  const tabHref = `/series/${series.id}/publishing`;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Publish results</DialogTitle>
        </DialogHeader>

        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : !isPublished ? (
          <p className="text-sm text-muted-foreground" data-testid="publish-first-on-tab">
            These results aren&apos;t published yet. The first publish — where the pages go,
            and which pages — is made on the{' '}
            <Link href={tabHref} className="underline" onClick={onClose}>
              Publishing tab
            </Link>
            .
          </p>
        ) : (
          <div className="space-y-3 min-w-0">
            <PublishedStatusLine pub={pub} />
            <PublishPageRows pub={pub} />
            <SeriesNoteRows pub={pub} />
            <HeldRacesNotice pub={pub} />
            <FtpPublishNote pub={pub} />
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        )}

        <DialogFooter className="sm:justify-between">
          <Button variant="link" className="px-0" asChild>
            <Link href={tabHref} onClick={onClose}>
              Publishing tab
            </Link>
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
            {isPublished && (
              <Button onClick={() => handlePublish()} disabled={publishBlocked}>
                {isPublishing ? 'Publishing…' : 'Publish'}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
