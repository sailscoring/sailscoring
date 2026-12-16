/**
 * YR3 printouts → archive ingest document (ADR-010). A YR3 series publishes a
 * race sheet per race, and sometimes an overall sheet at the end of the
 * season (see `yr3-text.ts`). Each fleet page carries a standings table and
 * every race sheet as a race table, verbatim.
 *
 * The standings table is the overall sheet where the club published one.
 * Where it didn't, it is put together from the race sheets, and every figure
 * in it is still one YR3 printed: each race's points from that race's sheet,
 * the nett points and place from the last sheet's cumulative columns. A race
 * a boat isn't listed in reads "INL" with no points — YR3's own code for it,
 * whose points the race sheets never print — and the race sheets' worded
 * results are abbreviated the way YR3's overall sheet abbreviates them.
 *
 * YR3 names boats, not people: each competitor is a boat, keyed by its sail
 * number within the series (see `boatKeys`).
 */

import { archiveSeriesDocSchema, type ArchiveSeriesDoc } from './format';
import type { HalsailDocInput } from './halsail-doc';
import { competitorIdFor, fleetIdFor } from './ids';
import type { AsPublishedRaceTable } from './types';
import type { Yr3Overall, Yr3Race, Yr3RaceRow } from './yr3-text';

/** A race sheet's worded results as YR3's overall sheet abbreviates them. */
const CODES: Record<string, string> = {
  'Did Not Compete': 'DNC',
  'Did Not Finish': 'DNF',
  'Did Not Start': 'DNS',
  Disqualified: 'DSQ',
  'On Course Side': 'OCS',
  Retired: 'RAF',
};

const MONTHS = [
  'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
];

export interface Yr3FleetInput {
  name: string;
  subPath: string;
  /** The race sheets in race order, each with the race's date (YYYY-MM-DD).
   *  The date is given, not read: YR3 headers can carry a stale year. */
  races: Array<{ sheet: Yr3Race; date: string }>;
  /** The season's overall sheet, where the club published one. */
  overall?: Yr3Overall;
}

export interface Yr3DocInput extends Omit<HalsailDocInput, 'fleets' | 'helmNames'> {
  fleets: Yr3FleetInput[];
}

const normName = (boat: string) => boat.toLowerCase().replace(/[^a-z0-9]+/g, '');

interface BoatRow {
  sailNumber: string;
  boat: string;
}

/**
 * Each row's competitor key, the tables read in the order their sail numbers
 * are trusted. A boat is keyed by its sail number. A sail number can be
 * corrected during a season — YR3 carries the boat's points across — so a
 * number not seen before, on a boat whose name is, is that boat, provided
 * its other number isn't in the same table. A name spelled differently
 * under the same number is the same boat, unless one table lists both: two
 * boats under one number are told apart by name.
 */
function boatKeys(tables: BoatRow[][]): Map<BoatRow, string> {
  const keys = new Map<BoatRow, string>();
  const bySail = new Map<string, Map<string, string>>();
  const byName = new Map<string, Array<{ key: string; sailNumber: string }>>();
  for (const table of tables) {
    const sails = new Set(table.map((r) => r.sailNumber));
    const taken = new Set<string>();
    for (const row of table) {
      const name = normName(row.boat);
      const known = bySail.get(row.sailNumber);
      let key = known?.get(name);
      // The same number under another name in another table: the name was
      // spelled differently, not a different boat.
      if (key === undefined && known && known.size === 1) {
        const [only] = known.values();
        if (!taken.has(only)) key = only;
      }
      if (key === undefined && !known) {
        const named = byName.get(name) ?? [];
        if (named.length === 1 && !sails.has(named[0].sailNumber)) key = named[0].key;
      }
      if (key === undefined) {
        key = known ? `${row.sailNumber}/${name}` : row.sailNumber;
        byName.set(name, [...(byName.get(name) ?? []), { key, sailNumber: row.sailNumber }]);
      }
      bySail.set(row.sailNumber, (known ?? new Map<string, string>()).set(name, key));
      keys.set(row, key);
      taken.add(key);
    }
  }
  return keys;
}

/** "02/11" for 2025-11-02 — how YR3's overall sheet heads a race column. */
function dayMonth(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

/** Fail when a sheet's printed day and month disagree with the race's date:
 *  the sheets are listed in the wrong order, or under the wrong date. The
 *  printed year is not checked — YR3 headers can carry a stale one. */
function checkPrintedDate(sheet: Yr3Race, date: string, where: string): void {
  if (!sheet.printedDate) return;
  const m = /^(\d{1,2})\s+([A-Z]+)/.exec(sheet.printedDate.toUpperCase());
  const month = m ? MONTHS.indexOf(m[2]) + 1 : 0;
  if (!m || Number(m[1]) !== Number(date.slice(8, 10)) || month !== Number(date.slice(5, 7))) {
    throw new Error(`${where}: the sheet is dated "${sheet.printedDate}", not ${date}`);
  }
}

function raceCellText(row: Yr3RaceRow): string {
  return row.status ? `${CODES[row.status] ?? row.status} ${row.points}` : row.points;
}

export function buildYr3ArchiveDoc(input: Yr3DocInput): ArchiveSeriesDoc {
  interface Pooled {
    id: string;
    fleetIds: string[];
    sailNumber: string;
    name: string;
    boatName: string;
  }
  const pool = new Map<string, Pooled>();

  const fleets = input.fleets.map((fleet) => {
    const where = `${input.name} / ${fleet.name}`;
    if (fleet.races.length === 0) throw new Error(`${where}: no race sheets`);
    const fleetId = fleetIdFor(input.seriesId, fleet.name);
    fleet.races.forEach(({ sheet, date }, i) =>
      checkPrintedDate(sheet, date, `${where}, race ${i + 1}`),
    );
    if (fleet.overall) {
      const expected = fleet.races.map(({ date }) => dayMonth(date));
      if (expected.join(' ') !== fleet.overall.raceLabels.join(' ')) {
        throw new Error(
          `${where}: the overall sheet's races are ${fleet.overall.raceLabels.join(', ')},` +
            ` the race sheets' ${expected.join(', ')}`,
        );
      }
    }

    // The tables in the order their sail numbers are trusted: the overall
    // sheet, then the race sheets from the last back.
    const keys = boatKeys([
      ...(fleet.overall ? [fleet.overall.rows] : []),
      ...fleet.races.map(({ sheet }) => sheet.rows).reverse(),
    ]);
    const keyOf = (row: BoatRow): string => {
      const key = keys.get(row);
      if (key === undefined) throw new Error(`${where}: no key for ${row.boat}`);
      return key;
    };
    const competitor = (row: BoatRow): Pooled => {
      const { sailNumber, boat } = row;
      const key = keyOf(row);
      let pooled = pool.get(key);
      if (!pooled) {
        pooled = {
          id: competitorIdFor(input.seriesId, key),
          fleetIds: [],
          sailNumber,
          name: boat,
          boatName: boat,
        };
        pool.set(key, pooled);
      }
      if (!pooled.fleetIds.includes(fleetId)) pooled.fleetIds.push(fleetId);
      return pooled;
    };

    const raceHeaders = fleet.races.map(({ date }, i) => ({
      label: fleet.overall ? fleet.overall.raceLabels[i] : dayMonth(date),
      date,
    }));
    const summaryColumns = [{ key: 'nett', label: 'Nett Points' }];
    const leadColumns = [
      { key: 'boat', label: 'Boat' },
      { key: 'sail-no', label: 'Sail No.' },
    ];

    let rows;
    let caption: string[];
    if (fleet.overall) {
      caption = fleet.overall.header;
      rows = fleet.overall.rows.map((row) => ({
        competitorId: competitor(row).id,
        rank: row.place,
        rankLabel: row.placeLabel,
        leadCells: [row.boat, row.sailNumber],
        raceCells: row.races.map(({ result, points }) =>
          /^\d+$/.test(result)
            ? { text: points, rank: Number(result) }
            : { text: `${result} ${points}` },
        ),
        summaryCells: [row.nett],
      }));
    } else {
      // The last sheet lists every entry, and its cumulative columns are the
      // standings (a one-race series has only that race's places). A boat
      // that only an earlier sheet lists has no place in them, and follows.
      const last = fleet.races[fleet.races.length - 1].sheet;
      const sheets = fleet.races.map(({ sheet }) =>
        new Map(sheet.rows.map((r) => [keyOf(r), r])),
      );
      const placeLabel = (r: Yr3RaceRow) => (last.cumulative ? r.seriesPlace : r.placeLabel);
      const placeOf = (r: Yr3RaceRow) => {
        const label = placeLabel(r);
        return label ? Number(label.replace('=', '')) : null;
      };
      const standing = [...last.rows].sort(
        (a, b) => (placeOf(a) ?? Infinity) - (placeOf(b) ?? Infinity),
      );
      const earlierOnly = new Map<string, Yr3RaceRow>();
      for (const { sheet } of fleet.races) {
        for (const r of sheet.rows) {
          const key = keyOf(r);
          if (!sheets[sheets.length - 1].has(key) && !earlierOnly.has(key)) {
            earlierOnly.set(key, r);
          }
        }
      }
      const raceCells = (key: string) =>
        sheets.map((races) => {
          const raced = races.get(key);
          if (!raced) return { text: 'INL' };
          return raced.place !== null
            ? { text: raced.points, rank: raced.place }
            : { text: raceCellText(raced) };
        });
      caption = last.header.filter((f) => /^(Number of Races Sailed|Discards applied) =/.test(f));
      rows = [
        ...standing.map((r) => ({
          competitorId: competitor(r).id,
          rank: placeOf(r),
          rankLabel: placeLabel(r),
          leadCells: [r.boat, r.sailNumber],
          raceCells: raceCells(keyOf(r)),
          summaryCells: [last.cumulative ? r.nett : r.points],
        })),
        ...[...earlierOnly].map(([key, r]) => ({
          competitorId: competitor(r).id,
          rank: null,
          rankLabel: '',
          leadCells: [r.boat, r.sailNumber],
          raceCells: raceCells(key),
          summaryCells: [''],
        })),
      ];
    }

    const raceTables: AsPublishedRaceTable[] = fleet.races.map(({ sheet, date }, i) => {
      const columns = [
        { key: 'plc', label: 'Plc.' },
        { key: 'boat', label: 'Boat' },
        { key: 'sail-no', label: 'Sail No.' },
        { key: 'hcap', label: sheet.handicapLabel },
        { key: 'finish', label: 'Time of Finish' },
        { key: 'elapsed', label: 'Elapsed Time' },
        { key: 'corrected', label: 'Corrected Time' },
        { key: 'lapse', label: 'True Lapse on Winner' },
        { key: 'points', label: 'Points This Race' },
        ...(sheet.cumulative
          ? [
              { key: 'nett', label: 'Nett Points' },
              { key: 'series-place', label: 'Place' },
            ]
          : []),
      ];
      return {
        label: `Race ${i + 1}`,
        date,
        ...(sheet.header.length > 0 ? { caption: sheet.header.join(' · ') } : {}),
        columns,
        rows: sheet.rows.map((r) => ({
          competitorId: competitor(r).id,
          ...(r.place !== null ? { rank: r.place } : {}),
          cells: [
            r.placeLabel,
            r.boat,
            r.sailNumber,
            r.handicap,
            r.status || r.finish,
            r.elapsed,
            r.corrected,
            r.lapse,
            r.points,
            ...(sheet.cumulative ? [r.nett, r.seriesPlace] : []),
          ],
        })),
      };
    });

    return {
      id: fleetId,
      name: fleet.name,
      subPath: fleet.subPath,
      results: {
        ...(caption.length > 0 ? { caption: caption.join(' · ') } : {}),
        leadColumns,
        raceHeaders,
        summaryColumns,
        rows,
        raceTables,
      },
    };
  });

  const doc: ArchiveSeriesDoc = {
    formatVersion: 1,
    series: {
      id: input.seriesId,
      name: input.name,
      ...(input.venue ? { venue: input.venue } : {}),
      ...(input.startDate ? { startDate: input.startDate } : {}),
      ...(input.endDate ? { endDate: input.endDate } : {}),
      ...(input.eventUrl ? { eventUrl: input.eventUrl } : {}),
      ...(input.venueUrl ? { venueUrl: input.venueUrl } : {}),
      ...(input.venueLogoUrl ? { venueLogoUrl: input.venueLogoUrl } : {}),
      ...(input.eventLogoUrl ? { eventLogoUrl: input.eventLogoUrl } : {}),
      ...(input.sponsors?.length ? { sponsors: input.sponsors } : {}),
      source: 'yr3',
      ...(input.category ? { category: input.category } : {}),
      publishedSlug: input.publishedSlug,
      ...(input.season ? { season: input.season } : {}),
      ...(input.folders?.length ? { folders: input.folders } : {}),
      ...(input.seriesNote ? { seriesNote: input.seriesNote } : {}),
      ...(input.pageNotes?.length ? { pageNotes: input.pageNotes } : {}),
    },
    fleets,
    competitors: [...pool.values()],
  };
  return archiveSeriesDocSchema.parse(doc);
}
