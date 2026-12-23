'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { CheckIcon } from 'lucide-react';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { AddressBox } from '@/components/publishing/address-box';
import { publishLabel, StateLabel } from '@/components/publishing/pages-card';
import { describePublished, publishedAtLabel, plural } from '@/components/publishing/publish-format';
import { FtpPublishNote, HeldRacesNotice, NotScoredYet } from '@/components/publishing/publish-notices';
import { usePublication, type Publication } from '@/components/publishing/use-publication';
import { DEFAULT_PAGE_KEY, type PageAfterPublish } from '@/lib/publish-rows';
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
 * from the series header on every tab: the pages, with the new and changed
 * ones ticked, and Publish. It ends on the same pages, marked with what went
 * out, and the link to send. Everything else about the publication — where it
 * goes, what is on the pages, unpublishing — is on the Publishing tab, where a
 * series' first publish is made too; the dialog says so when it is opened on a
 * series not yet published.
 */
export function PublishDialog({ series, fleets, open, onClose, canFtp }: PublishDialogProps) {
  const pub = usePublication({ series, fleets, open, canFtp });
  const { isPublished, isPublishing, justPublished, published, hasWork } = pub;
  const isLoading = pub.isLoading || (isPublished && !justPublished && pub.statesPhase === 'loading');
  // Whether there is anything to put out. Unticking every page doesn't make
  // it so: the list stays, for the pages to be ticked again.
  const changed = pub.rows.some((r) => r.state !== 'up-to-date' && r.state !== 'empty' && !r.leftOut) || hasWork;
  const tabHref = `/series/${series.id}/publishing`;
  // Under a list long enough to scroll, the link would be out of sight.
  const outcomeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (justPublished) outcomeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [justPublished]);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-xl" data-testid="publish-dialog">
        <DialogHeader>
          <DialogTitle>Publish results</DialogTitle>
          {!isLoading && published && (justPublished || changed) && (
            <p className="text-sm text-muted-foreground">
              Last published {publishedAtLabel(published.publishedAt)}
            </p>
          )}
        </DialogHeader>
        {/* There before it has anything to say: a status added together with
            its words can go unread. */}
        <p role="status" className="sr-only">
          {justPublished && describePublished(justPublished.title, justPublished.pages)}
        </p>

        <DialogBody className="space-y-4 py-1">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : !published ? (
            <p className="text-sm text-muted-foreground" data-testid="publish-first-on-tab">
              This series isn&apos;t published yet. Publish it for the first time from the{' '}
              <Link href={tabHref} className="underline" onClick={onClose}>
                Publishing tab
              </Link>
              .
            </p>
          ) : justPublished || !changed ? (
            <>
              {justPublished ? (
                <PagesAfterPublish pages={justPublished.pages} />
              ) : (
                <>
                  <p className="text-sm">No changes since {publishedAtLabel(published.publishedAt)}.</p>
                  <NotScoredYet held={pub.rows.flatMap((r) => r.held)} className="text-sm" />
                </>
              )}
              <div ref={outcomeRef} className="space-y-4">
                <AddressBox
                  url={pub.address}
                  live
                  {...(justPublished ? { title: justPublished.title, announce: false } : {})}
                />
                {justPublished && <FtpPublishNote pub={pub} />}
              </div>
            </>
          ) : (
            <>
              <PageTicks pub={pub} />
              {pub.retracting.length > 0 && (
                <p className="text-sm text-muted-foreground">
                  {plural(pub.retracting.length, 'fleet page')} will be unpublished.
                </p>
              )}
              <HeldRacesNotice pub={pub} />
              <FtpPublishNote pub={pub} />
              {pub.error && (
                <p className="text-sm text-destructive" role="alert">
                  {pub.error}
                </p>
              )}
            </>
          )}
        </DialogBody>

        <DialogFooter className="sm:items-center sm:justify-between">
          <Link
            href={tabHref}
            onClick={onClose}
            className="py-1 text-center text-sm text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary"
          >
            Add or change pages…
          </Link>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            {isLoading || (changed && published && !justPublished) ? (
              <>
                {!isPublishing && (
                  <Button variant="outline" onClick={onClose}>
                    Cancel
                  </Button>
                )}
                <Button onClick={() => pub.handlePublish()} disabled={isLoading || pub.publishBlocked}>
                  {publishLabel(isPublishing, pub.publishCount)}
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={onClose}>
                {justPublished ? 'Done' : 'Close'}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// The pages are laid out alike before and after a publish, so that each one
// stays where it was.
const PAGES = 'grid grid-cols-2 gap-x-4 gap-y-2.5';
const PAGE = 'flex min-w-0 items-start gap-2 text-sm';
const PAGE_MARK = 'mt-0.5 h-4 w-4 shrink-0';
const PAGE_WORDS = 'flex min-w-0 flex-wrap items-baseline gap-x-2';

/** The pages as ticks, two to a line. Where some have nothing to publish,
 *  those say why they aren't ticked. */
function PageTicks({ pub }: { pub: Publication }) {
  return (
    <div className={PAGES} role="group" aria-label="Pages to publish">
      {pub.rows
        .filter((row) => row.state !== 'empty')
        .map((row) => (
          <label key={row.key} className={`${PAGE} cursor-pointer`}>
            <input
              type="checkbox"
              aria-label={`Publish ${row.label}`}
              checked={row.ticked}
              disabled={pub.busy}
              onChange={() => pub.toggle(row.key)}
              className={PAGE_MARK}
            />
            <span className={PAGE_WORDS}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{row.label}</span>
              {row.state && row.state !== 'changed' && (
                <StateLabel state={row.state} name={row.key === DEFAULT_PAGE_KEY ? 'default' : row.key} due={false} />
              )}
            </span>
          </label>
        ))}
    </div>
  );
}

/** The same pages once published: a check mark on each one that went out, and
 *  why the others have none. */
function PagesAfterPublish({ pages }: { pages: PageAfterPublish[] }) {
  return (
    <ul className={PAGES} aria-label="Pages">
      {pages.map(({ key, label, note, due }) => (
        <li key={key} className={PAGE} data-testid={`published-page-${key === DEFAULT_PAGE_KEY ? 'default' : key}`}>
          {note ? (
            <span className={PAGE_MARK} aria-hidden="true" />
          ) : (
            <CheckIcon className={`${PAGE_MARK} text-green-700 dark:text-green-400`} aria-hidden="true" />
          )}
          <span className={PAGE_WORDS}>
            <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
            {note ? (
              <span
                className={`text-[13px] ${due ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}
              >
                {note}
              </span>
            ) : (
              <span className="sr-only">Published</span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
