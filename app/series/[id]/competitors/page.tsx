'use client';

import { use, useState, useRef, useEffect } from 'react';
import { useSeries } from '@/hooks/use-series';
import { FollowOnProvenanceNote } from '@/components/follow-on-provenance-note';
import { useSeriesReadOnly } from '@/components/series-read-only';
import { useFeatures } from '@/components/features-provider';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { useFleetsBySeries } from '@/hooks/use-fleets';
import {
  useCompetitorsBySeries,
  useSaveCompetitor,
} from '@/hooks/use-competitors';
import { useFinishesBySeries } from '@/hooks/use-finishes';
import { useRacesBySeries } from '@/hooks/use-races';
import { useRaceRatingOverridesBySeries } from '@/hooks/use-race-rating-overrides';
import { resolveEntryStatuses } from '@/lib/scoring';
import { Button } from '@/components/ui/button';
import { CompetitorImport, type CompetitorImportHandle } from '@/components/competitor-import';
import { WorldSailingCheck, type WorldSailingCheckHandle } from '@/components/world-sailing-check';
import {
  bulkEditFieldOptions,
  CompetitorBulkEditDialog,
} from '@/components/competitor-bulk-edit-dialog';
import {
  CompetitorForm,
  emptyCompetitorForm,
  type CompetitorFormData,
} from '@/components/competitor-form';
import { UpdateHandicaps, type UpdateHandicapsHandle } from '@/components/update-handicaps';
import { pickableFleets } from '@/lib/split-fleets';
import { useSplitFleetState } from '@/hooks/use-split-fleets';
import type { Competitor, CompetitorFieldKey, PrimaryPersonLabel } from '@/lib/types';
import {
  defaultEnabledCompetitorFields,
  DEFAULT_PRIMARY_PERSON_LABEL,
  subdivisionAxes,
} from '@/lib/competitor-fields';
import { competitorMatchesFilter } from '@/lib/competitor-filter';
import { log } from '@/lib/debug';
import { useShortcutHelp, useShortcuts } from '@/hooks/use-keyboard-shortcut';
import { newCompetitorFromForm } from '@/lib/competitor-form-data';
import { CompetitorTable, type CompetitorTableHandle } from '@/components/competitors/competitor-table';
import { CompetitorToolbar } from '@/components/competitors/competitor-toolbar';
import { DuplicateReview, type DuplicateReviewHandle } from '@/components/competitors/duplicate-review';
import { BulkDeleteDialog } from '@/components/competitors/bulk-delete-dialog';
import { EditCompetitorDialog } from '@/components/competitors/edit-competitor-dialog';

export default function CompetitorsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: seriesId } = use(params);
  const { can } = useWorkspacePermissions();
  // Archived series and roles without manage-series both view-only here.
  const readOnly = useSeriesReadOnly() || !can('manage-series');
  const { data: competitors } = useCompetitorsBySeries(seriesId);
  const { data: fleets } = useFleetsBySeries(seriesId);
  const { data: series } = useSeries(seriesId);
  const saveCompetitor = useSaveCompetitor();
  const enabledFields: CompetitorFieldKey[] =
    series?.enabledCompetitorFields ?? defaultEnabledCompetitorFields();
  const primaryLabel: PrimaryPersonLabel =
    series?.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL;
  const axes = series ? subdivisionAxes(series) : [];
  const customFields = series?.customFields ?? [];
  // Person fields opened to multiple names (#316). The feature gate lives in
  // the settings card that writes this; the dialog only reads the result.
  const multiPersonFields = series?.multiPersonFields ?? [];

  const [showAddForm, setShowAddForm] = useState(false);
  const [editingCompetitor, setEditingCompetitor] = useState<Competitor | null>(null);
  const [filter, setFilter] = useState('');
  // View state, like the text filter: excluded boats are on the list but not
  // in the racing, and a scorer working the entered fleet wants them out of
  // the way without losing them.
  const [hideExcluded, setHideExcluded] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmingBulkDelete, setConfirmingBulkDelete] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  // Result line for the bulk actions (duplicate scan, field set).
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const editingRowRef = useRef<HTMLTableRowElement | null>(null);
  const importRef = useRef<CompetitorImportHandle>(null);
  const worldSailingCheckRef = useRef<WorldSailingCheckHandle>(null);
  const updateHandicapsRef = useRef<UpdateHandicapsHandle>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const tableRef = useRef<CompetitorTableHandle>(null);
  const duplicatesRef = useRef<DuplicateReviewHandle>(null);
  const didAutoFocus = useRef(false);

  // With the series ranking only boats that took part, a boat with no result
  // yet is not an entrant either — shown here as excluded automatically, so
  // the list agrees with the standings about who is in. The finishes are
  // only fetched while the rule is on; the race list is small and cached.
  const autoRule = series?.excludeDncOnlyCompetitors ?? false;
  const { data: racesForRule } = useRacesBySeries(seriesId);
  const { has: hasFeature } = useFeatures();
  // The races a boat is declared on its secondary for, listed in its dialog.
  const { data: seriesOverrides } = useRaceRatingOverridesBySeries(seriesId, {
    enabled: hasFeature('per-race-certificates'),
  });
  const { data: finishesForRule } = useFinishesBySeries(seriesId, { enabled: autoRule });
  const autoExcluded = new Set(
    autoRule && racesForRule && finishesForRule
      ? [...resolveEntryStatuses(competitors ?? [], racesForRule, finishesForRule, { excludeDncOnlyCompetitors: true })]
          .filter(([, st]) => !st.entered && st.via === 'dncOnly')
          .map(([id]) => id)
      : [],
  );
  const isOut = (c: Competitor) => (c.excluded ?? false) || autoExcluded.has(c.id);
  const excludedCount = (competitors ?? []).filter(isOut).length;
  const filteredCompetitors = (competitors ?? []).filter(
    (c) => competitorMatchesFilter(c, filter) && !(hideExcluded && isOut(c)),
  );
  // The selection is kept as raw ids so it survives filter changes; count and
  // delete against the ids that still exist, so a row removed elsewhere can't
  // linger in the tally.
  const selectedCompetitors = (competitors ?? []).filter((c) => selectedIds.has(c.id));
  const selectedCount = selectedCompetitors.length;
  // Return focus to the row that triggered the edit dialog
  useEffect(() => {
    if (editingCompetitor === null) {
      editingRowRef.current?.focus();
      editingRowRef.current = null;
    }
  }, [editingCompetitor]);

  const hasHandicapFleet = (fleets ?? []).some((f) => f.scoringSystem !== 'scratch');
  const features = useFeatures();
  const hasRrsImport = features.has('rrs-import');
  const hasWorldSailingId = features.has('world-sailing-id');
  // Round-owned fleets (split-fleet ceremonies) stay visible in the table's
  // Fleet column but are never offered for manual assignment or import.
  const assignableFleets = pickableFleets(fleets ?? []);
  // A split-fleet series' entry list carries the seeding committee's work —
  // a ranking or the assignment itself — and creates no fleets on import.
  const { data: splitFleetState } = useSplitFleetState(seriesId, {
    enabled: features.has('split-fleets'),
  });
  const isSplitFleetSeries = !!splitFleetState?.config;
  const bulkFieldOptions = bulkEditFieldOptions(enabledFields, axes, assignableFleets);

  useShortcuts([
    { key: 'n', description: 'Add competitor', section: 'Competitors', handler: () => setShowAddForm(true) },
    { key: 'i', description: hasRrsImport ? 'Import (spreadsheet / rrs.org)' : 'Import spreadsheet', section: 'Competitors', handler: () => importRef.current?.trigger() },
    {
      key: 'u',
      description: 'Update handicaps (handicap fleets only)',
      section: 'Competitors',
      when: () => hasHandicapFleet,
      handler: () => updateHandicapsRef.current?.open(),
    },
    {
      key: 'w',
      description: 'Check World Sailing Sailor IDs',
      section: 'Competitors',
      when: () => hasWorldSailingId && (competitors ?? []).some((c) => c.worldSailingId),
      handler: () => worldSailingCheckRef.current?.open(),
    },
    { key: '/', description: 'Filter competitors', section: 'Competitors', handler: () => filterInputRef.current?.focus() },
    {
      key: 'l',
      description: 'Jump to the competitor list',
      section: 'Competitors',
      when: () => filteredCompetitors.length > 0,
      handler: () => tableRef.current?.focus(),
    },
    {
      key: 's',
      description: 'Set a field on selected competitors',
      section: 'Competitors',
      when: () => !readOnly && selectedCount > 0 && bulkFieldOptions.length > 0,
      handler: () => setBulkEditOpen(true),
    },
    {
      // Not Shift+D — that's the global dark-mode toggle.
      key: 'Delete',
      displayKeys: ['Del'],
      description: 'Delete selected competitors',
      section: 'Competitors',
      when: () => !readOnly && selectedCount > 0,
      handler: () => setConfirmingBulkDelete(true),
    },
  ]);
  // Row-level keys bound on the focused table row itself.
  useShortcutHelp([
    { key: 'e', description: 'Edit focused row', section: 'Competitors' },
    { key: 'd', description: 'Delete focused row', section: 'Competitors' },
    { key: 'x', description: 'Select/deselect focused row', section: 'Competitors' },
  ]);

  async function handleAdd(data: CompetitorFormData) {
    const competitor = newCompetitorFromForm(data, { seriesId, assignableFleets });
    log('competitors', 'adding', competitor);
    await saveCompetitor.mutateAsync(competitor);
    setShowAddForm(false);
  }

  const existingCompetitors = (competitors ?? []).map((c) => ({ sailNumber: c.sailNumber.toUpperCase(), fleetIds: c.fleetIds }));

  // Auto-focus the first row when the list first loads. Fires once per mount,
  // so `l` is what gets you back in after an action has moved focus away.
  useEffect(() => {
    if (didAutoFocus.current || !competitors?.length) return;
    didAutoFocus.current = true;
    tableRef.current?.focus();
  }, [competitors]);

  return (
    <div className="space-y-6">
      {series?.previousSeriesId && (
        <FollowOnProvenanceNote previousSeriesId={series.previousSeriesId} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {competitors === undefined
            ? 'Loading…'
            : (filter.trim() || hideExcluded
                ? `${filteredCompetitors.length} of ${competitors.length} competitors`
                : `${competitors.length} competitor${competitors.length === 1 ? '' : 's'}`) +
              (excludedCount > 0 ? ` · ${excludedCount} excluded` : '')}
        </p>
        {!showAddForm && !readOnly && (
          <div className="flex flex-wrap gap-2">
            {hasHandicapFleet && (
              <Button
                variant="outline"
                onClick={() => updateHandicapsRef.current?.open()}
              >
                Update handicaps
              </Button>
            )}
            <CompetitorImport
              ref={importRef}
              seriesId={seriesId}
              fleets={assignableFleets}
              splitFleetSeries={isSplitFleetSeries}
            />
            {hasWorldSailingId && (
              <>
                {(competitors ?? []).some((c) => c.worldSailingId) && (
                  <WorldSailingCheck
                    ref={worldSailingCheckRef}
                    seriesId={seriesId}
                    competitors={competitors ?? []}
                  />
                )}
              </>
            )}
            <Button onClick={() => setShowAddForm(true)}>Add competitor</Button>
          </div>
        )}
        <UpdateHandicaps ref={updateHandicapsRef} seriesId={seriesId} />
      </div>

      {showAddForm && (
        <div className="bg-card border rounded-lg p-5">
          <h2 className="font-medium mb-4">Add competitor</h2>
          <CompetitorForm
            initial={emptyCompetitorForm}
            onSave={handleAdd}
            onCancel={() => setShowAddForm(false)}
            existingCompetitors={existingCompetitors}
            availableFleets={assignableFleets}
            enabledFields={enabledFields}
            primaryLabel={primaryLabel}
            subdivisionAxes={axes}
            customFields={customFields}
            multiPersonFields={multiPersonFields}
          />
        </div>
      )}

      {competitors !== undefined && competitors.length > 0 && (
        <CompetitorToolbar
          filterInputRef={filterInputRef}
          filter={filter}
          onFilter={setFilter}
          excludedCount={excludedCount}
          hideExcluded={hideExcluded}
          onHideExcluded={setHideExcluded}
          canFindDuplicates={!readOnly && competitors.length > 1}
          onFindDuplicates={() => void duplicatesRef.current?.find()}
          selectedCount={selectedCount}
          canSetField={bulkFieldOptions.length > 0}
          onSetField={() => setBulkEditOpen(true)}
          onDeleteSelected={() => setConfirmingBulkDelete(true)}
          onClearSelection={() => {
            setSelectedIds(new Set());
            setStatusMessage(null);
          }}
          statusMessage={statusMessage}
        />
      )}

      {competitors !== undefined && competitors.length > 0 && filteredCompetitors.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No competitors match the filter.
        </p>
      )}

      {competitors !== undefined && filteredCompetitors.length > 0 && (
        <CompetitorTable
          ref={tableRef}
          seriesId={seriesId}
          series={series}
          fleets={fleets}
          competitors={filteredCompetitors}
          readOnly={readOnly}
          selectedIds={selectedIds}
          onSelect={setSelectedIds}
          autoExcluded={autoExcluded}
          onEdit={(c, row) => {
            editingRowRef.current = row;
            setEditingCompetitor(c);
          }}
        />
      )}

      {competitors !== undefined && competitors.length === 0 && !showAddForm && (
        <p className="text-sm text-muted-foreground">
          No competitors yet. Add the first one above.
        </p>
      )}

      <DuplicateReview
        ref={duplicatesRef}
        seriesId={seriesId}
        competitors={competitors}
        onSelect={setSelectedIds}
        onStatus={setStatusMessage}
      />

      <BulkDeleteDialog
        open={confirmingBulkDelete}
        onOpenChange={setConfirmingBulkDelete}
        seriesId={seriesId}
        readOnly={readOnly}
        selectedIds={selectedIds}
        selected={selectedCompetitors}
        onDeleted={() => {
          setSelectedIds(new Set());
          setConfirmingBulkDelete(false);
          setStatusMessage(null);
        }}
      />

      {!readOnly && (
        <CompetitorBulkEditDialog
          open={bulkEditOpen}
          onOpenChange={setBulkEditOpen}
          seriesId={seriesId}
          selected={selectedCompetitors}
          allCompetitors={competitors ?? []}
          options={bulkFieldOptions}
          onApplied={setStatusMessage}
        />
      )}

      <EditCompetitorDialog
        competitor={editingCompetitor}
        onClose={() => setEditingCompetitor(null)}
        onDeleted={() => {
          // The row it was opened from is gone: don't refocus it.
          editingRowRef.current = null;
          setEditingCompetitor(null);
        }}
        seriesId={seriesId}
        series={series}
        competitors={competitors}
        assignableFleets={assignableFleets}
        races={racesForRule}
        ratingOverrides={seriesOverrides}
      />

    </div>
  );
}
