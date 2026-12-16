/**
 * Parser for YR3 results (ADR-010) — the DOS scoring program Dublin Bay
 * Sailing Club uses for its Turkey Shoot winter series. YR3 prints plain
 * fixed-width text; the club pastes it into a document and publishes a PDF.
 * The archive repo commits each PDF with its text layer extracted beside it
 * (`pdftotext -layout`), and this reads that text.
 *
 * Two printouts:
 *
 * - **A race sheet**, one per race: a header ("Class : Turkey Shoot  Time of
 *   Start : 10:30:00  Date : 6 DECEMBER 2026", "Handicap : Mod.ECHO"), then a
 *   row per boat — place, boat, sail number, handicap, finish, elapsed and
 *   corrected times, time behind the winner, points — and, from the second
 *   race on, the cumulative nett points and place. A boat that didn't finish
 *   reads "Did Not Finish", "Retired", "Did Not Compete", … in place of its
 *   times.
 * - **An overall sheet** ("OVERALLS"), printed at the end of a season: a row
 *   per boat with each race's place (or code) and points, then the series
 *   place and nett points.
 *
 * The extracted text doesn't keep YR3's columns aligned — a page's rows can
 * be spaced differently from the page before — so rows are read as tokens,
 * anchored on the handicap (`0.985`) and the times, never on character
 * positions. A line in the body that isn't a row fails the parse — a
 * misread row would publish wrong results — unless it comes after the last
 * row, where it is a footer (the 2023 sheets end with their sponsor).
 */

/** One boat's line on a race sheet, as printed. */
export interface Yr3RaceRow {
  /** The place, or null for a boat that didn't finish. */
  place: number | null;
  /** The place as printed: "20=" for a tie, "" for a boat with no place. */
  placeLabel: string;
  boat: string;
  sailNumber: string;
  handicap: string;
  finish: string;
  elapsed: string;
  corrected: string;
  /** Time behind the winner ("3:12"); empty for the winner. */
  lapse: string;
  /** Why the boat has no time: "Did Not Finish", "Retired", …; "" when it
   *  finished. */
  status: string;
  points: string;
  /** Cumulative nett points and place, on a sheet that prints them. */
  nett: string;
  seriesPlace: string;
}

export interface Yr3Race {
  /** The sheet's heading, e.g. "AIB DBSC TURKEY SHOOT 2026". */
  title: string;
  /** The header fields as printed, e.g. ["Class : Turkey Shoot", "Time of
   *  Start : 10:30:00", "Date : 6 DECEMBER 2026", "Handicap : Mod.ECHO",
   *  "Number of Races Sailed = 2", "Discards applied = 0"]. */
  header: string[];
  /** The date the header prints, as printed ("6 DECEMBER 2026"). */
  printedDate: string | null;
  /** The handicap column's heading: "ECHO" or "Hcap". */
  handicapLabel: string;
  /** Whether the sheet prints the cumulative nett points and place. */
  cumulative: boolean;
  rows: Yr3RaceRow[];
  /** Lines printed after the last row, such as a sponsor's name. */
  footer: string[];
}

/** One boat's line on an overall sheet. */
export interface Yr3OverallRow {
  boat: string;
  sailNumber: string;
  /** Per race: the place, or a code ("RAF", "DNC", "INL"), and the points. */
  races: Array<{ result: string; points: string }>;
  /** The series place as printed ("69=" for a tie). */
  placeLabel: string;
  place: number;
  nett: string;
}

export interface Yr3Overall {
  title: string;
  header: string[];
  /** Each race column's heading as printed ("02/11"). */
  raceLabels: string[];
  rows: Yr3OverallRow[];
}

const TIME = String.raw`\d{1,2}:\d{2}:\d{2}`;
const POINTS = String.raw`\d+\.\d{2}`;

/** The text's lines, page breaks dropped, trailing space trimmed. */
function linesOf(text: string): string[] {
  return text.replace(/\f/g, '\n').split(/\r?\n/).map((l) => l.trimEnd());
}

/** A header line split into its fields: YR3 separates them with runs of
 *  spaces, and a field's own words with one. */
function fieldsOf(line: string): string[] {
  return line
    .trim()
    .replace(/\s+:\s+/g, ' : ')
    .split(/\s{2,}/)
    .filter(Boolean);
}

/** The races sailed and discards applied, as header fields: "Number of
 *  Races Sailed = 2". YR3 prints them right of the other headings. */
function countsOf(headerLines: string[]): string[] {
  const text = headerLines.join('\n');
  return [/Number of Races Sailed\s*=\s*(\d+)/, /Discards applied\s*=\s*(\d+)/].flatMap(
    (re) => {
      const m = re.exec(text);
      return m ? [`${m[0].replace(/\s*=\s*/, ' = ')}`] : [];
    },
  );
}

const ROW = new RegExp(
  // place (optionally tied), boat, sail number, handicap, then the rest
  String.raw`^(?:(\d+)(=?)\s+)?(.+?)\s+(\S+)\s+(\d+\.\d{3})\s+(.*)$`,
);
/** A row with no place: a boat that didn't finish. Its name can be a bare
 *  number — a boat called "9" — which ROW would take for a place. */
const UNPLACED_ROW = /^(.+?)\s+(\S+)\s+(\d+\.\d{3})\s+(.*)$/;
const FINISHED = new RegExp(
  String.raw`^(${TIME})\s+(${TIME})\s+(${TIME})\s+(?:(\d+:\d{2}(?::\d{2})?)\s+)?(${POINTS})` +
    String.raw`(?:\s+(${POINTS})\s+(\d+=?))?$`,
);
const STATUS = new RegExp(
  String.raw`^([A-Za-z][A-Za-z ]*?)\s+(${POINTS})(?:\s+(${POINTS})\s+(\d+=?))?$`,
);

export function parseYr3RaceText(text: string): Yr3Race {
  const lines = linesOf(text);
  const title = lines.find((l) => l.trim())?.trim() ?? '';
  // The column headings end with the line of time formats.
  const bodyStart = lines.findIndex((l) => l.includes('hh:mm:ss'));
  if (bodyStart === -1) throw new Error('not a YR3 race sheet: no column headings');
  const headerLines = lines.slice(0, bodyStart);

  const header: string[] = [];
  for (const line of headerLines) {
    const trimmed = line.trim();
    if (/^(Class|Handicap)\s*:/.test(trimmed)) header.push(...fieldsOf(trimmed));
  }
  header.push(...countsOf(headerLines));
  const dateField = header.find((f) => /^Date\s*:/.test(f));
  const printedDate = dateField ? dateField.replace(/^Date\s*:\s*/, '') : null;
  const headings = headerLines.slice(
    headerLines.findIndex((l) => /^\s*Handicap\s*:/.test(l)) + 1,
  );
  const handicapLabel = headings.some((l) => /\bECHO\b/.test(l)) ? 'ECHO' : 'Hcap';
  const cumulative = headings.some((l) => /Cumulative/.test(l));

  const rows: Yr3RaceRow[] = [];
  const unread: string[] = [];
  for (const line of lines.slice(bodyStart + 1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const row = readRaceRow(trimmed);
    if (!row) {
      unread.push(trimmed);
      continue;
    }
    if (unread.length > 0) throw new Error(`unreadable YR3 race row: "${unread[0]}"`);
    rows.push(row);
  }
  if (rows.length === 0) throw new Error('YR3 race sheet has no rows');
  if (cumulative && rows.some((r) => !r.nett)) {
    throw new Error('YR3 race sheet prints cumulative results for only some rows');
  }
  return { title, header, printedDate, handicapLabel, cumulative, rows, footer: unread };
}

/** One race-sheet line as a row, or null when it isn't one. */
function readRaceRow(line: string): Yr3RaceRow | null {
  const m = ROW.exec(line);
  if (!m) return null;
  const [, place, tie, boat, sailNumber, handicap, rest] = m;
  const finished = FINISHED.exec(rest);
  if (finished) {
    const [, finish, elapsed, corrected, lapse, points, nett, seriesPlace] = finished;
    return {
      place: place ? Number(place) : null,
      placeLabel: place ? `${place}${tie}` : '',
      boat,
      sailNumber,
      handicap,
      finish,
      elapsed,
      corrected,
      lapse: lapse ?? '',
      status: '',
      points,
      nett: nett ?? '',
      seriesPlace: seriesPlace ?? '',
    };
  }
  const unplaced = UNPLACED_ROW.exec(line);
  const status = unplaced && STATUS.exec(unplaced[4]);
  if (!unplaced || !status) return null;
  const [, words, points, nett, seriesPlace] = status;
  return {
    place: null,
    placeLabel: '',
    boat: unplaced[1],
    sailNumber: unplaced[2],
    handicap: unplaced[3],
    finish: '',
    elapsed: '',
    corrected: '',
    lapse: '',
    status: words,
    points,
    nett: nett ?? '',
    seriesPlace: seriesPlace ?? '',
  };
}


export function parseYr3OverallText(text: string): Yr3Overall {
  const lines = linesOf(text);
  const title = lines.find((l) => l.trim())?.trim() ?? '';
  const columnsAt = lines.findIndex((l) => /^\s*Boat\s+Sail No\./.test(l));
  if (columnsAt === -1) throw new Error('not a YR3 overall sheet: no column headings');
  const raceLabels = lines[columnsAt].match(/\b\d{2}\/\d{2}\b/g) ?? [];
  if (raceLabels.length === 0) throw new Error('YR3 overall sheet names no races');
  // The column headings end with a rule of dashes.
  const bodyStart = lines.findIndex((l, i) => i > columnsAt && /^-{5,}/.test(l.trim()));
  if (bodyStart === -1) throw new Error('YR3 overall sheet has no rule under its headings');

  const header: string[] = [];
  for (const line of lines.slice(0, columnsAt)) {
    const trimmed = line.trim();
    if (/^Class\s*:/.test(trimmed)) header.push(...fieldsOf(trimmed));
  }
  header.push(...countsOf(lines.slice(0, columnsAt)));

  const race = String.raw`\s+(\d+|[A-Z]{2,4})\s+(${POINTS})`;
  const row = new RegExp(
    String.raw`^(.+?)\s+(\S+)` + race.repeat(raceLabels.length) +
      String.raw`\s+(\d+)(=?)\s+(${POINTS})$`,
  );
  const rows: Yr3OverallRow[] = [];
  for (const line of lines.slice(bodyStart + 1)) {
    const trimmed = line.trim();
    // A heading that wraps leaves a stray "--" behind.
    if (!trimmed || /^-+$/.test(trimmed)) continue;
    const m = row.exec(trimmed);
    if (!m) throw new Error(`unreadable YR3 overall row: "${trimmed}"`);
    const races = raceLabels.map((_, i) => ({ result: m[3 + 2 * i], points: m[4 + 2 * i] }));
    const at = 3 + 2 * raceLabels.length;
    rows.push({
      boat: m[1],
      sailNumber: m[2],
      races,
      place: Number(m[at]),
      placeLabel: `${m[at]}${m[at + 1]}`,
      nett: m[at + 2],
    });
  }
  if (rows.length === 0) throw new Error('YR3 overall sheet has no rows');
  return { title, header, raceLabels, rows };
}
