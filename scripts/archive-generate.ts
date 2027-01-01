/**
 * `pnpm archive-generate <config.json> [--out <dir>]` — build archive ingest
 * documents from an archive repo's captures (ADR-010, #283).
 *
 * The config lives in the archive repo and is the whole per-class knowledge:
 * which capture files compose which series, under which pinned ids, slugs,
 * and sub-paths. This runner is deliberately generic — IODAI, DBSC, HYC, and
 * future class archives all drive the same code with different configs.
 *
 * Output: `<out>/series/<key>.json` per series (the CLI's
 * `as-published push` input), plus `<out>/identities.json` when the config
 * names an identity manifest. Regeneration is deterministic; the ingest's
 * content hashes make unchanged documents no-ops server-side.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { z } from 'zod';

import { decodeCapture } from '@/lib/archive-kit/capture-encoding';
import { stableStringify, type ArchiveSeriesDoc } from '@/lib/archive-kit/format';
import { buildHalsailArchiveDoc } from '@/lib/archive-kit/halsail-doc';
import { parseHalsailHtml } from '@/lib/archive-kit/halsail-html';
import { parseHalsailLiveHtml } from '@/lib/archive-kit/halsail-live-html';
import { parseSail100Html, parseSail100RaceHtml } from '@/lib/archive-kit/sail100-html';
import {
  buildSailwaveArchiveDoc,
  summaryFromRaceTables,
} from '@/lib/archive-kit/sailwave-doc';
import { parseSailwaveHtml } from '@/lib/archive-kit/sailwave-html';
import { buildDbscSpreadsheetArchiveDoc } from '@/lib/archive-kit/dbsc-spreadsheet-doc';
import {
  parseDbscSpreadsheetOverallText,
  parseDbscSpreadsheetRaceText,
} from '@/lib/archive-kit/dbsc-spreadsheet-text';
import { buildYr3ArchiveDoc } from '@/lib/archive-kit/yr3-doc';
import { parseYr3OverallText, parseYr3RaceText } from '@/lib/archive-kit/yr3-text';

/** One section of a combined page: a summary of the file, matched by its
 *  heading, published as its own member fleet. */
const sectionSchema = z.object({
  /** Which summary section of the file (matched against the section heading). */
  sectionTitle: z.string().min(1),
  /** Carry this section's per-race detail tables (races whose title names
   *  this section). */
  includeRaces: z.boolean().optional(),
});

/** One race table of a race-only page, published as its own member fleet. */
const raceSectionSchema = z.object({
  /** The race table's heading, matched exactly (e.g. "Lambay - Class 0 IRC
   *  Boat Class"). */
  raceTitle: z.string().min(1),
  /** Fleet name for the member; the heading itself when omitted. */
  name: z.string().min(1).optional(),
});

const fleetSchema = z.object({
  name: z.string().min(1),
  subPath: z.string().min(1),
  /** Capture file, relative to the config's directory. Every source but
   *  `yr3` and `dbsc-spreadsheet`, which name their race sheets in `races`. */
  file: z.string().min(1).optional(),
  /** YR3 and DBSC's spreadsheet: the race sheets' extracted text, in race
   *  order, each with the race's date. The date is given rather than read: a
   *  YR3 header can carry a stale year. */
  races: z
    .array(
      z.object({
        file: z.string().min(1),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      }),
    )
    .min(1)
    .optional(),
  /** YR3 and DBSC's spreadsheet: the season's overall sheet — for YR3, where
   *  the club published one, the standings in place of the table put
   *  together from the race sheets; required for the spreadsheet. */
  overall: z.string().min(1).optional(),
  /** Decode the capture as windows-1252 whatever its page declares — for a
   *  page whose declaration is known to be wrong (see `decodeCapture`). */
  encoding: z.literal('windows-1252').optional(),
  /** Sailwave only: which summary section of the file (matched against the
   *  section heading); default = the file's only/first section. */
  sectionTitle: z.string().optional(),
  /** Sailwave only: carry the file's per-race detail tables too. */
  includeRaces: z.boolean().optional(),
  /** Sail100 only: carry each race's own page as its detail table. Sail100
   *  publishes a race on a page of its own, linked from its column header;
   *  those pages are read from beside the capture, under the names the links
   *  give, and a missing one fails the build. */
  linkedRaces: z.literal(true).optional(),
  /** Sailwave only: when the file publishes several summary sections on one
   *  page (e.g. a class scored HPH and Scratch), list them here to publish a
   *  single combined page (ADR-010, #321) whose sections are these summaries,
   *  each a member fleet. Takes precedence over `sectionTitle`/`includeRaces`. */
  sections: z.array(sectionSchema).min(1).optional(),
  /** Sailwave only, race-only pages (#355): when the file's race tables are
   *  several *fleets* rather than several races of one — a class published
   *  IRC and ECHO side by side, a dinghy race published PY / ILCA 6 / ILCA 7 —
   *  name them here to publish a combined page with a member fleet per table.
   *  Each member then states the places its own table published; left
   *  un-split, the page is one fleet whose rows rank nowhere. */
  raceSections: z.array(raceSectionSchema).min(1).optional(),
  /** This page is a second presentation of racing another fleet of the same
   *  series already accounts for (#363) — a club that published one result
   *  twice, overall and split by division. Its tables publish and render, but
   *  its rows join to the structural fleets' competitors and earn no place of
   *  their own. At least one fleet of the series must be structural. */
  displayOnly: z.literal(true).optional(),
});

const seriesSchema = z.object({
  /** Stable output key — the generated filename and the operator's handle. */
  key: z.string().min(1),
  id: z.string().uuid(),
  publishedSlug: z.string().min(1),
  name: z.string().min(1),
  venue: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  eventUrl: z.string().optional(),
  venueUrl: z.string().optional(),
  venueLogoUrl: z.string().optional(),
  eventLogoUrl: z.string().optional(),
  /** Sponsors and trophy donors, named under every page's header in this
   *  order. `kind` is `sponsor` (the default) or `donor`, for whoever gave
   *  the trophy. Re-asserted on every ingest, like the slug. */
  sponsors: z
    .array(
      z.object({
        name: z.string().min(1),
        kind: z.enum(['sponsor', 'donor']).optional(),
        logoUrl: z.string().optional(),
        url: z.string().optional(),
      }),
    )
    .optional(),
  /** `halsail` reads archive.halsail.com pages; `halsail-live` reads the
   *  results fragment halsail.com serves at `/Result/_Boat/{seriesId}`;
   *  `yr3` reads the text of YR3 race and overall sheets, and
   *  `dbsc-spreadsheet` the text of the sheets DBSC printed from the
   *  spreadsheet it scored its 2024 Turkey Shoot with. */
  source: z.enum(['sailwave', 'halsail', 'halsail-live', 'yr3', 'dbsc-spreadsheet']),
  /** Sailwave only: name a row that publishes no helm by its owner, then its
   *  boat — for a cruiser club whose standings list boats and owners. */
  ownerNames: z.literal(true).optional(),
  /** HalSail only: name a row that publishes no owner by its helm, ahead of
   *  its boat. `halsail-live` always does; a `halsail` entry asks for it, since
   *  the competitor ids of a corpus ingested without it would move. Set it
   *  from the first ingest of a new one. */
  helmNames: z.literal(true).optional(),
  /** Publish this event's fleets as race results alone (#347) — a one-off
   *  trophy race, not a series. Every fleet must carry its race table, so a
   *  Sailwave entry needs `includeRaces` (the build fails loudly otherwise).
   *  Never inferred from the race count: a season whose capture stops after
   *  one race is a curtailed series, not a single-race event. Applies to the
   *  fleets built from a summary section; a race-only capture (#355) has no
   *  standings to hold back and publishes this way regardless. */
  detail: z.enum(['races']).optional(),
  /** Initial category filing on first ingest (e.g. the season year). */
  category: z.string().optional(),
  /** Pinned season for the published slug's folder (ADR-011) — only needed
   *  where the label can't derive from the slug, e.g. "2025-26". */
  season: z.string().optional(),
  /** Pinned display labels for interior folders under the slug (ADR-011):
   *  the original event names where humanising the segment would mangle
   *  them. Re-asserted on every ingest, like the slug. */
  folders: z
    .array(z.object({ path: z.string().min(1), label: z.string().min(1) }))
    .optional(),
  /** A note rendered on every page of this publication, and notes rendered on
   *  one page each (#628). What an archived result needs when its figures
   *  cannot say it for themselves: that it was transcribed from a photograph
   *  rather than captured, that the source contradicts itself, where the
   *  original is. Re-asserted on every ingest, like the slug. */
  seriesNote: z.string().max(2000).optional(),
  pageNotes: z
    .array(
      z.object({ page: z.string().min(1), text: z.string().min(1).max(2000) }),
    )
    .optional(),
  fleets: z.array(fleetSchema).min(1),
}).superRefine((entry, ctx) => {
  if (entry.helmNames && entry.source !== 'halsail' && entry.source !== 'halsail-live') {
    ctx.addIssue({
      code: 'custom',
      path: ['helmNames'],
      message: '`helmNames` is for HalSail sources only',
    });
  }
  entry.fleets.forEach((fleet, i) => {
    const sheets = entry.source === 'yr3' || entry.source === 'dbsc-spreadsheet';
    if (sheets ? !fleet.races || fleet.file : !fleet.file || fleet.races || fleet.overall) {
      ctx.addIssue({
        code: 'custom',
        path: ['fleets', i],
        message: sheets
          ? `a ${entry.source} fleet names its race sheets in \`races\`, not \`file\``
          : '`file` is required, and `races` and `overall` are for printed sheets only',
      });
    }
    if (entry.source === 'dbsc-spreadsheet' && !fleet.overall) {
      ctx.addIssue({
        code: 'custom',
        path: ['fleets', i, 'overall'],
        message: 'a dbsc-spreadsheet fleet needs its overall sheet',
      });
    }
  });
});

const configSchema = z.object({
  version: z.literal(1),
  /** Output directory, relative to the config file. */
  out: z.string().default('as-published'),
  /** Identity manifest (the #218 format) to copy alongside, relative to the
   *  config file. */
  identities: z.string().optional(),
  series: z.array(seriesSchema).min(1),
});

/** How each capture that wasn't UTF-8 was decoded, keyed by file, for the run
 *  summary — a silent transcode is how mangled names get shipped. */
const captureEncodings = new Map<string, string>();

/** Fleets whose standings were synthesised from a race-only capture (#355),
 *  for the run summary — a corpus quietly turning race-only is worth seeing. */
let raceOnlyFleets = 0;

/** Captures are verbatim third-party files: Sailwave publishes ISO-8859-1, so
 *  decode by what the bytes are rather than assuming UTF-8. */
function readCapture(path: string, override?: 'windows-1252'): string {
  const { text, encoding } = decodeCapture(readFileSync(path), { encoding: override });
  if (encoding !== 'utf-8') captureEncodings.set(path, encoding);
  return text;
}

function buildSeries(
  baseDir: string,
  entry: z.infer<typeof seriesSchema>,
): ArchiveSeriesDoc {
  const meta = {
    seriesId: entry.id,
    name: entry.name,
    venue: entry.venue,
    startDate: entry.startDate,
    endDate: entry.endDate,
    eventUrl: entry.eventUrl,
    venueUrl: entry.venueUrl,
    venueLogoUrl: entry.venueLogoUrl,
    eventLogoUrl: entry.eventLogoUrl,
    sponsors: entry.sponsors,
    category: entry.category,
    publishedSlug: entry.publishedSlug,
    season: entry.season,
    folders: entry.folders,
    seriesNote: entry.seriesNote,
    pageNotes: entry.pageNotes,
  };
  if (entry.source === 'yr3') {
    return buildYr3ArchiveDoc({
      ...meta,
      fleets: entry.fleets.map((fleet) => ({
        name: fleet.name,
        subPath: fleet.subPath,
        races: (fleet.races ?? []).map((race) => ({
          sheet: parseYr3RaceText(readCapture(join(baseDir, race.file))),
          date: race.date,
        })),
        ...(fleet.overall
          ? { overall: parseYr3OverallText(readCapture(join(baseDir, fleet.overall))) }
          : {}),
      })),
    });
  }
  if (entry.source === 'dbsc-spreadsheet') {
    return buildDbscSpreadsheetArchiveDoc({
      ...meta,
      fleets: entry.fleets.map((fleet) => ({
        name: fleet.name,
        subPath: fleet.subPath,
        races: (fleet.races ?? []).map((race) => ({
          sheet: parseDbscSpreadsheetRaceText(readCapture(join(baseDir, race.file))),
          date: race.date,
        })),
        // Required for this source (checked by the schema).
        overall: parseDbscSpreadsheetOverallText(readCapture(join(baseDir, fleet.overall ?? ''))),
      })),
    });
  }
  // Every other source names its capture in `file` (checked by the schema).
  const fileOf = (fleet: z.infer<typeof fleetSchema>): string => fleet.file ?? '';
  if (entry.source === 'halsail' || entry.source === 'halsail-live') {
    const parsePage = entry.source === 'halsail' ? parseHalsailHtml : parseHalsailLiveHtml;
    return buildHalsailArchiveDoc({
      ...meta,
      ...(entry.source === 'halsail-live' || entry.helmNames ? { helmNames: true } : {}),
      fleets: entry.fleets.map((fleet) => {
        const page = parsePage(readCapture(join(baseDir, fileOf(fleet))));
        // A page with no standings, only its race, can only publish the race.
        const detail = entry.detail ?? (page.raceOnly ? ('races' as const) : undefined);
        if (page.raceOnly) raceOnlyFleets++;
        return {
          name: fleet.name,
          subPath: fleet.subPath,
          page,
          ...(detail ? { detail } : {}),
        };
      }),
    });
  }
  let sawSail100 = false;
  const parse = (fleet: z.infer<typeof fleetSchema>) => {
    const path = join(baseDir, fileOf(fleet));
    const html = readCapture(path, fleet.encoding);
    let page = parseSailwaveHtml(html);
    if (page.summaries.length === 0) {
      // Several IODAI events (2009–2013, some Ulsters) were published by
      // Sail100 rather than Sailwave — same archive, different markup.
      const sail100 = parseSail100Html(html);
      if (sail100.summaries.length > 0) {
        sawSail100 = true;
        const races = fleet.linkedRaces
          ? sail100.raceLinks[0].map((link, i) => {
              const header = sail100.summaries[0].raceHeaders[i];
              if (!link) {
                throw new Error(`${entry.key}: race "${header}" in ${fileOf(fleet)} links to no page`);
              }
              const race = parseSail100RaceHtml(
                readCapture(join(dirname(path), link), fleet.encoding),
              );
              if (!race) {
                throw new Error(`${entry.key}: no race table in ${link}, linked from ${fileOf(fleet)}`);
              }
              return race;
            })
          : page.races;
        page = { ...page, summaries: sail100.summaries, races };
      } else if (page.races.length === 0) {
        // A Sail100 race page published on its own, with no standings.
        const race = parseSail100RaceHtml(html);
        if (race && race.rows.length > 0) {
          sawSail100 = true;
          page = { ...page, races: [race] };
        }
      }
    }
    return page;
  };
  const summaryOf = (page: ReturnType<typeof parse>, title: string | undefined, file: string) => {
    const summary = title
      ? page.summaries.find((s) => s.title === title)
      : page.summaries[0];
    if (!summary) {
      throw new Error(
        `${entry.key}: no summary section${title ? ` titled "${title}"` : ''} in ${file}`,
      );
    }
    return summary;
  };

  const fleets: Array<{
    name: string;
    subPath?: string;
    summary: ReturnType<typeof parse>['summaries'][number];
    races?: ReturnType<typeof parse>['races'];
    detail?: 'races';
    rowsFromRaceTables?: true;
    displayOnly?: true;
  }> = [];
  const combinedPages: Array<{ subPath: string; name: string; fleetNames: string[] }> = [];

  // Fleet names must be unique within a series (they mint the fleet ids and
  // key the competitor rows). Standalone class names already are; but two
  // combined pages can legitimately reuse a section heading — Lambay's
  // Saturday and Sunday class pages both publish a "Class 0 IRC Fleet". Reserve
  // the standalone names first, then qualify any clashing section with its page
  // name so member names stay unique and stable.
  const usedNames = new Set(
    entry.fleets
      .filter((f) => !f.sections && !f.raceSections)
      .map((f) => f.name),
  );
  const uniqueName = (base: string, pageName: string): string => {
    if (!usedNames.has(base)) {
      usedNames.add(base);
      return base;
    }
    let name = `${base} (${pageName})`;
    for (let n = 2; usedNames.has(name); n++) name = `${base} (${pageName} ${n})`;
    usedNames.add(name);
    return name;
  };

  for (const fleet of entry.fleets) {
    const page = parse(fleet);
    // A capture with no summary section at all: the club published the race
    // result and no standings (#355). The section the document needs is
    // synthesised from the race tables, and the fleet publishes as a race
    // result whatever the series says.
    const raceOnly = page.summaries.length === 0;
    if (raceOnly) {
      if (fleet.sections || fleet.sectionTitle) {
        throw new Error(
          `${entry.key}: ${fileOf(fleet)} publishes no summary section` +
            ' — configure raceSections, not sections/sectionTitle',
        );
      }
      const named = fleet.raceSections
        ? fleet.raceSections.map((section) => {
            const race = page.races.find((r) => r.title === section.raceTitle);
            if (!race) {
              throw new Error(
                `${entry.key}: no race table titled "${section.raceTitle}" in ${fileOf(fleet)}`,
              );
            }
            return { name: section.name ?? section.raceTitle, races: [race] };
          })
        : [{ name: fleet.name, races: page.races }];
      const memberNames: string[] = [];
      for (const member of named) {
        const built = summaryFromRaceTables(member.races, {
          ...(entry.ownerNames ? { ownerNames: true as const } : {}),
        });
        if (!built) {
          throw new Error(
            `${entry.key}: neither a summary section nor a race table in ${fileOf(fleet)}`,
          );
        }
        for (const label of built.skipped) {
          console.error(
            `  ! ${entry.key}: ${fleet.name}: race table "${label}" has other columns` +
              " than the page's first — its boats are in no standings" +
              ' (split the page with raceSections)',
          );
        }
        const memberName = fleet.raceSections
          ? uniqueName(member.name, fleet.name)
          : fleet.name;
        memberNames.push(memberName);
        fleets.push({
          name: memberName,
          ...(fleet.raceSections ? {} : { subPath: fleet.subPath }),
          summary: built.summary,
          races: member.races,
          detail: 'races' as const,
          rowsFromRaceTables: true as const,
          ...(fleet.displayOnly ? { displayOnly: true as const } : {}),
        });
        raceOnlyFleets++;
      }
      if (fleet.raceSections) {
        combinedPages.push({
          subPath: fleet.subPath,
          name: fleet.name,
          fleetNames: memberNames,
        });
      }
      continue;
    }
    if (fleet.sections) {
      // Combined page: each listed section becomes a member fleet named by its
      // source heading; races are partitioned to the section whose title they
      // name (longest match wins, so "Class 0" never steals "Class 0 IRC").
      const titles = fleet.sections.map((s) => s.sectionTitle);
      const memberNames: string[] = [];
      for (const section of fleet.sections) {
        const races = section.includeRaces
          ? page.races.filter(
              (race) => bestSectionFor(race.title, titles) === section.sectionTitle,
            )
          : undefined;
        const memberName = uniqueName(section.sectionTitle, fleet.name);
        memberNames.push(memberName);
        fleets.push({
          name: memberName,
          summary: summaryOf(page, section.sectionTitle, fileOf(fleet)),
          ...(races ? { races } : {}),
          ...(entry.detail ? { detail: entry.detail } : {}),
          ...(fleet.displayOnly ? { displayOnly: true as const } : {}),
        });
      }
      combinedPages.push({
        subPath: fleet.subPath,
        name: fleet.name,
        fleetNames: memberNames,
      });
      continue;
    }
    fleets.push({
      name: fleet.name,
      subPath: fleet.subPath,
      summary: summaryOf(page, fleet.sectionTitle, fileOf(fleet)),
      ...(fleet.includeRaces || fleet.linkedRaces ? { races: page.races } : {}),
      ...(entry.detail ? { detail: entry.detail } : {}),
      ...(fleet.displayOnly ? { displayOnly: true as const } : {}),
    });
  }

  // Race-results detail renders the race tables and nothing else, so a fleet
  // without one would publish an empty page. Fail here, naming the fleet,
  // rather than at the ingest's schema check. Detail is per fleet: a mixed
  // event's race-only pages publish as race results while the pages that
  // carry standings keep them.
  const bare = fleets
    .filter((f) => f.detail === 'races' && (f.races?.length ?? 0) === 0)
    .map((f) => f.name);
  if (bare.length > 0) {
    throw new Error(
      `${entry.key}: detail 'races' needs each fleet's race table — missing for ${bare.join(', ')}` +
        ' (set includeRaces on the fleet, or on its sections)',
    );
  }

  return buildSailwaveArchiveDoc({
    ...meta,
    ...(sawSail100 ? { source: 'sail100' as const } : {}),
    ...(entry.ownerNames ? { ownerNames: true as const } : {}),
    fleets,
    ...(combinedPages.length > 0 ? { combinedPages } : {}),
  });
}

/** The section whose title a race names, preferring the longest match so a
 *  shorter title that is a prefix of another never claims its races. Returns
 *  null when the race names no listed section. */
function bestSectionFor(raceTitle: string, titles: string[]): string | null {
  let best: string | null = null;
  for (const title of titles) {
    if (raceTitle.includes(title) && (best === null || title.length > best.length)) {
      best = title;
    }
  }
  return best;
}

function run(argv: string[]): number {
  const positional = argv.filter((a) => !a.startsWith('--'));
  const outFlagIdx = argv.indexOf('--out');
  const configPath = positional[0];
  if (!configPath) {
    console.error('usage: pnpm archive-generate <config.json> [--out <dir>]');
    return 1;
  }
  const abs = resolve(configPath);
  const baseDir = dirname(abs);
  const config = configSchema.parse(JSON.parse(readFileSync(abs, 'utf8')));
  const outDir = resolve(
    outFlagIdx !== -1 && argv[outFlagIdx + 1]
      ? argv[outFlagIdx + 1]
      : join(baseDir, config.out),
  );
  mkdirSync(join(outDir, 'series'), { recursive: true });

  let built = 0;
  let failed = 0;
  let competitors = 0;
  for (const entry of config.series) {
    try {
      const doc = buildSeries(baseDir, entry);
      writeFileSync(
        join(outDir, 'series', `${entry.key}.json`),
        `${stableStringify(doc)}\n`,
      );
      built++;
      competitors += doc.competitors.length;
    } catch (err) {
      failed++;
      console.error(
        `  ✗ ${entry.key}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (config.identities) {
    const manifest = readFileSync(join(baseDir, config.identities), 'utf8');
    writeFileSync(join(outDir, 'identities.json'), manifest);
    console.log(`identities: copied ${config.identities}`);
  }

  if (captureEncodings.size > 0) {
    const byEncoding = new Map<string, number>();
    for (const encoding of captureEncodings.values()) {
      byEncoding.set(encoding, (byEncoding.get(encoding) ?? 0) + 1);
    }
    const summary = [...byEncoding]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([encoding, count]) => `${count} ${encoding}`)
      .join(', ');
    console.log(`captures: ${summary} (the rest UTF-8)`);
  }

  if (raceOnlyFleets > 0) {
    console.log(
      `race-only captures: ${raceOnlyFleets} fleets published as race results`,
    );
  }
  console.log(
    `${built} series documents built (${competitors} competitor rows), ${failed} failed → ${outDir}`,
  );
  return failed > 0 ? 1 : 0;
}

process.exit(run(process.argv.slice(2)));
