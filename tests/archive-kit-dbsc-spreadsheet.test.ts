/**
 * The parser and document builder for the spreadsheet DBSC scored its 2024
 * Turkey Shoot with (ADR-010): race sheets and the overall sheet as
 * `pdftotext -layout` extracts them from the PDFs the club published.
 * Fixtures are cut down from the real text, its spacing kept — including the
 * page whose columns are spaced differently from the page before.
 */
import { describe, expect, test } from 'vitest';

import {
  buildDbscSpreadsheetArchiveDoc,
  type DbscSpreadsheetDocInput,
} from '@/lib/archive-kit/dbsc-spreadsheet-doc';
import {
  parseDbscSpreadsheetOverallText,
  parseDbscSpreadsheetRaceText,
} from '@/lib/archive-kit/dbsc-spreadsheet-text';

const RACE_1 = `
                                       Dublin Bay Sailing Club           Race No:    1
                                       Turkey Shoot 2024                 Race Date: 03/11/2024
                                       H'cap : Mod.ECHO                  Start Time: 10:30:00

Sail No   Boat Name         Handicap   Finish     Elapsed    Corrected   Points     Rank
3739      Venuesworld Com   0.945      11:36:26   01:06:26   01:02:47    1          1
5         George 5          1          11:42:10   01:12:10   01:12:10    2          2
\f852     Ragabash              0.920   DNF        00:00:00   00:00:00   5   5
995    Joyride         0.950   DNC   00.00.00.   00.00.00   5   5
`;

const RACE_3 = `
                                        Dublin Bay Sailing Club           Race No:    3
                                        Turkey Shoot 2024                 Race Date: 17/11/2024
                                        H'cap : Mod.ECHO                  Start Time: 10:30:00
                                                                          Starters    3

Sail No   Boat Name          Handicap   Finish     Elapsed    Corrected   Points     Rank R3
2474      Camira             0.905      11:41:53   01:11:53   01:05:03    1          1
3739      Venuesworld Com    0.945      11:42:10   01:12:10   01:08:12    2          2
995    Joyride         0.950   DNC   00:00:00   00:00:00   4   DNC
5      George 5        1.000   DNC   00:00:00   00:00:00   4   DNC
852    Ragabash        0.920   RET   00:00:00   00:00:00   4   RET
852    Ragabash        0.920   RET   00:00:00   00:00:00   4   RET
\f
`;

const OVERALL = `                                              Dublin Bay Sailing Club
                                              Turkey Shoot 2024
                                              OverAll Results

Rank OverAll Sail No    Boat Name             Race 1   Race 2   Race 3    Total Points
          1        3739 Venuesworld Com       1        CAN/0    2         3
          2        2474 Camira                DNC/5    CAN/0    1         6
          2           5 George 5              2        CAN/0    DNC/4     6
\f4     852 Ragabash          DNF/5    CAN/0   RET/4     9
4     995 Joyride           DNC/5    CAN/0   DNC/4     9
\f
`;

const BASE: Omit<DbscSpreadsheetDocInput, 'fleets'> = {
  seriesId: '4c0e3a52-8a8f-5b8e-9d55-2f4f1d6b2a10',
  name: 'Turkey Shoot 2024',
  publishedSlug: '2024',
};

function fleet() {
  return {
    name: 'Turkey Shoot',
    subPath: 'turkey-shoot',
    races: [
      { sheet: parseDbscSpreadsheetRaceText(RACE_1), date: '2024-11-03' },
      { sheet: parseDbscSpreadsheetRaceText(RACE_3), date: '2024-11-17' },
    ],
    overall: parseDbscSpreadsheetOverallText(OVERALL),
  };
}

describe('DBSC spreadsheet race sheet', () => {
  test('reads the header, finishers, and boats with no time', () => {
    const race = parseDbscSpreadsheetRaceText(RACE_1);
    expect(race.title).toEqual(['Dublin Bay Sailing Club', 'Turkey Shoot 2024']);
    expect(race.header).toEqual([
      'Race No: 1',
      'Race Date: 03/11/2024',
      "H'cap : Mod.ECHO",
      'Start Time: 10:30:00',
    ]);
    expect(race.raceNumber).toBe(1);
    expect(race.printedDate).toBe('03/11/2024');
    expect(race.columns.at(-1)).toBe('Rank');
    expect(race.rows.map((r) => [r.boat, r.handicap, r.finish, r.elapsed, r.rank, r.place])).toEqual([
      ['Venuesworld Com', '0.945', '11:36:26', '01:06:26', '1', 1],
      // A boat name ending in a number, and a handicap printed as "1".
      ['George 5', '1', '11:42:10', '01:12:10', '2', 2],
      // The first sheet prints a non-finisher's points in the rank column.
      ['Ragabash', '0.920', 'DNF', '00:00:00', '5', null],
      ['Joyride', '0.950', 'DNC', '00.00.00.', '5', null],
    ]);
  });

  test('reads the starters and a code in the rank column', () => {
    const race = parseDbscSpreadsheetRaceText(RACE_3);
    expect(race.header.at(-1)).toBe('Starters 3');
    expect(race.columns.at(-1)).toBe('Rank R3');
    expect(race.rows[2]).toMatchObject({ boat: 'Joyride', finish: 'DNC', rank: 'DNC', place: null });
  });

  test('fails on a line it cannot read', () => {
    expect(() =>
      parseDbscSpreadsheetRaceText(RACE_1.replace('11:42:10   01:12:10', '11:42   01:12:10')),
    ).toThrow(/unreadable race sheet row: "5 +George 5/);
  });

  test('fails on a finisher with no rank', () => {
    expect(() =>
      parseDbscSpreadsheetRaceText(RACE_1.replace('01:02:47    1          1', '01:02:47    1          DNF')),
    ).toThrow(/finished with no rank/);
  });

  test('fails on text that is not a race sheet', () => {
    expect(() => parseDbscSpreadsheetRaceText(OVERALL)).toThrow(/not a race sheet/);
  });
});

describe('DBSC spreadsheet overall sheet', () => {
  test('reads each race column, however the rows are spaced', () => {
    const overall = parseDbscSpreadsheetOverallText(OVERALL);
    expect(overall.title).toEqual(['Dublin Bay Sailing Club', 'Turkey Shoot 2024', 'OverAll Results']);
    expect(overall.raceLabels).toEqual(['Race 1', 'Race 2', 'Race 3']);
    expect(overall.rows.map((r) => [r.placeLabel, r.sailNumber, r.boat, ...r.races, r.total])).toEqual([
      ['1', '3739', 'Venuesworld Com', '1', 'CAN/0', '2', '3'],
      ['2', '2474', 'Camira', 'DNC/5', 'CAN/0', '1', '6'],
      ['2', '5', 'George 5', '2', 'CAN/0', 'DNC/4', '6'],
      ['4', '852', 'Ragabash', 'DNF/5', 'CAN/0', 'RET/4', '9'],
      ['4', '995', 'Joyride', 'DNC/5', 'CAN/0', 'DNC/4', '9'],
    ]);
  });

  test('fails on a row with the wrong number of races', () => {
    expect(() =>
      parseDbscSpreadsheetOverallText(OVERALL.replace('CAN/0    1         6', '1         6')),
    ).toThrow(/unreadable overall sheet row: "2 +2474 Camira/);
  });
});

describe('DBSC spreadsheet doc builder', () => {
  test('takes the standings from the overall sheet, and each race sheet verbatim', () => {
    const doc = buildDbscSpreadsheetArchiveDoc({ ...BASE, fleets: [fleet()] });
    expect(doc.series.source).toBe('dbsc-spreadsheet');
    const results = doc.fleets[0].results;
    // Race 2 was cancelled: it has a column, but no sheet and so no date.
    expect(results.raceHeaders).toEqual([
      { label: 'Race 1', date: '2024-11-03' },
      { label: 'Race 2' },
      { label: 'Race 3', date: '2024-11-17' },
    ]);
    expect(results.leadColumns.map((c) => c.label)).toEqual(['Sail No', 'Boat Name']);
    expect(results.summaryColumns.map((c) => c.label)).toEqual(['Total Points']);
    expect(results.rows[1]).toMatchObject({
      rank: 2,
      rankLabel: '2',
      leadCells: ['2474', 'Camira'],
      raceCells: [{ text: 'DNC/5' }, { text: 'CAN/0' }, { text: '1', rank: 1 }],
      summaryCells: ['6'],
    });

    const [race1, race3] = results.raceTables ?? [];
    expect(race1.label).toBe('Race 1');
    expect(race1.caption).toBe(
      "Race No: 1 · Race Date: 03/11/2024 · H'cap : Mod.ECHO · Start Time: 10:30:00",
    );
    expect(race1.columns.map((c) => c.key)).toEqual([
      'sail-no', 'boat-name', 'handicap', 'finish', 'elapsed', 'corrected', 'points', 'rank',
    ]);
    expect(race1.rows[0]).toMatchObject({
      competitorId: results.rows[0].competitorId,
      rank: 1,
      cells: ['3739', 'Venuesworld Com', '0.945', '11:36:26', '01:06:26', '01:02:47', '1', '1'],
    });
    expect(race1.rows[2].rank).toBeUndefined();
    expect(race3.label).toBe('Race 3');
    expect(race3.columns.at(-1)).toEqual({ key: 'rank-r3', label: 'Rank R3' });
    // A row printed twice is kept twice, and is the same boat both times.
    expect(race3.rows).toHaveLength(6);
    expect(race3.rows[4].competitorId).toBe(race3.rows[5].competitorId);
    expect(race3.rows[4].competitorId).toBe(results.rows[3].competitorId);
    expect(doc.competitors).toHaveLength(5);
  });

  test('fails when a sheet is listed under the wrong date', () => {
    const f = fleet();
    f.races[1].date = '2024-11-10';
    expect(() => buildDbscSpreadsheetArchiveDoc({ ...BASE, fleets: [f] })).toThrow(
      /race sheet 2: the sheet is dated 17\/11\/2024, not 2024-11-10/,
    );
  });

  test('fails when the race sheets are out of order', () => {
    const f = fleet();
    f.races.reverse();
    f.races[0].date = '2024-11-17';
    f.races[1].date = '2024-11-03';
    expect(() => buildDbscSpreadsheetArchiveDoc({ ...BASE, fleets: [f] })).toThrow(
      /race sheet 2: Race 1 is out of order/,
    );
  });

  test('fails when the overall sheet has no column for a race', () => {
    const f = fleet();
    f.overall.raceLabels = ['Race 1', 'Race 2', 'Race 4'];
    expect(() => buildDbscSpreadsheetArchiveDoc({ ...BASE, fleets: [f] })).toThrow(
      /the overall sheet has no column for Race 3/,
    );
  });
});
