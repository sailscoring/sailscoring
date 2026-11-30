import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { mergeOrcScoringOptions, orcCourseGapClause, orcFieldKind, orcScoringOptionsWouldChange, orcFleetProfile, orcOfficeName, orcOptionLabel, orcSelectableOptions, orcTotRating, parseOrcRmsJson } from '@/lib/orc-certificate';
import { scorePcsRace, type PcsAllowances } from '@/lib/orc-pcs';
import { calculateFleetStandings, calculateHandicapRaceScores } from '@/lib/scoring';
import type { Competitor, Finish, Fleet, OrcCertData, Race, RaceStart } from '@/lib/types';

// APHT values from the boats' real 2026 IRL certificates (see
// tests/fixtures/orc/): Impetuous (Corby 25) 0.9631, Mojo (J-80) 1.0089.
const impetuousCert: OrcCertData = {
  record: {
    RefNo: '051800048LU', YachtName: 'IMPETUOUS', Family: 'ORC', C_Type: 'CLUB',
    APHD: 623.0, APHT: 0.9631, IRL_5B_WL_M_TOT: 0.7841,
  },
  expiryDate: '2026-12-31T00:00:00.000Z',
  vppYear: 2026,
  importedAt: 0,
};
const mojoCert: OrcCertData = {
  record: {
    RefNo: '051800048F1', YachtName: 'MOJO', Family: 'ORC', C_Type: 'INTL',
    APHD: 594.7, APHT: 1.0089,
  },
  importedAt: 0,
};

const fleet: Fleet = { id: 'f1', seriesId: 's1', name: 'Class 2 ORC', displayOrder: 0, scoringSystem: 'orc' };

const baseComp = {
  seriesId: 's1', fleetIds: ['f1'], names: ['x'], clubs: [], gender: '' as const, age: null, createdAt: 0,
};
const impetuous: Competitor = { ...baseComp, id: 'imp', sailNumber: 'IRL 2507', orcCert: impetuousCert };
const mojo: Competitor = { ...baseComp, id: 'mojo', sailNumber: 'IRL 1551', orcCert: mojoCert };
const uncertified: Competitor = { ...baseComp, id: 'none', sailNumber: 'IRL 1' };

const races: Race[] = [{ id: 'r1', seriesId: 's1', raceNumber: 1, name: null, date: '2026-09-12', createdAt: 0 }];
const start: RaceStart = { id: 'rs1', raceId: 'r1', fleetIds: ['f1'], startTime: '14:00:00' };

const finish = (competitorId: string, sortOrder: number, finishTime: string): Finish => ({
  id: `r1-${competitorId}`, raceId: 'r1', competitorId, sortOrder, finishTime, resultCode: null,
  startPresent: true, penaltyCode: null, penaltyOverride: null, tiedWithPrevious: false,
  redressMethod: null, redressExcludeRaceIds: null, redressIncludeRaceIds: null,
  redressIncludeAllLater: false, redressPoints: null,
});

describe('ORC time-on-time scoring (APHT default)', () => {
  it('scores CT = APHT × ET, so a slower-rated boat can correct out ahead', () => {
    // Mojo crosses two minutes ahead; Impetuous wins on corrected time.
    const finishes = [finish('mojo', 1, '14:58:00'), finish('imp', 2, '15:00:00')];
    const result = calculateFleetStandings([fleet], [impetuous, mojo], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [start] });
    const standings = result.fleetStandings[0].standings;
    const byRank = [...standings].sort((a, b) => a.rank - b.rank).map((s) => s.competitor.id);
    expect(byRank).toEqual(['imp', 'mojo']);

    // Per-race arithmetic through the phase-A engine, with the applied-rating
    // map resolved exactly as calculateHandicapStandings resolves it.
    const tcfMap = new Map<string, number>();
    for (const c of [impetuous, mojo]) tcfMap.set(c.id, orcTotRating(c, fleet)!);
    const { scores } = calculateHandicapRaceScores(finishes, [impetuous, mojo], start, tcfMap, 'seriesEntries');
    const imp = scores.get('imp');
    const mojoScore = scores.get('mojo');
    expect(imp?.tcfApplied).toBe(0.9631);
    // CT rounds half-up to whole seconds (ORC rule 401.2, same as the engine's
    // existing convention): 3600 × 0.9631 = 3467.16 → 3467.
    expect(imp?.correctedTime).toBe(3467);
    // 3480 × 1.0089 = 3510.972 → 3511.
    expect(mojoScore?.correctedTime).toBe(3511);
  });

  it('rejects a competitor with no certificate as unrated', () => {
    const finishes = [finish('imp', 1, '15:00:00'), finish('none', 2, '15:01:00')];
    const result = calculateFleetStandings([fleet], [impetuous, uncertified], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [start] });
    const ids = result.fleetStandings[0].standings.map((s) => s.competitor.id);
    expect(ids).toContain('imp');
    expect(ids).not.toContain('none');
    expect(result.fleetStandings[0].rejections.some((r) => r.competitorId === 'none')).toBe(true);
  });
});

describe('ORC time-on-distance scoring (403.2)', () => {
  const todFleet: Fleet = { ...fleet, orcProfile: { option: 'APHD', kind: 'tod' } };

  it('rounds each allowance product, as ORC Scorer does, not the difference', () => {
    // The ZW manual's worked example (reference-docs:tool-manuals/zw/Manual-ZW-6.md):
    // fleet-lowest ToD 621.8; boat ToD 681.7, elapsed 00:46:51 = 2811 s,
    // course 5.15 NM. ZW rounds once: Δ 59.9 × 5.15 = 308.485 → CT
    // 2502.515 → 2503 s. ORC Scorer rounds each product, as ORC's PCS module
    // does: 681.7 × 5.15 = 3510.755 → 3511 and 621.8 × 5.15 = 3202.27 →
    // 3202, so CT = 2811 − 3511 + 3202 = 2502 s.
    const boats: Competitor[] = [
      { ...baseComp, id: 'scr', sailNumber: 'S1', orcCert: { record: { APHD: 621.8 }, importedAt: 0 } },
      { ...baseComp, id: 'b', sailNumber: 'S2', orcCert: { record: { APHD: 681.7 }, importedAt: 0 } },
    ];
    const start14: RaceStart = { ...start, distanceNm: 5.15 };
    const finishes = [finish('scr', 1, '14:40:00'), finish('b', 2, '14:46:51')];
    const tcfMap = new Map([['scr', 621.8], ['b', 681.7]]);
    const { scores } = calculateHandicapRaceScores(finishes, boats, start14, tcfMap, 'seriesEntries', {
      distanceNm: 5.15,
      scratchTod: 621.8,
    });
    // The scratch boat's CT is its elapsed time.
    expect(scores.get('scr')?.correctedTime).toBe(2400);
    expect(scores.get('b')?.correctedTime).toBe(2502);
    expect(scores.get('b')?.tcfApplied).toBe(681.7);
  });

  it('standings: corrects against the scratch boat over the start distance', () => {
    // APHD: Mojo 594.7 (scratch), Impetuous 623.0; a 3.24 NM course.
    // Mojo crosses first (ET 2151 → CT 2151); Impetuous ET 2209 −
    // 28.3 × 3.24 = 2117.308 → 2117 — wins on corrected time.
    const todStart: RaceStart = { ...start, startTime: '15:15:00', distanceNm: 3.24 };
    const finishes = [finish('mojo', 1, '15:50:51'), finish('imp', 2, '15:51:49')];
    const result = calculateFleetStandings([todFleet], [impetuous, mojo], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [todStart] });
    const byRank = [...result.fleetStandings[0].standings].sort((a, b) => a.rank - b.rank).map((s) => s.competitor.id);
    expect(byRank).toEqual(['imp', 'mojo']);
  });

  it('standings: the scratch boat is the fastest-rated boat that finished', () => {
    // A boat with a lower allowance than Mojo's retires, so Mojo is scratch
    // and its corrected time is its elapsed time.
    const fast: Competitor = { ...baseComp, id: 'fast', sailNumber: 'IRL 7720', orcCert: { record: { APHD: 548.2 }, importedAt: 0 } };
    const todStart: RaceStart = { ...start, startTime: '15:15:00', distanceNm: 3.24 };
    const { finishTime: _none, ...retired } = finish('fast', 3, '');
    const finishes: Finish[] = [
      finish('mojo', 1, '15:50:51'), finish('imp', 2, '15:51:49'),
      { ...retired, resultCode: 'RET' },
    ];
    const result = calculateFleetStandings([todFleet], [impetuous, mojo, fast], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [todStart] });
    const scores = result.fleetStandings[0].orcRaceScoresByRaceId!.get('r1')!;
    expect(scores.get('mojo')?.orc?.scratchTod).toBe(594.7);
    expect(scores.get('mojo')?.correctedTime).toBe(2151);
    expect(scores.get('fast')?.orc?.scratchTod).toBe(594.7);
  });

  it('standings: a recorded course length is scored to 0.01 NM', () => {
    // 3.244 NM is scored as 3.24, so the race is the one above.
    const todStart: RaceStart = { ...start, startTime: '15:15:00', distanceNm: 3.244 };
    const finishes = [finish('mojo', 1, '15:50:51'), finish('imp', 2, '15:51:49')];
    const result = calculateFleetStandings([todFleet], [impetuous, mojo], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [todStart] });
    const scores = result.fleetStandings[0].orcRaceScoresByRaceId!.get('r1')!;
    expect(scores.get('imp')?.orc?.distanceNm).toBe(3.24);
    expect(scores.get('imp')?.correctedTime).toBe(2117);
  });

  it('standings: a ToD race with no recorded distance scores nobody and reports the gap', () => {
    const finishes = [finish('mojo', 1, '15:50:51'), finish('imp', 2, '15:51:49')];
    const result = calculateFleetStandings([todFleet], [impetuous, mojo], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [{ ...start, startTime: '15:15:00' }] });
    // Scoring it on crossing order would publish a scratch race under an ORC
    // fleet's name, so it isn't scored at all.
    const entry = result.fleetStandings[0];
    expect(entry.raceGaps).toEqual([{ raceId: 'r1', fleetId: todFleet.id, reason: 'orc_course_missing', option: 'APHD' }]);
    expect(entry.standings.every((s) => s.raceRanks[0] === null)).toBe(true);
  });

  it('a race waiting on its course is left out of the standings, not scored DNC', () => {
    const races2 = [
      races[0],
      { id: 'r2', seriesId: 's1', raceNumber: 2, name: null, date: '2026-09-19', createdAt: 0 },
    ];
    const scored: RaceStart = { ...start, id: 'rs2', raceId: 'r2', startTime: '15:15:00', distanceNm: 3.24 };
    const finishes = [
      // Race 1 has the finishes but no course; race 2 is scored normally.
      finish('mojo', 1, '15:50:51'), finish('imp', 2, '15:51:49'),
      { ...finish('mojo', 1, '15:50:51'), id: 'r2-mojo', raceId: 'r2' },
      { ...finish('imp', 2, '15:51:49'), id: 'r2-imp', raceId: 'r2' },
    ];
    const result = calculateFleetStandings(
      [todFleet],
      [impetuous, mojo],
      races2,
      finishes,
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [{ ...start, startTime: '15:15:00' }, scored],
      },
    );
    const entry = result.fleetStandings[0];
    for (const s of entry.standings) {
      // Scoring it would hand a DNC to boats that sailed and finished.
      expect(s.racePoints[0]).toBe(0);
      expect(s.raceCodes[0]).toBeNull();
      expect(s.raceExcluded[0]).toBe(true);
      expect(s.raceNotScored?.[0]).toBe(true);
      // The scored race is untouched, and the totals are its scores alone.
      expect(s.raceNotScored?.[1]).toBe(false);
      expect(s.totalPoints).toBe(s.racePoints[1]);
    }
  });

  it('a fleet that sailed none of the race reports no gap, however missing the course', () => {
    // The offshore-league shape: one start sequence covers every class, the
    // early classes finish, and a class that has entered nothing yet is not
    // waiting on the course — the race doesn't count for it either way.
    const ns4: Fleet = { ...todFleet, id: 'f2', name: 'Non-Spinnaker Class 4 ORC' };
    const ns4Boat: Competitor = { ...baseComp, id: 'ns4a', fleetIds: ['f2'], sailNumber: 'IRL 9', orcCert: mojoCert };
    const sharedStart: RaceStart = { ...start, fleetIds: ['f1', 'f2'], startTime: '15:15:00' };
    const finishes = [finish('mojo', 1, '15:50:51'), finish('imp', 2, '15:51:49')];
    const result = calculateFleetStandings(
      [todFleet, ns4],
      [impetuous, mojo, ns4Boat],
      races,
      finishes,
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [sharedStart],
      },
    );
    const sailed = result.fleetStandings.find((f) => f.fleet.id === 'f1')!;
    const didNot = result.fleetStandings.find((f) => f.fleet.id === 'f2')!;
    expect(sailed.raceGaps.map((g) => g.reason)).toEqual(['orc_course_missing']);
    expect(didNot.raceGaps).toEqual([]);
  });

  it('a race with nothing entered in it yet still says the course is missing', () => {
    // Not the same as the fleet sitting out a race that happened: the scorer
    // has laid a start and not yet a course, and nobody has finished anything.
    // That is unstarted work, and the moment the warning is worth having.
    const result = calculateFleetStandings(
      [todFleet],
      [impetuous, mojo],
      races,
      [],
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [{ ...start, startTime: '15:15:00' }],
      },
    );
    expect(result.fleetStandings[0].raceGaps.map((g) => g.reason)).toEqual(['orc_course_missing']);
  });

  it('a certificate lacking the ToD field leaves the boat unrated', () => {
    const noField: Competitor = { ...baseComp, id: 'nf', sailNumber: 'X', orcCert: { record: { APHT: 0.95 }, importedAt: 0 } };
    const todStart: RaceStart = { ...start, distanceNm: 3.24 };
    const result = calculateFleetStandings([todFleet], [impetuous, noField], races, [finish('imp', 1, '15:00:00')], { discardThresholds: [], codes: 'seriesEntries', raceStarts: [todStart] });
    expect(result.fleetStandings[0].rejections.some((r) => r.competitorId === 'nf')).toBe(true);
  });
});

describe('ORC Performance Curve Scoring in the standings engine', () => {
  // Real certificates with the full allowance matrix.
  const { rms } = parseOrcRmsJson(
    readFileSync(join(process.cwd(), 'tests/fixtures/orc/downrms-irl-sample.json'), 'utf-8'),
  );
  const certComp = (id: string, sail: string, yachtName: string): Competitor => ({
    ...baseComp,
    id,
    sailNumber: sail,
    orcCert: { record: rms.find((r) => r.YachtName === yachtName)!, importedAt: 0 },
  });
  const impFull = certComp('imp', 'IRL 2507', 'IMPETUOUS');
  const mojoFull = certComp('mojo', 'IRL 1551', 'MOJO');
  const pcsFleet: Fleet = { ...fleet, orcProfile: { option: 'WL', kind: 'pcs' } };
  const pcsStart: RaceStart = { ...start, distanceNm: 3.9 };
  const finishes = [finish('mojo', 1, '14:56:30'), finish('imp', 2, '14:58:00')];

  it('per-race scores match the PCS module, scratch anchored at its elapsed time', () => {
    const result = calculateFleetStandings([pcsFleet], [impFull, mojoFull], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [pcsStart] });
    const entry = result.fleetStandings[0];
    const scores = entry.orcRaceScoresByRaceId?.get('r1');
    expect(scores).toBeDefined();

    // The same race scored by the module directly must agree exactly.
    const reference = scorePcsRace({
      course: { model: 'WL', distanceNm: 3.9 },
      boats: [
        { id: 'imp', allowances: impFull.orcCert!.record.Allowances as PcsAllowances, elapsedSeconds: 3480 },
        { id: 'mojo', allowances: mojoFull.orcCert!.record.Allowances as PcsAllowances, elapsedSeconds: 3390 },
      ],
    });
    for (const id of ['imp', 'mojo'] as const) {
      const want = reference.boats.find((b) => b.id === id)!;
      const got = scores!.get(id)!;
      expect(got.correctedTime).toBe(want.correctedSeconds);
      expect(got.tcfApplied).toBeCloseTo(want.todAtScoringWind, 9);
      expect(got.orc?.impliedWind).toBeCloseTo(want.impliedWind!, 9);
      expect(got.orc?.scoringWind).toBeCloseTo(reference.scoringWind, 9);
      expect(got.orc?.courseModel).toBe('WL');
    }
    // The scratch boat's corrected time is its elapsed time.
    const scratchId = reference.scratchBoatId!;
    const scratchScore = scores!.get(scratchId)!;
    expect(scratchScore.correctedTime).toBe(scratchScore.elapsedTime);
  });

  it('the start-level scoring-wind override (402.12) is applied and flagged', () => {
    const overridden: RaceStart = { ...pcsStart, orcScoringWind: 12 };
    const result = calculateFleetStandings([pcsFleet], [impFull, mojoFull], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [overridden] });
    const scores = result.fleetStandings[0].orcRaceScoresByRaceId?.get('r1');
    const imp = scores?.get('imp');
    expect(imp?.orc?.scoringWind).toBe(12);
    expect(imp?.orc?.scoringWindOverridden).toBe(true);
  });

  it('a PCS race with no recorded distance scores nobody and reports the gap', () => {
    const result = calculateFleetStandings([pcsFleet], [impFull, mojoFull], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [start] });
    const entry = result.fleetStandings[0];
    expect(entry.raceGaps.map((g) => g.reason)).toEqual(['orc_course_missing']);
    expect(entry.standings.every((s) => s.raceRanks[0] === null)).toBe(true);
  });

  it('scores a constructed course from the start legs, matching the module', () => {
    const ccFleet: Fleet = { ...fleet, orcProfile: { option: 'CC', kind: 'pcs' } };
    // The ORC Race Management Guide's sample constructed course, 8.11 NM.
    const legs = [
      { distanceNm: 2.09, bearingDeg: 162, windDirectionDeg: 160 },
      { distanceNm: 0.06, bearingDeg: 60, windDirectionDeg: 155 },
      { distanceNm: 1.91, bearingDeg: 340, windDirectionDeg: 155 },
      { distanceNm: 1.89, bearingDeg: 161, windDirectionDeg: 160 },
      { distanceNm: 0.06, bearingDeg: 60, windDirectionDeg: 160 },
      { distanceNm: 1.91, bearingDeg: 340, windDirectionDeg: 160 },
      { distanceNm: 0.19, bearingDeg: 316, windDirectionDeg: 160 },
    ];
    const ccStart: RaceStart = { ...start, courseLegs: legs };
    // Elapsed: Impetuous 1:28:11, Mojo 1:26:30 (the parity fixture's times).
    const ccFinishes = [finish('mojo', 1, '15:26:30'), finish('imp', 2, '15:28:11')];
    const ccStartTimed = { ...ccStart, startTime: '14:00:00' };
    const result = calculateFleetStandings([ccFleet], [impFull, mojoFull], races, ccFinishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [ccStartTimed] });
    const scores = result.fleetStandings[0].orcRaceScoresByRaceId?.get('r1');
    expect(scores).toBeDefined();

    const reference = scorePcsRace({
      course: { legs: legs.map((l) => ({ distanceNm: l.distanceNm, courseDeg: l.bearingDeg, windDirectionDeg: l.windDirectionDeg })) },
      boats: [
        { id: 'imp', allowances: impFull.orcCert!.record.Allowances as PcsAllowances, elapsedSeconds: 5291 },
        { id: 'mojo', allowances: mojoFull.orcCert!.record.Allowances as PcsAllowances, elapsedSeconds: 5190 },
      ],
    });
    for (const id of ['imp', 'mojo'] as const) {
      const want = reference.boats.find((b) => b.id === id)!;
      const got = scores!.get(id)!;
      expect(got.correctedTime).toBe(want.correctedSeconds);
      expect(got.orc?.impliedWind).toBeCloseTo(want.impliedWind!, 9);
      expect(got.orc?.courseModel).toBe('CC');
      expect(got.orc?.distanceNm).toBeCloseTo(8.11, 9);
    }
  });

  it('a constructed course is weighted by its legs as measured and scored over their sum to 0.01 NM', () => {
    const ccFleet: Fleet = { ...fleet, orcProfile: { option: 'CC', kind: 'pcs' } };
    // Three 0.506 NM legs: 1.518 NM, recorded as 1.52 (rule 401.3). Rounding
    // each leg first would make it 1.53.
    const legs = [
      { distanceNm: 0.506, bearingDeg: 162, windDirectionDeg: 160 },
      { distanceNm: 0.506, bearingDeg: 340, windDirectionDeg: 160 },
      { distanceNm: 0.506, bearingDeg: 60, windDirectionDeg: 160 },
    ];
    const ccFinishes = [finish('mojo', 1, '14:15:30'), finish('imp', 2, '14:16:11')];
    const result = calculateFleetStandings(
      [ccFleet],
      [impFull, mojoFull],
      races,
      ccFinishes,
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [{ ...start, startTime: '14:00:00', courseLegs: legs }],
      },
    );
    const scores = result.fleetStandings[0].orcRaceScoresByRaceId!.get('r1')!;
    const reference = scorePcsRace({
      course: {
        legs: legs.map((l) => ({ distanceNm: l.distanceNm, courseDeg: l.bearingDeg, windDirectionDeg: l.windDirectionDeg })),
        distanceNm: 1.52,
      },
      boats: [
        { id: 'imp', allowances: impFull.orcCert!.record.Allowances as PcsAllowances, elapsedSeconds: 971 },
        { id: 'mojo', allowances: mojoFull.orcCert!.record.Allowances as PcsAllowances, elapsedSeconds: 930 },
      ],
    });
    for (const id of ['imp', 'mojo'] as const) {
      const want = reference.boats.find((b) => b.id === id)!;
      const got = scores.get(id)!;
      expect(got.orc?.distanceNm).toBe(1.52);
      expect(got.correctedTime).toBe(want.correctedSeconds);
      expect(got.orc?.impliedWind).toBeCloseTo(want.impliedWind!, 9);
    }
  });

  it('adding legs leaves no floating-point noise in the course length', () => {
    // 0.67 + 0.5 + 0.52 + 0.85 is 2.5400000000000005 in floating point.
    const legs = [0.67, 0.5, 0.52, 0.85].map((distanceNm, i) => ({
      distanceNm, bearingDeg: [317, 187, 89, 239][i], windDirectionDeg: 315, windSpeedKts: 14,
    }));
    const result = calculateFleetStandings(
      [{ ...fleet, orcProfile: { option: 'CC_TOD', kind: 'tod' } }],
      [impFull, mojoFull],
      races,
      [finish('mojo', 1, '14:25:30'), finish('imp', 2, '14:26:11')],
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [{ ...start, startTime: '14:00:00', courseLegs: legs }],
      },
    );
    const scores = result.fleetStandings[0].orcRaceScoresByRaceId!.get('r1')!;
    expect(scores.get('imp')?.orc?.distanceNm).toBe(2.54);
  });

  it('a recorded course length is scored to 0.01 NM', () => {
    const result = calculateFleetStandings(
      [pcsFleet],
      [impFull, mojoFull],
      races,
      finishes,
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [{ ...pcsStart, distanceNm: 3.896 }],
      },
    );
    const scores = result.fleetStandings[0].orcRaceScoresByRaceId!.get('r1')!;
    expect(scores.get('imp')?.orc?.distanceNm).toBe(3.9);
  });

  it('a constructed-course race with no recorded legs scores nobody and reports the gap', () => {
    const ccFleet: Fleet = { ...fleet, orcProfile: { option: 'CC', kind: 'pcs' } };
    // A distance alone is not a constructed course.
    const result = calculateFleetStandings([ccFleet], [impFull, mojoFull], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [pcsStart] });
    const entry = result.fleetStandings[0];
    expect(entry.raceGaps).toEqual([{ raceId: 'r1', fleetId: ccFleet.id, reason: 'orc_course_missing', option: 'CC' }]);
    expect(entry.standings.every((s) => s.raceRanks[0] === null)).toBe(true);
  });

  it('a certificate without the allowance matrix is rejected on a PCS fleet', () => {
    const bare: Competitor = { ...baseComp, id: 'bare', sailNumber: 'X', orcCert: { record: { APHT: 0.95 }, importedAt: 0 } };
    const result = calculateFleetStandings([pcsFleet], [impFull, bare], races, [finish('imp', 1, '14:58:00')], { discardThresholds: [], codes: 'seriesEntries', raceStarts: [pcsStart] });
    expect(result.fleetStandings[0].rejections.some((r) => r.competitorId === 'bare')).toBe(true);
  });
});

describe("ORC constructed course at the recorded wind (ORC Scorer's ToT/ToD - Constructed)", () => {
  /**
   * Parity against ORC Scorer itself, not just against the PCS module: a
   * real published race, scored by ORC on the constructed course below at
   * the 9 kt its own course table records on every leg, with the resulting
   * allowance applied time-on-time. The fixture carries that page's boats,
   * legs, finish times, ratings and corrected times, and the boats' own
   * certificates as the ORC database serves them.
   */
  interface CorkFixture {
    startTime: string;
    windSpeedKts: number;
    windDirectionDeg: number;
    distanceNm: number;
    legs: Array<{ distanceNm: number; bearingDeg: number }>;
    boats: Array<{
      sailNumber: string;
      boatName: string;
      finishTime: string;
      published: { place: number; tot: number; correctedTime: string };
      allowances: Record<string, unknown>;
    }>;
  }
  const cork: CorkFixture = JSON.parse(
    readFileSync(join(process.cwd(), 'tests/fixtures/orc/orc-scorer-cork-tot-constructed.json'), 'utf-8'),
  );
  const corkLegs = cork.legs.map((leg) => ({
    distanceNm: leg.distanceNm,
    bearingDeg: leg.bearingDeg,
    windDirectionDeg: cork.windDirectionDeg,
    windSpeedKts: cork.windSpeedKts,
  }));
  const corkCompetitors: Competitor[] = cork.boats.map((boat) => ({
    ...baseComp,
    id: boat.sailNumber,
    sailNumber: boat.sailNumber,
    boatName: boat.boatName,
    orcCert: { record: { YachtName: boat.boatName, Allowances: boat.allowances }, importedAt: 0 },
  }));
  const corkFinishes = cork.boats.map((boat, i) => finish(boat.sailNumber, i, boat.finishTime));
  const corkStart: RaceStart = {
    ...start, startTime: cork.startTime, courseLegs: corkLegs,
  };
  const corkFleet = (option: 'CC_TOT' | 'CC_TOD'): Fleet => ({
    ...fleet,
    orcProfile: { option, kind: option === 'CC_TOT' ? 'tot' : 'tod' },
  });

  it("reproduces ORC Scorer's published ratings, corrected times and order", () => {
    const result = calculateFleetStandings(
      [corkFleet('CC_TOT')],
      corkCompetitors,
      races,
      corkFinishes,
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [corkStart],
      },
    );
    const entry = result.fleetStandings[0];
    expect(entry.raceGaps).toEqual([]);
    const scores = entry.orcRaceScoresByRaceId!.get('r1')!;

    for (const boat of cork.boats) {
      const got = scores.get(boat.sailNumber)!;
      // ORC publishes the rating to 4 dp; ours must round to the same.
      expect(got.tcfApplied!.toFixed(4), boat.boatName).toBe(boat.published.tot.toFixed(4));
      const [h, m, sec] = boat.published.correctedTime.split(':').map(Number);
      expect(got.correctedTime, boat.boatName).toBe(h * 3600 + m * 60 + sec);
      // The wind is the course record, so no implied wind is claimed.
      expect(got.orc?.windRecorded).toBe(true);
      expect(got.orc?.impliedWind).toBeUndefined();
      expect(got.orc?.scoringWind).toBeCloseTo(cork.windSpeedKts, 9);
      expect(got.orc?.totApplied).toBeCloseTo(got.tcfApplied!, 9);
      // 600 / the course allowance is the rating, per rule 403.3, to 4 dp.
      expect(got.orc!.totApplied).toBe(Math.round((600 / got.orc!.todApplied!) * 1e4) / 1e4);
      // Time-on-time anchors on nothing, so there is no scratch allowance.
      expect(got.orc?.scratchTod).toBeUndefined();
    }
    // And the order, which is the point: it is not the order performance
    // curves give these same finishes.
    expect([...entry.standings].sort((a, b) => a.rank - b.rank).map((s) => s.competitor.boatName))
      .toEqual(cork.boats.map((b) => b.boatName));
    expect(scores.get(cork.boats[0].sailNumber)!.orc?.distanceNm).toBeCloseTo(cork.distanceNm, 9);
  });

  it('applies the rating to 4 dp, as ORC Scorer publishes it (rhtld R2)', () => {
    const r2: Omit<CorkFixture, 'windSpeedKts' | 'windDirectionDeg' | 'distanceNm' | 'legs'> & {
      legs: Array<{ distanceNm: number; bearingDeg: number; windDirectionDeg: number; windSpeedKts: number }>;
    } = JSON.parse(
      readFileSync(join(process.cwd(), 'tests/fixtures/orc/orc-scorer-cork-tot-constructed-r2.json'), 'utf-8'),
    );
    const competitors: Competitor[] = r2.boats.map((boat) => ({
      ...baseComp,
      id: boat.sailNumber,
      sailNumber: boat.sailNumber,
      boatName: boat.boatName,
      orcCert: { record: { YachtName: boat.boatName, Allowances: boat.allowances }, importedAt: 0 },
    }));
    const result = calculateFleetStandings(
      [corkFleet('CC_TOT')],
      competitors,
      races,
      r2.boats.map((boat, i) => finish(boat.sailNumber, i, boat.finishTime)),
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [{ ...start, startTime: r2.startTime, courseLegs: r2.legs }],
      },
    );
    const scores = result.fleetStandings[0].orcRaceScoresByRaceId!.get('r1')!;
    for (const boat of r2.boats) {
      const got = scores.get(boat.sailNumber)!;
      expect(got.tcfApplied, boat.boatName).toBe(boat.published.tot);
      const [h, m, sec] = boat.published.correctedTime.split(':').map(Number);
      expect(got.correctedTime, boat.boatName).toBe(h * 3600 + m * 60 + sec);
    }
    // Miss Whiplash's 600 / ToD is 1.1281542: 2360 s × 1.1281542 = 2662.44
    // would round to 2662, where 2360 × 1.1282 = 2662.55 gives the 2663 ORC
    // Scorer published.
    const whiplash = scores.get('IRL 5435')!;
    expect(600 / whiplash.orc!.todApplied!).toBeCloseTo(1.1281542, 6);
    expect(whiplash.correctedTime).toBe(2663);
  });

  it('performance curves over the same course and finishes rank the fleet differently', () => {
    const pcs = calculateFleetStandings(
      [{ ...fleet, orcProfile: { option: 'CC', kind: 'pcs' } }],
      corkCompetitors,
      races,
      corkFinishes,
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [{ ...corkStart, courseLegs: corkLegs.map(({ windSpeedKts: _drop, ...leg }) => leg) }],
      },
    );
    const order = [...pcs.fleetStandings[0].standings]
      .sort((a, b) => a.rank - b.rank)
      .map((s) => s.competitor.boatName);
    expect(order).not.toEqual(cork.boats.map((b) => b.boatName));
  });

  it('the time-on-distance form corrects against the scratch allowance over the course', () => {
    const result = calculateFleetStandings(
      [corkFleet('CC_TOD')],
      corkCompetitors,
      races,
      corkFinishes,
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [corkStart],
      },
    );
    const scores = result.fleetStandings[0].orcRaceScoresByRaceId!.get('r1')!;
    const calcs = [...scores.values()].map((s) => s.orc!);
    const scratchTod = Math.min(...calcs.map((c) => c.todApplied!));
    for (const calc of calcs) {
      // The rating applied is the allowance itself, not 600 over it.
      expect(calc.scratchTod).toBeCloseTo(scratchTod, 9);
      expect(calc.totApplied).toBeUndefined();
    }
    // The scratch boat's corrected time is its elapsed time.
    const scratch = [...scores.values()].find((s) => s.orc!.todApplied === scratchTod)!;
    expect(scratch.correctedTime).toBe(scratch.elapsedTime);
  });

  it('a leg with no wind speed leaves the race unscored and reports the gap', () => {
    const short = corkLegs.map((leg, i) => (i === 3 ? { ...leg, windSpeedKts: undefined } : leg));
    const result = calculateFleetStandings(
      [corkFleet('CC_TOT')],
      corkCompetitors,
      races,
      corkFinishes,
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [{ ...corkStart, courseLegs: short }],
      },
    );
    const entry = result.fleetStandings[0];
    expect(entry.raceGaps).toEqual([
      { raceId: 'r1', fleetId: fleet.id, reason: 'orc_course_missing', option: 'CC_TOT' },
    ]);
    expect(entry.standings.every((s) => s.raceRanks[0] === null)).toBe(true);
  });

  it('the rule 402.12 override does not touch a wind that was recorded', () => {
    const result = calculateFleetStandings(
      [corkFleet('CC_TOT')],
      corkCompetitors,
      races,
      corkFinishes,
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [{ ...corkStart, orcScoringWind: 20 }],
      },
    );
    const scores = result.fleetStandings[0].orcRaceScoresByRaceId!.get('r1')!;
    for (const boat of cork.boats) {
      const got = scores.get(boat.sailNumber)!;
      expect(got.orc?.scoringWind).toBeCloseTo(cork.windSpeedKts, 9);
      expect(got.orc?.scoringWindOverridden).toBeUndefined();
      expect(got.tcfApplied!.toFixed(4)).toBe(boat.published.tot.toFixed(4));
    }
  });

  it('a boat with no allowance matrix is unrated on a recorded-wind fleet', () => {
    const bare: Competitor = {
      ...baseComp, id: 'bare', sailNumber: 'X',
      orcCert: { record: { APHT: 0.95 }, importedAt: 0 },
    };
    const result = calculateFleetStandings(
      [corkFleet('CC_TOT')],
      [...corkCompetitors, bare],
      races,
      corkFinishes,
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [corkStart],
      },
    );
    expect(result.fleetStandings[0].rejections.some((r) => r.competitorId === 'bare')).toBe(true);
  });

  it('a start can name the option for one race, leaving the fleet on curves', () => {
    const perRace: RaceStart = { ...corkStart, orcOption: 'CC_TOT' };
    const result = calculateFleetStandings(
      [{ ...fleet, orcProfile: { option: 'CC', kind: 'pcs' } }],
      corkCompetitors,
      races,
      corkFinishes,
      {
        discardThresholds: [],
        codes: 'seriesEntries',
        raceStarts: [perRace],
      },
    );
    const scores = result.fleetStandings[0].orcRaceScoresByRaceId!.get('r1')!;
    const got = scores.get(cork.boats[0].sailNumber)!;
    expect(got.orc?.option).toBe('CC_TOT');
    expect(got.orc?.windRecorded).toBe(true);
    expect(got.tcfApplied!.toFixed(4)).toBe(cork.boats[0].published.tot.toFixed(4));
  });
});

describe('ORC wind-band selection (per-start option)', () => {
  const { rms } = parseOrcRmsJson(
    readFileSync(join(process.cwd(), 'tests/fixtures/orc/downrms-irl-sample.json'), 'utf-8'),
  );
  const certComp = (id: string, sail: string, yachtName: string): Competitor => ({
    ...baseComp,
    id,
    sailNumber: sail,
    orcCert: { record: rms.find((r) => r.YachtName === yachtName)!, importedAt: 0 },
  });
  const impFull = certComp('imp', 'IRL 2507', 'IMPETUOUS');
  const mojoFull = certComp('mojo', 'IRL 1551', 'MOJO');
  // Mojo 14:58:00 (ET 3480), Impetuous 15:00:00 (ET 3600).
  const finishes = [finish('mojo', 1, '14:58:00'), finish('imp', 2, '15:00:00')];

  function rankOrder(fleetUnderTest: Fleet, raceStart: RaceStart): string[] {
    const result = calculateFleetStandings([fleetUnderTest], [impFull, mojoFull], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [raceStart] });
    return [...result.fleetStandings[0].standings].sort((a, b) => a.rank - b.rank).map((s) => s.competitor.id);
  }

  it('the start-selected band replaces the fleet option and can flip the race', () => {
    // Default APHT (Imp 0.9631, Mojo 1.0089): Impetuous wins 3467 to 3511.
    expect(rankOrder(fleet, start)).toEqual(['imp', 'mojo']);
    // The IRL five-band W/L Medium band (Imp 0.8211, Mojo 0.8383): Mojo
    // corrects to 2917 against Impetuous's 2956 — the band flips the race.
    const banded: RaceStart = { ...start, orcOption: 'IRL_5B_WL_M_TOT' };
    expect(rankOrder(fleet, banded)).toEqual(['mojo', 'imp']);
    // The audit block names the applied band.
    const result = calculateFleetStandings([fleet], [impFull, mojoFull], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [banded] });
    const score = result.fleetStandings[0].orcRaceScoresByRaceId?.get('r1')?.get('imp');
    expect(score?.orc?.option).toBe('IRL_5B_WL_M_TOT');
    expect(score?.tcfApplied).toBe(0.8211);
  });

  it('an option of another kind switches the race to that method', () => {
    // A ToD option on a ToT-default fleet scores the race time-on-distance —
    // the option decides the method, not the fleet default.
    const todStart: RaceStart = { ...start, distanceNm: 3.9, orcOption: 'IRL_5B_WL_M_TOD' };
    const result = calculateFleetStandings([fleet], [impFull, mojoFull], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [todStart] });
    const imp = result.fleetStandings[0].orcRaceScoresByRaceId?.get('r1')?.get('imp');
    expect(imp?.orc?.option).toBe('IRL_5B_WL_M_TOD');
    expect(imp?.tcfApplied).toBe(impFull.orcCert!.record.IRL_5B_WL_M_TOD as number);
    expect(imp?.orc?.distanceNm).toBe(3.9);
  });

  it('a race switched to time-on-distance without a course distance scores nobody', () => {
    const mismatched: RaceStart = { ...start, orcOption: 'IRL_5B_WL_M_TOD' };
    const result = calculateFleetStandings([fleet], [impFull, mojoFull], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [mismatched] });
    const entry = result.fleetStandings[0];
    expect(entry.raceGaps.map((g) => g.option)).toEqual(['IRL_5B_WL_M_TOD']);
    expect(entry.standings.every((s) => s.raceRanks[0] === null)).toBe(true);
  });

  it('a time-on-distance fleet takes ToD bands, scratch per race', () => {
    const todFleet: Fleet = { ...fleet, orcProfile: { option: 'APHD', kind: 'tod' } };
    const banded: RaceStart = { ...start, distanceNm: 3.9, orcOption: 'IRL_5B_WL_M_TOD' };
    const result = calculateFleetStandings([todFleet], [impFull, mojoFull], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [banded] });
    const scores = result.fleetStandings[0].orcRaceScoresByRaceId?.get('r1');
    const imp = scores?.get('imp');
    expect(imp?.orc?.option).toBe('IRL_5B_WL_M_TOD');
    // The band's own values set the per-race scratch allowance.
    const impTod = impFull.orcCert!.record.IRL_5B_WL_M_TOD as number;
    const mojoTod = mojoFull.orcCert!.record.IRL_5B_WL_M_TOD as number;
    expect(imp?.orc?.scratchTod).toBe(Math.min(impTod, mojoTod));
    expect(imp?.tcfApplied).toBe(impTod);
  });

  it('orcSelectableOptions discovers band fields from the stored certificates', () => {
    const options = orcSelectableOptions([impFull, mojoFull]);
    const byOption = new Map(options.map((o) => [o.option, o.kind]));
    expect(byOption.get('IRL_5B_WL_M_TOT')).toBe('tot');
    expect(byOption.get('IRL_5B_WL_M_TOD')).toBe('tod');
    expect(byOption.get('TN_Inshore_Low')).toBe('tot');
    expect(byOption.get('TND_Inshore_Low')).toBe('tod');
    expect(byOption.has('APHT')).toBe(false);
    expect(byOption.has('YachtName')).toBe(false);
  });

  it('offers only the options the catalog names, so one office\'s list stays that office\'s', () => {
    // An Irish certificate carries every other country's national fields too,
    // so discovery alone offers a scorer here several hundred options of
    // which only a fraction are any of their business (#602).
    const { scoringOptions } = parseOrcRmsJson(
      readFileSync(join(process.cwd(), 'tests/fixtures/orc/downrms-irl-sample.json'), 'utf-8'),
    );
    const catalog = mergeOrcScoringOptions(undefined, scoringOptions);
    const discovered = orcSelectableOptions([impFull, mojoFull]);
    const offered = orcSelectableOptions([impFull, mojoFull], catalog);
    expect(offered.length).toBeLessThan(discovered.length);
    for (const o of offered) expect(catalog[o.option]).toBeDefined();
  });

  it('offers a national office\'s options only where that office issued a certificate', () => {
    // The stored catalog can name other offices' options too, and an Irish
    // certificate carries values for them, so it is the certificates' issuer
    // that decides.
    const { scoringOptions } = parseOrcRmsJson(
      readFileSync(join(process.cwd(), 'tests/fixtures/orc/downrms-irl-sample.json'), 'utf-8'),
    );
    const catalog = mergeOrcScoringOptions(undefined, [
      ...scoringOptions,
      { CountryId: 'USA', Kind: 'TOT', Fieldname: 'US_APH_TOT', Name: 'All Purpose' },
    ]);
    expect(impFull.orcCert!.record.US_APH_TOT).toBeGreaterThan(0);
    const irish = orcSelectableOptions([impFull, mojoFull], catalog).map((o) => o.option);
    expect(irish).not.toContain('US_APH_TOT');
    expect(irish).toContain('IRL_5B_WL_M_TOT');

    // A visiting boat's certificate brings its office's options with it.
    const visitor: Competitor = {
      ...mojoFull,
      id: 'visitor',
      orcCert: { ...mojoFull.orcCert!, record: { ...mojoFull.orcCert!.record, NatAuth: 'USA' } },
    };
    expect(orcSelectableOptions([impFull, visitor], catalog).map((o) => o.option)).toContain('US_APH_TOT');

    // Certificates that don't name their issuer narrow nothing.
    const unnamed = [impFull, mojoFull].map((c) => ({
      ...c,
      orcCert: { ...c.orcCert!, record: { ...c.orcCert!.record, NatAuth: undefined } },
    }));
    expect(orcSelectableOptions(unnamed, catalog).map((o) => o.option)).toContain('US_APH_TOT');
  });

  it('names an issuing office by its country', () => {
    expect(orcOfficeName('IRL')).toBe('Ireland');
    expect(orcOfficeName('ZZZ')).toBe('ZZZ');
  });

  it('lists every time-on-time option before any time-on-distance one, so twins are not neighbours', () => {
    const { scoringOptions } = parseOrcRmsJson(
      readFileSync(join(process.cwd(), 'tests/fixtures/orc/downrms-irl-sample.json'), 'utf-8'),
    );
    const catalog = mergeOrcScoringOptions(undefined, scoringOptions);
    const irish = orcSelectableOptions([impFull, mojoFull], catalog)
      .filter((o) => catalog[o.option]?.countryId === 'IRL');
    const kinds = irish.map((o) => o.kind);
    expect(kinds.indexOf('tod')).toBeGreaterThan(kinds.lastIndexOf('tot'));
  });

  it('names an option the way the certificate does', () => {
    const { scoringOptions } = parseOrcRmsJson(
      readFileSync(join(process.cwd(), 'tests/fixtures/orc/downrms-irl-sample.json'), 'utf-8'),
    );
    const catalog = mergeOrcScoringOptions(undefined, scoringOptions);
    // The name alone is ambiguous across kinds — the same name covers the
    // ToD and the ToT field — so the label carries how it is applied.
    expect(orcOptionLabel('APHD', catalog)).toContain('time-on-distance');
    expect(orcOptionLabel('APHT', catalog)).toContain('time-on-time');
    // An option the catalog doesn't cover keeps its field name, which is all
    // there is to say about it.
    expect(orcOptionLabel('XX_MADE_UP_TOT', catalog)).toBe('XX_MADE_UP_TOT');
    // And with no catalog at all, everything reads as it did before.
    expect(orcOptionLabel('IRL_5B_WL_M_TOT')).toBe('IRL_5B_WL_M_TOT');
  });

  it('says why a race waits for its course, naming the option and its kind', () => {
    const { scoringOptions } = parseOrcRmsJson(
      readFileSync(join(process.cwd(), 'tests/fixtures/orc/downrms-irl-sample.json'), 'utf-8'),
    );
    const catalog = mergeOrcScoringOptions(undefined, scoringOptions);
    // A time-on-distance option picked for its time-on-time twin is the
    // likeliest cause, so the kind is in the sentence, and the start is
    // named by its gun time.
    expect(orcCourseGapClause('IRL_5B_WL_LM_TOD', catalog, '12:38:00')).toBe(
      'is scored on 5-Band 50-50 Windward/Leeward L/M · time-on-distance, which corrects over the course distance, but its 12:38 start records none',
    );
    expect(orcCourseGapClause('CC', catalog)).toBe('is scored on a constructed course, but its start has no course');
    expect(orcCourseGapClause('CC_TOT', catalog, '14:05:30')).toContain('its 14:05:30 start has no course');
  });

  it('merges a second office\'s catalog rather than replacing the first', () => {
    // A series scoring boats from two national offices needs both; field
    // names are globally unique, so there is nothing to collide.
    const first = mergeOrcScoringOptions(undefined, [
      { Fieldname: 'IRL_AP_LM_TOT', Name: 'All Purpose L/M', Kind: 'TOT', CountryId: 'IRL' },
    ]);
    const both = mergeOrcScoringOptions(first, [
      { Fieldname: 'GBR_AP_LM_TOT', Name: 'All Purpose L/M', Kind: 'TOT', CountryId: 'GBR' },
    ]);
    expect(Object.keys(both).sort()).toEqual(['GBR_AP_LM_TOT', 'IRL_AP_LM_TOT']);
    expect(both.IRL_AP_LM_TOT).toMatchObject({ name: 'All Purpose L/M', countryId: 'IRL' });
  });

  it('says whether a listing would add to the stored names', () => {
    const listing = [
      { Fieldname: 'IRL_AP_LM_TOT', Name: 'All Purpose L/M', Kind: 'TOT' as const, CountryId: 'IRL' },
    ];
    // A series with no names gains them; one with all of them is left alone.
    expect(orcScoringOptionsWouldChange(undefined, listing)).toBe(true);
    const stored = mergeOrcScoringOptions(undefined, listing);
    expect(orcScoringOptionsWouldChange(stored, listing)).toBe(false);
    // A listing with nothing usable changes nothing.
    expect(orcScoringOptionsWouldChange(undefined, [])).toBe(false);
    // ORC renaming an option is a change worth storing.
    expect(orcScoringOptionsWouldChange(stored, [{ ...listing[0], Name: 'All Purpose Light/Medium' }])).toBe(true);
  });

  it('ignores catalog entries with nothing usable to say', () => {
    const catalog = mergeOrcScoringOptions(undefined, [
      { Fieldname: 'A_TOT', Name: 'Fine', Kind: 'TOT' },
      { Fieldname: 'B_TOT', Kind: 'TOT' },
      { Name: 'No field', Kind: 'TOT' },
      { Fieldname: 'C_TOT', Name: 'No kind' },
    ]);
    expect(Object.keys(catalog)).toEqual(['A_TOT']);
  });

  it('orcFieldKind reads the naming conventions', () => {
    expect(orcFieldKind('IRL_5B_WL_H_TOT')).toBe('tot');
    expect(orcFieldKind('US_CHIMAC_UP_L_TOD')).toBe('tod');
    expect(orcFieldKind('TN_Offshore_High')).toBe('tot');
    expect(orcFieldKind('TND_Offshore_High')).toBe('tod');
    expect(orcFieldKind('APHT')).toBeNull();
    expect(orcFieldKind('CDL')).toBeNull();
  });
});

describe('ORC per-race scoring options (the method is a per-fleet-per-race choice)', () => {
  const { rms } = parseOrcRmsJson(
    readFileSync(join(process.cwd(), 'tests/fixtures/orc/downrms-irl-sample.json'), 'utf-8'),
  );
  const certComp = (id: string, sail: string, yachtName: string): Competitor => ({
    ...baseComp,
    id,
    sailNumber: sail,
    orcCert: { record: rms.find((r) => r.YachtName === yachtName)!, importedAt: 0 },
  });
  const impFull = certComp('imp', 'IRL 2507', 'IMPETUOUS');
  const mojoFull = certComp('mojo', 'IRL 1551', 'MOJO');
  const twoRaces: Race[] = [
    { id: 'r1', seriesId: 's1', raceNumber: 1, name: null, date: '2026-09-12', createdAt: 0 },
    { id: 'r2', seriesId: 's1', raceNumber: 2, name: null, date: '2026-09-12', createdAt: 0 },
  ];
  const raceFinish = (raceId: string, competitorId: string, sortOrder: number, finishTime: string): Finish => ({
    ...finish(competitorId, sortOrder, finishTime), id: `${raceId}-${competitorId}`, raceId,
  });

  it('a ToT-default fleet scores one race on constructed-course PCS via the start option', () => {
    // The ORC Race Management Guide's sample constructed course, 8.11 NM.
    const legs = [
      { distanceNm: 2.09, bearingDeg: 162, windDirectionDeg: 160 },
      { distanceNm: 0.06, bearingDeg: 60, windDirectionDeg: 155 },
      { distanceNm: 1.91, bearingDeg: 340, windDirectionDeg: 155 },
      { distanceNm: 1.89, bearingDeg: 161, windDirectionDeg: 160 },
      { distanceNm: 0.06, bearingDeg: 60, windDirectionDeg: 160 },
      { distanceNm: 1.91, bearingDeg: 340, windDirectionDeg: 160 },
      { distanceNm: 0.19, bearingDeg: 316, windDirectionDeg: 160 },
    ];
    const starts: RaceStart[] = [
      { id: 'rs1', raceId: 'r1', fleetIds: ['f1'], startTime: '14:00:00' },
      { id: 'rs2', raceId: 'r2', fleetIds: ['f1'], startTime: '14:00:00', orcOption: 'CC', courseLegs: legs },
    ];
    const finishes = [
      raceFinish('r1', 'mojo', 1, '14:58:00'), raceFinish('r1', 'imp', 2, '15:00:00'),
      raceFinish('r2', 'mojo', 1, '15:26:30'), raceFinish('r2', 'imp', 2, '15:28:11'),
    ];
    const result = calculateFleetStandings([fleet], [impFull, mojoFull], twoRaces, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: starts });
    const byRace = result.fleetStandings[0].orcRaceScoresByRaceId;

    // Race 1: the fleet default (APHT time-on-time), named in the audit.
    const r1Imp = byRace?.get('r1')?.get('imp');
    expect(r1Imp?.orc?.option).toBe('APHT');
    expect(r1Imp?.tcfApplied).toBe(0.9631);
    expect(r1Imp?.correctedTime).toBe(3467);

    // Race 2: the start's option — full PCS over the constructed course,
    // matching the module scored directly.
    const reference = scorePcsRace({
      course: { legs: legs.map((l) => ({ distanceNm: l.distanceNm, courseDeg: l.bearingDeg, windDirectionDeg: l.windDirectionDeg })) },
      boats: [
        { id: 'imp', allowances: impFull.orcCert!.record.Allowances as PcsAllowances, elapsedSeconds: 5291 },
        { id: 'mojo', allowances: mojoFull.orcCert!.record.Allowances as PcsAllowances, elapsedSeconds: 5190 },
      ],
    });
    for (const id of ['imp', 'mojo'] as const) {
      const want = reference.boats.find((b) => b.id === id)!;
      const got = byRace!.get('r2')!.get(id)!;
      expect(got.correctedTime).toBe(want.correctedSeconds);
      expect(got.orc?.impliedWind).toBeCloseTo(want.impliedWind!, 9);
      expect(got.orc?.option).toBe('CC');
      expect(got.orc?.courseModel).toBe('CC');
    }
  });

  it('a PCS-default fleet scores one race on a certificate single number via the start option', () => {
    const pcsFleet: Fleet = { ...fleet, orcProfile: { option: 'WL', kind: 'pcs' } };
    const aphtStart: RaceStart = { ...start, orcOption: 'APHT' };
    const finishes = [finish('mojo', 1, '14:58:00'), finish('imp', 2, '15:00:00')];
    const result = calculateFleetStandings([pcsFleet], [impFull, mojoFull], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [aphtStart] });
    const scores = result.fleetStandings[0].orcRaceScoresByRaceId?.get('r1');
    const imp = scores?.get('imp');
    // Plain APHT time-on-time: 3600 × 0.9631 → 3467, beating Mojo's 3511.
    expect(imp?.orc?.option).toBe('APHT');
    expect(imp?.tcfApplied).toBe(0.9631);
    expect(imp?.correctedTime).toBe(3467);
    expect(scores?.get('mojo')?.correctedTime).toBe(3511);
    // No PCS ingredients on a single-number race.
    expect(imp?.orc?.impliedWind).toBeUndefined();
    expect(imp?.orc?.scoringWind).toBeUndefined();
  });

  it('a boat missing the race option\'s field goes unscored that race, not rejected from the series', () => {
    // Mojo's trimmed certificate carries APHT but no IRL five-band fields.
    const mojoTrimmed: Competitor = { ...baseComp, id: 'mojo', sailNumber: 'IRL 1551', orcCert: mojoCert };
    const banded: RaceStart = { ...start, orcOption: 'IRL_5B_WL_M_TOT' };
    const finishes = [finish('mojo', 1, '14:58:00'), finish('imp', 2, '15:00:00')];
    const result = calculateFleetStandings([fleet], [impFull, mojoTrimmed], races, finishes, { discardThresholds: [], codes: 'seriesEntries', raceStarts: [banded] });
    const entry = result.fleetStandings[0];
    // Rated for the series (APHT default), so not rejected…
    expect(entry.rejections).toEqual([]);
    expect(entry.standings.map((s) => s.competitor.id)).toContain('mojo');
    // …but unscored in the banded race, where Impetuous scores alone.
    const scores = entry.orcRaceScoresByRaceId?.get('r1');
    expect(scores?.get('imp')?.rank).toBe(1);
    expect(scores?.has('mojo')).toBe(false);
  });
});

describe('orcFleetProfile / orcTotRating', () => {
  it('defaults to APHT time-on-time', () => {
    expect(orcFleetProfile(fleet)).toEqual({ option: 'APHT', kind: 'tot' });
    expect(orcTotRating(impetuous, fleet)).toBe(0.9631);
  });

  it('reads the configured option off the certificate by field name', () => {
    const banded: Fleet = { ...fleet, orcProfile: { option: 'IRL_5B_WL_M_TOT', kind: 'tot' } };
    expect(orcTotRating(impetuous, banded)).toBe(0.7841);
    // Mojo's certificate lacks the field → unrated under this option.
    expect(orcTotRating(mojo, banded)).toBeNull();
  });

  it('yields no time-on-time rating for a time-on-distance option', () => {
    const tod: Fleet = { ...fleet, orcProfile: { option: 'APHD', kind: 'tod' } };
    expect(orcTotRating(impetuous, tod)).toBeNull();
  });
});
