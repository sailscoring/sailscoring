/**
 * The Split Fleets page's decisions, pinned on the scoring fixtures: what it
 * offers as the next step, whether the medal phase is over, where a cut is
 * read from, which fleets a ceremony may tidy away, and the demo entry list.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  allSyntheticNames,
  buildDemoCompetitors,
  computeNextAction,
  cutFromFleetLabel,
  cutFromName,
  deletableLeftoverFleets,
  DEMO_NAMES,
  medalPhaseComplete,
  repechagePending,
} from '@/lib/split-fleets-page';
import { resolveVocabulary, roundsForStage, type SplitFleetData } from '@/lib/split-fleets';
import type { Fleet } from '@/lib/types';
import { buildSplitFleetData, loadSplitFleetFixtures } from './fixtures/scoring/split-fleets/loader';

const fixtures = loadSplitFleetFixtures(join(__dirname, 'fixtures/scoring/split-fleets'));
function fixture(file: string): SplitFleetData {
  const fx = fixtures.find((f) => f.file === file);
  if (!fx) throw new Error(`fixture not found: ${file}`);
  return buildSplitFleetData(fx.fixture);
}

/** The arguments the page passes, worked out from the data as it does. */
function nextAction(data: SplitFleetData) {
  const fleetMeta = new Map(data.fleets.map((f) => [f.id, { label: f.name, color: '' }]));
  return computeNextAction(
    data,
    data.config,
    roundsForStage(data.rounds, 'qualifying'),
    roundsForStage(data.rounds, 'final')[0] ?? null,
    roundsForStage(data.rounds, 'medal')[0] ?? null,
    fleetMeta,
  );
}

describe('computeNextAction', () => {
  it('offers nothing once a championship is sailed through its medal race', () => {
    expect(nextAction(fixture('03-f2-ilca-medal-race.yaml'))).toBeNull();
  });

  it('asks for the first round to be seeded before anything else', () => {
    const data = { ...fixture('03-f2-ilca-medal-race.yaml'), rounds: [] };
    const action = nextAction(data);
    expect(action?.label).toMatch(/^seed Round 1 \(create the .+s\)$/);
  });

  it('sends the scorer to the first race still waiting for finishes', () => {
    const data = fixture('03-f2-ilca-medal-race.yaml');
    const lastRace = data.races[data.races.length - 1];
    const action = nextAction({ ...data, finishes: data.finishes.filter((f) => f.raceId !== lastRace.id) });
    expect(action?.label).toMatch(/^enter finishes for /);
    expect(action?.href).toBe(`/series/${lastRace.seriesId}/races/${lastRace.id}`);
  });

  it('asks for the split once the opening races are in and none has been made', () => {
    const data = fixture('03-f2-ilca-medal-race.yaml');
    const qualifyingOnly = {
      ...data,
      rounds: roundsForStage(data.rounds, 'qualifying'),
      raceStarts: data.raceStarts.filter((s) => s.stage === 'qualifying'),
    };
    expect(nextAction(qualifyingOnly)?.label).toMatch(/^end the .+ and split into .+s \(when the SIs are satisfied\)$/);
  });
});

describe('medalPhaseComplete', () => {
  it('is true once every medal race has its finishes, and false before', () => {
    const data = fixture('03-f2-ilca-medal-race.yaml');
    const medalRound = roundsForStage(data.rounds, 'medal')[0];
    expect(medalPhaseComplete(data, medalRound)).toBe(true);
    const medalRaceIds = new Set(data.raceStarts.filter((s) => s.stage === 'medal').map((s) => s.raceId));
    const unsailed = { ...data, finishes: data.finishes.filter((f) => !medalRaceIds.has(f.raceId)) };
    expect(medalPhaseComplete(unsailed, medalRound)).toBe(false);
  });
});

describe('repechagePending', () => {
  it('is false with no repêchage round', () => {
    const data = fixture('03-f2-ilca-medal-race.yaml');
    expect(repechagePending(data, roundsForStage(data.rounds, 'medal')[0])).toBe(false);
    expect(repechagePending(data, null)).toBe(false);
  });
});

describe('where a cut is read from', () => {
  it('reads it from the final fleets after a split, and labels each boat by its fleet there', () => {
    const data = fixture('03-f2-ilca-medal-race.yaml');
    expect(cutFromName(data)).toBe(resolveVocabulary(data.config).stages.final.name);
    const finalFleetIds = roundsForStage(data.rounds, 'final').flatMap((r) => r.fleetIds);
    const label = cutFromFleetLabel(data, new Map(finalFleetIds.map((id) => [id, { label: `L-${id}` }])));
    const inFinal = data.competitors.find((c) => c.fleetIds.some((id) => finalFleetIds.includes(id)))!;
    expect(label(inFinal)).toBe(`L-${inFinal.fleetIds.find((id) => finalFleetIds.includes(id))}`);
  });
});

describe('where a cut is read from, with no split', () => {
  it('reads it from the opening stage', () => {
    const data = fixture('04-d1-no-split-qualifying-only.yaml');
    expect(cutFromName(data)).toBe(resolveVocabulary(data.config).stages.qualifying.name);
  });
});

describe('the fleets a ceremony may tidy away', () => {
  const fleet = (id: string, name: string): Fleet => ({ id, seriesId: 's', name, displayOrder: 0, scoringSystem: 'scratch' });

  it('offers only the fleets no start uses', () => {
    const data = fixture('03-f2-ilca-medal-race.yaml');
    const spare = fleet('spare', 'Default');
    const withSpare = { ...data, fleets: [...data.fleets, spare] };
    expect(deletableLeftoverFleets(withSpare).map((f) => f.id)).toContain('spare');
    expect(deletableLeftoverFleets(withSpare).every((f) => !data.raceStarts.some((s) => s.fleetIds.includes(f.id)))).toBe(true);
  });

  it('says whether every fleet still has a name the app made up', () => {
    expect(allSyntheticNames([])).toBe(false);
    expect(allSyntheticNames([fleet('a', 'Default'), fleet('b', 'Unknown')])).toBe(true);
    expect(allSyntheticNames([fleet('a', 'Default'), fleet('b', 'Gold')])).toBe(false);
  });
});

describe('buildDemoCompetitors', () => {
  it('enters every demo sailor in the default fleet with a digits-only sail number', () => {
    const boats = buildDemoCompetitors('s', 'f');
    expect(boats.map((c) => c.names[0])).toEqual(DEMO_NAMES);
    expect(boats.every((c) => c.fleetIds.length === 1 && c.fleetIds[0] === 'f')).toBe(true);
    expect(boats.every((c) => /^\d+$/.test(c.sailNumber))).toBe(true);
    expect(new Set(boats.map((c) => c.sailNumber)).size).toBe(boats.length);
    expect(buildDemoCompetitors('s', null).every((c) => c.fleetIds.length === 0)).toBe(true);
  });
});
