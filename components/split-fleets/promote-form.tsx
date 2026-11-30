'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  type FleetMeta,
} from '@/components/split-fleet-standings';
import { Button } from '@/components/ui/button';
import {
  DialogFooter,
} from '@/components/ui/dialog';
import {
  type SplitFleetData,
  type SplitRound,
} from '@/lib/split-fleets';

export function PromoteForm({
  data,
  fleetMeta,
  round,
  pending,
  onSubmit,
}: {
  data: SplitFleetData;
  fleetMeta: Map<string, FleetMeta>;
  round: SplitRound;
  pending: boolean;
  onSubmit: (competitorId: string, toFleetId: string) => Promise<void>;
}) {
  const [competitorId, setCompetitorId] = useState('');
  const [toFleetId, setToFleetId] = useState(round.fleetIds[0] ?? '');
  const candidates = data.competitors.filter((c) => !c.fleetIds.includes(toFleetId));
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <label className="text-sm" htmlFor="sf-promote-fleet">Promote into</label>
        <select
          id="sf-promote-fleet"
          className="w-full rounded-md border bg-background px-2 py-1 text-sm"
          value={toFleetId}
          onChange={(e) => { setToFleetId(e.target.value); setCompetitorId(''); }}
        >
          {round.fleetIds.map((fid) => (
            <option key={fid} value={fid}>{fleetMeta.get(fid)?.label ?? fid}</option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <label className="text-sm" htmlFor="sf-promote-boat">Boat</label>
        <select
          id="sf-promote-boat"
          className="w-full rounded-md border bg-background px-2 py-1 text-sm"
          value={competitorId}
          onChange={(e) => setCompetitorId(e.target.value)}
        >
          <option value="">Choose…</option>
          {candidates.map((c) => (
            <option key={c.id} value={c.id}>{c.sailNumber} {c.names.join(' & ')}</option>
          ))}
        </select>
      </div>
      <DialogFooter>
        <Button disabled={!competitorId || pending} onClick={() => void onSubmit(competitorId, toFleetId)}>
          {pending && <Loader2 className="h-4 w-4 animate-spin" />}
          Promote
        </Button>
      </DialogFooter>
    </div>
  );
}
