'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CancelledError, useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';

import { getPageStates, getPublication } from '@/lib/api-repository';
import {
  AWAY_MS,
  latestAnswer,
  nextCheckAt,
  publishLineState,
  type PublishLineState,
} from '@/lib/publish-line';
import type { PageStates, PublicationStatus, Series } from '@/lib/types';

import { queryKeys } from './query-keys';
import { useSeries } from './use-series';

/** Run `fn` at a time, or now if it has passed. Returns how to call it off. */
function runAt(at: number, fn: () => void): () => void {
  const timer = setTimeout(fn, Math.max(0, at - Date.now()));
  return () => clearTimeout(timer);
}

/**
 * What the line beside Publish… says, asking the server when it has to. Null
 * for a series that isn't published, or until that is known.
 *
 * It reads the same publication status and page states as the Publish dialog
 * and the Publishing tab, so a publish there shows here at once. It asks for
 * the page states itself only once the scorer has stopped saving edits
 * (`nextCheckAt`), and never on a timer alone: the database is awake then
 * anyway.
 */
export function usePublishLine(
  series: Series,
): { state: PublishLineState; publishedAt: number; now: Date } | null {
  const qc = useQueryClient();
  const seriesId = series.id;
  const statusKey = queryKeys.published.status(seriesId);
  const statesKey = queryKeys.published.pageStates(seriesId);

  // Both are only read here. The header asks for the status, and `check`
  // below, the dialog and the tab for the states.
  const status = useQuery<PublicationStatus>({
    queryKey: statusKey,
    queryFn: () => getPublication(seriesId),
    enabled: false,
  });
  const states = useQuery<PageStates>({
    queryKey: statesKey,
    queryFn: () => getPageStates(seriesId),
    enabled: false,
  });

  // Every save marks the series to be read again, and until it has been its
  // version here is the one before the save.
  const { isStale: versionBehind } = useSeries(seriesId, { staleTime: Infinity });
  const saving = useIsMutating() > 0 || versionBehind;

  const published = status.data?.published ?? null;
  const publishedAt = published?.publishedAt ?? null;
  const version = Math.max(series.version ?? 1, status.data?.seriesVersion ?? 0);
  const answer = status.data
    ? latestAnswer(
        { data: status.data, at: status.dataUpdatedAt },
        states.data ? { data: states.data, at: states.dataUpdatedAt } : null,
      )
    : null;
  const answerVersion = answer?.version ?? null;
  const answerResult = answer?.result ?? null;

  const [failed, setFailed] = useState(false);
  const [gaveUpOn, setGaveUpOn] = useState<number | null>(null);

  const askedAt = useRef<number | null>(null);
  const check = useCallback(
    async (asking: number) => {
      askedAt.current = Date.now();
      try {
        const found = await qc.fetchQuery({
          queryKey: statesKey,
          queryFn: () => getPageStates(seriesId),
          staleTime: 0,
          retry: false,
        });
        setFailed(false);
        setGaveUpOn(null);
        // Somebody else has published, or unpublished, since the status was
        // read.
        const known = qc.getQueryData<PublicationStatus>(statusKey)?.published?.publishedAt ?? null;
        if (found.publishedAt !== known) void qc.invalidateQueries({ queryKey: statusKey });
      } catch (e) {
        // Cancelled by a publish, which asks again itself.
        if (e instanceof CancelledError) return;
        setFailed(true);
        setGaveUpOn(asking);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qc, seriesId],
  );

  const savedAt = useRef(0);
  useEffect(() => {
    savedAt.current = Date.now();
  }, [version, saving]);
  useEffect(() => {
    if (publishedAt === null || states.isFetching) return;
    const at = nextCheckAt({
      version,
      answer: answerVersion === null || answerResult === null ? null : { version: answerVersion, result: answerResult },
      saving,
      failed,
      savedAt: savedAt.current,
      askedAt: askedAt.current,
      gaveUpOn,
    });
    if (at === null) return;
    return runAt(at, () => void check(version));
  }, [publishedAt, states.isFetching, version, answerVersion, answerResult, saving, failed, gaveUpOn, check]);

  // Coming back after a while, ask what other people have done: one small
  // request, which carries the series' version and any answer already worked
  // out. A check that failed is tried again, as it is once back online.
  const isPublished = publishedAt !== null;
  useEffect(() => {
    if (!isPublished) return;
    let leftAt: number | null = null;
    const tryAgain = () => setGaveUpOn(null);
    const leave = () => {
      leftAt ??= Date.now();
    };
    const back = () => {
      if (document.visibilityState !== 'visible') return;
      const away = leftAt === null ? 0 : Date.now() - leftAt;
      leftAt = null;
      if (away < AWAY_MS) return;
      tryAgain();
      void qc.invalidateQueries({ queryKey: statusKey });
    };
    const visibility = () => (document.visibilityState === 'visible' ? back() : leave());
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', leave);
    window.addEventListener('focus', back);
    window.addEventListener('online', tryAgain);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('blur', leave);
      window.removeEventListener('focus', back);
      window.removeEventListener('online', tryAgain);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qc, seriesId, isPublished]);

  // The line gives a time alone only on the day it is about.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    return runAt(midnight.getTime(), () => setNow(new Date()));
  }, [now]);

  if (publishedAt === null) return null;
  return { state: publishLineState({ version, answer, saving, failed }), publishedAt, now };
}
