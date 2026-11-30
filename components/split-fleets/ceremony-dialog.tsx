'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import { Loader2 } from 'lucide-react';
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
  useCommitSplitRound,
} from '@/hooks/use-split-fleets';
import { type SplitRoundCommit } from '@/lib/api-repository';

// ─── Ceremony dialogs ───────────────────────────────────────────────────────

/** A ceremony's basis as the dialog knows it — which races the ranking was
 *  taken over. When it was taken is not the dialog's to say. */
type CeremonyPayload = Omit<SplitRoundCommit, 'basis'> & {
  basis: { throughStageRace: number } | null;
};

export function useCommit(seriesId: string, onClose: () => void) {
  const commit = useCommitSplitRound(seriesId);
  /** The snapshot time is stamped here, at the moment of commit — the SIs'
   *  "the ranking available at 2000 that day". Reading the clock in a dialog
   *  body instead would put it in render, where a re-render moves it. */
  const run = async (payload: CeremonyPayload) => {
    try {
      await commit.mutateAsync({
        ...payload,
        basis: payload.basis ? { ...payload.basis, capturedAt: Date.now() } : null,
      });
      onClose();
    } catch {
      // error surfaced via commit.isError below
    }
  };
  return { commit, run };
}

export function CeremonyDialog({
  title,
  description,
  error,
  pending,
  commitLabel,
  blockedReason,
  onCommit,
  onClose,
  children,
}: {
  title: string;
  description: string;
  error: string | null;
  pending: boolean;
  commitLabel: string;
  /** Why the ceremony can't commit yet — shown by the button, which is
   *  disabled while it is set. */
  blockedReason?: string | null;
  onCommit: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[50dvh] space-y-3 overflow-y-auto">{children}</div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          {blockedReason && (
            <p className="mr-auto self-center text-sm text-amber-700 dark:text-amber-400">
              {blockedReason}
            </p>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={pending || !!blockedReason} onClick={onCommit}>
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            {commitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
