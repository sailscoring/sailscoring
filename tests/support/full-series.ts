/**
 * A series with every stored field set, on the series and on one of each of
 * its children.
 *
 * Each "full" entity is typed `Required<…>`, so adding a field to `Series`,
 * `Fleet`, `Competitor`, `Race`, `RaceStart`, `Finish`, `SubSeries` or
 * `RaceRatingOverride` fails to compile here until the field is given a
 * value. The format round-trip tests then check that the value arrives at
 * the other end of every format, or is listed as one the format leaves out.
 *
 * Values differ from the defaults the readers fill in (`includeJsonExport`
 * false, `publishDetail` 'races', …), so a field that is dropped and then
 * defaulted shows up as a difference rather than passing by coincidence.
 *
 * Ids are fresh UUIDs on every call, so a DB-backed test can insert the
 * snapshot more than once.
 */
import type {
  Competitor,
  Finish,
  Fleet,
  Race,
  RaceRatingOverride,
  RaceStart,
  Series,
  SubSeries,
} from '@/lib/types';
import type { SeriesSnapshot } from '@/lib/series-snapshot';

export interface FullSeries extends SeriesSnapshot {
  /** The entities that set every field, one per type. The snapshot's lists
   *  hold these plus the plainer siblings they refer to. */
  full: {
    series: Required<Series>;
    fleet: Required<Fleet>;
    competitor: Required<Competitor>;
    race: Required<Race>;
    raceStart: Required<RaceStart>;
    finish: Required<Finish>;
    subSeries: Required<SubSeries>;
    ratingOverride: Required<RaceRatingOverride>;
  };
}

const T0 = Date.UTC(2026, 5, 1, 10, 0, 0);

export function fullSeries(): FullSeries {
  const id = () => crypto.randomUUID();

  const seriesId = id();
  const echoFleetId = id();
  const scratchFleetId = id();
  const race1Id = id();
  const race2Id = id();
  const fullCompetitorId = id();
  const plainCompetitorId = id();
  const subSeriesId = id();
  const otherSubSeriesId = id();
  const prizeId = id();
  const groupId = id();
  const divisionAxisId = id();
  const customFieldId = id();
  const officialId = id();

  const series: Required<Series> = {
    id: seriesId,
    name: 'Autumn League',
    venue: 'Howth',
    startDate: '2026-09-05',
    endDate: '2026-10-24',
    venueLogoUrl: 'https://example.com/venue.png',
    eventLogoUrl: '/logos/event-logo',
    venueUrl: 'https://venue.example.com',
    venuePosition: { lat: 53.389, lng: -6.066 },
    eventUrl: 'https://event.example.com',
    sponsors: [
      { name: 'Harbour Chandlery', kind: 'sponsor', logoUrl: '/logos/sponsor', url: 'https://sponsor.example.com' },
      { name: 'The Lambay Family', kind: 'donor' },
    ],
    createdAt: T0,
    lastSavedAt: T0 + 1_000,
    lastModifiedAt: T0 + 2_000,
    scoringMode: 'handicap',
    defaultStartSequence: [
      { fleetIds: [echoFleetId], intervalMinutes: 0 },
      { fleetIds: [scratchFleetId], intervalMinutes: 5 },
    ],
    discardThresholds: [{ minRaces: 4, discardCount: 1 }],
    proportionalDiscard: { firstAt: 3, everyRaces: 3 },
    countBest: 5,
    dnfScoring: 'startingArea',
    pointsSystem: 'highPoint',
    highPointFormula: 'boatsBeaten',
    pointForComingToStart: true,
    excludeDncOnlyCompetitors: true,
    scoringCodes: [
      { code: 'DNC', kind: 'replace', rule: { type: 'placeAfter', base: 'startingArea', plus: 2 }, discardable: true, description: 'Did not come to the start area', capAtDnf: false, countsInFleetSize: false },
    ],
    raceFleetExclusions: [{ raceId: race2Id, fleetId: scratchFleetId }],
    ftpServerId: id(),
    ftpHost: 'ftp.example.com',
    ftpPath: '/results/legacy.html',
    ftpPaths: { [`fleet:${echoFleetId}`]: '/results/echo.html', prizes: '/results/prizes.html' },
    ftpPagesExcluded: [`fleet:${scratchFleetId}`],
    publishMode: 'ftp',
    ftpLastUploadedAt: T0 + 3_000,
    ftpUploadedVersion: 7,
    includeJsonExport: false,
    publishRatingCalculations: false,
    showPerRaceRatingsInSummary: false,
    publishingGroups: [
      { id: groupId, name: 'Everyone', fleetMode: 'chosen', fleetIds: [echoFleetId, scratchFleetId], sectionAxisId: divisionAxisId, detail: 'full', raceGrid: true, recentRaces: 3 },
    ],
    publishIndividualFleetPages: false,
    publishDetail: 'races',
    rrsOrgPush: { eventUuid: id(), divisionSource: 'axis', divisionAxisId },
    prizes: [
      {
        id: prizeId,
        name: 'ECHO 1st to 3rd',
        recipientCount: 3,
        clauses: [
          { kind: 'fleet', fleetId: echoFleetId },
          { kind: 'axis', axisId: divisionAxisId, value: 'Gold' },
          { kind: 'rank', max: 3 },
        ],
      },
    ],
    resultsStatus: 'final',
    finalisedAt: T0 + 4_000,
    protestTimeLimit: { minutes: 90, basis: 'race' },
    officials: [{ id: officialId, role: 'principalRaceOfficer', name: 'P. R. Officer' }],
    publishOfficials: true,
    publishTrackData: true,
    orcScoringOptions: { CustomOption: { name: 'Custom option', kind: 'tot', countryId: 'IRL' } },
    seriesNote: 'Race 4 abandoned.',
    pageNotes: [{ page: `fleet:${echoFleetId}`, text: 'Protest pending.', updatedAt: T0 + 5_000 }],
    // Every field shown, so the public export (which drops a hidden one)
    // has no display reason to leave any out.
    enabledCompetitorFields: [
      'bowNumber', 'alternativeSailNumbers', 'entryNumber', 'tallyNumber', 'seed', 'initialFleet',
      'worldSailingId', 'boatName', 'boatClass', 'helm', 'owner', 'crewName', 'club', 'nationality',
      'gender', 'age', 'subdivision',
    ],
    multiPersonFields: ['crewName'],
    primaryPersonLabel: 'entrant',
    subdivisionAxes: [{ id: divisionAxisId, label: 'Division' }],
    customFields: [{ id: customFieldId, label: 'Rig' }],
    resultsColumns: [
      { key: 'boatName', title: 'Yacht', tables: ['standings'], showWhenEmpty: true },
      { key: `field:${customFieldId}` },
    ],
    categoryId: id(),
    archived: true,
    asPublished: false,
    source: 'sailwave',
    previousSeriesId: id(),
    displayOrder: 4,
    version: 12,
  };

  const fleet: Required<Fleet> = {
    id: echoFleetId,
    seriesId,
    name: 'Cruisers ECHO',
    displayOrder: 0,
    scoringSystem: 'echo',
    ratingLabel: 'ECHO TCF',
    echoAlpha: 0.3,
    nhcProfile: { name: 'Custom', alphaP: 0.2, alphaN: 0.1, alphaPX: 0.05, alphaNX: 0.03, sdOver: 2, sdUnder: 1.5, minFin: 4 },
    orcProfile: { option: 'CustomOption', kind: 'tot' },
    ratingVariant: 'non-spin',
    splitRoundId: id(),
    color: '#ffcc00',
    importGroups: ['Cruisers'],
    version: 3,
  };
  const scratchFleet: Fleet = {
    id: scratchFleetId,
    seriesId,
    name: 'Dinghies',
    displayOrder: 1,
    scoringSystem: 'scratch',
  };

  const competitor: Required<Competitor> = {
    id: fullCompetitorId,
    seriesId,
    fleetIds: [echoFleetId],
    sailNumber: 'IRL 1234',
    bowNumber: '12',
    alternativeSailNumbers: ['IRL 4321'],
    fleetSailNumbers: { [echoFleetId]: 'BOAT 7' },
    entryNumber: 'E-17',
    tallyNumber: 'T0017',
    seed: 2,
    initialFleet: 'Yellow',
    worldSailingId: 'IRLHM1',
    boatName: 'The Big Picture',
    boatClass: 'J/109',
    names: ['Helm McHelmington'],
    owners: ['Owen Owner'],
    helms: ['Hal Helm'],
    crewNames: ['Crew One', 'Crew Two'],
    clubs: ['HYC', 'NYC'],
    nationality: 'IRL',
    gender: 'F',
    age: 42,
    subdivisions: { [divisionAxisId]: 'Gold' },
    customFields: { [customFieldId]: 'Masthead' },
    createdAt: T0,
    ircTcc: 0.972,
    fixedTcf: 0.955,
    vprsTcc: 0.991,
    pyNumber: 1034,
    ytcNumber: 941,
    nhcStartingTcf: 0.95,
    echoStartingTcf: 0.97,
    ircCert: { certNumber: 'C-100', tcc: 0.972, nonSpinTcc: 0.951, variantApplied: 'spin', source: 'ircrating.org', sourceUpdatedAt: '2026-05-01', matchedBy: 'exact-sail', appliedAt: T0 },
    ircSecondaryTcc: 0.961,
    ircSecondaryCert: { certNumber: 'C-101', tcc: 0.961, appliedAt: T0 },
    orcCert: { record: { CertNo: 'O-1', SailNo: 'IRL 1234', APHT: 0.95, APHD: 651 }, expiryDate: '2026-12-31', vppYear: 2026, importedAt: T0 },
    excluded: true,
    version: 5,
  };
  const plainCompetitor: Competitor = {
    id: plainCompetitorId,
    seriesId,
    fleetIds: [scratchFleetId],
    sailNumber: '205',
    names: ['A. Sailor'],
    clubs: [],
    gender: '',
    age: null,
    createdAt: T0,
  };

  const race: Required<Race> = {
    id: race1Id,
    seriesId,
    raceNumber: 1,
    name: 'Round the Island',
    date: '2026-09-05',
    finishRecording: 'elapsed',
    lastFinisherTime: '14:30:00',
    discardPolicy: 'mustCount',
    pointsMultiplier: 2,
    conditions: { windSpeedMin: 8, windSpeedMax: 14, windDirection: 'SW', notes: 'Gusty' },
    officials: [{ id: id(), role: 'raceOfficer', name: 'R. Officer' }],
    raceSenseLinks: [{ regattaId: 'rs-1', regatta: 'Autumn', division: 'A', raceNumber: 1, fleetId: echoFleetId }],
    fleetChanges: [{ competitorId: plainCompetitorId, add: [echoFleetId] }],
    createdAt: T0,
    version: 2,
  };
  const race2: Race = {
    id: race2Id,
    seriesId,
    raceNumber: 2,
    name: null,
    date: '2026-09-12',
    createdAt: T0,
  };

  const raceStart: Required<RaceStart> = {
    id: id(),
    raceId: race1Id,
    fleetIds: [echoFleetId],
    startTime: '11:00:00',
    stage: 'qualifying',
    stageRaceNumber: 1,
    firstPlaceOffset: 3,
    distanceNm: 6.5,
    orcScoringWind: 10,
    courseLegs: [{ distanceNm: 1.5, bearingDeg: 45, windDirectionDeg: 220, windSpeedKts: 10, currentSpeedKts: 0.5, currentDirectionDeg: 90, name: 'Beat' }],
    course: { name: 'Course 3', legs: [{ distanceNm: 1.5, bearingDeg: 45 }], anchor: { lat: 53.4, lng: -6.07 }, north: 'magnetic', windDirectionDeg: 220, windSpeedKts: 10, legsEdited: true },
    orcOption: 'CustomOption',
    version: 4,
  };
  const scratchStart: RaceStart = {
    id: id(),
    raceId: race1Id,
    fleetIds: [scratchFleetId],
    startTime: '11:05:00',
  };

  const finish: Required<Finish> = {
    id: id(),
    raceId: race1Id,
    competitorId: fullCompetitorId,
    unknownSailNumber: '999',
    matchedOn: 'bow',
    enteredSailNumber: '12',
    sortOrder: 0,
    tiedWithPrevious: false,
    finishTime: '12:34:56',
    elapsedSecs: 5_696,
    laps: 2,
    trackData: { dtlAtStartM: 12.5, distanceKm: 11.2, maxSpeedKts: 8.4 },
    resultCode: 'RDG',
    startPresent: true,
    penaltyCode: 'SCP',
    penaltyOverride: 30,
    penaltyInPoints: true,
    penaltyLabel: 'Late declaration',
    penaltyOverrideByFleet: { [echoFleetId]: 2 },
    redressMethod: 'stated',
    redressExcludeRaceIds: [race2Id],
    redressIncludeRaceIds: [race2Id],
    redressIncludeAllLater: true,
    redressPoints: 4.5,
    redressPointsByFleet: { [echoFleetId]: 4 },
    version: 6,
  };
  const plainFinish: Finish = {
    id: id(),
    raceId: race1Id,
    competitorId: plainCompetitorId,
    sortOrder: 1,
    tiedWithPrevious: false,
    finishTime: '12:40:00',
    resultCode: null,
    startPresent: null,
    penaltyCode: null,
    penaltyOverride: null,
    redressMethod: null,
    redressExcludeRaceIds: null,
    redressIncludeRaceIds: null,
    redressIncludeAllLater: false,
    redressPoints: null,
  };

  const subSeries: Required<SubSeries> = {
    id: subSeriesId,
    seriesId,
    name: 'September',
    displayOrder: 1,
    raceIds: [race1Id, race2Id],
    fleetIds: [echoFleetId],
    raceFleetExclusions: [{ raceId: race2Id, fleetId: echoFleetId }],
    startingHandicapSource: 'continue',
    continueFromSubSeriesId: otherSubSeriesId,
    excludeDncOnlyCompetitors: true,
    competitorOverrides: [{ competitorId: plainCompetitorId, status: 'included' }],
    discards: { kind: 'countBest', countBest: 1 },
    version: 2,
  };
  const otherSubSeries: SubSeries = {
    id: otherSubSeriesId,
    seriesId,
    name: 'August',
    displayOrder: 0,
    raceIds: [race1Id],
  };

  const ratingOverride: Required<RaceRatingOverride> = {
    id: id(),
    raceId: race1Id,
    competitorId: fullCompetitorId,
    field: 'ircTcc',
    value: 0.981,
    certificate: 'secondary',
    version: 9,
  };

  return {
    series,
    fleets: [fleet, scratchFleet],
    competitors: [competitor, plainCompetitor],
    races: [race, race2],
    raceStarts: [raceStart, scratchStart],
    finishes: [finish, plainFinish],
    subSeries: [otherSubSeries, subSeries],
    ratingOverrides: [ratingOverride],
    full: { series, fleet, competitor, race, raceStart, finish, subSeries, ratingOverride },
  };
}
