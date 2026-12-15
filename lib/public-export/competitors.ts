/**
 * Competitors in and out of the public export. Each goes out with a `ref`,
 * its identity within the file, and its fleets by name; a field the series
 * doesn't display travels only when something published still reads it (see
 * {@link competitorCarry}).
 */
import type { Competitor, CompetitorFieldKey, CustomField, IrcCertRecord, Series } from '../types';
import type { PublicSeriesExport } from '../public-export';
import { defaultEnabledCompetitorFields } from '../competitor-fields';
import { orcCertFromSummary, orcCertSummary } from '../orc-certificate';
import { customFieldValues, publishedCustomFields } from '../results-columns';
import type { ExportRefs, ImportIds } from './context';

type ExportCompetitor = PublicSeriesExport['competitors'][number];

/** Which of a competitor's display fields the export carries. */
export interface CompetitorCarry {
  /** A field the series displays. */
  field(key: CompetitorFieldKey): boolean;
  club: boolean;
  boatClass: boolean;
  gender: boolean;
  nationality: boolean;
  subdivisions: boolean;
  seed: boolean;
  initialFleet: boolean;
  /** The custom fields the series publishes as columns. */
  publishedFields: CustomField[];
}

/**
 * The v2 carry rule for competitor fields: a column the series does not
 * display travels only when something published still reads it. Scoring and
 * rating inputs always travel — a re-import must score the race the same way
 * — a prize clause keeps the field it selects on, and a split-fleet series
 * keeps its seeding record (`seed`/`initialFleet`), without which its
 * assignments are unexplainable. A custom field leaves the app only as a
 * column.
 */
export function competitorCarry(series: Series, splitFleet: boolean): CompetitorCarry {
  const enabledFields = new Set<CompetitorFieldKey>(
    series.enabledCompetitorFields ?? defaultEnabledCompetitorFields(),
  );
  const prizeClauseKinds = new Set(
    (series.prizes ?? []).flatMap((p) => p.clauses.map((c) => c.kind)),
  );
  const field = (key: CompetitorFieldKey) => enabledFields.has(key);
  return {
    field,
    club: field('club') || prizeClauseKinds.has('club'),
    boatClass: field('boatClass') || prizeClauseKinds.has('boatClass'),
    gender: field('gender') || prizeClauseKinds.has('gender'),
    nationality: field('nationality') || prizeClauseKinds.has('nationality'),
    subdivisions: field('subdivision') || prizeClauseKinds.has('axis'),
    seed: field('seed') || splitFleet,
    initialFleet: field('initialFleet') || splitFleet,
    publishedFields: publishedCustomFields(series),
  };
}

/** Where an IRC rating came from, as the export carries it: the certificate
 *  number, and the listing it was read off with that listing's date. Enough
 *  for a reader to go and check the figure themselves; the rest of the stored
 *  record is the scorer's audit trail and stays in the app. */
function exportIrcCert(
  cert: IrcCertRecord,
): { certNumber?: string; source?: string; sourceUpdatedAt?: string } {
  return {
    ...(cert.certNumber ? { certNumber: cert.certNumber } : {}),
    ...(cert.source ? { source: cert.source } : {}),
    ...(cert.sourceUpdatedAt ? { sourceUpdatedAt: cert.sourceUpdatedAt } : {}),
  };
}

export function exportCompetitor(c: Competitor, refs: ExportRefs, carry: CompetitorCarry): ExportCompetitor {
  return {
    ref: refs.refById.get(c.id)!,
    sailNumber: c.sailNumber,
    ...(() => {
      // Keyed by fleet name, as everything in the export is.
      const boats = Object.entries(c.fleetSailNumbers ?? {}).flatMap(([fid, boat]) => {
        const name = refs.fleetNameById.get(fid);
        return name && boat.trim() ? [[name, boat] as [string, string]] : [];
      });
      return boats.length > 0 ? { fleetSailNumbers: Object.fromEntries(boats) } : {};
    })(),
    ...(carry.field('bowNumber') && c.bowNumber ? { bowNumber: c.bowNumber } : {}),
    ...(carry.field('alternativeSailNumbers') && c.alternativeSailNumbers?.length
      ? { alternativeSailNumbers: c.alternativeSailNumbers }
      : {}),
    ...(carry.field('entryNumber') && c.entryNumber ? { entryNumber: c.entryNumber } : {}),
    ...(carry.field('tallyNumber') && c.tallyNumber ? { tallyNumber: c.tallyNumber } : {}),
    ...(c.excluded ? { excluded: true } : {}),
    ...(carry.seed && c.seed != null ? { seed: c.seed } : {}),
    ...(carry.initialFleet && c.initialFleet ? { initialFleet: c.initialFleet } : {}),
    ...(carry.field('worldSailingId') && c.worldSailingId ? { worldSailingId: c.worldSailingId } : {}),
    ...(carry.field('boatName') && c.boatName ? { boatName: c.boatName } : {}),
    ...(carry.boatClass && c.boatClass ? { boatClass: c.boatClass } : {}),
    names: c.names,
    ...(carry.field('owner') && c.owners?.length ? { owners: c.owners } : {}),
    ...(carry.field('helm') && c.helms?.length ? { helms: c.helms } : {}),
    ...(carry.field('crewName') && c.crewNames?.length ? { crewNames: c.crewNames } : {}),
    ...(carry.club && c.clubs.length ? { clubs: c.clubs } : {}),
    ...(carry.nationality && c.nationality ? { nationality: c.nationality } : {}),
    ...(carry.gender && c.gender ? { gender: c.gender } : {}),
    ...(carry.field('age') && c.age != null ? { age: c.age } : {}),
    ...(carry.subdivisions && c.subdivisions && Object.keys(c.subdivisions).length > 0
      ? { subdivisions: c.subdivisions }
      : {}),
    ...((): { customFields?: Record<string, string> } => {
      const values = customFieldValues(c.customFields, carry.publishedFields);
      return values ? { customFields: values } : {};
    })(),
    fleetNames: refs.fleetNames(c.fleetIds),
    ...(c.ircTcc != null ? { ircTcc: c.ircTcc } : {}),
    ...(c.vprsTcc != null ? { vprsTcc: c.vprsTcc } : {}),
    ...(c.fixedTcf != null ? { fixedTcf: c.fixedTcf } : {}),
    ...(c.pyNumber != null ? { pyNumber: c.pyNumber } : {}),
    ...(c.ytcNumber != null ? { ytcNumber: c.ytcNumber } : {}),
    ...(c.nhcStartingTcf != null ? { nhcStartingTcf: c.nhcStartingTcf } : {}),
    ...(c.echoStartingTcf != null ? { echoStartingTcf: c.echoStartingTcf } : {}),
    ...(c.orcCert != null ? { orc: orcCertSummary(c.orcCert) } : {}),
    ...(c.ircCert != null ? { ircCert: exportIrcCert(c.ircCert) } : {}),
    ...(c.ircSecondaryTcc != null ? { ircSecondaryTcc: c.ircSecondaryTcc } : {}),
    ...(c.ircSecondaryCert != null ? { ircSecondaryCert: exportIrcCert(c.ircSecondaryCert) } : {}),
  };
}

/** A competitor back from an export, on the id minted for it. Older exports'
 *  single-name fields (`name`, `owner`, `helm`, `crewName`, `club`) fold into
 *  the lists. */
export function importCompetitor(c: ExportCompetitor, ids: ImportIds): Competitor {
  const fleetIds = ids.fleetIds(c.fleetNames);
  const fleetSailNumbers = Object.fromEntries(
    Object.entries(c.fleetSailNumbers ?? {}).flatMap(([fleetName, boat]) => {
      const fleetId = ids.fleetIdByName.get(fleetName);
      return fleetId && boat.trim() ? [[fleetId, boat] as [string, string]] : [];
    }),
  );
  return {
    id: ids.competitorIdOf.get(c)!,
    seriesId: ids.seriesId,
    fleetIds,
    sailNumber: c.sailNumber,
    ...(Object.keys(fleetSailNumbers).length > 0 ? { fleetSailNumbers } : {}),
    ...(c.bowNumber ? { bowNumber: c.bowNumber } : {}),
    ...(c.alternativeSailNumbers?.length
      ? { alternativeSailNumbers: c.alternativeSailNumbers }
      : {}),
    ...(c.entryNumber ? { entryNumber: c.entryNumber } : {}),
    ...(c.tallyNumber ? { tallyNumber: c.tallyNumber } : {}),
    ...(c.excluded ? { excluded: true } : {}),
    ...(c.seed != null ? { seed: c.seed } : {}),
    ...(c.initialFleet ? { initialFleet: c.initialFleet } : {}),
    ...(c.worldSailingId ? { worldSailingId: c.worldSailingId } : {}),
    ...(c.boatName ? { boatName: c.boatName } : {}),
    ...(c.boatClass ? { boatClass: c.boatClass } : {}),
    names: c.names?.length ? c.names : [c.name ?? ''],
    ...((): { owners?: string[] } => {
      const owners = c.owners?.length ? c.owners : c.owner ? [c.owner] : [];
      return owners.length ? { owners } : {};
    })(),
    ...((): { helms?: string[] } => {
      const helms = c.helms?.length ? c.helms : c.helm ? [c.helm] : [];
      return helms.length ? { helms } : {};
    })(),
    ...((): { crewNames?: string[] } => {
      const crew = c.crewNames?.length ? c.crewNames : c.crewName ? [c.crewName] : [];
      return crew.length ? { crewNames: crew } : {};
    })(),
    clubs: c.clubs ?? (c.club ? [c.club] : []),
    ...(c.nationality ? { nationality: c.nationality } : {}),
    gender: c.gender ?? '',
    age: c.age ?? null,
    ...(c.subdivisions && Object.keys(c.subdivisions).length > 0
      ? { subdivisions: c.subdivisions }
      : {}),
    ...(c.customFields && Object.keys(c.customFields).length > 0
      ? { customFields: c.customFields }
      : {}),
    createdAt: ids.now,
    ...(c.ircTcc != null ? { ircTcc: c.ircTcc } : {}),
    ...(c.vprsTcc != null ? { vprsTcc: c.vprsTcc } : {}),
    ...(c.fixedTcf != null ? { fixedTcf: c.fixedTcf } : {}),
    ...(c.pyNumber != null ? { pyNumber: c.pyNumber } : {}),
    ...(c.ytcNumber != null ? { ytcNumber: c.ytcNumber } : {}),
    ...(c.nhcStartingTcf != null ? { nhcStartingTcf: c.nhcStartingTcf } : {}),
    ...(c.echoStartingTcf != null ? { echoStartingTcf: c.echoStartingTcf } : {}),
    ...(c.orc != null ? { orcCert: orcCertFromSummary(c.orc, ids.now) } : {}),
    ...(c.ircCert != null ? { ircCert: { ...c.ircCert, appliedAt: ids.now } } : {}),
    ...(c.ircSecondaryTcc != null ? { ircSecondaryTcc: c.ircSecondaryTcc } : {}),
    ...(c.ircSecondaryCert != null
      ? { ircSecondaryCert: { ...c.ircSecondaryCert, appliedAt: ids.now } }
      : {}),
  };
}
