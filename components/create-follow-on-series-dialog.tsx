'use client';

/**
 * "Create follow-on series…" — roll a series into the next one of the
 * season, or next year's. Opened from the series-list row menu, the
 * series-header actions menu, and the Duplicate dialog. The new series
 * carries the source's configuration, fleets, and competitors (no races or
 * finishes), with each boat's progressive starting handicap seeded from its
 * end-of-series TCF in the source.
 *
 * Mount it only while open, so each opening starts afresh.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { useCreateFollowOnSeries, useSeriesList } from '@/hooks/use-series';
import { suggestFollowOnName } from '@/lib/series-name';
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
import type { Series } from '@/lib/types';

export function CreateFollowOnSeriesDialog({
  source,
  onClose,
}: {
  source: Series;
  onClose: () => void;
}) {
  const router = useRouter();
  const createFollowOn = useCreateFollowOnSeries();
  const { data: seriesList } = useSeriesList();
  // `null` until the scorer edits it: the suggestion follows the list of names
  // already taken, which may still be loading when the dialog opens.
  const [nameEdit, setNameEdit] = useState<string | null>(null);
  const name =
    nameEdit ?? suggestFollowOnName(source.name, (seriesList ?? []).map((s) => s.name));
  const [startDate, setStartDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate() {
    setBusy(true);
    setError(null);
    // Hold the name on screen: once created, the series is itself on the list
    // the suggestion avoids.
    if (seriesList) setNameEdit(name);
    try {
      const result = await createFollowOn.mutateAsync({
        sourceSeriesId: source.id,
        // Without the list, leave the server to pick a name that is free.
        name: nameEdit === null && !seriesList ? undefined : name.trim(),
        startDate: startDate || undefined,
      });
      router.push(`/series/${result.id}/competitors`);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not create the follow-on series.',
      );
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create follow-on series</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2">
              <p>
                Start the next series, or next year&rsquo;s, from &ldquo;{source.name}&rdquo;:
                same settings, fleets, and competitors, with no races or results.
              </p>
              <p>
                NHC and ECHO handicaps carry on from the last scored race. To
                start from other figures, use Update handicaps on the new
                series&rsquo; Competitors tab.
              </p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="follow-on-name">Name</Label>
            <Input
              id="follow-on-name"
              value={name}
              onChange={(e) => setNameEdit(e.target.value)}
              disabled={busy}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="follow-on-start-date">Start date</Label>
            <Input
              id="follow-on-start-date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              disabled={busy}
            />
          </div>
          {error && (
            <p className="text-sm text-red-600" role="alert">{error}</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            onClick={handleCreate}
            disabled={busy || name.trim().length === 0}
            data-testid="follow-on-submit"
          >
            {busy ? 'Creating…' : 'Create series'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
