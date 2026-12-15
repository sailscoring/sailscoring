import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseSailwaveBlw,
  inspectSailwave,
  analyzeSailwaveScoring,
  buildSeriesFileFromSailwave,
  parseSailwaveColumns,
  resolveSubdivisionAxes,
  resolveSailwavePrizes,
  parseStartString,
  parseSailwaveRaceDate,
  parseDiscardThresholds,
  parseCountBest,
  sailwaveTimeToColon,
  inferBareNameSystem,
  SailwaveImportError,
  type SailwaveImportOptions,
  planSailwaveColumns,
  type SailwaveRaw,
} from '@/lib/sailwave-import';

const FIXTURES = 'tests/fixtures/sailwave';
const HYC = `${FIXTURES}/hyc-2026`;

function loadFile(path: string): SailwaveRaw {
  const bytes = readFileSync(join(process.cwd(), path));
  // readFileSync returns a Buffer; pass the underlying ArrayBuffer slice.
  return parseSailwaveBlw(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  );
}

/** Build a `.blw` byte buffer from CSV rows (CRLF-terminated, every field
 *  quoted — the way Sailwave writes them). */
function blw(rows: string[][]): ArrayBuffer {
  const csv = rows
    .map((r) => r.map((f) => `"${f.replace(/"/g, '""')}"`).join(','))
    .join('\r\n');
  const bytes = new TextEncoder().encode(csv);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

const DEFAULT_OPTS: SailwaveImportOptions = {
  name: '',
  venue: '',
  defaultRaceDate: '2026-05-05',
  primaryLabel: 'helm',
  fleetScoringOverrides: new Map(),
  includeScratchCompanions: true,
  includeResults: true,
};

describe('parseSailwaveBlw', () => {
  it('parses a real Sailwave .blw file', () => {
    const raw = loadFile(`${HYC}/2026 Tues Series 1.blw`);
    expect(raw.header?.generator).toBe('sailwave');
    expect(raw.globals?.serevent).toBe('Club Racing 2026');
    expect(Object.keys(raw.competitors ?? {}).length).toBeGreaterThan(0);
  });

  it('pivots flat rows into the nested SailwaveRaw shape by key prefix and handle', () => {
    const raw = parseSailwaveBlw(blw([
      ['serversion', '2.38.02', '', ''],
      ['serevent', 'Test Regatta', '', ''],
      ['column', '1|HelmName|9|Yes|Yes|101|Helm Name|', '', ''],
      ['compsailno', '1234', '7', ''],
      ['comphelmname', 'Ada Lovelace', '7', ''],
      ['compfleet', 'Fast HPH', '7', ''],
      ['racerank', '1', '', '3'],
      ['racestart', '|10.00.00|Finish time|Start 1', '', '3'],
      // Result cell: both handles set. `srat` is a result key that doesn't
      // start with "r", proving classification falls through to the both-handles
      // branch rather than relying on the leading letter.
      ['rpos', '1', '7', '3'],
      ['rrestyp', '4', '7', '3'],
      ['srat', '0', '7', '3'],
    ]));

    expect(raw.globals?.serevent).toBe('Test Regatta');
    expect(Object.values(raw.columns ?? {})).toContain('1|HelmName|9|Yes|Yes|101|Helm Name|');
    expect(raw.competitors?.['7']).toMatchObject({
      compsailno: '1234',
      comphelmname: 'Ada Lovelace',
      compfleet: 'Fast HPH',
    });
    expect(raw.races?.['3']?.racerank).toBe('1');
    expect(Object.values(raw.races?.['3']?.starts ?? {})).toEqual(['|10.00.00|Finish time|Start 1']);
    const result = raw.results?.['7:3'];
    expect(result).toMatchObject({ comHandle: '7', racHandle: '3', rpos: '1', rrestyp: '4' });
    expect((result as Record<string, string>).srat).toBe('0');
  });

  it('recovers scoring-codes nested under their system handle from scrcode rows', () => {
    const raw = parseSailwaveBlw(blw([
      ['serversion', '2.38.02', '', ''],
      ['serscoringhandle', '67', '', ''],
      ['scrname', 'Root', '67', ''],
      ['scrdiscardlist', '0,0,1', '67', ''],
      // Pipe layout: code|method|value|...|systemHandle(14)|...
      ['scrcode', 'DNF|Boats in series +|1|Yes|Yes|||spare|spare|spare|spare|Yes|No|No|67||desc', '', ''],
    ]));
    const system = raw['scoring-systems']?.['67'];
    expect(system?.scrdiscardlist).toBe('0,0,1');
    expect(system?.['scoring-codes']?.DNF).toEqual({ method: 'Boats in series +', value: '1', discardable: 'Yes', description: 'desc' });
  });

  it('decodes windows-1252 helm names (Sailwave saves on Windows)', () => {
    // 0xE9 is "é" in windows-1252 but an invalid UTF-8 lead byte.
    const csv = '"serversion","2.38.02","",""\r\n"comphelmname","Tom\xe9","9",""';
    const bytes = Uint8Array.from(csv, (c) => c.charCodeAt(0));
    const raw = parseSailwaveBlw(bytes.buffer);
    expect(raw.competitors?.['9']?.comphelmname).toBe('Tomé');
  });

  it('rejects a CSV that lacks Sailwave series markers', () => {
    const bytes = blw([['name', 'value', '', ''], ['foo', 'bar', '', '']]);
    expect(() => parseSailwaveBlw(bytes)).toThrow(SailwaveImportError);
  });
});

describe('inspectSailwave', () => {
  it('summarises the Tues Series file (dual-scored HPH + Scr)', () => {
    const raw = loadFile(`${HYC}/2026 Tues Series 1.blw`);
    const preview = inspectSailwave(raw);
    expect(preview.name).toBe('Club Racing 2026');
    expect(preview.venue).toBe('Tuesdays - One Designs - Series 1');
    expect(preview.raceCount).toBe(6);
    expect(preview.competitorCount).toBe(29);
    expect(preview.fleets.map((f) => `${f.name}=${f.detectedScoringSystem}`).sort()).toEqual([
      'Puppeteer HPH=nhc',
      'Puppeteer Scr=scratch',
      'Squib HPH=nhc',
      'Squib Scr=scratch',
    ]);
    expect(preview.hasResults).toBe(true);
    expect(preview.detectedDnfScoring).toBe('startingArea');
    expect(preview.detectedDiscardThresholds).toEqual([
      { minRaces: 4, discardCount: 1 },
      { minRaces: 9, discardCount: 2 },
    ]);
  });

  it('auto-detects bare-name fleets: Optimist=scratch (no ratings), PY=py (integer ratings)', () => {
    const raw = loadFile(`${HYC}/2026 Dinghies Series 1.blw`);
    const preview = inspectSailwave(raw);
    const byName = new Map(preview.fleets.map((f) => [f.name, f]));
    expect(byName.get('Optimist')?.detectedScoringSystem).toBe('scratch');
    expect(byName.get('Optimist')?.isBareName).toBe(true);
    expect(byName.get('PY')?.detectedScoringSystem).toBe('py');
    expect(byName.get('PY')?.isBareName).toBe(true);
  });

  it('reads NHC example with all-suffixed fleets', () => {
    const raw = loadFile(`${FIXTURES}/nhc-example/2025 Puppeteer 22 Championships.blw`);
    const preview = inspectSailwave(raw);
    expect(preview.raceCount).toBe(7);
    expect(preview.competitorCount).toBe(14);
    expect(preview.detectedDnfScoring).toBe('startingArea');
  });

  it('proposes fleets alphabetically sorted, matching the built series', () => {
    const raw = loadFile(`${HYC}/2026 Wed Series 1.blw`);
    const preview = inspectSailwave(raw);
    expect(preview.fleets.map((f) => f.name)).toEqual([
      'Division A HPH',
      'Division A IRC',
      'Division B HPH',
      'Division B IRC',
      'Division C HPH',
      'Division C IRC',
    ]);
  });
});

describe('analyzeSailwaveScoring', () => {
  // A scrcode row: `code|method|value|…|systemHandle(idx 14)|…`. Only method,
  // value, and the handle matter to the analyzer.
  function scrcode(code: string, method: string, value: string, handle: string): string[] {
    const parts = Array<string>(17).fill('');
    parts[0] = code; parts[1] = method; parts[2] = value; parts[14] = handle;
    return ['scrcode', parts.join('|'), '', ''];
  }

  interface SystemSpec {
    handle: string;
    parent?: string;
    followcodes?: '0' | '1';
    value?: string;      // scrvalue (fleet the child scopes to)
    codes: Record<string, [method: string, value: string]>;
  }

  /** Build a raw file whose scoring config is exactly the given systems, with
   *  `serscoringhandle` pointing at the first (the root). */
  function scoringRaw(...systems: SystemSpec[]): SailwaveRaw {
    const rows: string[][] = [
      ['serversion', '2.38.02', '', ''],
      ['serevent', 'Config Test', '', ''],
      ['serscoringhandle', systems[0].handle, '', ''],
    ];
    for (const sys of systems) {
      rows.push(['scrname', `System ${sys.handle}`, sys.handle, '']);
      rows.push(['scrparent', sys.parent ?? '0', sys.handle, '']);
      if (sys.followcodes !== undefined) rows.push(['scrfollowcodes', sys.followcodes, sys.handle, '']);
      if (sys.value !== undefined) rows.push(['scrvalue', sys.value, sys.handle, '']);
      for (const [code, [method, value]] of Object.entries(sys.codes)) {
        rows.push(scrcode(code, method, value, sys.handle));
      }
    }
    return parseSailwaveBlw(blw(rows));
  }

  /** Standard A5.3 code set (as real HYC 2.38 files write it): DNF off the
   *  starting area, DNC off series entries, everything else `Score like DNF`. */
  const A53_CODES: SystemSpec['codes'] = {
    DNF: ['Boats in race +', '1'],
    DNC: ['Boats in series +', '1'],
    DNS: ['Score like', 'DNF'],
    OCS: ['Score like', 'DNF'],
    NSC: ['Score like', 'DNF'],
    RET: ['Score like', 'DNF'],
    DSQ: ['Score like', 'DNF'],
    UFD: ['Score like', 'DNF'],
    BFD: ['Score like', 'DNF'],
  };

  it('reports no warnings for a clean A5.2 config', () => {
    const raw = scoringRaw({
      handle: '1',
      codes: { ...A53_CODES, DNF: ['Boats in series +', '1'], DNS: ['Boats in series +', '1'] },
    });
    const analysis = analyzeSailwaveScoring(raw);
    expect(analysis.dnfScoring).toBe('seriesEntries');
    expect(analysis.warnings).toEqual([]);
  });

  it('reports no warnings for a clean A5.3 config', () => {
    const analysis = analyzeSailwaveScoring(scoringRaw({ handle: '1', codes: A53_CODES }));
    expect(analysis.dnfScoring).toBe('startingArea');
    expect(analysis.warnings).toEqual([]);
  });

  it('warns on a Finishers-based config and falls back to A5.2', () => {
    const raw = scoringRaw({
      handle: '1',
      codes: {
        ...A53_CODES,
        DNF: ['Finishers +', '1'],   // starters codes follow DNF via Score like
        DNC: ['Finishers +', '2'],
      },
    });
    const analysis = analyzeSailwaveScoring(raw);
    // No representable choice — the closest base is null (caller defaults A5.2).
    expect(analysis.dnfScoring).toBeNull();
    // Two groups: the DNF-and-followers at finishers+1, and DNC at finishers+2.
    const finishersWarnings = analysis.warnings.filter((w) => w.kind === 'unrepresentable');
    expect(finishersWarnings.length).toBe(2);
    expect(finishersWarnings.some((w) => /race finishers \+ 1/.test(w.detail))).toBe(true);
    expect(finishersWarnings.some((w) => /DNC/.test(w.detail) && /race finishers \+ 2/.test(w.detail))).toBe(true);
    // The import still proceeds, with the A5.2 default.
    const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);
    expect(file.series.dnfScoring).toBe('seriesEntries');
  });

  it('warns when codes disagree on the A5.2 vs A5.3 base, keeping DNF as the choice', () => {
    const raw = scoringRaw({
      handle: '1',
      codes: {
        DNF: ['Boats in series +', '1'],   // A5.2
        DNS: ['Boats in race +', '1'],      // A5.3 — independent, not Score like
      },
    });
    const analysis = analyzeSailwaveScoring(raw);
    expect(analysis.dnfScoring).toBe('seriesEntries');
    expect(analysis.warnings.some((w) => /disagree on the penalty base/.test(w.detail))).toBe(true);
  });

  it('warns on a +N penalty our engine can only represent as +1', () => {
    const raw = scoringRaw({ handle: '1', codes: { DNF: ['Boats in race +', '2'] } });
    const analysis = analyzeSailwaveScoring(raw);
    expect(analysis.dnfScoring).toBeNull();
    expect(analysis.warnings.some((w) => w.kind === 'unrepresentable' && /boats in the race \+ 2/.test(w.detail))).toBe(true);
  });

  it('warns on an unrecognised scoring method', () => {
    const raw = scoringRaw({ handle: '1', codes: { DNF: ['Bring your own points', ''] } });
    const analysis = analyzeSailwaveScoring(raw);
    expect(analysis.warnings.some((w) => w.kind === 'unrecognised')).toBe(true);
  });

  it('warns when DNC deviates from series entries + 1', () => {
    const raw = scoringRaw({
      handle: '1',
      codes: { ...A53_CODES, DNC: ['Boats in race +', '1'] },
    });
    const analysis = analyzeSailwaveScoring(raw);
    // The starters codes are still a clean A5.3; only DNC is off-base.
    expect(analysis.dnfScoring).toBe('startingArea');
    expect(analysis.warnings).toEqual([
      expect.objectContaining({ kind: 'unrepresentable', code: 'DNC' }),
    ]);
  });

  it('warns on a per-fleet child that defines diverging codes', () => {
    const raw = scoringRaw(
      { handle: '1', codes: A53_CODES },
      { handle: '2', parent: '1', followcodes: '0', value: 'ILCA 4',
        codes: { ...A53_CODES, DNF: ['Boats in series +', '1'] } },
    );
    const analysis = analyzeSailwaveScoring(raw);
    expect(analysis.warnings).toEqual([
      expect.objectContaining({ kind: 'perFleet', fleet: 'ILCA 4' }),
    ]);
  });

  it('does not warn for a per-fleet child that follows the root', () => {
    const raw = scoringRaw(
      { handle: '1', codes: A53_CODES },
      { handle: '2', parent: '1', followcodes: '1', value: 'Radial', codes: {} },
    );
    expect(analyzeSailwaveScoring(raw).warnings).toEqual([]);
  });

  // Real Sailwave 2.38 files carrying only a scoring config (no PII), one per
  // representability outcome. These are the ground truth the synthetic cases
  // above are modelled on.
  const CONFIG = `${FIXTURES}/scoring-config`;

  it('reads a real A5.2 file as seriesEntries with no warnings', () => {
    const analysis = analyzeSailwaveScoring(loadFile(`${CONFIG}/a52.blw`));
    expect(analysis).toEqual({ dnfScoring: 'seriesEntries', warnings: [] });
  });

  it('reads a real A5.3 file as startingArea with no warnings', () => {
    const analysis = analyzeSailwaveScoring(loadFile(`${CONFIG}/a53.blw`));
    expect(analysis).toEqual({ dnfScoring: 'startingArea', warnings: [] });
  });

  it('warns on a real per-fleet override (A5.2 root, A5.3 child)', () => {
    const analysis = analyzeSailwaveScoring(loadFile(`${CONFIG}/a52-with-a53-fleet-override.blw`));
    // The root is a clean A5.2; the child fleet diverges to A5.3.
    expect(analysis.dnfScoring).toBe('seriesEntries');
    expect(analysis.warnings).toEqual([
      expect.objectContaining({ kind: 'perFleet', fleet: 'TestFleet' }),
    ]);
  });

  it('warns on the real 2026 ILCA Leinsters finishers-based config', () => {
    // The published .blw configures DNF = finishers + 1, DNC = finishers + 2,
    // with per-fleet children that follow the root (so no per-fleet warning).
    const analysis = analyzeSailwaveScoring(loadFile(`${FIXTURES}/2026 ILCA Leinsters results.blw`));
    expect(analysis.dnfScoring).toBeNull();
    expect(analysis.warnings.every((w) => w.kind === 'unrepresentable')).toBe(true);
    expect(analysis.warnings.some((w) => w.code === 'DNC' && /race finishers \+ 2/.test(w.detail))).toBe(true);
    expect(analysis.warnings.some((w) => /DNF/.test(w.detail) && /race finishers \+ 1/.test(w.detail))).toBe(true);
    // Children follow the root — the per-fleet mechanism is exercised without a
    // genuine divergence, so no per-fleet warning fires.
    expect(analysis.warnings.some((w) => w.kind === 'perFleet')).toBe(false);
  });

  it('carries the Leinsters finishers-based config as the series’ own scoring codes', () => {
    const raw = loadFile(`${FIXTURES}/2026 ILCA Leinsters results.blw`);
    const analysis = analyzeSailwaveScoring(raw, { carryCodes: true });
    // DNF and DNC on the finishers; DNS to BFD score like DNF, as the RRS
    // writes them, so they stay unchanged. Nothing is left to warn about.
    expect(analysis.scoringCodes).toEqual([
      { code: 'DNC', kind: 'replace', rule: { type: 'placeAfter', base: 'finishers', plus: 2 }, discardable: true },
      { code: 'DNF', kind: 'replace', rule: { type: 'placeAfter', base: 'finishers', plus: 1 }, discardable: true },
    ]);
    expect(analysis.warnings).toEqual([]);
    const file = buildSeriesFileFromSailwave(raw, { ...DEFAULT_OPTS, importScoringCodes: true });
    expect(file.series.scoringCodes).toEqual(analysis.scoringCodes);
    // Off, the import is what it was: the RRS codes and the warnings.
    expect(buildSeriesFileFromSailwave(raw, DEFAULT_OPTS).series).not.toHaveProperty('scoringCodes');
  });

  it('carries a code of the file’s own only where a result uses it', () => {
    const raw = loadFile(`${HYC}/2026 Tues Series 1.blw`);
    // The template's DGM and DPI1 sit in every file and no result here uses
    // them, so a standard club file comes across as the RRS codes.
    expect(analyzeSailwaveScoring(raw, { carryCodes: true }).scoringCodes).toEqual([]);
  });

  it('produces no scoring warnings for the real HYC / NHC / PY fixtures', () => {
    for (const path of [
      `${HYC}/2026 Tues Series 1.blw`,
      `${HYC}/2026 Dinghies Series 1.blw`,
      `${HYC}/2026 Wed Series 1.blw`,
      `${FIXTURES}/nhc-example/2025 Puppeteer 22 Championships.blw`,
      `${FIXTURES}/py-example/2026 Dinghy F'Bite Spring.blw`,
    ]) {
      expect(inspectSailwave(loadFile(path)).scoringWarnings, path).toEqual([]);
    }
  });
});

describe('parseDiscardThresholds', () => {
  // Build a minimal raw file with a single root scoring system carrying the
  // given scrdiscardlist, addressed by globals.serscoringhandle.
  function rawWithDiscardList(scrdiscardlist: string | undefined): SailwaveRaw {
    return {
      header: { generator: 'sailwave' },
      globals: { serscoringhandle: '87' },
      'scoring-systems': {
        '87': { scrparent: '0', ...(scrdiscardlist !== undefined ? { scrdiscardlist } : {}) },
      },
    };
  }

  // The five HYC 2026 series from #157, plus their expected compressions.
  const CASES: [string, string, { minRaces: number; discardCount: number }[]][] = [
    ['Tues & Sat', '0,0,0,1,1,1,1,2,2,2,2', [{ minRaces: 4, discardCount: 1 }, { minRaces: 8, discardCount: 2 }]],
    ['Tues', '0,0,0,1,1,1,1,1,2', [{ minRaces: 4, discardCount: 1 }, { minRaces: 9, discardCount: 2 }]],
    ['Wed', '0,0,0,0,1,1,1', [{ minRaces: 5, discardCount: 1 }]],
    ['Sat Cruisers', '0,0,0,0,1,1,1', [{ minRaces: 5, discardCount: 1 }]],
    ['Dinghies', '0,0,1,1,1,2,2,2,3,3,3,3,4,4,4,5,5,5,6,6,6,7,7,7', [
      { minRaces: 3, discardCount: 1 },
      { minRaces: 6, discardCount: 2 },
      { minRaces: 9, discardCount: 3 },
      { minRaces: 13, discardCount: 4 },
      { minRaces: 16, discardCount: 5 },
      { minRaces: 19, discardCount: 6 },
      { minRaces: 22, discardCount: 7 },
    ]],
  ];

  it.each(CASES)('run-length compresses the %s profile', (_name, list, expected) => {
    expect(parseDiscardThresholds(rawWithDiscardList(list))).toEqual(expected);
  });

  it('returns [] for an all-zero list (no discards)', () => {
    expect(parseDiscardThresholds(rawWithDiscardList('0,0,0,0'))).toEqual([]);
  });

  it('returns [] when scrdiscardlist is absent', () => {
    expect(parseDiscardThresholds(rawWithDiscardList(undefined))).toEqual([]);
  });

  it('returns [] when serscoringhandle points at no known system', () => {
    const raw: SailwaveRaw = {
      header: { generator: 'sailwave' },
      globals: { serscoringhandle: '999' },
      'scoring-systems': { '87': { scrdiscardlist: '0,0,0,1' } },
    };
    expect(parseDiscardThresholds(raw)).toEqual([]);
  });

  it('ignores trailing empty CSV tokens without shifting indices', () => {
    expect(parseDiscardThresholds(rawWithDiscardList('0,0,0,1,1,,'))).toEqual([
      { minRaces: 4, discardCount: 1 },
    ]);
  });

  // Sailwave accepts an *expression* in this field as well as a list (`s/4`,
  // where `s` is races sailed). We model only the list — but importing such a
  // file with no discards and saying nothing produces standings that are wrong
  // in a way nobody is told about.
  describe('a best-N-count profile', () => {
    it.each(['s-5', 's - 5', ' S-5 '])('reads the expression %j as the best 5 counting', (expr) => {
      expect(parseCountBest(rawWithDiscardList(expr))).toBe(5);
      const { warnings } = analyzeSailwaveScoring(rawWithDiscardList(expr));
      expect(warnings.filter((w) => w.kind === 'discardProfile')).toEqual([]);
    });

    it('reads a list that is max(0, races − N) at every position as the rule', () => {
      expect(parseCountBest(rawWithDiscardList('0,0,0,1,2,3,4,5'))).toBe(3);
      // The thresholds the list compresses to are kept beside the rule.
      expect(parseDiscardThresholds(rawWithDiscardList('0,0,0,1,2'))).toHaveLength(2);
    });

    it('leaves a list that departs from the rule anywhere as thresholds', () => {
      expect(parseCountBest(rawWithDiscardList('0,0,0,1,2,2,3'))).toBeUndefined();
      expect(parseCountBest(rawWithDiscardList('0,0,0,1,1,1,1,2,2,2,2'))).toBeUndefined();
    });

    it('does not read a single step-up as the rule', () => {
      // One discard from 4 races, or the best 3? The list can't say.
      expect(parseCountBest(rawWithDiscardList('0,0,0,1'))).toBeUndefined();
    });

    it('does not read s-0 or a discard from the first race', () => {
      expect(parseCountBest(rawWithDiscardList('s-0'))).toBeUndefined();
      expect(parseCountBest(rawWithDiscardList('1,2,3'))).toBeUndefined();
    });

    it('imports the series with the rule', () => {
      const raw = loadFile(`${HYC}/2026 Tues Series 1.blw`);
      const root = raw.globals!.serscoringhandle!;
      raw['scoring-systems']![root].scrdiscardlist = 's-5';
      expect(buildSeriesFileFromSailwave(raw, DEFAULT_OPTS).series.countBest).toBe(5);
      expect(inspectSailwave(raw).detectedCountBest).toBe(5);
    });
  });

  describe('a profile that is not a list', () => {
    it('still imports with no discards', () => {
      expect(parseDiscardThresholds(rawWithDiscardList('s/4'))).toEqual([]);
    });

    it('says so, rather than failing silently', () => {
      const { warnings } = analyzeSailwaveScoring(rawWithDiscardList('s/4'));
      const discard = warnings.filter((w) => w.kind === 'discardProfile');
      expect(discard).toHaveLength(1);
      expect(discard[0].detail).toContain('s/4');
      expect(discard[0].detail).toContain('no discards');
    });

    it('stays quiet about a profile it can read', () => {
      const { warnings } = analyzeSailwaveScoring(rawWithDiscardList('0,0,0,1'));
      expect(warnings.filter((w) => w.kind === 'discardProfile')).toEqual([]);
    });

    it('stays quiet when there is no profile at all', () => {
      const { warnings } = analyzeSailwaveScoring(rawWithDiscardList(undefined));
      expect(warnings.filter((w) => w.kind === 'discardProfile')).toEqual([]);
    });
  });
});

describe('buildSeriesFileFromSailwave: Tues & Sat Series 1 (H17 discard profile)', () => {
  it('detects [{4,1},{8,2}] — the rule H17 net points were missing in #147', () => {
    const raw = loadFile(`${HYC}/2026 Tues & Sat Series 1.blw`);
    const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);
    expect(file.series.discardThresholds).toEqual([
      { minRaces: 4, discardCount: 1 },
      { minRaces: 8, discardCount: 2 },
    ]);
  });
});

describe('buildSeriesFileFromSailwave: Sat Cruisers Series 1 (combined start)', () => {
  // The cruiser divisions share a single start gun, which Sailwave writes
  // with no 'Fleet^...' prefix. The importer must fan that combined start out
  // to every fleet so the handicap divisions score on corrected time rather
  // than falling back to scratch/crossing-order (issue #147 §5).
  const raw = loadFile(`${HYC}/2026 Sat Cruisers Series 1.blw`);
  const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);

  it('imports the fleet-less gun as one start covering every fleet', () => {
    const race = file.races.find((r) => r.starts.some((s) => s.startTime === '10:35:00'));
    expect(race).toBeDefined();
    expect(race!.starts).toHaveLength(1);
    expect(race!.starts[0].startTime).toBe('10:35:00');
    // Every fleet in the series shares the one gun.
    expect([...race!.starts[0].fleetIds].sort()).toEqual(file.fleets.map((f) => f.id).sort());
  });
});

describe('buildSeriesFileFromSailwave: venue/event website URLs', () => {
  it('carries servenuewebsite / sereventwebsite into venueUrl / eventUrl', () => {
    // Mirrors a real Sailwave export (HYC ILCA Masters): logos in *burgee,
    // websites in *website, and the websites stored without a scheme. The
    // importer keeps the raw value; the renderer prefixes https:// for links.
    const raw: SailwaveRaw = {
      globals: {
        serevent: 'Synthetic Regatta',
        servenue: 'Synthetic YC',
        servenueburgee: 'https://venue.example.com/logo.png',
        sereventburgee: 'https://event.example.com/logo.png',
        servenuewebsite: 'www.hyc.ie',
        sereventwebsite: 'ilcaireland.com/event/masters-championships/',
      },
      competitors: {},
      races: {},
    };
    const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);
    expect(file.series.venueLogoUrl).toBe('https://venue.example.com/logo.png');
    expect(file.series.eventLogoUrl).toBe('https://event.example.com/logo.png');
    expect(file.series.venueUrl).toBe('www.hyc.ie');
    expect(file.series.eventUrl).toBe('ilcaireland.com/event/masters-championships/');
  });

  it('maps the four branding globals through the full parse→build pipeline (real key names)', () => {
    // Fixture mirrors a real HYC export's branding globals — exercises the
    // windows-1252 decode in parseSailwaveBlw, not just the builder.
    const raw = loadFile(`${FIXTURES}/branding-sample.blw`);
    const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);
    expect(file.series.venueLogoUrl).toBe('https://www.hyc.ie/system/sponsor_logos/620/normal/Howth_Yacht_Club_-_Logo_RGB.jpg');
    expect(file.series.eventLogoUrl).toBe('https://hyc.ie/system/sponsor_logos/509/normal/ILCA-Ireland.png');
    expect(file.series.venueUrl).toBe('www.hyc.ie');
    expect(file.series.eventUrl).toBe('ilcaireland.com/event/masters-championships/');
  });
});

describe('buildSeriesFileFromSailwave: Tues Series 1', () => {
  const raw = loadFile(`${HYC}/2026 Tues Series 1.blw`);
  const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);

  it('produces fleets sorted alphabetically by name', () => {
    expect(file.fleets.map((f) => f.name)).toEqual([
      'Puppeteer HPH',
      'Puppeteer Scr',
      'Squib HPH',
      'Squib Scr',
    ]);
  });

  it('carries the venue and event logo URLs from Sailwave burgee globals', () => {
    // `servenueburgee` / `sereventburgee` both point at the HYC logo in this file.
    expect(file.series.venueLogoUrl).toBe(
      'https://www.hyc.ie/system/sponsor_logos/620/normal/Howth_Yacht_Club_-_Logo_RGB.jpg',
    );
    expect(file.series.eventLogoUrl).toBe(
      'https://www.hyc.ie/system/sponsor_logos/620/normal/Howth_Yacht_Club_-_Logo_RGB.jpg',
    );
    // This file carries no website-URL globals, so those stay empty.
    expect(file.series.venueUrl ?? '').toBe('');
    expect(file.series.eventUrl ?? '').toBe('');
  });

  it('collapses primary+alias rows into one competitor per physical boat', () => {
    // Every boat is dual-scored (HPH + Scr), so every competitor ends up
    // with 2 fleet memberships.
    expect(file.competitors).toHaveLength(29);
    for (const c of file.competitors) {
      expect(c.fleetIds).toHaveLength(2);
    }
  });

  it('routes HPH ratings to nhcStartingTcf', () => {
    const rated = file.competitors.filter((c) => c.nhcStartingTcf !== undefined);
    expect(rated.length).toBe(29);
    const sail15 = file.competitors.find((c) => c.sailNumber === '15');
    expect(sail15?.nhcStartingTcf).toBeCloseTo(1.35);
  });

  it('orders finishes by crossing (finish) time, not Sailwave rpos', () => {
    // sortOrder is the crossing order (ADR-007). Sailwave's rpos is the
    // per-scoring placing — handicap-corrected time on the HPH fleets here —
    // so importing it as sortOrder made the scratch companion fleets rank by
    // corrected time (issue #147 §2). Assert every timed race reads back in
    // non-decreasing finishTime order when walked by sortOrder.
    const toSecs = (t: string): number => {
      const [h, m, s] = t.split(':').map(Number);
      return h * 3600 + m * 60 + s;
    };
    let checkedRaces = 0;
    for (const race of file.races) {
      const timed = race.finishes
        .filter((f) => f.finishTime)
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      if (timed.length < 2) continue;
      checkedRaces++;
      for (let i = 1; i < timed.length; i++) {
        expect(toSecs(timed[i].finishTime!)).toBeGreaterThanOrEqual(
          toSecs(timed[i - 1].finishTime!),
        );
      }
    }
    expect(checkedRaces).toBeGreaterThan(0);
  });

  it('skips races where every entry is implicit DNC after the DNC drop', () => {
    // Tues has 6 scheduled races; only 2 had any non-DNC results.
    expect(file.races).toHaveLength(2);
  });

  it('fans the start gun out across companion fleets sharing a base name', () => {
    const race = file.races[0];
    for (const start of race.starts) {
      expect(start.fleetIds.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('uses the Sailwave-resolved DNF scoring (startingArea here)', () => {
    expect(file.series.dnfScoring).toBe('startingArea');
  });

  it('sets handicap scoring mode when a fleet uses a time-based system (HPH here)', () => {
    expect(file.series.scoringMode).toBe('handicap');
  });

  it('resolves year-less word-month racedates using the default-date year', () => {
    // Tues file's racedate is word-month with no year ("May 5th", "May 12th");
    // the default date's year (2026) resolves them. Only the two sailed races
    // survive includeResults; the rest are scheduled-but-unsailed.
    expect(file.races.map((r) => r.date)).toEqual(['2026-05-05', '2026-05-12']);
  });

  it('enables only the competitor fields Sailwave actually populated', () => {
    // Tues file: tally numbers and boat names yes; class no; club no; crew no.
    expect(file.series.enabledCompetitorFields).toEqual(['tallyNumber', 'boatName']);
  });
});

describe('buildSeriesFileFromSailwave: Wed Series 1', () => {
  const raw = loadFile(`${HYC}/2026 Wed Series 1.blw`);
  const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);

  it('produces 6 fleets across Divisions A/B/C × HPH/IRC, alphabetised', () => {
    expect(file.fleets.map((f) => f.name)).toEqual([
      'Division A HPH',
      'Division A IRC',
      'Division B HPH',
      'Division B IRC',
      'Division C HPH',
      'Division C IRC',
    ]);
  });

  it('routes IRC ratings to ircTcc and HPH ratings to nhcStartingTcf', () => {
    expect(file.competitors.some((c) => c.ircTcc !== undefined)).toBe(true);
    expect(file.competitors.some((c) => c.nhcStartingTcf !== undefined)).toBe(true);
  });

  it('enables boat name, boat class, and nationality (Sailwave has all three here)', () => {
    expect(file.series.enabledCompetitorFields).toEqual([
      'tallyNumber', 'boatName', 'boatClass', 'nationality',
    ]);
  });
});

describe('buildSeriesFileFromSailwave: Dinghies (auto bare-name detection)', () => {
  const raw = loadFile(`${HYC}/2026 Dinghies Series 1.blw`);
  const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);

  it('routes the auto-detected PY fleet ratings to pyNumber', () => {
    const py = file.fleets.find((f) => f.name === 'PY');
    expect(py?.scoringSystem).toBe('py');
    const withPy = file.competitors.filter((c) => c.pyNumber !== undefined);
    expect(withPy.length).toBeGreaterThan(0);
  });

  it('auto-detects the un-rated Optimist fleet as scratch', () => {
    const optimist = file.fleets.find((f) => f.name === 'Optimist');
    expect(optimist?.scoringSystem).toBe('scratch');
  });

  it('uses Sailwave\'s parseable racedate ("07-05-26" with serdatespec d-m-y → 2026-05-07)', () => {
    // The first race in this file has racedate "07-05-26" — DD-MM-YY.
    // It should resolve to 2026-05-07, not the default.
    const race = file.races.find((r) => r.date === '2026-05-07');
    expect(race).toBeDefined();
  });

  it('populates crewNames from compcrewname when present', () => {
    const withCrew = file.competitors.filter((c) => c.crewNames?.length);
    expect(withCrew.length).toBeGreaterThan(0);
  });

  it('enables crewName in the series field list (Sailwave has crew data here)', () => {
    expect(file.series.enabledCompetitorFields).toContain('crewName');
  });
});

describe('buildSeriesFileFromSailwave: per-fleet override still wins over auto-detect', () => {
  it('honours explicit overrides', () => {
    const raw = loadFile(`${HYC}/2026 Dinghies Series 1.blw`);
    const file = buildSeriesFileFromSailwave(raw, {
      ...DEFAULT_OPTS,
      fleetScoringOverrides: new Map([
        ['PY', 'nhc'],
        ['Optimist', 'nhc'],
      ]),
    });
    expect(file.fleets.every((f) => f.scoringSystem === 'nhc')).toBe(true);
  });
});

describe('buildSeriesFileFromSailwave: implicit DNC', () => {
  it('drops explicit DNC rows from race finishes', () => {
    // The NHC example has explicit DNC rows in its results table; after
    // dropping them, only the other coded results (DNF, OCS) and clean
    // finishes should remain.
    const raw = loadFile(`${FIXTURES}/nhc-example/2025 Puppeteer 22 Championships.blw`);
    const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);
    const allFinishes = file.races.flatMap((r) => r.finishes);
    expect(allFinishes.some((f) => f.resultCode === 'DNC')).toBe(false);
    // DNF and OCS rows from the source should survive.
    expect(allFinishes.some((f) => f.resultCode === 'DNF')).toBe(true);
  });
});

describe('buildSeriesFileFromSailwave: includeScratchCompanions=false', () => {
  it('drops Scr companion fleets and their memberships', () => {
    const raw = loadFile(`${HYC}/2026 Tues Series 1.blw`);
    const file = buildSeriesFileFromSailwave(raw, {
      ...DEFAULT_OPTS,
      includeScratchCompanions: false,
    });
    expect(file.fleets.every((f) => f.scoringSystem !== 'scratch')).toBe(true);
    expect(file.fleets).toHaveLength(2); // Puppeteer HPH + Squib HPH
    for (const c of file.competitors) {
      expect(c.fleetIds).toHaveLength(1);
    }
  });
});

describe('buildSeriesFileFromSailwave: 2024/2025 HYC form (spelled-out Scratch + multi-fleet starts)', () => {
  // The 2024/2025 Tuesday-series files differ from the 2026 files in two ways:
  // the scratch fleet is spelled out " Scratch" rather than abbreviated " Scr",
  // and a shared gun names both fleets explicitly ('Fleet^X Scratch^^^Fleet^X
  // HPH') instead of naming one and leaving the companion implicit. This
  // synthetic file reproduces both so detection and start fan-out are covered.
  const raw: SailwaveRaw = {
    header: { generator: 'sailwave' },
    globals: { serevent: 'Club Racing 2024', servenue: 'Tuesdays - Series 1', serdatespec: 'd/m/y' },
    competitors: {
      // One physical boat, dual-scored: scratch primary + HPH alias.
      '1': { compsailno: '15', comphelmname: 'A Helm', compboat: 'Boat A', compfleet: 'Puppeteer Scratch', comprating: '1.000', compalias: '0' },
      '2': { compsailno: '15', comphelmname: 'A Helm', compboat: 'Boat A', compfleet: 'Puppeteer HPH', comprating: '1.350', compalias: '1' },
    },
    races: {
      '875': {
        racerank: '1',
        racedate: '23/04/24',
        starts: {
          '1': 'Fleet^Puppeteer Scratch^^^Fleet^Puppeteer HPH^^^^^^^=^=^=^=^=^=|19:30:00|Finish time|Start 1|||0||0|0||||1',
        },
      },
    },
  };

  it('detects the spelled-out " Scratch" fleet as scratch (not rating-inferred nhc)', () => {
    const preview = inspectSailwave(raw);
    expect(preview.fleets.map((f) => `${f.name}=${f.detectedScoringSystem}`).sort()).toEqual([
      'Puppeteer HPH=nhc',
      'Puppeteer Scratch=scratch',
    ]);
    // The 1.000 ratings would otherwise infer nhc — assert the suffix won, so
    // these aren't treated as bare names.
    expect(preview.fleets.every((f) => !f.isBareName)).toBe(true);
  });

  it('assigns a shared-gun start to every fleet it names', () => {
    const file = buildSeriesFileFromSailwave(raw, { ...DEFAULT_OPTS, includeResults: false });
    const idToName = new Map(file.fleets.map((f) => [f.id, f.name]));
    const race = file.races[0];
    expect(race.starts).toHaveLength(1);
    expect(race.starts[0].fleetIds.map((id) => idToName.get(id)).sort()).toEqual([
      'Puppeteer HPH',
      'Puppeteer Scratch',
    ]);
  });
});

describe('buildSeriesFileFromSailwave: includeResults=false', () => {
  it('keeps the full race schedule with empty finishes', () => {
    const raw = loadFile(`${HYC}/2026 Tues Series 1.blw`);
    const file = buildSeriesFileFromSailwave(raw, {
      ...DEFAULT_OPTS,
      includeResults: false,
    });
    expect(file.races.length).toBe(6);
    for (const r of file.races) {
      expect(r.finishes).toHaveLength(0);
    }
  });
});

describe('buildSeriesFileFromSailwave: excluded competitors', () => {
  // A roster of three where the scorer has marked one boat excluded — not
  // entered, but kept on file. Sailwave scores it nowhere; neither do we, and
  // the record survives the import instead of being dropped.
  const roster = (): SailwaveRaw => parseSailwaveBlw(blw([
    ['serversion', '2.38.02', '', ''],
    ['serevent', 'Spring Roster', '', ''],
    ['comphelmname', 'Entered One', '1', ''],
    ['compsailno', '101', '1', ''],
    ['compexclude', '0', '1', ''],
    ['compalias', '0', '1', ''],
    ['comphelmname', 'Entered Two', '2', ''],
    ['compsailno', '102', '2', ''],
    ['compexclude', '0', '2', ''],
    ['compalias', '0', '2', ''],
    ['comphelmname', 'Not Entered', '3', ''],
    ['compsailno', '103', '3', ''],
    ['compexclude', '1', '3', ''],
    ['compalias', '0', '3', ''],
    ['racerank', '1', '', '62'],
    ['rrestyp', '4', '1', '62'],
    ['rpos', '1', '1', '62'],
    ['rrestyp', '4', '3', '62'],
    ['rpos', '2', '3', '62'],
    ['rrestyp', '4', '2', '62'],
    ['rpos', '3', '2', '62'],
  ]));

  it('imports the excluded boat with its flag rather than dropping it', () => {
    const file = buildSeriesFileFromSailwave(roster(), DEFAULT_OPTS);
    expect(file.competitors.map((c) => c.sailNumber).sort()).toEqual(['101', '102', '103']);
    expect(file.competitors.find((c) => c.sailNumber === '103')?.excluded).toBe(true);
    expect(file.competitors.find((c) => c.sailNumber === '101')?.excluded).toBeUndefined();
  });

  it('keeps the excluded boat\u2019s result rows — scoring ignores a non-entrant\u2019s finishes', () => {
    const file = buildSeriesFileFromSailwave(roster(), DEFAULT_OPTS);
    const excludedId = file.competitors.find((c) => c.sailNumber === '103')!.id;
    expect(file.races[0].finishes.some((f) => f.competitorId === excludedId)).toBe(true);
  });

  it('counts entered and excluded boats separately in the preview', () => {
    const preview = inspectSailwave(roster());
    expect(preview.competitorCount).toBe(2);
    expect(preview.excludedCompetitorCount).toBe(1);
  });
});

describe('buildSeriesFileFromSailwave: fleetless / pre-event entry list', () => {
  // A single one-design class entered without ever creating a named fleet, and
  // with no results entered yet — the shape of a pre-event entry list. Every
  // result cell is rrestyp=0 (no result), the way Sailwave seeds them.
  const entryList = (): SailwaveRaw => parseSailwaveBlw(blw([
    ['serversion', '2.38.02', '', ''],
    ['serevent', 'Melges 15 Northerns', '', ''],
    ['comphelmname', 'Cormac Farrelly', '53', ''],
    ['compsailno', '635', '53', ''],
    ['compexclude', '0', '53', ''],
    ['compalias', '0', '53', ''],
    ['comphelmname', 'Kate Lyttle', '54', ''],
    ['compsailno', '1024', '54', ''],
    ['compexclude', '0', '54', ''],
    ['compalias', '0', '54', ''],
    ['racerank', '1', '', '62'],
    ['racerank', '2', '', '63'],
    // Seeded-but-unentered result cells for both boats in both races.
    ['rrestyp', '0', '53', '62'],
    ['rrestyp', '0', '54', '62'],
    ['rrestyp', '0', '53', '63'],
    ['rrestyp', '0', '54', '63'],
  ]));

  it('synthesises a single Default fleet for competitors with no compfleet', () => {
    const file = buildSeriesFileFromSailwave(entryList(), DEFAULT_OPTS);
    expect(file.fleets).toHaveLength(1);
    expect(file.fleets[0].name).toBe('Default');
    // No ratings anywhere → scratch (one-design).
    expect(file.fleets[0].scoringSystem).toBe('scratch');
  });

  it('sets scratch scoring mode when every fleet is position-scored', () => {
    const file = buildSeriesFileFromSailwave(entryList(), DEFAULT_OPTS);
    // All fleets scratch → no finish times, so the finish sheet needs no start.
    expect(file.series.scoringMode).toBe('scratch');
  });

  it('imports every fleetless competitor into the Default fleet', () => {
    const file = buildSeriesFileFromSailwave(entryList(), DEFAULT_OPTS);
    expect(file.competitors).toHaveLength(2);
    const defaultFleetId = file.fleets[0].id;
    for (const c of file.competitors) {
      expect(c.fleetIds).toEqual([defaultFleetId]);
    }
  });

  it('keeps the full schedule as empty races when no result is entered anywhere', () => {
    const file = buildSeriesFileFromSailwave(entryList(), DEFAULT_OPTS);
    expect(file.races).toHaveLength(2);
    for (const r of file.races) {
      expect(r.finishes).toHaveLength(0);
    }
  });

  it('reports hasResults=false for an all-rrestyp=0 entry list', () => {
    const preview = inspectSailwave(entryList());
    expect(preview.competitorCount).toBe(2);
    expect(preview.raceCount).toBe(2);
    expect(preview.fleets.map((f) => f.name)).toEqual(['Default']);
    expect(preview.hasResults).toBe(false);
  });

  it('still drops the unsailed tail when some races have results', () => {
    // Same shape, but boat 53 finished race 62. Race 63 stays unsailed and is
    // dropped (the partial-scoring behaviour), leaving only the sailed race.
    const raw = parseSailwaveBlw(blw([
      ['serversion', '2.38.02', '', ''],
      ['comphelmname', 'Cormac Farrelly', '53', ''],
      ['compsailno', '635', '53', ''],
      ['compexclude', '0', '53', ''],
      ['compalias', '0', '53', ''],
      ['comphelmname', 'Kate Lyttle', '54', ''],
      ['compsailno', '1024', '54', ''],
      ['compexclude', '0', '54', ''],
      ['compalias', '0', '54', ''],
      ['racerank', '1', '', '62'],
      ['racerank', '2', '', '63'],
      ['rrestyp', '1', '53', '62'],
      ['rpos', '1', '53', '62'],
      ['rrestyp', '0', '54', '62'],
      ['rrestyp', '0', '53', '63'],
      ['rrestyp', '0', '54', '63'],
    ]));
    const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);
    expect(file.races).toHaveLength(1);
    expect(file.races[0].finishes.length).toBeGreaterThan(0);
  });

  it('buckets only the fleetless competitors into Default, keeping named fleets', () => {
    const raw = parseSailwaveBlw(blw([
      ['serversion', '2.38.02', '', ''],
      ['comphelmname', 'Named', '53', ''],
      ['compsailno', '635', '53', ''],
      ['compfleet', 'Fast PY', '53', ''],
      ['comprating', '1100', '53', ''],
      ['compexclude', '0', '53', ''],
      ['compalias', '0', '53', ''],
      ['comphelmname', 'Fleetless', '54', ''],
      ['compsailno', '1024', '54', ''],
      ['compexclude', '0', '54', ''],
      ['compalias', '0', '54', ''],
    ]));
    const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);
    expect(file.fleets.map((f) => f.name).sort()).toEqual(['Default', 'Fast PY']);
    const byName = new Map(file.fleets.map((f) => [f.name, f.id]));
    const named = file.competitors.find((c) => c.sailNumber === '635');
    const fleetless = file.competitors.find((c) => c.sailNumber === '1024');
    expect(named?.fleetIds).toEqual([byName.get('Fast PY')]);
    expect(fleetless?.fleetIds).toEqual([byName.get('Default')]);
  });
});

describe('buildSeriesFileFromSailwave: errors', () => {
  it('throws on unknown rcod values in the source file', () => {
    const raw = loadFile(`${FIXTURES}/py-example/2026 Dinghy F'Bite Spring.blw`);
    expect(() => buildSeriesFileFromSailwave(raw, DEFAULT_OPTS)).toThrow(/Unknown Sailwave result code/);
  });
});

describe('buildSeriesFileFromSailwave: redress codes', () => {
  /** One competitor, one race, one coded result — optionally carrying the
   *  points Sailwave scored it at (`rpts`). */
  function withCode(rcod: string, rpts?: string): SailwaveRaw {
    return parseSailwaveBlw(blw([
      ['serversion', '2.38.02', '', ''],
      ['comphelmname', 'Redressed', '53', ''],
      ['compsailno', '17', '53', ''],
      ['compexclude', '0', '53', ''],
      ['compalias', '0', '53', ''],
      ['racerank', '1', '', '1'],
      ['racesailed', '1', '', '1'],
      ['racestart', '|10.00.00|Finish time|Start 1', '', '1'],
      ['rrestyp', '3', '53', '1'],
      ['rcod', rcod, '53', '1'],
      ...(rpts === undefined ? [] : [['rpts', rpts, '53', '1']]),
    ]));
  }

  // Sailwave's `RDGa` is redress scored as the average of all races except the
  // one in question — the same A9(a) pool our own RDG averages over.
  it.each(['RDG', 'RDGa'])('maps %s to RDG', (rcod) => {
    const file = buildSeriesFileFromSailwave(withCode(rcod), DEFAULT_OPTS);
    expect(file.races[0].finishes.map((f) => f.resultCode)).toEqual(['RDG']);
  });

  it('reads RDGa case-insensitively, as Sailwave writes it mixed-case', () => {
    for (const spelling of ['RDGA', 'rdga', ' RDGa ']) {
      const file = buildSeriesFileFromSailwave(withCode(spelling), DEFAULT_OPTS);
      expect(file.races[0].finishes[0].resultCode).toBe('RDG');
    }
  });

  it('leaves RDG/RDGa to the engine, with no stated points', () => {
    for (const rcod of ['RDG', 'RDGa']) {
      const finish = buildSeriesFileFromSailwave(withCode(rcod, '6.7'), DEFAULT_OPTS).races[0].finishes[0];
      expect(finish.redressMethod).toBeUndefined();
      expect(finish.redressPoints).toBeUndefined();
    }
  });

  // Race-officer duty: no OOD in our code registry, and its score is a club
  // rule (average, best race, flat allocation) rather than one we model — so
  // Sailwave's own number is carried through as stated redress.
  it('imports OOD as redress with the points Sailwave scored it at', () => {
    const finish = buildSeriesFileFromSailwave(withCode('OOD', '4.8'), DEFAULT_OPTS).races[0].finishes[0];
    expect(finish.resultCode).toBe('RDG');
    expect(finish.redressMethod).toBe('stated');
    expect(finish.redressPoints).toBe(4.8);
  });

  it('falls back to averaged redress when an OOD row carries no points', () => {
    const finish = buildSeriesFileFromSailwave(withCode('OOD'), DEFAULT_OPTS).races[0].finishes[0];
    expect(finish.resultCode).toBe('RDG');
    expect(finish.redressMethod).toBeUndefined();
    expect(finish.redressPoints).toBeUndefined();
  });
});

describe('buildSeriesFileFromSailwave: default date fallback', () => {
  it('uses the current year as the hint for word-month dates when defaultRaceDate is omitted', () => {
    const raw = loadFile(`${HYC}/2026 Tues Series 1.blw`);
    const file = buildSeriesFileFromSailwave(raw, {
      ...DEFAULT_OPTS,
      defaultRaceDate: undefined,
    });
    const year = new Date().getFullYear();
    expect(file.races.map((r) => r.date)).toEqual([`${year}-05-05`, `${year}-05-12`]);
  });

  it('falls back to the default date for races Sailwave leaves undated', () => {
    const raw = loadFile(`${HYC}/2026 Tues Series 1.blw`);
    const file = buildSeriesFileFromSailwave(raw, {
      ...DEFAULT_OPTS,
      includeResults: false, // keep the undated, scheduled-but-unsailed races
      defaultRaceDate: '2026-04-01',
    });
    const dates = file.races.map((r) => r.date);
    // The word-month races still resolve; the undated remainder gets the default.
    expect(dates).toContain('2026-05-05');
    expect(dates).toContain('2026-04-01');
  });
});

describe('parseSailwaveColumns', () => {
  it('extracts the custom title and visibility flags from a column def', () => {
    const cols = parseSailwaveColumns({
      header: { generator: 'sailwave' },
      columns: {
        '23': '1|HelmAgeGroup|23|Yes|Yes|40|Category|',
        '18': '1|Division|12|No|No|40||',
      },
    });
    expect(cols.get('HelmAgeGroup')).toMatchObject({
      title: 'Category',
      visible: true,
      publish: true,
    });
    // Division has no custom title and is hidden/unpublished.
    expect(cols.get('Division')).toMatchObject({ title: '', visible: false, publish: false });
  });

  it('skips entries with an empty field name and tolerates a missing section', () => {
    const cols = parseSailwaveColumns({
      header: { generator: 'sailwave' },
      columns: { '1': '1||5|No|No|40||' },
    });
    expect(cols.size).toBe(0);
    expect(parseSailwaveColumns({ header: { generator: 'sailwave' } }).size).toBe(0);
  });
});

describe('resolveSubdivisionAxes', () => {
  const columns = (defs: Record<string, string>) =>
    parseSailwaveColumns({ header: { generator: 'sailwave' }, columns: defs });

  it('emits one axis per populated source, Division before the helm age group', () => {
    const comps = { '1': { compdivision: 'Silver', comphelmagegroup: 'GM', compexclude: '0' } };
    // No custom titles → per-source defaults, both axes present.
    expect(resolveSubdivisionAxes(comps, columns({}))).toEqual([
      { sourceKey: 'compdivision', label: 'Division' },
      { sourceKey: 'comphelmagegroup', label: 'Category' },
    ]);
    // Custom column titles win for each.
    expect(
      resolveSubdivisionAxes(
        comps,
        columns({ '18': '1|Division|12|Yes|Yes|40|Class|', '23': '1|HelmAgeGroup|23|Yes|Yes|40|Age band|' }),
      ),
    ).toEqual([
      { sourceKey: 'compdivision', label: 'Class' },
      { sourceKey: 'comphelmagegroup', label: 'Age band' },
    ]);
  });

  it('emits only the helm age group when Division is empty', () => {
    const comps = { '1': { comphelmagegroup: 'GGM', compexclude: '0' } };
    expect(resolveSubdivisionAxes(comps, columns({}))).toEqual([
      { sourceKey: 'comphelmagegroup', label: 'Category' },
    ]);
  });

  it('returns no axes when the file carries no subdivision data', () => {
    expect(resolveSubdivisionAxes({ '1': { compsailno: '1', compexclude: '0' } }, columns({}))).toEqual([]);
  });

  it('ignores excluded competitors when deciding whether a field is populated', () => {
    const comps = { '1': { comphelmagegroup: 'GM', compexclude: '1' } };
    expect(resolveSubdivisionAxes(comps, columns({}))).toEqual([]);
  });
});

describe('subdivision import (ILCA Masters Category fixture)', () => {
  const raw = loadFile(`${FIXTURES}/ilca-masters-category.blw`);

  it('detects the Category column in the preview', () => {
    expect(inspectSailwave(raw).detectedSubdivisionLabels).toEqual(['Category']);
  });

  it('imports the column verbatim into one axis, enables the field, and labels it "Category"', () => {
    const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);
    expect(file.series.subdivisionAxes).toHaveLength(1);
    expect(file.series.subdivisionAxes![0].label).toBe('Category');
    expect(file.series.enabledCompetitorFields).toContain('subdivision');
    // Values land as-is (the Sailwave codes), not expanded.
    const axisId = file.series.subdivisionAxes![0].id;
    const subs = file.competitors.map((c) => c.subdivisions?.[axisId]).sort();
    expect(subs).toEqual(['AM', 'GGM', 'GM', 'M', 'M']);
  });

  it('honours an explicit label override from the wizard', () => {
    const file = buildSeriesFileFromSailwave(raw, { ...DEFAULT_OPTS, subdivisionLabel: 'Age group' });
    expect(file.series.subdivisionAxes![0].label).toBe('Age group');
    expect(file.series.enabledCompetitorFields).toContain('subdivision');
  });
});

describe('subdivision import: file with no subdivision data', () => {
  const raw: SailwaveRaw = {
    header: { generator: 'sailwave' },
    globals: { serevent: 'No Category', servenue: 'HYC' },
    competitors: {
      '1': { compsailno: '1', comphelmname: 'A', compfleet: 'ILCA 6', compexclude: '0', compalias: '0' },
    },
    races: {},
  };

  it('leaves the field disabled and no axes configured', () => {
    expect(inspectSailwave(raw).detectedSubdivisionLabels).toEqual([]);
    const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);
    expect(file.series.subdivisionAxes).toEqual([]);
    expect(file.series.enabledCompetitorFields).not.toContain('subdivision');
    expect(file.competitors.every((c) => c.subdivisions === undefined)).toBe(true);
  });
});

describe('sailwaveTimeToColon', () => {
  it('passes HH:MM:SS through', () => {
    expect(sailwaveTimeToColon('19:15:00')).toBe('19:15:00');
  });
  it('converts dot-separated times', () => {
    expect(sailwaveTimeToColon('19.15.00')).toBe('19:15:00');
  });
  it('expands six-digit compact times', () => {
    expect(sailwaveTimeToColon('191500')).toBe('19:15:00');
  });
  it('returns null for blank or unparseable input', () => {
    expect(sailwaveTimeToColon('')).toBeNull();
    expect(sailwaveTimeToColon(undefined)).toBeNull();
    expect(sailwaveTimeToColon('abc')).toBeNull();
  });
});

describe('parseStartString', () => {
  it('extracts fleet name and gun time from the pipe-delimited blob', () => {
    const parsed = parseStartString('Fleet^Puppeteer HPH^=^=^=|19.15.00|Finish time|Start 1|||0|');
    expect(parsed).toEqual({ fleetNames: ['Puppeteer HPH'], startTime: '19:15:00' });
  });
  it('extracts every fleet named in a shared-gun start (2024/2025 HYC form)', () => {
    // One Puppeteer gun covers both scoring fleets — Sailwave chains the pairs
    // 'Fleet^Puppeteer Scratch^^^Fleet^Puppeteer HPH'. Both must be returned so
    // the start covers both fleets, not just the first.
    const parsed = parseStartString(
      'Fleet^Puppeteer Scratch^^^Fleet^Puppeteer HPH^^^^^^^=^=^=^=^=^=|19:30:00|Finish time|Start 1|||0||0|0||||1',
    );
    expect(parsed).toEqual({
      fleetNames: ['Puppeteer Scratch', 'Puppeteer HPH'],
      startTime: '19:30:00',
    });
  });
  it('treats a fleet-less gun as a combined (all-fleet) start', () => {
    // Cruiser divisions share one start signal — Sailwave writes it with an
    // empty segment 0 (no 'Fleet^...' prefix). An empty fleetNames list tells
    // the caller to fan it out across every fleet racing (issue #147 §5).
    expect(parseStartString('|10.35.00|Finish time|Start 1|||0||0|0||||1'))
      .toEqual({ fleetNames: [], startTime: '10:35:00' });
    expect(parseStartString('|19.15.00')).toEqual({ fleetNames: [], startTime: '19:15:00' });
  });
  it('returns null when there is no parseable gun time', () => {
    expect(parseStartString('no pipes here')).toBeNull();
    expect(parseStartString('||Place|Start 1|||0')).toBeNull(); // combined but no time
  });
});

describe('parseSailwaveRaceDate', () => {
  it('parses DD-MM-YY with d-m-y datespec', () => {
    expect(parseSailwaveRaceDate('07-05-26', 'd-m-y')).toBe('2026-05-07');
  });
  it('parses DD-MM-YYYY with d-m-y datespec', () => {
    expect(parseSailwaveRaceDate('07-05-2026', 'd-m-y')).toBe('2026-05-07');
  });
  it('parses YYYY-MM-DD with y-m-d datespec', () => {
    expect(parseSailwaveRaceDate('2026-05-07', 'y-m-d')).toBe('2026-05-07');
  });
  it('parses MM/DD/YY with m-d-y datespec', () => {
    expect(parseSailwaveRaceDate('05/07/26', 'm-d-y')).toBe('2026-05-07');
  });
  it('falls back to a sensible guess when no datespec is given', () => {
    expect(parseSailwaveRaceDate('2026-05-07', undefined)).toBe('2026-05-07');
    expect(parseSailwaveRaceDate('07-05-26', undefined)).toBe('2026-05-07');
  });
  it('returns null for year-less variants without a year hint', () => {
    expect(parseSailwaveRaceDate('May 5th', 'd-m-y')).toBeNull();
    expect(parseSailwaveRaceDate('Aug 16', 'd-m-y')).toBeNull();
  });
  it('resolves word-month dates with ordinal suffixes using the year hint', () => {
    expect(parseSailwaveRaceDate('May 5th', 'd-m-y', 2026)).toBe('2026-05-05');
    expect(parseSailwaveRaceDate('May 12th', 'd-m-y', 2026)).toBe('2026-05-12');
    expect(parseSailwaveRaceDate('May 19th', 'd-m-y', 2026)).toBe('2026-05-19');
    expect(parseSailwaveRaceDate('Jun 2nd', 'd-m-y', 2026)).toBe('2026-06-02');
  });
  it('resolves word-month dates regardless of day/month order', () => {
    expect(parseSailwaveRaceDate('19 May', undefined, 2026)).toBe('2026-05-19');
    expect(parseSailwaveRaceDate('19th May', undefined, 2026)).toBe('2026-05-19');
    expect(parseSailwaveRaceDate('August 16', undefined, 2025)).toBe('2025-08-16');
  });
  it('prefers an explicit year in the text over the hint', () => {
    expect(parseSailwaveRaceDate('May 19th 2024', 'd-m-y', 2026)).toBe('2024-05-19');
    expect(parseSailwaveRaceDate('19 May 2024', undefined, 2026)).toBe('2024-05-19');
  });
  it('returns null for word input that is not a month', () => {
    expect(parseSailwaveRaceDate('Foo 19th', 'd-m-y', 2026)).toBeNull();
  });
  it('returns null for blank or empty input', () => {
    expect(parseSailwaveRaceDate('', 'd-m-y')).toBeNull();
    expect(parseSailwaveRaceDate(undefined, 'd-m-y')).toBeNull();
  });
});

describe('inferBareNameSystem', () => {
  it('returns scratch when no ratings are present', () => {
    expect(inferBareNameSystem([])).toBe('scratch');
    expect(inferBareNameSystem([null, null])).toBe('scratch');
  });
  it('returns py when all ratings are integers in the PY range', () => {
    expect(inferBareNameSystem([1156, 1103, 1218])).toBe('py');
  });
  it('returns nhc for decimal rating multipliers near 1.0', () => {
    expect(inferBareNameSystem([1.35, 1.33, 1.35])).toBe('nhc');
  });
  it('returns nhc when ratings are a mix of decimals and integers', () => {
    expect(inferBareNameSystem([1156, 1.35])).toBe('nhc');
  });
});

describe('tally number import (comptally)', () => {
  const raw = loadFile(`${FIXTURES}/2026 ILCA Leinsters results.blw`);
  const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);

  it('carries a tally number for every Leinsters competitor', () => {
    const withTally = file.competitors.filter((c) => c.tallyNumber);
    expect(withTally).toHaveLength(file.competitors.length);
  });

  it('enables the tally field when Sailwave populated it', () => {
    expect(file.series.enabledCompetitorFields).toContain('tallyNumber');
  });

  it('leaves the field disabled on a file with no tally column', () => {
    const bare = buildSeriesFileFromSailwave(
      loadFile(`${FIXTURES}/branding-sample.blw`),
      DEFAULT_OPTS,
    );
    expect(bare.series.enabledCompetitorFields).not.toContain('tallyNumber');
    expect(bare.competitors.every((c) => c.tallyNumber === undefined)).toBe(true);
  });

  it('stores the value verbatim, whether a bare integer or zero-padded', () => {
    const parsed = parseSailwaveBlw(blw([
      ['sercompcount', '2', '', ''],
      ['compsailno', 'IRL 1', '1', ''],
      ['comptally', '7', '1', ''],
      ['compsailno', 'IRL 2', '2', ''],
      ['comptally', 'T0042', '2', ''],
    ]));
    const built = buildSeriesFileFromSailwave(parsed, DEFAULT_OPTS);
    expect(built.competitors.map((c) => c.tallyNumber).sort()).toEqual(['7', 'T0042']);
  });

  it('ignores a blank tally cell rather than storing an empty string', () => {
    const parsed = parseSailwaveBlw(blw([
      ['sercompcount', '1', '', ''],
      ['compsailno', 'IRL 1', '1', ''],
      ['comptally', '  ', '1', ''],
    ]));
    const built = buildSeriesFileFromSailwave(parsed, DEFAULT_OPTS);
    expect(built.competitors[0].tallyNumber).toBeUndefined();
  });
});

describe('helm gender import (comphelmsex)', () => {
  const raw = loadFile(`${FIXTURES}/2026 ILCA Leinsters results.blw`);
  const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);

  it('carries every Leinsters competitor gender: 14 F, 59 M', () => {
    const counts = { F: 0, M: 0, '': 0 };
    for (const c of file.competitors) counts[c.gender] += 1;
    expect(counts).toEqual({ F: 14, M: 59, '': 0 });
  });

  it('enables the gender competitor field when populated', () => {
    expect(file.series.enabledCompetitorFields).toContain('gender');
  });

  it('inspectSailwave reports helm gender for the wizard', () => {
    expect(inspectSailwave(raw).hasHelmGender).toBe(true);
    expect(inspectSailwave(loadFile(`${HYC}/2026 Tues Series 1.blw`)).hasHelmGender).toBe(false);
  });

  it('normalises mixed and unrecognised values, dropping the latter to ""', () => {
    const raw = parseSailwaveBlw(blw([
      ['sercompcount', '3', '', ''],
      ['compsailno', '1', '1', ''],
      ['comphelmname', 'Alice', '1', ''],
      ['comphelmsex', 'female', '1', ''],
      ['compsailno', '2', '2', ''],
      ['comphelmname', 'Bob', '2', ''],
      ['comphelmsex', 'M', '2', ''],
      ['compsailno', '3', '3', ''],
      ['comphelmname', 'Chris', '3', ''],
      ['comphelmsex', 'Prefer not to say', '3', ''],
    ]));
    const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);
    const byName = new Map(file.competitors.map((c) => [c.names[0], c.gender]));
    expect(byName.get('Alice')).toBe('F');
    expect(byName.get('Bob')).toBe('M');
    expect(byName.get('Chris')).toBe('');
  });
});

describe('repurposed Class column → subdivision axis', () => {
  it('the Leinsters "Cat" column imports as an axis, not boatClass', () => {
    const raw = loadFile(`${FIXTURES}/2026 ILCA Leinsters results.blw`);
    const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);

    const catAxis = file.series.subdivisionAxes?.find((a) => a.label === 'Cat');
    expect(catAxis).toBeDefined();
    // The age category lands on the axis for every competitor that carries
    // one, and boatClass stays clear (the real class is the Fleet, ILCA 4/6/7).
    expect(file.competitors.every((c) => c.boatClass === undefined)).toBe(true);
    const values = new Set(
      file.competitors.map((c) => c.subdivisions?.[catAxis!.id]).filter(Boolean),
    );
    expect(values.has('Master')).toBe(true);
    expect(values.has('Youth')).toBe(true);
    expect(file.series.enabledCompetitorFields).not.toContain('boatClass');
    expect(file.series.enabledCompetitorFields).toContain('subdivision');
  });

  it('default-titled and cosmetically renamed Class columns keep mapping to boatClass', () => {
    // "Model" is HYC's keelboat rename — still a boat class, not a category.
    for (const columnDef of ['1|Class|7|Yes|Yes|55||', '1|Class|7|Yes|Yes|55|Model|']) {
      const raw = parseSailwaveBlw(blw([
        ['sercompcount', '1', '', ''],
        ['compsailno', '207112', '1', ''],
        ['comphelmname', 'Jane', '1', ''],
        ['compclass', 'Laser', '1', ''],
        ['column', columnDef, '', ''],
      ]));
      const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);
      expect(file.competitors[0].boatClass, columnDef).toBe('Laser');
      expect(file.series.subdivisionAxes ?? [], columnDef).toEqual([]);
    }
  });

  it('inspectSailwave lists the repurposed column among the subdivision labels', () => {
    const raw = loadFile(`${FIXTURES}/2026 ILCA Leinsters results.blw`);
    expect(inspectSailwave(raw).detectedSubdivisionLabels).toContain('Cat');
  });
});

describe('Sailwave prize table import (#240)', () => {
  const COLUMNS = new Map([
    ['Class', { fieldName: 'Class', title: 'Cat', visible: true, publish: true, position: 7 }],
  ]);
  const FLEETS = new Set(['ILCA 7', 'ILCA 6', 'ILCA 4']);

  it('resolves the four clause shapes the Leinsters uses', () => {
    const { specs, warnings } = resolveSailwavePrizes(
      [
        '3|ILCA 7: Overall 1st, 2nd, 3rd|Fleet^ILCA 7^Rank^3^^^^^^^^^=^<=^=^=^=^=',
        '3|ILCA 6: Silver 1st, 2nd, 3rd|Fleet^ILCA 6^Division^Silver^^^^^^^^^=^=^=^=^=^=',
        '3|ILCA 6: Lady 1st, 2nd, 3rd|Fleet^ILCA 6^HelmSex^Female^^^^^^^^^=^=^=^=^=^=',
        '3|ILCA 7: Master 1st, 2nd, 3rd|Fleet^ILCA 7^Class^Master^^^^^^^^^=^=^=^=^=^=',
      ],
      COLUMNS,
      FLEETS,
    );
    expect(warnings).toEqual([]);
    expect(specs.map((s) => s.clauses)).toEqual([
      [{ kind: 'fleet', fleetName: 'ILCA 7' }, { kind: 'rank', max: 3 }],
      [{ kind: 'fleet', fleetName: 'ILCA 6' }, { kind: 'axis', sourceKey: 'compdivision', label: 'Division', value: 'Silver' }],
      [{ kind: 'fleet', fleetName: 'ILCA 6' }, { kind: 'gender', value: 'F' }],
      [{ kind: 'fleet', fleetName: 'ILCA 7' }, { kind: 'axis', sourceKey: 'compclass', label: 'Cat', value: 'Master' }],
    ]);
    expect(specs.map((s) => s.count)).toEqual([3, 3, 3, 3]);
  });

  it('skips inexpressible rows whole, with a reason', () => {
    const { specs, warnings } = resolveSailwavePrizes(
      [
        '1|Unknown fleet|Fleet^ILCA 5^^^^^^^^^^^=^=^=^=^=^=',
        '1|Weird op|Rank^3^^^^^^^^^^^>=^=^=^=^=^=',
      ],
      new Map(),
      FLEETS,
    );
    expect(specs).toEqual([]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0].detail).toContain('unknown fleet');
    expect(warnings[1].detail).toContain('operator');
  });

  it('reads a condition on a Class column holding boat classes as a class condition', () => {
    const { specs, warnings } = resolveSailwavePrizes(
      ['1|First ILCA 4|Fleet^ILCA 4^Class^ILCA 4^^^^^^^^^=^=^=^=^=^='],
      new Map(),
      FLEETS,
    );
    expect(warnings).toEqual([]);
    expect(specs.map((s) => s.clauses)).toEqual([
      [{ kind: 'fleet', fleetName: 'ILCA 4' }, { kind: 'boatClass', value: 'ILCA 4' }],
    ]);
  });

  it('imports all ten Leinsters prizes, synthesising the empty Division axis', () => {
    const raw = loadFile(`${FIXTURES}/2026 ILCA Leinsters results.blw`);
    expect(inspectSailwave(raw).detectedPrizeCount).toBe(10);
    expect(inspectSailwave(raw).prizeWarnings).toEqual([]);

    const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);
    expect(file.series.prizes).toHaveLength(10);
    expect(file.series.prizes!.map((p) => p.name)[0]).toBe('ILCA 7: Overall 1st, 2nd, 3rd');

    // The Silver prizes reference a Division no competitor carries — the axis
    // is synthesised so the predicate stays faithful ("field has no data"
    // surfaces on the Prizes tab, rather than the prize being dropped).
    const axes = file.series.subdivisionAxes ?? [];
    const division = axes.find((a) => a.label === 'Division');
    expect(division).toBeDefined();
    expect(file.competitors.every((c) => !c.subdivisions?.[division!.id])).toBe(true);

    // Every fleet clause resolves to a real imported fleet id.
    const fleetIds = new Set(file.fleets.map((f) => f.id));
    for (const p of file.series.prizes!) {
      for (const c of p.clauses) {
        if (c.kind === 'fleet') expect(fleetIds.has(c.fleetId)).toBe(true);
        if (c.kind === 'axis') expect(axes.some((a) => a.id === c.axisId)).toBe(true);
      }
    }
  });
});

describe('buildSeriesFileFromSailwave: multi-crew compcrewname', () => {
  const raw = parseSailwaveBlw(blw([
    ['serversion', '2.38.02', '', ''],
    ['serevent', 'Keelboat Series', '', ''],
    ['comphelmname', 'Cormac Farrelly', '53', ''],
    ['compsailno', '635', '53', ''],
    ['compcrewname', 'Alice Byrne<br>Bob Malone', '53', ''],
    ['comphelmname', 'Kate Lyttle', '54', ''],
    ['compsailno', '1024', '54', ''],
    ['compcrewname', 'Carol Doyle', '54', ''],
    ['racerank', '1', '', '62'],
    ['rrestyp', '0', '53', '62'],
    ['rrestyp', '0', '54', '62'],
  ]));
  const file = buildSeriesFileFromSailwave(raw, DEFAULT_OPTS);

  it('splits <br>-separated crew into a list and keeps a single crew as one name', () => {
    const bySail = new Map(file.competitors.map((c) => [c.sailNumber, c]));
    expect(bySail.get('635')?.crewNames).toEqual(['Alice Byrne', 'Bob Malone']);
    expect(bySail.get('1024')?.crewNames).toEqual(['Carol Doyle']);
  });
});

describe('Sailwave published columns', () => {
  const raw = {
    globals: { serevent: 'WASZP Games' },
    competitors: {
      '1': { compsailno: '101', comphelmname: 'Alice', compnat: 'IRL', compfleet: 'WASZP', comprig: '8.2', comphelmemail: 'a@example.com' },
      '2': { compsailno: '102', comphelmname: 'Bob', compnat: 'GBR', compfleet: 'WASZP', comprig: '6.9' },
    },
    races: {},
    results: {},
    'scoring-systems': {},
    columns: {
      '1': '1|Nett|9|Yes|Yes|43||',
      '2': '1|Rank|1|Yes|Yes|40||',
      '3': '1|Nat|2|Yes|Yes|40|Country|',
      '4': '1|SailNo|3|Yes|Yes|35|Bib Number|',
      '5': '1|HelmName|4|Yes|Yes|136|Barreur<br>Helm|',
      '6': '1|Rig|5|Yes|Yes|40||',
      '7': '1|HelmEmail|6|Yes|Yes|40||',
      '8': '2||7|Yes|Yes|42||',
      '9': '1|Fleet|8|Yes|Yes|40||',
    },
  } as unknown as SailwaveRaw;

  it('reads the published columns in their published order, saying what isn’t carried', () => {
    const plan = planSailwaveColumns(raw);
    expect(plan.automatic).toBe(false);
    expect(plan.columns.map((c) => c.kind === 'races' ? 'races' : c.kind === 'custom' ? `custom:${c.label}` : `${c.kind}:${'key' in c ? c.key : ''}`)).toEqual([
      'field:rank', 'field:nationality', 'field:sailNumber', 'field:primary', 'custom:Rig', 'races', 'scoring:nett',
    ]);
    expect(plan.notCarried.map((n) => n.fieldName)).toEqual(['HelmEmail', 'Fleet']);
  });

  it('builds the series’ own columns and a custom field with each boat’s value', () => {
    const file = buildSeriesFileFromSailwave(raw, {
      name: 'WASZP Games',
      venue: '',
      primaryLabel: 'helm',
      fleetScoringOverrides: new Map(),
      includeScratchCompanions: true,
      includeResults: false,
      importColumns: true,
    });
    const [rig] = file.series.customFields ?? [];
    expect(rig.label).toBe('Rig');
    expect(file.series.resultsColumns).toEqual([
      { key: 'rank' },
      { key: 'nationality', title: 'Country' },
      { key: 'sailNumber', title: 'Bib Number' },
      { key: 'primary', title: 'Barreur\nHelm' },
      { key: `field:${rig.id}` },
      { key: 'total', hidden: true },
      { key: 'nett' },
    ]);
    expect(file.competitors.find((c) => c.sailNumber === '101')?.customFields).toEqual({ [rig.id]: '8.2' });
    // Never personal data.
    expect(JSON.stringify(file)).not.toContain('a@example.com');
  });

  it('gives automatic columns to a file that publishes what Sailwave’s template does', () => {
    const template = {
      ...raw,
      columns: Object.fromEntries(
        ['Class', 'Club', 'Fleet', 'HelmName', 'Nett', 'Rank', 'SailNo', 'Total'].map((f, i) => [String(i), `1|${f}|${i}|Yes|Yes|40||`]),
      ),
    } as unknown as SailwaveRaw;
    expect(planSailwaveColumns(template).automatic).toBe(true);
    const file = buildSeriesFileFromSailwave(template, {
      name: 'x', venue: '', primaryLabel: 'helm', fleetScoringOverrides: new Map(), includeScratchCompanions: false, includeResults: false, importColumns: true,
    });
    expect(file.series).not.toHaveProperty('resultsColumns');
  });
});
