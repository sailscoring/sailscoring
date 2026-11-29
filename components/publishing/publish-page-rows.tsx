'use client';

import Link from 'next/link';
import { Pencil, StickyNote } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PageNoteEditor } from '@/components/page-note-editor';
import { defaultPageSlug } from '@/lib/publishing';
import { pickableFleets } from '@/lib/split-fleets';
import { subdivisionAxes, subdivisionAxisLabel } from '@/lib/competitor-fields';
import {
  describePageNoteKey,
  pageNoteFor,
  pageNoteKey,
  type NotePageRef,
} from '@/lib/page-note';
import type { FtpPublishOutcome, PublishedPageState, PublishingGroup } from '@/lib/types';
import { describeHeldRaces, formatNameList, sanitizeSlug } from './publish-format';
import type { Publication } from './use-publication';
import { ExtraPageEditor, useExtraPages } from './extra-page-editor';
import { storedFtpPath } from './use-ftp-paths';

/** The note affordance on a page's row: filled once the page carries one,
 *  and titled with the note itself, so a note written three days ago is
 *  seen before it goes out again rather than after. */
function noteButton(pub: Publication, page: NotePageRef) {
  const { canNote, canPublish, series, openNote, setOpenNote } = pub;
  if (!canNote || !canPublish) return null;
  const key = pageNoteKey(page);
  const note = pageNoteFor(series.pageNotes, page);
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-7 w-7 shrink-0 p-0"
      aria-label={`Note on ${page.fleetName}`}
      title={note || 'Add a note to this page'}
      data-testid={`page-note-button-${key}`}
      onClick={() => setOpenNote(openNote === key ? null : key)}
    >
      <StickyNote
        className={`h-4 w-4 ${note ? 'fill-amber-200 text-amber-700 dark:fill-amber-900 dark:text-amber-400' : 'text-muted-foreground'}`}
      />
    </Button>
  );
}

/** The editor, opened beneath the row it belongs to — rather than in a
 *  window over the dialog, which would put a second modal between the
 *  scorer and the page list they are working down. */
function noteEditor(pub: Publication, page: NotePageRef, label: string) {
  const { canNote, canPublish, openNote, series, saveNote, setOpenNote } = pub;
  if (!canPublish) return null;
  const key = pageNoteKey(page);
  if (!canNote || openNote !== key) return null;
  const entry = (series.pageNotes ?? []).find((n) => n.page === key);
  return (
    <PageNoteEditor
      value={pageNoteFor(series.pageNotes, page)}
      label={label}
      {...(entry ? { updatedAt: entry.updatedAt } : {})}
      onSave={(text) => saveNote(page, text)}
      onCancel={() => setOpenNote(null)}
    />
  );
}

/** "Change URL" on a live page's row. Offered only where the dialog can
 *  re-path the page once it unfreezes — so not on a sub-series page, whose
 *  path the server derives per block, and not on a championship's several
 *  results pages, whose standings page carries a link to its race results
 *  baked into the rendered HTML. */
function changeUrlButton(
  pub: Publication,
  label: string,
  url: string,
  reseed: (segment: string) => void,
) {
  const { isPublishing, isUnpublishing, isRetracting, handleChangeUrl, canPublish, context } = pub;
  if (!canPublish || context !== 'tab') return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-7 w-7 shrink-0 p-0"
      aria-label={`Change URL for ${label}`}
      title="Change this page's URL — it goes offline until you publish again"
      disabled={isPublishing || isUnpublishing || isRetracting}
      onClick={() => handleChangeUrl(label, url, reseed)}
    >
      <Pencil className="h-4 w-4 text-muted-foreground" />
    </Button>
  );
}

const STATE_LABEL: Record<PublishedPageState, string> = {
  changed: 'Changed',
  'up-to-date': 'Up to date',
  'not-published': 'Not published',
  unknown: 'Published',
  leftover: 'No longer part of this series',
  retracting: 'Comes down at the next publish',
};

const STATE_TITLE: Partial<Record<PublishedPageState, string>> = {
  changed: 'Publishing would change this page',
  'up-to-date': 'Publishing would put up the same page',
  unknown: 'Published before Sail Scoring kept track of changes, so it can’t say whether this page has changed',
};

/** A row's state: `name` is the page's name, or null for the lone default
 *  page. */
function stateLabel(pub: Publication, name: string | null) {
  const state = pub.stateOf(name);
  if (!state) return null;
  return (
    <span
      className={`shrink-0 text-xs ${state === 'changed' ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}
      title={STATE_TITLE[state]}
      data-testid={`page-state-${name ?? 'default'}`}
    >
      {STATE_LABEL[state]}
    </span>
  );
}

/** Preview on a row of the Publishing tab, opening on that row's page. */
function previewButton(pub: Publication, page: { fleetName: string; isDefault?: boolean }, label: string) {
  if (pub.context !== 'tab' || !pub.onPreview) return null;
  const onPreview = pub.onPreview;
  return (
    <Button
      size="sm"
      variant="outline"
      className="shrink-0"
      aria-label={`Preview ${label}`}
      onClick={() => onPreview(page)}
    >
      Preview
    </Button>
  );
}

/** Take down on a live row of the Publishing tab: the page comes down now,
 *  and `reseed` turns its row back into a page not yet published. */
function takeDownButton(pub: Publication, label: string, url: string, reseed: (segment: string) => void) {
  const { context, canPublish, isPublishing, isUnpublishing, isRetracting, handleTakeDown } = pub;
  if (context !== 'tab' || !canPublish) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      className="shrink-0"
      aria-label={`Take down ${label}`}
      disabled={isPublishing || isUnpublishing || isRetracting}
      onClick={() => handleTakeDown(label, url, reseed)}
    >
      Take down
    </Button>
  );
}

/** The extra page (publishing group) behind a row, when there is one. */
function groupOf(pub: Publication, name: string): PublishingGroup | undefined {
  const groupId = pub.pageByName.get(name)?.groupId;
  return groupId ? (pub.series.publishingGroups ?? []).find((g) => g.id === groupId) : undefined;
}

/** Edit on an extra page's row of the Publishing tab, opening its definition
 *  beneath the row. */
function editPageButton(pub: Publication, name: string) {
  if (pub.context !== 'tab' || !pub.canEditPages) return null;
  const group = groupOf(pub, name);
  if (!group) return null;
  const open = pub.openEditor === group.id;
  return (
    <Button
      size="sm"
      variant={open ? 'secondary' : 'outline'}
      className="shrink-0"
      aria-label={`Edit ${name}`}
      aria-expanded={open}
      onClick={() => pub.setOpenEditor(open ? null : group.id)}
    >
      Edit
    </Button>
  );
}

/** An extra page's definition, open beneath its row. */
function pageEditor(pub: Publication, name: string) {
  const group = groupOf(pub, name);
  if (!group || pub.openEditor !== group.id) return null;
  return <ExtraPageEditor series={pub.series} group={group} onClose={() => pub.setOpenEditor(null)} />;
}

/** A row's path on the club's own site, on the Publishing tab: a field for
 *  those who can see the server (once the workspace has one), else a line
 *  saying where the page also goes. `name` is null for the lone default
 *  page. */
function websitePath(pub: Publication, name: string | null, label: string) {
  const { context, has, canFtp, ftp, series, defaultPage, pageByName } = pub;
  if (context !== 'tab' || !has('ftp-upload')) return null;
  const page = name === null ? defaultPage : pageByName.get(name);
  if (!page) return null;
  if (!canFtp) {
    const path = storedFtpPath(page, series).trim();
    if (!path) return null;
    return (
      <p className="pl-6 text-xs text-muted-foreground">
        Also goes to your website, at <span className="font-mono">{path}</span>
      </p>
    );
  }
  if (!ftp.servers || ftp.servers.length === 0) return null;
  return (
    <div className="pl-6 flex items-center gap-2">
      <span className="shrink-0 text-xs text-muted-foreground">Your website</span>
      <Input
        value={ftp.paths[page.key] ?? ''}
        onChange={(e) => ftp.setPath(page.key, e.target.value)}
        onBlur={ftp.flush}
        placeholder="Not uploaded"
        aria-label={`${label} path`}
        className="flex-1 min-w-0 h-7 text-base sm:text-xs font-mono"
      />
    </div>
  );
}

/** When the publication last went out. Which pages have changed since is on
 *  each page's row. */
export function PublishedStatusLine({ pub }: { pub: Publication }) {
  const { published } = pub;
  if (!published) return null;
  return (
    <p className="text-xs text-muted-foreground">
      Last published {new Date(published.publishedAt).toLocaleString()}
    </p>
  );
}

/** Where a first publish lands (ADR-011): the season, and the event folder
 *  within it. */
export function PublicationLocationFields({ pub }: { pub: Publication }) {
  const {
    folder,
    season,
    setError,
    setFolder,
    setSeason,
    status,
  } = pub;
  return (
    <div className="flex gap-2">
      <div className="space-y-1.5">
        <Label htmlFor="publish-season">Season</Label>
        <select
          id="publish-season"
          value={season}
          onChange={(e) => { setSeason(e.target.value); setError(null); }}
          className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
        >
          {(status?.seasons ?? []).map((s) => (
            <option key={s.label} value={s.label}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
      <div className="flex-1 space-y-1.5">
        <Label htmlFor="publish-folder">Folder</Label>
        <Input
          id="publish-folder"
          value={folder}
          onChange={(e) => { setFolder(sanitizeSlug(e.target.value)); setError(null); }}
          placeholder="e.g. spring-regatta"
        />
      </div>
    </div>
  );
}

/** The page rows: one per page the series publishes, with its tick, URL,
 *  note and Change URL; the fleets folded into combined pages; and the live
 *  pages a publish no longer rebuilds, each with Take down. */
export function PublishPageRows({ pub }: { pub: Publication }) {
  const {
    canPublish,
    allSelected,
    captionByName,
    defaultSubPath,
    effectiveSlug,
    extraPageNames,
    folder,
    folderPrefix,
    frozenPage,
    handleTakeDown,
    has,
    hasBlocks,
    isPublished,
    isPublishing,
    isRetracting,
    isUnpublishing,
    leftovers,
    lonePageLabel,
    lonePageRef,
    loneSelected,
    multiFleet,
    pages,
    pagesPrefix,
    published,
    publishedResultPages,
    raceResults,
    resolvedGroups,
    rows,
    segmentFor,
    selected,
    setError,
    setLoneSelected,
    setSelected,
    setSinglePath,
    setSubPaths,
    singlePath,
    singlePreview,
    slug,
    subPaths,
    suppressedRows,
    toggle,
    toggleAll,
    unscoredByPage,
    urlPrefix,
    workspaceSlug,
    context,
    tickLone,
    series,
    onLeave,
  } = pub;
  return (
    <>
      {multiFleet ? (
        <>
          {/* The tab's status line already links the folder once published. */}
          {!(context === 'tab' && isPublished) && (
          <p className="text-xs text-muted-foreground truncate" title={`${pagesPrefix}/`}>
            Pages live under{' '}
            {isPublished ? (
              // The folder (or slug) index only exists once something's
              // published, so link it only then.
              <a
                href={pagesPrefix}
                target="_blank"
                rel="noreferrer"
                className="font-mono hover:underline"
              >
                {`/p/${workspaceSlug}/${slug}/${folderPrefix ? `${folderPrefix}/` : ''}`}
              </a>
            ) : (
              <span className="font-mono">
                {`/p/${workspaceSlug}/${effectiveSlug || '…'}/${folderPrefix ? `${folderPrefix}/` : ''}`}
              </span>
            )}
          </p>
          )}
          <div className="space-y-1">
            <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground pb-1 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canPublish}
                checked={allSelected}
                onChange={toggleAll}
                className="h-4 w-4 shrink-0"
              />
              <span className="flex-1">{resolvedGroups.length > 0 ? 'Page' : 'Fleet'}</span>
              <span>URL</span>
            </label>
            {/* The dialog scrolls its rows inside itself; the tab is a page. */}
            <div className={context === 'dialog' ? 'space-y-1 max-h-[50dvh] overflow-y-auto' : 'space-y-1'}>
              {rows.map((row) => {
                const checked = selected.has(row.name);
                const segment = segmentFor(row);
                const url = `${urlPrefix}/${segment}`;
                // Dim only an unpublished fleet that's unticked (truly not
                // going public). A published fleet stays live even when
                // unticked — unticking just skips updating it — so it
                // shouldn't read as removed.
                const dim = !checked && !row.frozen;
                return (
                  <div key={row.name} className="space-y-1">
                  <div
                    // Wraps on a phone: the URL keeps a usable width
                    // and the buttons drop beneath it.
                    className={`flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1 ${dim ? 'opacity-50' : ''}`}
                  >
                    <input
                      type="checkbox"
                      disabled={!canPublish}
                      checked={checked}
                      onChange={() => toggle(row.name)}
                      className="h-4 w-4 shrink-0"
                      aria-label={`Publish ${row.name}`}
                    />
                    <span
                      className="w-24 sm:w-36 shrink-0 truncate text-sm"
                      title={row.name}
                    >
                      {row.name}
                    </span>
                    {stateLabel(pub, row.name)}
                    {row.caption && (
                      <span
                        className="min-w-0 max-w-44 truncate text-xs text-muted-foreground"
                        title={row.caption}
                      >
                        {row.caption}
                      </span>
                    )}
                    {hasBlocks ? (
                      <span className="flex-1 basis-40 min-w-0 truncate text-xs text-muted-foreground">
                        one page per sub-series
                      </span>
                    ) : row.frozen ? (
                      <a
                        href={row.publishedUrl ?? url}
                        target="_blank"
                        rel="noreferrer"
                        title={row.publishedUrl ?? url}
                        aria-label={row.publishedUrl ?? url}
                        className="flex-1 basis-40 min-w-0 truncate text-xs font-mono hover:underline"
                      >
                        {segment}
                      </a>
                    ) : context === 'dialog' ? (
                      <span className="flex-1 basis-40 min-w-0 truncate text-xs font-mono text-muted-foreground">
                        {segment || defaultSubPath(row.name)}
                      </span>
                    ) : (
                      <Input
                        value={segment}
                        onChange={(e) => {
                          const v = sanitizeSlug(e.target.value);
                          setSubPaths((p) => ({ ...p, [row.name]: v }));
                          setError(null);
                        }}
                        disabled={!canPublish || !checked}
                        placeholder={defaultSubPath(row.name)}
                        aria-label={`URL for ${row.name}`}
                        className="flex-1 basis-40 min-w-0 h-7 text-xs font-mono"
                      />
                    )}
                    <div className="flex shrink-0 items-center gap-2">
                      {editPageButton(pub, row.name)}
                      {previewButton(pub, { fleetName: row.name }, row.name)}
                      {noteButton(pub, { fleetName: row.name })}
                      {row.frozen &&
                        !hasBlocks &&
                        changeUrlButton(pub, row.name, row.publishedUrl ?? url, (segment) => {
                          setSubPaths((p) => ({ ...p, [row.name]: segment }));
                          setSelected((sel) => new Set(sel).add(row.name));
                        })}
                      {row.frozen && !hasBlocks && context === 'tab' && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="shrink-0"
                          onClick={() => navigator.clipboard.writeText(row.publishedUrl ?? url)}
                        >
                          Copy
                        </Button>
                      )}
                      {row.frozen &&
                        !hasBlocks &&
                        takeDownButton(pub, row.name, row.publishedUrl ?? url, (segment) => {
                          setSubPaths((p) => ({ ...p, [row.name]: segment }));
                          setSelected((sel) => {
                            const next = new Set(sel);
                            next.delete(row.name);
                            return next;
                          });
                        })}
                    </div>
                  </div>
                  {unscoredByPage.has(row.name) && (
                    <p className="pl-6 text-xs text-destructive">
                      {formatNameList(unscoredByPage.get(row.name)!.map((u) => u.raceLabel))}
                      {unscoredByPage.get(row.name)!.length === 1 ? ' is' : ' are'} not scored
                      yet — waiting for the course. This page is held until you enter it, or
                      publish without the race.
                    </p>
                  )}
                  {websitePath(pub, row.name, row.name)}
                  {noteEditor(pub, { fleetName: row.name }, row.name)}
                  {pageEditor(pub, row.name)}
                  </div>
                );
              })}
              {/* Fleets while individual pages are off: visible so
                  nothing reads as vanished, but not selectable — they
                  publish through the combined pages (or, uncovered,
                  not at all). */}
              {suppressedRows.map((row) => {
                const note = row.groupNames.length > 0
                  ? `→ in ${row.groupNames.join(', ')}`
                  : 'not on any combined page — not published';
                return (
                  <div
                    key={`suppressed-${row.name}`}
                    className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1 opacity-50"
                    data-testid={`suppressed-fleet-${row.name}`}
                  >
                    <span className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span
                      className="w-24 sm:w-36 shrink-0 truncate text-sm"
                      title={row.name}
                    >
                      {row.name}
                    </span>
                    <span
                      className="flex-1 basis-40 min-w-0 truncate text-xs text-muted-foreground"
                      title={note}
                    >
                      {note}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : isPublished ? (
        // A publication can carry pages the dialog cannot enumerate
        // before publishing, so the published view lists every live
        // results page, not just the first. The prize sheet and the
        // other extra pages keep their own rows below.
        <div className="space-y-1.5">
          {(publishedResultPages ?? (singlePreview ? [singlePreview] : [])).map((p) => (
            <div key={p.url} className="space-y-1">
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1">
              {/* Re-publishing is per page here as much as anywhere: a
                  live page left unticked stays up untouched rather than
                  being rebuilt. Only the lone default page can be
                  singled out — the others reach the server by name, and
                  this branch is where the dialog does not reliably know
                  them. */}
              <input
                type="checkbox"
                checked={publishedResultPages ? true : loneSelected}
                disabled={!canPublish || !!publishedResultPages}
                onChange={(e) => { tickLone(e.target.checked); setError(null); }}
                className="h-4 w-4 shrink-0"
                aria-label={`Publish ${publishedResultPages ? p.fleetName : lonePageLabel}`}
                title={publishedResultPages ? undefined : 'Untick to leave this page as it is'}
              />
              {publishedResultPages && (
                <span className="w-24 sm:w-36 shrink-0 truncate text-sm" title={p.fleetName}>
                  {p.fleetName}
                </span>
              )}
              {stateLabel(pub, publishedResultPages ? p.fleetName : null)}
              <div className="flex-1 basis-40 min-w-0 overflow-hidden">
                {/* direction: rtl makes the ellipsis clip the (shared) start of
                    the URL and keep the distinguishing end visible; text-align:
                    left keeps it left-aligned when it fits. The URL is a single
                    LTR run so its character order is unaffected. */}
                <a
                  href={p.url}
                  target="_blank"
                  rel="noreferrer"
                  title={p.url}
                  className="text-xs font-mono truncate block hover:underline"
                  style={{ direction: 'rtl', textAlign: 'left' }}
                >
                  {p.url}
                </a>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {previewButton(
                  pub,
                  publishedResultPages ? { fleetName: p.fleetName } : { fleetName: lonePageLabel, isDefault: true },
                  publishedResultPages ? p.fleetName : lonePageLabel,
                )}
                {noteButton(pub, publishedResultPages ? { fleetName: p.fleetName } : lonePageRef)}
                {!publishedResultPages &&
                  !hasBlocks &&
                  changeUrlButton(pub, lonePageLabel, p.url, (segment) => {
                    setSinglePath(segment);
                    setLoneSelected(true);
                  })}
                {context === 'tab' && (
                  <Button size="sm" variant="outline" className="shrink-0" onClick={() => navigator.clipboard.writeText(p.url)}>
                    Copy
                  </Button>
                )}
                {!publishedResultPages &&
                  !hasBlocks &&
                  takeDownButton(pub, lonePageLabel, p.url, (segment) => {
                    setSinglePath(segment);
                    setLoneSelected(false);
                  })}
              </div>
            </div>
            {websitePath(
              pub,
              publishedResultPages ? p.fleetName : null,
              publishedResultPages ? p.fleetName : lonePageLabel,
            )}
            {noteEditor(pub, 
              publishedResultPages ? { fleetName: p.fleetName } : lonePageRef,
              publishedResultPages ? p.fleetName : lonePageLabel,
            )}
            </div>
          ))}
          {/* The results page has never gone out — the publication is an
              entry list, or a prize sheet, alone. Offer it here, unticked
              and with an editable URL, exactly as a not-yet-live extra
              page is offered below; otherwise there is no way to publish
              it later. */}
          {!publishedResultPages && !singlePreview && (
            <div className="space-y-1">
            <div className={`flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1 ${loneSelected ? '' : 'opacity-50'}`}>
              <input
                type="checkbox"
                disabled={!canPublish}
                checked={loneSelected}
                onChange={(e) => { tickLone(e.target.checked); setError(null); }}
                className="h-4 w-4 shrink-0"
                aria-label={`Publish ${lonePageLabel}`}
              />
              <span className="w-24 sm:w-36 shrink-0 truncate text-sm">{lonePageLabel}</span>
              {stateLabel(pub, null)}
              {context === 'dialog' ? (
                <span className="flex-1 basis-40 min-w-0 truncate text-xs font-mono text-muted-foreground">
                  {singlePath || defaultPageSlug(raceResults)}
                </span>
              ) : (
              <Input
                disabled={!canPublish}
                value={singlePath}
                onChange={(e) => { setSinglePath(sanitizeSlug(e.target.value)); setError(null); }}
                placeholder={defaultPageSlug(raceResults)}
                aria-label="Page URL"
                className="flex-1 basis-40 min-w-0 h-7 text-xs font-mono"
              />
              )}
              {previewButton(pub, { fleetName: lonePageLabel, isDefault: true }, lonePageLabel)}
              {noteButton(pub, lonePageRef)}
            </div>
            {websitePath(pub, null, lonePageLabel)}
            {noteEditor(pub, lonePageRef, lonePageLabel)}
            </div>
          )}
        </div>
      ) : hasBlocks ? (
        <p className="text-xs text-muted-foreground truncate" title={`${urlPrefix}/`}>
          Each sub-series publishes its own page under{' '}
          <span className="font-mono">/p/{workspaceSlug}/{effectiveSlug || '…'}/</span>
        </p>
      ) : (
        // First publish of a single-fleet series: the standings page,
        // laid out symmetrically with its optional prizes sibling below
        // — a (fixed) checkbox, the page name, its editable segment.
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground truncate" title={`${urlPrefix}/${folder || '…'}/`}>
            Pages live under{' '}
            <span className="font-mono">
              /p/{workspaceSlug}/{effectiveSlug || '…'}/{folder || '…'}/
            </span>
          </p>
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1">
            <input
              type="checkbox"
              disabled={!canPublish}
              checked={loneSelected}
              onChange={(e) => { tickLone(e.target.checked); setError(null); }}
              className="h-4 w-4 shrink-0"
              aria-label={`Publish ${lonePageLabel}`}
            />
            <span className="w-24 sm:w-36 shrink-0 truncate text-sm">{lonePageLabel}</span>
            {stateLabel(pub, null)}
            <Input
              disabled={!canPublish}
              value={singlePath}
              onChange={(e) => {
                setSinglePath(sanitizeSlug(e.target.value));
                setError(null);
              }}
              placeholder={defaultPageSlug(raceResults)}
              aria-label="Page URL"
              className="flex-1 basis-40 min-w-0 h-7 text-xs font-mono"
            />
            {previewButton(pub, { fleetName: lonePageLabel, isDefault: true }, lonePageLabel)}
            {noteButton(pub, lonePageRef)}
          </div>
          {websitePath(pub, null, lonePageLabel)}
          {noteEditor(pub, lonePageRef, lonePageLabel)}
        </div>
      )}

      {/* A single-fleet series' other pages — an axis-sectioned page,
          the prize sheet — each an optional row below the lone results
          page (multi-fleet series list them as ordinary rows above). */}
      {extraPageNames.map((name) => {
        const frozen = frozenPage(name);
        const url =
          (published?.pages ?? []).find((p) => p.fleetName === name)?.url ??
          `${urlPrefix}/${subPaths[name] || defaultSubPath(name)}`;
        const checked = selected.has(name);
        const caption = captionByName.get(name);
        return (
          <div key={name} className="space-y-1">
          <div
            className={`flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1 ${!checked && !frozen ? 'opacity-50' : ''}`}
          >
            <input
              type="checkbox"
              disabled={!canPublish}
              checked={checked}
              onChange={() => toggle(name)}
              className="h-4 w-4 shrink-0"
              aria-label={`Publish ${name}`}
            />
            <span className="w-24 sm:w-36 shrink-0 truncate text-sm" title={name}>
              {name}
            </span>
            {stateLabel(pub, name)}
            {caption && (
              <span
                className="min-w-0 max-w-44 truncate text-xs text-muted-foreground"
                title={caption}
              >
                {caption}
              </span>
            )}
            {frozen ? (
              // Same treatment as the published standings link: the full
              // URL, rtl-truncated so the distinguishing tail stays
              // visible when it clips.
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                title={url}
                className="flex-1 basis-40 min-w-0 truncate text-xs font-mono hover:underline"
                style={{ direction: 'rtl', textAlign: 'left' }}
              >
                {url}
              </a>
            ) : context === 'dialog' ? (
              <span className="flex-1 min-w-0 truncate text-xs font-mono text-muted-foreground">
                {subPaths[name] || defaultSubPath(name)}
              </span>
            ) : (
              <Input
                value={subPaths[name] ?? ''}
                onChange={(e) => {
                  const v = sanitizeSlug(e.target.value);
                  setSubPaths((p) => ({ ...p, [name]: v }));
                  setError(null);
                }}
                disabled={!canPublish || !checked}
                placeholder={defaultSubPath(name)}
                aria-label={`URL for ${name}`}
                className="flex-1 min-w-0 h-7 text-xs font-mono"
              />
            )}
            <div className="flex shrink-0 items-center gap-2">
              {editPageButton(pub, name)}
              {previewButton(pub, { fleetName: name }, name)}
              {noteButton(pub, { fleetName: name })}
              {frozen &&
                !hasBlocks &&
                changeUrlButton(pub, name, url, (segment) => {
                  setSubPaths((p) => ({ ...p, [name]: segment }));
                  setSelected((sel) => new Set(sel).add(name));
                })}
              {frozen && context === 'tab' && (
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => navigator.clipboard.writeText(url)}
                >
                  Copy
                </Button>
              )}
              {frozen &&
                !hasBlocks &&
                takeDownButton(pub, name, url, (segment) => {
                  setSubPaths((p) => ({ ...p, [name]: segment }));
                  setSelected((sel) => {
                    const next = new Set(sel);
                    next.delete(name);
                    return next;
                  });
                })}
            </div>
          </div>
          {websitePath(pub, name, name)}
          {noteEditor(pub, { fleetName: name }, name)}
          {pageEditor(pub, name)}
          </div>
        );
      })}

      {/* Live pages the series no longer builds — a deleted extra page,
          a renamed fleet. A publish carries them unchanged, so they
          would stay up for good; each can be taken down here. */}
      {leftovers.length > 0 && context === 'dialog' && (
        <p className="border-t pt-2 text-xs text-muted-foreground" data-testid="leftover-pages">
          {leftovers.length === 1 ? 'A page' : `${leftovers.length} pages`} no longer part of this
          series {leftovers.length === 1 ? 'is' : 'are'} still live.{' '}
          <Link href={`/series/${series.id}/publishing`} className="underline" onClick={onLeave}>
            Take {leftovers.length === 1 ? 'it' : 'them'} down on the Publishing tab
          </Link>
          .
        </p>
      )}
      {leftovers.length > 0 && context === 'tab' && (
        <div className="space-y-1.5 border-t pt-2" data-testid="leftover-pages">
          <p className="text-sm font-medium">No longer part of this series</p>
          <p className="text-xs text-muted-foreground">
            {leftovers.length === 1 ? 'This page is' : 'These pages are'} still live,
            but publishing no longer updates {leftovers.length === 1 ? 'it' : 'them'}.
          </p>
          {leftovers.map((p) => {
            const label = p.subSeriesName ? `${p.subSeriesName} · ${p.fleetName}` : p.fleetName;
            return (
              <div
                key={p.url}
                className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1"
              >
                <span className="w-24 sm:w-36 shrink-0 truncate text-sm" title={label}>
                  {label}
                </span>
                <a
                  href={p.url}
                  target="_blank"
                  rel="noreferrer"
                  title={p.url}
                  className="flex-1 basis-40 min-w-0 truncate text-xs font-mono hover:underline"
                  style={{ direction: 'rtl', textAlign: 'left' }}
                >
                  {p.url}
                </a>
                {canPublish && <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  aria-label={`Take down ${label}`}
                  disabled={isPublishing || isUnpublishing || isRetracting}
                  onClick={() => handleTakeDown(label, p.url)}
                >
                  Take down
                </Button>}
              </div>
            );
          })}
        </div>
      )}

    </>
  );
}

/**
 * Below the page rows on the Publishing tab: the extra pages that don't make a
 * page yet (no name, or no fleets chosen), each with its definition; + Add
 * page; and whether the fleets still get pages of their own. Shown where an
 * extra page could make sense — several fleets, a subdivision axis to section
 * one by — or where the series already has one.
 */
export function ExtraPagesControls({ pub }: { pub: Publication }) {
  const { series, fleets, pages, canEditPages, openEditor, setOpenEditor, context } = pub;
  const { addGroup, setPublishIndividualFleetPages } = useExtraPages(series);
  if (context !== 'tab' || !canEditPages) return null;
  const groups = series.publishingGroups ?? [];
  const axes = (series.enabledCompetitorFields ?? []).includes('subdivision')
    ? subdivisionAxes(series)
    : [];
  if (pickableFleets(fleets).length <= 1 && axes.length === 0 && groups.length === 0) return null;
  const onPage = new Set(pages.flatMap((p) => (p.groupId ? [p.groupId] : [])));
  const incomplete = groups.filter((g) => !onPage.has(g.id));
  const hasExtraPages = groups.length > 0;
  return (
    <div className="space-y-2 border-t pt-2" data-testid="extra-pages">
      {incomplete.map((group) => (
        <div key={group.id} className="space-y-1">
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1">
            <span className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="w-24 sm:w-36 shrink-0 truncate text-sm" title={group.name}>
              {group.name.trim() || 'Unnamed page'}
            </span>
            <span className="flex-1 basis-40 min-w-0 truncate text-xs text-muted-foreground">
              not published until it has a name and its fleets
            </span>
            <Button
              size="sm"
              variant={openEditor === group.id ? 'secondary' : 'outline'}
              className="shrink-0"
              aria-label={`Edit ${group.name.trim() || 'unnamed page'}`}
              aria-expanded={openEditor === group.id}
              onClick={() => setOpenEditor(openEditor === group.id ? null : group.id)}
            >
              Edit
            </Button>
          </div>
          {openEditor === group.id && (
            <ExtraPageEditor series={series} group={group} onClose={() => setOpenEditor(null)} />
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <Button size="sm" variant="outline" onClick={() => setOpenEditor(addGroup())}>
          + Add page
        </Button>
        {hasExtraPages && (
          <label className="flex items-start gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={series.publishIndividualFleetPages ?? true}
              onChange={(e) => setPublishIndividualFleetPages(e.target.checked)}
              className="mt-0.5 h-4 w-4"
            />
            <span>
              Publish individual per-fleet pages
              <span className="block text-xs text-muted-foreground">
                Untick to publish only the extra pages. A fleet that isn&apos;t on any of
                them isn&apos;t published at all.
              </span>
            </span>
          </label>
        )}
      </div>
      {!hasExtraPages && (
        <p className="text-xs text-muted-foreground">
          An extra page publishes alongside the per-fleet ones. It can carry several
          fleets&apos; results together — an &ldquo;Overall&rdquo; page with every
          fleet&apos;s standings, or a single class page covering its scratch and handicap
          fleets
          {axes.length > 0
            ? ` — or split one set of results by ${axes.map((a) => subdivisionAxisLabel(a)).join(' or ')}, a table per value`
            : ''}
          .
        </p>
      )}
    </div>
  );
}

/** The note that goes on every page of the publication, and any note left
 *  behind by a page the series no longer builds. */
export function SeriesNoteRows({ pub }: { pub: Publication }) {
  const {
    SERIES_NOTE,
    canNote,
    openNote,
    orphanNotes,
    saveNote,
    setOpenNote,
    updateNotes,
    series,
    context,
  } = pub;
  return (
    <>
      {/* The note that goes on every page of the publication, and any
          note left behind by a page the series no longer builds. */}
      {canNote && (
        <div className={context === 'tab' ? 'space-y-1' : 'space-y-1 border-t pt-2'}>
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1">
            <span className="w-24 sm:w-36 shrink-0 truncate text-sm text-muted-foreground">
              Every page
            </span>
            <span
              className="flex-1 basis-40 min-w-0 truncate text-xs text-muted-foreground"
              title={series.seriesNote || undefined}
            >
              {series.seriesNote?.trim()
                ? series.seriesNote
                : 'No note on every page.'}
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 w-7 shrink-0 p-0"
              aria-label="Note on every page"
              title={series.seriesNote || 'Add a note to every page'}
              data-testid="page-note-button-every-page"
              onClick={() => setOpenNote(openNote === SERIES_NOTE ? null : SERIES_NOTE)}
            >
              <StickyNote
                className={`h-4 w-4 ${series.seriesNote?.trim() ? 'fill-amber-200 text-amber-700 dark:fill-amber-900 dark:text-amber-400' : 'text-muted-foreground'}`}
              />
            </Button>
          </div>
          {openNote === SERIES_NOTE && (
            <PageNoteEditor
              value={series.seriesNote ?? ''}
              label="every page"
              placeholder="Something every page of this publication should say"
              onSave={(text) => saveNote(null, text)}
              onCancel={() => setOpenNote(null)}
            />
          )}
          {orphanNotes.map((note) => (
            <div key={note.page} className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1 opacity-60">
              <span className="w-24 sm:w-36 shrink-0 truncate text-xs text-muted-foreground">
                {describePageNoteKey(note.page)}
              </span>
              <span className="flex-1 basis-40 min-w-0 truncate text-xs text-muted-foreground" title={note.text}>
                no such page any more — {note.text}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 shrink-0 px-2 text-xs"
                onClick={() =>
                  updateNotes.mutate({
                    id: series.id,
                    notes: (s) => ({
                      pageNotes: (s.pageNotes ?? []).filter((n) => n.page !== note.page),
                    }),
                  })
                }
              >
                Remove
              </Button>
            </div>
          ))}
        </div>
      )}

    </>
  );
}

/** The races holding the pages ticked, and the one decision that gets past
 *  them. */
export function HeldRacesNotice({ pub }: { pub: Publication }) {
  const {
    allowUnscored,
    heldNow,
    heldSelected,
    pages,
    races,
    setAllowUnscored,
    setError,
    series,
  } = pub;
  return (
    <>
      {/* The refusal, before the button rather than after it: which
          race is unscored, and the one decision that gets past it.
          Publishing without the race is not publishing a blank column —
          the race is already out of the standings, and every page says
          what it is waiting for. */}
      {heldSelected && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 space-y-2">
          <p className="text-sm text-destructive">
            {describeHeldRaces(heldNow, series.orcScoringOptions).join(' ')} Enter the course,
            or change the race&apos;s scoring option, or publish the races that are scored.
          </p>
          <label className="flex items-start gap-2 text-sm text-destructive">
            <input
              type="checkbox"
              checked={allowUnscored}
              onChange={(e) => { setAllowUnscored(e.target.checked); setError(null); }}
              className="h-4 w-4 mt-0.5 shrink-0"
            />
            <span>
              Publish without{' '}
              {formatNameList([...new Set(heldNow.map((u) => u.raceLabel))])}. The pages say
              the race is waiting for its course.
            </span>
          </label>
        </div>
      )}

    </>
  );
}

/** Which pages also go to the club's own site, and how the last publish
 *  fared there. */
export function FtpPublishNote({ pub }: { pub: Publication }) {
  const {
    ftpHostLabel,
    ftpOutcome,
    ftpPageNames,
    ftpServerMissing,
    has,
    outcomeLabel,
  } = pub;
  return (
    <>
      {ftpPageNames.length > 0 && !ftpOutcome && (
        <p
          className={`text-xs ${ftpServerMissing ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`}
          data-testid="ftp-publish-hint"
        >
          {ftpServerMissing
            ? `${formatNameList(ftpPageNames)} ${ftpPageNames.length === 1 ? 'has' : 'have'} a path on your website, but no FTP server is chosen — pick one under Your website on the Publishing tab.`
            : `Publishing ${formatNameList(ftpPageNames)} also uploads ${ftpPageNames.length === 1 ? 'it' : 'them'} to ${ftpHostLabel}.`}
        </p>
      )}
      {ftpOutcome && <FtpOutcomeNote outcome={ftpOutcome} label={outcomeLabel} />}

    </>
  );
}

/**
 * The Publishing tab's Your website section: which of the workspace's FTP
 * servers the series' pages go to. Each page's path is on its row; a page
 * with no path stays off the club's site. Shown to those who can see the
 * servers (`ftp-upload`, and owners and admins, since the rows carry
 * credentials).
 */
export function YourWebsiteCard({ pub }: { pub: Publication }) {
  const { has, canFtp, ftp, hasBlocks } = pub;
  if (!has('ftp-upload') || !canFtp) return null;
  return (
    <section className="bg-card border rounded-lg p-5 space-y-3" data-testid="your-website">
      <h2 className="text-sm font-medium">Your website</h2>
      {ftp.servers !== undefined && ftp.servers.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No FTP servers configured.{' '}
          <Link href="/workspace" className="underline">
            Add one in Workspace Settings.
          </Link>
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            Publishing a page also uploads it to your website, at the path on its row. A page
            with no path stays off your website.
            {hasBlocks && ' Each block’s page goes to the path with the block’s name added (results.html → results-winter.html).'}
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="ftp-server">Server</Label>
            <Select value={ftp.serverId} onValueChange={ftp.pickServer}>
              <SelectTrigger id="ftp-server" className="w-full">
                <SelectValue placeholder="Select a server…" />
              </SelectTrigger>
              <SelectContent>
                {ftp.servers?.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.ftps ? 'ftps' : 'ftp'}://{s.host}:{s.port}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * How a publish fared on the club's own site. The publication itself stands
 * whatever this says — so a failure reads as what's missing from the club's
 * site, and publishing again is the retry.
 */
export function FtpOutcomeNote({
  outcome,
  label,
}: {
  outcome: FtpPublishOutcome;
  label: (p: { fleetName: string; subSeriesName?: string }) => string;
}) {
  const names = (ps: { fleetName: string; subSeriesName?: string }[]) => formatNameList(ps.map(label));
  const missing = [...(outcome.failed ? [outcome.failed] : []), ...outcome.notAttempted];
  return (
    <div className="space-y-1 text-sm" data-testid="ftp-outcome">
      {outcome.uploaded.length > 0 && (
        <p className="text-green-600 dark:text-green-400">
          Uploaded {names(outcome.uploaded)} to {outcome.host}.
        </p>
      )}
      {outcome.host === null && missing.length > 0 && (
        <p className="text-destructive">
          Not uploaded to your website: no FTP server is chosen for this series. Pick one
          under Your website on the Publishing tab, then publish again.
        </p>
      )}
      {outcome.failed && (
        <p className="text-destructive">
          Couldn&apos;t upload {label(outcome.failed)} to {outcome.host}: {outcome.failed.error}.{' '}
          {missing.length === 1
            ? 'It is published here but not on your website.'
            : `${names(missing)} are published here but not on your website.`}{' '}
          Publish again to retry.
        </p>
      )}
      {outcome.unmapped.length > 0 && (
        <p className="text-xs text-muted-foreground">
          No path on your website for {names(outcome.unmapped)}, so{' '}
          {outcome.unmapped.length === 1 ? 'it stays' : 'they stay'} here only.
        </p>
      )}
    </div>
  );
}
