'use client';

/**
 * "Duplicate…" action on a series, opened from the series-header actions
 * menu — a copy into the same workspace (#330). Unlike "Copy to
 * workspace…" there's no workspace switch, so success soft-routes to the
 * new series after refreshing the series list.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';

import { duplicateSeries } from '@/lib/api-repository';
import { queryKeys } from '@/hooks/query-keys';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export function DuplicateSeriesDialog({
  seriesId,
  seriesName,
  open,
  onOpenChange,
  onCreateFollowOn,
}: {
  seriesId: string;
  seriesName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Switch to "Create follow-on series": the scorer setting up the next
   *  series wants the entries and settings, not the results. */
  onCreateFollowOn: () => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  // The suggestion is derived on render, not captured at mount. These dialogs
  // are mounted unconditionally by the series-header actions menu, which lives
  // in the series layout — so on a newly created series they mount while the
  // name is still the generated placeholder, and a `useState` initialiser
  // would keep suggesting "Copy of <placeholder>" long after the setup step
  // renamed it. `null` means "no edit yet, use the current name" (#525).
  const [nameEdit, setNameEdit] = useState<string | null>(null);
  const name = nameEdit ?? `Copy of ${seriesName}`;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setNameEdit(null);
    setError(null);
    setBusy(false);
  }

  function close() {
    onOpenChange(false);
    reset();
  }

  async function handleDuplicate() {
    setBusy(true);
    setError(null);
    try {
      const result = await duplicateSeries(seriesId, {
        name: name.trim() || undefined,
      });
      // Refetch rather than invalidate: the home list is unmounted here, and
      // invalidate only marks inactive queries stale — leaving the cache
      // holding a list that predates the copy. The scorer's next visit to the
      // list then paints without the new series until the mount-time refetch
      // lands. Refetching with `type: 'all'` reaches the inactive query, so
      // the cache is correct before we navigate.
      await queryClient.refetchQueries({
        queryKey: queryKeys.series.list(),
        type: 'all',
      });
      router.push(`/series/${result.id}/competitors`);
      onOpenChange(false);
      reset();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not duplicate this series.',
      );
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Duplicate &ldquo;{seriesName}&rdquo;</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2">
              <p>
                Makes a copy of this series in the current workspace — competitors,
                races, and results included. Publishing state and FTP paths are not
                carried over.
              </p>
              <p>
                Setting up the next series, or next year&rsquo;s?{' '}
                <button
                  type="button"
                  className="text-foreground underline underline-offset-2"
                  disabled={busy}
                  onClick={() => {
                    close();
                    onCreateFollowOn();
                  }}
                >
                  Create a follow-on series
                </button>{' '}
                instead: it keeps the settings, fleets, and competitors, and
                leaves out the races and results.
              </p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="duplicate-name">Name</Label>
            <Input
              id="duplicate-name"
              value={name}
              onChange={(e) => setNameEdit(e.target.value)}
              disabled={busy}
            />
          </div>
          {error && (
            <p className="text-sm text-red-600" role="alert">{error}</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button
            onClick={handleDuplicate}
            disabled={busy}
            data-testid="duplicate-series-submit"
          >
            {busy ? 'Duplicating…' : 'Duplicate'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
