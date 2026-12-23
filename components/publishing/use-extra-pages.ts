'use client';

import { useConfirm } from '@/components/confirm-dialog';
import { useUpdateSeries } from '@/hooks/use-series';
import type { PublishingGroup, Series } from '@/lib/types';

/** Change a series' added pages (`publishingGroups`, gated `combined-pages`).
 *  Stored array order is display order everywhere downstream — the page
 *  list, the built pages, and the public series index. */
export function useExtraPages(series: Series) {
  const updateSeries = useUpdateSeries();
  const confirm = useConfirm();
  function patchGroups(update: (current: PublishingGroup[]) => PublishingGroup[]) {
    updateSeries.mutate({
      id: series.id,
      patch: (current) => ({
        publishingGroups: update(current.publishingGroups ?? []),
        lastModifiedAt: Date.now(),
      }),
    });
  }
  return {
    /** Add a page, or replace the one with its id. */
    savePage(group: PublishingGroup) {
      patchGroups((current) =>
        current.some((g) => g.id === group.id)
          ? current.map((g) => (g.id === group.id ? group : g))
          : [...current, group],
      );
    },
    async confirmDeletePage(group: PublishingGroup) {
      const ok = await confirm({
        title: `Delete ${group.name.trim() || 'this page'}?`,
        confirmLabel: 'Delete page',
        destructive: true,
      });
      if (ok) patchGroups((current) => current.filter((g) => g.id !== group.id));
    },
    /** Move a page one place among the added pages. */
    movePage(id: string, direction: -1 | 1) {
      patchGroups((current) => {
        const at = current.findIndex((g) => g.id === id);
        const to = at + direction;
        if (at < 0 || to < 0 || to >= current.length) return current;
        const next = [...current];
        [next[at], next[to]] = [next[to], next[at]];
        return next;
      });
    },
  };
}
