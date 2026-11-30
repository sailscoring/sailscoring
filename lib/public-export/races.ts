/**
 * Races and their starts in and out of the public export, with what else a
 * race carries: its fleet changes and rating overrides. A race goes out by
 * number, a start's fleets and course by name; the finishes are finishes.ts.
 */
import type {
  Race,
  RaceFleetChange,
  RaceRatingOverride,
  RaceStart,
  RaceStartCourse,
  RatingField,
} from '../types';
import type {
  EchoRaceFleetExport,
  ExportFleetChange,
  ExportRatingOverride,
  NhcRaceFleetExport,
  PublicSeriesExport,
} from '../public-export';
import { hasConditions } from '../race-conditions';
import { ratingFieldSchema } from '../validation/race-rating-override';
import type { ExportRefs, ImportIds } from './context';
import { exportOfficials, importOfficials } from './officials';

type ExportRace = PublicSeriesExport['races'][number];
type ExportStart = ExportRace['starts'][number];
type ExportCourse = NonNullable<ExportStart['course']>;

/** The rating fields a race can override, for checking a file's. */
const RATING_FIELDS: ReadonlySet<string> = new Set<RatingField>(ratingFieldSchema.options);

// ---- Fleet changes ----

/** A race's fleet changes, by competitor ref and fleet name. A boat or fleet
 *  that no longer exists leaves nothing to export. */
function exportFleetChanges(changes: Race['fleetChanges'], refs: ExportRefs): ExportFleetChange[] {
  return (changes ?? []).flatMap((c) => {
    const ref = refs.refById.get(c.competitorId);
    if (!ref) return [];
    const names = (ids: string[] | undefined) =>
      (ids ?? []).map((id) => refs.fleetNameById.get(id)).filter((n): n is string => n != null);
    const add = names(c.add);
    const drop = names(c.drop);
    if (add.length === 0 && drop.length === 0) return [];
    return [{
      competitorRef: ref,
      sailNumber: refs.sailNumberById.get(c.competitorId)!,
      ...(add.length > 0 ? { add } : {}),
      ...(drop.length > 0 ? { drop } : {}),
    }];
  });
}

/** A race's fleet changes back onto the new ids. A boat or fleet that doesn't
 *  resolve is dropped, and so is a change left with nothing in it. */
function importFleetChanges(changes: ExportFleetChange[] | undefined, ids: ImportIds): RaceFleetChange[] {
  return (changes ?? []).flatMap((c) => {
    const competitorId = ids.competitorIdByRef.get(c.competitorRef);
    if (!competitorId) return [];
    const add = ids.fleetIds(c.add ?? []);
    const drop = ids.fleetIds(c.drop ?? []);
    if (add.length === 0 && drop.length === 0) return [];
    return [{ competitorId, ...(add.length > 0 ? { add } : {}), ...(drop.length > 0 ? { drop } : {}) }];
  });
}

// ---- Rating overrides ----

/** A race's rating overrides, by competitor ref, in entry-list order so two
 *  writes of the same series give the same bytes. A boat no longer in the
 *  series leaves nothing to export. */
export function exportRatingOverrides(overrides: RaceRatingOverride[], refs: ExportRefs): ExportRatingOverride[] {
  return overrides
    .filter((o) => refs.refById.has(o.competitorId))
    .map((o) => ({
      competitorRef: refs.refById.get(o.competitorId)!,
      sailNumber: refs.sailNumberById.get(o.competitorId)!,
      field: o.field,
      value: o.value,
      ...(o.certificate === 'secondary' ? { certificate: 'secondary' as const } : {}),
    }))
    .sort((a, b) => Number(a.competitorRef) - Number(b.competitorRef) || a.field.localeCompare(b.field));
}

/** A race's rating overrides back onto the new ids. A boat that doesn't
 *  resolve, or a rating this build has no field for, is dropped; the
 *  secondary certificate is IRC's alone. */
export function importRatingOverrides(
  overrides: ExportRatingOverride[] | undefined,
  raceId: string,
  ids: ImportIds,
): RaceRatingOverride[] {
  return (overrides ?? []).flatMap((o) => {
    const competitorId = ids.competitorIdByRef.get(o.competitorRef);
    if (!competitorId || !RATING_FIELDS.has(o.field) || typeof o.value !== 'number') return [];
    return [{
      id: ids.newId(),
      raceId,
      competitorId,
      field: o.field,
      value: o.value,
      ...(o.certificate === 'secondary' && o.field === 'ircTcc' ? { certificate: 'secondary' as const } : {}),
    }];
  });
}

// ---- Starts ----

/** A start's course as the export carries it. */
function exportStartCourse(course: RaceStartCourse): ExportCourse {
  return {
    name: course.name,
    ...(course.legs?.length ? { legs: course.legs } : {}),
    ...(course.anchor ? { anchor: { lat: course.anchor.lat, lng: course.anchor.lng } } : {}),
    ...(course.north === 'magnetic' ? { north: 'magnetic' as const } : {}),
    ...(course.windDirectionDeg != null ? { windDirectionDeg: course.windDirectionDeg } : {}),
    ...(course.windSpeedKts != null ? { windSpeedKts: course.windSpeedKts } : {}),
    ...(course.legsEdited ? { legsEdited: true } : {}),
  };
}

function importStartCourse(c: ExportCourse): RaceStartCourse {
  return {
    name: c.name,
    ...(c.legs?.length ? { legs: c.legs } : {}),
    ...(c.anchor ? { anchor: { lat: c.anchor.lat, lng: c.anchor.lng } } : {}),
    ...(c.north === 'magnetic' ? { north: 'magnetic' as const } : {}),
    ...(c.windDirectionDeg != null ? { windDirectionDeg: c.windDirectionDeg } : {}),
    ...(c.windSpeedKts != null ? { windSpeedKts: c.windSpeedKts } : {}),
    ...(c.legsEdited ? { legsEdited: true } : {}),
  };
}

export function exportStart(rs: RaceStart, refs: ExportRefs): ExportStart {
  return {
    fleetNames: rs.fleetIds.map((id) => refs.fleetNameById.get(id) ?? id),
    startTime: rs.startTime,
    ...(rs.stage ? { stage: rs.stage } : {}),
    ...(rs.stageRaceNumber != null ? { stageRaceNumber: rs.stageRaceNumber } : {}),
    ...(rs.firstPlaceOffset != null ? { firstPlaceOffset: rs.firstPlaceOffset } : {}),
    ...(rs.distanceNm != null ? { distanceNm: rs.distanceNm } : {}),
    ...(rs.orcScoringWind != null ? { orcScoringWind: rs.orcScoringWind } : {}),
    ...(rs.courseLegs?.length ? { courseLegs: rs.courseLegs } : {}),
    ...(rs.course ? { course: exportStartCourse(rs.course) } : {}),
    ...(rs.orcOption ? { orcOption: rs.orcOption } : {}),
  };
}

/** A race's starts back onto the new ids. A start none of whose fleets
 *  resolve is dropped. */
export function importStarts(race: ExportRace, raceId: string, ids: ImportIds): RaceStart[] {
  return race.starts
    .map((start) => ({ ...start, startFleetIds: ids.fleetIds(start.fleetNames) }))
    .filter((s) => s.startFleetIds.length > 0)
    .map((s) => ({
      id: ids.newId(),
      raceId,
      fleetIds: s.startFleetIds,
      startTime: s.startTime,
      // Per-start stage identity; older exports carry it on the race —
      // inherit so they land on the new model.
      ...((s.stage ?? race.stage) ? { stage: s.stage ?? race.stage } : {}),
      ...((s.stageRaceNumber ?? race.stageRaceNumber) != null
        ? { stageRaceNumber: s.stageRaceNumber ?? race.stageRaceNumber }
        : {}),
      ...((s.firstPlaceOffset ?? race.firstPlaceOffset) != null
        ? { firstPlaceOffset: s.firstPlaceOffset ?? race.firstPlaceOffset }
        : {}),
      ...(s.distanceNm != null ? { distanceNm: s.distanceNm } : {}),
      ...(s.orcScoringWind != null ? { orcScoringWind: s.orcScoringWind } : {}),
      ...(s.courseLegs?.length ? { courseLegs: s.courseLegs } : {}),
      ...(s.course ? { course: importStartCourse(s.course) } : {}),
      ...(s.orcOption ? { orcOption: s.orcOption } : {}),
    }));
}

// ---- Races ----

/** One race as the export carries it. `parts` are what the series holds
 *  about the race elsewhere, already in the export's terms where they need
 *  translating. */
export function exportRace(
  race: Race,
  parts: {
    subSeriesNames: string[] | undefined;
    starts: RaceStart[];
    finishes: ExportRace['finishes'];
    ratingOverrides: RaceRatingOverride[];
    nhcByFleet: Map<string, NhcRaceFleetExport> | undefined;
    echoByFleet: Map<string, EchoRaceFleetExport> | undefined;
  },
  refs: ExportRefs,
  publishOfficials: boolean,
): ExportRace {
  const nhcByFleet = parts.nhcByFleet && parts.nhcByFleet.size > 0
    ? Object.fromEntries(parts.nhcByFleet)
    : undefined;
  const echoByFleet = parts.echoByFleet && parts.echoByFleet.size > 0
    ? Object.fromEntries(parts.echoByFleet)
    : undefined;
  const fleetChanges = exportFleetChanges(race.fleetChanges, refs);
  const ratingOverrides = exportRatingOverrides(parts.ratingOverrides, refs);
  return {
    raceNumber: race.raceNumber,
    ...(race.name ? { name: race.name } : {}),
    date: race.date,
    ...(parts.subSeriesNames?.length ? { subSeries: parts.subSeriesNames } : {}),
    ...(race.finishRecording ? { finishRecording: race.finishRecording } : {}),
    ...(race.lastFinisherTime ? { lastFinisherTime: race.lastFinisherTime } : {}),
    ...(race.discardPolicy && race.discardPolicy !== 'normal' ? { discardPolicy: race.discardPolicy } : {}),
    ...(race.pointsMultiplier != null && race.pointsMultiplier !== 1 ? { pointsMultiplier: race.pointsMultiplier } : {}),
    ...(hasConditions(race.conditions) ? { conditions: race.conditions } : {}),
    ...(exportOfficials(race.officials, publishOfficials)),
    ...(fleetChanges.length > 0 ? { fleetChanges } : {}),
    ...(ratingOverrides.length > 0 ? { ratingOverrides } : {}),
    starts: parts.starts.map((rs) => exportStart(rs, refs)),
    finishes: parts.finishes,
    ...(nhcByFleet ? { nhcByFleet } : {}),
    ...(echoByFleet ? { echoByFleet } : {}),
  };
}

/** A race back from an export, on the id minted for its number. */
export function importRace(race: ExportRace, ids: ImportIds): Race {
  return {
    id: ids.raceIdByNumber.get(race.raceNumber)!,
    seriesId: ids.seriesId,
    raceNumber: race.raceNumber,
    name: race.name ?? null,
    date: race.date,
    ...(race.finishRecording ? { finishRecording: race.finishRecording } : {}),
    ...(race.lastFinisherTime ? { lastFinisherTime: race.lastFinisherTime } : {}),
    ...(race.discardPolicy ? { discardPolicy: race.discardPolicy } : {}),
    ...(race.pointsMultiplier != null ? { pointsMultiplier: race.pointsMultiplier } : {}),
    ...(hasConditions(race.conditions) ? { conditions: race.conditions } : {}),
    ...(importOfficials(race.officials, ids.newId)),
    ...(() => {
      const fleetChanges = importFleetChanges(race.fleetChanges, ids);
      return fleetChanges.length > 0 ? { fleetChanges } : {};
    })(),
    createdAt: ids.now,
  };
}
