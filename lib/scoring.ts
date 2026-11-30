import type { Competitor, Fleet, Race, Finish, RaceScore, HandicapRaceScore, RaceStart, RaceRatingOverride, RatingField, Standing, ResultCode, PenaltyCode, DiscardThreshold, DiscardRule, Series, ScoringRejection, RaceScoringGap, NhcRaceCalc, NhcRaceAggregates, EchoRaceCalc, EchoRaceAggregates, OrcProfile, OrcRaceCalc, TcfRecord, NhcProfile, ProgressiveHandicapConfig, ProgressiveRaceCalc, ProgressiveRaceAggregates, SubSeries, RaceFleetExclusion, CompetitorEntryOverride } from './types';
import { oneFinishPerCompetitor } from './finish-rows';
import { elapsedSecondsOf, roundToPrecision, timingPrecisionOf, type TimingPrecision } from './elapsed-time';
import { courseLapsOf, fullCourseElapsed, lapsDiffer } from './laps';
import { codeTableOf, penaltyIsStatedPoints, penaltyPointsMethod, type CodeScoring, type RaceCounts, type ScoringCodeTable } from './scoring-codes';
import { orcConstructedOption, orcCurveOption, orcFleetProfile, orcPcsRatable, orcProfileRating, orcRaceProfile, orcRecordedWindOption, orcTodRating, orcTotRating } from './orc-certificate';
import { scorePcsRace, type PcsAllowances, type PcsCourse, type PcsCourseModel } from './orc-pcs';
import { courseLength } from './course-precision';
import { weightedRacePoints } from './race-scoring-options';
import { highPointPercentPenalty, highPointTiedPoints } from './high-point';
import { parseHmsToSeconds } from './time-parse';
import { racesFleetIsNotIn } from './race-membership';
import { fleetsInAnyRace, fleetsInRace, withRaceFleets } from './race-fleets';
import { overrideRatingValue } from './race-ratings';

export const ECHO_DEFAULT_ALPHA = 0.25;  // Irish Sailing 2022 ECHO Guide: 75/25 club racing
export const ECHO_REGATTA_ALPHA = 0.50;  // Irish Sailing 2022 ECHO Guide: 50/50 regattas/major events

// Stock SWNHC2015 spreadsheet constants (Jon Eskdale, version 2014-01-05-0).
// Reverse-engineered to match Sailwave NHC1 output to 3 dp across all
// finishers of all five HYC test fleets. See
// docs/notes/sailwave/nhc1-reverse-engineering.md §10 for the algorithm and
// the reference Python implementation it transcribes.
//
// Used as the fallback when a fleet has no `nhcProfile` override. Scorers
// who want to experiment with non-stock parameters (e.g. the HYC aggressive-
// blend study, #143) set `Fleet.nhcProfile` per fleet; named per-series and
// per-workspace profile registries are a future milestone (see
// docs/design/horizon.md).
export const DEFAULT_NHC_PROFILE: NhcProfile = {
  name: 'NHC1 (Sailwave)',
  alphaP: 0.300,
  alphaN: 0.150,
  alphaPX: 0.150,
  alphaNX: 0.075,
  sdOver: 1.5,
  sdUnder: 1.0,
  minFin: 3,
};

// Round half-up to the unit the race was timed in. Whole seconds by default,
// which matches HalSail/Sailwave display and ranking and puts ties on the
// second boundary rather than on sub-second float jitter; the millisecond for
// a race whose finishes were recorded with a fraction, where the second
// boundary would be the invention.
export function roundCorrectedSecs(
  elapsedSecs: number,
  tcf: number,
  precision: TimingPrecision = 'second',
): number {
  return roundToPrecision(elapsedSecs * tcf, precision);
}

/**
 * Calculate race scores for all competitors in a series.
 *
 * Rules (Low Point, RRS Appendix A):
 *  - finisher:  points = finishing position within fleet
 *  - Coded result: points from the series' code table (`ScoringCodeTable`).
 *    DNF scores the place after the boats entered (A5.2, default) or after
 *    the boats that came to the starting area (A5.3); DNS to BFD score as
 *    DNF; DNC scores the place after the boats entered. A series may change
 *    these and add codes of its own.
 *  - Missing finish record → implicit DNC.
 *
 * @param finishes  All Finish records for this race
 * @param competitors  All competitors in the series
 * @param dnfScoring  the series' A5 rule alone, or its full code table
 * @returns  Map of competitorId → RaceScore
 */
/** Whether a finish record says the boat came to the starting area (RRS
 *  A5.3): checked in at the start, or on the sheet with any code but one
 *  saying she did not come (DNC, or a series code scored as DNC) and not
 *  explicitly un-ticked at check-in. A boat that finished or was scored
 *  DNF / OCS / RET came to the start whether or not anyone ticked her in —
 *  the Start check-in tab counts her present on the same terms. */
export function cameToStartingArea(f: Finish, codes?: ScoringCodeTable): boolean {
  if (f.startPresent === true) return true;
  if (f.startPresent === false) return false;
  if (f.resultCode === null) return true;
  return codes ? codes.cameToStart(f.resultCode) : f.resultCode !== 'DNC';
}

/** The number of boats that came to the starting area, over finish records
 *  already filtered to the boats being scored together. */
export function startingAreaCount(finishes: Finish[], codes?: ScoringCodeTable): number {
  return finishes.filter((f) => cameToStartingArea(f, codes)).length;
}

/**
 * Resolve a per-fleet scalar (per-fleet RDG points / DPI points) for the fleet
 * currently being scored. The per-fleet map wins when present and populated:
 * a fleet present in the map uses that value; a fleet *absent* from a populated
 * map is a `gap` (the caller decides the fallback). With no per-fleet map — or
 * no fleet context — the uniform `scalar` applies (and never reads as a gap).
 */
function resolvePerFleetScalar(
  byFleet: Record<string, number> | undefined,
  scalar: number | null,
  fleetId: string | undefined,
): { value: number | null; gap: boolean } {
  if (byFleet && fleetId !== undefined && Object.keys(byFleet).length > 0) {
    if (Object.prototype.hasOwnProperty.call(byFleet, fleetId)) {
      return { value: byFleet[fleetId], gap: false };
    }
    return { value: null, gap: true };
  }
  return { value: scalar, gap: false };
}

/**
 * Apply a scoring penalty (ZFP, SCP, DPI or a series' own) to a finisher's
 * points. Per RRS 44.3(c) her score is made worse by the number of points
 * stated (a DPI, or an SCP the SIs state in points), or else by the stated %
 * (default 20%) of the DNF score, **rounded to the nearest tenth of a point
 * (0.05 up)** — not the nearest whole number — and she is never scored worse
 * than DNF (`cap`). Other boats keep their scores.
 *
 * Worse is more points in low point and fewer in high point. High point
 * takes stated points away, and takes a percentage in places: in low point
 * the DNF score is a place, the one after the last, so the penalty is that
 * share of place n + 1, to the nearest tenth of a place, at what a place is
 * worth under the series' formula. Under boats beaten a place is a point,
 * which mirrors low point exactly. `fleetSize` is high point's n.
 *
 * No-op when the finish carries no penalty. Caller restricts this to
 * finishers. `fleetId` selects the per-fleet points for multi-fleet boats; a
 * boat in per-fleet mode with no value for this fleet is not penalised (a
 * penalty is never fabricated — the gap is surfaced separately).
 *
 * The cap only stops the *penalty* making her worse than DNF; it never
 * improves a score that was already worse. That is unreachable in a plain
 * low-point race (a finisher scores at most the DNF score minus one) but
 * reachable where a race's points are multiplied and its DNF score is not —
 * the split-fleet medal race, whose engine shares this function — and in
 * high point where a series fixes DNF's points above what the last place
 * scores.
 */
export function applyScoringPenalty(
  basePoints: number,
  finish: Finish | undefined,
  cap: number,
  fleetId?: string,
  codes?: ScoringCodeTable,
  fleetSize?: number,
): number {
  if (!finish?.penaltyCode) return basePoints;
  const method = penaltyPointsMethod(finish, codes);
  const hp = codes?.highPoint;
  // The amount her score is made worse by, in points; null when the penalty
  // has none to apply.
  let worse: number | null = null;
  if (method?.type === 'additive_percentage') {
    // SCP/ZFP are a percentage of the DNF score, which is already per-fleet —
    // so a single stored rate yields the correct per-fleet points; no per-fleet
    // override is needed or read here.
    const pct = finish.penaltyOverride ?? method.defaultPct;
    if (hp) {
      worse = highPointPercentPenalty(hp, pct, fleetSize ?? 0).points;
    } else {
      // pct% of the DNF score, to the nearest 0.1 (0.05 rounded up). pct and cap
      // are whole numbers, so pct*cap/10 is exact before the half-up rounding.
      worse = Math.round((pct * cap) / 10) / 10;
    }
  } else if (method?.type === 'additive_stated') {
    worse = resolvePerFleetScalar(finish.penaltyOverrideByFleet, finish.penaltyOverride, fleetId).value ?? 0;
  } else if (method?.type === 'additive_points') {
    // A series' own penalty code carries its points; nothing is entered per boat.
    worse = method.points;
  } else if (method?.type === 'reduce_percentage' && hp) {
    // A share of her own points: a high-point penalty, and nothing in low
    // point, where a series is refused the code. It is the sailing
    // instructions' own penalty rather than rule 44.3(c)'s, so DNF's score
    // doesn't bound it; a share can't take her below zero.
    return basePoints * (1 - method.pct / 100);
  }
  if (worse === null) return basePoints;
  // High point is left unrounded: the standings round once, after the race's
  // weighting. Low point rounds here — base and penalty are both tenths, but
  // their float sum (e.g. 2 + 0.6) carries IEEE noise that would surface in
  // the UI.
  if (hp) return Math.max(basePoints - worse, Math.min(cap, basePoints));
  return Math.min(roundToTenth(basePoints + worse), Math.max(cap, basePoints));
}

/**
 * Which start a boat's elapsed time was measured from, for a race's finishes.
 *
 * A time of day is comparable across the whole sheet; an elapsed time is only
 * comparable within a start, since two fleets on different guns can post the
 * same duration and cross minutes apart (ADR-007 as amended). Boats with no
 * start share the key `''` and are compared with each other, which is what a
 * stopwatch sheet with no gun recorded means.
 */
export function startKeyResolver(
  competitors: Competitor[],
  raceStarts: readonly RaceStart[],
): (competitorId: string) => string {
  const byId = new Map(competitors.map((c) => [c.id, c]));
  return (competitorId) => {
    const c = byId.get(competitorId);
    if (!c) return '';
    for (const s of raceStarts) {
      if (s.fleetIds.some((id) => c.fleetIds.includes(id))) return s.id;
    }
    return '';
  };
}

/**
 * Whether two consecutive finishers crossed the line together, so RRS A7 ties
 * them and they share the points for the places they occupy.
 *
 * The scorer's explicit tie flag is one answer, and on an untimed sheet it is
 * the only one available — row order is all there is. Where the race *was*
 * timed, the times are the better evidence and the flag cannot even be set:
 * the sheet suppresses the checkbox on a timed row, so a tie there could
 * neither be derived nor marked, and the same simultaneous finish came out
 * tied in a fleet's ECHO result and split in its scratch result.
 *
 * Times of day are whole seconds by construction and absolute, so equal
 * strings are a tie. Elapsed times carry the fraction the device measured, so
 * they are compared at the precision the race was timed at — scoring a
 * stopwatch race to the millisecond would invent gaps it never had, and
 * scoring a measured one to the second would invent ties — and only within a
 * start, since two guns make two different clocks.
 */
function finishedTogether(
  prev: Finish | undefined,
  cur: Finish | undefined,
  precision: TimingPrecision,
  startKeyOf?: (competitorId: string) => string,
): boolean {
  if (!prev || !cur) return false;
  if (cur.tiedWithPrevious === true) return true;
  if (prev.finishTime != null && cur.finishTime != null) {
    return prev.finishTime === cur.finishTime;
  }
  if (prev.elapsedSecs != null && cur.elapsedSecs != null) {
    // Without a start grouping the two are not known to be on one gun, and a
    // tie that isn't one costs a place.
    if (!startKeyOf || prev.competitorId === null || cur.competitorId === null) return false;
    if (startKeyOf(prev.competitorId) !== startKeyOf(cur.competitorId)) return false;
    return (
      roundToPrecision(prev.elapsedSecs, precision) ===
      roundToPrecision(cur.elapsedSecs, precision)
    );
  }
  return false;
}

/**
 * High point's n for one fleet's race: its boats with a result that counts
 * toward the fleet size. A finisher counts, and so does a row with no place
 * and no code, which scores as DNF; a coded boat counts as her code says. A
 * boat with no row is an implicit DNC and does not.
 */
function highPointFleetSize(rows: (Finish | undefined)[], codes: ScoringCodeTable): number {
  return rows.filter((f) => f !== undefined && (f.resultCode === null || codes.countsInFleetSize(f.resultCode))).length;
}

export function calculateRaceScores(
  finishes: Finish[],
  competitors: Competitor[],
  dnfScoring: CodeScoring = 'seriesEntries',
  fleetId?: string,
  startKeyOf?: (competitorId: string) => string,
): Map<string, RaceScore> {
  const codes = codeTableOf(dnfScoring);
  const competitorIds = new Set(competitors.map((c) => c.id));

  // Boats from other fleets are scored separately; counting them as starters
  // here would inflate the A5.3 penalty. Mirrors calculateHandicapRaceScores.
  const fleetFinishes = oneFinishPerCompetitor(finishes).filter(
    (f) => f.competitorId !== null && competitorIds.has(f.competitorId),
  );

  const finishMap = new Map(
    fleetFinishes.map((f) => [f.competitorId as string, f]),
  );

  // The counts every code's points are worked out from: the boats entered
  // (A5.2), those that came to the starting area (A5.3), and those that
  // finished — one row per competitor, placed and not coded.
  const counts: RaceCounts = {
    entries: competitors.length,
    startingArea: startingAreaCount(fleetFinishes, codes),
    finishers: competitors.filter((c) => {
      const f = finishMap.get(c.id);
      return f !== undefined && f.resultCode === null && f.sortOrder !== null;
    }).length,
    fleetSize: highPointFleetSize(competitors.map((c) => finishMap.get(c.id)), codes),
  };
  const codePoints = (code: string): number => codes.replacePoints(code, counts) ?? codes.missingPoints(counts);

  const result = new Map<string, RaceScore>();

  for (const competitor of competitors) {
    const finish = finishMap.get(competitor.id);

    if (!finish) {
      // Missing finish record = implicit DNC.
      result.set(competitor.id, {
        competitorId: competitor.id,
        points: codePoints('DNC'),
        place: null,
        rank: null,
        resultCode: 'DNC',
      });
    } else if (finish.resultCode !== null) {
      result.set(competitor.id, {
        competitorId: competitor.id,
        points: codePoints(finish.resultCode),
        place: null,
        rank: null,
        resultCode: finish.resultCode,
      });
    } else if (finish.sortOrder !== null) {
      result.set(competitor.id, {
        competitorId: competitor.id,
        points: 0,       // assigned below after within-fleet rank is computed
        place: finish.sortOrder,
        rank: null,      // assigned below
        resultCode: null,
      });
    } else {
      // Check-in-only record (startPresent=true, no position, no code) — treat as DNF
      result.set(competitor.id, {
        competitorId: competitor.id,
        points: codePoints('DNF'),
        place: null,
        rank: null,
        resultCode: 'DNF',
      });
    }
  }

  // Assign within-fleet sequential ranks and average points for tied boats
  // (RRS A7). Sort finishers by cross-fleet place (always distinct sortOrder
  // per ADR-008 Phase 6 #111). Tie groups are detected by walking consecutive
  // finishers and asking whether each crossed with the one before it.
  const finishers = [...result.entries()]
    .filter(([, score]) => score.place !== null)
    .sort((a, b) => a[1].place! - b[1].place! || a[0].localeCompare(b[0]));

  // The unit this race's times are read in, off every finish in it — not per
  // fleet and not per boat, so boats ranked against each other are always
  // compared the same way.
  const precision = timingPrecisionOf(finishes);

  let fleetRank = 1;
  let fi = 0;
  while (fi < finishers.length) {
    // Walk forward while the next finisher crossed with the one before it. A
    // group is the run [fi, fj). The leader is never asked — a tie chains
    // backwards from row N to row N-1.
    let fj = fi + 1;
    while (
      fj < finishers.length &&
      finishedTogether(
        finishMap.get(finishers[fj - 1][0]),
        finishMap.get(finishers[fj][0]),
        precision,
        startKeyOf,
      )
    ) {
      fj++;
    }
    const tiedCount = fj - fi;
    // They occupy fleet ranks fleetRank … fleetRank+tiedCount-1; average those
    // ranks' points — the ranks themselves in low point, the formula's points
    // for them in high point.
    const baseRank = fleetRank;
    const avgPoints = codes.highPoint
      ? highPointTiedPoints(codes.highPoint, fleetRank, tiedCount, counts.fleetSize!)
      : fleetRank + (tiedCount - 1) / 2;
    for (let k = fi; k < fj; k++) {
      const [cId, score] = finishers[k];
      result.set(cId, { ...score, rank: baseRank, points: avgPoints });
    }
    fleetRank += tiedCount;
    fi = fj;
  }

  // Apply penalty codes (ZFP, SCP, DPI, a series' own) to finishers. Per
  // 44.3(c) other boats are NOT re-ranked; duplicate scores are allowed, and
  // the penalised score is never worse than the DNF score.
  const dnfCap = codes.dnfPoints(counts);
  for (const competitor of competitors) {
    const score = result.get(competitor.id);
    if (!score || score.place === null) continue; // only apply to finishers
    const penalized = applyScoringPenalty(score.points, finishMap.get(competitor.id), dnfCap, fleetId, codes, counts.fleetSize);
    if (penalized !== score.points) result.set(competitor.id, { ...score, points: penalized });
  }

  return result;
}

/**
 * Derive the Time Correction Factor for a competitor in a handicap fleet.
 * IRC:  TCF = TCC (stored directly on the competitor).
 * VPRS: TCF = TCC (same static time-on-time shape as IRC).
 * TCF:  the fixed handicap the club assigned, stored directly on the competitor.
 * PY:   TCF = 1000 / pyNumber.
 * YTC:  TCF = 1000 / ytcNumber (PY's maths, off one boat's certificate).
 * ORC:  the fleet's configured time-on-time rating field, read off the
 *       stored certificate (default APHT — ToT ratings are 600/ToD, so a
 *       TCF-shaped multiplier just like a TCC).
 * Returns null if the competitor has no rating for the fleet's scoring system.
 */
/**
 * Whether a competitor has a valid handicap rating for a fleet.
 * Returns true for scratch fleets (no rating needed).
 * For NHC fleets, the rating is the starting TCF; the per-race TCF is derived
 * by the engine and lives outside the competitor record.
 */
export function hasFleetRating(competitor: Competitor, fleet: Fleet): boolean {
  if (fleet.scoringSystem === 'scratch') return true;
  if (fleet.scoringSystem === 'nhc') return competitor.nhcStartingTcf != null;
  if (fleet.scoringSystem === 'echo') return competitor.echoStartingTcf != null;
  if (fleet.scoringSystem === 'orc') {
    // Rated under the fleet's *default* option: the certificate either
    // carries what it needs — the named field, or the allowance matrix for
    // an option computed over the course — or the boat is unrated here. A
    // race resolved to a different option (per-start selection) checks its
    // own field at scoring time.
    if (orcCurveOption(orcFleetProfile(fleet).option)) return orcPcsRatable(competitor);
    return (orcTotRating(competitor, fleet) ?? orcTodRating(competitor, fleet)) !== null;
  }
  return getTCF(competitor, fleet) !== null;
}

/**
 * Read the starting TCF a competitor brings into a progressive-fleet series.
 * Each progressive system has its own per-competitor field; this helper
 * dispatches on `fleet.scoringSystem`.
 */
function getProgressiveStartingTcf(competitor: Competitor, fleet: Fleet): number | null {
  if (fleet.scoringSystem === 'nhc') return competitor.nhcStartingTcf ?? null;
  if (fleet.scoringSystem === 'echo') return competitor.echoStartingTcf ?? null;
  return null;
}

/**
 * The competitor field a static-rating fleet is scored on — and so the field
 * a per-race override for that fleet must name. Null for scratch, the
 * progressive systems (whose rating is the engine's running chain) and ORC
 * (whose rating is read off the certificate per option).
 */
export function staticRatingField(system: Fleet['scoringSystem']): RatingField | null {
  switch (system) {
    case 'irc': return 'ircTcc';
    case 'vprs': return 'vprsTcc';
    case 'tcf': return 'fixedTcf';
    case 'py': return 'pyNumber';
    case 'ytc': return 'ytcNumber';
    default: return null;
  }
}

/**
 * A static rating, in its field's own units, as the TCF it is applied with.
 * IRC and VPRS TCCs, and a club's fixed TCF, already are one: VPRS is
 * time-on-time with the TCC as the multiplier (vprs.org: "multiply the
 * elapsed time by the yacht's TCC"), and a fixed TCF applies exactly as a
 * TCC does — where the club's number came from leaves no trace on the
 * scoring. A PY number is a yardstick, applied as `1000 / number`, and so is
 * a YTC number — the same maths on one boat's certificate rather than a class
 * list (YTC Policy §6.2: "Corrected Time = Elapsed Time × 1000 / YTC"). Null
 * for a yardstick that isn't positive.
 */
export function ratingFieldTcf(field: RatingField, value: number): number | null {
  if (field === 'pyNumber' || field === 'ytcNumber') return value > 0 ? 1000 / value : null;
  return value;
}

function getTCF(competitor: Competitor, fleet: Fleet): number | null {
  if (fleet.scoringSystem === 'orc') {
    return orcTotRating(competitor, fleet);
  }
  const field = staticRatingField(fleet.scoringSystem);
  if (!field) return null;
  const value = competitor[field];
  return value != null ? ratingFieldTcf(field, value) : null;
}

/** See the `todContext` parameter of {@link calculateHandicapRaceScores}. */
export interface TodCorrectionContext {
  /** Course length in nautical miles (ORC records it to 0.01 NM). */
  distanceNm: number;
  /** The scratch boat's allowance — the lowest among the boats it corrects
   *  against (see {@link orcCertificateTodContext}). */
  scratchTod: number;
}

/**
 * The finishes a fleet is scored on: as recorded, except that an ORC fleet's
 * elapsed times are rounded half-up to the second. ORC rule 401.2 translates
 * the elapsed time to seconds before calculating, and the Race Management
 * Guide (§4.5) records finishes "to the nearest second": boats inside the same
 * second whose corrected times then agree tie under RRS A7. A fraction a
 * device recorded stays on the sheet, and the other fleets in the race are
 * still scored on it.
 */
export function finishesScoredFor<F extends { elapsedSecs?: number | null }>(fleet: Fleet, finishes: F[]): F[] {
  if (fleet.scoringSystem !== 'orc') return finishes;
  return finishes.map((f) =>
    f.elapsedSecs != null && !Number.isInteger(f.elapsedSecs)
      ? { ...f, elapsedSecs: roundToPrecision(f.elapsedSecs, 'second') }
      : f,
  );
}

/**
 * The time-on-distance correction for an ORC race scored on an allowance
 * read off the certificate (403.2), or null when there is nothing to correct
 * with: no recorded course length, or no rated boat.
 *
 * The scratch boat is the lowest allowance among the boats that finished,
 * as ORC Scorer takes it. Choosing it from the finishers moves every corrected
 * time by the same amount, so it never changes the order — but it is the
 * figure ORC Scorer publishes. With no finisher, any boat will do.
 */
export function orcCertificateTodContext(
  raceStart: RaceStart,
  finishes: Finish[],
  allowanceByCompetitorId: Map<string, number>,
): TodCorrectionContext | undefined {
  if (raceStart.distanceNm == null || allowanceByCompetitorId.size === 0) return undefined;
  const startSeconds = parseHmsToSeconds(raceStart.startTime);
  const finisherAllowances = finishes.flatMap((f) => {
    const allowance = f.competitorId !== null ? allowanceByCompetitorId.get(f.competitorId) : undefined;
    const et = elapsedSecondsOf(f, startSeconds);
    return allowance != null && f.resultCode === null && et !== null && et > 0
      ? [allowance]
      : [];
  });
  return {
    distanceNm: courseLength(raceStart.distanceNm),
    scratchTod: Math.min(...(finisherAllowances.length > 0 ? finisherAllowances : allowanceByCompetitorId.values())),
  };
}

/**
 * Phase A — race scoring. Calculates per-race scores for a time-corrected fleet
 * (IRC, PY, or any progressive system) using time-on-time correction:
 *
 *   CT = ET × TCF   where ET is the boat's elapsed time — recorded outright,
 *                   or finishTime − startTime (seconds-since-midnight)
 *
 * A boat that sailed fewer laps than the most any boat in this fleet sailed
 * has its ET scaled up to the full course first (see `lib/laps.ts`); its
 * score keeps the elapsed time as sailed and carries the scaled one as
 * `courseElapsedTime`. Time-on-distance ignores lap counts: the allowance is
 * worked out over the course distance, and the orchestrator reports the race.
 *
 * Corrected times are rounded to the unit the race was timed in, and boats
 * sharing one are tied. That unit is a whole second unless a finish on the
 * sheet was recorded with a fraction — see `timingPrecisionOf`.
 *
 * The applied TCF for each competitor is supplied in `appliedTcfByCompetitorId`.
 * The caller is responsible for resolving where that TCF comes from:
 *   · static fleet (IRC)  → competitor.ircTcc
 *   · static fleet (PY)   → 1000 / competitor.pyNumber
 *   · progressive fleet   → the running TCF carried forward from prior races
 *
 * Competitors lacking a TCF must be filtered out by the caller before invoking
 * this function (and a `ScoringRejection` emitted there). Every competitor
 * passed in must have an entry in the TCF map.
 *
 * Coded finishes are scored through the series' code table, as scratch is
 * (RRS A5.2 default; A5.3 when the series says so). The penalty
 * base N is the rated fleet size — unrated boats can't be scored in this
 * fleet, so they don't enter the count for A5.2 entries or A5.3 starters.
 *
 * This phase has no knowledge of α, no concept of "next race", and no
 * progressive-system branching.
 *
 * @param finishes  All Finish records for this race (may span multiple fleets)
 * @param competitors  Rated competitors in this fleet only (callers filter non-rated)
 * @param raceStart  The RaceStart that covers this fleet (provides gun time)
 * @param appliedTcfByCompetitorId  Per-competitor rating used this race — a
 *   TCF multiplier normally, or a time-on-distance allowance in s/NM when
 *   `todContext` is given
 * @param dnfScoring  the series' A5 rule alone, or its full code table
 * @param todContext  Present for a time-on-distance fleet (ORC rule 403.2):
 *   the map's values are allowances in seconds per nautical mile and
 *   CT = ET − (allowance − scratch allowance) × distance, anchoring the
 *   scratch (fastest-rated) boat's corrected time at its elapsed time
 *   without changing the finishing order
 */
export function calculateHandicapRaceScores(
  finishes: Finish[],
  competitors: Competitor[],
  raceStart: RaceStart,
  appliedTcfByCompetitorId: Map<string, number>,
  dnfScoring: CodeScoring = 'seriesEntries',
  todContext?: TodCorrectionContext,
): {
  scores: Map<string, HandicapRaceScore>;
  /** Boats whose recorded finish is at or before the gun: scored as if no
   *  time were recorded, and for the caller to report. */
  finishedBeforeStart: string[];
} {
  finishes = oneFinishPerCompetitor(finishes);
  const startSeconds = parseHmsToSeconds(raceStart.startTime);
  const codes = codeTableOf(dnfScoring);

  const ratedIds = new Set(competitors.map((c) => c.id));

  const finishMap = new Map(
    finishes
      .filter((f): f is Finish & { competitorId: string } => f.competitorId !== null)
      .map((f) => [f.competitorId, f]),
  );

  // A5.3 starting-area count: only rated boats — unrated boats aren't scored
  // in this fleet, so they don't enter the starters count either.
  const ratedFinishes = Array.from(finishMap.values()).filter((f) => ratedIds.has(f.competitorId));
  const startingArea = startingAreaCount(ratedFinishes, codes);

  // How finely this race is scored — decided once, off every finish in it, so
  // that boats ranked against each other are corrected the same way.
  const precision = timingPrecisionOf(finishes);

  // The full course, when this fleet's boats sailed different numbers of
  // laps: the most any of its finishers sailed. Null when they all sailed
  // the same, whether or not the sheet says how many.
  const lapFinishes = competitors.flatMap((c) => {
    const f = finishMap.get(c.id);
    return f && f.resultCode === null ? [f] : [];
  });
  const courseLaps = !todContext && lapsDiffer(lapFinishes) ? courseLapsOf(lapFinishes) : null;

  // First pass: compute ET, CT, TCF for each competitor
  interface Candidate {
    competitorId: string;
    elapsedTime: number | null;
    courseElapsedTime?: number;
    laps?: number;
    correctedTime: number | null;
    tcfApplied: number;
    resultCode: ResultCode | null;
    isFinisher: boolean;
  }

  const candidates: Candidate[] = [];
  const finishedBeforeStart: string[] = [];
  for (const competitor of competitors) {
    const finish = finishMap.get(competitor.id);
    const tcf = appliedTcfByCompetitorId.get(competitor.id);
    if (tcf == null) {
      // Caller contract violation — every passed competitor should have a TCF.
      // Skip to keep results well-formed; the orchestrator emits the rejection.
      continue;
    }

    if (!finish) {
      candidates.push({ competitorId: competitor.id, elapsedTime: null, correctedTime: null, tcfApplied: tcf, resultCode: 'DNC', isFinisher: false });
      continue;
    }
    if (finish.resultCode !== null) {
      candidates.push({ competitorId: competitor.id, elapsedTime: null, correctedTime: null, tcfApplied: tcf, resultCode: finish.resultCode, isFinisher: false });
      continue;
    }
    const et = elapsedSecondsOf(finish, startSeconds);
    // A finish at or before the gun is a mistyped time, not a result: scored
    // as a finish it comes out with a negative corrected time and wins the
    // race, and drags a progressive fleet's mean corrected time with it. It
    // scores as a boat with no time does, and the caller reports it.
    if (et !== null && et <= 0) finishedBeforeStart.push(competitor.id);
    if (et === null || et <= 0) {
      candidates.push({ competitorId: competitor.id, elapsedTime: null, correctedTime: null, tcfApplied: tcf, resultCode: 'DNF', isFinisher: false });
      continue;
    }
    // Time-on-time rounds half-up to the unit the race was timed in (ORC rule
    // 401.2 states the whole-second convention the engine has always used).
    // Time-on-distance rounds each allowance product to the second and
    // subtracts, as ORC's PCS module and ORC Scorer both do: the boat's own
    // elapsed time passes through the subtraction untouched.
    const courseEt = fullCourseElapsed(et, finish.laps, courseLaps);
    const ct = todContext
      ? et - Math.round(tcf * todContext.distanceNm) + Math.round(todContext.scratchTod * todContext.distanceNm)
      : roundCorrectedSecs(courseEt, tcf, precision);
    candidates.push({
      competitorId: competitor.id,
      elapsedTime: et,
      // Every finisher in a mixed-laps fleet says how far it went, so a
      // published table can show the column whole.
      ...(courseLaps !== null ? { laps: finish.laps ?? courseLaps } : {}),
      ...(courseEt !== et ? { courseElapsedTime: courseEt } : {}),
      correctedTime: ct,
      tcfApplied: tcf,
      resultCode: null,
      isFinisher: true,
    });
  }

  // Sort finishers by corrected time ascending; stable by competitorId
  const finishers = candidates
    .filter((c) => c.isFinisher)
    .sort((a, b) => a.correctedTime! - b.correctedTime! || a.competitorId.localeCompare(b.competitorId));

  const scores = new Map<string, HandicapRaceScore>();

  // High point's n: this fleet's rated boats with a result that counts.
  const fleetSize = codes.highPoint
    ? highPointFleetSize(competitors.filter((c) => appliedTcfByCompetitorId.has(c.id)).map((c) => finishMap.get(c.id)), codes)
    : undefined;

  // Assign ranks and points to finishers (tied CT = averaged ranks)
  let fleetRank = 1;
  let fi = 0;
  while (fi < finishers.length) {
    const ct = finishers[fi].correctedTime!;
    let fj = fi;
    while (fj < finishers.length && finishers[fj].correctedTime === ct) fj++;
    const tiedCount = fj - fi;
    const avgPoints = codes.highPoint
      ? highPointTiedPoints(codes.highPoint, fleetRank, tiedCount, fleetSize!)
      : fleetRank + (tiedCount - 1) / 2;
    for (let k = fi; k < fj; k++) {
      const c = finishers[k];
      scores.set(c.competitorId, {
        competitorId: c.competitorId,
        points: avgPoints,
        place: fi + 1,
        rank: fleetRank,
        resultCode: null,
        elapsedTime: c.elapsedTime,
        ...(c.laps != null ? { laps: c.laps } : {}),
        ...(c.courseElapsedTime != null ? { courseElapsedTime: c.courseElapsedTime } : {}),
        correctedTime: c.correctedTime,
        tcfApplied: c.tcfApplied,
        newTcf: null,
      });
    }
    fleetRank += tiedCount;
    fi = fj;
  }

  // Penalty points for non-finishers; tcfApplied is the TCF that *would have*
  // been used, preserved for the audit trail (matters for progressive systems).
  const counts: RaceCounts = { entries: competitors.length, startingArea, finishers: finishers.length, fleetSize };
  for (const c of candidates) {
    if (scores.has(c.competitorId)) continue;
    const points = (c.resultCode ? codes.replacePoints(c.resultCode, counts) : undefined) ?? codes.missingPoints(counts);
    scores.set(c.competitorId, {
      competitorId: c.competitorId,
      points,
      place: null,
      rank: null,
      resultCode: c.resultCode,
      elapsedTime: c.elapsedTime,
      correctedTime: null,
      tcfApplied: c.tcfApplied,
      newTcf: null,
    });
  }

  return { scores, finishedBeforeStart };
}

/** What {@link computeOrcCourseRace} hands the standings orchestration (and
 *  the render paths): the rating applied per boat — phase A's applied-rating
 *  map for the race — the ToD context where the option corrects over the
 *  course, and the per-boat audit blocks. */
export interface OrcCourseRaceComputation {
  /** The rating each rated boat scores on: an allowance in s/NM, or a
   *  time-on-time multiplier where the option applies one. */
  ratingByCompetitorId: Map<string, number>;
  /** Present iff the option corrects time-on-distance. */
  todContext?: TodCorrectionContext;
  calcByCompetitorId: Map<string, OrcRaceCalc>;
}

/**
 * Score one race of an ORC fleet on an option whose rating is computed from
 * the certificate's allowance matrix over the race's own course, rather
 * than read off the certificate as a published number. Two regimes share
 * the arithmetic and differ only in where the wind comes from:
 *
 *  - **Performance Curve Scoring** (rule 402) derives it from the race:
 *    each boat's achieved speed lands on its own curve to give its implied
 *    wind, the best of those becomes the race's scoring wind (or the
 *    start's race-committee override — rule 402.12), and every boat's
 *    allowance at that wind corrects time-on-distance.
 *  - **The recorded-wind options** take the wind the race committee
 *    measured on each leg. The curve is then flat, no boat has an implied
 *    wind, and the one allowance it holds is applied by the option's kind —
 *    time-on-time as `600 / allowance`, or time-on-distance as it stands.
 *
 * Returns null when the start lacks a gun time or the course the option
 * needs, or no boat carries a matrix.
 */
export function computeOrcCourseRace(
  competitors: Competitor[],
  raceStart: RaceStart,
  raceFinishes: Finish[],
  profile: OrcProfile,
): OrcCourseRaceComputation | null {
  const startSeconds = parseHmsToSeconds(raceStart.startTime);
  if (startSeconds === null) return null;

  const option = profile.option;
  const recordedWind = orcRecordedWindOption(option);
  // A constructed course (ORC 402.5) is scored over the start's own legs,
  // each weighting the course curve as it was measured, and its length is
  // their sum recorded to 0.01 NM (401.3). The pre-defined models need the
  // recorded course length instead, to the same precision.
  let course: PcsCourse;
  let distanceNm: number;
  if (orcConstructedOption(option)) {
    const legs = orcPcsLegs(raceStart, recordedWind);
    if (!legs) return null;
    distanceNm = courseLength(legs.reduce((sum, leg) => sum + leg.distanceNm, 0));
    course = { legs, distanceNm };
  } else {
    if (raceStart.distanceNm == null) return null;
    distanceNm = courseLength(raceStart.distanceNm);
    course = { model: orcPcsCourseModel(option), distanceNm };
  }

  const finishByCompetitorId = new Map(
    oneFinishPerCompetitor(raceFinishes)
      .filter((f): f is Finish & { competitorId: string } => f.competitorId !== null)
      .map((f) => [f.competitorId, f]),
  );
  const boats = competitors.filter(orcPcsRatable).map((c) => {
    const finish = finishByCompetitorId.get(c.id);
    let elapsedSeconds: number | undefined;
    if (finish && finish.resultCode === null) {
      const et = elapsedSecondsOf(finish, startSeconds);
      if (et !== null && et > 0) elapsedSeconds = et;
    }
    return {
      id: c.id,
      allowances: c.orcCert!.record.Allowances as PcsAllowances,
      ...(elapsedSeconds != null ? { elapsedSeconds } : {}),
    };
  });
  if (boats.length === 0) return null;

  const result = scorePcsRace({
    course,
    boats,
    // The 402.12 override replaces a *derived* scoring wind. On a
    // recorded-wind option the legs already say what the wind was, and
    // overriding that would be editing the course record from elsewhere.
    ...(!recordedWind && raceStart.orcScoringWind != null
      ? { scoringWindOverride: raceStart.orcScoringWind }
      : {}),
  });
  const overridden = !recordedWind && raceStart.orcScoringWind != null;
  // Time-on-time is only reachable on a recorded-wind option: PCS corrects
  // time-on-distance by rule 402.9.
  const asTot = recordedWind && profile.kind === 'tot';
  const courseModel = orcConstructedOption(option) ? 'CC' : orcPcsCourseModel(option);

  const ratingByCompetitorId = new Map<string, number>();
  const calcByCompetitorId = new Map<string, OrcRaceCalc>();
  for (const boat of result.boats) {
    if (boat.error || !Number.isFinite(boat.todAtScoringWind) || boat.todAtScoringWind <= 0) continue;
    const tod = boat.todAtScoringWind;
    // 403.3's 600 / ToD, rounded to 4 dp as a certificate's ToT is: ORC
    // Scorer applies the rating it publishes, and the unrounded figure can
    // land a corrected time on the other side of a half second.
    const tot = Math.round((600 / tod) * 1e4) / 1e4;
    ratingByCompetitorId.set(boat.id, asTot ? tot : tod);
    calcByCompetitorId.set(boat.id, {
      option,
      todApplied: tod,
      ...(asTot ? { totApplied: tot } : { scratchTod: result.scratchTod }),
      distanceNm,
      // A flat curve gives every boat the recorded wind back as its
      // "implied" wind, which would read as a finding about how it sailed.
      ...(!recordedWind && boat.impliedWind != null ? { impliedWind: boat.impliedWind } : {}),
      scoringWind: result.scoringWind,
      ...(overridden ? { scoringWindOverridden: true } : {}),
      ...(recordedWind ? { windRecorded: true } : {}),
      courseModel,
    });
  }
  return {
    ratingByCompetitorId,
    ...(asTot
      ? {}
      : { todContext: { distanceNm, scratchTod: result.scratchTod } }),
    calcByCompetitorId,
  };
}

/** The pre-defined course model behind an ORC PCS profile; WL when the
 *  stored option isn't one of the certificate's three models. */
export function orcPcsCourseModel(option: string): PcsCourseModel {
  return option === 'CR' || option === 'OC' ? option : 'WL';
}

/** The start's constructed course as PCS legs, or null when none is
 *  recorded — or when `withWindSpeed` is asked for and a leg has none, which
 *  is the whole course for a recorded-wind option (the module reads the
 *  legs as fixed-wind only if every one of them carries a speed). */
function orcPcsLegs(raceStart: RaceStart, withWindSpeed = false) {
  const legs = raceStart.courseLegs;
  if (!legs || legs.length === 0) return null;
  if (withWindSpeed && legs.some((leg) => leg.windSpeedKts == null || leg.windSpeedKts <= 0)) return null;
  return legs.map((leg) => ({
    distanceNm: leg.distanceNm,
    courseDeg: leg.bearingDeg,
    windDirectionDeg: leg.windDirectionDeg,
    ...(withWindSpeed && leg.windSpeedKts != null ? { windSpeedKts: leg.windSpeedKts } : {}),
    ...(leg.currentSpeedKts != null ? { currentSpeedKts: leg.currentSpeedKts } : {}),
    ...(leg.currentDirectionDeg != null ? { currentDirectionDeg: leg.currentDirectionDeg } : {}),
  }));
}

/** Whether a start carries what a race resolved to `profile` needs to
 *  score: a course distance for time-on-distance and model-course PCS; the
 *  legs for a constructed course; and, where the option scores at the wind
 *  the race committee recorded, a wind speed on every leg. A race on a
 *  certificate time-on-time number, and every non-ORC race, needs nothing
 *  extra. */
export function orcStartHasCourse(profile: OrcProfile | null, raceStart: RaceStart): boolean {
  if (!profile) return true;
  if (orcConstructedOption(profile.option)) {
    return orcPcsLegs(raceStart, orcRecordedWindOption(profile.option)) !== null;
  }
  if (profile.kind === 'tot') return true;
  return raceStart.distanceNm != null;
}

/**
 * Phase B — handicap adjustment. Given the per-race scores from
 * `calculateHandicapRaceScores` and a `ProgressiveHandicapConfig`, computes the
 * TCF that each competitor will carry into race N+1, plus the per-finisher
 * intermediates and fleet-level aggregates needed for explainability.
 *
 * Branches by outlier strategy:
 *   - `reduce-alpha` → SWNHC2015 (Sailwave NHC1). Six-step procedure with
 *     asymmetric blend rates, asymmetric extreme classification on S = Q/L,
 *     a non-extreme-only W51 multiplier, and a final fleet-sum realignment.
 *     Emits NhcRaceCalc / NhcRaceAggregates.
 *   - `none` → ECHO and any other symmetric-blend single-step systems. Uses
 *     the IS-PI fair-handicap formula. Emits EchoRaceCalc / EchoRaceAggregates.
 *
 * Non-finishers (DNC, DNF, RET) keep their TCF unchanged in both branches.
 * When the finisher count is below `config.minFinishers`, the update is
 * suppressed for the whole fleet; aggregates still report the actual finisher
 * count so the explainability layer can render the "rating update suppressed"
 * line.
 *
 * @param scores  Phase A scores for the rated competitors of one fleet
 * @param config  Profile that drives the blend / outlier / realignment steps
 * @param baseTcfByCompetitorId  Each competitor's *series-initial* TCF
 *   (nhcStartingTcf), used as the SWNHC2015 realignment numerator (Step 6).
 *   Optional: when omitted the realignment falls back to the carried ΣL, which
 *   only matters from race 2 on (race 1 has base == carried). See issue #147 §3(b).
 */
export function calculateHandicapAdjustment(
  scores: Map<string, HandicapRaceScore>,
  config: ProgressiveHandicapConfig,
  baseTcfByCompetitorId?: Map<string, number>,
): {
  newTcfByCompetitorId: Map<string, number>;
  perFinisherCalc: Map<string, ProgressiveRaceCalc>;
  aggregates: ProgressiveRaceAggregates;
} {
  const finisherEntries: Array<[string, HandicapRaceScore]> = [];
  for (const entry of scores) {
    const [, s] = entry;
    if (s.tcfApplied != null && s.correctedTime != null && s.elapsedTime != null && s.resultCode == null) {
      finisherEntries.push(entry);
    }
  }

  if (config.outlier.strategy === 'reduce-alpha') {
    return swnhc2015Adjustment(scores, finisherEntries, config, config.outlier, baseTcfByCompetitorId);
  }
  return symmetricBlendAdjustment(scores, finisherEntries, config);
}

/**
 * SWNHC2015 spreadsheet algorithm (Eskdale, version 2014-01-05-0).
 * Reverse-engineered from `2026 Tues Series 1- Pup HPH R1.xls` against
 * Sailwave's published NewRating; matches every published value to 3 dp
 * across the five HYC test fleets (n=34 finishers).
 *
 * See docs/notes/sailwave/nhc1-reverse-engineering.md §10 for the algorithm
 * and the reference Python `nr_swnhc2015_full` this transcribes.
 */
function swnhc2015Adjustment(
  scores: Map<string, HandicapRaceScore>,
  finisherEntries: Array<[string, HandicapRaceScore]>,
  config: ProgressiveHandicapConfig,
  outlier: Extract<ProgressiveHandicapConfig['outlier'], { strategy: 'reduce-alpha' }>,
  baseTcfByCompetitorId?: Map<string, number>,
): {
  newTcfByCompetitorId: Map<string, number>;
  perFinisherCalc: Map<string, ProgressiveRaceCalc>;
  aggregates: ProgressiveRaceAggregates;
} {
  const finisherCount = finisherEntries.length;
  const newTcfByCompetitorId = new Map<string, number>();
  const perFinisherCalc = new Map<string, ProgressiveRaceCalc>();

  // Carry-forward for non-finishers. Same in suppressed and normal paths.
  const carryForwardNonFinishers = () => {
    for (const [cid, s] of scores) {
      if (newTcfByCompetitorId.has(cid)) continue;
      if (s.tcfApplied != null) newTcfByCompetitorId.set(cid, s.tcfApplied);
    }
  };

  // Suppression gate. No update — every competitor keeps their tcfApplied.
  if (finisherCount < config.minFinishers) {
    for (const [cid, s] of finisherEntries) {
      if (s.tcfApplied != null) newTcfByCompetitorId.set(cid, s.tcfApplied);
    }
    carryForwardNonFinishers();
    const ctSum = finisherEntries.reduce((sum, [, s]) => sum + s.correctedTime!, 0);
    const tcfSum = finisherEntries.reduce((sum, [, s]) => sum + s.tcfApplied!, 0);
    const aggregates: NhcRaceAggregates = {
      finisherCount,
      ctAvg: finisherCount > 0 ? ctSum / finisherCount : 0,
      meanTcf: finisherCount > 0 ? tcfSum / finisherCount : 0,
      p50: 0,
      w51: null,
      sMean: 0,
      sStdev: 0,
      sHi: 0,
      sLo: 0,
      extremeCount: 0,
      realignmentFactor: 1,
      updateSuppressed: true,
      minFinishers: config.minFinishers,
    };
    return { newTcfByCompetitorId, perFinisherCalc, aggregates };
  }

  // Per-boat baselines, indexed parallel to finisherEntries.
  const L = finisherEntries.map(([, s]) => s.tcfApplied!);
  // The full-course elapsed time: a boat that sailed one lap of two is
  // compared with the fleet on what it would have taken to sail both.
  const ET = finisherEntries.map(([, s]) => s.courseElapsedTime ?? s.elapsedTime!);
  const CT = finisherEntries.map(([, s]) => s.correctedTime!);

  // Step 1. Performance index O_i = 100 / minutes; fleet P50 = mean(L) / mean(O).
  //         Q_i = O_i × P50 is the Family-B fair handicap (preserves Σ Q = Σ L
  //         by construction).
  const O = ET.map((t) => 100 / (t / 60));
  const meanL = L.reduce((a, b) => a + b, 0) / finisherCount;
  const meanO = O.reduce((a, b) => a + b, 0) / finisherCount;
  const p50 = meanO > 0 ? meanL / meanO : 1;
  const Q = O.map((o) => o * p50);

  // Step 2. Comparative score S_i = Q_i / L_i. Classify extreme on asymmetric
  //         SD thresholds of S (population σ, not sample σ).
  const S = Q.map((q, i) => (L[i] > 0 ? q / L[i] : 1));
  const sMean = S.reduce((a, b) => a + b, 0) / finisherCount;
  const sStdev = Math.sqrt(
    S.reduce((sum, s) => sum + (s - sMean) ** 2, 0) / finisherCount,
  );
  const sHi = sMean + outlier.sdThresholdUp * sStdev;
  const sLo = sMean - outlier.sdThresholdDown * sStdev;
  const extreme = S.map((s) => s > sHi || s < sLo);
  const extremeDirection: Array<'fast' | 'slow' | null> = S.map((s, i) =>
    !extreme[i] ? null : s > sHi ? 'fast' : 'slow',
  );

  // Step 3. Non-extreme branch: optionally recompute W51 from non-extreme
  //         subset only. Fall back to P50 when the subset is empty or the
  //         recompute is disabled.
  const nonExtIdx: number[] = [];
  for (let i = 0; i < finisherCount; i++) if (!extreme[i]) nonExtIdx.push(i);
  let w51: number | null;
  if (outlier.recomputeP50ForNonExtreme && nonExtIdx.length > 0) {
    const meanLn = nonExtIdx.reduce((sum, i) => sum + L[i], 0) / nonExtIdx.length;
    const meanOn = nonExtIdx.reduce((sum, i) => sum + O[i], 0) / nonExtIdx.length;
    w51 = meanOn > 0 ? meanLn / meanOn : p50;
  } else {
    w51 = null;
  }
  const w51Eff = w51 ?? p50;
  const X = O.map((o) => o * w51Eff);

  // Step 4. Per-boat α from the four-way table (extreme × direction).
  //         Extreme boats blend against original Q_i; non-extreme against X_i.
  const alphaApplied = new Array<number>(finisherCount);
  const target = new Array<number>(finisherCount);
  for (let i = 0; i < finisherCount; i++) {
    if (extreme[i]) {
      target[i] = Q[i];
      alphaApplied[i] = Q[i] > L[i] ? outlier.alphaUpReduced : outlier.alphaDownReduced;
    } else {
      target[i] = X[i];
      alphaApplied[i] = X[i] > L[i] ? config.alphaUp : config.alphaDown;
    }
  }

  // Step 5. Blend: Z_i = α_i × target_i + (1 − α_i) × L_i.
  const Z = new Array<number>(finisherCount);
  for (let i = 0; i < finisherCount; i++) {
    Z[i] = alphaApplied[i] * target[i] + (1 - alphaApplied[i]) * L[i];
  }

  // Step 6. Realign by Z51 = Σ(base TCF) / ΣZ over finishers; final value
  //         rounded to 3 dp (matches Sailwave's published NewRating column).
  //         The numerator is each finisher's *series-initial* rating
  //         (nhcStartingTcf), NOT the rating carried into this race: Sailwave
  //         re-anchors the fleet sum to the original base handicaps every race
  //         so cumulative drift doesn't compound. In a first race base ==
  //         carried, so this is a no-op there; it only bites from race 2 on
  //         (issue #147 §3(b)). Falls back to carried ΣL when no base map is
  //         supplied — see calculateHandicapAdjustment.
  const sumBase = finisherEntries.reduce(
    (sum, [cid, s]) => sum + (baseTcfByCompetitorId?.get(cid) ?? s.tcfApplied!),
    0,
  );
  const sumZ = Z.reduce((a, b) => a + b, 0);
  const z51 = sumZ > 0 ? sumBase / sumZ : 1;

  for (let i = 0; i < finisherCount; i++) {
    const [cid, s] = finisherEntries[i];
    const newTcf = Math.round(Z[i] * z51 * 1000) / 1000;
    const calc: NhcRaceCalc = {
      fairTcf: Q[i],
      compScore: S[i],
      isExtreme: extreme[i],
      ...(extremeDirection[i] ? { extremeDirection: extremeDirection[i]! } : {}),
      alphaApplied: alphaApplied[i],
      provisionalTcf: Z[i],
      adjustment: newTcf - s.tcfApplied!,
    };
    perFinisherCalc.set(cid, calc);
    newTcfByCompetitorId.set(cid, newTcf);
  }

  carryForwardNonFinishers();

  const ctSum = CT.reduce((a, b) => a + b, 0);
  const aggregates: NhcRaceAggregates = {
    finisherCount,
    ctAvg: ctSum / finisherCount,
    meanTcf: meanL,
    p50,
    w51,
    sMean,
    sStdev,
    sHi,
    sLo,
    extremeCount: extreme.filter(Boolean).length,
    realignmentFactor: z51,
    updateSuppressed: false,
    minFinishers: config.minFinishers,
  };

  return { newTcfByCompetitorId, perFinisherCalc, aggregates };
}

/**
 * Symmetric single-blend path (ECHO and any future single-α progressive
 * systems with no outlier handling and no realignment).
 *
 *   Q_i       = ΣH / (T_E_i · Σ(1/T_E))        (IS-PI / Family-B form)
 *   newTcf    = TCF_i + α × (Q_i − TCF_i)
 *
 * The legacy ct-mean Q form (Q_i = TCF_i × CT_avg / CT_i) is preserved on the
 * `formulaForm === 'ct-mean'` branch for completeness, but no current
 * production config uses it (NHC1 now goes through SWNHC2015).
 */
function symmetricBlendAdjustment(
  scores: Map<string, HandicapRaceScore>,
  finisherEntries: Array<[string, HandicapRaceScore]>,
  config: ProgressiveHandicapConfig,
): {
  newTcfByCompetitorId: Map<string, number>;
  perFinisherCalc: Map<string, ProgressiveRaceCalc>;
  aggregates: ProgressiveRaceAggregates;
} {
  const alpha = config.alphaUp;
  const finisherCount = finisherEntries.length;
  const ctSum = finisherEntries.reduce((sum, [, s]) => sum + s.correctedTime!, 0);
  const tcfSum = finisherEntries.reduce((sum, [, s]) => sum + s.tcfApplied!, 0);
  // Full-course elapsed times, so a boat on fewer laps is compared on what it
  // would have taken to sail the whole course.
  const courseEt = (s: HandicapRaceScore) => s.courseElapsedTime ?? s.elapsedTime!;
  const sumReciprocalEt = finisherEntries.reduce(
    (sum, [, s]) => sum + (courseEt(s) > 0 ? 1 / courseEt(s) : 0),
    0,
  );
  const ctAvg = finisherCount > 0 ? ctSum / finisherCount : 0;
  const meanTcf = finisherCount > 0 ? tcfSum / finisherCount : 0;
  const updateSuppressed = finisherCount < config.minFinishers;

  const newTcfByCompetitorId = new Map<string, number>();
  const perFinisherCalc = new Map<string, ProgressiveRaceCalc>();

  for (const [cid, s] of finisherEntries) {
    let fairTcf: number;
    if (config.formulaForm === 'is-pi') {
      fairTcf = sumReciprocalEt > 0 && courseEt(s) > 0
        ? tcfSum / (courseEt(s) * sumReciprocalEt)
        : s.tcfApplied!;
    } else {
      fairTcf = s.tcfApplied! * (s.correctedTime! > 0 ? ctAvg / s.correctedTime! : 1);
    }
    const ctRatio = s.tcfApplied! > 0 ? fairTcf / s.tcfApplied! : 1;
    const adjustment = updateSuppressed ? 0 : alpha * (fairTcf - s.tcfApplied!);
    // Round the carried handicap to 3 dp, matching the published ECHO rating
    // (Irish Sailing publishes 3 dp; HalSail carries the rounded value into the
    // next race). The NHC path rounds the same way. Carrying full precision
    // makes a multi-race progression drift from the published numbers and can
    // flip a tight corrected-time finish.
    const newTcf = Math.round((s.tcfApplied! + adjustment) * 1000) / 1000;
    const calc: EchoRaceCalc = { ctRatio, fairTcf, adjustment, alphaApplied: alpha };
    perFinisherCalc.set(cid, calc);
    newTcfByCompetitorId.set(cid, newTcf);
  }

  for (const [cid, s] of scores) {
    if (newTcfByCompetitorId.has(cid)) continue;
    if (s.tcfApplied != null) newTcfByCompetitorId.set(cid, s.tcfApplied);
  }

  const aggregates: EchoRaceAggregates = {
    alpha,
    finisherCount,
    ctAvg,
    meanTcf,
    sumH: tcfSum,
    sumReciprocalEt,
    updateSuppressed,
    minFinishers: config.minFinishers,
  };

  return { newTcfByCompetitorId, perFinisherCalc, aggregates };
}

/**
 * Build the `ProgressiveHandicapConfig` for a fleet. Returns `null` for static
 * fleets (scratch, IRC, PY) — the orchestrator skips phase B in that case.
 *
 * NHC1 reads parameters from `fleet.nhcProfile` when set (inline per-fleet
 * override) and falls back to `DEFAULT_NHC_PROFILE` (the stock SWNHC2015
 * constants) otherwise. Named per-series and per-workspace profile
 * registries are a future milestone (see docs/design/horizon.md).
 */
export function deriveProgressiveHandicapConfig(fleet: Fleet): ProgressiveHandicapConfig | null {
  if (fleet.scoringSystem === 'nhc') {
    const p = fleet.nhcProfile ?? DEFAULT_NHC_PROFILE;
    return {
      alphaUp: p.alphaP,
      alphaDown: p.alphaN,
      outlier: {
        strategy: 'reduce-alpha',
        sdThresholdUp: p.sdOver,
        sdThresholdDown: p.sdUnder,
        alphaUpReduced: p.alphaPX,
        alphaDownReduced: p.alphaNX,
        recomputeP50ForNonExtreme: true,
      },
      realignment: { target: 'prior-mean', minFinishers: p.minFin, includeDNC: false },
      minFinishers: p.minFin,
      formulaForm: 'is-pi',
    };
  }
  if (fleet.scoringSystem === 'echo') {
    const alpha = fleet.echoAlpha ?? ECHO_DEFAULT_ALPHA;
    // Irish Sailing 2022 ECHO Guide sample SI 12: "Handicaps shall not be
    // adjusted after a race in which two or less boats finish."
    return {
      alphaUp: alpha,
      alphaDown: alpha,
      outlier: { strategy: 'none' },
      realignment: { target: 'none' },
      minFinishers: 3,
      formulaForm: 'is-pi',
    };
  }
  return null;
}

/**
 * Round x to the nearest tenth; 0.05 rounds up, per RRS Appendix A9.
 * Used for redress (RDG) averages.
 */
function roundToTenth(x: number): number {
  return Math.floor(x * 10 + 0.5) / 10;
}

/**
 * Resolve an RDG redress score from a competitor's already-computed per-race
 * points and codes. Shared by the scratch and handicap standings passes.
 *
 * - `stated` → the entered points.
 * - `races_before` → mean of races before this one.
 * - `all_races` (default) → mean of every other race, including the boat's own
 *   non-finishing scores (RRS A9(a); HalSail RDG type 1).
 * - `all_races_excl_dnc` → as `all_races`, but DNC results are dropped from the
 *   pool up to the series discard allowance (HalSail RDG type 2). Excess DNCs
 *   beyond what may be discarded stay in the mean.
 * - `redressIncludeRaces` / `redressExcludeRaces` further scope the pool.
 *
 * Races with no finishers (`raceExcluded`) are never in the pool. An empty pool
 * falls back to the DNF score.
 */
function resolveRedressScore(
  finish: Finish,
  raceIdx: number,
  allPoints: number[],
  allCodes: (ResultCode | null)[],
  races: Race[],
  raceExcluded: boolean[],
  fallbackPoints: number,
  discardAllowance: number,
  fleetId?: string,
  highPoint = false,
  /** Races the boat was not in this fleet for: not sailed here, so no part
   *  of its average. */
  notInFleet?: boolean[],
): number {
  if (finish.redressMethod === 'stated') {
    const { value, gap } = resolvePerFleetScalar(finish.redressPointsByFleet, finish.redressPoints, fleetId);
    // Per-fleet gap (boat in per-fleet mode with no value for this fleet): redress
    // is a benefit the boat is entitled to, so fall through to the A9(a) average
    // below rather than fabricating or DNF-ing. Uniform mode is unchanged.
    if (!gap) return value ?? fallbackPoints;
  }

  let poolIndices: number[];
  if (finish.redressIncludeRaceIds && finish.redressIncludeRaceIds.length > 0) {
    const includeSet = new Set(finish.redressIncludeRaceIds);
    poolIndices = races
      .map((r, i) => ({ r, i }))
      .filter(({ r, i }) => includeSet.has(r.id) && i !== raceIdx)
      .map(({ i }) => i);
    if (finish.redressIncludeAllLater) {
      // "all later" is positional: every race sailed after the latest included
      // one, measured by race number (the order column), not by id.
      const includedNumbers = races.filter((r) => includeSet.has(r.id)).map((r) => r.raceNumber);
      const maxIncluded = includedNumbers.length > 0 ? Math.max(...includedNumbers) : -Infinity;
      const laterIndices = races
        .map((r, i) => ({ r, i }))
        .filter(({ r, i }) => r.raceNumber > maxIncluded && i !== raceIdx)
        .map(({ i }) => i);
      poolIndices = [...new Set([...poolIndices, ...laterIndices])].sort((a, b) => a - b);
    }
  } else if (finish.redressExcludeRaceIds && finish.redressExcludeRaceIds.length > 0) {
    const excludeSet = new Set(finish.redressExcludeRaceIds);
    poolIndices = races
      .map((_, i) => i)
      .filter((i) =>
        (finish.redressMethod === 'races_before' ? i < raceIdx : i !== raceIdx) &&
        !excludeSet.has(races[i].id),
      );
  } else if (finish.redressMethod === 'races_before') {
    poolIndices = races.map((_, i) => i).filter((i) => i < raceIdx);
  } else {
    poolIndices = races.map((_, i) => i).filter((i) => i !== raceIdx);
  }

  poolIndices = poolIndices.filter((i) => !raceExcluded[i] && !notInFleet?.[i]);

  // A redress score is itself an average of other races; never fold one redress
  // result into another's pool. Otherwise a boat with RDG in two races gets
  // order-dependent values (each averaging the other's placeholder) instead of
  // both equalling the mean of its actually-sailed races. Exclude the boat's
  // other RDG races from every pool.
  poolIndices = poolIndices.filter((i) => allCodes[i] !== 'RDG');

  if (finish.redressMethod === 'all_races_excl_dnc') {
    // Drop the worst DNC results — the most points in low point, the fewest
    // in high point — up to the discard allowance.
    const dncWorstFirst = poolIndices
      .filter((i) => allCodes[i] === 'DNC')
      .sort((a, b) => (highPoint ? allPoints[a] - allPoints[b] : allPoints[b] - allPoints[a]));
    const drop = new Set(dncWorstFirst.slice(0, Math.max(0, discardAllowance)));
    poolIndices = poolIndices.filter((i) => !drop.has(i));
  }

  if (poolIndices.length === 0) return fallbackPoints;
  const avg = poolIndices.reduce((s, i) => s + allPoints[i], 0) / poolIndices.length;
  return roundToTenth(avg);
}

/**
 * The discard rule a series states in place of its threshold list, if any.
 * `countBest` wins over `proportionalDiscard`: the editor keeps the rule it
 * switched away from so switching back loses nothing, and the one it switched
 * to is the one that scores.
 */
export function discardRuleOf(
  series: Pick<Series, 'proportionalDiscard' | 'countBest'>,
): DiscardRule | undefined {
  return series.countBest != null ? { countBest: series.countBest } : series.proportionalDiscard;
}

/**
 * The discard rule a sub-series scores with: its own when it states one, or
 * the series' over the sub-series' own races. Returned as the pair every
 * standings entry point takes — a threshold list and an optional rule that
 * replaces it.
 */
export function subSeriesDiscardsOf(
  subSeries: Pick<SubSeries, 'discards'>,
  seriesThresholds: DiscardThreshold[],
  seriesRule: DiscardRule | undefined,
): { thresholds: DiscardThreshold[]; rule: DiscardRule | undefined } {
  const own = subSeries.discards;
  if (!own) return { thresholds: seriesThresholds, rule: seriesRule };
  switch (own.kind) {
    case 'none':
      return { thresholds: [], rule: undefined };
    case 'countBest':
      return { thresholds: [], rule: { countBest: own.countBest } };
    case 'steps':
      return { thresholds: own.thresholds, rule: undefined };
    case 'proportional':
      return { thresholds: [], rule: { firstAt: own.firstAt, everyRaces: own.everyRaces } };
  }
}

/**
 * Get the number of discards to apply for a given race count.
 *
 * A rule, when the series has one, replaces the thresholds outright:
 *
 * - "Count the best N races": `max(0, sailed - countBest)`. Fewer than N
 *   races sailed means every race counts.
 * - Proportional: `1 + floor((sailed - firstAt) / everyRaces)` once `firstAt`
 *   races have been sailed, and nothing before that. Rounding is down,
 *   matching both the sailing instructions that word it this way and
 *   Sailwave's expression profiles.
 *
 * Otherwise thresholds are checked from highest minRaces to lowest; the first
 * matching threshold's discardCount is returned. Returns 0 if neither applies.
 *
 * @param raceCount  Number of races sailed
 * @param thresholds  Discard thresholds configured for the series
 * @param rule  A count-best or proportional rule, which supersedes `thresholds`
 */
export function getDiscardCount(
  raceCount: number,
  thresholds: DiscardThreshold[],
  rule?: DiscardRule,
): number {
  if (rule && 'countBest' in rule) {
    return Math.max(0, raceCount - rule.countBest);
  }
  if (rule) {
    const { firstAt, everyRaces } = rule;
    if (everyRaces < 1 || raceCount < firstAt) return 0;
    return 1 + Math.floor((raceCount - firstAt) / everyRaces);
  }
  const sorted = [...thresholds].sort((a, b) => b.minRaces - a.minRaces);
  for (const t of sorted) {
    if (raceCount >= t.minRaces) return t.discardCount;
  }
  return 0;
}

// ─── Shared standings-assembly phases ────────────────────────────────────────
//
// `calculateStandings` (scratch) and `calculateHandicapStandings` orchestrate
// the same series-assembly pipeline around their different per-race scoring.
// Each shared phase lives here exactly once: this is the scoring engine, and
// silent drift between the two paths means wrong published results.

/** The per-competitor, per-race series accumulators the race loops fill in.
 *  One entry per competitor; each array is indexed by race. */
interface PerCompetitorSeries {
  racePoints: Map<string, number[]>;
  raceRanks: Map<string, (number | null)[]>;
  raceCodes: Map<string, (ResultCode | null)[]>;
  racePenaltyCodes: Map<string, (PenaltyCode | null)[]>;
  racePenaltyOverrides: Map<string, (number | null)[]>;
  racePenaltyLabels: Map<string, (string | null)[]>;
  racePenaltyInPoints: Map<string, boolean[]>;
  raceRedressFlags: Map<string, boolean[]>;
  /** Races the boat was not in this fleet for (`Race.fleetChanges`). */
  raceNotInFleet: Map<string, boolean[]>;
}

function initPerCompetitorSeries(competitors: Competitor[]): PerCompetitorSeries {
  const per: PerCompetitorSeries = {
    racePoints: new Map(),
    raceRanks: new Map(),
    raceCodes: new Map(),
    racePenaltyCodes: new Map(),
    racePenaltyOverrides: new Map(),
    racePenaltyLabels: new Map(),
    racePenaltyInPoints: new Map(),
    raceRedressFlags: new Map(),
    raceNotInFleet: new Map(),
  };
  for (const c of competitors) {
    per.racePoints.set(c.id, []);
    per.raceRanks.set(c.id, []);
    per.raceCodes.set(c.id, []);
    per.racePenaltyCodes.set(c.id, []);
    per.racePenaltyOverrides.set(c.id, []);
    per.racePenaltyLabels.set(c.id, []);
    per.racePenaltyInPoints.set(c.id, []);
    per.raceRedressFlags.set(c.id, []);
    per.raceNotInFleet.set(c.id, []);
  }
  return per;
}

function groupFinishesByRace(allFinishes: Finish[]): Map<string, Finish[]> {
  const byRace = new Map<string, Finish[]>();
  for (const finish of allFinishes) {
    const list = byRace.get(finish.raceId) ?? [];
    list.push(finish);
    byRace.set(finish.raceId, list);
  }
  for (const [raceId, list] of byRace) byRace.set(raceId, oneFinishPerCompetitor(list));
  return byRace;
}

/** Standings for the degenerate no-competitors / no-races case. */
function emptyStandings(competitors: Competitor[]): Standing[] {
  return competitors.map((c, i) => ({
    rank: i + 1,
    competitor: c,
    racePoints: [],
    raceRanks: [],
    raceCodes: [],
    racePenaltyCodes: [],
    racePenaltyOverrides: [],
    racePenaltyLabels: [],
    racePenaltyInPoints: [],
    raceRedressFlags: [],
    totalPoints: 0,
    netPoints: 0,
    raceDiscards: [],
    raceNonDiscardable: [],
    raceExcluded: [],
  }));
}

/**
 * A race is excluded for a fleet (scores 0, does not count toward the
 * discard threshold, not in the RDG pool — issue #129) unless it was validly
 * held *and* the fleet sailed it. "Validly held" = at least one boat
 * anywhere on the sheet finished (so an abandoned/all-DNC race is excluded
 * for everyone). "The fleet sailed it" = at least one of the fleet's boats
 * came to the start (a non-DNC record); a fleet absent from a race (all
 * implicit DNC) is excluded, but a fleet that came and all retired/DNF'd
 * still scores the race (came-to-start + 1), matching how a multi-fleet sheet
 * is published.
 */
/** Whether anyone sailed this race — one boat with a result and no code. A
 *  race with nothing in it yet reads the same as one nobody finished, and the
 *  difference matters to what the scorer is told about it. */
function raceWasHeld(allRaceFinishes: Finish[]): boolean {
  return allRaceFinishes.some(
    (f) => f.resultCode === null
      && (f.finishTime != null || f.elapsedSecs != null || f.sortOrder !== null),
  );
}

function computeRaceExclusion(
  allRaceFinishes: Finish[],
  fleetFinishes: Finish[],
  codes?: ScoringCodeTable,
): boolean {
  // High point: a race counts for a fleet once one of its boats has a result
  // that counts toward the fleet size, whether or not anyone finished. ISORA
  // scored a race every entrant declared for and none finished, and each of
  // them earned points for it. A race abandoned outright has no results.
  if (codes?.highPoint) {
    return !fleetFinishes.some((f) =>
      f.resultCode === null
        ? f.finishTime != null || f.elapsedSecs != null || f.sortOrder !== null
        : codes.countsInFleetSize(f.resultCode),
    );
  }
  const fleetCameToStart = fleetFinishes.some((f) => f.resultCode !== 'DNC');
  return !(raceWasHeld(allRaceFinishes) && fleetCameToStart);
}

/**
 * The discard allowances derived from the races that actually happened (per
 * issue #129, excluded races earn no discard-threshold credit):
 * - `discardCount` — how many races each competitor discards, capped at the
 *   sailed-race count.
 * - `redressDiscardAllowance` — the uncapped threshold value, which feeds
 *   RDG type 2 (`all_races_excl_dnc` drops worst DNCs up to this many).
 */
function computeDiscardCounts(
  raceExcluded: boolean[],
  discardThresholds: DiscardThreshold[],
  discardRule?: DiscardRule,
): { discardCount: number; redressDiscardAllowance: number } {
  const sailedRaceCount = raceExcluded.filter((x) => !x).length;
  const redressDiscardAllowance = getDiscardCount(sailedRaceCount, discardThresholds, discardRule);
  return {
    discardCount: Math.min(redressDiscardAllowance, sailedRaceCount),
    redressDiscardAllowance,
  };
}

/**
 * Second pass over the sheet: collect RDG finishes and resolve each one via
 * `resolveRedressScore` against the per-race points the race loop produced.
 * Mutates `per.racePoints` / `per.raceRedressFlags` in place.
 *
 * 2+ RDG in the same race is a circular dependency (each boat's average
 * would fold in the other's placeholder), so those races keep their
 * placeholder scores; the returned race numbers let the UI flag them.
 */
function collectAndResolveRdg(args: {
  races: Race[];
  finishesByRace: Map<string, Finish[]>;
  /** Whether a competitor participates in this fleet's race — fleet
   *  membership in that race, and for handicap fleets, not rejected for a
   *  missing rating. */
  eligible: (competitorId: string, raceId: string) => boolean;
  per: PerCompetitorSeries;
  raceExcluded: boolean[];
  fallbackPoints: number;
  discardAllowance: number;
  /** The fleet being scored — selects per-fleet stated redress points. */
  fleetId?: string;
  highPoint?: boolean;
}): number[] {
  const { races, finishesByRace, eligible, per, raceExcluded } = args;

  const rdgAssignments: Array<{ competitorId: string; raceIdx: number; finish: Finish }> = [];
  const rdgCountByRaceId = new Map<string, number>();
  for (let raceIdx = 0; raceIdx < races.length; raceIdx++) {
    for (const f of finishesByRace.get(races[raceIdx].id) ?? []) {
      if (f.resultCode === 'RDG' && f.competitorId !== null && eligible(f.competitorId, races[raceIdx].id)) {
        rdgAssignments.push({ competitorId: f.competitorId, raceIdx, finish: f });
        rdgCountByRaceId.set(
          races[raceIdx].id,
          (rdgCountByRaceId.get(races[raceIdx].id) ?? 0) + 1,
        );
      }
    }
  }

  const circularRaceIds = new Set<string>();
  const circularRedressRaces: number[] = [];
  for (const [raceId, count] of rdgCountByRaceId) {
    if (count >= 2) {
      circularRaceIds.add(raceId);
      const r = races.find((rr) => rr.id === raceId);
      if (r) circularRedressRaces.push(r.raceNumber);
    }
  }

  for (const { competitorId, raceIdx, finish } of rdgAssignments) {
    if (circularRaceIds.has(races[raceIdx].id)) continue; // leave placeholder in place
    per.racePoints.get(competitorId)![raceIdx] = resolveRedressScore(
      finish,
      raceIdx,
      per.racePoints.get(competitorId)!,
      per.raceCodes.get(competitorId)!,
      races,
      raceExcluded,
      args.fallbackPoints,
      args.discardAllowance,
      args.fleetId,
      args.highPoint,
      per.raceNotInFleet.get(competitorId),
    );
    per.raceRedressFlags.get(competitorId)![raceIdx] = true;
    // resultCode 'RDG' is already in per.raceCodes from the race loop
  }

  return circularRedressRaces;
}

/**
 * Per-competitor standings assembly: series totals, non-discardable flags
 * from the code definitions, worst-N discard selection, net points.
 * `competitors` is the list that appears in the standings — for handicap
 * fleets that's the rated competitors only.
 *
 * `races` is the same array the per-competitor accumulators were filled from,
 * index for index; it supplies the per-race scoring options (weighting and
 * discard policy). Weighting is applied here rather than in the race loop so
 * that `per.racePoints` is still unweighted while RDG averages are resolved —
 * a boat's A9 average must not inherit the weighting of *other* races.
 */
function assembleStandings(
  competitors: Competitor[],
  races: Race[],
  per: PerCompetitorSeries,
  raceExcluded: boolean[],
  discardCount: number,
  codes: ScoringCodeTable,
  raceNotScored?: boolean[],
): Standing[] {
  return competitors.map((competitor) => {
    const rawPoints = per.racePoints.get(competitor.id)!;
    // The weighted score is what counts toward the total, so it is what the
    // standings carry: display, export, discard selection and the A8
    // tie-break all read it, and a hand-added row of cells reaches the total.
    // Rounded to a tenth, keeping the engine-wide invariant that a race score
    // is a multiple of 0.1 (a ×1.5 on a 3.5 would otherwise land on 5.25).
    const racePoints = rawPoints.map((p, i) => weightedRacePoints(p, races[i]?.pointsMultiplier));
    const raceRanks = per.raceRanks.get(competitor.id)!;
    const raceCodes = per.raceCodes.get(competitor.id)!;
    const racePenaltyCodes = per.racePenaltyCodes.get(competitor.id)!;
    const racePenaltyOverrides = per.racePenaltyOverrides.get(competitor.id)!;
    const racePenaltyLabels = per.racePenaltyLabels.get(competitor.id)!;
    const racePenaltyInPoints = per.racePenaltyInPoints.get(competitor.id)!;
    const raceRedressFlags = per.raceRedressFlags.get(competitor.id)!;
    const raceNotInFleet = per.raceNotInFleet.get(competitor.id)!;
    // roundToTenth on the series totals: every per-race score is a multiple of
    // 0.1, so summing them is exact in principle but accumulates IEEE noise
    // (e.g. 6.6 - 2.6 = 3.9999999999999996) that would show in the UI.
    const totalPoints = roundToTenth(racePoints.reduce((sum, p) => sum + p, 0));

    // Determine non-discardable flags from code definitions
    const raceNonDiscardable = raceCodes.map((code) => (code ? !codes.discardable(code) : false));

    // Select worst N discardable scores to discard — the highest in low
    // point, the lowest in high point. Excluded races (no finishers), codes
    // that protect against discard, and races the scorer marked "must count"
    // are skipped. Races marked "discard first" are taken before any other,
    // in race order among themselves, whatever their points; the rest follow
    // worst-first, and among equal scores the earliest race is discarded
    // first (Sailwave does the same in high point). Comparison is on the
    // weighted score — the score that actually counts is the one whose
    // removal helps.
    const worse = codes.highPoint ? -1 : 1;
    const raceDiscards = new Array<boolean>(racePoints.length).fill(false);
    if (discardCount > 0) {
      const discardable = racePoints
        .map((p, i) => ({ p, i, first: races[i]?.discardPolicy === 'discardFirst' }))
        .filter(({ i }) =>
          !raceNonDiscardable[i] &&
          !raceExcluded[i] &&
          races[i]?.discardPolicy !== 'mustCount',
        );
      discardable.sort((a, b) =>
        Number(b.first) - Number(a.first) || (a.first ? a.i - b.i : worse * (b.p - a.p) || a.i - b.i),
      );
      const effectiveCount = Math.min(discardCount, discardable.length);
      for (let d = 0; d < effectiveCount; d++) {
        raceDiscards[discardable[d].i] = true;
      }
    }

    const netPoints = roundToTenth(racePoints.reduce(
      (sum, p, i) => sum + (raceDiscards[i] ? 0 : p),
      0,
    ));

    return { rank: 0, competitor, racePoints, raceRanks, raceCodes, racePenaltyCodes, racePenaltyOverrides, racePenaltyLabels, racePenaltyInPoints, raceRedressFlags, totalPoints, netPoints, raceDiscards, raceNonDiscardable, raceExcluded: [...raceExcluded], ...(raceNotScored?.some(Boolean) ? { raceNotScored: [...raceNotScored] } : {}), ...(raceNotInFleet.some(Boolean) ? { raceNotInFleet: [...raceNotInFleet] } : {}) };
  });
}

/**
 * Final sort — lowest net points wins (highest in high point), ties broken
 * per RRS A8 (A8.1 then A8.2, see `tieBreak`) — and rank assignment, with
 * tied competitors sharing the same rank. Sorts and ranks in place.
 */
function sortAndRank(standings: Standing[], codes: ScoringCodeTable): void {
  const better = codes.highPoint ? -1 : 1;
  standings.sort((a, b) => {
    if (a.netPoints !== b.netPoints) {
      return better * (a.netPoints - b.netPoints);
    }
    return tieBreak(a, b, better);
  });
  let rank = 1;
  for (let i = 0; i < standings.length; i++) {
    if (i > 0 && tieBreak(standings[i - 1], standings[i], better) === 0) {
      standings[i].rank = standings[i - 1].rank;
    } else {
      standings[i].rank = rank;
    }
    rank++;
  }
}

/**
 * What scores a fleet beyond its boats, races and finishes. Every field may
 * be left out: absent means none — no discards, no starts, no overrides —
 * and the built-in RRS codes under A5.2.
 */
export interface FleetScoringOptions {
  /** The discard ladder; a `discardRule` supersedes it. */
  discardThresholds?: DiscardThreshold[];
  /** A count-best or proportional rule, superseding the thresholds. */
  discardRule?: DiscardRule;
  /** The code table races are scored by (`seriesCodeTable`), or just the A5
   *  rule for the built-in codes. */
  codes?: CodeScoring;
  /** The series' race starts: gun times, and which fleets each start is for. */
  raceStarts?: RaceStart[];
  /** Per-race rating overrides. */
  ratingOverrides?: RaceRatingOverride[];
  /** fleetId → competitorId → the TCF a progressive chain starts from, in
   *  place of the boat's own starting TCF (a sub-series continuing another). */
  progressiveSeedTcfs?: Map<string, Map<string, number>>;
  /** fleetId → the races struck from that fleet's scoring. */
  excludedRaceIdsByFleet?: Map<string, Set<string>>;
  /** Who counts as an entrant: the all-DNC rule and per-boat overrides. */
  entry?: EntryResolutionOptions;
}

/** {@link calculateStandings}' options: one fleet's, scored on finishing order. */
export interface StandingsOptions {
  discardThresholds?: DiscardThreshold[];
  discardRule?: DiscardRule;
  codes?: CodeScoring;
  /** The fleet being scored, for per-fleet RDG and DPI points. */
  fleetId?: string;
  /** Races struck from this fleet's scoring. */
  excludedRaceIds?: Set<string>;
  /** The series' race starts. Only needed to tell which gun an elapsed time
   *  was measured from, when deciding whether two boats crossed together —
   *  omitted, an elapsed-time tie needs the scorer's own flag. */
  raceStarts?: readonly RaceStart[];
  /** Race id → the boats on this fleet's list that were not in the fleet for
   *  that race (see {@link notInFleetByRace}). */
  notInFleet?: ReadonlyMap<string, ReadonlySet<string>>;
}

/** {@link calculateHandicapStandings}' options: one time-corrected fleet's. */
interface HandicapStandingsOptions {
  raceStarts?: RaceStart[];
  discardThresholds?: DiscardThreshold[];
  discardRule?: DiscardRule;
  codes?: CodeScoring;
  ratingOverrides?: RaceRatingOverride[];
  /** competitorId → the TCF a progressive chain starts from. */
  startingTcfOverrides?: Map<string, number>;
  /** Races struck from this fleet's scoring. */
  excludedRaceIds?: Set<string>;
  /** Race id → the boats on this fleet's list that were not in the fleet for
   *  that race (see {@link notInFleetByRace}). */
  notInFleet?: ReadonlyMap<string, ReadonlySet<string>>;
}

/**
 * Calculate series standings.
 *
 * Races and finishes must cover the same series. Standings are sorted
 * by net_points ascending (lowest wins, after applying discards). Ties broken
 * per RRS A8: A8.1 compares each boat's non-discarded race scores best-to-worst;
 * if still tied, A8.2 counts back from the last race (using all race points,
 * including discards). See `tieBreak`.
 *
 * Non-discardable codes (DNE) are protected from discard selection even
 * when they are the worst score. (A plain BFD is an ordinary, discardable
 * disqualification — see scoring-codes.ts.)
 *
 * @param competitors  All competitors in the series
 * @param races  All races in the series, sorted by raceNumber ascending
 * @param allFinishes  All finishes in the series
 * @returns  Standings array sorted by rank
 */
export function calculateStandings(
  competitors: Competitor[],
  races: Race[],
  allFinishes: Finish[],
  opts: StandingsOptions = {},
): { standings: Standing[]; circularRedressRaces: number[] } {
  const {
    discardThresholds = [],
    discardRule,
    codes: codeScoring = 'seriesEntries',
    fleetId,
    excludedRaceIds,
    raceStarts = [],
    notInFleet,
  } = opts;
  const competitorIds = new Set(competitors.map((c) => c.id));

  if (competitors.length === 0 || races.length === 0) {
    return { standings: emptyStandings(competitors), circularRedressRaces: [] };
  }

  const finishesByRace = groupFinishesByRace(allFinishes);
  const per = initPerCompetitorSeries(competitors);
  const raceExcluded = new Array<boolean>(races.length).fill(false);
  const codes = codeTableOf(codeScoring);
  const missing = codes.missingPoints({ entries: competitors.length, startingArea: 0, finishers: 0 });

  // Race loop: per-race scratch scores into the per-competitor accumulators.
  for (let raceIdx = 0; raceIdx < races.length; raceIdx++) {
    const race = races[raceIdx];
    const allRaceFinishes = finishesByRace.get(race.id) ?? [];
    // A boat out of this fleet for the race has no result in the fleet's race:
    // its finish counts in the fleets it was in, and here it is one of the
    // entries (A5.2) and nothing else — no place, not a starter, not a
    // finisher, not one of high point's n.
    const outOfFleet = notInFleet?.get(race.id);
    const raceFinishes = allRaceFinishes.filter(
      (f) => f.competitorId !== null && competitorIds.has(f.competitorId) && !outOfFleet?.has(f.competitorId),
    );
    const raceFinishMap = new Map(raceFinishes.map((f) => [f.competitorId!, f]));
    const scores = calculateRaceScores(
      raceFinishes,
      competitors,
      codes,
      fleetId,
      startKeyResolver(withRaceFleets(competitors, race), raceStarts.filter((rs) => rs.raceId === race.id)),
    );
    raceExcluded[raceIdx] =
      computeRaceExclusion(allRaceFinishes, raceFinishes, codes) || (excludedRaceIds?.has(race.id) ?? false);
    for (const competitor of competitors) {
      const score = scores.get(competitor.id);
      const rawPoints = score?.points ?? missing;
      // Not in the fleet for the race: it scores what a boat that didn't come
      // to the start scores, carrying no code — it isn't a DNC in a race it
      // sailed, only a race it didn't sail in this fleet.
      const out = outOfFleet?.has(competitor.id) ?? false;
      const code = out ? null : score ? score.resultCode : 'DNC';
      const finish = raceFinishMap.get(competitor.id);
      per.racePoints.get(competitor.id)!.push(raceExcluded[raceIdx] ? 0 : rawPoints);
      per.raceRanks.get(competitor.id)!.push(raceExcluded[raceIdx] ? null : (score?.rank ?? null));
      per.raceNotInFleet.get(competitor.id)!.push(out);
      per.raceCodes.get(competitor.id)!.push(code);
      per.racePenaltyCodes.get(competitor.id)!.push(finish?.penaltyCode ?? null);
      per.racePenaltyOverrides.get(competitor.id)!.push(finish?.penaltyOverride ?? null);
      per.racePenaltyLabels.get(competitor.id)!.push(finish?.penaltyLabel ?? null);
      per.racePenaltyInPoints.get(competitor.id)!.push(!!finish?.penaltyInPoints);
      per.raceRedressFlags.get(competitor.id)!.push(false);
    }
  }

  const { discardCount, redressDiscardAllowance } = computeDiscardCounts(
    raceExcluded,
    discardThresholds,
    discardRule,
  );

  const circularRedressRaces = collectAndResolveRdg({
    races,
    finishesByRace,
    eligible: (competitorId, raceId) => competitorIds.has(competitorId) && !notInFleet?.get(raceId)?.has(competitorId),
    per,
    raceExcluded,
    fallbackPoints: missing,
    discardAllowance: redressDiscardAllowance,
    fleetId,
    highPoint: !!codes.highPoint,
  });

  const standings = assembleStandings(competitors, races, per, raceExcluded, discardCount, codes);
  sortAndRank(standings, codes);

  return { standings, circularRedressRaces };
}

/** A time-corrected fleet's ratings, resolved before its first race. */
interface FleetRatings {
  /** competitorId → the rating applied in the next race: a TCF, or for an
   *  ORC fleet its default option's. A progressive fleet advances it after
   *  every race; for a static fleet it never changes. */
  applied: Map<string, number>;
  /** competitorId → the series-initial rating. SWNHC2015's Step 6
   *  realignment anchors to these, not the carried ratings, so cumulative
   *  drift doesn't compound across a series — see issue #147 §3(b). */
  base: Map<string, number>;
  /** raceId → competitorId → a static fleet's per-race override TCF. */
  overridesByRace: Map<string, Map<string, number>>;
  /** The boats with no rating to score on, each reported. */
  rejections: ScoringRejection[];
  rejectedIds: Set<string>;
}

/**
 * Every boat's rating for a time-corrected fleet, and the boats it can't rate.
 *
 * For a static fleet the applied map never changes. A progressive fleet's is
 * advanced after every race. An ORC fleet's is the map under its *default*
 * option: a race resolved to another option builds its own, and a boat
 * missing that option's field goes unscored in that race rather than being
 * rejected from the series.
 */
function resolveFleetRatings(
  competitors: Competitor[],
  fleet: Fleet,
  progressive: boolean,
  orcDefaultProfile: OrcProfile | null,
  startingTcfOverrides: Map<string, number> | undefined,
  ratingOverrides: RaceRatingOverride[],
): FleetRatings {
  const applied = new Map<string, number>();
  const rejections: ScoringRejection[] = [];
  const rejectedIds = new Set<string>();
  const noTcfReason: ScoringRejection['reason'] = progressive ? 'no_starting_tcf' : 'no_rating';
  for (const c of competitors) {
    const tcf = progressive
      ? getProgressiveStartingTcf(c, fleet)
      : orcDefaultProfile
        // A default computed over the course needs the allowance matrix; the
        // placeholder 1 never reaches a corrected time — every such race
        // replaces the map with that race's computed ratings.
        ? (orcCurveOption(orcDefaultProfile.option)
            ? (orcPcsRatable(c) ? 1 : null)
            : orcProfileRating(c, orcDefaultProfile))
        : getTCF(c, fleet);
    if (tcf == null) {
      rejectedIds.add(c.id);
      rejections.push({ competitorId: c.id, reason: noTcfReason });
    } else {
      applied.set(c.id, tcf);
    }
  }

  // Snapshotted before the race loop starts advancing `applied`.
  const base = new Map(applied);

  // Sub-series seeding: when a block of races is scored mid-chain, the
  // applied TCFs start from the carried end-of-previous-block values rather
  // than the competitors' series-initial ratings. The realignment anchor
  // above deliberately stays series-initial, so a block-by-block computation
  // reproduces the whole-series chain exactly.
  if (progressive && startingTcfOverrides) {
    for (const [competitorId, tcf] of startingTcfOverrides) {
      if (applied.has(competitorId)) applied.set(competitorId, tcf);
    }
  }

  // Per-race rating overrides (mid-series rating change). Static fleets only —
  // progressive systems recompute the rating every race and ignore them. The
  // override's field must match the fleet's system; its value is in the field's
  // own units (see ratingFieldTcf).
  const overrideField = staticRatingField(fleet.scoringSystem);
  const overridesByRace = new Map<string, Map<string, number>>();
  if (overrideField && !progressive) {
    const competitorById = new Map(competitors.map((c) => [c.id, c]));
    for (const o of ratingOverrides) {
      if (o.field !== overrideField) continue;
      const tcf = ratingFieldTcf(overrideField, overrideRatingValue(o, competitorById.get(o.competitorId)));
      if (tcf == null) continue;
      if (!overridesByRace.has(o.raceId)) overridesByRace.set(o.raceId, new Map());
      overridesByRace.get(o.raceId)!.set(o.competitorId, tcf);
    }
  }

  return { applied, base, overridesByRace, rejections, rejectedIds };
}

/** Where a fleet stands in each race's starts. */
interface FleetStarts {
  /** raceId → the timed start that covers the fleet. */
  timedStartByRace: Map<string, RaceStart>;
  /** The races the fleet was put in at all, gun or no gun. A race missing
   *  from here isn't waiting for a time — nobody said this fleet sailed it —
   *  which is what separates the deliberate scratch fallback from a gap. */
  racesWithAStart: Set<string>;
  /** The races that have starts, none of them the fleet's. */
  racesFleetIsOut: Set<string>;
}

/**
 * For each race, the timed start that covers the fleet. A membership-only
 * start (no gun time) only scopes which fleets are in the race — it carries
 * no elapsed-time basis, so it's skipped here and the race falls back to
 * scratch scoring. A start missing the course an ORC option needs is *not*
 * skipped: falling back would score the race scratch under an ORC fleet's
 * name. It is caught when the race is corrected, where nobody is scored and
 * the gap is reported.
 */
function indexRaceStarts(fleet: Fleet, raceStarts: RaceStart[]): FleetStarts {
  const timedStartByRace = new Map<string, RaceStart>();
  const racesWithAStart = new Set<string>();
  for (const rs of raceStarts) {
    if (!rs.fleetIds.includes(fleet.id)) continue;
    racesWithAStart.add(rs.raceId);
    if (rs.startTime) timedStartByRace.set(rs.raceId, rs);
  }
  return { timedStartByRace, racesWithAStart, racesFleetIsOut: racesFleetIsNotIn(fleet.id, raceStarts) };
}

/** One race corrected for a fleet: the scores, and what the race reports. */
interface CorrectedRace {
  scores: Map<string, HandicapRaceScore>;
  /** Boats whose recorded finish is at or before the gun. */
  finishedBeforeStart: string[];
  /** The race resolved to an ORC option that corrects over a course the
   *  start doesn't carry, so nobody in it was scored. */
  orcCourseMissing: boolean;
  orcCourseOption: string | null;
  /** Corrected over the course distance, which lap counts can't scale. */
  correctedOverDistance: boolean;
}

/** A static or progressive fleet's race, corrected on the ratings the boats
 *  carry into it — with a static fleet's overrides for the race over them. */
function correctRaceOnRatings(
  raceFinishes: Finish[],
  ratedCompetitors: Competitor[],
  raceStart: RaceStart,
  applied: Map<string, number>,
  raceOverrides: Map<string, number> | undefined,
  codeScoring: CodeScoring,
): CorrectedRace {
  let ratings = applied;
  if (raceOverrides && raceOverrides.size > 0) {
    ratings = new Map(applied);
    for (const [cid, tcf] of raceOverrides) {
      if (applied.has(cid)) ratings.set(cid, tcf);
    }
  }
  const phaseA = calculateHandicapRaceScores(raceFinishes, ratedCompetitors, raceStart, ratings, codeScoring);
  return {
    scores: phaseA.scores,
    finishedBeforeStart: phaseA.finishedBeforeStart,
    orcCourseMissing: false,
    orcCourseOption: null,
    correctedOverDistance: false,
  };
}

/** An ORC fleet's rating map per scoring option, built as races resolve
 *  their options (most races share one). The default option's map is the
 *  series map the fleet's ratings were resolved into. */
function orcRatingsByOption(
  ratedCompetitors: Competitor[],
  orcDefaultProfile: OrcProfile,
  applied: Map<string, number>,
): (profile: OrcProfile) => Map<string, number> {
  const byOption = new Map<string, Map<string, number>>();
  if (!orcCurveOption(orcDefaultProfile.option)) byOption.set(orcDefaultProfile.option, applied);
  return (profile) => {
    let ratings = byOption.get(profile.option);
    if (!ratings) {
      ratings = new Map();
      for (const c of ratedCompetitors) {
        const value = orcProfileRating(c, profile);
        if (value != null) ratings.set(c.id, value);
      }
      byOption.set(profile.option, ratings);
    }
    return ratings;
  };
}

/**
 * An ORC fleet's race, corrected under the scoring option it resolves to: the
 * start's, else the fleet default — the race committee's call: a wind band, a
 * different single number, or performance curves. On a time-on-distance
 * option the rating map holds allowances in s/NM instead of TCF multipliers,
 * and the race corrects against the scratch boat over the start's recorded
 * distance. On a PCS option the allowances are computed at the race's scoring
 * wind instead of read from the certificate, then corrected the same way.
 * Changing a start's option re-scores in place; finishes stay put.
 *
 * Every score carries the `orc` audit block — the option that scored it, plus
 * the correction ingredients — so published tables can name the method.
 */
function correctOrcRace(
  fleet: Fleet,
  raceFinishes: Finish[],
  ratedCompetitors: Competitor[],
  raceStart: RaceStart,
  ratingsFor: (profile: OrcProfile) => Map<string, number>,
  codeScoring: CodeScoring,
): CorrectedRace {
  const orcProfile = orcRaceProfile(fleet, raceStart);
  // The option corrects over a course the start doesn't carry — the
  // constructed course's legs, or the distance a time-on-distance or
  // model-course race needs. There is nothing to correct with, and correcting
  // by some other method would publish a race scored under rules nobody
  // agreed to, so nobody is scored here and the standings page says which
  // race is waiting for what.
  const orcCourseMissing = !orcStartHasCourse(orcProfile, raceStart);
  let ratings = new Map<string, number>();
  let todContext: TodCorrectionContext | undefined;
  let calcById: Map<string, OrcRaceCalc> | undefined;
  if (!orcCourseMissing && !orcCurveOption(orcProfile.option)) {
    ratings = ratingsFor(orcProfile);
    if (orcProfile.kind === 'tod') todContext = orcCertificateTodContext(raceStart, raceFinishes, ratings);
  } else if (!orcCourseMissing) {
    const computed = computeOrcCourseRace(ratedCompetitors, raceStart, raceFinishes, orcProfile);
    // No usable course inputs after all — score nobody rather than run the
    // placeholder ratings through a time-on-time correction.
    if (computed) {
      ratings = computed.ratingByCompetitorId;
      todContext = computed.todContext;
      calcById = computed.calcByCompetitorId;
    }
  }
  const phaseA = calculateHandicapRaceScores(raceFinishes, ratedCompetitors, raceStart, ratings, codeScoring, todContext);
  const scores = new Map<string, HandicapRaceScore>();
  for (const [cid, s] of phaseA.scores) {
    const calc: OrcRaceCalc =
      calcById?.get(cid) ??
      (todContext && s.tcfApplied != null
        ? {
            option: orcProfile.option,
            todApplied: s.tcfApplied,
            scratchTod: todContext.scratchTod,
            distanceNm: todContext.distanceNm,
          }
        : { option: orcProfile.option });
    scores.set(cid, { ...s, orc: calc });
  }
  return {
    scores,
    finishedBeforeStart: phaseA.finishedBeforeStart,
    orcCourseMissing,
    orcCourseOption: orcCourseMissing ? orcProfile.option : null,
    correctedOverDistance: todContext != null,
  };
}

/**
 * Phase B for a progressive fleet's race: each boat's rating for the next
 * race, merged into its score with the per-finisher intermediates (`nhc` for
 * an NHC fleet, `echo` for ECHO), the TCF history appended — one record per
 * competitor, finisher or not — and the applied ratings advanced.
 */
function advanceProgressiveRatings(
  raceId: string,
  fleet: Fleet,
  scores: Map<string, HandicapRaceScore>,
  config: ProgressiveHandicapConfig,
  ratings: FleetRatings,
  tcfHistory: TcfRecord[],
): { scores: Map<string, HandicapRaceScore>; aggregates: ProgressiveRaceAggregates } {
  const phaseB = calculateHandicapAdjustment(scores, config, ratings.base);
  // The engine produces NhcRaceCalc when outlier.strategy === 'reduce-alpha'
  // and EchoRaceCalc otherwise; the fleet's system decides the same config,
  // so the cast is safe.
  const merged = new Map<string, HandicapRaceScore>();
  for (const [cid, s] of scores) {
    const newTcf = phaseB.newTcfByCompetitorId.get(cid) ?? s.tcfApplied;
    const calc = phaseB.perFinisherCalc.get(cid);
    merged.set(cid, {
      ...s,
      newTcf,
      ...(calc && fleet.scoringSystem === 'nhc' ? { nhc: calc as NhcRaceCalc } : {}),
      ...(calc && fleet.scoringSystem === 'echo' ? { echo: calc as EchoRaceCalc } : {}),
    });
  }
  for (const [cid, newTcf] of phaseB.newTcfByCompetitorId) {
    tcfHistory.push({
      id: `${raceId}-${cid}-${fleet.id}`,
      raceId,
      competitorId: cid,
      fleetId: fleet.id,
      tcfApplied: ratings.applied.get(cid)!,
      newTcf,
    });
    ratings.applied.set(cid, newTcf);
  }
  return { scores: merged, aggregates: phaseB.aggregates };
}

/**
 * A race with no gun recorded for the fleet yet, scored on finishing order so
 * the series stays live. Nothing was corrected, so the handicap fields are
 * empty rather than absent: the publishing path reads them per cell and a
 * blank rating column is the page saying this race wasn't corrected.
 */
function scoreRaceWithoutStart(
  race: Race,
  raceFinishes: Finish[],
  competitors: Competitor[],
  fleet: Fleet,
  raceStarts: RaceStart[],
  codeScoring: CodeScoring,
): Map<string, HandicapRaceScore> {
  const scratchScores = calculateRaceScores(
    raceFinishes,
    competitors,
    codeScoring,
    fleet.id,
    startKeyResolver(withRaceFleets(competitors, race), raceStarts.filter((rs) => rs.raceId === race.id)),
  );
  return new Map(
    [...scratchScores.entries()].map(([id, s]) => [
      id,
      {
        competitorId: id,
        points: s.points,
        place: s.place,
        rank: s.rank,
        resultCode: s.resultCode,
        elapsedTime: null,
        correctedTime: null,
        tcfApplied: null,
        newTcf: null,
      },
    ]),
  );
}

/**
 * Whether a race counts for a time-corrected fleet, and the gaps it reports.
 *
 * `sheetFinishes` is the whole sheet, which says whether the race was held;
 * `fleetRaceFinishes` is this fleet's part of it (issue #129 — see
 * computeRaceExclusion).
 */
function settleHandicapRace(
  race: Race,
  fleet: Fleet,
  sheetFinishes: Finish[],
  fleetRaceFinishes: Finish[],
  codes: ScoringCodeTable,
  starts: FleetStarts,
  forcedExcluded: boolean,
  corrected: CorrectedRace | null,
): { excluded: boolean; notScored: boolean; gaps: RaceScoringGap[] } {
  const fleetNotInRace = starts.racesFleetIsOut.has(race.id);
  let excluded = computeRaceExclusion(sheetFinishes, fleetRaceFinishes, codes) || forcedExcluded || fleetNotInRace;
  let notScored = false;
  const gaps: RaceScoringGap[] = [];

  // Nobody in this race is scored: the option it resolved to corrects over a
  // course the start doesn't carry.
  //
  // Two of this fleet's races have nothing to say about a course, and they
  // are not the same as each other. A race the fleet sat out while others
  // sailed it is settled — the course would change nothing for them, and
  // naming it sends the scorer after a course that is holding nothing up.
  // A race struck for the fleet is settled the same way. But a race with
  // nothing entered in it at all is not settled, it is unstarted work: the
  // scorer has laid a start and not yet a course, and that is precisely when
  // being told so is worth something.
  //
  // A reported race is then excluded, like a race nobody finished. Left to
  // score, every boat in it takes a DNC — boats that started, sailed and
  // crossed the line carrying the code for not coming to the start, in a
  // race the scorer is still assembling. A race waiting for its course
  // hasn't been scored yet; that is what the standings should say, and
  // `notScored` is what tells the page to say it in those words rather
  // than "nobody finished".
  const fleetSatOutAHeldRace = excluded && raceWasHeld(sheetFinishes);
  if (corrected?.orcCourseMissing && !forcedExcluded && !fleetSatOutAHeldRace) {
    gaps.push({
      raceId: race.id,
      fleetId: fleet.id,
      reason: 'orc_course_missing',
      ...(corrected.orcCourseOption ? { option: corrected.orcCourseOption } : {}),
    });
    notScored = true;
    excluded = true;
  }

  // The race has starts and none of them is this fleet's, so the race is not
  // this fleet's and nothing recorded in it scored. Worth saying: the fleet
  // may genuinely have sat the race out, or the scorer may have added it
  // after the starts were laid and never put it in one, and only they can
  // tell the two apart. Reported whether or not anything was recorded —
  // that a race scores nothing here is exactly the news.
  if (fleetNotInRace) {
    gaps.push({ raceId: race.id, fleetId: fleet.id, reason: 'fleet_not_in_race' });
  } else if (!starts.racesWithAStart.has(race.id) && !excluded) {
    // The race has no starts at all, so every fleet is implied to be in it
    // and it falls back to scratch: the scores just built are finishing
    // order carrying a rating system's name. Corrected times are what the
    // fleet exists to publish and a standings table looks the same either
    // way, so say so rather than let it pass for scored. A race that
    // doesn't count for the fleet — not held, or all-DNC, or struck — says
    // nothing about starts and is left alone.
    gaps.push({ raceId: race.id, fleetId: fleet.id, reason: 'fleet_not_in_start' });
  }

  // Boats in this fleet sailed different numbers of laps, but the race was
  // corrected over the course distance, which has no lap to scale by.
  if (corrected?.correctedOverDistance && !excluded && lapsDiffer(finishedRows(fleetRaceFinishes))) {
    gaps.push({ raceId: race.id, fleetId: fleet.id, reason: 'laps_not_applied' });
  }

  return { excluded, notScored, gaps };
}

/**
 * Add one race's scores to each rated boat's series record: points (0 in a
 * race that doesn't count), rank, code, and the scoring penalties (ZFP/SCP/
 * DPI), which apply to finishers in handicap fleets too, never worse than
 * this race's DNF score. High point's n is the fleet's scored boats with a
 * result that counts toward it.
 */
function recordHandicapRace(
  per: PerCompetitorSeries,
  competitors: Competitor[],
  rejectedIds: Set<string>,
  fleet: Fleet,
  scores: Map<string, HandicapRaceScore>,
  fleetRaceFinishes: Finish[],
  outOfFleet: ReadonlySet<string> | undefined,
  settled: { excluded: boolean; notScored: boolean },
  codes: ScoringCodeTable,
): void {
  const penaltyFleetSize = codes.highPoint
    ? [...scores.values()].filter((sc) => (sc.resultCode === null ? sc.place != null : codes.countsInFleetSize(sc.resultCode))).length
    : undefined;
  const penaltyCap = codes.dnfPoints({
    entries: competitors.length,
    startingArea: startingAreaCount(fleetRaceFinishes, codes),
    finishers: [...scores.values()].filter((sc) => sc.place != null).length,
    fleetSize: penaltyFleetSize,
  });
  const finishMap = new Map(fleetRaceFinishes.map((f) => [f.competitorId as string, f]));

  for (const competitor of competitors) {
    if (rejectedIds.has(competitor.id)) continue; // excluded from scoring
    const score = scores.get(competitor.id);
    const rawPoints = score?.points ?? codes.missingPoints({ entries: competitors.length, startingArea: 0, finishers: 0 });
    const finish = finishMap.get(competitor.id);
    const isFinisher = score?.place != null;
    const points = isFinisher ? applyScoringPenalty(rawPoints, finish, penaltyCap, fleet.id, codes, penaltyFleetSize) : rawPoints;
    // Not in the fleet for the race: it scores what a boat that didn't come
    // to the start scores, carrying no code.
    const out = outOfFleet?.has(competitor.id) ?? false;
    per.racePoints.get(competitor.id)!.push(settled.excluded ? 0 : points);
    per.raceRanks.get(competitor.id)!.push(settled.excluded ? null : (score?.rank ?? null));
    per.raceNotInFleet.get(competitor.id)!.push(out);
    // Nothing is scored in a race that isn't scored yet, and that includes
    // the codes: the boats in it finished, and the DNC an unscored boat
    // otherwise takes would say they never started.
    per.raceCodes.get(competitor.id)!.push(
      settled.notScored || out ? null : (score !== undefined ? score.resultCode : 'DNC'),
    );
    per.racePenaltyCodes.get(competitor.id)!.push(isFinisher ? (finish?.penaltyCode ?? null) : null);
    per.racePenaltyOverrides.get(competitor.id)!.push(isFinisher ? (finish?.penaltyOverride ?? null) : null);
    per.racePenaltyLabels.get(competitor.id)!.push(isFinisher ? (finish?.penaltyLabel ?? null) : null);
    per.racePenaltyInPoints.get(competitor.id)!.push(isFinisher && !!finish?.penaltyInPoints);
    per.raceRedressFlags.get(competitor.id)!.push(false);
  }
}

/** A time-corrected fleet's standings: its slice of the series' result, with
 *  the races whose redress refers to itself. */
type HandicapStandingsResult = Omit<FleetStandingsEntry, 'fleet'> & { circularRedressRaces: number[] };

/**
 * Calculate series standings for a time-corrected fleet (IRC, PY, VPRS, ORC,
 * fixed TCF, YTC, NHC or ECHO).
 *
 * Orchestrates the two-phase pipeline:
 *
 *   1. Resolve each boat's rating ({@link resolveFleetRatings}). For static
 *      fleets the map is derived once from the boat's own rating. For
 *      progressive fleets it's seeded from the starting TCF and then advanced
 *      after each race using the adjustment phase's output.
 *   2. For each race: phase A corrects it — on the boats' ratings
 *      ({@link correctRaceOnRatings}), or under the ORC option it resolves to
 *      ({@link correctOrcRace}) — and phase B, for progressive fleets only
 *      ({@link advanceProgressiveRatings}), computes the TCFs for race N+1
 *      plus per-finisher intermediates and fleet aggregates for
 *      explainability.
 *
 * Races without a start time fall back to scratch scoring so the series stays
 * live. Discards apply identically to scratch standings.
 */
function calculateHandicapStandings(
  competitors: Competitor[],
  races: Race[],
  allFinishes: Finish[],
  fleet: Fleet,
  opts: HandicapStandingsOptions = {},
): HandicapStandingsResult {
  const {
    raceStarts = [],
    discardThresholds = [],
    discardRule,
    codes: codeScoring = 'seriesEntries',
    ratingOverrides = [],
    startingTcfOverrides,
    excludedRaceIds,
    notInFleet,
  } = opts;
  const codes = codeTableOf(codeScoring);
  const config = deriveProgressiveHandicapConfig(fleet);
  const isNhc = fleet.scoringSystem === 'nhc';
  const isEcho = fleet.scoringSystem === 'echo';
  const isOrc = fleet.scoringSystem === 'orc';
  const orcDefaultProfile = isOrc ? orcFleetProfile(fleet) : null;

  const ratings = resolveFleetRatings(competitors, fleet, config !== null, orcDefaultProfile, startingTcfOverrides, ratingOverrides);
  const raceGaps: RaceScoringGap[] = [];

  if (competitors.length === 0 || races.length === 0) {
    const rated = competitors.filter((c) => !ratings.rejectedIds.has(c.id));
    return {
      standings: emptyStandings(rated),
      rejections: ratings.rejections,
      raceGaps,
      ...(isNhc ? { nhcRaceScoresByRaceId: new Map(), nhcAggregatesByRaceId: new Map() } : {}),
      ...(isEcho ? { echoRaceScoresByRaceId: new Map(), echoAggregatesByRaceId: new Map() } : {}),
      ...(isOrc ? { orcRaceScoresByRaceId: new Map() } : {}),
      ...(config ? { tcfHistory: [] } : {}),
      circularRedressRaces: [],
    };
  }

  const starts = indexRaceStarts(fleet, raceStarts);
  const finishesByRace = groupFinishesByRace(finishesScoredFor(fleet, allFinishes));
  const ratedCompetitors = competitors.filter((c) => !ratings.rejectedIds.has(c.id));
  const orcRatingsFor = orcDefaultProfile ? orcRatingsByOption(ratedCompetitors, orcDefaultProfile, ratings.applied) : null;

  // Progressive-system outputs collected across races. NHC and ECHO each
  // get their own per-system maps (HandicapRaceScore.nhc / .echo); the TCF
  // history is shared across both progressive systems.
  const nhcRaceScoresByRaceId = new Map<string, Map<string, HandicapRaceScore>>();
  const nhcAggregatesByRaceId = new Map<string, NhcRaceAggregates>();
  const echoRaceScoresByRaceId = new Map<string, Map<string, HandicapRaceScore>>();
  const echoAggregatesByRaceId = new Map<string, EchoRaceAggregates>();
  const orcRaceScoresByRaceId = new Map<string, Map<string, HandicapRaceScore>>();
  const tcfHistory: TcfRecord[] = [];

  const per = initPerCompetitorSeries(competitors);
  const raceExcluded = new Array<boolean>(races.length).fill(false);
  // The subset of `raceExcluded` that is excluded for want of a course rather
  // than for want of finishers — the two read identically in the standings and
  // do not mean the same thing.
  const raceNotScored = new Array<boolean>(races.length).fill(false);
  const fleetCompetitorIds = new Set(competitors.map((c) => c.id));

  for (let raceIdx = 0; raceIdx < races.length; raceIdx++) {
    const race = races[raceIdx];
    // The whole sheet, which says whether the race was held at all, and the
    // part of it that is this fleet's to score: a boat out of the fleet for
    // the race is one of its entries and nothing else — no place, not a
    // starter, not a finisher, not one of high point's n.
    const sheetFinishes = finishesByRace.get(race.id) ?? [];
    const outOfFleet = notInFleet?.get(race.id);
    const raceFinishes = outOfFleet?.size
      ? sheetFinishes.filter((f) => f.competitorId === null || !outOfFleet.has(f.competitorId))
      : sheetFinishes;
    const raceStart = starts.timedStartByRace.get(race.id);
    // A race struck for this fleet scores 0 and — crucially — must not advance
    // the progressive chain, so phase B is skipped (the handicap holds across
    // the struck race, as if it weren't sailed for this fleet).
    const forcedExcluded = excludedRaceIds?.has(race.id) ?? false;

    let scores: Map<string, HandicapRaceScore>;
    let corrected: CorrectedRace | null = null;
    if (raceStart) {
      corrected = orcRatingsFor
        ? correctOrcRace(fleet, raceFinishes, ratedCompetitors, raceStart, orcRatingsFor, codeScoring)
        : correctRaceOnRatings(raceFinishes, ratedCompetitors, raceStart, ratings.applied, ratings.overridesByRace.get(race.id), codeScoring);
      for (const competitorId of corrected.finishedBeforeStart) {
        ratings.rejections.push({ competitorId, raceId: race.id, reason: 'finish_before_start' });
      }
      scores = corrected.scores;
      if (isOrc) orcRaceScoresByRaceId.set(race.id, scores);
      if (config && !forcedExcluded) {
        const advanced = advanceProgressiveRatings(race.id, fleet, scores, config, ratings, tcfHistory);
        scores = advanced.scores;
        if (isNhc) {
          nhcRaceScoresByRaceId.set(race.id, scores);
          nhcAggregatesByRaceId.set(race.id, advanced.aggregates as NhcRaceAggregates);
        } else if (isEcho) {
          echoRaceScoresByRaceId.set(race.id, scores);
          echoAggregatesByRaceId.set(race.id, advanced.aggregates as EchoRaceAggregates);
        }
      }
    } else {
      scores = scoreRaceWithoutStart(race, raceFinishes, competitors, fleet, raceStarts, codeScoring);
    }

    // Phase B records the progressive scores for the races it ran on. Record
    // what the other races scored too: a race phase B skipped — no gun to
    // correct against, or struck for this fleet — is still a scored column in
    // the standings, and the publishing path reads these maps for its per-race
    // detail. A race missing from them publishes a summary column whose points
    // nothing on the page explains.
    if (isNhc && !nhcRaceScoresByRaceId.has(race.id)) nhcRaceScoresByRaceId.set(race.id, scores);
    if (isEcho && !echoRaceScoresByRaceId.has(race.id)) echoRaceScoresByRaceId.set(race.id, scores);

    const fleetRaceFinishes = raceFinishes.filter((f) => f.competitorId !== null && fleetCompetitorIds.has(f.competitorId));
    const settled = settleHandicapRace(race, fleet, sheetFinishes, fleetRaceFinishes, codes, starts, forcedExcluded, corrected);
    raceExcluded[raceIdx] = settled.excluded;
    raceNotScored[raceIdx] = settled.notScored;
    raceGaps.push(...settled.gaps);
    recordHandicapRace(per, competitors, ratings.rejectedIds, fleet, scores, fleetRaceFinishes, outOfFleet, settled, codes);
  }

  const { discardCount, redressDiscardAllowance } = computeDiscardCounts(
    raceExcluded,
    discardThresholds,
    discardRule,
  );

  // Resolve RDG against the per-race points computed above, then they
  // participate in discards/totals normally. Rejected (unrated) competitors
  // are excluded from scoring entirely, RDG included.
  const circularRedressRaces = collectAndResolveRdg({
    races,
    finishesByRace,
    eligible: (competitorId, raceId) =>
      fleetCompetitorIds.has(competitorId) && !ratings.rejectedIds.has(competitorId) && !notInFleet?.get(raceId)?.has(competitorId),
    per,
    raceExcluded,
    fallbackPoints: codes.missingPoints({ entries: competitors.length, startingArea: 0, finishers: 0 }),
    discardAllowance: redressDiscardAllowance,
    fleetId: fleet.id,
    highPoint: !!codes.highPoint,
  });

  const standings = assembleStandings(ratedCompetitors, races, per, raceExcluded, discardCount, codes, raceNotScored);
  sortAndRank(standings, codes);

  return {
    standings,
    rejections: ratings.rejections,
    raceGaps,
    ...(isNhc ? { nhcRaceScoresByRaceId, nhcAggregatesByRaceId } : {}),
    ...(isEcho ? { echoRaceScoresByRaceId, echoAggregatesByRaceId } : {}),
    ...(isOrc ? { orcRaceScoresByRaceId } : {}),
    ...(config ? { tcfHistory } : {}),
    circularRedressRaces,
  };
}

/** One fleet's slice of a {@link calculateFleetStandings} result. */
export interface FleetStandingsEntry {
  fleet: Fleet;
  standings: Standing[];
  rejections: ScoringRejection[];
  /** Races this fleet cannot score under the option they resolved to. */
  raceGaps: RaceScoringGap[];
  // Progressive-only outputs. NHC fleets populate the nhc* fields; ECHO
  // fleets populate the echo* fields. The TCF history is shared (same
  // record shape, fleetId disambiguates).
  nhcRaceScoresByRaceId?: Map<string, Map<string, HandicapRaceScore>>;
  nhcAggregatesByRaceId?: Map<string, NhcRaceAggregates>;
  echoRaceScoresByRaceId?: Map<string, Map<string, HandicapRaceScore>>;
  echoAggregatesByRaceId?: Map<string, EchoRaceAggregates>;
  /** ORC fleets: per-race scores carrying the `orc` audit block. */
  orcRaceScoresByRaceId?: Map<string, Map<string, HandicapRaceScore>>;
  tcfHistory?: TcfRecord[];
}

export interface FleetStandingsResult {
  fleetStandings: FleetStandingsEntry[];
  circularRedressRaces: number[];
}

/**
 * Detect per-fleet point gaps for one fleet: a multi-fleet boat that is in
 * per-fleet mode (has a populated `redressPointsByFleet` / `penaltyOverrideByFleet`
 * map) but has no entry for *this* fleet. Such a boat is still scored — RDG via
 * the A9(a) average, DPI with no penalty — but the scorer must be told a value
 * is missing, so each gap becomes a `ScoringRejection` surfaced on the fleet's
 * standings.
 *
 * DPI gaps are only flagged on finisher rows (a DPI on a non-finisher is never
 * applied). RDG gaps are flagged regardless, since redress applies to
 * finishers and non-finishers alike.
 */
function detectPerFleetGaps(
  fleet: Fleet,
  fleetCompetitors: Competitor[],
  allFinishes: Finish[],
): ScoringRejection[] {
  const ids = new Set(fleetCompetitors.map((c) => c.id));
  const out: ScoringRejection[] = [];
  for (const f of allFinishes) {
    if (f.competitorId === null || !ids.has(f.competitorId)) continue;
    const rdgByFleet = f.redressPointsByFleet;
    if (
      f.resultCode === 'RDG' &&
      f.redressMethod === 'stated' &&
      rdgByFleet &&
      Object.keys(rdgByFleet).length > 0 &&
      !Object.prototype.hasOwnProperty.call(rdgByFleet, fleet.id)
    ) {
      out.push({ competitorId: f.competitorId, reason: 'rdg_missing_fleet_points' });
    }
    const dpiByFleet = f.penaltyOverrideByFleet;
    if (
      penaltyIsStatedPoints(f) &&
      f.sortOrder !== null &&
      dpiByFleet &&
      Object.keys(dpiByFleet).length > 0 &&
      !Object.prototype.hasOwnProperty.call(dpiByFleet, fleet.id)
    ) {
      out.push({ competitorId: f.competitorId, reason: 'dpi_missing_fleet_points' });
    }
  }
  return out;
}

/**
 * Calculate series standings grouped by fleet.
 *
 * Each fleet is scored independently: the penalty point base N is the fleet
 * size, not the total competitor count. Fleets are returned in displayOrder.
 *
 * Competitors whose fleetId does not match any supplied fleet are grouped into
 * a synthetic "Unknown" fleet at the end (should not happen after migration).
 *
 * @param fleets  All fleets in the series, in displayOrder
 * @param competitors  All competitors in the series
 * @param races  All races in the series, sorted by raceNumber ascending
 * @param allFinishes  All finishes in the series
 * @param discardThresholds  Discard rules for this series
 * @param dnfScoring  the series' A5 rule alone, or its full code table
 * @param raceStarts  All race starts in the series (for handicap fleets)
 * @param ratingOverrides  Per-race static-rating overrides
 * @param progressiveSeedTcfs  Per-fleet applied-TCF seeds (fleetId →
 *   competitorId → TCF) for scoring a block of races mid-chain; see
 *   calculateSubSeriesFleetStandings
 * @param excludedRaceIdsByFleet  Per-fleet race exclusions (fleetId → set of
 *   raceIds that don't count for that fleet). Strikes a race for one fleet
 *   only; the race vanishes from that fleet's points, discards, race count, and
 *   chain. Fed from whole-series `Series.raceFleetExclusions` or a sub-series'
 *   own exclusions — build it with {@link buildRaceFleetExclusionMap}.
 */
// ─── Entry resolution ────────────────────────────────────────────────────────

/**
 * Whether a competitor is entered in a scoring scope (a whole series or one
 * sub-series), and what decided it. A boat that is not entered is a
 * non-entrant there: off the ranking, out of the entry count that RRS A5.2
 * DNC/DNF points are based on, and — because `calculateRaceScores` ignores
 * finishes for boats it isn't given — scored in no race, so a non-entrant that
 * crossed the line moves the boats behind it up a place.
 *
 * Three things decide it, in precedence order:
 *  1. a per-scope override (`CompetitorEntryOverride`) — the scorer's explicit
 *     answer for this boat in this scope, either way;
 *  2. the competitor's own `excluded` flag — not entered in the series at all;
 *  3. the automatic rule (`excludeDncOnlyCompetitors`): a boat with no result
 *     other than DNC across the scope's races is treated as not entered.
 * Otherwise the boat is entered.
 */
export type EntryStatus =
  | { entered: true; via: 'default' | 'override' }
  | { entered: false; via: 'competitor' | 'override' | 'dncOnly' };

export interface EntryResolutionOptions {
  /** Treat a boat that is all-DNC across the scope's races as not entered —
   *  Sailwave's "mark all un-sailed competitors as excluded", HalSail's
   *  "exclude boats with only DNC". */
  excludeDncOnlyCompetitors?: boolean;
  /** The scope's per-boat pins; see `CompetitorEntryOverride`. */
  competitorOverrides?: readonly CompetitorEntryOverride[];
}

export function resolveEntryStatuses(
  competitors: readonly Competitor[],
  races: readonly Race[],
  finishes: readonly Finish[],
  opts: EntryResolutionOptions = {},
): Map<string, EntryStatus> {
  const overrideById = new Map(
    (opts.competitorOverrides ?? []).map((o) => [o.competitorId, o.status] as const),
  );
  const participating = opts.excludeDncOnlyCompetitors
    ? subSeriesEntrantIds([...races], [...finishes])
    : null;
  const out = new Map<string, EntryStatus>();
  for (const c of competitors) {
    const override = overrideById.get(c.id);
    if (override === 'included') out.set(c.id, { entered: true, via: 'override' });
    else if (override === 'excluded') out.set(c.id, { entered: false, via: 'override' });
    else if (c.excluded) out.set(c.id, { entered: false, via: 'competitor' });
    else if (participating && !participating.has(c.id)) out.set(c.id, { entered: false, via: 'dncOnly' });
    else out.set(c.id, { entered: true, via: 'default' });
  }
  return out;
}

/** The competitors entered in a scope — `resolveEntryStatuses` filtered to the
 *  boats that are in, in the original order. */
export function resolveEntrants(
  competitors: readonly Competitor[],
  races: readonly Race[],
  finishes: readonly Finish[],
  opts: EntryResolutionOptions = {},
): Competitor[] {
  const statuses = resolveEntryStatuses(competitors, races, finishes, opts);
  return competitors.filter((c) => statuses.get(c.id)?.entered);
}

/**
 * Group a flat `{ raceId, fleetId }[]` exclusion list into the per-fleet map
 * `calculateFleetStandings` consumes: fleetId → set of struck raceIds. Returns
 * `undefined` when there are no exclusions, so callers pass nothing in the
 * common case. Scope-neutral — the same shape backs series- and sub-series-
 * scoped exclusions.
 */
export function buildRaceFleetExclusionMap(
  exclusions: RaceFleetExclusion[] | undefined,
): Map<string, Set<string>> | undefined {
  if (!exclusions || exclusions.length === 0) return undefined;
  const byFleet = new Map<string, Set<string>>();
  for (const ex of exclusions) {
    const set = byFleet.get(ex.fleetId) ?? new Set<string>();
    set.add(ex.raceId);
    byFleet.set(ex.fleetId, set);
  }
  return byFleet;
}

/** The fleet competitors in no known fleet are scored under. */
export const UNKNOWN_FLEET_ID = '__unknown__';

/** A finish sheet's rows that crossed the line: the ones a lap count is
 *  about. */
function finishedRows(finishes: Finish[]): Finish[] {
  return finishes.filter((f) => f.resultCode === null);
}

/** The races in which a fleet ranked on finishing order had boats on
 *  different numbers of laps. There is no time to scale, and a boat a lap
 *  down placed by the order it crossed the line in would be ranked as though
 *  it had sailed the full course, so the scorer is told. */
function scratchLapsGaps(
  fleet: Fleet,
  fleetCompetitors: Competitor[],
  races: Race[],
  allFinishes: Finish[],
  notIn: Set<string>,
  excluded: Set<string> | undefined,
  outOfFleet?: ReadonlyMap<string, ReadonlySet<string>>,
): RaceScoringGap[] {
  const ids = new Set(fleetCompetitors.map((c) => c.id));
  const gaps: RaceScoringGap[] = [];
  for (const race of races) {
    if (notIn.has(race.id) || excluded?.has(race.id)) continue;
    const out = outOfFleet?.get(race.id);
    const rows = allFinishes.filter(
      (f) => f.raceId === race.id && f.competitorId !== null && ids.has(f.competitorId) && !out?.has(f.competitorId),
    );
    if (lapsDiffer(finishedRows(rows))) gaps.push({ raceId: race.id, fleetId: fleet.id, reason: 'laps_not_applied' });
  }
  return gaps;
}

/**
 * For one fleet: race id → the boats on its list that were not in it for
 * that race. Undefined when every boat was in the fleet for every race, the
 * common case. See {@link boatsOutOfFleet} for one race.
 */
export function notInFleetByRace(
  fleetId: string,
  fleetCompetitors: readonly Competitor[],
  races: readonly Race[],
): Map<string, Set<string>> | undefined {
  let out: Map<string, Set<string>> | undefined;
  // A race with no changes still leaves out a boat that is on the list only
  // because it was added to the fleet for some other race.
  for (const race of races) {
    for (const c of fleetCompetitors) {
      if (fleetsInRace(c, race).includes(fleetId)) continue;
      out ??= new Map();
      const set = out.get(race.id) ?? new Set<string>();
      set.add(c.id);
      out.set(race.id, set);
    }
  }
  return out;
}

/**
 * Standings for every fleet of a series: each fleet scored on its own — on
 * finishing order, or time-corrected under its handicap system — over the
 * series' entrants, with competitors in no known fleet scored together under
 * {@link UNKNOWN_FLEET_ID}.
 */
export function calculateFleetStandings(
  fleets: Fleet[],
  competitors: Competitor[],
  races: Race[],
  allFinishes: Finish[],
  opts: FleetScoringOptions = {},
): FleetStandingsResult {
  const {
    discardThresholds = [],
    discardRule,
    codes = 'seriesEntries',
    raceStarts = [],
    ratingOverrides = [],
    progressiveSeedTcfs,
    excludedRaceIdsByFleet,
    entry,
  } = opts;
  const sorted = [...fleets].sort((a, b) => a.displayOrder - b.displayOrder);
  const knownFleetIds = new Set(fleets.map((f) => f.id));

  // Only entrants are scored; see resolveEntryStatuses for what decides that.
  const entrants = resolveEntrants(competitors, races, allFinishes, entry);

  // A boat is on a fleet's list when it sails in the fleet in at least one
  // of these races — its series fleets, less any it is out of for every race,
  // plus any it was added to for one (`Race.fleetChanges`).
  const competitorsByFleet = new Map<string, Competitor[]>();
  const orphans: Competitor[] = [];
  for (const competitor of entrants) {
    let placedInAtLeastOneFleet = false;
    for (const fleetId of fleetsInAnyRace(competitor, races)) {
      if (knownFleetIds.has(fleetId)) {
        const list = competitorsByFleet.get(fleetId) ?? [];
        list.push(competitor);
        competitorsByFleet.set(fleetId, list);
        placedInAtLeastOneFleet = true;
      }
    }
    if (!placedInAtLeastOneFleet) {
      orphans.push(competitor);
    }
  }

  const allCircular: number[] = [];
  const fleetStandings = sorted.map((fleet) => {
    const fleetCompetitors = competitorsByFleet.get(fleet.id) ?? [];
    const outOfFleet = notInFleetByRace(fleet.id, fleetCompetitors, races);
    // A race excluded for this fleet is struck like an abandoned heat: it stays
    // a column in the block (so the per-race arrays line up with the other
    // fleets) but scores 0, earns no discard credit, and — for progressive
    // fleets — does not advance the handicap chain. Other fleets still score it.
    const excluded = excludedRaceIdsByFleet?.get(fleet.id);
    if (fleet.scoringSystem !== 'scratch') {
      const { standings, rejections, raceGaps, nhcRaceScoresByRaceId, nhcAggregatesByRaceId, echoRaceScoresByRaceId, echoAggregatesByRaceId, orcRaceScoresByRaceId, tcfHistory, circularRedressRaces } = calculateHandicapStandings(
        fleetCompetitors,
        races,
        allFinishes,
        fleet,
        {
          raceStarts,
          discardThresholds,
          codes,
          ratingOverrides,
          startingTcfOverrides: progressiveSeedTcfs?.get(fleet.id),
          excludedRaceIds: excluded,
          discardRule,
          notInFleet: outOfFleet,
        },
      );
      allCircular.push(...circularRedressRaces);
      return { fleet, standings, rejections: [...rejections, ...detectPerFleetGaps(fleet, fleetCompetitors, allFinishes)], raceGaps, nhcRaceScoresByRaceId, nhcAggregatesByRaceId, echoRaceScoresByRaceId, echoAggregatesByRaceId, orcRaceScoresByRaceId, tcfHistory };
    }
    // A scratch fleet is scored by `calculateStandings`, which takes no
    // starts, so the races this fleet is not in join the ones a scorer struck
    // by hand: both mean the same thing to it — this race is not ours.
    const notIn = racesFleetIsNotIn(fleet.id, raceStarts);
    const { standings, circularRedressRaces } = calculateStandings(
      fleetCompetitors,
      races,
      allFinishes,
      {
        discardThresholds,
        codes,
        fleetId: fleet.id,
        excludedRaceIds: notIn.size > 0 ? new Set([...(excluded ?? []), ...notIn]) : excluded,
        discardRule,
        raceStarts,
        notInFleet: outOfFleet,
      },
    );
    allCircular.push(...circularRedressRaces);
    const raceGaps = scratchLapsGaps(fleet, fleetCompetitors, races, allFinishes, notIn, excluded, outOfFleet);
    return { fleet, standings, rejections: detectPerFleetGaps(fleet, fleetCompetitors, allFinishes), raceGaps };
  });

  if (orphans.length > 0) {
    const unknownFleet: Fleet = { id: UNKNOWN_FLEET_ID, seriesId: '', name: 'Unknown', displayOrder: 9999, scoringSystem: 'scratch' };
    const { standings, circularRedressRaces } = calculateStandings(
      orphans,
      races,
      allFinishes,
      {
        discardThresholds,
        codes,
        discardRule,
      },
    );
    allCircular.push(...circularRedressRaces);
    fleetStandings.push({ fleet: unknownFleet, standings, rejections: [], raceGaps: [] });
  }

  return { fleetStandings, circularRedressRaces: [...new Set(allCircular)].sort((a, b) => a - b) };
}

// ─── Sub-series ──────────────────────────────────────────────────────────────

/**
 * Competitors counted as entrants of a block of races: those with any
 * recorded result other than DNC in at least one of the races. A boat that
 * never came to the start area across an entire sub-series isn't an entrant
 * in it — it is left out of that block's standings and out of the entry
 * count its DNC/DNS penalty scores are based on.
 */
export function subSeriesEntrantIds(blockRaces: Race[], allFinishes: Finish[]): Set<string> {
  const raceIds = new Set(blockRaces.map((r) => r.id));
  const entrants = new Set<string>();
  for (const f of allFinishes) {
    if (f.competitorId === null || !raceIds.has(f.raceId)) continue;
    // Any finish row that isn't an explicit DNC is participation — a
    // position-based finish, a timed finish, or a coded result (DNS, DNF,
    // RDG, …) all mean the boat took part in the block.
    if (f.resultCode !== 'DNC') entrants.add(f.competitorId);
  }
  return entrants;
}

/**
 * Resolve each sub-series' selected races (its `raceIds` membership), sorted by
 * raceNumber. Sub-series are returned in displayOrder. A sub-series may select
 * any subset of the series' races and selections may overlap.
 */
export function groupRacesBySubSeries(
  subSeriesList: SubSeries[],
  races: Race[],
): { subSeries: SubSeries; races: Race[] }[] {
  const byId = new Map(races.map((r) => [r.id, r]));
  return [...subSeriesList]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map((subSeries) => ({
      subSeries,
      races: subSeries.raceIds
        .map((id) => byId.get(id))
        .filter((r): r is Race => r !== undefined)
        .sort((a, b) => a.raceNumber - b.raceNumber),
    }));
}

/**
 * Order sub-series so any `continue`-from source is computed before the
 * sub-series that continues it. Falls back to displayOrder and tolerates
 * cycles (a cyclic edge is simply ignored, the dependent seeding from base).
 */
function orderSubSeriesForComputation(subSeriesList: SubSeries[]): SubSeries[] {
  const byId = new Map(subSeriesList.map((s) => [s.id, s]));
  const done = new Set<string>();
  const out: SubSeries[] = [];
  const visit = (s: SubSeries, stack: Set<string>): void => {
    if (done.has(s.id) || stack.has(s.id)) return;
    stack.add(s.id);
    const depId = s.startingHandicapSource === 'continue' ? s.continueFromSubSeriesId : null;
    const dep = depId ? byId.get(depId) : undefined;
    if (dep) visit(dep, stack);
    stack.delete(s.id);
    done.add(s.id);
    out.push(s);
  };
  for (const s of [...subSeriesList].sort((a, b) => a.displayOrder - b.displayOrder)) {
    visit(s, new Set());
  }
  return out;
}

/** {@link calculateSubSeriesFleetStandings}' options: the series' own, which
 *  each sub-series applies over its races unless it has its own. */
export interface SubSeriesScoringOptions {
  discardThresholds?: DiscardThreshold[];
  discardRule?: DiscardRule;
  codes?: CodeScoring;
  raceStarts?: RaceStart[];
  ratingOverrides?: RaceRatingOverride[];
  /** The series' all-DNC rule, for a sub-series that doesn't set its own. */
  excludeDncOnlyCompetitors?: boolean;
}

/** Standings for one sub-series: the block's races scored independently. */
export interface SubSeriesStandings {
  subSeries: SubSeries;
  /** The block's races, sorted by raceNumber. */
  races: Race[];
  fleetStandings: FleetStandingsEntry[];
  circularRedressRaces: number[];
}

/**
 * Calculate standings for every sub-series of a series, every fleet within
 * every block.
 *
 * Each sub-series is scored independently over its selected races: its own
 * discards (its own rule, `SubSeries.discards`, or else the series' rule
 * applied to the selection's race count — see {@link subSeriesDiscardsOf}),
 * tie-breaks, and RDG pools, over the selection's entrants (see
 * {@link subSeriesEntrantIds}).
 *
 * Progressive (NHC/ECHO) ratings are computed independently per sub-series over
 * its own races — a boat racing a different fleet on a different day genuinely
 * earns a different handicap. Continuity is explicit: a sub-series whose
 * `startingHandicapSource` is 'continue' seeds its chain from the end-of-chain
 * ratings of `continueFromSubSeriesId` (computed first), which is arithmetically
 * identical to one chain spanning both. See the handicap-scoring design doc,
 * "Shared progressive chain across overlapping series".
 *
 * A sub-series may be **fleet-scoped** (`fleetIds`): only those fleets are
 * scored and get a published page (absent means all the series' fleets). It may
 * also carry **per-fleet race exclusions** (`raceFleetExclusions`): a member
 * race that doesn't count for one fleet — struck for that fleet's points,
 * discards, race count, and chain, while still scoring for the others.
 */
export function calculateSubSeriesFleetStandings(
  subSeriesList: SubSeries[],
  fleets: Fleet[],
  competitors: Competitor[],
  races: Race[],
  allFinishes: Finish[],
  opts: SubSeriesScoringOptions = {},
): SubSeriesStandings[] {
  const {
    discardThresholds = [],
    discardRule,
    codes,
    raceStarts = [],
    ratingOverrides = [],
    excludeDncOnlyCompetitors = false,
  } = opts;
  const racesById = new Map(races.map((r) => [r.id, r]));
  const memberRaces = (ss: SubSeries): Race[] =>
    ss.raceIds
      .map((id) => racesById.get(id))
      .filter((r): r is Race => r !== undefined)
      .sort((a, b) => a.raceNumber - b.raceNumber);

  // End-of-chain applied ratings of each computed sub-series, for 'continue'
  // dependents: subSeriesId → fleetId → competitorId → TCF.
  const endTcfBySubSeries = new Map<string, Map<string, Map<string, number>>>();
  const resultBySubSeriesId = new Map<string, SubSeriesStandings>();

  for (const subSeries of orderSubSeriesForComputation(subSeriesList)) {
    const blockRaces = memberRaces(subSeries);
    const blockRaceIds = new Set(blockRaces.map((r) => r.id));
    const blockFinishes = allFinishes.filter((f) => blockRaceIds.has(f.raceId));

    // Fleet-scoping: absent fleetIds means every fleet (the common case). When
    // scoped, only the named fleets are scored, and entrants outside them are
    // dropped so they don't fall through to the "Unknown" fleet bucket.
    const scopedFleetIds = subSeries.fleetIds ? new Set(subSeries.fleetIds) : null;
    const blockFleets = scopedFleetIds ? fleets.filter((f) => scopedFleetIds.has(f.id)) : fleets;

    // By default a sub-series scores every competitor in its scoped fleets, just
    // like a plain series — a boat with no finish is scored DNC each race. When
    // `excludeDncOnlyCompetitors` is set, a boat that is all-DNC across the whole
    // sub-series is dropped instead (HalSail's "exclude boats with only DNC"
    // toggle; Sailwave's "mark all un-sailed competitors as excluded"; the prize
    // sub-divisions that rank only boats that actually sailed).
    // Per-sub-series override of the series-level default: an "Overall" tandem
    // lists the full entry list (false), a block typically ranks only its
    // participants (true).
    //
    // A dropped boat is a non-entrant of the block: it leaves the ranking *and*
    // the entry count that A5.2 DNC/DNF points are based on, so excluding one
    // boat lowers every other boat's DNC score. That is deliberate and matches
    // Sailwave, whose excluded competitors "do not get counted as part of the
    // number of competitors for calculating DNF, DNC etc. points". A boat that
    // entered but never sailed and should still count is a per-boat include
    // override, not a second counting mode — see resolveEntryStatuses, which
    // calculateFleetStandings applies with the options passed here.
    const entry: EntryResolutionOptions = {
      excludeDncOnlyCompetitors: subSeries.excludeDncOnlyCompetitors ?? excludeDncOnlyCompetitors,
      competitorOverrides: subSeries.competitorOverrides,
    };
    // A boat is in scope when it sails in one of the scoped fleets in one of
    // the block's races — which can be a fleet it joined for one race only.
    const inScope = competitors.filter(
      (c) => scopedFleetIds === null || fleetsInAnyRace(c, blockRaces).some((fid) => scopedFleetIds.has(fid)),
    );

    // Per-fleet race exclusions → fleetId → set of struck raceIds.
    const excludedByFleet = buildRaceFleetExclusionMap(subSeries.raceFleetExclusions);

    const seedTcfs =
      subSeries.startingHandicapSource === 'continue' && subSeries.continueFromSubSeriesId
        ? endTcfBySubSeries.get(subSeries.continueFromSubSeriesId)
        : undefined;

    // The block's own discard rule, or the series' over the block's races.
    const discards = subSeriesDiscardsOf(subSeries, discardThresholds, discardRule);

    const { fleetStandings, circularRedressRaces } = calculateFleetStandings(
      blockFleets,
      inScope,
      blockRaces,
      blockFinishes,
      {
        discardThresholds: discards.thresholds,
        codes,
        raceStarts,
        ratingOverrides,
        progressiveSeedTcfs: seedTcfs,
        excludedRaceIdsByFleet: excludedByFleet,
        discardRule: discards.rule,
        entry,
      },
    );

    const endByFleet = new Map<string, Map<string, number>>();
    for (const entry of fleetStandings) {
      if (!entry.tcfHistory || entry.tcfHistory.length === 0) continue;
      const ratings = new Map<string, number>();
      // History records are in race order, so the last write per competitor
      // leaves its end-of-chain rating.
      for (const record of entry.tcfHistory) ratings.set(record.competitorId, record.newTcf);
      endByFleet.set(entry.fleet.id, ratings);
    }
    endTcfBySubSeries.set(subSeries.id, endByFleet);

    resultBySubSeriesId.set(subSeries.id, {
      subSeries,
      races: blockRaces,
      fleetStandings,
      circularRedressRaces,
    });
  }

  // Return in display order regardless of the computation order above.
  return groupRacesBySubSeries(subSeriesList, races).map(
    (g) => resultBySubSeriesId.get(g.subSeries.id)!,
  );
}

/**
 * Non-discarded race scores for a standing, sorted best to worst — lowest
 * first in low point, highest first in high point (`better` is -1) — the
 * list A8.1 compares. Excluded races (nobody finished) score 0 for every
 * boat, so they add equal entries at the same position and never affect the
 * first point of difference.
 */
function nonDiscardedScoresSorted(s: Standing, better: number): number[] {
  const scores: number[] = [];
  for (let i = 0; i < s.racePoints.length; i++) {
    if (!s.raceDiscards[i]) scores.push(s.racePoints[i]);
  }
  return scores.sort((x, y) => better * (x - y));
}

/**
 * Tie-break two competitors per RRS A8 (2025-2028 Appendix A), in order:
 *
 *   A8.1  List each boat's race scores best (lowest points) to worst,
 *         EXCLUDING discarded scores, and break the tie in favour of the boat
 *         that is better at the first point of difference.
 *   A8.2  If a tie remains, rank by score in the last race, then the
 *         next-to-last race, and so on. These scores are used even if some of
 *         them are discarded.
 *
 * There is no place-count rung ("most 1sts, then 2nds, …") — that was removed
 * from the RRS before the 2025-2028 edition.
 *
 * In high point (`better` is -1) the best score is the highest, and so
 * is the better one at a point of difference.
 *
 * Returns negative if a beats b (a ranks ahead), positive if b beats a, 0 if
 * the boats are still perfectly tied.
 */
function tieBreak(a: Standing, b: Standing, better = 1): number {
  // A8.1 — compare non-discarded scores position-by-position, best to worst.
  const aSorted = nonDiscardedScoresSorted(a, better);
  const bSorted = nonDiscardedScoresSorted(b, better);
  const len = Math.min(aSorted.length, bSorted.length);
  for (let i = 0; i < len; i++) {
    const diff = better * (aSorted[i] - bSorted[i]);
    if (diff !== 0) return diff;
  }

  // A8.2 — countback from the last race, using all scores incl. discards.
  for (let i = a.racePoints.length - 1; i >= 0; i--) {
    const diff = better * (a.racePoints[i] - b.racePoints[i]);
    if (diff !== 0) return diff;
  }

  return 0;
}
