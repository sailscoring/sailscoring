/**
 * The competitor form's values, and the competitor they describe: the form
 * holds every field as text (or a list of rows), and saving turns it into a
 * Competitor — trimmed, parsed, with a blank field left out rather than
 * stored empty.
 */
import type { Competitor, Fleet } from './types';
import {
  cleanClubs,
  cleanPersonNames,
  cleanSubdivisions,
  formatAlternativeSailNumbers,
  parseAlternativeSailNumbers,
} from './competitor-fields';
import { normalizeWorldSailingId } from './world-sailing';

export interface CompetitorFormData {
  sailNumber: string;
  bowNumber: string;
  /** Comma-separated; parsed on save (see parseAlternativeSailNumbers). */
  alternativeSailNumbers: string;
  entryNumber: string;
  tallyNumber: string;
  seed: string;
  initialFleet: string;
  worldSailingId: string;
  boatName: string;
  boatClass: string;
  names: string[];   // primary person rows; blanks dropped on save, at least one non-blank required
  owners: string[];  // dynamic rows; blanks dropped on save
  helms: string[];
  crewNames: string[];
  clubs: string[];  // dynamic rows, one club each; blanks dropped on save
  nationality: string;
  gender: '' | 'M' | 'F';
  age: string;
  subdivisions: Record<string, string>;  // per-axis values keyed by SubdivisionAxis.id
  customFields: Record<string, string>;  // custom field values keyed by CustomField.id
  excluded: boolean;    // on the list but not an entrant (Competitor.excluded)
  fleetIds: string[];   // IDs of existing fleets to assign the competitor to
  ircTcc: string;       // decimal string, e.g. "0.972"; empty if not set
  ircSecondaryTcc: string; // the secondary IRC certificate's TCC; empty if none
  vprsTcc: string;      // decimal string, e.g. "0.992"; empty if not set
  fixedTcf: string;     // decimal string, e.g. "0.865"; empty if not set
  pyNumber: string;     // integer string, e.g. "1034"; empty if not set
  ytcNumber: string;    // integer string, e.g. "941"; empty if not set
  nhcStartingTcf: string; // decimal string, e.g. "1.005"; empty if not set
  echoStartingTcf: string; // decimal string, e.g. "1.020"; empty if not set
}

export const emptyCompetitorForm: CompetitorFormData = {
  sailNumber: '',
  bowNumber: '',
  alternativeSailNumbers: '',
  entryNumber: '',
  tallyNumber: '',
  seed: '',
  initialFleet: '',
  worldSailingId: '',
  boatName: '',
  boatClass: '',
  names: [''],
  owners: [],
  helms: [],
  crewNames: [],
  clubs: [],
  nationality: '',
  gender: '',
  age: '',
  subdivisions: {},
  customFields: {},
  excluded: false,
  fleetIds: [],
  ircTcc: '',
  ircSecondaryTcc: '',
  vprsTcc: '',
  fixedTcf: '',
  pyNumber: '',
  ytcNumber: '',
  nhcStartingTcf: '',
  echoStartingTcf: '',
};

/** The form's values for editing `c`. */
export function competitorFormValues(c: Competitor): CompetitorFormData {
  return {
    sailNumber: c.sailNumber,
    bowNumber: c.bowNumber ?? '',
    alternativeSailNumbers: formatAlternativeSailNumbers(c.alternativeSailNumbers),
    entryNumber: c.entryNumber ?? '',
    tallyNumber: c.tallyNumber ?? '',
    seed: c.seed != null ? String(c.seed) : '',
    initialFleet: c.initialFleet ?? '',
    worldSailingId: c.worldSailingId ?? '',
    boatName: c.boatName ?? '',
    boatClass: c.boatClass ?? '',
    names: c.names,
    owners: c.owners ?? [],
    helms: c.helms ?? [],
    crewNames: c.crewNames ?? [],
    clubs: c.clubs,
    nationality: c.nationality ?? '',
    gender: c.gender,
    age: c.age?.toString() ?? '',
    subdivisions: c.subdivisions ?? {},
    customFields: c.customFields ?? {},
    excluded: c.excluded ?? false,
    fleetIds: c.fleetIds,
    ircTcc: c.ircTcc?.toString() ?? '',
    ircSecondaryTcc: c.ircSecondaryTcc?.toString() ?? '',
    vprsTcc: c.vprsTcc?.toString() ?? '',
    fixedTcf: c.fixedTcf?.toString() ?? '',
    pyNumber: c.pyNumber?.toString() ?? '',
    ytcNumber: c.ytcNumber?.toString() ?? '',
    nhcStartingTcf: c.nhcStartingTcf?.toString() ?? '',
    echoStartingTcf: c.echoStartingTcf?.toString() ?? '',
  };
}

/** The fleets the form picked, falling back to the first fleet a boat can be
 *  put in by hand. Round-owned fleets are never a fallback: membership in
 *  those is dealt by assignment rounds, so a boat saved without a fleet
 *  stays fleetless. */
function formFleetIds(data: CompetitorFormData, assignableFleets: readonly Fleet[]): string[] {
  return data.fleetIds.length > 0
    ? data.fleetIds
    : assignableFleets.length > 0
      ? [assignableFleets[0].id]
      : [];
}

function ratingFieldsFromForm(data: CompetitorFormData): Pick<Competitor, 'ircTcc' | 'vprsTcc' | 'fixedTcf' | 'pyNumber' | 'ytcNumber' | 'nhcStartingTcf' | 'echoStartingTcf'> {
  const tcc = data.ircTcc.trim() ? parseFloat(data.ircTcc.trim()) : undefined;
  const vprs = data.vprsTcc.trim() ? parseFloat(data.vprsTcc.trim()) : undefined;
  const fixedTcf = data.fixedTcf.trim() ? parseFloat(data.fixedTcf.trim()) : undefined;
  const py = data.pyNumber.trim() ? parseInt(data.pyNumber.trim(), 10) : undefined;
  const ytc = data.ytcNumber.trim() ? parseInt(data.ytcNumber.trim(), 10) : undefined;
  const nhc = data.nhcStartingTcf.trim() ? parseFloat(data.nhcStartingTcf.trim()) : undefined;
  const echo = data.echoStartingTcf.trim() ? parseFloat(data.echoStartingTcf.trim()) : undefined;
  return {
    ...(tcc != null && !isNaN(tcc) ? { ircTcc: tcc } : {}),
    ...(vprs != null && !isNaN(vprs) ? { vprsTcc: vprs } : {}),
    ...(fixedTcf != null && !isNaN(fixedTcf) ? { fixedTcf } : {}),
    ...(py != null && !isNaN(py) ? { pyNumber: py } : {}),
    ...(ytc != null && !isNaN(ytc) ? { ytcNumber: ytc } : {}),
    ...(nhc != null && !isNaN(nhc) ? { nhcStartingTcf: nhc } : {}),
    ...(echo != null && !isNaN(echo) ? { echoStartingTcf: echo } : {}),
  };
}

/** The competitor's own fields the form sets, each left out when blank. */
function fieldsFromForm(data: CompetitorFormData) {
  return {
    sailNumber: data.sailNumber,
    ...(data.bowNumber.trim() ? { bowNumber: data.bowNumber.trim() } : {}),
    ...((): { alternativeSailNumbers?: string[] } => {
      const alts = parseAlternativeSailNumbers(data.alternativeSailNumbers);
      return alts.length ? { alternativeSailNumbers: alts } : {};
    })(),
    ...(data.entryNumber.trim() ? { entryNumber: data.entryNumber.trim() } : {}),
    ...(data.tallyNumber.trim() ? { tallyNumber: data.tallyNumber.trim() } : {}),
    ...(data.excluded ? { excluded: true } : {}),
    ...(parseInt(data.seed, 10) > 0 ? { seed: parseInt(data.seed, 10) } : {}),
    ...(data.initialFleet.trim() ? { initialFleet: data.initialFleet.trim() } : {}),
    ...((): { worldSailingId?: string } => {
      const id = normalizeWorldSailingId(data.worldSailingId);
      return id ? { worldSailingId: id } : {};
    })(),
    ...(data.boatName.trim() ? { boatName: data.boatName.trim() } : {}),
    ...(data.boatClass.trim() ? { boatClass: data.boatClass.trim() } : {}),
    names: cleanPersonNames(data.names) ?? [''],
    ...((): { owners?: string[] } => {
      const owners = cleanPersonNames(data.owners);
      return owners ? { owners } : {};
    })(),
    ...((): { helms?: string[] } => {
      const helms = cleanPersonNames(data.helms);
      return helms ? { helms } : {};
    })(),
    ...((): { crewNames?: string[] } => {
      const crew = cleanPersonNames(data.crewNames);
      return crew ? { crewNames: crew } : {};
    })(),
    clubs: cleanClubs(data.clubs),
    ...(data.nationality.trim() ? { nationality: data.nationality.trim() } : {}),
    // Gender and age describe a single named primary; a multi-person entry
    // (syndicate, co-helms) carries neither. The dialog states this before
    // save clears them.
    gender: (cleanPersonNames(data.names) ?? ['']).length <= 1 ? data.gender : '',
    age: (cleanPersonNames(data.names) ?? ['']).length <= 1 && data.age ? parseInt(data.age, 10) : null,
    ...((): { subdivisions?: Record<string, string> } => {
      const subs = cleanSubdivisions(data.subdivisions);
      return subs ? { subdivisions: subs } : {};
    })(),
    ...((): { customFields?: Record<string, string> } => {
      const values = cleanSubdivisions(data.customFields);
      return values ? { customFields: values } : {};
    })(),
  };
}

/** A new competitor from the Add competitor form. */
export function newCompetitorFromForm(
  data: CompetitorFormData,
  ctx: { seriesId: string; assignableFleets: readonly Fleet[]; id?: string; now?: number },
): Competitor {
  return {
    id: ctx.id ?? crypto.randomUUID(),
    seriesId: ctx.seriesId,
    fleetIds: formFleetIds(data, ctx.assignableFleets),
    ...fieldsFromForm(data),
    createdAt: ctx.now ?? Date.now(),
    ...ratingFieldsFromForm(data),
  };
}

/**
 * `existing` as the edit form leaves it: every field the form shows set from
 * it, and one it left blank removed rather than kept. Whatever the form
 * doesn't show — certificates, the version — is kept as it was. The
 * secondary IRC rating is the form's to set only while it shows the field
 * (`perRaceCertificates`).
 */
export function updatedCompetitorFromForm(
  existing: Competitor,
  data: CompetitorFormData,
  ctx: { assignableFleets: readonly Fleet[]; perRaceCertificates: boolean },
): Competitor {
  const updated: Competitor = {
    ...existing,
    fleetIds: formFleetIds(data, ctx.assignableFleets),
    ...fieldsFromForm(data),
    ...ratingFieldsFromForm(data),
    ...((): { ircSecondaryTcc?: number } => {
      if (!ctx.perRaceCertificates) return {};
      const v = data.ircSecondaryTcc.trim() ? parseFloat(data.ircSecondaryTcc.trim()) : NaN;
      return { ircSecondaryTcc: isNaN(v) ? undefined : v };
    })(),
  };
  if (ctx.perRaceCertificates && updated.ircSecondaryTcc === undefined) {
    delete updated.ircSecondaryTcc;
    delete updated.ircSecondaryCert;
  }
  // A typed secondary that differs from the certificate on record leaves
  // that record describing a number the boat no longer holds.
  if (updated.ircSecondaryCert && updated.ircSecondaryTcc !== existing.ircSecondaryTcc) {
    delete updated.ircSecondaryCert;
  }
  // Clear ratings no longer relevant
  if (!updated.ircTcc) delete updated.ircTcc;
  if (!updated.vprsTcc) delete updated.vprsTcc;
  if (!updated.fixedTcf) delete updated.fixedTcf;
  if (!updated.pyNumber) delete updated.pyNumber;
  if (!updated.ytcNumber) delete updated.ytcNumber;
  if (!updated.nhcStartingTcf) delete updated.nhcStartingTcf;
  if (!updated.echoStartingTcf) delete updated.echoStartingTcf;
  if (!data.bowNumber.trim()) delete updated.bowNumber;
  if (!parseAlternativeSailNumbers(data.alternativeSailNumbers).length) {
    delete updated.alternativeSailNumbers;
  }
  if (!data.entryNumber.trim()) delete updated.entryNumber;
  if (!data.tallyNumber.trim()) delete updated.tallyNumber;
  if (!data.excluded) delete updated.excluded;
  if (!(parseInt(data.seed, 10) > 0)) delete updated.seed;
  if (!data.initialFleet.trim()) delete updated.initialFleet;
  if (!normalizeWorldSailingId(data.worldSailingId)) delete updated.worldSailingId;
  if (!data.boatName.trim()) delete updated.boatName;
  if (!data.boatClass.trim()) delete updated.boatClass;
  if (!cleanPersonNames(data.owners)) delete updated.owners;
  if (!cleanPersonNames(data.helms)) delete updated.helms;
  if (!cleanPersonNames(data.crewNames)) delete updated.crewNames;
  if (!data.nationality.trim()) delete updated.nationality;
  if (!cleanSubdivisions(data.subdivisions)) delete updated.subdivisions;
  if (!cleanSubdivisions(data.customFields)) delete updated.customFields;
  return updated;
}
