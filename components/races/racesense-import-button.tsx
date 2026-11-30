'use client';

import { useMemo, type Ref } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { RaceSenseImport, type RaceSenseImportHandle } from '@/components/racesense-import';
import { useRaceSenseImport } from '@/hooks/use-racesense-import';
import type { SeriesRace } from '@/lib/racesense-plan';
import type { Competitor, Finish, Fleet, Race, RaceStart, Series } from '@/lib/types';

/**
 * The Races tab's "Import from RaceSense" split button: a file import, or —
 * from its menu — a read from the RaceSense player. `ref` reaches the same
 * two, for the page's keyboard shortcuts.
 */
export function RaceSenseImportButton({
  ref,
  seriesId,
  series,
  races,
  raceStarts,
  fleets,
  competitors,
  finishes,
}: {
  ref: Ref<RaceSenseImportHandle>;
  seriesId: string;
  series: Series | null | undefined;
  races: Race[] | undefined;
  raceStarts: RaceStart[] | undefined;
  fleets: Fleet[] | undefined;
  competitors: Competitor[] | undefined;
  /** Every finish in the series, to tell a race that's already been entered
   *  from one that hasn't. */
  finishes: Finish[] | undefined;
}) {
  const applyRaceSenseImport = useRaceSenseImport({ seriesId, races, finishes });

  // The races as the RaceSense planner sees them: each with the starts that
  // say which fleets sailed it.
  const raceSenseRaces: SeriesRace[] = useMemo(() => {
    const startsByRace = new Map<string, SeriesRace['starts']>();
    for (const s of raceStarts ?? []) {
      startsByRace.set(s.raceId, [
        ...(startsByRace.get(s.raceId) ?? []),
        { fleetIds: s.fleetIds, stage: s.stage ?? null, stageRaceNumber: s.stageRaceNumber ?? null },
      ]);
    }
    return (races ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      raceNumber: r.raceNumber,
      starts: startsByRace.get(r.id) ?? [],
      raceSenseLinks: r.raceSenseLinks,
    }));
  }, [races, raceStarts]);

  const handle = (): RaceSenseImportHandle | null =>
    ref && typeof ref === 'object' ? ref.current : null;

  return (
    <RaceSenseImport
      ref={ref}
      seriesId={seriesId}
      races={raceSenseRaces}
      fleets={fleets ?? []}
      competitors={competitors ?? []}
      finishes={finishes}
      seriesCodes={series?.scoringCodes}
      onConfirm={applyRaceSenseImport}
      trigger={
        <div className="inline-flex">
          <Button
            variant="outline"
            className="rounded-r-none"
            onClick={() => handle()?.trigger()}
          >
            Import from RaceSense
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                aria-label="More RaceSense import options"
                className="rounded-l-none border-l-0 px-2"
              >
                <ChevronDown className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => handle()?.triggerPlayer()}>
                Read from the RaceSense player…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      }
    />
  );
}
