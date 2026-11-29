'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ChevronDown } from 'lucide-react';
import * as repos from '@/lib/api-repository';
import { loadCourseBackground } from '@/lib/course-cards';
import { buildFleetHtmlFiles, fleetHtmlFilename, fleetPdfTitle, triggerDownload } from '@/lib/results-export';
import { isSyntheticFleetName } from '@/lib/publishing';
import { useFeatures } from '@/components/features-provider';
import { PageNoteStrip } from '@/components/page-note-editor';
import { settleSeriesSaves, useUpdateSeriesNotes } from '@/hooks/use-series';
import type { SeriesNotes } from '@/lib/repository';
import type { Fleet, Series } from '@/lib/types';

type FleetHtmlFile = { fleetName: string; isDefault: boolean; subSeriesName?: string; html: string };

export interface PreviewDialogProps {
  series: Series;
  fleets: Fleet[];
  open: boolean;
  onClose: () => void;
  /** Hand off to the Publish flow (parent closes this and opens PublishDialog).
   *  Omit when the viewer can't publish — the Publish button is hidden. */
  onPublish?: () => void;
  /** Whether the viewer may write the page's note (#511). Preview itself asks
   *  for no permission — anyone may see what a page would look like — so the
   *  one editable thing on it carries its own gate. */
  canEditNotes?: boolean;
  /** The page to open on — by name, or the lone default page when
   *  `isDefault` — rather than the first. A row's Preview on the Publishing
   *  tab passes its own page. */
  initialPage?: { fleetName: string; isDefault?: boolean } | null;
}

/**
 * In-app preview of the published results page (#163). Renders exactly what
 * Publish / FTP / Download would produce — `buildFleetHtmlFiles` is the shared
 * source of truth — in an `<iframe srcdoc>`. Client-side only: builds on open,
 * uploads nothing. The Download button serves the in-memory build (no rebuild);
 * Publish hands off to the PublishDialog.
 */
export function PreviewDialog({ series, fleets, open, onClose, onPublish, canEditNotes, initialPage }: PreviewDialogProps) {
  const { has } = useFeatures();
  const includePrizes = has('prizes');
  const includeEntryList = has('entry-list');
  const includeSchedule = has('schedule-page');
  const includeTrackData = has('racesense-import');
  const includePageNotes = has('page-notes');
  const queryClient = useQueryClient();
  const updateNotes = useUpdateSeriesNotes();
  const [files, setFiles] = useState<FleetHtmlFile[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [phase, setPhase] = useState<'loading' | 'idle' | 'error'>('loading');
  /** The block the sub-series dropdown shows while a series-wide page (no
   *  block of its own) is selected; see the picker below. */
  const [chosenSubSeries, setChosenSubSeries] = useState<string | null>(null);

  const buildFiles = useCallback(
    async () => {
      // The pages are built from the saved series, so a setting changed just
      // before opening the preview has to land first. A save that fails is
      // reported by the notice banner; the preview then shows what is saved.
      await settleSeriesSaves(queryClient).catch(() => {});
      const build = await buildFleetHtmlFiles(repos, series.id, undefined, {
        includePrizes,
        includeEntryList,
        includeSchedule,
        includeTrackData,
        includePageNotes,
        loadCourseBackground,
      });
      return build?.files ?? null;
    },
    [queryClient, series.id, includePrizes, includeEntryList, includeSchedule, includeTrackData, includePageNotes],
  );

  // Rebuild each time the dialog opens so the preview reflects the latest
  // edits. Syncing with the external open signal, so the writes are expected.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setPhase('loading');
    setFiles(null);
    setSelected(0);
    setChosenSubSeries(null);
    buildFiles()
      .then((built) => {
        if (cancelled) return;
        setFiles(built);
        if (built && initialPage) {
          const at = built.findIndex((f) =>
            initialPage.isDefault ? f.isDefault : f.fleetName === initialPage.fleetName,
          );
          if (at >= 0) setSelected(at);
        }
        setPhase(built && built.length > 0 ? 'idle' : 'error');
      })
      .catch(() => {
        if (!cancelled) setPhase('error');
      });
    return () => {
      cancelled = true;
    };
    // The page to open on is read when the dialog opens, not followed after.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, buildFiles]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Saving a note rebuilds in place: the scorer types a sentence and watches
  // it land in the page, which is the reason to write it here rather than in
  // the publish dialog. The page list is unchanged by a note, so the current
  // selection stays valid and the preview does not jump.
  function saveNote(notes: (s: Series) => SeriesNotes) {
    updateNotes.mutate(
      { id: series.id, notes },
      { onSuccess: () => buildFiles().then((built) => built && setFiles(built)) },
    );
  }

  const current = files?.[selected] ?? null;
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // Two-axis picker (#231): with sub-series, `files` is the sparse product of
  // sub-series × fleets. Rather than a single product-length dropdown of joined
  // `subSeries — fleet` labels, derive the two axes from the flat list and offer
  // one dropdown each. The grid is sparse (blocks with no races are skipped, and
  // a fleet may have no results in a given sub-series), so the fleet options come
  // from the *selected* sub-series' group, not a fixed series-wide list.
  //
  // Series-wide pages — the competitor list, the prize sheet — belong to no
  // block, so they carry no `subSeriesName`. They are listed beside the fleets
  // under every sub-series rather than forming a nameless group of their own,
  // which rendered as a blank option nobody would think to pick. Which block
  // the sub-series dropdown shows while such a page is selected is remembered
  // separately, since the page itself says nothing about it.
  const subSeriesNames = files
    ? files.reduce<string[]>((acc, f) => {
        const name = f.subSeriesName ?? '';
        if (name !== '' && !acc.includes(name)) acc.push(name);
        return acc;
      }, [])
    : [];
  const currentSubSeries = current?.subSeriesName ?? chosenSubSeries ?? subSeriesNames[0] ?? '';
  const inSubSeries = (f: FleetHtmlFile, name: string) =>
    f.subSeriesName === undefined || f.subSeriesName === name;
  const fleetsInCurrentSubSeries = files ? files.filter((f) => inSubSeries(f, currentSubSeries)) : [];

  const selectSubSeries = (name: string) => {
    if (!files) return;
    setChosenSubSeries(name);
    // A series-wide page stays put across the switch. Otherwise keep the same
    // fleet when it exists in the target sub-series, else fall back to that
    // sub-series' first fleet.
    if (current && current.subSeriesName === undefined) return;
    const group = files.filter((f) => inSubSeries(f, name));
    const target = group.find((f) => f.fleetName === current?.fleetName) ?? group[0];
    if (target) setSelected(files.indexOf(target));
  };

  // A page named after a synthetic fleet ("Default", "Unknown") is the
  // series' lone results page; it reads as the publish dialog and the public
  // pages call it, never by the placeholder name.
  const pageLabel = (f: FleetHtmlFile) =>
    isSyntheticFleetName(f.fleetName)
      ? series.publishDetail === 'races'
        ? 'Results'
        : 'Standings'
      : f.fleetName;

  const selectFleet = (fleetName: string) => {
    if (!files) return;
    const target = files.find((f) => inSubSeries(f, currentSubSeries) && f.fleetName === fleetName);
    if (target) setSelected(files.indexOf(target));
  };

  // "Save as PDF" prints the preview iframe — the same self-contained document
  // the public page carries, whose @media print stylesheet is tuned for it — so
  // the viewer gets a PDF from the browser's print dialog. Printing the frame
  // (not the app window) keeps the surrounding app chrome out of the output.
  function printToPdf() {
    iframeRef.current?.contentWindow?.print();
  }

  // The print dialog derives its suggested filename from the *top* document's
  // title (not the iframe's), which is the app shell ("Sail Scoring"). Swap in
  // a descriptive title for the duration of any print of the frame — ours
  // above, or the browser's own from one of the page's sheet views (the
  // starters checklist, the sign in/out sheet, the prize-giving sheet) — so the saved PDF is named
  // after the series and fleet, or after the sheet, then restore it.
  function watchFramePrints(frame: HTMLIFrameElement) {
    const win = frame.contentWindow;
    if (!win || !current) return;
    let previousTitle: string | null = null;
    win.addEventListener('beforeprint', () => {
      previousTitle = document.title;
      const body = win.document.body.classList;
      document.title = body.contains('starters')
        ? `${series.name} - Starters checklist`
        : body.contains('signinout')
          ? `${series.name} - Sign in/out sheet`
          : body.contains('prizegiving')
            ? `${series.name} - Prize-giving sheet`
            : fleetPdfTitle(series.name, current);
    });
    win.addEventListener('afterprint', () => {
      if (previousTitle !== null) document.title = previousTitle;
      previousTitle = null;
    });
  }

  // Render via a blob URL rather than `srcdoc`. A srcdoc document inherits its
  // base URL from the embedding app page, so the results' in-page race-column
  // links (`href="#r1"`) would resolve against the app URL and navigate the
  // frame back into the app instead of scrolling. A blob URL gives the frame
  // its own document URL, so fragment links stay inside the preview.
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  // Object-URL lifecycle is an external resource the effect owns, so the
  // setState here is the intended synchronisation (and needs revoke cleanup,
  // which useMemo can't do).
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!current) {
      setBlobUrl(null);
      return;
    }
    const url = URL.createObjectURL(new Blob([current.html], { type: 'text/html' }));
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [current]);
  /* eslint-enable react-hooks/set-state-in-effect */

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        aria-describedby={undefined}
        className="flex h-[90dvh] w-[calc(100%-2rem)] max-w-5xl flex-col sm:max-w-5xl"
      >
        <DialogHeader>
          <DialogTitle>Preview results</DialogTitle>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          {files && subSeriesNames.length > 1 && (
            <Select value={currentSubSeries} onValueChange={selectSubSeries}>
              <SelectTrigger size="sm" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {subSeriesNames.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {files && fleetsInCurrentSubSeries.length > 1 && (
            <Select value={current?.fleetName ?? ''} onValueChange={selectFleet}>
              <SelectTrigger size="sm" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {fleetsInCurrentSubSeries.map((f) => (
                  <SelectItem key={f.fleetName} value={f.fleetName}>
                    {pageLabel(f)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <div className="ml-auto flex gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" disabled={!current}>
                  Download
                  <ChevronDown className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() =>
                    current && triggerDownload(fleetHtmlFilename(series.name, current), current.html)
                  }
                >
                  HTML
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={printToPdf}>PDF</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {onPublish && (
              <Button size="sm" onClick={onPublish}>
                Publish
              </Button>
            )}
          </div>
        </div>

        {includePageNotes && canEditNotes && current && (
          <PageNoteStrip
            series={series}
            page={{
              fleetName: current.fleetName,
              ...(current.isDefault ? { isDefault: true } : {}),
              ...(current.subSeriesName ? { subSeriesName: current.subSeriesName } : {}),
            }}
            pageLabel={pageLabel(current)}
            onSave={saveNote}
          />
        )}

        <div className="min-h-0 flex-1 overflow-hidden rounded-md border bg-white">
          {phase === 'loading' && (
            <p className="p-4 text-sm text-muted-foreground">Building preview…</p>
          )}
          {phase === 'error' && (
            <p className="p-4 text-sm text-muted-foreground">
              Nothing to preview yet — add competitors and race results first.
            </p>
          )}
          {phase === 'idle' && current && blobUrl && (
            <iframe
              ref={iframeRef}
              title="Results preview"
              src={blobUrl}
              className="h-full w-full"
              onLoad={(e) => watchFramePrints(e.currentTarget)}
              // Not sandboxed: this is the exact self-contained, script-free
              // artifact we already serve publicly (renderSeriesHtml escapes
              // user fields), so embedding it carries no extra risk — and an
              // un-sandboxed frame keeps the footer "Open in Sail Scoring" link
              // working.
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
