/**
 * A race management team — the series' standing one, or a race's own — in
 * and out of the public export. Published only when the series opts in; the
 * export carries no ids, so an import mints fresh ones.
 */
import type { RaceOfficial } from '../types';
import type { ExportOfficial } from '../public-export';
import {
  OFFICIAL_CUSTOM_ROLE_MAX_LENGTH,
  isOfficialRole,
  tidyOfficials,
} from '../race-officials';

/**
 * A team as the export carries it, or nothing at all.
 *
 * Returns a spreadable fragment rather than an array so that "not published"
 * and "nobody named" produce the same output: an absent key. Unnamed rows are
 * dropped, and ids with them — the export's identity is portable, and an
 * importer mints fresh ones.
 */
export function exportOfficials(
  officials: RaceOfficial[] | undefined,
  publish: boolean,
): { officials?: ExportOfficial[] } {
  if (!publish) return {};
  const named = tidyOfficials(officials).map((o) => ({
    role: o.role,
    name: o.name,
    ...(o.customRole ? { customRole: o.customRole } : {}),
  }));
  return named.length > 0 ? { officials: named } : {};
}

/**
 * A team read back off an export, with fresh ids.
 *
 * An unrecognised role is dropped rather than coerced: the vocabulary is
 * fixed, so a role this build doesn't know is either a newer build's or
 * corrupt, and inventing a substitute would misattribute a real person's job.
 * A written-out role travels as the text it is, capped like any other
 * imported string.
 */
export function importOfficials(
  officials: ExportOfficial[] | undefined,
  newId: () => string,
): { officials?: RaceOfficial[] } {
  const rebuilt = (officials ?? [])
    .filter((o) => isOfficialRole(o.role) && o.name.trim() !== '')
    .map((o) => ({
      id: newId(),
      role: o.role,
      name: o.name,
      ...(o.role === 'other' && o.customRole?.trim()
        ? { customRole: o.customRole.trim().slice(0, OFFICIAL_CUSTOM_ROLE_MAX_LENGTH) }
        : {}),
    }));
  return rebuilt.length > 0 ? { officials: rebuilt } : {};
}
