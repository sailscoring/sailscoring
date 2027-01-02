'use client';

/**
 * The series-header ⋯ menu: actions on the series as a whole — save/update
 * from file, create a follow-on, duplicate, copy to workspace, archive /
 * delete — as distinct from the configuration that lives on the Settings tab.
 * Mounted in the series layout so the actions are reachable from every tab,
 * and the menu owns the dialogs, hidden file inputs, and the global Ctrl+S
 * binding they imply.
 */
import { useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  Copy,
  CopyPlus,
  FastForward,
  FileDown,
  FileOutput,
  FileSpreadsheet,
  FileUp,
  Loader2,
  MoreVertical,
  Trash2,
} from 'lucide-react';

import * as repos from '@/lib/api-repository';
import {
  buildSeriesFile,
  saveSeriesFile,
  SaveNotRecordedError,
  parseSeriesFile,
  type SeriesFile,
} from '@/lib/series-file';
import { parseSailwaveBlw, SailwaveImportError } from '@/lib/sailwave-import';
import {
  buildSailwaveBlw,
  encodeWindows1252,
  type SailwaveExportWarning,
} from '@/lib/sailwave-export';
import { triggerBlobDownload, triggerBytesDownload } from '@/lib/results-export';
import { seriesSlug } from '@/lib/series-name';
import { describeOpenSeriesError, READ_ONLY_MESSAGES } from '@/lib/open-series-error';
import { ArchivedApiError } from '@/lib/api-client';
import { SAILWAVE_HANDOFF_KEY } from '@/app/series/import-sailwave/page';
import { queryKeys } from '@/hooks/query-keys';
import { useArchiveSeries, useDeleteSeriesCascade } from '@/hooks/use-series';
import { usePublicationStatus } from '@/hooks/use-published';
import { useGlobalKeyDown, useShortcuts } from '@/hooks/use-keyboard-shortcut';
import { useFeatures } from '@/components/features-provider';
import { useWorkspaceMemberships } from '@/components/workspace-memberships-provider';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { hasPermission } from '@/lib/auth/permissions';
import { ArchiveManagedNote } from '@/components/archive-managed-note';
import { CopySeriesToWorkspaceDialog } from '@/components/copy-series-to-workspace-dialog';
import { CreateFollowOnSeriesDialog } from '@/components/create-follow-on-series-dialog';
import { DuplicateSeriesDialog } from '@/components/duplicate-series-dialog';
import { formatDayStamp } from '@/lib/format-date';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { Series } from '@/lib/types';

const OPEN_ERROR_TITLE = 'Could not open file';
const SAVE_ERROR_TITLE = 'Could not save the file';
const SAVE_NOT_RECORDED_TITLE = 'File saved, but not recorded';
const SAILWAVE_EXPORT_ERROR_TITLE = 'Could not export to Sailwave';
const SPREADSHEET_EXPORT_ERROR_TITLE = 'Could not export the spreadsheet';

/** The `error` step reports any of the menu's file actions, save included, so
 *  it carries its own title rather than assuming the file was being opened. */
type UpdateFlow =
  | { step: 'idle' }
  | { step: 'confirm'; file: SeriesFile; content: string }
  | { step: 'working' }
  | { step: 'error'; title: string; message: string };

export function SeriesActionsMenu({ series }: { series: Series }) {
  const seriesId = series.id;
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const { has } = useFeatures();
  const { memberships, activeOrganizationId } = useWorkspaceMemberships();
  const { can } = useWorkspacePermissions();
  const canManageSeries = can('manage-series');
  const archiveSeries = useArchiveSeries();
  const deleteCascade = useDeleteSeriesCascade();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sailwaveInputRef = useRef<HTMLInputElement>(null);
  const [updateFlow, setUpdateFlow] = useState<UpdateFlow>({ step: 'idle' });
  const [copyOpen, setCopyOpen] = useState(false);
  const [followOnOpen, setFollowOnOpen] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // A Sailwave export whose warnings the scorer has yet to see: the file is
  // built, and downloads once they choose to go ahead.
  const [sailwaveExport, setSailwaveExport] = useState<{
    blw: string;
    warnings: SailwaveExportWarning[];
  } | null>(null);
  const { data: publication } = usePublicationStatus(confirmDelete ? seriesId : null);

  const archived = series.archived ?? false;
  // As-published archives (ADR-010): results ingested as originally
  // published. File round-trips, copies, and deletion don't apply — the
  // archive repo is where such a series is changed or removed.
  const asPublished = series.asPublished ?? false;
  const isModified =
    series.lastSavedAt !== null && series.lastModifiedAt > series.lastSavedAt;
  // A copy target is any other workspace where the user can create series.
  const hasCopyTargets = memberships.some(
    (m) =>
      m.organizationId !== activeOrganizationId &&
      hasPermission(m.role, 'manage-series'),
  );

  async function handleSaveToFile() {
    try {
      await saveSeriesFile(seriesId, repos, { recordSave: canManageSeries });
      // saveSeriesFile writes lastSavedAt directly via the seriesRepo,
      // bypassing the React Query cache. Force a refetch so the menu's
      // "Last saved" label reflects the new state.
      await queryClient.invalidateQueries({ queryKey: queryKeys.series.detail(seriesId) });
    } catch (err) {
      // The file downloaded; only the bookkeeping after it failed. Don't tell
      // the scorer their save failed when the file is sitting in Downloads.
      if (err instanceof SaveNotRecordedError) {
        const cause = err.cause;
        setUpdateFlow({
          step: 'error',
          title: SAVE_NOT_RECORDED_TITLE,
          message: `The file was downloaded, but the series couldn’t record the save, so “Last saved” isn’t updated. ${
            cause instanceof ArchivedApiError ? READ_ONLY_MESSAGES[cause.reason] : err.message
          }`,
        });
        return;
      }
      // Say so. The save reads the whole series back over the API before it
      // can offer a download, so a dropped connection leaves the scorer with
      // no file and — until this dialog — no sign that anything went wrong.
      setUpdateFlow({
        step: 'error',
        title: SAVE_ERROR_TITLE,
        message: err instanceof Error ? err.message : 'The series could not be read.',
      });
    }
  }

  const canExportToSailwave = has('sailwave-export') && !asPublished;

  function downloadSailwaveBlw(blw: string) {
    triggerBytesDownload(`${seriesSlug(series.name)}.blw`, encodeWindows1252(blw));
  }

  // The scorer's fallback: the series as a Sailwave file. Anything Sailwave
  // cannot express is shown first, so the scorer knows what the fallback
  // copy is missing before they rely on it.
  async function handleExportToSailwave() {
    try {
      const file = await buildSeriesFile(seriesId, repos);
      const result = buildSailwaveBlw(file);
      if (result.warnings.length === 0) downloadSailwaveBlw(result.blw);
      else setSailwaveExport(result);
    } catch (err) {
      setUpdateFlow({
        step: 'error',
        title: SAILWAVE_EXPORT_ERROR_TITLE,
        message: err instanceof Error ? err.message : 'The series could not be read.',
      });
    }
  }

  // The whole series as a workbook for spreadsheet work. As-published
  // archives hold printed tables, not the data a workbook is made of.
  const canExportSpreadsheet = has('spreadsheet-export') && !asPublished;

  async function handleExportSpreadsheet() {
    try {
      // Both modules are loaded on demand: the zip writer has no business in
      // the series pages' bundle until a scorer asks for a spreadsheet.
      const [{ buildSeriesWorkbook }, { workbookToBlob }] = await Promise.all([
        import('@/lib/series-workbook'),
        import('@/lib/series-workbook-xlsx'),
      ]);
      const workbook = await buildSeriesWorkbook(repos, seriesId);
      if (!workbook) throw new Error('The series could not be read.');
      triggerBlobDownload(workbook.fileName, await workbookToBlob(workbook));
    } catch (err) {
      setUpdateFlow({
        step: 'error',
        title: SPREADSHEET_EXPORT_ERROR_TITLE,
        message: err instanceof Error ? err.message : 'The series could not be read.',
      });
    }
  }

  useShortcuts([
    {
      key: 'X',
      description: 'Export to spreadsheet',
      section: 'Series',
      displayKeys: ['⇧', 'X'],
      when: () => canExportSpreadsheet,
      handler: () => void handleExportSpreadsheet(),
    },
    {
      key: 'S',
      description: 'Export to Sailwave',
      section: 'Series',
      displayKeys: ['⇧', 'S'],
      when: () => canExportToSailwave,
      handler: () => void handleExportToSailwave(),
    },
  ]);

  useGlobalKeyDown((e) => {
    if (e.ctrlKey && !e.metaKey && e.key === 's' && !/\/races\/[^/]+/.test(pathname)) {
      // Ctrl+S saves to file from any series page except finish entry (which
      // owns Ctrl+S itself). No file round-trip for an as-published archive.
      if (asPublished) return;
      e.preventDefault();
      void handleSaveToFile();
    }
  });

  // Re-import over this series from a fresh Sailwave export. Parse here, then
  // hand the wizard the raw data plus this series id so it runs in update mode
  // (retain identity + publishing config, replace the competition data).
  async function handleSailwaveSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const bytes = await file.arrayBuffer();
      const raw = parseSailwaveBlw(bytes);
      sessionStorage.setItem(
        SAILWAVE_HANDOFF_KEY,
        JSON.stringify({ fileName: file.name, raw, updateSeriesId: seriesId }),
      );
      router.push('/series/import-sailwave');
    } catch (err) {
      setUpdateFlow({
        step: 'error',
        title: OPEN_ERROR_TITLE,
        message:
          err instanceof SailwaveImportError
            ? err.message
            : `Could not read Sailwave file: ${(err as Error).message}`,
      });
    }
  }

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const content = await file.text();
      const parsed = parseSeriesFile(content);

      if (parsed.seriesId !== seriesId) {
        setUpdateFlow({
          step: 'error',
          title: OPEN_ERROR_TITLE,
          message:
            'This file is for a different series. Use "Import Series" on the home screen to open it as a new series.',
        });
        return;
      }

      setUpdateFlow({ step: 'confirm', file: parsed, content });
    } catch (err) {
      setUpdateFlow({
        step: 'error',
        title: OPEN_ERROR_TITLE,
        message: err instanceof Error ? err.message : 'Could not read file.',
      });
    }
  }

  async function handleConfirmUpdate(asNewCopy: boolean) {
    if (updateFlow.step !== 'confirm') return;
    const { content } = updateFlow;
    setUpdateFlow({ step: 'working' });
    try {
      // Both go to the server, which replays the file in one transaction: a
      // failure part-way leaves the series as it was rather than emptied.
      if (asNewCopy) {
        const { id: newId } = await repos.importSeriesDocument(content, 'sailscoring');
        await queryClient.invalidateQueries({ queryKey: queryKeys.series.list() });
        router.push(`/series/${newId}/races`);
        setUpdateFlow({ step: 'idle' });
      } else {
        await repos.putSeriesFileDocument(seriesId, content);
        // The update bypasses the React Query cache. The series
        // row keeps its id so invalidate is fine, but every child entity
        // (fleets, competitors, races, race-starts, finishes) is reissued
        // a fresh UUID inside writeFleetsCompetitorsRaces. Plain
        // invalidate leaves the stale OLD lists in cache; the next page
        // mount renders them stale-while-revalidate, then the components
        // fetch by-OLD-id child queries that 404 because the old rows
        // are gone. removeQueries forces the next mount to fetch fresh.
        await queryClient.invalidateQueries({ queryKey: queryKeys.series.detail(seriesId) });
        await queryClient.invalidateQueries({ queryKey: queryKeys.series.list() });
        queryClient.removeQueries({ queryKey: queryKeys.fleets.all });
        queryClient.removeQueries({ queryKey: queryKeys.competitors.all });
        queryClient.removeQueries({ queryKey: queryKeys.races.all });
        queryClient.removeQueries({ queryKey: queryKeys.finishes.all });
        queryClient.removeQueries({ queryKey: queryKeys.raceStarts.all });
        router.push(`/series/${seriesId}/races`);
        // This menu lives in the series layout, which stays mounted across the
        // in-place update's same-series navigation — so the working dialog must
        // be dismissed explicitly rather than relying on an unmount.
        setUpdateFlow({ step: 'idle' });
      }
    } catch (err) {
      console.error(err);
      setUpdateFlow({ step: 'error', title: OPEN_ERROR_TITLE, message: describeOpenSeriesError(err) });
    }
  }

  async function handleConfirmDelete() {
    setConfirmDelete(false);
    await deleteCascade.mutateAsync(seriesId);
    router.push('/');
  }

  /** Defers past the menu's close so Radix's focus restore doesn't race the
   *  native file chooser. */
  function openChooser(ref: React.RefObject<HTMLInputElement | null>) {
    setTimeout(() => ref.current?.click(), 0);
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label="Series actions">
            <MoreVertical className="h-4 w-4" />
            Actions
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel className="font-normal text-xs text-muted-foreground">
            {series.lastSavedAt ? (
              <>
                Last saved {formatDayStamp(series.lastSavedAt)}
                {isModified && (
                  <span className="text-amber-600 dark:text-amber-400"> · modified since</span>
                )}
              </>
            ) : (
              'Not saved to file'
            )}
          </DropdownMenuLabel>
          {!asPublished && (
          <DropdownMenuItem onSelect={() => void handleSaveToFile()}>
            <FileDown className="h-4 w-4" />
            Save to File
            <DropdownMenuShortcut>Ctrl+S</DropdownMenuShortcut>
          </DropdownMenuItem>
          )}
          {!asPublished && !archived && canManageSeries && (
            <DropdownMenuItem onSelect={() => openChooser(fileInputRef)}>
              <FileUp className="h-4 w-4" />
              Update from File…
            </DropdownMenuItem>
          )}
          {series.source === 'sailwave' && has('sailwave-import') && !asPublished && !archived && canManageSeries && (
            <DropdownMenuItem
              data-testid="update-from-sailwave"
              onSelect={() => openChooser(sailwaveInputRef)}
            >
              <FileUp className="h-4 w-4" />
              Update from Sailwave file…
            </DropdownMenuItem>
          )}
          {canExportToSailwave && (
            <DropdownMenuItem
              data-testid="export-to-sailwave"
              onSelect={() => void handleExportToSailwave()}
            >
              <FileOutput className="h-4 w-4" />
              Export to Sailwave…
              <DropdownMenuShortcut>⇧S</DropdownMenuShortcut>
            </DropdownMenuItem>
          )}
          {canExportSpreadsheet && (
            <DropdownMenuItem
              data-testid="export-to-spreadsheet"
              onSelect={() => void handleExportSpreadsheet()}
            >
              <FileSpreadsheet className="h-4 w-4" />
              Export to spreadsheet
              <DropdownMenuShortcut>⇧X</DropdownMenuShortcut>
            </DropdownMenuItem>
          )}
          {!asPublished && (canManageSeries || hasCopyTargets) && (
            <DropdownMenuSeparator />
          )}
          {!asPublished && canManageSeries && (
            <>
              <DropdownMenuItem onSelect={() => setFollowOnOpen(true)}>
                <FastForward className="h-4 w-4" />
                Create follow-on series…
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDuplicateOpen(true)}>
                <CopyPlus className="h-4 w-4" />
                Duplicate…
              </DropdownMenuItem>
            </>
          )}
          {hasCopyTargets && !asPublished && (
            <DropdownMenuItem onSelect={() => setCopyOpen(true)}>
              <Copy className="h-4 w-4" />
              Copy to workspace…
            </DropdownMenuItem>
          )}
          {canManageSeries && (
            <>
              <DropdownMenuSeparator />
              {archived ? (
                <>
                  <DropdownMenuItem
                    disabled={archiveSeries.isPending}
                    onSelect={() => archiveSeries.mutate({ id: seriesId, archived: false })}
                  >
                    <ArchiveRestore className="h-4 w-4" />
                    Unarchive
                  </DropdownMenuItem>
                  {/* An as-published series is removed through the archive
                      that supplies it, never here (the server refuses
                      anyway) — so say so where Delete… would have been. */}
                  {asPublished ? (
                    <ArchiveManagedNote />
                  ) : (
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => setConfirmDelete(true)}
                    >
                      <Trash2 className="h-4 w-4" />
                      Delete…
                    </DropdownMenuItem>
                  )}
                </>
              ) : (
                <>
                  <DropdownMenuItem
                    disabled={archiveSeries.isPending}
                    onSelect={() => archiveSeries.mutate({ id: seriesId, archived: true })}
                  >
                    <Archive className="h-4 w-4" />
                    Archive series
                  </DropdownMenuItem>
                  {asPublished && <ArchiveManagedNote />}
                </>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <input
        ref={fileInputRef}
        type="file"
        accept=".sailscoring,application/json"
        className="hidden"
        onChange={handleFileSelected}
      />
      <input
        ref={sailwaveInputRef}
        type="file"
        accept=".blw"
        className="hidden"
        data-testid="update-from-sailwave-input"
        onChange={handleSailwaveSelected}
      />

      <CopySeriesToWorkspaceDialog
        seriesId={seriesId}
        seriesName={series.name}
        open={copyOpen}
        onOpenChange={setCopyOpen}
      />

      <DuplicateSeriesDialog
        seriesId={seriesId}
        seriesName={series.name}
        open={duplicateOpen}
        onOpenChange={setDuplicateOpen}
        onCreateFollowOn={() => setFollowOnOpen(true)}
      />

      {followOnOpen && (
        <CreateFollowOnSeriesDialog
          source={series}
          onClose={() => setFollowOnOpen(false)}
        />
      )}

      {/* Confirm update from file */}
      <Dialog
        open={updateFlow.step === 'confirm'}
        onOpenChange={(open) => { if (!open) setUpdateFlow({ step: 'idle' }); }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Update &ldquo;{series.name}&rdquo; from file?</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2">
                <p>
                  Your workspace copy will be replaced with the contents of this file.
                  This cannot be undone.
                </p>
                {updateFlow.step === 'confirm' && (
                  <div className="text-sm">
                    <p>This file: saved {new Date(updateFlow.file.exportedAt).toLocaleString()}</p>
                    <p>Workspace copy: last modified {formatDayStamp(series.lastModifiedAt)}</p>
                  </div>
                )}
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUpdateFlow({ step: 'idle' })}>
              Cancel
            </Button>
            <Button variant="outline" onClick={() => handleConfirmUpdate(true)}>
              Open as a new copy
            </Button>
            <Button onClick={() => handleConfirmUpdate(false)}>Update</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Working — the in-place replace reissues every child UUID and busts the
          cache before routing, so there's a noticeable beat with nothing else
          on screen. Keep a non-dismissable spinner up until navigation lands. */}
      <Dialog open={updateFlow.step === 'working'}>
        <DialogContent
          showCloseButton={false}
          onEscapeKeyDown={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Updating series…</DialogTitle>
            <DialogDescription>
              Replacing your workspace copy with the file contents. This may take a
              moment for large series.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-center py-2">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        </DialogContent>
      </Dialog>

      {/* Sailwave export with something Sailwave cannot carry: say what,
          then let the scorer decide whether the fallback copy is enough. */}
      <Dialog open={sailwaveExport !== null} onOpenChange={(o) => { if (!o) setSailwaveExport(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Export to Sailwave</DialogTitle>
            <DialogDescription>
              Sailwave cannot carry everything in this series. The file will open and
              score in Sailwave, but without the following:
            </DialogDescription>
          </DialogHeader>
          <ul
            data-testid="sailwave-export-warnings"
            className="max-h-64 list-disc space-y-1 overflow-y-auto pl-5 text-sm"
          >
            {sailwaveExport?.warnings.map((w, i) => (
              <li key={i}>{w.message}</li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSailwaveExport(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (sailwaveExport) downloadSailwaveBlw(sailwaveExport.blw);
                setSailwaveExport(null);
              }}
            >
              Download anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Error */}
      <Dialog
        open={updateFlow.step === 'error'}
        onOpenChange={(open) => { if (!open) setUpdateFlow({ step: 'idle' }); }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {updateFlow.step === 'error' ? updateFlow.title : OPEN_ERROR_TITLE}
            </DialogTitle>
            <DialogDescription>
              {updateFlow.step === 'error' ? updateFlow.message : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setUpdateFlow({ step: 'idle' })}>OK</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete dialog — a soft delete: the series moves to the Trash and is
          recoverable for 30 days. */}
      <Dialog open={confirmDelete} onOpenChange={(o) => { if (!o) setConfirmDelete(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete &ldquo;{series.name}&rdquo;?</DialogTitle>
            <DialogDescription>
              The series, with all its competitors, races, and results, moves to the Trash.
              You can recover it for 30 days, after which it&rsquo;s removed for good.
            </DialogDescription>
          </DialogHeader>
          {publication?.published && (
            <p className="text-sm text-muted-foreground">
              Its published results page stays online but becomes disconnected — recovering
              the series won&rsquo;t reconnect it. Unpublish first if you don&rsquo;t want it
              to remain public.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleConfirmDelete}>
              Delete series
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
