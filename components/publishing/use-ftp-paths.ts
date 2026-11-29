'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useUpdateSeriesPublishPrefs } from '@/hooks/use-series';
import { useFtpServers } from '@/hooks/use-ftp-servers';
import { resolveFtpServerId } from '@/lib/ftp-publish';
import type { PublishPage } from '@/lib/publish-pages';
import type { Series } from '@/lib/types';

/** A page's stored path, as the series holds it: under the page's key, the
 *  bare fleet id older settings used, or — for the lone default page — the
 *  single path a series carried before pages had their own. */
export function storedFtpPath(page: PublishPage, series: Series): string {
  const stored = series.ftpPaths ?? {};
  return (
    stored[page.key] ??
    (page.fleetId ? stored[page.fleetId] : undefined) ??
    (page.isDefault ? series.ftpPath : undefined) ??
    ''
  );
}

/**
 * Where on a club's own web server each page goes when it is published: the
 * server, and a path per page. Configuration only — publishing a page uploads
 * it, server-side, to its path; a page with no path stays off the club's
 * site.
 *
 * Everything saves as it changes, through the publish-prefs write: where
 * results go is not an edit to the series. Paths save when their field loses
 * focus, and when the page using them goes away.
 */
export function useFtpPaths(series: Series, pages: PublishPage[], enabled: boolean) {
  const { mutate: mutatePrefs } = useUpdateSeriesPublishPrefs();
  const { data: servers } = useFtpServers({ enabled });
  const [serverId, setServerId] = useState('');
  const [paths, setPaths] = useState<Record<string, string>>(() =>
    Object.fromEntries(pages.map((p) => [p.key, storedFtpPath(p, series)])),
  );
  // Paths typed but not yet written, and every path typed since this opened.
  // Each write carries all of the latter: one write can go out before the
  // series has caught up with the last, so a write of only the newest path
  // would put the path before it back to what the series still held.
  const dirty = useRef(new Set<string>());
  const typedHere = useRef(new Set<string>());

  /* eslint-disable react-hooks/set-state-in-effect */
  // Open on the server the series remembers, once the server list resolves.
  useEffect(() => {
    if (!servers) return;
    setServerId(resolveFtpServerId(servers, series));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [servers]);

  // The page list can grow while it is open — the sub-series and split-fleet
  // state arrive, an extra page is added: seed the newcomers without
  // touching anything typed.
  useEffect(() => {
    setPaths((prev) => {
      const missing = pages.filter((p) => !(p.key in prev));
      if (missing.length === 0) return prev;
      return { ...prev, ...Object.fromEntries(missing.map((p) => [p.key, storedFtpPath(p, series)])) };
    });
  }, [pages, series]);
  /* eslint-enable react-hooks/set-state-in-effect */

  /** Write the typed paths. Built over what the series holds, so paths for
   *  pages this list doesn't show (a block series' other shape, a fleet
   *  since removed) survive; a page's bare-fleet-id entry gives way to its
   *  key. A cleared path is stored empty rather than dropped, so it doesn't
   *  fall back to an older setting. */
  const latest = useRef({ series, paths, pages });
  useEffect(() => {
    latest.current = { series, paths, pages };
  });
  const flush = useCallback(() => {
    if (dirty.current.size === 0) return;
    const { series: s, paths: typed, pages: shown } = latest.current;
    const next = { ...(s.ftpPaths ?? {}) };
    for (const page of shown) {
      if (!typedHere.current.has(page.key)) continue;
      if (page.fleetId) delete next[page.fleetId];
      next[page.key] = (typed[page.key] ?? '').trim();
    }
    dirty.current.clear();
    mutatePrefs({ id: s.id, prefs: { ftpPaths: next } });
  }, [mutatePrefs]);
  useEffect(() => flush, [flush]);

  /** Picking a server remembers it there and then; the host rides along as
   *  the fallback for a series carried into another workspace. */
  function pickServer(id: string) {
    setServerId(id);
    const server = servers?.find((s) => s.id === id);
    if (!server) return;
    mutatePrefs({ id: series.id, prefs: { ftpServerId: server.id, ftpHost: server.host } });
  }

  function setPath(key: string, value: string) {
    dirty.current.add(key);
    typedHere.current.add(key);
    setPaths((prev) => ({ ...prev, [key]: value }));
  }

  return { servers, serverId, pickServer, paths, setPath, flush };
}
