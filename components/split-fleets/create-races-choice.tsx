'use client';

// One piece of the Split Fleets page (app/series/[id]/split-fleets/page.tsx).
// Every stage word comes from `words(config)`, never typed in — see the note
// at the top of the page; tests/split-fleets-vocabulary.test.ts checks this
// file too.

/** A ceremony's offer to schedule its stage races as well as deal its fleets.
 *  Off by default: a race that exists before it is sailed stands in the
 *  standings as a DNC against every boat, and advancing the round is what a
 *  scorer came to do — the schedule is a separate decision. */
export function CreateRacesChoice({
  labels,
  checked,
  onChange,
}: {
  labels: string[];
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  if (labels.length === 0) return null;
  const list =
    labels.length === 1
      ? labels[0]
      : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5"
      />
      <span>
        Also create {list} now. A race with no finishers scores every boat DNC
        until it is sailed, so unless you are laying the day out in advance,
        leave this off and add each race from the round as it is sailed.
      </span>
    </label>
  );
}
