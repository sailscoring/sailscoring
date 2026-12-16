/**
 * Parser for the spreadsheet Dublin Bay Sailing Club scored its 2024 Turkey
 * Shoot with (ADR-010), in place of YR3 (see `yr3-text.ts`). The club
 * printed each sheet from Excel to PDF; the archive repo commits each PDF
 * with its text layer extracted beside it (`pdftotext -layout`), and this
 * reads that text.
 *
 * Two printouts:
 *
 * - **A race sheet**, one per race: a header ("Race No: 7", "Race Date:
 *   15/12/2024", "H'cap : Mod.ECHO", "Start Time: 10:30:00", "Starters 54"),
 *   then a row per boat — sail number, boat, handicap, finish, elapsed and
 *   corrected times, points and rank. A boat that didn't finish has a code
 *   ("DNC", "DNF", "RET") in place of its finish time.
 * - **An overall sheet** ("OverAll Results"): a row per boat with its rank,
 *   sail number, boat, each race's points ("41", "DNC/63", "CAN/0") and its
 *   total.
 *
 * The extracted text doesn't keep the columns aligned from one page to the
 * next, so rows are read as tokens, anchored on the handicap, the times and
 * the count of race columns, never on character positions. A line in the
 * body that isn't a row fails the parse — a misread row would publish wrong
 * results.
 */

/** One boat's line on a race sheet, as printed. */
export interface DbscSpreadsheetRaceRow {
  sailNumber: string;
  boat: string;
  handicap: string;
  /** The finish time, or the code of a boat that didn't finish ("DNC"). */
  finish: string;
  elapsed: string;
  corrected: string;
  points: string;
  /** The rank; for a boat that didn't finish, its code or its points. */
  rank: string;
  /** The place, or null for a boat that didn't finish. */
  place: number | null;
}

export interface DbscSpreadsheetRace {
  /** The heading lines: ["Dublin Bay Sailing Club", "Turkey Shoot 2024"]. */
  title: string[];
  /** The header fields as printed: ["Race No: 7", "Race Date: 15/12/2024",
   *  "H'cap : Mod.ECHO", "Start Time: 10:30:00", "Starters 54"]. */
  header: string[];
  raceNumber: number;
  /** The race date as printed ("15/12/2024"). */
  printedDate: string;
  /** The column headings as printed ("Sail No", …, "Rank R7"). */
  columns: string[];
  rows: DbscSpreadsheetRaceRow[];
}

/** One boat's line on an overall sheet. */
export interface DbscSpreadsheetOverallRow {
  /** The rank as printed; tied boats print the same rank. */
  placeLabel: string;
  place: number;
  sailNumber: string;
  boat: string;
  /** Per race: the points ("41"), or a code and its points ("DNC/63"). */
  races: string[];
  total: string;
}

export interface DbscSpreadsheetOverall {
  title: string[];
  /** Each race column's heading as printed ("Race 1"). */
  raceLabels: string[];
  rows: DbscSpreadsheetOverallRow[];
}

const TIME = String.raw`\d{2}[:.]\d{2}[:.]\d{2}\.?`;
const CODE = String.raw`[A-Z]{2,4}`;

const COLUMNS = ['Sail No', 'Boat Name', 'Handicap', 'Finish', 'Elapsed', 'Corrected', 'Points'];

const RACE_ROW = new RegExp(
  String.raw`^(\S+)\s+(.+?)\s+(\d+(?:\.\d+)?)\s+(${TIME}|${CODE})\s+(${TIME})\s+(${TIME})` +
    String.raw`\s+(\d+)\s+(\d+|${CODE})$`,
);

/** The text's lines, page breaks dropped, trailing space trimmed. */
function linesOf(text: string): string[] {
  return text.replace(/\f/g, '\n').split(/\r?\n/).map((l) => l.trimEnd());
}

/** A header line split into its fields. The sheet separates fields with
 *  runs of spaces, and pads between a label and its value too ("Race No:
 *  7"), so the padding after a colon or "Starters" is closed up first. */
function fieldsOf(line: string): string[] {
  return line
    .trim()
    .replace(/\s+:\s+/g, ' : ')
    .replace(/(\S):\s+/g, '$1: ')
    .replace(/\bStarters\s+/, 'Starters ')
    .split(/\s{2,}/)
    .filter(Boolean);
}

export function parseDbscSpreadsheetRaceText(text: string): DbscSpreadsheetRace {
  const lines = linesOf(text);
  const columnsAt = lines.findIndex((l) => /^\s*Sail No\s+Boat Name\b/.test(l));
  if (columnsAt === -1) throw new Error('not a race sheet: no column headings');
  const columns = lines[columnsAt].trim().split(/\s{2,}/);
  if (
    columns.length !== COLUMNS.length + 1 ||
    COLUMNS.some((c, i) => columns[i] !== c) ||
    !/^Rank\b/.test(columns[COLUMNS.length])
  ) {
    throw new Error(`unexpected race sheet columns: ${columns.join(', ')}`);
  }

  const title: string[] = [];
  const header: string[] = [];
  for (const line of lines.slice(0, columnsAt)) {
    for (const field of fieldsOf(line)) {
      (field.includes(':') || /^Starters\b/.test(field) ? header : title).push(field);
    }
  }
  const raceNumber = /^Race No: (\d+)$/.exec(header.find((f) => f.startsWith('Race No:')) ?? '');
  const date = /^Race Date: (\d{2}\/\d{2}\/\d{4})$/.exec(
    header.find((f) => f.startsWith('Race Date:')) ?? '',
  );
  if (!raceNumber || !date) throw new Error('race sheet has no race number or date');

  const rows: DbscSpreadsheetRaceRow[] = [];
  for (const line of lines.slice(columnsAt + 1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m = RACE_ROW.exec(trimmed);
    if (!m) throw new Error(`unreadable race sheet row: "${trimmed}"`);
    const [, sailNumber, boat, handicap, finish, elapsed, corrected, points, rank] = m;
    // A boat that didn't finish has its code in the rank column, or — on
    // the first sheet of 2024 — its points.
    const finished = /^\d/.test(finish);
    if (finished && !/^\d+$/.test(rank)) {
      throw new Error(`race sheet row finished with no rank: "${trimmed}"`);
    }
    rows.push({
      sailNumber,
      boat,
      handicap,
      finish,
      elapsed,
      corrected,
      points,
      rank,
      place: finished ? Number(rank) : null,
    });
  }
  if (rows.length === 0) throw new Error('race sheet has no rows');
  return {
    title,
    header,
    raceNumber: Number(raceNumber[1]),
    printedDate: date[1],
    columns,
    rows,
  };
}

export function parseDbscSpreadsheetOverallText(text: string): DbscSpreadsheetOverall {
  const lines = linesOf(text);
  const columnsAt = lines.findIndex((l) => /^\s*Rank OverAll\s+Sail No\s+Boat Name\b/.test(l));
  if (columnsAt === -1) throw new Error('not an overall sheet: no column headings');
  const headings = lines[columnsAt];
  const raceLabels = headings.match(/\bRace \d+\b/g) ?? [];
  if (raceLabels.length === 0) throw new Error('overall sheet names no races');
  if (!/\bTotal Points\s*$/.test(headings)) {
    throw new Error('overall sheet has no Total Points column');
  }
  const title = lines.slice(0, columnsAt).flatMap((l) => (l.trim() ? [l.trim()] : []));

  const row = new RegExp(
    String.raw`^(\d+)\s+(\S+)\s+(.+?)` +
      String.raw`\s+(\d+|${CODE}/\d+|-)`.repeat(raceLabels.length) +
      String.raw`\s+(\d+)$`,
  );
  const rows: DbscSpreadsheetOverallRow[] = [];
  for (const line of lines.slice(columnsAt + 1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m = row.exec(trimmed);
    if (!m) throw new Error(`unreadable overall sheet row: "${trimmed}"`);
    rows.push({
      placeLabel: m[1],
      place: Number(m[1]),
      sailNumber: m[2],
      boat: m[3],
      races: raceLabels.map((_, i) => m[4 + i]),
      total: m[4 + raceLabels.length],
    });
  }
  if (rows.length === 0) throw new Error('overall sheet has no rows');
  return { title, raceLabels, rows };
}
