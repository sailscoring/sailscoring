'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import { useMemo, useState } from 'react';
import {
  splitFleetWords as words,
  type FleetMeta,
} from '@/components/split-fleet-standings';
import {
  usePromoteIntoMedalFleet,
} from '@/hooks/use-split-fleets';
import {
  cutFromStandings,
  medalSeatsOpen,
  physicalRaceCompleted,
  REPECHAGE_WORDS,
  repechageEligibleIds,
  repechageRound,
  repechageStandings,
  stageRaceRefs,
  type SplitFleetData,
} from '@/lib/split-fleets';
import { cutFromFleetLabel, cutFromName } from '@/lib/split-fleets-page';
import { CeremonyDialog } from './ceremony-dialog';
import { EligibilityNote } from './eligibility-note';

/**
 * Promote boats into the medal fleet: from the repêchage ranking, or from the
 * ranking they were cut from. The leaders are ticked up to the seats open,
 * as a suggestion; the scorer promotes whom the sailing instructions say.
 */
export function PromoteDialog({
  seriesId,
  data,
  fleetMeta,
  onClose,
}: {
  seriesId: string;
  data: SplitFleetData;
  fleetMeta: Map<string, FleetMeta>;
  /** With the server's warning when a promotion was made. */
  onClose: (warning?: string | null) => void;
}) {
  const promote = usePromoteIntoMedalFleet(seriesId);
  const w = words(data.config);
  const round = repechageRound(data);
  const [source, setSource] = useState<'repechage' | 'cut-ranking'>(round ? 'repechage' : 'cut-ranking');
  const seatsOpen = medalSeatsOpen(data);
  const eligible = useMemo(() => repechageEligibleIds(data), [data]);
  const fromLabel = cutFromFleetLabel(data, fleetMeta);

  // One list per source, each row with the group it is ranked in.
  const candidates = useMemo(() => {
    if (source === 'repechage') {
      return repechageStandings(data).flatMap((t) =>
        t.rows
          .filter((r) => !r.promoted && eligible.has(r.competitor.id))
          .map((r) => ({
            competitor: r.competitor,
            rank: r.rank,
            group: fleetMeta.get(t.fleetId)?.label ?? '',
            score: r.net,
          })),
      );
    }
    return cutFromStandings(data)
      .filter((r) => eligible.has(r.competitor.id))
      .map((r) => ({ competitor: r.competitor, rank: r.rank, group: fromLabel(r.competitor), score: r.net }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, data, eligible]);

  // The suggestion: the leaders, taken rank by rank across the repêchage's
  // fleets, up to the seats open. A medal fleet with no fixed size (each
  // fleet ranked on its own) has no number to suggest up to.
  const suggested = useMemo(() => {
    if (seatsOpen === null) return new Set<string>();
    const order = [...candidates].sort((a, b) => a.rank - b.rank);
    return new Set(order.slice(0, seatsOpen).map((c) => c.competitor.id));
  }, [candidates, seatsOpen]);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const chosen = picked ?? suggested;
  const showGroup = new Set(candidates.map((c) => c.group)).size > 1;
  const medalSailed = stageRaceRefs(data, 'medal').some((ref) =>
    physicalRaceCompleted(ref, data.competitors, data.finishes),
  );
  const companion = data.raceStarts.some(
    (s) => s.stage && s.stage !== 'medal' && s.stage !== 'repechage' && (s.firstPlaceOffset ?? 0) > 0,
  );

  return (
    <CeremonyDialog
      title={`Promote into the ${w.medal.fleetNoun}`}
      description={`${
        seatsOpen === null
          ? 'Promote as many as the sailing instructions say.'
          : `${seatsOpen === 1 ? '1 seat' : `${seatsOpen} seats`} open.`
      } ${
        data.config.medal?.carry === 'nothing'
          ? `Nothing is carried into the ${w.medal.name}: a promoted competitor starts them level with those selected directly.`
          : `A promoted competitor carries her own ${cutFromName(data)} score into the ${w.medal.name}, as those selected directly do.`
      } Nothing from the ${REPECHAGE_WORDS.name} goes with her.`}
      error={promote.isError ? String(promote.error) : null}
      pending={promote.isPending}
      commitLabel={`Promote ${chosen.size} ${chosen.size === 1 ? 'competitor' : 'competitors'}`}
      blockedReason={chosen.size === 0 ? 'Pick the competitors to promote' : null}
      onClose={() => onClose()}
      onCommit={async () => {
        try {
          const res = await promote.mutateAsync({ competitorIds: [...chosen], reason: source });
          onClose(res.warning);
        } catch {
          // surfaced via promote.isError
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span>From</span>
        {round && (
          <label className="flex items-center gap-1">
            <input
              type="radio"
              name="sf-promote-source"
              checked={source === 'repechage'}
              onChange={() => {
                setSource('repechage');
                setPicked(null);
              }}
            />
            the {REPECHAGE_WORDS.name} ranking
          </label>
        )}
        <label className="flex items-center gap-1">
          <input
            type="radio"
            name="sf-promote-source"
            checked={source === 'cut-ranking'}
            onChange={() => {
              setSource('cut-ranking');
              setPicked(null);
            }}
          />
          the {cutFromName(data)} ranking
        </label>
      </div>
      <EligibilityNote data={data} fleetMeta={fleetMeta} />
      {(medalSailed || companion) && (
        <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          {medalSailed
            ? `A ${w.medal.raceNoun} has already been sailed: a competitor promoted now has no score in it.`
            : `A companion race has already been added. It is scored from the ${w.medal.fleetNoun}’s size plus one, and a promoted competitor leaves it — check its scores after promoting.`}
        </p>
      )}
      <table className="w-full text-sm" data-testid="sf-promote-candidates">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1 pr-2 font-medium" />
            <th className="py-1 pr-2 font-medium">#</th>
            {showGroup && (
              <th className="py-1 pr-2 font-medium">{source === 'repechage' ? 'Fleet' : 'From'}</th>
            )}
            <th className="py-1 pr-2 font-medium">Sail</th>
            <th className="py-1 pr-2 font-medium">Name</th>
            <th className="py-1 font-medium text-right">Nett</th>
          </tr>
        </thead>
        <tbody>
          {candidates.map((c) => {
            const id = c.competitor.id;
            return (
              <tr key={id}>
                <td className="py-1 pr-2">
                  <input
                    type="checkbox"
                    aria-label={`Promote ${c.competitor.sailNumber}`}
                    checked={chosen.has(id)}
                    onChange={(e) => {
                      const next = new Set(chosen);
                      if (e.target.checked) next.add(id);
                      else next.delete(id);
                      setPicked(next);
                    }}
                  />
                </td>
                <td className="py-1 pr-2 text-muted-foreground">{c.rank}</td>
                {showGroup && <td className="py-1 pr-2 text-muted-foreground">{c.group}</td>}
                <td className="py-1 pr-2 whitespace-nowrap">{c.competitor.sailNumber}</td>
                <td className="py-1 pr-2">{c.competitor.names.join(' & ')}</td>
                <td className="py-1 text-right">{c.score}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </CeremonyDialog>
  );
}
