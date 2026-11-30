'use client';

import { Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/confirm-dialog';
import { useDeleteSubSeries } from '@/hooks/use-sub-series';
import { summarizeSubSeriesDiscards } from '@/lib/discard-rules';
import type { Race, SubSeries } from '@/lib/types';

/**
 * The Races tab's list of sub-series — named selections of races, each scored
 * on its own — with each one's race count, discards and handicap carry, and,
 * for a scorer who may restructure the series, edit and remove.
 */
export function SubSeriesList({
  seriesId,
  blocks,
  subSeriesList,
  canManage,
  onEdit,
}: {
  seriesId: string;
  /** Each sub-series with its races resolved, in display order. */
  blocks: { subSeries: SubSeries; races: Race[] }[];
  subSeriesList: SubSeries[] | undefined;
  canManage: boolean;
  onEdit: (ss: SubSeries) => void;
}) {
  const confirm = useConfirm();
  const deleteSubSeries = useDeleteSubSeries();

  async function handleDelete(ss: SubSeries) {
    const ok = await confirm({
      title: `Remove sub-series “${ss.name}”?`,
      description: 'The races themselves are kept — only the grouping goes.',
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!ok) return;
    await deleteSubSeries.mutateAsync({ seriesId, subSeriesId: ss.id });
  }

  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-4">
      <h3 className="text-sm font-semibold">Sub-series</h3>
      {blocks.map(({ subSeries: block, races: blockRaces }) => (
        <div key={block.id} className="flex items-center justify-between gap-2">
          <div className="text-sm">
            <span className="font-medium">{block.name}</span>
            <span className="ml-2 text-xs text-muted-foreground">
              {blockRaces.length} race{blockRaces.length === 1 ? '' : 's'}
              {block.discards && <> · {summarizeSubSeriesDiscards(block.discards)}</>}
              {block.startingHandicapSource === 'continue' && block.continueFromSubSeriesId && (
                <> · continues {subSeriesList?.find((s) => s.id === block.continueFromSubSeriesId)?.name ?? '—'}</>
              )}
            </span>
          </div>
          {canManage && (
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Edit sub-series ${block.name}`}
                onClick={() => onEdit(block)}
              >
                <Pencil className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove sub-series ${block.name}`}
                onClick={() => handleDelete(block)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
