/**
 * The YR3 capture parser and document builder (ADR-010): race sheets and
 * overall sheets as `pdftotext -layout` extracts them from the PDFs Dublin
 * Bay Sailing Club publishes. Fixtures are cut down from the real text, its
 * spacing kept — including the rows whose columns don't line up with the
 * rest of the page.
 */
import { describe, expect, test } from 'vitest';

import { buildYr3ArchiveDoc, type Yr3DocInput } from '@/lib/archive-kit/yr3-doc';
import { parseYr3OverallText, parseYr3RaceText } from '@/lib/archive-kit/yr3-text';

const RACE_1 = `                                           AIB DBSC TURKEY SHOOT 2026

Class    : Turkey Shoot                  Time of Start : 10:30:00   Date : 1 NOVEMBER 2026
Handicap : Mod.ECHO
                                                      Number of Races Sailed =   1
                                                      Discards applied       =   0
                                                                                                            Corre-  True
                                                                       ECHO          Time of   Elapsed       cted   Lapse    Points
Plc. ZFP Boat                 Sail No.                                 ECHO           Finish    Time         Time    on       This
                                                                                                                    Winner    Race
                                                                                 hh:mm:ss      hh:mm:ss   hh:mm:ss min/sec
 1      Venuesworld              3739                                   1.075    11:05:12       0:35:12    0:37:50            1.00
 2=     Mister Ollie             1799                                   0.920    11:12:42       0:42:42    0:39:17   1:35     2.50
 2=     George 3                  311                                   0.915    11:13:56       0:43:56    0:39:17   1:35     2.50
     9                         9   1.000   Retired                                  5.00
     Lady Rowena        34218   0.905   Did Not Compete                          6.00
\f
ROE & CO.
`;

const RACE_2 = `                                           AIB DBSC TURKEY SHOOT 2026

Class    : Turkey Shoot                  Time of Start : 10:30:00   Date : 8 NOVEMBER 2019
Handicap : Mod.Time on Time
                                                      Number of Races Sailed =   2
                                                      Discards applied       =   0                                                   Cumulative
                                                                                                            Corre-  True               Results
                                                                       Hcap          Time of   Elapsed       cted   Lapse    Points -----------
Plc. ZFP Boat                 Sail No.                                 Hcap           Finish    Time         Time    on       This   Nett   Place
                                                                                                                    Winner    Race   Points
                                                                                 hh:mm:ss      hh:mm:ss   hh:mm:ss min/sec          -----------
 1      George 3                  131                                   0.945    11:15:04       0:45:04    0:42:35            1.00     3.50     1
 2      Gladiator                1748                                   1.225    11:10:58       0:40:58    0:43:25   0:50     2.00    9.00    4
 3      Venuesworld              3739                                   1.075    11:17:37       0:47:37    0:51:11   8:36     3.00     4.00     2
     Mister Ollie        1799   0.920   On Course Side                           7.00    9.50   5
     9                         9   1.000   Did Not Start                            7.00    12.00   6
     Lady Rowena        34218   0.905   Did Not Compete                          8.00    14.00   7
`;

const OVERALL = `                                           AIB DBSC TURKEY SHOOT 2026
                                                        OVERALLS

Class : Turkey Shoot                    Handicap : Mod.ECHO

                                                                                                 Number of Races Sailed =   2
                                                                                                 Discards applied       =   0

                                                                PLC & PTS                             Cumulative Results
                                                                                                  -------------------------
--
                                                                                                  Place Gross Total    Nett
Boat                   Sail No.           01/11         08/11                Pts. Discards
Pts.
-------------------    ---------   --      ----------   ----------    ----------    ---------- -------------------------
--
George 3                131             2    2.50     1    1.00      1     3.50
Venuesworld.com           3739             1    1.00     3    3.00      2    4.00
Gladiator              1748   INL  8.00     2    2.00     3    10.00
Mister Ollie           1799    2    2.50   OCS 7.00     4=    9.50
9                         9   RAF  5.00   DNS  7.00     4=    9.50
`;

describe('YR3 race sheet', () => {
  test('reads the header, finishers, and boats with no time', () => {
    const race = parseYr3RaceText(RACE_1);
    expect(race.title).toBe('AIB DBSC TURKEY SHOOT 2026');
    expect(race.header).toEqual([
      'Class : Turkey Shoot',
      'Time of Start : 10:30:00',
      'Date : 1 NOVEMBER 2026',
      'Handicap : Mod.ECHO',
      'Number of Races Sailed = 1',
      'Discards applied = 0',
    ]);
    expect(race.printedDate).toBe('1 NOVEMBER 2026');
    expect(race.handicapLabel).toBe('ECHO');
    expect(race.cumulative).toBe(false);
    expect(race.rows.map((r) => [r.placeLabel, r.boat, r.sailNumber, r.status, r.points])).toEqual([
      ['1', 'Venuesworld', '3739', '', '1.00'],
      ['2=', 'Mister Ollie', '1799', '', '2.50'],
      ['2=', 'George 3', '311', '', '2.50'],
      // A boat named "9" is not a place.
      ['', '9', '9', 'Retired', '5.00'],
      ['', 'Lady Rowena', '34218', 'Did Not Compete', '6.00'],
    ]);
    expect(race.rows[0]).toMatchObject({
      place: 1,
      handicap: '1.075',
      finish: '11:05:12',
      elapsed: '0:35:12',
      corrected: '0:37:50',
      lapse: '',
    });
    expect(race.rows[1]).toMatchObject({ place: 2, lapse: '1:35' });
    expect(race.footer).toEqual(['ROE & CO.']);
  });

  test('reads the cumulative columns, however the rows are spaced', () => {
    const race = parseYr3RaceText(RACE_2);
    expect(race.handicapLabel).toBe('Hcap');
    expect(race.cumulative).toBe(true);
    expect(race.rows.map((r) => [r.boat, r.points, r.nett, r.seriesPlace])).toEqual([
      ['George 3', '1.00', '3.50', '1'],
      ['Gladiator', '2.00', '9.00', '4'],
      ['Venuesworld', '3.00', '4.00', '2'],
      ['Mister Ollie', '7.00', '9.50', '5'],
      ['9', '7.00', '12.00', '6'],
      ['Lady Rowena', '8.00', '14.00', '7'],
    ]);
  });

  test('fails on a line it cannot read before the last row', () => {
    const broken = RACE_1.replace(' 2=     George 3', 'Results subject to protest\n 2=     George 3');
    expect(() => parseYr3RaceText(broken)).toThrow(
      /unreadable YR3 race row: "Results subject to protest"/,
    );
  });

  test('fails on text that is not a race sheet', () => {
    expect(() => parseYr3RaceText('Rank OverAll  Sail No  Boat Name')).toThrow(
      /not a YR3 race sheet/,
    );
  });
});

describe('YR3 overall sheet', () => {
  test('reads each race result and the series place', () => {
    const overall = parseYr3OverallText(OVERALL);
    expect(overall.header).toEqual([
      'Class : Turkey Shoot',
      'Handicap : Mod.ECHO',
      'Number of Races Sailed = 2',
      'Discards applied = 0',
    ]);
    expect(overall.raceLabels).toEqual(['01/11', '08/11']);
    expect(overall.rows.map((r) => [r.boat, r.sailNumber, r.races, r.placeLabel, r.nett])).toEqual([
      ['George 3', '131', [{ result: '2', points: '2.50' }, { result: '1', points: '1.00' }], '1', '3.50'],
      ['Venuesworld.com', '3739', [{ result: '1', points: '1.00' }, { result: '3', points: '3.00' }], '2', '4.00'],
      ['Gladiator', '1748', [{ result: 'INL', points: '8.00' }, { result: '2', points: '2.00' }], '3', '10.00'],
      ['Mister Ollie', '1799', [{ result: '2', points: '2.50' }, { result: 'OCS', points: '7.00' }], '4=', '9.50'],
      ['9', '9', [{ result: 'RAF', points: '5.00' }, { result: 'DNS', points: '7.00' }], '4=', '9.50'],
    ]);
    expect(overall.rows[3].place).toBe(4);
  });
});

const BASE: Omit<Yr3DocInput, 'fleets'> = {
  seriesId: '5b0f5b2e-58c4-5b0e-9d5a-9b0c8f0e1a01',
  name: 'Turkey Shoot 2026',
  publishedSlug: '2026',
};

function sheets() {
  return [
    { sheet: parseYr3RaceText(RACE_1), date: '2026-11-01' },
    { sheet: parseYr3RaceText(RACE_2), date: '2026-11-08' },
  ];
}

describe('YR3 doc builder', () => {
  test('puts the standings together from the race sheets', () => {
    // Race 2's header says 2019, a stale year: only the day and month are
    // checked against the given date.
    const doc = buildYr3ArchiveDoc({
      ...BASE,
      fleets: [{ name: 'Turkey Shoot', subPath: 'turkey-shoot', races: sheets() }],
    });
    expect(doc.series.source).toBe('yr3');
    const results = doc.fleets[0].results;
    expect(results.caption).toBe('Number of Races Sailed = 2 · Discards applied = 0');
    expect(results.raceHeaders).toEqual([
      { label: '01/11', date: '2026-11-01' },
      { label: '08/11', date: '2026-11-08' },
    ]);
    expect(
      results.rows.map((r) => [r.rankLabel, ...r.leadCells, ...r.raceCells.map((c) => c.text), ...r.summaryCells]),
    ).toEqual([
      // George 3's sail number was corrected after race 1: the same boat.
      ['1', 'George 3', '131', '2.50', '1.00', '3.50'],
      ['2', 'Venuesworld', '3739', '1.00', '3.00', '4.00'],
      // A late entry: race 1's points count in the nett, but were never printed.
      ['4', 'Gladiator', '1748', 'INL', '2.00', '9.00'],
      ['5', 'Mister Ollie', '1799', '2.50', 'OCS 7.00', '9.50'],
      ['6', '9', '9', 'RAF 5.00', 'DNS 7.00', '12.00'],
      ['7', 'Lady Rowena', '34218', 'DNC 6.00', 'DNC 8.00', '14.00'],
    ]);
    expect(results.rows[0].raceCells.map((c) => c.rank)).toEqual([2, 1]);
    expect(doc.competitors).toHaveLength(6);
    expect(doc.competitors.find((c) => c.boatName === 'George 3')?.sailNumber).toBe('131');

    // The race sheets, verbatim, their competitors shared with the standings.
    const race1 = results.raceTables?.[0];
    expect(race1?.caption).toBe(
      'Class : Turkey Shoot · Time of Start : 10:30:00 · Date : 1 NOVEMBER 2026 · ' +
        'Handicap : Mod.ECHO · Number of Races Sailed = 1 · Discards applied = 0',
    );
    expect(race1?.columns.map((c) => c.label)).not.toContain('Nett Points');
    expect(race1?.rows[2]).toMatchObject({
      competitorId: results.rows[0].competitorId,
      rank: 2,
      cells: ['2=', 'George 3', '311', '0.915', '11:13:56', '0:43:56', '0:39:17', '1:35', '2.50'],
    });
    expect(race1?.rows[3].cells.slice(0, 5)).toEqual(['', '9', '9', '1.000', 'Retired']);
    const race2 = results.raceTables?.[1];
    expect(race2?.columns.map((c) => c.label).slice(-3)).toEqual(['Points This Race', 'Nett Points', 'Place']);
    expect(race2?.columns[3].label).toBe('Hcap');
  });

  test('a boat only an earlier sheet lists follows the standings, unplaced', () => {
    const [race1, race2] = sheets();
    race2.sheet.rows = race2.sheet.rows.filter((r) => r.boat !== 'Lady Rowena');
    const doc = buildYr3ArchiveDoc({
      ...BASE,
      fleets: [{ name: 'Turkey Shoot', subPath: 'turkey-shoot', races: [race1, race2] }],
    });
    const last = doc.fleets[0].results.rows.at(-1);
    expect(last).toMatchObject({ rank: null, rankLabel: '', summaryCells: [''] });
    expect(last?.raceCells.map((c) => c.text)).toEqual(['DNC 6.00', 'INL']);
  });

  test('takes the standings from the overall sheet where there is one', () => {
    const doc = buildYr3ArchiveDoc({
      ...BASE,
      fleets: [
        {
          name: 'Turkey Shoot',
          subPath: 'turkey-shoot',
          races: sheets(),
          overall: parseYr3OverallText(OVERALL),
        },
      ],
    });
    const results = doc.fleets[0].results;
    expect(results.caption).toBe(
      'Class : Turkey Shoot · Handicap : Mod.ECHO · Number of Races Sailed = 2 · Discards applied = 0',
    );
    expect(
      results.rows.map((r) => [r.rankLabel, r.leadCells[0], ...r.raceCells.map((c) => c.text), ...r.summaryCells]),
    ).toEqual([
      ['1', 'George 3', '2.50', '1.00', '3.50'],
      ['2', 'Venuesworld.com', '1.00', '3.00', '4.00'],
      ['3', 'Gladiator', 'INL 8.00', '2.00', '10.00'],
      ['4=', 'Mister Ollie', '2.50', 'OCS 7.00', '9.50'],
      ['4=', '9', 'RAF 5.00', 'DNS 7.00', '9.50'],
    ]);
    // "Venuesworld.com" on the overall sheet, "Venuesworld" on the race sheets.
    expect(doc.competitors).toHaveLength(6);
    expect(results.raceTables?.[0].rows[0].competitorId).toBe(results.rows[1].competitorId);
  });

  test('fails when a sheet is listed under the wrong date', () => {
    const [race1, race2] = sheets();
    expect(() =>
      buildYr3ArchiveDoc({
        ...BASE,
        fleets: [
          {
            name: 'Turkey Shoot',
            subPath: 'turkey-shoot',
            races: [
              { sheet: race2.sheet, date: race1.date },
              { sheet: race1.sheet, date: race2.date },
            ],
          },
        ],
      }),
    ).toThrow(/race 1: the sheet is dated "8 NOVEMBER 2019", not 2026-11-01/);
  });

  test("fails when the overall sheet's races are not the race sheets'", () => {
    const overall = parseYr3OverallText(OVERALL.replace('08/11', '15/11'));
    expect(() =>
      buildYr3ArchiveDoc({
        ...BASE,
        fleets: [{ name: 'Turkey Shoot', subPath: 'turkey-shoot', races: sheets(), overall }],
      }),
    ).toThrow(/the overall sheet's races are 01\/11, 15\/11/);
  });
});
