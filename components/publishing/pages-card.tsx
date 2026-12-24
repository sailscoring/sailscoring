'use client';

import { useId, useState } from 'react';
import { MoreHorizontalIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { pickableFleets } from '@/lib/split-fleets';
import { subdivisionAxes, subdivisionAxisLabel } from '@/lib/competitor-fields';
import { DEFAULT_PAGE_KEY, type PageRowState } from '@/lib/publish-rows';
import type { PublishingGroup, PublishPageStatus } from '@/lib/types';
import { AddressBox, CopyLinkButton } from './address-box';
import { ChangeLocationDialog, ChangePageUrlDialog } from './change-url-dialogs';
import { PageDialog } from './page-dialog';
import { FtpPublishNote, HeldRacesNotice, NotScoredYet } from './publish-notices';
import { formatNameList, lastSegment, plural, publishedAtLabel } from './publish-format';
import { useExtraPages } from './use-extra-pages';
import type { Publication, PublicationRow, SuppressedFleet } from './use-publication';

/** What is open over the card. */
type Open =
  | { kind: 'location' }
  | { kind: 'url'; row: PublicationRow }
  | { kind: 'add' }
  | { kind: 'edit'; label: string; group?: PublishingGroup; row?: PublicationRow };

/**
 * The pages of a series and everything done to them. The same card at every
 * stage and for every kind of series: the title and Publish, the URL to give
 * out, a row per page, + Add page, and Unpublish series.
 */
export function PagesCard({
  pub,
  onPreview,
}: {
  pub: Publication;
  onPreview?: (page: { fleetName: string; isDefault?: boolean }) => void;
}) {
  const { series, canPublish, published, isPublishing, publishCount, publishBlocked, rows } = pub;
  const extra = useExtraPages(series);
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const headingId = useId();

  return (
    <section className="min-w-0 space-y-4 rounded-lg border bg-card p-5" data-testid="pages-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-[1_1_9rem]">
          <h2 className="font-medium">Pages</h2>
          <p className="text-[13px] text-muted-foreground" data-testid="publication-status">
            {pub.isLoading
              ? 'Loading…'
              : published
                ? `Last published ${publishedAtLabel(published.publishedAt)}`
                : 'Not published yet'}
          </p>
        </div>
        {canPublish && (
          <Button size="sm" onClick={() => pub.handlePublish()} disabled={publishBlocked}>
            {publishLabel(isPublishing, publishCount)}
          </Button>
        )}
      </div>
      {!pub.isLoading && (
        <>
          {pub.error && (
            <p className="text-sm text-destructive" role="alert">
              {pub.error}
            </p>
          )}
          <AddressBox
            url={pub.address}
            live={pub.isPublished}
            {...(pub.justPublished ? { title: pub.justPublished.title } : {})}
            action={
              canPublish && (
                <Button size="sm" variant="outline" onClick={() => setOpen({ kind: 'location' })}>
                  Change URL…
                </Button>
              )
            }
          />
          <HeldRacesNotice pub={pub} />
          <div {...(canPublish ? { role: 'group', 'aria-labelledby': headingId } : {})}>
            {canPublish && <TickHeading id={headingId} pub={pub} />}
            <ul className="border-t" data-testid="page-list">
              {rows.map((row) => (
                <Row
                  key={row.key}
                  pub={pub}
                  row={row}
                  onPreview={onPreview}
                  setOpen={setOpen}
                  extra={extra}
                />
              ))}
              {pub.incomplete.map((group) => (
                <IncompleteRow key={group.id} pub={pub} group={group} setOpen={setOpen} extra={extra} />
              ))}
              {pub.suppressed.map((fleet) => (
                <SuppressedRow key={fleet.name} pub={pub} fleet={fleet} />
              ))}
              {pub.leftovers.map((page) => (
                <LeftoverRow key={page.url} pub={pub} page={page} />
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 empty:hidden">
            <AddPage pub={pub} onClick={() => setOpen({ kind: 'add' })} />
            {pub.isPublished && canPublish && (
              <Button
                variant="link"
                className="h-auto px-0 py-0 underline decoration-primary/40"
                onClick={() => pub.handleUnpublishSeries()}
                disabled={pub.busy}
              >
                Unpublish series…
              </Button>
            )}
          </div>
          <FtpPublishNote pub={pub} />
        </>
      )}

      {open?.kind === 'location' && <ChangeLocationDialog pub={pub} onClose={close} />}
      {open?.kind === 'url' && <ChangePageUrlDialog pub={pub} row={open.row} onClose={close} />}
      {(open?.kind === 'add' || open?.kind === 'edit') && (
        <PageDialog
          series={series}
          label={open.kind === 'add' ? null : open.label}
          {...(open.kind === 'edit' && open.group ? { group: open.group } : {})}
          {...(open.kind === 'edit' && open.row && pub.canNote ? { noteRef: open.row.noteRef } : {})}
          canDefine={pub.canEditPages}
          onSave={({ group, note }) => {
            if (group) {
              extra.savePage(group);
              // A page's name is what it is published under, so a new name
              // is a new page to publish.
              if (open.kind === 'add' || open.group?.name.trim() !== group.name) pub.tickPage(group.name);
            }
            if (note !== undefined && open.kind === 'edit' && open.row) {
              const was = open.row.noteRef;
              if (group && group.name !== was.fleetName) {
                pub.savePageNote({ ...was, fleetName: group.name }, note, was);
              } else {
                pub.savePageNote(was, note);
              }
            }
          }}
          onClose={close}
        />
      )}
    </section>
  );
}

/** What the Publish button says it will do. */
export function publishLabel(isPublishing: boolean, count: number): string {
  if (isPublishing) return 'Publishing…';
  return count > 0 ? `Publish ${plural(count, 'page')}` : 'Publish';
}

/** Says that the ticks are a choice of what to publish, not which pages are
 *  published, with one tick for them all. */
function TickHeading({ id, pub }: { id: string; pub: Publication }) {
  const { rows, allTicked, someTicked, toggleAll, busy } = pub;
  return (
    <div className="flex items-center gap-3 pb-2">
      {rows.length > 1 && (
        // The label is only room to tap: the box is small on a phone.
        <label className="-m-2 cursor-pointer p-2">
          <input
            type="checkbox"
            aria-label="Publish all pages"
            checked={allTicked}
            ref={(el) => {
              if (el) el.indeterminate = someTicked && !allTicked;
            }}
            disabled={busy || rows.every((r) => r.state === 'empty')}
            onChange={toggleAll}
            className="block h-4 w-4 shrink-0"
          />
        </label>
      )}
      <p id={id} className="text-[13px] text-muted-foreground">
        Select pages to publish
      </p>
    </div>
  );
}

const STATE: Record<PageRowState, { label: string; title?: string }> = {
  changed: { label: 'Changed', title: 'Publishing would change this page' },
  'up-to-date': { label: 'Up to date' },
  'not-published': { label: 'Not published' },
  unknown: {
    label: 'Published',
    title: 'Published before Sail Scoring kept track of changes, so it can’t say whether this page has changed',
  },
  leftover: { label: 'No longer updated', title: 'This series no longer has this page' },
  retracting: { label: 'Will be unpublished', title: 'The next publish unpublishes this page' },
  empty: { label: 'Nothing to publish yet' },
};

/** Where a page stands. In amber when the next publish has something to do
 *  about it. */
export function StateLabel({ state, name, due }: { state: PageRowState; name: string; due: boolean }) {
  return (
    <span
      className={`text-[13px] ${due ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}
      title={STATE[state].title}
      data-testid={`page-state-${name}`}
    >
      {STATE[state].label}
    </span>
  );
}

// One line on a wide screen, in columns that hold still from row to row. On
// a phone the name and state take the first line, and the rest wraps under.
const ROW =
  'flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b py-2 sm:grid sm:min-h-12 sm:grid-cols-[1rem_minmax(0,10rem)_9rem_minmax(0,1fr)_6rem_2rem] sm:gap-y-0';
/** The second line on a phone; its parts are columns of the row otherwise. */
const SECOND = 'flex basis-full items-center gap-3 sm:contents';

function RowName({ children, dim = false }: { children: string; dim?: boolean }) {
  return (
    <span
      className={`min-w-0 flex-1 text-sm [overflow-wrap:anywhere] sm:flex-none ${dim ? 'text-muted-foreground' : 'font-medium'}`}
    >
      {children}
    </span>
  );
}

function RowUrl({ url, path }: { url: string | null; path: string }) {
  if (!url) {
    return <span className="min-w-0 flex-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">/{path}</span>;
  }
  return (
    <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        aria-label={url}
        className="text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary"
      >
        /{path}
      </a>
    </span>
  );
}

function Row({
  pub,
  row,
  onPreview,
  setOpen,
  extra,
}: {
  pub: Publication;
  row: PublicationRow;
  onPreview?: (page: { fleetName: string; isDefault?: boolean }) => void;
  setOpen: (open: Open) => void;
  extra: ReturnType<typeof useExtraPages>;
}) {
  const { series, canPublish, canEditPages, canNote, hasBlocks, busy } = pub;
  const { group, label } = row;
  const groups = series.publishingGroups ?? [];
  const at = group ? groups.findIndex((g) => g.id === group.id) : -1;
  const edits = (group !== undefined && canEditPages) || canNote;
  const due = row.state === 'changed' || row.state === 'unknown' || (row.state === 'not-published' && row.ticked);
  return (
    <li data-testid={`page-row-${row.key}`}>
      <div className={ROW}>
        <input
          type="checkbox"
          aria-label={`Publish ${label}`}
          checked={row.ticked}
          disabled={!canPublish || busy || row.state === 'empty'}
          onChange={() => pub.toggle(row.key)}
          className={`h-4 w-4 shrink-0 ${canPublish ? '' : 'invisible'}`}
        />
        <RowName>{label}</RowName>
        <span className="shrink-0">
          {row.state && (
            <StateLabel state={row.state} name={row.key === DEFAULT_PAGE_KEY ? 'default' : row.key} due={due} />
          )}
        </span>
        <div className={SECOND}>
          {hasBlocks ? (
            <span className="min-w-0 flex-1 text-sm text-muted-foreground">One page per sub-series</span>
          ) : (
            <RowUrl url={row.url} path={row.path} />
          )}
          <span className="shrink-0">{row.url && <CopyLinkButton url={row.url} label={label} />}</span>
          <RowMenu label={label}>
            {onPreview && <DropdownMenuItem onSelect={() => onPreview(row.noteRef)}>Preview</DropdownMenuItem>}
            {edits && (
              <DropdownMenuItem
                onSelect={() => setOpen({ kind: 'edit', label, row, ...(group ? { group } : {}) })}
              >
                Edit page…
              </DropdownMenuItem>
            )}
            {canPublish && !hasBlocks && (
              <DropdownMenuItem disabled={busy} onSelect={() => setOpen({ kind: 'url', row })}>
                Change URL…
              </DropdownMenuItem>
            )}
            {group && canEditPages && at > 0 && (
              <DropdownMenuItem onSelect={() => extra.movePage(group.id, -1)}>Move up</DropdownMenuItem>
            )}
            {group && canEditPages && at < groups.length - 1 && (
              <DropdownMenuItem onSelect={() => extra.movePage(group.id, 1)}>Move down</DropdownMenuItem>
            )}
            {row.url && canPublish && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  disabled={busy}
                  onSelect={() => pub.handleUnpublishPage(label, row.url!, row.key)}
                >
                  Unpublish page…
                </DropdownMenuItem>
              </>
            )}
            {group && canEditPages && !row.live && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => extra.confirmDeletePage(group)}>
                  Delete page…
                </DropdownMenuItem>
              </>
            )}
          </RowMenu>
        </div>
      </div>
      <NotScoredYet held={row.held} className="border-b pb-2 text-[13px] sm:pl-7" />
    </li>
  );
}

function RowMenu({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" className="shrink-0" aria-label={`Actions for ${label}`}>
          <MoreHorizontalIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** An added page whose fleets have all been deleted, so it has nothing on it. */
function IncompleteRow({
  pub,
  group,
  setOpen,
  extra,
}: {
  pub: Publication;
  group: PublishingGroup;
  setOpen: (open: Open) => void;
  extra: ReturnType<typeof useExtraPages>;
}) {
  const label = group.name.trim() || 'Unnamed page';
  return (
    <li className={ROW}>
      <span className="h-4 w-4 shrink-0" aria-hidden="true" />
      <RowName dim>{label}</RowName>
      <span className="shrink-0 text-[13px] text-muted-foreground">
        {group.name.trim() ? 'No fleets on it' : 'No name'}
      </span>
      <div className={SECOND}>
        <span className="min-w-0 flex-1" />
        <span className="shrink-0" />
        {pub.canEditPages ? (
          <RowMenu label={label}>
            <DropdownMenuItem onSelect={() => setOpen({ kind: 'edit', label, group })}>Edit page…</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => extra.confirmDeletePage(group)}>
              Delete page…
            </DropdownMenuItem>
          </RowMenu>
        ) : (
          <span />
        )}
      </div>
    </li>
  );
}

/** A fleet with no page of its own while fleet pages are off, and where its
 *  results are instead. */
function SuppressedRow({ pub, fleet }: { pub: Publication; fleet: SuppressedFleet }) {
  const { retracting } = fleet;
  return (
    <li className={ROW} data-testid={`suppressed-fleet-${fleet.name}`}>
      <span className="h-4 w-4 shrink-0" aria-hidden="true" />
      <RowName dim>{fleet.name}</RowName>
      <span className="shrink-0">
        {retracting ? (
          <StateLabel state="retracting" name={fleet.name} due={pub.canPublish} />
        ) : (
          <span className="text-[13px] text-muted-foreground">No page</span>
        )}
      </span>
      <div className={SECOND}>
        <span className="min-w-0 flex-1 text-sm text-muted-foreground sm:col-span-3">
          {fleet.groupNames.length > 0 ? `On ${formatNameList(fleet.groupNames)}` : 'Not on any page'}
        </span>
      </div>
    </li>
  );
}

/** A live page the series no longer has: publishing never updates it, so it
 *  stays as it is until it is unpublished. */
function LeftoverRow({ pub, page }: { pub: Publication; page: PublishPageStatus }) {
  const label = page.subSeriesName ? `${page.subSeriesName} · ${page.fleetName}` : page.fleetName;
  const url = page.url!;
  return (
    <li className={ROW} data-testid="leftover-page">
      <span className="h-4 w-4 shrink-0" aria-hidden="true" />
      <RowName dim>{label}</RowName>
      <span className="shrink-0">
        <StateLabel state="leftover" name={page.fleetName} due={false} />
      </span>
      <div className={SECOND}>
        <RowUrl url={url} path={lastSegment(url)} />
        <span className="shrink-0">
          <CopyLinkButton url={url} label={label} />
        </span>
        {pub.canPublish ? (
          <RowMenu label={label}>
            <DropdownMenuItem
              variant="destructive"
              disabled={pub.busy}
              onSelect={() => pub.handleUnpublishPage(label, url)}
            >
              Unpublish page…
            </DropdownMenuItem>
          </RowMenu>
        ) : (
          <span />
        )}
      </div>
    </li>
  );
}

/** Shown where an added page could make sense: several fleets to put
 *  together, or a field to split one fleet by. */
function AddPage({ pub, onClick }: { pub: Publication; onClick: () => void }) {
  const { series, fleets, canEditPages } = pub;
  if (!canEditPages) return null;
  const axes = (series.enabledCompetitorFields ?? []).includes('subdivision') ? subdivisionAxes(series) : [];
  const several = pickableFleets(fleets).length > 1;
  if (!several && axes.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Button size="sm" variant="outline" onClick={onClick}>
        + Add page
      </Button>
      <span className="text-[13px] text-muted-foreground">
        {several ? 'e.g. several fleets on one page' : `e.g. a table for each ${subdivisionAxisLabel(axes[0])}`}
      </span>
    </div>
  );
}
