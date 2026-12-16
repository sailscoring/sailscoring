/**
 * Competitor keys for archives that name boats, not people (ADR-010): the
 * printouts DBSC publishes for its Turkey Shoot, from YR3 and from a
 * spreadsheet. Each competitor is a boat, keyed by its sail number within
 * the series.
 */

export const normName = (boat: string) => boat.toLowerCase().replace(/[^a-z0-9]+/g, '');

export interface BoatRow {
  sailNumber: string;
  boat: string;
}

/**
 * Each row's competitor key, the tables read in the order their sail numbers
 * are trusted. A boat is keyed by its sail number. A sail number can be
 * corrected during a season — YR3 carries the boat's points across — so a
 * number not seen before, on a boat whose name is, is that boat, provided
 * its other number isn't in the same table. A name spelled differently
 * under the same number is the same boat, unless one table lists both: two
 * boats under one number are told apart by name.
 */
export function boatKeys(tables: BoatRow[][]): Map<BoatRow, string> {
  const keys = new Map<BoatRow, string>();
  const bySail = new Map<string, Map<string, string>>();
  const byName = new Map<string, Array<{ key: string; sailNumber: string }>>();
  for (const table of tables) {
    const sails = new Set(table.map((r) => r.sailNumber));
    const taken = new Set<string>();
    for (const row of table) {
      const name = normName(row.boat);
      const known = bySail.get(row.sailNumber);
      let key = known?.get(name);
      // The same number under another name in another table: the name was
      // spelled differently, not a different boat.
      if (key === undefined && known && known.size === 1) {
        const [only] = known.values();
        if (!taken.has(only)) key = only;
      }
      if (key === undefined && !known) {
        const named = byName.get(name) ?? [];
        if (named.length === 1 && !sails.has(named[0].sailNumber)) key = named[0].key;
      }
      if (key === undefined) {
        key = known ? `${row.sailNumber}/${name}` : row.sailNumber;
        byName.set(name, [...(byName.get(name) ?? []), { key, sailNumber: row.sailNumber }]);
      }
      bySail.set(row.sailNumber, (known ?? new Map<string, string>()).set(name, key));
      keys.set(row, key);
      taken.add(key);
    }
  }
  return keys;
}
