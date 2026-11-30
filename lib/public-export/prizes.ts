/**
 * The prize list (#240) in and out of the public export. Prizes carry no id
 * in the export: a fleet clause names its fleet, and a `not-awarded` clause
 * names the prize it waits on by position in the list.
 */
import type { Prize } from '../types';
import type { ExportPrize, ExportPrizeClause } from '../public-export';
import { withoutPrizes } from '../prizes';
import type { ExportRefs } from './context';

/** Fleet clauses go out by fleet name; a prize whose fleet can't resolve is
 *  dropped whole rather than silently widened, and so is one whose
 *  `not-awarded` condition names a dropped prize. The survivors' positions
 *  are what those conditions point at. */
export function exportPrizes(prizes: Prize[] | undefined, refs: ExportRefs): ExportPrize[] {
  const unresolved = new Set(
    (prizes ?? [])
      .filter((p) => p.clauses.some((c) => c.kind === 'fleet' && !refs.fleetNameById.has(c.fleetId)))
      .map((p) => p.id),
  );
  const kept = withoutPrizes(prizes ?? [], unresolved);
  const position = new Map(kept.map((p, i) => [p.id, i]));
  return kept.map((p): ExportPrize => ({
    name: p.name,
    recipientCount: p.recipientCount,
    clauses: p.clauses.map((c): ExportPrizeClause => {
      if (c.kind === 'fleet') return { kind: 'fleet', fleetName: refs.fleetNameById.get(c.fleetId)! };
      if (c.kind !== 'not-awarded') return c;
      return {
        kind: 'not-awarded',
        ...(c.prizeId != null ? { prize: position.get(c.prizeId)! } : {}),
        ...(c.places != null ? { places: c.places } : {}),
      };
    }),
  }));
}

/** Prizes back from an export: fleet clauses come back over the name
 *  bridge, with fresh prize ids, and a `not-awarded` clause's position
 *  becomes the id minted for the prize there. A prize whose fleet name is
 *  unknown is dropped whole, and so is one naming a dropped prize or a
 *  position the list doesn't have. */
export function importPrizes(
  exported: ExportPrize[],
  fleetIdByName: Map<string, string>,
  newId: () => string,
): Prize[] {
  const ids = exported.map(() => newId());
  const dropped = new Set<string>();
  const prizes = exported.map((p, i): Prize => {
    const clauses: Prize['clauses'] = [];
    for (const c of p.clauses) {
      if (c.kind === 'fleet') {
        const fleetId = fleetIdByName.get(c.fleetName);
        if (fleetId == null) dropped.add(ids[i]);
        else clauses.push({ kind: 'fleet', fleetId });
      } else if (c.kind === 'not-awarded') {
        clauses.push({
          kind: 'not-awarded',
          // An out-of-range position names a prize the list doesn't have,
          // which `withoutPrizes` treats as gone.
          ...(c.prize != null ? { prizeId: ids[c.prize] ?? `missing-${c.prize}` } : {}),
          ...(c.places != null ? { places: c.places } : {}),
        });
      } else {
        clauses.push(c);
      }
    }
    return { id: ids[i], name: p.name, recipientCount: p.recipientCount, clauses };
  });
  return withoutPrizes(prizes, dropped);
}
