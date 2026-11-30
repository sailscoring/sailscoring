'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useNotice } from '@/components/notice';
import { useGenerateRaces, useReorderRaces } from '@/hooks/use-races';
import { raceRepo } from '@/lib/api-repository';
import { log } from '@/lib/debug';
import { nextRaceDate } from '@/lib/race-schedule';
import { generateStarts } from '@/lib/start-sequence';
import { normalizeTimeInput } from '@/lib/time-parse';
import type { Fleet, Race, Series } from '@/lib/types';
import { describeWriteFailure } from '@/lib/write-failure';

/**
 * New race (or Insert race) in a handicap series with a default start
 * sequence: asks for the first gun and creates the race with the starts the
 * sequence generates. Inserting mid-series is exactly the case where the
 * sequence should match the races either side of it, and rebuilding one by
 * hand from the race-entry page is the long way round.
 *
 * The page remounts it (by `key`) each time it opens, so it always opens
 * empty.
 */
export function NewRaceDialog({
  seriesId,
  series,
  fleets,
  insertAt,
  open,
  onOpenChange,
  onInserted,
}: {
  seriesId: string;
  series: Series | null | undefined;
  fleets: Fleet[] | undefined;
  /** Where the race goes: null appends, a number splices it in at that index. */
  insertAt: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the index an inserted race lands at, before the reorder
   *  that puts it there, so the page can move focus onto it. */
  onInserted: (index: number) => void;
}) {
  const { dismissError } = useNotice();
  const generateRaces = useGenerateRaces(seriesId);
  const reorderRaces = useReorderRaces(seriesId);
  const [firstStartTime, setFirstStartTime] = useState('');
  const [error, setError] = useState('');
  // In-flight guard covering the `listBySeries` → `generateRaces.mutateAsync`
  // window, where the mutation's own `isPending` is still false, so a double
  // press can't create two races.
  const [creating, setCreating] = useState(false);

  const startSequence = series?.defaultStartSequence;
  const hasStartSequence = startSequence && startSequence.length > 0;
  const fleetNameById = new Map((fleets ?? []).map((f) => [f.id, f.name]));

  // Preview of starts based on the entered first start time
  const previewStarts = (firstStartTime && hasStartSequence)
    ? (() => {
        const normalized = normalizeTimeInput(firstStartTime);
        if (!normalized) return null;
        return generateStarts(startSequence!, normalized);
      })()
    : null;

  async function handleCreate() {
    if (creating) return;
    const normalized = normalizeTimeInput(firstStartTime);
    if (!normalized) {
      setError('Enter a valid time, e.g. 14:05, 14:05:00 or 1405.');
      return;
    }
    if (!hasStartSequence) {
      setError('No default start sequence configured. Set one in Settings > Fleets.');
      return;
    }

    setCreating(true);
    try {
      const existingRaces = await raceRepo.listBySeries(seriesId);
      const race: Race = {
        id: crypto.randomUUID(),
        seriesId,
        // Hint only — the server assigns the authoritative number.
        raceNumber: existingRaces.length + 1,
        name: null,
        date: nextRaceDate(series, existingRaces),
        createdAt: Date.now(),
      };
      // The race and the starts its sequence generates go in one call, so
      // the two land together or not at all.
      const starts = generateStarts(startSequence!, normalized).map((start) => ({
        id: crypto.randomUUID(),
        raceId: race.id,
        fleetIds: start.fleetIds,
        startTime: start.startTime,
      }));
      log('races', 'adding with starts', race);
      try {
        await generateRaces.mutateAsync({ races: [race], starts });
      } catch (err) {
        // The create is one transaction, so a failure leaves nothing behind.
        // Say so in the dialog — which is where the scorer is looking, and
        // which a screen reader can still reach — rather than on the banner
        // behind it.
        dismissError(err);
        setError("The race couldn't be created. Nothing was saved — try again.");
        return;
      }

      // The race was created appended, so an insert reorders it into place
      // afterwards and the tail renumbers.
      if (insertAt !== null) {
        const ids = existingRaces.map((r) => r.id);
        ids.splice(insertAt, 0, race.id);
        onInserted(insertAt);
        await reorderRaces.mutateAsync(ids);
      }

      onOpenChange(false);
    } catch (err) {
      // The read this starts with, or the reorder an insert ends with. The
      // dialog is still open, so it says so rather than the banner behind it.
      dismissError(err);
      setError(describeWriteFailure(err));
    } finally {
      setCreating(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onOpenChange(false); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{insertAt === null ? 'New race' : `Insert race ${insertAt + 1}`}</DialogTitle>
          <DialogDescription>Set the first start time to generate the start sequence.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="firstStartTime">First start time</Label>
            <Input
              id="firstStartTime"
              value={firstStartTime}
              onChange={(e) => { setFirstStartTime(e.target.value); setError(''); }}
              placeholder="e.g. 14:05"
              autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleCreate(); } }}
            />
          </div>
          {previewStarts && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground font-medium">Start sequence preview:</p>
              {previewStarts.map((s, i) => (
                <p key={i} className="text-sm">
                  <span className="font-mono">{s.startTime}</span>
                  {' — '}
                  {s.fleetIds.map((id) => fleetNameById.get(id) ?? id).join(', ')}
                  {i > 0 && startSequence && (
                    <span className="text-xs text-muted-foreground ml-1">(+{startSequence[i].intervalMinutes} min after Start {i})</span>
                  )}
                </p>
              ))}
            </div>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleCreate}>{insertAt === null ? 'Create race' : 'Insert race'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
