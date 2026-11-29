'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCompetitorsBySeries } from '@/hooks/use-competitors';
import { useFleetsBySeries } from '@/hooks/use-fleets';
import { useUpdateSeries } from '@/hooks/use-series';
import { pickableFleets } from '@/lib/split-fleets';
import { subdivisionAxes, subdivisionAxisLabel } from '@/lib/competitor-fields';
import {
  publishingGroupError,
  PUBLISHING_GROUP_NAME_MAX_LENGTH,
} from '@/lib/publishing-groups';
import type { Competitor, PublishingGroup, Series } from '@/lib/types';

/** Change a series' extra pages (`publishingGroups`, gated `combined-pages`).
 *  Stored array order is display order everywhere downstream — the page
 *  rows, the built page list, and the public series index. */
export function useExtraPages(series: Series) {
  const updateSeries = useUpdateSeries();
  function patchGroups(update: (current: PublishingGroup[]) => PublishingGroup[]) {
    updateSeries.mutate({
      id: series.id,
      patch: (current) => ({
        publishingGroups: update(current.publishingGroups ?? []),
        lastModifiedAt: Date.now(),
      }),
    });
  }
  /** Add a page — "Overall", every fleet, standings only, unless the series
   *  has an Overall page already — and return its id. */
  function addGroup(): string {
    const groups = series.publishingGroups ?? [];
    const id = crypto.randomUUID();
    const defaultName = groups.some((g) => g.name.trim().toLowerCase() === 'overall')
      ? ''
      : 'Overall';
    patchGroups((current) => [
      ...current,
      { id, name: defaultName, fleetMode: 'all', fleetIds: [], detail: 'standings' },
    ]);
    return id;
  }
  function setPublishIndividualFleetPages(on: boolean) {
    updateSeries.mutate({
      id: series.id,
      patch: { publishIndividualFleetPages: on, lastModifiedAt: Date.now() },
    });
  }
  return { patchGroups, addGroup, setPublishIndividualFleetPages };
}

/**
 * One extra page's definition (#255, #390), opened in place on its row of the
 * Publishing tab: its name, and the sections it is assembled from — either
 * fleets (an all-fleets "Overall" page, or a curated multi-method class page
 * that can replace its members' standalone pages) or a subdivision axis's
 * values, which is how a Gold/Silver/Bronze page gets published beside the
 * overall standings — with how much detail it carries. Every change saves as
 * it is made.
 */
export function ExtraPageEditor({
  series,
  group,
  onClose,
}: {
  series: Series;
  group: PublishingGroup;
  onClose: () => void;
}) {
  const { patchGroups } = useExtraPages(series);
  const { data: fleetsData } = useFleetsBySeries(series.id);
  const { data: competitors } = useCompetitorsBySeries(series.id);
  // Round-owned fleets (split-fleet ceremonies) never publish their own
  // pages, so they can't be extra-page members either.
  const fleets = pickableFleets(fleetsData ?? []);
  // Name edits are committed on blur/Enter; keep the draft local so typing
  // doesn't round-trip per keystroke.
  const [nameDraft, setNameDraft] = useState<string | undefined>(undefined);
  const [nameError, setNameError] = useState('');
  // Same treatment for the race-detail limit: typing "12" passes through "1".
  const [recentDraft, setRecentDraft] = useState<string | undefined>(undefined);

  const groups = series.publishingGroups ?? [];
  const index = groups.findIndex((g) => g.id === group.id);
  const multiFleet = fleets.length > 1;
  // A race-results series (#347) publishes every page — extra pages
  // included — as race tables alone, so a page's own detail has nothing to
  // say. The radios stay visible but inert rather than vanishing, so the
  // configuration isn't silently discarded when the setting is flipped back.
  const detailOverridden = series.publishDetail === 'races';

  // Axes a page can be sectioned by. Gated on the competitor field being
  // enabled, the same condition under which the values reach a results table
  // at all; how many competitors have filled one in is reported per page
  // rather than hiding the option.
  const axes = (series.enabledCompetitorFields ?? []).includes('subdivision')
    ? subdivisionAxes(series)
    : [];

  function axisLabelFor(axisId: string): string {
    const axis = axes.find((a) => a.id === axisId);
    return axis ? subdivisionAxisLabel(axis) : 'value';
  }

  /** The competitors the page draws on — its member fleets' entries. */
  function pool(): Competitor[] {
    const all = competitors ?? [];
    if (group.fleetMode === 'all') return all;
    return all.filter((c) => c.fleetIds.some((id) => group.fleetIds.includes(id)));
  }

  /** Distinct values of the axis among the page's pool, plus how many of
   *  them carry none — the ones that will appear on no section of the page. */
  function axisValuesFor(_group: PublishingGroup, axisId: string): {
    values: string[];
    missing: number;
  } {
    const byKey = new Map<string, string>();
    let missing = 0;
    for (const c of pool()) {
      const value = c.subdivisions?.[axisId]?.trim();
      if (!value) missing += 1;
      else if (!byKey.has(value.toLowerCase())) byKey.set(value.toLowerCase(), value);
    }
    return { values: [...byKey.values()].sort((a, b) => a.localeCompare(b)), missing };
  }

  function patchGroup(changes: Partial<PublishingGroup>) {
    patchGroups((current) =>
      current.map((g) => (g.id === group.id ? { ...g, ...changes } : g)),
    );
  }

  function commitName() {
    if (nameDraft === undefined) return;
    const name = nameDraft.trim();
    const candidate = { ...group, name };
    const error = publishingGroupError(
      candidate,
      groups.map((g) => (g.id === group.id ? candidate : g)),
      fleets,
      subdivisionAxes(series),
    );
    // Membership errors are shown by the fleet picker; only block on name
    // problems here so a name edit isn't held hostage by an empty selection.
    const problem = error && !/at least one fleet/i.test(error) ? error : '';
    setNameError(problem);
    if (problem) return;
    if (name !== group.name) patchGroup({ name });
    setNameDraft(undefined);
  }

  function toggleMember(fleetId: string) {
    const next = group.fleetIds.includes(fleetId)
      ? group.fleetIds.filter((id) => id !== fleetId)
      : [...group.fleetIds, fleetId];
    patchGroup({ fleetIds: next });
  }

  /** Absent means every race, so clearing the limit drops the key rather than
   *  storing an undefined one. */
  function setRecentRaces(value: number | undefined) {
    patchGroups((current) =>
      current.map((g) => {
        if (g.id !== group.id) return g;
        const { recentRaces: _cleared, ...rest } = g;
        void _cleared;
        return value == null ? rest : { ...rest, recentRaces: value };
      }),
    );
  }

  function commitRecent() {
    if (recentDraft === undefined) return;
    setRecentDraft(undefined);
    const parsed = Number.parseInt(recentDraft, 10);
    // A cleared or nonsense box falls back to what was stored rather than
    // silently turning the limit off.
    if (!Number.isFinite(parsed)) return;
    const next = Math.min(999, Math.max(1, parsed));
    if (next !== group.recentRaces) setRecentRaces(next);
  }

  /** Move the page one place among the extra pages. */
  function move(direction: -1 | 1) {
    patchGroups((current) => {
      const at = current.findIndex((g) => g.id === group.id);
      const to = at + direction;
      if (at < 0 || to < 0 || to >= current.length) return current;
      const next = [...current];
      [next[at], next[to]] = [next[to], next[at]];
      return next;
    });
  }

  const chosen = group.fleetMode === 'chosen';
  // A grid chooses between race tables, so it needs a page that has them:
  // full detail, not sectioned by an axis, and not a series publishing race
  // results alone.
  const gridAvailable =
    group.sectionAxisId == null && !detailOverridden && group.detail === 'full';
  const sortedFleets = [...fleets].sort((a, b) => a.displayOrder - b.displayOrder);
  const label = group.name.trim() || 'extra page';

  return (
    <div className="ml-6 border rounded-md p-3 space-y-3" data-testid="combined-page-row">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={nameDraft ?? group.name}
          maxLength={PUBLISHING_GROUP_NAME_MAX_LENGTH}
          placeholder="Page name, e.g. Overall"
          aria-label="Combined page name"
          className={`h-8 flex-1 basis-40 text-base sm:text-sm${nameError ? ' border-destructive' : ''}`}
          onChange={(e) => {
            setNameDraft(e.target.value);
            setNameError('');
          }}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitName();
            }
          }}
        />
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-xs"
            disabled={index <= 0}
            onClick={() => move(-1)}
            aria-label={`Move ${label} up`}
          >
            ↑
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-xs"
            disabled={index < 0 || index >= groups.length - 1}
            onClick={() => move(1)}
            aria-label={`Move ${label} down`}
          >
            ↓
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 px-1.5 text-destructive/70 hover:text-destructive"
            onClick={() => {
              patchGroups((current) => current.filter((g) => g.id !== group.id));
              onClose();
            }}
            title="Remove this extra page"
            aria-label={`Remove ${group.name.trim() || 'combined page'}`}
          >
            ×
          </Button>
        </div>
      </div>
      {nameError && <p className="text-xs text-destructive">{nameError}</p>}

      {axes.length > 0 && (
        <div className="space-y-1.5" data-testid="page-sections">
          <div
            role="group"
            aria-label="Sections on this page"
            className="inline-flex rounded-md bg-muted p-0.5 text-xs"
          >
            {[
              { id: null, label: 'One per fleet' },
              ...axes.map((axis) => ({
                id: axis.id,
                label: `One per ${subdivisionAxisLabel(axis)}`,
              })),
            ].map((option) => {
              const active = (group.sectionAxisId ?? null) === option.id;
              return (
                <button
                  key={option.id ?? 'fleets'}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    if (!active) {
                      patchGroup({
                        sectionAxisId: option.id ?? undefined,
                      });
                    }
                  }}
                  className={`rounded px-2.5 py-1 font-medium transition-colors ${
                    active
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          {group.sectionAxisId != null &&
            (() => {
              const { values, missing } = axisValuesFor(group, group.sectionAxisId);
              return (
                <p className="text-xs text-muted-foreground">
                  {values.length > 0
                    ? `A table each for ${values.join(', ')}, ranked 1..n within the ${axisLabelFor(group.sectionAxisId)}.`
                    : `No competitor has a ${axisLabelFor(group.sectionAxisId)} yet, so this page publishes nothing.`}
                  {missing > 0 && (
                    <>
                      {' '}
                      <span className="text-destructive">
                        {missing} competitor{missing === 1 ? '' : 's'} without a{' '}
                        {axisLabelFor(group.sectionAxisId)} appear on no table.
                      </span>
                    </>
                  )}
                </p>
              );
            })()}
        </div>
      )}

      {multiFleet && (
      <div className="space-y-1.5">
        <div
          role="group"
          aria-label="Fleets on this page"
          className="inline-flex rounded-md bg-muted p-0.5 text-xs"
        >
          {(
            [
              ['all', 'All fleets'],
              ['chosen', 'Choose fleets'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={group.fleetMode === value}
              onClick={() => {
                if (group.fleetMode !== value) patchGroup({ fleetMode: value });
              }}
              className={`rounded px-2.5 py-1 font-medium transition-colors ${
                group.fleetMode === value
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {chosen && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 pl-0.5">
            {sortedFleets.map((f) => (
              <label key={f.id} className="flex items-center gap-1.5 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={group.fleetIds.includes(f.id)}
                  onChange={() => toggleMember(f.id)}
                  className="h-4 w-4"
                />
                {f.name}
              </label>
            ))}
          </div>
        )}
        {chosen && group.fleetIds.length === 0 && (
          <p className="text-xs text-destructive">Choose at least one fleet.</p>
        )}
      </div>
      )}

      {group.sectionAxisId != null ? (
        <p className="text-xs text-muted-foreground">
          Standings only: the sections share one set of races, so the
          race tables stay on the fleet&rsquo;s own page.
        </p>
      ) : (
      <div className="space-y-1">
        <div
          className={`flex flex-wrap gap-x-5 gap-y-1${detailOverridden ? ' opacity-50' : ''}`}
          role="radiogroup"
          aria-label="Detail level"
        >
          {(
            [
              ['standings', 'Standings only'],
              ['full', 'Full per-race detail'],
            ] as const
          ).map(([value, label]) => (
            <label
              key={value}
              className={`flex items-center gap-1.5 text-sm ${detailOverridden ? 'cursor-default' : 'cursor-pointer'}`}
            >
              <input
                type="radio"
                name={`detail-${group.id}`}
                checked={group.detail === value}
                disabled={detailOverridden}
                onChange={() => patchGroup({ detail: value })}
                className="h-4 w-4"
              />
              {label}
            </label>
          ))}
        </div>
        {detailOverridden && (
          <p className="text-xs text-muted-foreground">
            This series publishes race results only, so this page
            carries its fleets&rsquo; race tables.
          </p>
        )}
        {/* Greyed rather than hidden when the page has no race
            tables: the option reads as unavailable here, not as
            something the editor is missing. */}
        <div className={`pt-1${gridAvailable ? '' : ' opacity-50'}`}>
          <label
            className={`flex items-center gap-1.5 text-sm ${gridAvailable ? 'cursor-pointer' : 'cursor-default'}`}
          >
            <input
              type="checkbox"
              checked={gridAvailable && group.raceGrid === true}
              disabled={!gridAvailable}
              onChange={(e) =>
                patchGroup({ raceGrid: e.target.checked ? true : undefined })
              }
              className="h-4 w-4"
            />
            Show a race grid
          </label>
          {!gridAvailable && (
            <p className="text-xs text-muted-foreground pl-6">
              Needs the race tables — this page has none.
            </p>
          )}
        </div>
        {group.detail === 'full' && !detailOverridden && (
          <div className="space-y-1 pt-1">
            <div className="flex items-center gap-1.5 text-sm">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={group.recentRaces != null}
                  onChange={(e) => setRecentRaces(e.target.checked ? 6 : undefined)}
                  className="h-4 w-4"
                />
                Show only the last
              </label>
              <Input
                type="number"
                min={1}
                max={999}
                value={recentDraft ?? String(group.recentRaces ?? 6)}
                disabled={group.recentRaces == null}
                aria-label="Races of detail to publish"
                className="h-7 w-16 text-sm"
                onChange={(e) => setRecentDraft(e.target.value)}
                onBlur={() => commitRecent()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitRecent();
                  }
                }}
              />
              <span>races&rsquo; results</span>
            </div>
            <p className="text-xs text-muted-foreground">
              For a page embedded in a fixed-height frame, where a
              long series runs past the space. The standings still
              cover the whole series.
            </p>
          </div>
        )}
      </div>
      )}

      <Button variant="outline" size="sm" onClick={onClose}>
        Done
      </Button>
    </div>
  );
}
