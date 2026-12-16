/**
 * DBSC's spreadsheet printouts → archive ingest document (ADR-010). The
 * season publishes a race sheet per race sailed and an overall sheet (see
 * `dbsc-spreadsheet-text.ts`). Each fleet page carries the overall sheet as
 * its standings table and every race sheet as a race table, verbatim.
 *
 * The overall sheet is required: the race sheets carry no cumulative
 * results to put standings together from. It also heads a column for each
 * race that was cancelled ("CAN/0"), which has no race sheet and so no date.
 *
 * Each competitor is a boat, keyed by its sail number within the series
 * (see `boatKeys`).
 */

import { boatKeys, type BoatRow } from './boat-keys';
import type {
  DbscSpreadsheetOverall,
  DbscSpreadsheetRace,
} from './dbsc-spreadsheet-text';
import { archiveSeriesDocSchema, type ArchiveSeriesDoc } from './format';
import type { HalsailDocInput } from './halsail-doc';
import { competitorIdFor, fleetIdFor } from './ids';
import type { AsPublishedRaceTable } from './types';

export interface DbscSpreadsheetFleetInput {
  name: string;
  subPath: string;
  /** The race sheets in race order, each with the race's date (YYYY-MM-DD),
   *  which must agree with the date the sheet prints. */
  races: Array<{ sheet: DbscSpreadsheetRace; date: string }>;
  overall: DbscSpreadsheetOverall;
}

export interface DbscSpreadsheetDocInput extends Omit<HalsailDocInput, 'fleets' | 'helmNames'> {
  fleets: DbscSpreadsheetFleetInput[];
}

/** "15/12/2024" for 2024-12-15 — how a race sheet prints its date. */
function printed(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
}

/** A column heading as a column key: "Sail No" → "sail-no". */
function keyOf(heading: string): string {
  return heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function buildDbscSpreadsheetArchiveDoc(input: DbscSpreadsheetDocInput): ArchiveSeriesDoc {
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
    const { overall } = fleet;

    // Which overall column each race sheet is: its race number, checked
    // against the overall sheet's headings and the race's given date.
    const sheetDates = new Map<string, string>();
    let previous = 0;
    fleet.races.forEach(({ sheet, date }, i) => {
      const label = `Race ${sheet.raceNumber}`;
      const at = `${where}, race sheet ${i + 1}`;
      if (sheet.printedDate !== printed(date)) {
        throw new Error(`${at}: the sheet is dated ${sheet.printedDate}, not ${date}`);
      }
      if (sheet.raceNumber <= previous) throw new Error(`${at}: ${label} is out of order`);
      if (!overall.raceLabels.includes(label)) {
        throw new Error(`${at}: the overall sheet has no column for ${label}`);
      }
      previous = sheet.raceNumber;
      sheetDates.set(label, date);
    });

    // The tables in the order their sail numbers are trusted: the overall
    // sheet, then the race sheets from the last back.
    const keys = boatKeys([overall.rows, ...fleet.races.map(({ sheet }) => sheet.rows).reverse()]);
    const competitor = (row: BoatRow): Pooled => {
      const key = keys.get(row);
      if (key === undefined) throw new Error(`${where}: no key for ${row.boat}`);
      let pooled = pool.get(key);
      if (!pooled) {
        pooled = {
          id: competitorIdFor(input.seriesId, key),
          fleetIds: [],
          sailNumber: row.sailNumber,
          name: row.boat,
          boatName: row.boat,
        };
        pool.set(key, pooled);
      }
      if (!pooled.fleetIds.includes(fleetId)) pooled.fleetIds.push(fleetId);
      return pooled;
    };

    const rows = overall.rows.map((row) => ({
      competitorId: competitor(row).id,
      rank: row.place,
      rankLabel: row.placeLabel,
      leadCells: [row.sailNumber, row.boat],
      raceCells: row.races.map((text) =>
        /^\d+$/.test(text) ? { text, rank: Number(text) } : { text },
      ),
      summaryCells: [row.total],
    }));

    const raceTables: AsPublishedRaceTable[] = fleet.races.map(({ sheet, date }) => ({
      label: `Race ${sheet.raceNumber}`,
      date,
      caption: sheet.header.join(' · '),
      columns: sheet.columns.map((heading) => ({ key: keyOf(heading), label: heading })),
      rows: sheet.rows.map((r) => ({
        competitorId: competitor(r).id,
        ...(r.place !== null ? { rank: r.place } : {}),
        cells: [
          r.sailNumber,
          r.boat,
          r.handicap,
          r.finish,
          r.elapsed,
          r.corrected,
          r.points,
          r.rank,
        ],
      })),
    }));

    return {
      id: fleetId,
      name: fleet.name,
      subPath: fleet.subPath,
      results: {
        leadColumns: [
          { key: 'sail-no', label: 'Sail No' },
          { key: 'boat-name', label: 'Boat Name' },
        ],
        raceHeaders: overall.raceLabels.map((label) => {
          const date = sheetDates.get(label);
          return { label, ...(date ? { date } : {}) };
        }),
        summaryColumns: [{ key: 'total', label: 'Total Points' }],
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
      source: 'dbsc-spreadsheet',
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
