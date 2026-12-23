'use client';

import { useCallback, useSyncExternalStore } from 'react';

/** Whether a CSS media query matches, followed as it changes. False while
 *  rendering on the server. For what a narrow screen shouldn't do at all;
 *  what it should only lay out differently belongs in CSS. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
