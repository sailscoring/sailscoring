'use client';

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { useFeatures } from '@/components/features-provider';
import { settleSeriesSaves } from '@/hooks/use-series';
import * as repos from '@/lib/api-repository';
import { loadCourseBackground } from '@/lib/course-cards';
import type { ExportRepos } from '@/lib/public-export';
import { buildFleetHtmlFiles } from '@/lib/results-export';
import type { Series } from '@/lib/types';

/** The page being shown, and what it is built from in place of what the
 *  series has saved. */
export interface PreviewDraft {
  page: { fleetName: string; isDefault?: boolean };
  changes: Pick<Partial<Series>, 'publishingGroups' | 'publishIndividualFleetPages' | 'pageNotes'>;
}

/** How long the choices rest before the page is built again. */
const REBUILD_AFTER_MS = 300;

/**
 * The page as it will be published, redrawn as the choices above it change.
 * Built in the browser by the code that publishing runs, over the saved
 * series with the draft laid on top: nothing is saved or uploaded. The
 * series is read once, however often the page is redrawn.
 */
export function PagePreview({ seriesId, draft, prompt }: {
  seriesId: string;
  /** Null while there is nothing to show; `prompt` then says what would. */
  draft: PreviewDraft | null;
  prompt: string;
}) {
  const { has } = useFeatures();
  const queryClient = useQueryClient();
  const [loaded] = useState(() => readOnce(repos, seriesId));
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const includePrizes = has('prizes');
  const includeEntryList = has('entry-list');
  const includeSchedule = has('schedule-page');
  const includeTrackData = has('racesense-import');
  const includePageNotes = has('page-notes');

  const key = draft ? JSON.stringify(draft) : null;
  useEffect(() => {
    if (key === null) return;
    const { page, changes } = JSON.parse(key) as PreviewDraft;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        // A note or setting still being saved lands before the first read.
        await settleSeriesSaves(queryClient).catch(() => {});
        const build = await buildFleetHtmlFiles(loaded(changes), seriesId, undefined, {
          includePrizes,
          includeEntryList,
          includeSchedule,
          includeTrackData,
          includePageNotes,
          loadCourseBackground,
        });
        if (cancelled) return;
        const file =
          build?.files.find((f) => (page.isDefault ? f.isDefault : f.fleetName === page.fleetName)) ?? null;
        setHtml(file?.html ?? '');
        setFailed(false);
      } catch {
        if (!cancelled) setFailed(true);
      }
    }, REBUILD_AFTER_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    key, loaded, queryClient, seriesId,
    includePrizes, includeEntryList, includeSchedule, includeTrackData, includePageNotes,
  ]);

  const message = !draft
    ? prompt
    : failed
      ? 'Couldn’t show the page.'
      : html === null
        ? 'Loading…'
        : html === ''
          ? 'Nothing on this page yet.'
          : null;
  return (
    <div
      className="relative h-full min-h-0 overflow-hidden rounded-md border bg-white"
      role="group"
      aria-label="Preview"
      data-testid="page-preview"
    >
      {message ? (
        <p className="flex h-full items-center justify-center p-4 text-sm text-neutral-500">{message}</p>
      ) : (
        <PreviewFrame html={html!} />
      )}
    </div>
  );
}

/**
 * The page in a frame. A new version loads behind the one on show and takes
 * its place, at the same scroll position, once it is ready, so a redraw
 * doesn't flash or lose the reader's place. A blob URL rather than `srcdoc`,
 * so the page's own `#r1` links resolve within it.
 */
function PreviewFrame({ html }: { html: string }) {
  const [shown, setShown] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const shownRef = useRef<HTMLIFrameElement>(null);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    setNext(URL.createObjectURL(new Blob([html], { type: 'text/html' })));
  }, [html]);
  /* eslint-enable react-hooks/set-state-in-effect */
  // Each URL is let go of once its frame is.
  const made = useRef(new Set<string>());
  useEffect(() => {
    if (next) made.current.add(next);
    for (const url of made.current) {
      if (url === next || url === shown) continue;
      URL.revokeObjectURL(url);
      made.current.delete(url);
    }
  }, [next, shown]);
  useEffect(() => {
    const urls = made.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const urls = [...new Set([shown, next])].filter((url) => url !== null);
  return urls.map((url) => (
    <iframe
      key={url}
      ref={url === shown ? shownRef : undefined}
      title={url === shown ? 'Page preview' : 'Page preview, loading'}
      src={url}
      aria-hidden={url === shown ? undefined : true}
      tabIndex={url === shown ? undefined : -1}
      className={`absolute inset-0 h-full w-full ${url === shown ? '' : 'invisible'}`}
      onLoad={(e) => {
        if (url !== next || url === shown) return;
        const top = shownRef.current?.contentWindow?.scrollY ?? 0;
        e.currentTarget.contentWindow?.scrollTo(0, top);
        setShown(url);
      }}
    />
  ));
}

/** The repositories a build reads from, each read made at most once, with a
 *  draft's changes laid over the series. */
function readOnce(from: ExportRepos, seriesId: string): (changes: Partial<Series>) => ExportRepos {
  const once = <T,>(read: () => Promise<T>) => {
    let result: Promise<T> | null = null;
    return () =>
      (result ??= read().catch((e: unknown) => {
        // A failed read is tried again by the next build.
        result = null;
        throw e;
      }));
  };
  const listing = <R extends { listBySeries(id: string): Promise<unknown> }>(repo: R): R =>
    ({ listBySeries: once(() => repo.listBySeries(seriesId)) }) as unknown as R;
  const series = once(() => from.seriesRepo.get(seriesId));
  const reads: Omit<ExportRepos, 'seriesRepo'> = {
    competitorRepo: listing(from.competitorRepo),
    raceRepo: listing(from.raceRepo),
    fleetRepo: listing(from.fleetRepo),
    subSeriesRepo: listing(from.subSeriesRepo),
    finishRepo: listing(from.finishRepo),
    raceStartRepo: listing(from.raceStartRepo),
    raceRatingOverrideRepo: listing(from.raceRatingOverrideRepo),
    ...(from.logoRepo ? { logoRepo: from.logoRepo } : {}),
    ...(from.splitFleets ? { splitFleets: from.splitFleets } : {}),
  };
  return (changes) => ({
    ...reads,
    seriesRepo: {
      get: async () => {
        const saved = await series();
        return saved ? { ...saved, ...changes } : saved;
      },
    } as unknown as ExportRepos['seriesRepo'],
  });
}
