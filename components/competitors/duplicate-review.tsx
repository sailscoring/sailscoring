'use client';

import { useImperativeHandle, useState, type Ref } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { queryKeys } from '@/hooks/query-keys';
import { useDeleteCompetitors, useSaveCompetitor } from '@/hooks/use-competitors';
import { finishRepo, raceRatingOverrideRepo } from '@/lib/api-repository';
import { formatPrimaryNames } from '@/lib/competitor-fields';
import {
  duplicateDeletionIds,
  findDuplicateGroups,
  findPossibleDuplicateGroups,
  planDuplicateMerge,
  type PossibleDuplicateGroup,
} from '@/lib/competitor-duplicates';
import type { Competitor, Finish, RaceRatingOverride } from '@/lib/types';

/** What the page's Find duplicates button reaches. */
export interface DuplicateReviewHandle {
  find(): Promise<void>;
}

/**
 * Find duplicates, in two tiers. Exact duplicates (same sail number and
 * fleets) are handed to the page to select — everything except each group's
 * keeper — for the bulk-delete flow. Possible duplicates (the same boat or
 * person under two sail numbers) open a review dialog with a merge per group.
 * Finishes feed the keeper heuristic and the merge plans, so they are fetched
 * when the scan runs; finishes and rating overrides are captured then to plan
 * each merge.
 */
export function DuplicateReview({
  ref,
  seriesId,
  competitors,
  onSelect,
  onStatus,
}: {
  ref: Ref<DuplicateReviewHandle>;
  seriesId: string;
  competitors: Competitor[] | undefined;
  onSelect: (update: (prev: Set<string>) => Set<string>) => void;
  /** The result line under the bulk actions; null clears it. */
  onStatus: (message: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const saveCompetitor = useSaveCompetitor();
  const deleteCompetitors = useDeleteCompetitors();
  const [possibleDuplicates, setPossibleDuplicates] = useState<{
    groups: PossibleDuplicateGroup[];
    finishes: Finish[];
    overrides: RaceRatingOverride[];
  } | null>(null);
  const [merging, setMerging] = useState(false);

  async function handleFindDuplicates() {
    onStatus(null);
    const seriesFinishes = await queryClient.fetchQuery({
      queryKey: queryKeys.finishes.bySeries(seriesId),
      queryFn: () => finishRepo.listBySeries(seriesId),
    });
    const counts = new Map<string, number>();
    for (const f of seriesFinishes) {
      if (f.competitorId === null) continue;
      counts.set(f.competitorId, (counts.get(f.competitorId) ?? 0) + 1);
    }
    const groups = findDuplicateGroups(competitors ?? [], counts);
    const ids = duplicateDeletionIds(groups);
    const possible = findPossibleDuplicateGroups(competitors ?? [], counts);
    if (ids.length === 0 && possible.length === 0) {
      onStatus('No duplicates found.');
      return;
    }
    if (ids.length > 0) {
      onSelect((prev) => new Set([...prev, ...ids]));
      onStatus(
        `${groups.length} duplicate group${groups.length === 1 ? '' : 's'} found — the extra copies are selected. Review, then delete.`,
      );
    }
    if (possible.length > 0) {
      const overrides = await raceRatingOverrideRepo.listBySeries(seriesId);
      setPossibleDuplicates({ groups: possible, finishes: seriesFinishes, overrides });
    }
  }

  useImperativeHandle(ref, () => ({ find: handleFindDuplicates }));

  /** Merge one possible-duplicate group: repoint the other rows' finishes
   *  and rating overrides at the keeper (before their deletes cascade),
   *  save the merged survivor, then delete the leftovers. */
  async function handleMergeGroup(group: PossibleDuplicateGroup) {
    if (!possibleDuplicates || merging) return;
    const plan = planDuplicateMerge(group, possibleDuplicates.finishes, possibleDuplicates.overrides);
    if (!plan.ok) return;
    setMerging(true);
    try {
      const finishById = new Map(possibleDuplicates.finishes.map((f) => [f.id, f]));
      const reassignedFinishes = plan.reassignFinishIds
        .map((id) => finishById.get(id))
        .filter((f): f is Finish => !!f)
        .map((f) => ({ ...f, competitorId: plan.survivor.id }));
      if (reassignedFinishes.length > 0) await finishRepo.saveMany(reassignedFinishes);
      const overrideById = new Map(possibleDuplicates.overrides.map((o) => [o.id, o]));
      const reassignedOverrides = plan.reassignOverrideIds
        .map((id) => overrideById.get(id))
        .filter((o): o is RaceRatingOverride => !!o)
        .map((o) => ({ ...o, competitorId: plan.survivor.id }));
      if (reassignedOverrides.length > 0) await raceRatingOverrideRepo.saveMany(reassignedOverrides);
      await saveCompetitor.mutateAsync(plan.survivor);
      await deleteCompetitors.mutateAsync({ ids: plan.deleteIds, seriesId });
      queryClient.invalidateQueries({ queryKey: queryKeys.finishes.all });
      // Merged rows can't stay in the possible list (or the selection).
      const goneIds = new Set(group.competitors.map((c) => c.id));
      onSelect((prev) => new Set([...prev].filter((id) => !goneIds.has(id))));
      setPossibleDuplicates((prev) => {
        if (!prev) return prev;
        const remaining = prev.groups.filter((g) => g !== group);
        return remaining.length > 0 ? { ...prev, groups: remaining } : null;
      });
      onStatus(
        `Merged ${group.competitors.length} entries into ${plan.survivor.sailNumber}.`,
      );
    } finally {
      setMerging(false);
    }
  }

  return (
    // Possible-duplicates review: one boat under two sail numbers, merge per group
    <Dialog open={possibleDuplicates !== null} onOpenChange={(open) => { if (!open) setPossibleDuplicates(null); }}>
      <DialogContent className="w-[90vw] max-w-2xl sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Possible duplicates</DialogTitle>
          <DialogDescription>
            These entries share a fleet and a boat or person name but carry
            different sail numbers — usually one boat whose number changed
            between imports. Merging keeps a single entry with all the
            recorded results and the newest details, including the newest
            sail number.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {possibleDuplicates?.groups.map((group) => {
            const plan = planDuplicateMerge(group, possibleDuplicates.finishes, possibleDuplicates.overrides);
            return (
              <div key={group.keeperId} className="rounded-md border p-3 space-y-2">
                {group.competitors.map((c) => {
                  const resultCount = possibleDuplicates.finishes.filter(
                    (f) => f.competitorId === c.id,
                  ).length;
                  return (
                    <div key={c.id} className="flex items-center gap-3 text-sm">
                      <span className="font-mono whitespace-nowrap">{c.sailNumber}</span>
                      <span className="truncate min-w-0">
                        {[c.boatName, formatPrimaryNames(c.names)].filter(Boolean).join(' — ')}
                      </span>
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                        {resultCount} result{resultCount === 1 ? '' : 's'}
                      </span>
                    </div>
                  );
                })}
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-xs text-muted-foreground">
                    matched on {group.matchedOn.join(' and ')}
                  </span>
                  {plan.ok ? (
                    <Button
                      size="sm"
                      className="ml-auto"
                      disabled={merging}
                      onClick={() => void handleMergeGroup(group)}
                    >
                      Merge into {plan.survivor.sailNumber}
                    </Button>
                  ) : (
                    <span className="ml-auto flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-500">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      These entries both have a finish in the same race —
                      resolve that by hand before merging.
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => setPossibleDuplicates(null)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
