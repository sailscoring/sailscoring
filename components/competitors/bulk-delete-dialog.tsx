'use client';

import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useDeleteCompetitors } from '@/hooks/use-competitors';
import { useFinishesBySeries } from '@/hooks/use-finishes';
import { log } from '@/lib/debug';
import type { Competitor } from '@/lib/types';

/**
 * Delete selected competitors?, warning about the ones whose race results
 * would go with them. The finishes are fetched once a selection exists, so
 * the warning is ready when the dialog opens.
 */
export function BulkDeleteDialog({
  open,
  onOpenChange,
  seriesId,
  readOnly,
  selectedIds,
  selected,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  seriesId: string;
  readOnly: boolean;
  /** The selection as kept: raw ids, some perhaps of rows gone since. */
  selectedIds: Set<string>;
  /** The selected competitors that still exist: the ones deleted. */
  selected: Competitor[];
  onDeleted: () => void;
}) {
  const deleteCompetitors = useDeleteCompetitors();
  const { data: finishes } = useFinishesBySeries(seriesId, {
    enabled: !readOnly && selectedIds.size > 0,
  });
  const competitorIdsWithFinishes = new Set((finishes ?? []).map((f) => f.competitorId));
  const selectedWithResults = selected.filter((c) => competitorIdsWithFinishes.has(c.id)).length;
  const selectedCount = selected.length;

  async function handleBulkDelete() {
    const ids = selected.map((c) => c.id);
    if (ids.length === 0) return;
    log('competitors', 'bulk deleting', ids);
    await deleteCompetitors.mutateAsync({ ids, seriesId });
    onDeleted();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onOpenChange(false); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Delete {selectedCount} competitor{selectedCount === 1 ? '' : 's'}?
          </DialogTitle>
          <DialogDescription>
            This removes {selectedCount === 1 ? 'the selected competitor' : 'the selected competitors'} from the series.
          </DialogDescription>
        </DialogHeader>
        {selectedWithResults > 0 && (
          <p className="flex items-start gap-2 text-sm text-amber-600 dark:text-amber-500">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {selectedWithResults === 1
                ? '1 of these has recorded race results, which will also be deleted.'
                : `${selectedWithResults} of these have recorded race results, which will also be deleted.`}
            </span>
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={handleBulkDelete}
            disabled={deleteCompetitors.isPending}
          >
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
