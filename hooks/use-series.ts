'use client';

import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseQueryOptions,
} from '@tanstack/react-query';

import {
  seriesRepo,
  archiveSeries,
  createFollowOnSeries,
  deleteSeriesCascade,
  listSeriesNames,
  locateSeries,
  setSeriesCategory,
  setSeriesNotes,
  setSeriesPublishPrefs,
  setSeriesResultsStatus,
} from '@/lib/api-repository';
import type { SeriesLocation } from '@/lib/api-handlers/series';
import type { SeriesNotes, SeriesPublishPrefs } from '@/lib/repository';
import { ConflictApiError } from '@/lib/api-client';
import type { Series } from '@/lib/types';

import { queryKeys } from './query-keys';
import { keepNewerVersionedRow, keepNewerVersionedRows } from './query-version-guard';
import { useVersionedSave } from './use-versioned-save';
import { workspaceListOptions } from './workspace-list-options';

/**
 * How many times to re-read and resend after a version conflict.
 *
 * One is not enough. A single interaction can dispatch several child writes
 * alongside the series save — resolving an unknown sail number to a competitor
 * saves the competitor, switches on the alternative-numbers field, and saves
 * the finish, all at once — and each of those touches the series row. Two
 * touches landing around one retry exhaust it, and the series write is lost.
 * Four attempts cover any interaction the app actually dispatches, while still
 * giving up rather than looping on a conflict that isn't going to clear.
 */
const SERIES_SAVE_ATTEMPTS = 4;

/**
 * Save a series row, retrying a version conflict with a re-read row.
 *
 * Every child write (competitor, fleet, race, finish, …) bumps the series
 * row's version server-side, so the series version is a noisy token: a 409
 * here usually means "a child write landed since the cache was read", not
 * "a collaborator changed the settings". Re-read the live row for its fresh
 * version and resend; `rebuild` reapplies the caller's intent on top of the
 * fresh row (a patch merges onto it, a whole-row save just resends).
 */
async function saveSeriesRetryingWith(
  repo: Pick<typeof seriesRepo, 'get' | 'save'>,
  id: string,
  payload: Series,
  expectedVersion: number | undefined,
  rebuild: (fresh: Series) => Series,
): Promise<Series> {
  let attempt = 0;
  let next = payload;
  let version = expectedVersion;
  for (;;) {
    try {
      return await repo.save(next, { expectedVersion: version });
    } catch (err) {
      attempt += 1;
      if (!(err instanceof ConflictApiError) || attempt >= SERIES_SAVE_ATTEMPTS) throw err;
      const fresh = await repo.get(id);
      if (!fresh) throw err;
      next = rebuild(fresh);
      version = fresh.version;
    }
  }
}

export function useSeriesList(
  options?: Omit<UseQueryOptions<Series[]>, 'queryKey' | 'queryFn'>,
) {
  return useQuery<Series[]>({
    queryKey: queryKeys.series.list(),
    queryFn: () => seriesRepo.list(),
    structuralSharing: keepNewerVersionedRows,
    ...workspaceListOptions,
    ...options,
  });
}

export function useSeries(
  id: string,
  options?: Omit<UseQueryOptions<Series | null>, 'queryKey' | 'queryFn'>,
) {
  return useQuery<Series | null>({
    queryKey: queryKeys.series.detail(id),
    queryFn: async () => (await seriesRepo.get(id)) ?? null,
    // A stale refetch resolving after a save's onSuccess must not overwrite
    // the fresh row — settings cards mirror this row into local state and
    // would visibly revert.
    structuralSharing: keepNewerVersionedRow,
    ...options,
  });
}

/**
 * Which of the caller's workspaces holds a series id, `null` when none of
 * them do. The recovery lookup behind the "series is in another workspace"
 * notice, so it is only worth querying after the workspace-scoped detail
 * GET has come back empty.
 */
export function useSeriesLocation(id: string, opts: { enabled?: boolean } = {}) {
  return useQuery<SeriesLocation | null>({
    queryKey: queryKeys.series.location(id),
    queryFn: () => locateSeries(id),
    // Callers that only need the lookup after a write has already failed —
    // the copy dialog — hold it off until then rather than asking on mount.
    enabled: opts.enabled ?? true,
  });
}

/**
 * Mutation key shared by the series-row writers (`useSaveSeries`,
 * `useUpdateSeries`). UI that mirrors the row into local state can watch it
 * via `useIsMutating` and hold off re-syncing while saves are pending or
 * queued — an earlier save's onSuccess lands a row that predates a later
 * edit, and re-syncing from it would visibly revert the edit.
 */
export const seriesRowMutationKey = ['series-row'] as const;

export function useSaveSeries() {
  return useVersionedSave<Series>({
    mutationKey: seriesRowMutationKey,
    listKey: (series) => queryKeys.series.detail(series.id),
    // The detail cache holds a single row, not a list.
    readCachedVersion: (qc, series) =>
      qc.getQueryData<Series | null>(queryKeys.series.detail(series.id))?.version,
    save: (series, opts) =>
      saveSeriesRetryingWith(seriesRepo, series.id, series, opts.expectedVersion, () => series),
    scopeId: 'series',
    onSaved: (qc, saved) => {
      qc.setQueryData(queryKeys.series.detail(saved.id), saved);
      qc.invalidateQueries({ queryKey: queryKeys.series.list() });
    },
  });
}

/**
 * A patch for `useUpdateSeries`: either a plain partial row, or a function
 * deriving one from the row being patched. Use the functional form whenever
 * the new value is computed from the old one (list toggles, map merges) —
 * a plain object computed at click time can bake in a stale prop and revert
 * a save that was still in flight when the prop was read. The function runs
 * inside the serialized mutation, against the freshest row, and is re-run on
 * the 409 retry path against the re-read row.
 */
export type SeriesPatch = Partial<Series> | ((current: Series) => Partial<Series>);

/**
 * Mutation options for `useUpdateSeries`, extracted so tests can exercise
 * the real config (cache read, patch resolution, retry rebuild, scope)
 * against a fake repository instead of mirroring it.
 */
export function updateSeriesMutationOptions(
  qc: QueryClient,
  repo: Pick<typeof seriesRepo, 'get' | 'save'> = seriesRepo,
) {
  return {
    mutationKey: seriesRowMutationKey,
    mutationFn: async ({ id, patch }: { id: string; patch: SeriesPatch }) => {
      // A detail refetch already in flight predates this save; abort it so
      // its response can't land after onSuccess and overwrite the fresh row.
      // (The version guard on the detail query is the backstop for responses
      // past the point of cancellation.)
      await qc.cancelQueries({ queryKey: queryKeys.series.detail(id) });
      const cached = qc.getQueryData<Series | null>(queryKeys.series.detail(id));
      const current = cached ?? (await repo.get(id)) ?? null;
      if (!current) throw new Error(`series ${id} not found`);
      const resolve = (base: Series) => (typeof patch === 'function' ? patch(base) : patch);
      const rebuild = (fresh: Series) => ({ ...fresh, ...resolve(fresh) });
      return saveSeriesRetryingWith(repo, id, rebuild(current), current.version, rebuild);
    },
    onSuccess: (saved: Series) => {
      qc.setQueryData(queryKeys.series.detail(saved.id), saved);
      qc.invalidateQueries({ queryKey: queryKeys.series.list() });
    },
    // See useSaveSeries — same scope so update/save serialize together.
    scope: { id: 'series' },
  };
}

/**
 * Partial-update wrapper. Reads the current series from the query cache
 * if present (or fetches), merges the patch, and writes the whole row.
 * Replaces direct `db.series.update(id, patch)` calls.
 */
export function useUpdateSeries() {
  const qc = useQueryClient();
  return useMutation(updateSeriesMutationOptions(qc));
}

/**
 * Write publish bookkeeping — the destination the dialog opens in, the FTP
 * server picked, where a completed upload put each page.
 *
 * Not `useUpdateSeries`: that replaces the whole row under a compare-and-swap
 * and files the write as an edit to the series, which is neither what these
 * fields are nor how the scorer would describe having opened a dialog. This
 * writes only the named fields, and doesn't touch the version the publish
 * indicators count.
 */
export function useUpdateSeriesPublishPrefs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, prefs }: { id: string; prefs: SeriesPublishPrefs }) =>
      setSeriesPublishPrefs(id, prefs),
    onSuccess: (saved) => {
      qc.setQueryData(queryKeys.series.detail(saved.id), saved);
      qc.invalidateQueries({ queryKey: queryKeys.series.list() });
    },
    // Same scope as the row saves, so a preference write can't interleave
    // with an in-flight save of the same row.
    scope: { id: 'series' },
  });
}

/**
 * Write the explanatory note carried by published pages, and nothing else.
 *
 * Not `useUpdateSeries`: a sentence typed in the publish dialog should not
 * carry the whole series row back and collide with a real edit made
 * meanwhile — and the row save refuses a finalised series, whose results a
 * scorer is still entitled to publish, and to annotate when they do. It is
 * still an edit, so the version moves with it.
 */
export function useUpdateSeriesNotes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      notes,
    }: {
      id: string;
      // Functional form for the same reason `SeriesPatch` has one: the page
      // note list is merged into, so it must be computed inside the
      // serialized mutation against the freshest row, not at click time.
      notes: SeriesNotes | ((current: Series) => SeriesNotes);
    }) => {
      if (typeof notes !== 'function') return setSeriesNotes(id, notes);
      const cached = qc.getQueryData<Series | null>(queryKeys.series.detail(id));
      const current = cached ?? (await seriesRepo.get(id)) ?? null;
      if (!current) throw new Error(`series ${id} not found`);
      return setSeriesNotes(id, notes(current));
    },
    onSuccess: (saved) => {
      qc.setQueryData(queryKeys.series.detail(saved.id), saved);
      qc.invalidateQueries({ queryKey: queryKeys.series.list() });
    },
    // Same scope as the row saves, so a note can't interleave with an
    // in-flight save of the same row.
    scope: { id: 'series' },
  });
}

/**
 * Wait for the series saves still under way — notes, settings, anything in
 * the `series` scope — and throw if one of them fails.
 *
 * For an action that reads the series back from the server, such as
 * publishing or previewing: the forms move on as soon as a save is asked for,
 * not once it has landed, so without this a note saved a moment before
 * pressing Publish could be left off the published page.
 */
export async function settleSeriesSaves(qc: QueryClient): Promise<void> {
  const cache = qc.getMutationCache();
  const saves = cache.findAll({
    predicate: (m) => m.options.scope?.id === 'series' && m.state.status === 'pending',
  });
  const settled = () => saves.every((m) => m.state.status !== 'pending');
  if (!settled()) {
    await new Promise<void>((resolve) => {
      const unsubscribe = cache.subscribe(() => {
        if (!settled()) return;
        unsubscribe();
        resolve();
      });
    });
  }
  if (saves.some((m) => m.state.status === 'error')) {
    throw new Error('A change you made to this series could not be saved. Check it, then try again.');
  }
}

export function useDeleteSeriesCascade() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteSeriesCascade(id),
    onSuccess: (_void, id) => {
      qc.removeQueries({ queryKey: queryKeys.series.detail(id) });
      qc.invalidateQueries({ queryKey: queryKeys.series.list() });
      // Delete is now a soft delete — the series moves to the Trash, so its
      // list is stale too ("Recover a deleted series").
      qc.invalidateQueries({ queryKey: queryKeys.trash.list() });
      // Children invalidations are conservative — the series is gone, so
      // every cached child collection under it is stale.
      qc.invalidateQueries({ queryKey: queryKeys.fleets.all });
      qc.invalidateQueries({ queryKey: queryKeys.competitors.all });
      qc.invalidateQueries({ queryKey: queryKeys.races.all });
      qc.invalidateQueries({ queryKey: queryKeys.finishes.all });
      qc.invalidateQueries({ queryKey: queryKeys.raceStarts.all });
    },
  });
}

/** Archive / unarchive a series — the read-only toggle (#154). */
export function useArchiveSeries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) =>
      archiveSeries(id, archived),
    onSuccess: (saved) => {
      qc.setQueryData(queryKeys.series.detail(saved.id), saved);
      qc.invalidateQueries({ queryKey: queryKeys.series.list() });
    },
    scope: { id: 'series' },
  });
}

/** Mark results final / reopen as provisional — the results lifecycle toggle. */
export function useSetResultsStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'provisional' | 'final' }) =>
      setSeriesResultsStatus(id, status),
    onSuccess: (saved) => {
      qc.setQueryData(queryKeys.series.detail(saved.id), saved);
      qc.invalidateQueries({ queryKey: queryKeys.series.list() });
    },
    scope: { id: 'series' },
  });
}

/** Roll a series into a follow-on: same structure and competitors, no
 *  races, progressive starting handicaps seeded from the source. */
export function useCreateFollowOnSeries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      sourceSeriesId,
      name,
      startDate,
    }: {
      sourceSeriesId: string;
      name?: string;
      startDate?: string;
    }) => createFollowOnSeries(sourceSeriesId, { name, startDate }),
    // Refetched rather than only marked stale, and waited for: from inside a
    // series the home list is unmounted, and it would otherwise be painted
    // without the new series on the scorer's next visit.
    onSuccess: () =>
      qc.refetchQueries({ queryKey: queryKeys.series.list(), type: 'all' }),
    scope: { id: 'series' },
    // The dialog stays open on a failure and puts the message in it.
    meta: { errorShownToUser: true },
  });
}

/** Move a series between categories (`null` = Uncategorized, #154). */
export function useSetSeriesCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, categoryId }: { id: string; categoryId: string | null }) =>
      setSeriesCategory(id, categoryId),
    onSuccess: (saved) => {
      qc.setQueryData(queryKeys.series.detail(saved.id), saved);
      qc.invalidateQueries({ queryKey: queryKeys.series.list() });
    },
    scope: { id: 'series' },
  });
}

/**
 * Drag-reorder the active series list. `orderedIds` is the full active
 * set in its new order. Optimistic: the cached list is reordered immediately so
 * the row settles into place without a flash back to the old order, then the
 * server response is refetched on settle.
 */
export function useReorderSeries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orderedIds: string[]) => seriesRepo.reorder(orderedIds),
    onMutate: async (orderedIds: string[]) => {
      await qc.cancelQueries({ queryKey: queryKeys.series.list() });
      const prev = qc.getQueryData<Series[]>(queryKeys.series.list());
      if (prev) {
        const rank = new Map(orderedIds.map((id, i) => [id, i]));
        const reordered = orderedIds
          .map((id) => prev.find((s) => s.id === id))
          .filter((s): s is Series => s !== undefined)
          .map((s, i) => ({ ...s, displayOrder: i }));
        // Series not in the reordered set (archived) keep their relative order.
        const rest = prev.filter((s) => !rank.has(s.id));
        qc.setQueryData(queryKeys.series.list(), [...reordered, ...rest]);
      }
      return { prev };
    },
    onError: (_e, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(queryKeys.series.list(), ctx.prev);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: queryKeys.series.list() });
    },
    scope: { id: 'series' },
  });
}

export function useListSeriesNames() {
  return (opts: { excludeId?: string } = {}) => listSeriesNames(opts);
}
