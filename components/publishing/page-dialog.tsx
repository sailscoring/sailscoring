'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useCompetitorsBySeries } from '@/hooks/use-competitors';
import { useFleetsBySeries } from '@/hooks/use-fleets';
import { useMediaQuery } from '@/hooks/use-media-query';
import { subdivisionAxes, subdivisionAxisLabel } from '@/lib/competitor-fields';
import { PAGE_NOTE_MAX_LENGTH, pageNoteFor, pageNoteKey, withPageNote, type NotePageRef } from '@/lib/page-note';
import {
  draftOfPage,
  pageOfDraft,
  publishingGroupError,
  PUBLISHING_GROUP_NAME_MAX_LENGTH,
  type PageDraft,
} from '@/lib/publishing-groups';
import { pickableFleets } from '@/lib/split-fleets';
import type { Fleet, PublishingGroup, Series } from '@/lib/types';
import { PagePreview, type PreviewDraft } from './page-preview';
import { publishedAtLabel } from './publish-format';

export interface PageDialogProps {
  series: Series;
  /** The page's name on the list; null to add one. */
  label: string | null;
  /** The added page being edited; undefined for a new one, and for a page the
   *  series makes itself, which only takes a note. */
  group?: PublishingGroup;
  /** The page's identity for its note, where the viewer may write one. */
  noteRef?: NotePageRef;
  /** Whether the viewer may change what is on the page. */
  canDefine: boolean;
  onSave: (saved: { group?: PublishingGroup; note?: string }) => void;
  onClose: () => void;
}

/**
 * Add page, and Edit page on a page's menu: the page's name, its fleets and
 * how much of the results it shows (#255, #390), and the note on it (#511).
 * A page the series makes itself has only the note. Nothing is saved until
 * the button is pressed.
 *
 * On a wide screen the page itself shows below the choices and follows them;
 * on a narrow one the dialog is the choices alone.
 */
export function PageDialog({ series, label, group, noteRef, canDefine, onSave, onClose }: PageDialogProps) {
  const adding = label === null;
  const { data: fleetsData } = useFleetsBySeries(series.id);
  // Round-owned fleets (split-fleet ceremonies) never publish their own
  // pages, so they can't be on an added page either.
  const fleets = [...pickableFleets(fleetsData ?? [])].sort((a, b) => a.displayOrder - b.displayOrder);
  const axes = (series.enabledCompetitorFields ?? []).includes('subdivision') ? subdivisionAxes(series) : [];
  const defines = canDefine && (adding || group !== undefined);
  const [draft, setDraft] = useState<PageDraft>(() => {
    const start = draftOfPage(group ?? null, fleets);
    // One fleet has nothing to put together, so its page is cut by an axis.
    return !group && fleets.length <= 1 && axes.length > 0 ? { ...start, sectionAxisId: axes[0].id } : start;
  });
  const [id] = useState(() => group?.id ?? crypto.randomUUID());
  const savedNote = noteRef ? pageNoteFor(series.pageNotes, noteRef) : '';
  const [note, setNote] = useState(savedNote);

  const candidate = pageOfDraft(draft, id, fleets, group ?? null);
  const problem = defines
    ? publishingGroupError(
        candidate,
        [...(series.publishingGroups ?? []).filter((g) => g.id !== id), candidate],
        fleets,
        subdivisionAxes(series),
      )
    : null;
  // A name or a fleet still to be given is what the disabled button says;
  // only a name that can't be used is said in words.
  const missing = !candidate.name || (candidate.fleetMode === 'chosen' && candidate.fleetIds.length === 0);

  const update = (changes: Partial<PageDraft>) => setDraft((prev) => ({ ...prev, ...changes }));

  function save() {
    if (problem) return;
    // A note is kept by its page's name, so it is saved again under a new one.
    const renamed = group !== undefined && group.name.trim() !== candidate.name;
    onSave({
      ...(defines ? { group: candidate } : {}),
      ...(noteRef && (note.trim() !== savedNote.trim() || (renamed && note.trim())) ? { note: note.trim() } : {}),
    });
    onClose();
  }

  const wide = useMediaQuery('(min-width: 1024px)');
  const preview = previewOf();
  function previewOf(): PreviewDraft | null {
    const withNote = (page: NotePageRef) => (noteRef ? { pageNotes: withPageNote(series.pageNotes, page, note) } : {});
    if (!defines) {
      return noteRef ? { page: noteRef, changes: { ...withNote(noteRef), publishingGroups: [] } } : null;
    }
    if (candidate.fleetMode === 'chosen' && candidate.fleetIds.length === 0) return null;
    const page = { ...candidate, name: candidate.name || 'New page' };
    return {
      page: { fleetName: page.name },
      changes: {
        ...withNote({ fleetName: page.name }),
        publishingGroups: [page],
        publishIndividualFleetPages: false,
      },
    };
  }

  const fields = (
    <>
      {defines && (
        <PageFields
          series={series}
          draft={draft}
          update={update}
          fleets={fleets}
          axes={axes}
          nameError={missing ? null : problem}
        />
      )}
      {noteRef && (
        <Field label="Note" htmlFor="page-note" className="min-w-0 lg:basis-full">
          <textarea
            id="page-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            maxLength={PAGE_NOTE_MAX_LENGTH}
            placeholder="e.g. Race 4 abandoned"
            data-testid="page-note-text"
            className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs md:text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
          <NoteWritten series={series} noteRef={noteRef} />
        </Field>
      )}
    </>
  );

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        aria-describedby={undefined}
        className={wide ? 'h-[90dvh] sm:max-w-5xl' : ''}
        data-testid="page-dialog"
      >
        <DialogHeader>
          <DialogTitle>{adding ? 'Add page' : `Edit ${label}`}</DialogTitle>
        </DialogHeader>
        <DialogBody className="lg:flex lg:flex-col lg:gap-4">
          <form
            id="page-form"
            className="space-y-5 py-1 lg:-mx-1 lg:flex lg:max-h-[45%] lg:shrink-0 lg:flex-wrap lg:items-start lg:gap-x-8 lg:gap-y-4 lg:space-y-0 lg:overflow-y-auto lg:px-1"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            {fields}
          </form>
          {wide && (
            <div className="min-h-0 flex-1">
              <PagePreview seriesId={series.id} draft={preview} prompt="Choose a fleet to see the page." />
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="page-form" disabled={problem !== null}>
            {adding ? 'Add page' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  htmlFor,
  action,
  className,
  children,
}: {
  label: string;
  htmlFor?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const heading = (
    <div className="mb-2 flex items-center justify-between gap-2 text-sm font-medium">
      {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
      {action}
    </div>
  );
  return htmlFor ? (
    <div className={className}>
      {heading}
      {children}
    </div>
  ) : (
    <div role="group" aria-label={label} className={className}>
      {heading}
      {children}
    </div>
  );
}

const CHOICE = 'flex cursor-pointer items-center gap-2 text-sm';

/** What is on an added page. */
function PageFields({
  series,
  draft,
  update,
  fleets,
  axes,
  nameError,
}: {
  series: Series;
  draft: PageDraft;
  update: (changes: Partial<PageDraft>) => void;
  fleets: Fleet[];
  axes: ReturnType<typeof subdivisionAxes>;
  nameError: string | null;
}) {
  const allTicked = fleets.every((f) => draft.fleetIds.includes(f.id));
  // A series publishing race results only (#347) does so on every page.
  const racesOnly = series.publishDetail === 'races';
  return (
    <>
      <Field label="Page name" htmlFor="page-name" className="lg:w-56">
        <Input
          id="page-name"
          value={draft.name}
          maxLength={PUBLISHING_GROUP_NAME_MAX_LENGTH}
          placeholder="e.g. All classes IRC"
          autoComplete="off"
          aria-invalid={nameError !== null}
          onChange={(e) => update({ name: e.target.value })}
        />
        {nameError && <p className="mt-1.5 text-sm text-destructive">{nameError}</p>}
      </Field>

      {fleets.length > 1 && (
        <Field
          label="Fleets"
          className="lg:min-w-64 lg:flex-1"
          action={
            <button
              type="button"
              className="text-xs font-normal text-primary underline underline-offset-4"
              onClick={() => update({ fleetIds: allTicked ? [] : fleets.map((f) => f.id) })}
            >
              {allTicked ? 'Clear all' : 'Select all'}
            </button>
          }
        >
          {/* Down the columns on a wide screen, so fleets that go together
              stay together. */}
          <div className="grid max-h-56 grid-cols-2 gap-x-4 gap-y-2 overflow-y-auto lg:block lg:max-h-none lg:columns-3">
            {fleets.map((f) => (
              <label key={f.id} className={`${CHOICE} min-w-0 lg:mb-2 lg:break-inside-avoid`}>
                <input
                  type="checkbox"
                  checked={draft.fleetIds.includes(f.id)}
                  onChange={(e) =>
                    update({
                      fleetIds: e.target.checked
                        ? [...draft.fleetIds, f.id]
                        : draft.fleetIds.filter((fid) => fid !== f.id),
                    })
                  }
                  className="h-4 w-4 shrink-0"
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">{f.name}</span>
              </label>
            ))}
          </div>
        </Field>
      )}

      {axes.length > 0 && (
        <Field label="Tables">
          <div className="space-y-2" role="radiogroup" aria-label="Tables">
            {[
              ...(fleets.length > 1 ? [{ id: null, label: 'One per fleet' }] : []),
              ...axes.map((axis) => ({ id: axis.id, label: `One per ${subdivisionAxisLabel(axis)}` })),
            ].map((option) => (
              <label key={option.id ?? 'fleets'} className={CHOICE}>
                <input
                  type="radio"
                  name="page-tables"
                  checked={draft.sectionAxisId === option.id}
                  onChange={() => update({ sectionAxisId: option.id })}
                  className="h-4 w-4 shrink-0"
                />
                {option.label}
              </label>
            ))}
          </div>
          {draft.sectionAxisId !== null && (
            <AxisValues
              series={series}
              axisId={draft.sectionAxisId}
              fleetIds={fleets.length > 1 ? draft.fleetIds : null}
              axisLabel={axes
                .filter((a) => a.id === draft.sectionAxisId)
                .map((a) => subdivisionAxisLabel(a))
                .join('')}
            />
          )}
        </Field>
      )}

      {/* A page with a table per axis value is standings only: its tables
          share one set of races. */}
      {draft.sectionAxisId === null && (
        <Field label="Results">
          {racesOnly ? (
            <p className="text-sm text-muted-foreground">Race results only, as on every page.</p>
          ) : (
            <div className="space-y-2" role="radiogroup" aria-label="Results">
              {(
                [
                  ['standings', 'Standings'],
                  ['full', 'Standings and race results'],
                ] as const
              ).map(([value, text]) => (
                <label key={value} className={CHOICE}>
                  <input
                    type="radio"
                    name="page-detail"
                    checked={draft.detail === value}
                    onChange={() => update({ detail: value })}
                    className="h-4 w-4 shrink-0"
                  />
                  {text}
                </label>
              ))}
              {draft.detail === 'full' && (
                <div className="space-y-2 pl-6">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <label className={CHOICE}>
                      <input
                        type="checkbox"
                        checked={draft.limitRaces}
                        onChange={(e) => update({ limitRaces: e.target.checked })}
                        className="h-4 w-4 shrink-0"
                      />
                      Only the last
                    </label>
                    <RaceCount value={draft.recentRaces} disabled={!draft.limitRaces} onChange={(recentRaces) => update({ recentRaces })} />
                    <span>races</span>
                  </div>
                  {/* The grid is a row per fleet, so one fleet has no use for it. */}
                  {draft.fleetIds.length > 1 && (
                    <label className={CHOICE}>
                      <input
                        type="checkbox"
                        checked={draft.raceGrid}
                        onChange={(e) => update({ raceGrid: e.target.checked })}
                        className="h-4 w-4 shrink-0"
                      />
                      Show a race grid
                    </label>
                  )}
                </div>
              )}
            </div>
          )}
        </Field>
      )}
    </>
  );
}

/** A number of races, kept as typed while it is typed. */
function RaceCount({ value, disabled, onChange }: { value: number; disabled: boolean; onChange: (n: number) => void }) {
  const [typed, setTyped] = useState(String(value));
  return (
    <Input
      type="number"
      min={1}
      max={999}
      value={typed}
      disabled={disabled}
      aria-label="How many races"
      className="h-7 w-16"
      onChange={(e) => {
        setTyped(e.target.value);
        const n = Number.parseInt(e.target.value, 10);
        if (Number.isFinite(n)) onChange(Math.min(999, Math.max(1, n)));
      }}
      onBlur={() => setTyped(String(value))}
    />
  );
}

/** The tables an axis page will have, and who will be on none of them. */
function AxisValues({
  series,
  axisId,
  axisLabel,
  fleetIds,
}: {
  series: Series;
  axisId: string;
  axisLabel: string;
  /** The ticked fleets; null when every competitor counts. */
  fleetIds: string[] | null;
}) {
  const { data: competitors } = useCompetitorsBySeries(series.id);
  if (!competitors) return null;
  const pool = fleetIds === null ? competitors : competitors.filter((c) => c.fleetIds.some((f) => fleetIds.includes(f)));
  if (pool.length === 0) return null;
  const byKey = new Map<string, string>();
  let missing = 0;
  for (const c of pool) {
    const value = c.subdivisions?.[axisId]?.trim();
    if (!value) missing += 1;
    else if (!byKey.has(value.toLowerCase())) byKey.set(value.toLowerCase(), value);
  }
  const values = [...byKey.values()].sort((a, b) => a.localeCompare(b));
  return (
    <p className="mt-2 text-xs text-muted-foreground">
      {values.length > 0
        ? `A table each for ${values.join(', ')}.`
        : `No competitor has a ${axisLabel} yet, so this page would be empty.`}
      {values.length > 0 && missing > 0 && (
        <span className="text-destructive">
          {' '}
          {missing} competitor{missing === 1 ? ' has' : 's have'} no {axisLabel}, and won&apos;t be on the page.
        </span>
      )}
    </p>
  );
}

/** When the note on a page was written, so an old one is recognised as one
 *  before it goes out again. */
function NoteWritten({ series, noteRef }: { series: Series; noteRef: NotePageRef }) {
  const entry = (series.pageNotes ?? []).find((n) => n.page === pageNoteKey(noteRef));
  if (!entry?.updatedAt) return null;
  return <p className="text-xs text-muted-foreground">Written {publishedAtLabel(entry.updatedAt)}</p>;
}
