'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { competitorRepo } from '@/lib/api-repository';
import { DEMO_NAMES, buildDemoCompetitors } from '@/lib/split-fleets-page';

// ─── Demo competitors ───────────────────────────────────────────────────────

export function DemoCompetitorsCard({
  seriesId,
  defaultFleetId,
}: {
  seriesId: string;
  defaultFleetId: string | null;
}) {
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addDemo = async () => {
    setSeeding(true);
    setError(null);
    try {
      await competitorRepo.saveMany(buildDemoCompetitors(seriesId, defaultFleetId));
      window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSeeding(false);
    }
  };

  return (
    <div className="bg-card border rounded-lg p-4 flex flex-wrap items-center gap-3">
      <p className="text-sm text-muted-foreground">
        No competitors yet — import or add them on the Competitors tab, or try
        the workflow with demo entries.
      </p>
      <Button variant="outline" size="sm" disabled={seeding} onClick={addDemo}>
        {seeding && <Loader2 className="h-4 w-4 animate-spin" />}
        Add {DEMO_NAMES.length} demo competitors
      </Button>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
