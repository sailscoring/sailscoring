'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';

// ─── Phase section shell ────────────────────────────────────────────────────

export function StageSection({
  title,
  status,
  defaultOpen,
  children,
}: {
  title: string;
  status: string;
  defaultOpen: boolean;
  children: React.ReactNode;
}) {
  // `defaultOpen` tracks which phase is active, so the section follows it
  // (the Final section auto-expands right after the split commits) until the
  // scorer explicitly toggles, which takes over from then on.
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? defaultOpen;
  return (
    <section className="bg-card border rounded-lg">
      <button
        type="button"
        className="flex w-full items-center justify-between px-5 py-3 text-left"
        aria-expanded={open}
        onClick={() => setUserOpen(!open)}
      >
        <span className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide">
          <ChevronRight className={`h-4 w-4 transition-transform ${open ? 'rotate-90' : ''}`} />
          {title}
        </span>
        <span className="text-xs text-muted-foreground">{status}</span>
      </button>
      {open && <div className="border-t px-5 py-4 space-y-4">{children}</div>}
    </section>
  );
}
