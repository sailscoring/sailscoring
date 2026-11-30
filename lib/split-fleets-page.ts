/**
 * The decisions behind the Split Fleets page: what the scorer should do next,
 * whether a stage is finished, which fleets a ceremony may tidy away, where a
 * cut is read from, and the demo entry list a test championship starts with.
 * Pure, so they can be tested apart from the page that shows them.
 *
 * The labels here are user-visible, so they take every stage word from the
 * series' vocabulary, like the page; tests/split-fleets-vocabulary.test.ts
 * checks this file too.
 */
import type { Competitor, Fleet } from './types';
import { isSyntheticFleetName } from './publishing';
import {
  logicalRaces,
  physicalRaceCompleted,
  pickableFleets,
  REPECHAGE_WORDS,
  repechageRound,
  resolveVocabulary,
  roundsForStage,
  stageRaceLabel,
  stageRaceRefs,
  STORED_STAGES,
  type SplitFleetConfig,
  type SplitFleetData,
  type SplitRound,
} from './split-fleets';

export interface NextAction { label: string; href?: string }

/** The one obvious next step: the first incomplete physical race, else the
 *  pending ceremony. Advisory — never a rules judgement. */
export function computeNextAction(
  data: SplitFleetData,
  config: SplitFleetConfig,
  qualifyingRounds: SplitRound[],
  splitRound: SplitRound | null,
  medalRound: SplitRound | null,
  fleetMeta: Map<string, { label: string; color: string }>,
): NextAction | null {
  const w = resolveVocabulary(config).stages;
  if (qualifyingRounds.length === 0) {
    return config.qualifyingFleets.length === 1
      ? { label: `add ${stageRaceLabel(data.config, 'qualifying', 1)}` }
      : { label: `seed Round 1 (create the ${w.qualifying.fleetNoun}s)` };
  }
  const stageOrder = STORED_STAGES;
  const pending = stageRaceRefs(data)
    .sort(
      (a, b) =>
        stageOrder.indexOf(a.start.stage!) - stageOrder.indexOf(b.start.stage!) ||
        (a.start.stageRaceNumber ?? 0) - (b.start.stageRaceNumber ?? 0),
    )
    .find((ref) => !physicalRaceCompleted(ref, data.competitors, data.finishes));
  if (pending) {
    const fleet = fleetMeta.get(pending.fleetId)?.label ?? '';
    return {
      label: `enter finishes for ${stageRaceLabel(data.config, pending.start.stage!, pending.start.stageRaceNumber!)} · ${fleet}`,
      href: `/series/${pending.race.seriesId}/races/${pending.race.id}`,
    };
  }
  if (!splitRound && config.split.kind !== 'none') {
    return {
      label: `end the ${w.qualifying.name} and split into ${w.final.fleetNoun}s (when the SIs are satisfied)`,
    };
  }
  if (config.medal && !medalRound) return { label: `select the ${w.medal.fleetNoun}` };
  // A repêchage sailed and nobody promoted from it yet: its seats are the
  // step left before the medal fleet is whole.
  const repRound = repechageRound(data);
  if (
    medalRound &&
    repRound &&
    logicalRaces(data, 'repechage').length > 0 &&
    !Object.values(medalRound.overrideReasons ?? {}).includes('repechage')
  ) {
    return { label: `promote from the ${REPECHAGE_WORDS.name}` };
  }
  return null;
}

/** A repêchage the scorer has not yet promoted from. The companion race is
 *  scored from the medal fleet's size, so it waits on those seats. */
export function repechagePending(data: SplitFleetData, medalRound: SplitRound | null): boolean {
  return (
    !!medalRound &&
    !!repechageRound(data) &&
    !Object.values(medalRound.overrideReasons ?? {}).includes('repechage')
  );
}

/** Whether every medal race added so far is complete. How many there should
 *  be is the sailing instructions' business: the scorer adds another, or
 *  marks the results final. */
export function medalPhaseComplete(data: SplitFleetData, medalRound: SplitRound): boolean {
  const medalFleetRefs = stageRaceRefs(data, 'medal').filter(
    (ref) => ref.fleetId === medalRound.fleetIds[0],
  );
  return (
    medalFleetRefs.length > 0 &&
    stageRaceRefs(data, 'medal').every((ref) =>
      physicalRaceCompleted(ref, data.competitors, data.finishes),
    )
  );
}

/** The races the first assignment offers to create along with it. */
export const FIRST_ROUND_RACES = [1, 2];

// ─── Demo data ──────────────────────────────────────────────────────────────
export const DEMO_NAMES = [
  'Aoife Brennan', 'Cian Walsh', 'Fiadh O’Connor', 'Tom Vasseur',
  'Marit Bouwmeester', 'Elena Vorobeva', 'Jon Emmett', 'Pavlos Kontides',
  'Anne-Marie Rindom', 'Matt Wearn', 'Agata Barwinska', 'Micky Beckett',
  'Tonci Stipanovic', 'Sarah Douglas', 'Philipp Buhl', 'Line Flem Host',
  'Kaarle Tapper', 'Marie Barrue', 'Duko Bos', 'Eve McMahon',
  'Finn Lynch', 'Ewan McMahon', 'Zoe Thomson', 'Lorenzo Chiavarini',
];

const DEMO_NATIONS = ['IRL', 'GBR', 'FRA', 'ESP', 'ITA', 'GER', 'NED', 'DEN'];

export function buildDemoCompetitors(seriesId: string, defaultFleetId: string | null): Competitor[] {
  return DEMO_NAMES.map((name, i) => ({
    id: crypto.randomUUID(),
    seriesId,
    fleetIds: defaultFleetId ? [defaultFleetId] : [],
    // Digits-only: finish-entry lookup matches sail numbers from the start
    // of the string, so a country prefix would defeat number-only entry.
    sailNumber: `${210001 + i * 137}`,
    names: [name],
    clubs: [],
    nationality: DEMO_NATIONS[i % DEMO_NATIONS.length],
    gender: '',
    age: null,
    createdAt: Date.now() + i,
  }));
}

/** Non-round fleets a ceremony may offer to delete: owned by no round and
 *  referenced by no race start (a series converted to a championship after
 *  racing keeps its old starts, and those fleets must stay). */
export function deletableLeftoverFleets(data: SplitFleetData): Fleet[] {
  return pickableFleets(data.fleets).filter(
    (f) => !data.raceStarts.some((s) => s.fleetIds.includes(f.id)),
  );
}

/** Whether every leftover carries one of the app's own synthetic names — the
 *  case the offer pre-checks. Real fleet names (a series that raced as fleets
 *  before becoming a championship) start unchecked: the scorer's call. */
export function allSyntheticNames(fleets: Fleet[]): boolean {
  return fleets.length > 0 && fleets.every((f) => isSyntheticFleetName(f.name));
}

// ─── Repêchage ──────────────────────────────────────────────────────────────

/** The stage the medal fleet is cut from, as the repêchage names it: the
 *  opening series where it is never divided, the final fleets' stage where
 *  it is. */
export function cutFromName(data: SplitFleetData): string {
  const w = resolveVocabulary(data.config).stages;
  return data.config.split.kind === 'none' ? w.qualifying.name : w.final.name;
}

/** Each boat's fleet in the stage the medal fleet is cut from — the final
 *  fleet once divided, the latest qualifying fleet before — for the "From"
 *  column of the repêchage dialogs. */
export function cutFromFleetLabel(
  data: SplitFleetData,
  fleetMeta: ReadonlyMap<string, { label: string }>,
): (c: Competitor) => string {
  const rounds =
    data.config.split.kind === 'none'
      ? roundsForStage(data.rounds, 'qualifying').slice(-1)
      : roundsForStage(data.rounds, 'final');
  const fleetIds = rounds.flatMap((r) => r.fleetIds);
  return (c) => {
    const fid = fleetIds.find((id) => c.fleetIds.includes(id));
    return fid ? (fleetMeta.get(fid)?.label ?? '') : '';
  };
}
