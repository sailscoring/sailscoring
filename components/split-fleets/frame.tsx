'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import {
  SettingMarkProvider,
  useSailingInstructionsOpen,
} from '@/components/split-fleet-stage-settings';

// ─── Shared bits ────────────────────────────────────────────────────────────

/** The page's content, making room for the sailing-instructions drawer on a
 *  screen wide enough to show both, so the drawer never covers the standings
 *  it is read beside. */
function DrawerAware({ children }: { children: React.ReactNode }) {
  const open = useSailingInstructionsOpen();
  return <div className={`space-y-6${open ? ' xl:pr-[27rem]' : ''}`}>{children}</div>;
}

/** The tab's frame: which sentences the settings mark, the drawer they are
 *  marked in, and the room it takes. */
export function SplitFleetsFrame({ children }: { children: React.ReactNode }) {
  return (
    <SettingMarkProvider>
      <DrawerAware>{children}</DrawerAware>
    </SettingMarkProvider>
  );
}
