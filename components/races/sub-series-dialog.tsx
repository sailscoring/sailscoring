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
import { useFeatures } from '@/components/features-provider';
import {
  SubSeriesDiscardsSection,
  subSeriesDiscardsDraft,
  subSeriesDiscardsOfDraft,
  type SubSeriesDiscardsDraft,
} from '@/components/series-settings/sub-series-discards';
import { useCreateSubSeries, useSaveSubSeries } from '@/hooks/use-sub-series';
import { defaultEnabledCompetitorFields, displayCompetitorLabel } from '@/lib/competitor-fields';
import { summarizeDiscards } from '@/lib/discard-rules';
import { discardRuleOf } from '@/lib/scoring';
import { pickableFleets } from '@/lib/split-fleets';
import {
  exclusionKey,
  subSeriesDraft,
  subSeriesDraftFields,
  type SubSeriesDraft,
} from '@/lib/sub-series-draft';
import type { Competitor, CompetitorEntryOverride, Fleet, Race, Series, SubSeries } from '@/lib/types';

/** A copy of `set` with `value` added, or taken out if it was there. */
function toggled(set: Set<string>, value: string): Set<string> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

/**
 * The sub-series editor: a named selection of races, scored on its own, with
 * its fleets, per-fleet strikes, discards, handicap carry, the all-DNC rule
 * and the entry pins set from the Standings tab.
 *
 * `editing` null creates one. The page remounts it (by `key`) each time it
 * opens, so it always opens on the sub-series being edited, or on a blank one.
 */
export function SubSeriesDialog({
  seriesId,
  series,
  races,
  fleets,
  competitors,
  subSeriesList,
  editing,
  open,
  onOpenChange,
}: {
  seriesId: string;
  series: Series | null | undefined;
  races: Race[] | undefined;
  fleets: Fleet[] | undefined;
  competitors: Competitor[] | undefined;
  subSeriesList: SubSeries[] | undefined;
  editing: SubSeries | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { has } = useFeatures();
  const createSubSeries = useCreateSubSeries();
  const saveSubSeries = useSaveSubSeries();
  const allFleetIds = (fleets ?? []).map((f) => f.id);
  const [draft, setDraft] = useState<SubSeriesDraft>(() => subSeriesDraft(editing, allFleetIds));
  const [excludeDncOnly, setExcludeDncOnly] = useState(
    () => (editing ? editing.excludeDncOnlyCompetitors : series?.excludeDncOnlyCompetitors) ?? false,
  );
  // Per-boat entry pins for this block. Written from the Standings tab; the
  // dialog lists them for review and lets one be removed.
  const [competitorOverrides, setCompetitorOverrides] = useState<CompetitorEntryOverride[]>(
    () => editing?.competitorOverrides ?? [],
  );
  // The sub-series' own discard rule, as drafted in the dialog.
  const [discardsDraft, setDiscardsDraft] = useState<SubSeriesDiscardsDraft>(
    () => subSeriesDiscardsDraft(editing?.discards, series?.discardThresholds ?? []),
  );
  const [error, setError] = useState('');

  const edit = (patch: Partial<SubSeriesDraft>) => setDraft((d) => ({ ...d, ...patch }));

  async function handleSave() {
    const result = subSeriesDraftFields(draft, races ?? [], allFleetIds);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    const { discards, error: discardsError } = subSeriesDiscardsOfDraft(discardsDraft);
    if (discardsError) {
      setError(discardsError);
      return;
    }
    const { fields } = result;
    if (editing) {
      await saveSubSeries.mutateAsync({
        ...editing,
        ...fields,
        excludeDncOnlyCompetitors: excludeDncOnly,
        competitorOverrides,
        discards,
      });
    } else {
      await createSubSeries.mutateAsync({
        seriesId,
        input: { ...fields, excludeDncOnlyCompetitors: excludeDncOnly, competitorOverrides, ...(discards ? { discards } : {}) },
      });
    }
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onOpenChange(false); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit sub-series' : 'New sub-series'}</DialogTitle>
          <DialogDescription>
            A sub-series is a named selection of races, scored on its own — its
            own standings, discards, and (for NHC/ECHO) its own handicaps.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[60dvh] space-y-4 overflow-y-auto pr-1">
          <div className="space-y-1.5">
            <Label htmlFor="subSeriesName">Name</Label>
            <Input
              id="subSeriesName"
              value={draft.name}
              onChange={(e) => { edit({ name: e.target.value }); setError(''); }}
              placeholder="e.g. Spring, Tuesday Series 1"
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label>Races</Label>
            <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2">
              {(races ?? []).map((race) => (
                <label
                  key={race.id}
                  className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-muted"
                >
                  <input
                    type="checkbox"
                    checked={draft.raceIds.has(race.id)}
                    onChange={() => setDraft((d) => ({ ...d, raceIds: toggled(d.raceIds, race.id) }))}
                  />
                  <span className="font-medium">Race {race.raceNumber}</span>
                  {race.name && <span>{race.name}</span>}
                  {race.date && <span className="text-xs text-muted-foreground">{race.date}</span>}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {draft.raceIds.size} of {races?.length ?? 0} races selected.
            </p>
          </div>
          {pickableFleets(fleets ?? []).length > 1 && (
            <div className="space-y-1.5">
              <Label>Fleets</Label>
              <div className="space-y-1 rounded-md border p-2">
                {pickableFleets(fleets ?? []).map((fleet) => (
                  <label
                    key={fleet.id}
                    className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-muted"
                  >
                    <input
                      type="checkbox"
                      checked={draft.fleetIds.has(fleet.id)}
                      onChange={() => setDraft((d) => ({ ...d, fleetIds: toggled(d.fleetIds, fleet.id) }))}
                    />
                    <span className="font-medium">{fleet.name}</span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                All fleets are scored unless you narrow this. Scoping to one
                fleet keeps the others out of this sub-series&apos; standings.
              </p>
            </div>
          )}
          {(fleets?.length ?? 0) > 1 && draft.raceIds.size > 0 && draft.fleetIds.size > 0 && (
            <details className="rounded-md border p-2">
              <summary className="cursor-pointer text-sm font-medium">
                Per-fleet race exclusions
              </summary>
              <p className="mb-2 mt-1 text-xs text-muted-foreground">
                Strike a race for one fleet only (e.g. a single-competitor
                heat). It still counts for the other fleets.
              </p>
              <div className="max-h-48 space-y-2 overflow-y-auto">
                {(races ?? [])
                  .filter((r) => draft.raceIds.has(r.id))
                  .map((race) => (
                    <div key={race.id} className="text-sm">
                      <span className="font-medium">Race {race.raceNumber}</span>
                      {race.name && <span className="ml-1 text-muted-foreground">{race.name}</span>}
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                        {(fleets ?? [])
                          .filter((f) => draft.fleetIds.has(f.id))
                          .map((fleet) => (
                            <label key={fleet.id} className="flex cursor-pointer items-center gap-1.5 text-xs">
                              <input
                                type="checkbox"
                                checked={draft.excludedPairs.has(exclusionKey(race.id, fleet.id))}
                                onChange={() =>
                                  setDraft((d) => ({
                                    ...d,
                                    excludedPairs: toggled(d.excludedPairs, exclusionKey(race.id, fleet.id)),
                                  }))
                                }
                              />
                              <span>Exclude {fleet.name}</span>
                            </label>
                          ))}
                      </div>
                    </div>
                  ))}
              </div>
            </details>
          )}
          <SubSeriesDiscardsSection
            draft={discardsDraft}
            onChange={(next) => { setDiscardsDraft(next); setError(''); }}
            seriesSummary={summarizeDiscards(series?.discardThresholds ?? [], series ? discardRuleOf(series) : undefined)}
            raceCount={draft.raceIds.size}
            alternativeAllowed={has('proportional-discards')}
          />
          <div className="space-y-1.5">
            <Label htmlFor="carryFrom">Continue handicaps from</Label>
            <select
              id="carryFrom"
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={draft.carryFromId}
              onChange={(e) => edit({ carryFromId: e.target.value })}
            >
              <option value="">Start from base ratings</option>
              {(subSeriesList ?? [])
                .filter((s) => s.id !== editing?.id)
                .map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
            </select>
            <p className="text-xs text-muted-foreground">
              For NHC/ECHO: seed this sub-series&apos; progressive handicaps from
              another&apos;s end, instead of the class base numbers.
            </p>
          </div>
          <div className="space-y-1.5">
            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={excludeDncOnly}
                onChange={(e) => setExcludeDncOnly(e.target.checked)}
              />
              <span>
                <span className="font-medium">Rank only boats that took part</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  Leave a boat that never started this sub-series off its
                  standings (and out of the DNC entry count). Off by default —
                  entered boats are scored DNC, as in a plain series.
                </span>
              </span>
            </label>
          </div>
          {competitorOverrides.length > 0 && (
            <div className="space-y-1.5">
              <Label>Entry overrides</Label>
              <ul className="space-y-1 rounded-md border p-2 text-sm">
                {competitorOverrides.map((o) => {
                  const c = (competitors ?? []).find((x) => x.id === o.competitorId);
                  return (
                    <li key={o.competitorId} className="flex items-center gap-2">
                      <span className="font-mono font-medium">{c?.sailNumber ?? '?'}</span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">
                        {c
                          ? displayCompetitorLabel(c, {
                              enabledCompetitorFields: series?.enabledCompetitorFields ?? defaultEnabledCompetitorFields(),
                              showCrew: (series?.enabledCompetitorFields ?? []).includes('crewName'),
                            })
                          : 'Unknown boat'}
                        {' — '}
                        {o.status === 'included' ? 'included in this sub-series' : 'excluded from this sub-series'}
                      </span>
                      <button
                        type="button"
                        className="text-xs underline underline-offset-2 hover:text-foreground"
                        onClick={() =>
                          setCompetitorOverrides((list) => list.filter((x) => x.competitorId !== o.competitorId))
                        }
                      >
                        Remove
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs text-muted-foreground">
                Set from the Standings tab: a boat&apos;s sail-number menu excludes it from
                this sub-series, and the Not shown list beneath the table includes one back.
              </p>
            </div>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            onClick={handleSave}
            disabled={createSubSeries.isPending || saveSubSeries.isPending}
          >
            {editing ? 'Save' : 'Create sub-series'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
