/**
 * Generate .html preview files for each YAML scoring fixture.
 *
 * Run: pnpm generate:fixtures
 *
 * Each .html file is checked in alongside its .yaml file so that scorers
 * can review test cases in a browser without running any code.
 *
 * All fixtures share a unified schema (see tests/fixtures/scoring/types.ts);
 * this script dispatches on fleet.scoringSystem:
 *   - scratch (or no fleet)        → full series results layout
 *   - irc / py                     → preamble + per-race CT/TCF table + standings
 *   - nhc                          → preamble + per-race progression tables + standings
 */

// These previews are read in a browser off the filesystem, not served from a
// deployment, so they state no absolute URL: clearing the app origin keeps the
// share-card tags out of the head and the checked-in files identical whatever
// the generating shell has set.
process.env.NEXT_PUBLIC_APP_URL = '';

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  calculateStandings,
  calculateFleetStandings,
  calculateRaceScores,
  calculateHandicapRaceScores, ratingFieldTcf, resolveEntrants, staticRatingField } from '../lib/scoring';
import { formatRatingValue, standingsRatingLabel } from '../lib/competitor-ratings';
import { renderSeriesHtml } from '../lib/results-renderer';
import { assembleSeriesResultsData } from '../lib/results-view';
import { highPointOf, pointsSystemSummary } from '../lib/high-point';
import { raceTablePoints } from '../lib/race-scoring-options';
import { orcProfileRating, orcRaceProfile } from '../lib/orc-certificate';
import { defaultEnabledCompetitorFields, formatPrimaryNames } from '../lib/competitor-fields';
import type { DiscardThreshold, ProportionalDiscard, SubSeriesDiscards, ResultCode, PenaltyCode } from '../lib/types';
import { buildFixtureInputs, type Fixture, type FixtureStanding } from '../tests/fixtures/scoring/types';
import { boatsOutOfFleet, fleetsInAnyRace } from '../lib/race-fleets';
import { overrideRatingValue } from '../lib/race-ratings';
import { repechageStandings, splitFleetStandings, stageRaceLabel } from '../lib/split-fleets';
import type { StoredStage } from '../lib/split-fleets';
import {
  buildSplitFleet,
  type SplitFleetFixture,
} from '../tests/fixtures/scoring/split-fleets/loader';

// ─── Shared helpers ──────────────────────────────────────────────────────────

/** Minimal HTML escaping (matches the one inside results-renderer.ts) */
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function discardThresholdsSummary(thresholds: DiscardThreshold[]): string {
  if (thresholds.length === 0) return 'No discards.';
  return thresholds
    .slice()
    .sort((a, b) => a.minRaces - b.minRaces)
    .map((t) => `${t.discardCount} discard${t.discardCount !== 1 ? 's' : ''} from race ${t.minRaces}`)
    .join(', ') + '.';
}

/** The series' discard allowance however it is stated — a count-best or
 *  proportional rule replaces the threshold list rather than adding to it. */
function discardSummary(series: {
  discardThresholds: DiscardThreshold[];
  proportionalDiscard?: ProportionalDiscard;
  countBest?: number;
}): string {
  const races = (n: number) => `${n} race${n === 1 ? '' : 's'}`;
  if (series.countBest != null) {
    return `The best ${races(series.countBest)} count; each fleet discards the rest of the races it sailed.`;
  }
  const rule = series.proportionalDiscard;
  if (!rule) return discardThresholdsSummary(series.discardThresholds);
  return `One discard once ${races(rule.firstAt)} have been sailed, `
    + `then one more every ${races(rule.everyRaces)}.`;
}

/** A sub-series' own discard rule, in the words `discardSummary` uses. */
function subSeriesDiscardSummary(own: SubSeriesDiscards): string {
  switch (own.kind) {
    case 'none':
      return 'None — every race counts.';
    case 'countBest':
      return discardSummary({ discardThresholds: [], countBest: own.countBest });
    case 'steps':
      return discardSummary({ discardThresholds: own.thresholds });
    case 'proportional':
      return discardSummary({ discardThresholds: [], proportionalDiscard: { firstAt: own.firstAt, everyRaces: own.everyRaces } });
  }
}

/**
 * Extract all YAML comment lines from the raw source, stripping the leading `#`
 * but preserving indentation so arithmetic blocks stay aligned.
 */
function extractComments(yamlSource: string): string | null {
  const lines = yamlSource.split('\n');
  const commentLines = lines
    .filter((line) => /^\s*#/.test(line))
    .map((line) => line.replace(/^(\s*)#[ ]?/, '$1'));
  const text = commentLines.join('\n').trim();
  return text || null;
}

function buildPreamble(fixture: Fixture, yamlSource: string): string {
  const notesHtml = fixture.rrs_notes
    ? `<p style="margin:0 0 0.5em; font-style:italic; color:#444;">${esc(fixture.rrs_notes.trim())}</p>`
    : '';

  const changedCodes = fixture.series.scoringCodes?.length
    ? `; scoring codes changed or added: ${fixture.series.scoringCodes.map((c) => c.code).join(', ')}`
    : '';
  const hp = highPointOf(fixture.series);
  const pointsLabel = hp
    ? `Points: ${pointsSystemSummary(fixture.series)}, highest total wins${changedCodes}.`
    : `DNF/OCS scoring: ${fixture.series.dnfScoring === 'startingArea' ? 'A5.3 (starting area)' : 'A5.2 (series entries)'}${changedCodes}.`;
  const configHtml = `<p style="margin:0 0 0.5em; color:#333;"><strong>Scoring configuration:</strong> ${esc(discardSummary(fixture.series))} ${esc(pointsLabel)}</p>`;

  const comments = extractComments(yamlSource);
  const commentsHtml = comments
    ? `<pre style="margin:0.6em 0 0; padding:0.5em; background:#fff; border:1px solid #ddd; font-size:0.95em; line-height:1.4; white-space:pre-wrap; overflow-x:auto;">${esc(comments)}</pre>`
    : '';

  return `<div style="max-width:900px; margin:1em auto; padding:0.8em 1.2em; background:#f5f5f0; border:1px solid #ccc; text-align:left; font-family:arial,helvetica,sans-serif; font-size:80%; line-height:1.5;">
${notesHtml}${configHtml}${commentsHtml}
</div>`;
}

// ─── Scratch / fleets / codes renderer (full series results layout) ─────────

function generateScratchFixtureHtml(fixture: Fixture, yamlSource: string): string {
  const { competitors: listed, fleets, races, finishes, raceStarts, discardThresholds, discardRule, codes, excludeDncOnlyCompetitors } = buildFixtureInputs(fixture);
  // The per-race tables below score the entrants, as the engine does; a boat
  // excluded from the series — by the scorer or by the all-DNC rule — is on
  // the list but in no race.
  const competitors = resolveEntrants(listed, races, finishes, { excludeDncOnlyCompetitors });
  const isMultiFleet = fleets.length > 1;

  const competitorsById = new Map(competitors.map((c) => [c.id, c]));
  const preamble = buildPreamble(fixture, yamlSource);

  if (isMultiFleet) {
    const { fleetStandings: fleetResults } = calculateFleetStandings(fleets, competitors, races, finishes, { discardThresholds, codes, raceStarts, ratingOverrides: [], discardRule });
    const sections: string[] = [];

    for (const { fleet, standings } of fleetResults) {
      // The fleet's list is every boat in it for at least one race; each
      // race's table leaves out the boats that were not in it for that race.
      const fleetCompetitors = competitors.filter((c) => fleetsInAnyRace(c, races).includes(fleet.id));
      const fleetCompetitorIds = new Set(fleetCompetitors.map((c) => c.id));
      const raceScoresByRaceId = new Map<
        string,
        Map<string, { points: number; place: number | null; rank: number | null; resultCode: ResultCode | null; penaltyCode: PenaltyCode | null; penaltyOverride: number | null; penaltyInPoints?: boolean }>
      >();
      for (const race of races) {
        const out = boatsOutOfFleet(fleetCompetitors, fleet.id, race);
        const raceFinishes = finishes.filter(
          (f) => f.raceId === race.id && f.competitorId !== null && fleetCompetitorIds.has(f.competitorId) && !out.has(f.competitorId),
        );
        const finishByCompetitorId = new Map(raceFinishes.filter((f) => f.competitorId !== null).map((f) => [f.competitorId!, f]));
        const scores = calculateRaceScores(raceFinishes, fleetCompetitors, codes);
        for (const id of out) scores.delete(id);
        raceScoresByRaceId.set(race.id, new Map([...scores.entries()].map(([id, s]) => [
          id,
          { points: raceTablePoints(s.points, race.pointsMultiplier, !!codes.highPoint), place: s.place, rank: s.rank, resultCode: s.resultCode, penaltyCode: finishByCompetitorId.get(id)?.penaltyCode ?? null, penaltyOverride: finishByCompetitorId.get(id)?.penaltyOverride ?? null, penaltyInPoints: finishByCompetitorId.get(id)?.penaltyInPoints },
        ])));
      }

      const data = assembleSeriesResultsData(
        { name: fixture.description, venue: '' },
        races,
        standings,
        raceScoresByRaceId,
        competitorsById,
        defaultEnabledCompetitorFields(),
        new Date(),
        fleet.name,
      );
      delete data.generatedAt;
      sections.push(renderSeriesHtml(data, { fontPercent: 100 }));
    }

    const first = sections[0];
    const preambleInjected = first.replace(
      '<div style="clear:both;"></div>',
      `<div style="clear:both;"></div>\n${preamble}`,
    );

    function extractFleetContent(html: string): string {
      const m = html.match(/<h2>[\s\S]*?(?=<p class="credit)/);
      return m ? m[0] : '';
    }

    const h2Idx = preambleInjected.indexOf('<h2>');
    const footerIdx = preambleInjected.indexOf('<p class="credit');
    const shell = h2Idx >= 0 ? preambleInjected.slice(0, h2Idx) : preambleInjected;
    const footer = footerIdx >= 0 ? preambleInjected.slice(footerIdx) : '</body>\n</html>';

    return shell + sections.map(extractFleetContent).join('\n') + '\n' + footer;
  }

  const { standings } = calculateStandings(competitors, races, finishes, { discardThresholds, codes, discardRule });

  const raceScoresByRaceId = new Map<
    string,
    Map<string, { points: number; place: number | null; rank: number | null; resultCode: ResultCode | null; penaltyCode: PenaltyCode | null; penaltyOverride: number | null; penaltyInPoints?: boolean }>
  >();
  for (const race of races) {
    const raceFinishes = finishes.filter((f) => f.raceId === race.id);
    const finishByCompetitorId = new Map(raceFinishes.filter((f) => f.competitorId !== null).map((f) => [f.competitorId!, f]));
    const scores = calculateRaceScores(raceFinishes, competitors, codes);
    raceScoresByRaceId.set(race.id, new Map([...scores.entries()].map(([id, s]) => [
      id,
      { points: raceTablePoints(s.points, race.pointsMultiplier, !!codes.highPoint), place: s.place, rank: s.rank, resultCode: s.resultCode, penaltyCode: finishByCompetitorId.get(id)?.penaltyCode ?? null, penaltyOverride: finishByCompetitorId.get(id)?.penaltyOverride ?? null, penaltyInPoints: finishByCompetitorId.get(id)?.penaltyInPoints },
    ])));
  }

  const data = assembleSeriesResultsData(
    { name: fixture.description, venue: '' },
    races,
    standings,
    raceScoresByRaceId,
    competitorsById,
    defaultEnabledCompetitorFields(),
    new Date(),
  );
  delete data.generatedAt;

  const html = renderSeriesHtml(data, { fontPercent: 100 });
  return html.replace(
    '<div style="clear:both;"></div>',
    `<div style="clear:both;"></div>\n${preamble}`,
  );
}

// ─── Handicap renderer shared helpers ────────────────────────────────────────

/** A time in minutes and seconds, keeping any fraction the race was timed to
 *  — a fixture about two boats inside the same second is unreadable without
 *  it. A derived figure such as the NHC fleet average is a float rather than
 *  a reading, so its call site rounds before printing. */
/** The ET cell: the elapsed time as sailed, and for a boat that sailed fewer
 *  laps than its fleet, the laps and the time scaled up to the full course. */
function fmtElapsed(score: { elapsedTime: number | null; laps?: number; courseElapsedTime?: number }): string {
  const sailed = fmtSeconds(score.elapsedTime);
  if (score.laps == null) return sailed;
  const laps = `${score.laps} lap${score.laps === 1 ? '' : 's'}`;
  return score.courseElapsedTime != null
    ? `${sailed} (${laps}) → ${fmtSeconds(score.courseElapsedTime)}`
    : `${sailed} (${laps})`;
}

function fmtSeconds(s: number | null | undefined): string {
  if (s === null || s === undefined) return '—';
  const m = Math.floor(s / 60);
  const sec = s % 60;
  const whole = Math.floor(sec);
  const fraction = sec - whole;
  const tail = fraction > 0 ? String(Number(fraction.toFixed(3))).slice(1) : '';
  return `${m}m ${whole.toString().padStart(2, '0')}${tail}s`;
}

function fmtTcf(tcf: number | null | undefined, sys: 'irc' | 'py' | 'nhc' | 'echo' | 'tcf' | 'vprs' | 'ytc'): string {
  if (tcf === null || tcf === undefined) return '—';
  const suffix = sys === 'py' ? ' (1000/PY)' : sys === 'ytc' ? ' (1000/YTC)' : '';
  return `${tcf.toFixed(4)}${suffix}`;
}

function fmtPoints(p: number): string {
  return p % 1 === 0 ? p.toString() : p.toFixed(1);
}

function renderExpectedStandingsTable(
  fixture: Fixture,
  standings: FixtureStanding[],
  raceHeaders: string[],
  title: string,
): string {
  const rows = standings.map((s) => {
    const competitor = fixture.competitors.find((c) => c.sailNumber === s.sailor);
    const name = competitor?.name ?? s.sailor;
    const racePointsCells = s.racePoints.map((p, i) => {
      const code = s.raceCodes[i];
      const discard = s.raceDiscards[i];
      // Not in the fleet for the race: its points, with a dash for a code.
      const inner = s.raceNotInFleet?.[i] ? `${fmtPoints(p)} —` : code ? `${code}` : fmtPoints(p);
      return `<td class="mono"${discard ? ' style="text-decoration:line-through;color:#888;"' : ''}>${esc(inner)}</td>`;
    }).join('');
    return `<tr>
  <td>${s.rank}</td>
  <td>${esc(name)}</td>
  <td class="mono">${esc(s.sailor)}</td>
  ${racePointsCells}
  <td class="mono">${esc(fmtPoints(s.totalPoints))}</td>
  <td class="mono">${esc(fmtPoints(s.netPoints))}</td>
</tr>`;
  }).join('\n');

  const headerCells = raceHeaders.map((h) => `<th>${esc(h)}</th>`).join('');

  return `<h2 style="margin-top:1.5em;">${esc(title)}</h2>
<table>
<thead>
<tr><th>Rank</th><th>Name</th><th>Sail #</th>${headerCells}<th>Total</th><th>Net</th></tr>
</thead>
<tbody>
${rows}
</tbody>
</table>${standings.some((s) => s.raceNotInFleet?.some(Boolean)) ? '\n<p style="font-size:90%; color:#444;">— did not race in this fleet.</p>' : ''}`;
}

function renderStandingsTable(fixture: Fixture): string {
  const raceHeaders = fixture.races.map((r, i) => `R${r.number ?? i + 1}`);
  return renderExpectedStandingsTable(fixture, fixture.expected.standings ?? [], raceHeaders, 'Series standings');
}

// ─── Fixed-rating renderer (IRC, VPRS, PY, YTC, fixed TCF, ORC) ──────────────

/** A fleet scored on a fixed rating, which gets the per-race arithmetic. */
function isFixedRatingFixture(sys: string | undefined): sys is 'irc' | 'vprs' | 'py' | 'ytc' | 'tcf' | 'orc' {
  return sys === 'irc' || sys === 'vprs' || sys === 'py' || sys === 'ytc' || sys === 'tcf' || sys === 'orc';
}

function generateHandicapFixtureHtml(fixture: Fixture, yamlSource: string): string {
  if (!fixture.fleet || !isFixedRatingFixture(fixture.fleet.scoringSystem)) {
    throw new Error(`Expected handicap fleet, got ${fixture.fleet?.scoringSystem}`);
  }
  const sys = fixture.fleet.scoringSystem;
  // A fixed TCF goes by the club's name for it wherever the system is named.
  const sysUpper = sys === 'tcf'
    ? `Fixed ${fixture.fleet.ratingLabel ?? 'TCF'}`
    : sys.toUpperCase();
  const { competitors, races, finishes, raceStarts, fleets, ratingOverrides, codes } = buildFixtureInputs(fixture);
  const competitorByIdMap = new Map(competitors.map((c) => [c.id, c]));
  const fleet = fleets[0];

  const raceSections = fixture.races.map((fixtureRace, ri) => {
    const raceId = races[ri].id;
    const raceStart = raceStarts.find((rs) => rs.raceId === raceId);
    if (!raceStart) return '';
    // The scoring option resolves per race: the start's option (a fixture
    // race's `orcOption`), else the fleet default.
    const orcProfile = sys === 'orc' ? orcRaceProfile(fleet, raceStart) : null;
    const isOrcTod = orcProfile?.kind === 'tod';
    // A boat out of the fleet for this race is not in its race: its finish
    // scores in the fleets it was in, and this table is the fleet's.
    const out = boatsOutOfFleet(competitors, fleet.id, races[ri]);
    const raceFinishes = finishes.filter((f) => f.raceId === raceId && !(f.competitorId && out.has(f.competitorId)));
    const ratingField = staticRatingField(fleet.scoringSystem);
    // A per-race override pins this race to the rating the boat held then,
    // as the engine does — the arithmetic shown must be the arithmetic scored.
    const overrideByComp = new Map(
      ratingOverrides
        .filter((o) => o.raceId === raceId && o.field === ratingField)
        .map((o) => [o.competitorId, overrideRatingValue(o, competitors.find((c) => c.id === o.competitorId))] as const),
    );
    // A race declared on a boat's secondary certificate is marked as such,
    // rather than as a typed number.
    const secondaryIds = new Set(
      ratingOverrides
        .filter((o) => o.raceId === raceId && o.field === ratingField && o.certificate === 'secondary')
        .map((o) => o.competitorId),
    );
    const ratingFor = (c: (typeof competitors)[number]): number | undefined =>
      ratingField ? overrideByComp.get(c.id) ?? c[ratingField] : undefined;
    const tcfMap = new Map<string, number>();
    for (const c of competitors) {
      if (ratingField) {
        const value = ratingFor(c);
        const tcf = value != null ? ratingFieldTcf(ratingField, value) : null;
        if (tcf != null) tcfMap.set(c.id, tcf);
      } else if (orcProfile) {
        const rating = orcProfileRating(c, orcProfile);
        if (rating != null) tcfMap.set(c.id, rating);
      }
    }
    const ratedCompetitors = competitors.filter((c) => tcfMap.has(c.id));
    const outNote = out.size > 0
      ? `\n<p style="font-size:90%; color:#444;">Not in ${esc(fleet.name)} for this race: ${esc(
          competitors.filter((c) => out.has(c.id)).map((c) => formatPrimaryNames(c.names)).join(', '),
        )}. Scores 0 here, shown as a dash.</p>`
      : '';
    const todContext = isOrcTod && raceStart.distanceNm != null && tcfMap.size > 0
      ? { distanceNm: raceStart.distanceNm, scratchTod: Math.min(...tcfMap.values()) }
      : undefined;
    const { scores } = calculateHandicapRaceScores(raceFinishes, ratedCompetitors, raceStart, tcfMap, codes, todContext);
    for (const id of out) scores.delete(id);

    const finishTimeByCompetitorId = new Map(
      raceFinishes.filter((f) => f.competitorId && f.finishTime).map((f) => [f.competitorId!, f.finishTime!]),
    );

    const sortedScores = [...scores.entries()].sort((a, b) => {
      const ra = a[1].rank ?? Infinity;
      const rb = b[1].rank ?? Infinity;
      if (ra !== rb) return ra - rb;
      return a[0].localeCompare(b[0]);
    });

    const rows = sortedScores.map(([cId, score]) => {
      const c = competitorByIdMap.get(cId)!;
      const ratingDisplay = sys === 'orc'
        ? (tcfMap.has(cId) ? tcfMap.get(cId)!.toFixed(isOrcTod ? 1 : 4) : '—')
        : ratingField
          ? `${formatRatingValue(ratingFor(c), sys)}${secondaryIds.has(cId) ? ' S' : overrideByComp.has(cId) ? ' *' : ''}`
          : '—';
      const finishTimeDisplay = finishTimeByCompetitorId.get(cId) ?? (score.resultCode ?? '—');
      const rankDisplay = score.rank !== null ? score.rank.toString() : '—';
      return `<tr>
  <td>${esc(rankDisplay)}</td>
  <td>${esc(formatPrimaryNames(c.names))}</td>
  <td class="mono">${esc(c.sailNumber)}</td>
  <td class="mono">${esc(ratingDisplay)}</td>
  <td class="mono">${esc(finishTimeDisplay)}</td>
  <td class="mono">${esc(fmtElapsed(score))}</td>
  <td class="mono">${esc(sys === 'orc' && isOrcTod ? (score.tcfApplied?.toFixed(1) ?? '—') : fmtTcf(score.tcfApplied, sys === 'orc' ? 'irc' : sys))}</td>
  <td class="mono">${esc(fmtSeconds(score.correctedTime))}</td>
  <td>${esc(fmtPoints(raceTablePoints(score.points, races[ri].pointsMultiplier, !!codes.highPoint)))}</td>
</tr>`;
    }).join('\n');

    const ratingHeader = sys === 'orc'
      ? (orcProfile?.option ?? 'APHT')
      : (standingsRatingLabel(fleet) ?? sys.toUpperCase());
    const raceLabel = fixture.races.length > 1 ? `Race ${fixtureRace.number ?? ri + 1}` : 'Race arithmetic';
    const distanceNote = raceStart.distanceNm != null
      ? ` &nbsp; <strong>Course:</strong> ${esc(raceStart.distanceNm.toFixed(2))} NM`
      : '';

    return `<h2 style="margin-top:1.5em;">${esc(raceLabel)}</h2>
<div style="margin:0.4em 0 0.6em; color:#444; font-size:90%;">
  <strong>Gun time:</strong> ${esc(fixtureRace.startTime ?? '')}${distanceNote}
</div>
<table>
<thead>
<tr><th>Rank</th><th>Name</th><th>Sail #</th><th>${esc(ratingHeader)}</th><th>Finish time</th><th>ET</th><th>${sys === 'orc' && isOrcTod ? 'ToD' : 'TCF'}</th><th>CT</th><th>Points</th></tr>
</thead>
<tbody>
${rows}
</tbody>
</table>${overrideByComp.size > secondaryIds.size ? '\n<p style="font-size:90%; color:#444;">* Per-race rating override: the rating the boat held when this race was sailed.</p>' : ''}${secondaryIds.size > 0 ? '\n<p style="font-size:90%; color:#444;">S Declared on the boat\'s secondary IRC certificate for this race.</p>' : ''}${outNote}`;
  }).join('\n');

  const notesHtml = fixture.rrs_notes
    ? `<p style="font-style:italic; color:#444;">${esc(fixture.rrs_notes)}</p>`
    : '';

  const comments = extractComments(yamlSource);
  const commentsHtml = comments
    ? `<pre style="margin:0.6em 0 0; padding:0.5em; background:#fff; border:1px solid #ddd; font-size:0.95em; line-height:1.4; white-space:pre-wrap;">${esc(comments)}</pre>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta name="viewport" content="width=device-width">
<title>${esc(fixture.description)} — Sail Scoring</title>
<style>
body { font: 100% arial, helvetica, sans-serif; max-width: 900px; margin: 40px auto; padding: 0 20px; color: #222; }
h1 { font-size: 1.4em; }
h2 { font-size: 1.1em; margin-top: 1.5em; border-bottom: 1px solid #ccc; padding-bottom: 0.2em; }
table { border-collapse: collapse; width: 100%; margin-top: 0.5em; }
td, th { text-align: left; padding: 6px 8px; border: 1px solid #ddd; }
th { background: #f5f5f0; font-weight: bold; }
tr:nth-child(even) { background: #fafafa; }
.mono { font-family: monospace; }
footer { margin-top: 3em; font-size: 0.9em; color: #999; border-top: 1px solid #eee; padding-top: 1em; }
</style>
</head>
<body>
<p><a href="../">&larr; All ${esc(sysUpper)} handicap examples</a></p>
<h1>${esc(fixture.description)}</h1>
${notesHtml}
<div style="margin:0.8em 0; padding:0.6em 1em; background:#f5f5f0; border:1px solid #ccc; font-size:90%;">
  <strong>Scoring system:</strong> ${esc(sysUpper)}
</div>
${commentsHtml}
${raceSections}
${renderStandingsTable(fixture)}
<footer><a href="https://sailscoring.ie">sailscoring.ie</a></footer>
</body>
</html>
`;
}

// ─── NHC renderer ────────────────────────────────────────────────────────────

function generateNhcFixtureHtml(fixture: Fixture, yamlSource: string): string {
  if (!fixture.fleet || fixture.fleet.scoringSystem !== 'nhc') {
    throw new Error(`Expected NHC fleet, got ${fixture.fleet?.scoringSystem}`);
  }
  const { competitors, fleets, races, finishes, raceStarts, ratingOverrides, discardThresholds, codes } = buildFixtureInputs(fixture);

  const { fleetStandings } = calculateFleetStandings(
    fleets,
    competitors,
    races,
    finishes,
    {
      discardThresholds,
      codes,
      raceStarts,
      ratingOverrides,
    },
  );
  const fleetResult = fleetStandings[0];
  const nhcRaceScoresByRaceId = fleetResult.nhcRaceScoresByRaceId!;
  const nhcAggregatesByRaceId = fleetResult.nhcAggregatesByRaceId!;

  const competitorByIdMap = new Map(competitors.map((c) => [c.id, c]));

  const raceSections = fixture.races.map((fixtureRace, ri) => {
    const raceId = races[ri].id;
    const scores = nhcRaceScoresByRaceId.get(raceId);
    const aggs = nhcAggregatesByRaceId.get(raceId);
    if (!scores || !aggs) return '';

    const raceFinishes = finishes.filter((f) => f.raceId === raceId);
    const finishTimeByCompetitorId = new Map(
      raceFinishes.filter((f) => f.competitorId && f.finishTime).map((f) => [f.competitorId!, f.finishTime!]),
    );

    const sortedScores = [...scores.entries()].sort((a, b) => {
      const ra = a[1].rank ?? Infinity;
      const rb = b[1].rank ?? Infinity;
      if (ra !== rb) return ra - rb;
      return a[0].localeCompare(b[0]);
    });

    const rows = sortedScores.map(([cId, score]) => {
      const c = competitorByIdMap.get(cId)!;
      const finishTimeDisplay = finishTimeByCompetitorId.get(cId) ?? (score.resultCode ?? '—');
      const rankDisplay = score.rank !== null ? score.rank.toString() : '—';
      const fairTcf = score.nhc?.fairTcf;
      const compScore = score.nhc?.compScore;
      const isExtreme = score.nhc?.isExtreme === true;
      const alphaApplied = score.nhc?.alphaApplied;
      const provisionalTcf = score.nhc?.provisionalTcf;
      const adjustment = score.nhc?.adjustment;
      return `<tr>
  <td>${esc(rankDisplay)}</td>
  <td>${esc(formatPrimaryNames(c.names))}</td>
  <td class="mono">${esc(c.sailNumber)}</td>
  <td class="mono">${esc(finishTimeDisplay)}</td>
  <td class="mono">${esc(fmtElapsed(score))}</td>
  <td class="mono">${esc(fmtTcf(score.tcfApplied, 'nhc'))}</td>
  <td class="mono">${esc(fmtSeconds(score.correctedTime))}</td>
  <td class="mono">${fairTcf !== undefined ? esc(fairTcf.toFixed(4)) : '—'}</td>
  <td class="mono">${compScore !== undefined ? esc(compScore.toFixed(4) + (isExtreme ? ' †' : '')) : '—'}</td>
  <td class="mono">${alphaApplied !== undefined ? esc(alphaApplied.toFixed(3)) : '—'}</td>
  <td class="mono">${provisionalTcf !== undefined ? esc(provisionalTcf.toFixed(4)) : '—'}</td>
  <td class="mono">${adjustment !== undefined ? esc((adjustment >= 0 ? '+' : '') + adjustment.toFixed(4)) : '—'}</td>
  <td class="mono">${esc(fmtTcf(score.newTcf, 'nhc'))}</td>
  <td>${esc(fmtPoints(score.points))}</td>
</tr>`;
    }).join('\n');

    const raceLabel = `Race ${fixtureRace.number ?? ri + 1}`;
    const headerLine = aggs.updateSuppressed
      ? `<strong>Rating update suppressed</strong> (finishers ${aggs.finisherCount} &lt; MinFin 3)`
      : `<strong>μ(S):</strong> ${aggs.sMean.toFixed(4)} &nbsp;
  <strong>σ(S):</strong> ${aggs.sStdev.toFixed(4)} &nbsp;
  <strong>extreme if S &gt; ${aggs.sHi.toFixed(4)} or &lt; ${aggs.sLo.toFixed(4)}</strong> (${aggs.extremeCount}) &nbsp;
  <strong>P50:</strong> ${aggs.p50.toFixed(6)}${aggs.w51 != null ? ` &nbsp; <strong>W51:</strong> ${aggs.w51.toFixed(6)}` : ''} &nbsp;
  <strong>Z51:</strong> ${aggs.realignmentFactor.toFixed(6)}`;

    return `<h2 style="margin-top:1.5em;">${esc(raceLabel)}</h2>
<div style="margin:0.4em 0 0.6em; color:#444; font-size:90%;">
  <strong>Gun time:</strong> ${esc(fixtureRace.startTime ?? '')} &nbsp;
  <strong>Finishers:</strong> ${aggs.finisherCount} &nbsp;
  <strong>CT<sub>avg</sub>:</strong> ${fmtSeconds(Math.round(aggs.ctAvg))} &nbsp;
  <strong>mean(TCF):</strong> ${aggs.meanTcf.toFixed(4)}
</div>
<div style="margin:0 0 0.6em; color:#444; font-size:90%;">${headerLine}</div>
<table>
<thead>
<tr>
  <th>Rank</th><th>Name</th><th>Sail #</th>
  <th>Finish time</th><th>ET</th><th>TCF<sub>applied</sub></th><th>CT</th>
  <th>Q</th><th>S</th><th>α</th><th>Z</th><th>adj</th><th>new TCF</th>
  <th>Points</th>
</tr>
</thead>
<tbody>
${rows}
</tbody>
</table>`;
  }).join('\n');

  const notesHtml = fixture.rrs_notes
    ? `<p style="font-style:italic; color:#444;">${esc(fixture.rrs_notes)}</p>`
    : '';

  const comments = extractComments(yamlSource);
  const commentsHtml = comments
    ? `<pre style="margin:0.6em 0 0; padding:0.5em; background:#fff; border:1px solid #ddd; font-size:0.95em; line-height:1.4; white-space:pre-wrap; overflow-x:auto;">${esc(comments)}</pre>`
    : '';

  const notesPara = fixture.notes
    ? `<pre style="margin:0.6em 0; padding:0.5em; background:#fff; border:1px solid #ddd; font-size:0.95em; line-height:1.4; white-space:pre-wrap;">${esc(fixture.notes.trim())}</pre>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta name="viewport" content="width=device-width">
<title>${esc(fixture.description)} — Sail Scoring</title>
<style>
body { font: 100% arial, helvetica, sans-serif; max-width: 1000px; margin: 40px auto; padding: 0 20px; color: #222; }
h1 { font-size: 1.4em; }
h2 { font-size: 1.1em; margin-top: 1.5em; border-bottom: 1px solid #ccc; padding-bottom: 0.2em; }
table { border-collapse: collapse; width: 100%; margin-top: 0.5em; font-size: 0.9em; }
td, th { text-align: left; padding: 5px 7px; border: 1px solid #ddd; }
th { background: #f5f5f0; font-weight: bold; }
tr:nth-child(even) { background: #fafafa; }
.mono { font-family: monospace; }
footer { margin-top: 3em; font-size: 0.9em; color: #999; border-top: 1px solid #eee; padding-top: 1em; }
</style>
</head>
<body>
<p><a href="../">&larr; All NHC examples</a></p>
<h1>${esc(fixture.description)}</h1>
${notesHtml}
<div style="margin:0.8em 0; padding:0.6em 1em; background:#f5f5f0; border:1px solid #ccc; font-size:90%;">
  <strong>Scoring system:</strong> NHC1 &nbsp;&nbsp;
  <strong>α (blend factor):</strong> ${fixture.fleet.alpha?.toFixed(2) ?? '—'}
</div>
${notesPara}
${commentsHtml}
${raceSections}
${renderStandingsTable(fixture)}
<footer><a href="https://sailscoring.ie">sailscoring.ie</a></footer>
</body>
</html>
`;
}

// ─── ECHO renderer ───────────────────────────────────────────────────────────

function generateEchoFixtureHtml(fixture: Fixture, yamlSource: string): string {
  if (!fixture.fleet || fixture.fleet.scoringSystem !== 'echo') {
    throw new Error(`Expected ECHO fleet, got ${fixture.fleet?.scoringSystem}`);
  }
  const { competitors, fleets, races, finishes, raceStarts, ratingOverrides, discardThresholds, codes } = buildFixtureInputs(fixture);

  const { fleetStandings } = calculateFleetStandings(
    fleets,
    competitors,
    races,
    finishes,
    {
      discardThresholds,
      codes,
      raceStarts,
      ratingOverrides,
    },
  );
  const fleetResult = fleetStandings[0];
  const echoRaceScoresByRaceId = fleetResult.echoRaceScoresByRaceId!;
  const echoAggregatesByRaceId = fleetResult.echoAggregatesByRaceId!;

  const competitorByIdMap = new Map(competitors.map((c) => [c.id, c]));

  const raceSections = fixture.races.map((fixtureRace, ri) => {
    const raceId = races[ri].id;
    const scores = echoRaceScoresByRaceId.get(raceId);
    const aggs = echoAggregatesByRaceId.get(raceId);
    if (!scores || !aggs) return '';

    const raceFinishes = finishes.filter((f) => f.raceId === raceId);
    const finishTimeByCompetitorId = new Map(
      raceFinishes.filter((f) => f.competitorId && f.finishTime).map((f) => [f.competitorId!, f.finishTime!]),
    );

    const sortedScores = [...scores.entries()].sort((a, b) => {
      const ra = a[1].rank ?? Infinity;
      const rb = b[1].rank ?? Infinity;
      if (ra !== rb) return ra - rb;
      return a[0].localeCompare(b[0]);
    });

    const rows = sortedScores.map(([cId, score]) => {
      const c = competitorByIdMap.get(cId)!;
      const finishTimeDisplay = finishTimeByCompetitorId.get(cId) ?? (score.resultCode ?? '—');
      const rankDisplay = score.rank !== null ? score.rank.toString() : '—';
      const courseEt = score.courseElapsedTime ?? score.elapsedTime;
      const reciprocalEt = courseEt != null && courseEt > 0 && score.resultCode == null
        ? 1 / courseEt
        : null;
      const pi = score.echo?.fairTcf;
      const adjustment = score.echo?.adjustment;
      return `<tr>
  <td>${esc(rankDisplay)}</td>
  <td>${esc(formatPrimaryNames(c.names))}</td>
  <td class="mono">${esc(c.sailNumber)}</td>
  <td class="mono">${esc(finishTimeDisplay)}</td>
  <td class="mono">${esc(fmtElapsed(score))}</td>
  <td class="mono">${reciprocalEt !== null ? reciprocalEt.toFixed(8) : '—'}</td>
  <td class="mono">${esc(fmtTcf(score.tcfApplied, 'echo'))}</td>
  <td class="mono">${esc(fmtSeconds(score.correctedTime))}</td>
  <td class="mono">${pi !== undefined ? esc(pi.toFixed(4)) : '—'}</td>
  <td class="mono">${adjustment !== undefined ? esc((adjustment >= 0 ? '+' : '') + adjustment.toFixed(4)) : '—'}</td>
  <td class="mono">${esc(fmtTcf(score.newTcf, 'echo'))}</td>
  <td>${esc(fmtPoints(score.points))}</td>
</tr>`;
    }).join('\n');

    const raceLabel = `Race ${fixtureRace.number ?? ri + 1}`;
    const suppressedNote = aggs.updateSuppressed
      ? ' &nbsp; <strong style="color:#a40">Rating update suppressed (fewer than 3 finishers)</strong>'
      : '';

    return `<h2 style="margin-top:1.5em;">${esc(raceLabel)}</h2>
<div style="margin:0.4em 0 0.6em; color:#444; font-size:90%;">
  <strong>Gun time:</strong> ${esc(fixtureRace.startTime ?? '')} &nbsp;
  <strong>α:</strong> ${aggs.alpha.toFixed(2)} &nbsp;
  <strong>Finishers:</strong> ${aggs.finisherCount} &nbsp;
  <strong>ΣH<sub>S</sub>:</strong> ${aggs.sumH.toFixed(3)} &nbsp;
  <strong>Σ(1/T<sub>E</sub>):</strong> ${aggs.sumReciprocalEt.toFixed(8)}${suppressedNote}
</div>
<table>
<thead>
<tr>
  <th>Rank</th><th>Name</th><th>Sail #</th>
  <th>Finish time</th><th>T<sub>E</sub></th><th>1/T<sub>E</sub></th>
  <th>Starting H</th><th>CT</th><th>PI</th><th>adj</th><th>New H</th>
  <th>Points</th>
</tr>
</thead>
<tbody>
${rows}
</tbody>
</table>`;
  }).join('\n');

  const notesHtml = fixture.rrs_notes
    ? `<p style="font-style:italic; color:#444;">${esc(fixture.rrs_notes)}</p>`
    : '';

  const comments = extractComments(yamlSource);
  const commentsHtml = comments
    ? `<pre style="margin:0.6em 0 0; padding:0.5em; background:#fff; border:1px solid #ddd; font-size:0.95em; line-height:1.4; white-space:pre-wrap; overflow-x:auto;">${esc(comments)}</pre>`
    : '';

  const notesPara = fixture.notes
    ? `<pre style="margin:0.6em 0; padding:0.5em; background:#fff; border:1px solid #ddd; font-size:0.95em; line-height:1.4; white-space:pre-wrap;">${esc(fixture.notes.trim())}</pre>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta name="viewport" content="width=device-width">
<title>${esc(fixture.description)} — Sail Scoring</title>
<style>
body { font: 100% arial, helvetica, sans-serif; max-width: 1100px; margin: 40px auto; padding: 0 20px; color: #222; }
h1 { font-size: 1.4em; }
h2 { font-size: 1.1em; margin-top: 1.5em; border-bottom: 1px solid #ccc; padding-bottom: 0.2em; }
table { border-collapse: collapse; width: 100%; margin-top: 0.5em; font-size: 0.9em; }
td, th { text-align: left; padding: 5px 7px; border: 1px solid #ddd; }
th { background: #f5f5f0; font-weight: bold; }
tr:nth-child(even) { background: #fafafa; }
.mono { font-family: monospace; }
footer { margin-top: 3em; font-size: 0.9em; color: #999; border-top: 1px solid #eee; padding-top: 1em; }
</style>
</head>
<body>
<p><a href="../">&larr; All ECHO examples</a></p>
<h1>${esc(fixture.description)}</h1>
${notesHtml}
<div style="margin:0.8em 0; padding:0.6em 1em; background:#f5f5f0; border:1px solid #ccc; font-size:90%;">
  <strong>Scoring system:</strong> ECHO &nbsp;&nbsp;
  <strong>α (blend factor):</strong> ${fixture.fleet.alpha?.toFixed(2) ?? '—'}
</div>
${notesPara}
${commentsHtml}
${raceSections}
${renderStandingsTable(fixture)}
<footer><a href="https://sailscoring.ie">sailscoring.ie</a></footer>
</body>
</html>
`;
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────

// ─── Sub-series renderer ─────────────────────────────────────────────────────

function generateSubSeriesFixtureHtml(fixture: Fixture, yamlSource: string): string {
  const notesHtml = fixture.rrs_notes
    ? `<p style="font-style:italic; color:#444;">${esc(fixture.rrs_notes)}</p>`
    : '';
  const comments = extractComments(yamlSource);
  const commentsHtml = comments
    ? `<pre style="margin:0.6em 0 0; padding:0.5em; background:#fff; border:1px solid #ddd; font-size:0.95em; line-height:1.4; white-space:pre-wrap;">${esc(comments)}</pre>`
    : '';
  const sysLabel = (fixture.fleet?.scoringSystem ?? 'scratch').toUpperCase();

  // One standings table per block. Race columns are numbered within the
  // block (a "Spring Race 3", not the series-wide race number), matching
  // how sub-series standings are displayed and published.
  const blockSections = (fixture.expected.subSeries ?? []).map((block) => {
    const inBlock = (r: Fixture['races'][number]) =>
      r.subSeries === block.name || (Array.isArray(r.subSeries) && r.subSeries.includes(block.name));
    const blockRaceCount = fixture.races.filter(inBlock).length;
    const raceHeaders = Array.from({ length: blockRaceCount }, (_, i) => `R${i + 1}`);
    // A block with its own discard rule says so above its table.
    const own = fixture.subSeriesConfig?.find((c) => c.name === block.name)?.discards;
    const ownRule = own
      ? `<p style="margin:0.4em 0 0; font-size:90%;"><strong>${esc(block.name)} discards:</strong> ${esc(subSeriesDiscardSummary(own))}</p>`
      : '';
    return ownRule + renderExpectedStandingsTable(fixture, block.standings, raceHeaders, `${block.name} standings`);
  }).join('\n');
  // A fixture that checks the whole series as well shows it first, so the
  // blocks can be read against it.
  const seriesSection = fixture.expected.standings
    ? renderExpectedStandingsTable(
        fixture,
        fixture.expected.standings,
        fixture.races.map((r) => `R${r.number}`),
        'Series standings',
      ) + '\n'
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta name="viewport" content="width=device-width">
<title>${esc(fixture.description)} — Sail Scoring</title>
<style>
body { font: 100% arial, helvetica, sans-serif; max-width: 900px; margin: 40px auto; padding: 0 20px; color: #222; }
h1 { font-size: 1.4em; }
h2 { font-size: 1.1em; margin-top: 1.5em; border-bottom: 1px solid #ccc; padding-bottom: 0.2em; }
table { border-collapse: collapse; width: 100%; margin-top: 0.5em; }
td, th { text-align: left; padding: 6px 8px; border: 1px solid #ddd; }
th { background: #f5f5f0; font-weight: bold; }
tr:nth-child(even) { background: #fafafa; }
.mono { font-family: monospace; }
footer { margin-top: 3em; font-size: 0.9em; color: #999; border-top: 1px solid #eee; padding-top: 1em; }
</style>
</head>
<body>
<p><a href="../">&larr; All sub-series examples</a></p>
<h1>${esc(fixture.description)}</h1>
${notesHtml}
<div style="margin:0.8em 0; padding:0.6em 1em; background:#f5f5f0; border:1px solid #ccc; font-size:90%;">
  <strong>Scoring system:</strong> ${esc(sysLabel)} &middot;
  <strong>Discards:</strong> ${esc(discardSummary(fixture.series))}
</div>
${commentsHtml}
${seriesSection}${blockSections}
<footer><a href="https://sailscoring.ie">sailscoring.ie</a></footer>
</body>
</html>
`;
}

function generateFixtureHtml(fixture: Fixture, yamlSource: string): string {
  if (fixture.expected.subSeries) return generateSubSeriesFixtureHtml(fixture, yamlSource);
  const sys = fixture.fleet?.scoringSystem ?? 'scratch';
  if (sys === 'nhc') return generateNhcFixtureHtml(fixture, yamlSource);
  if (sys === 'echo') return generateEchoFixtureHtml(fixture, yamlSource);
  if (isFixedRatingFixture(sys)) return generateHandicapFixtureHtml(fixture, yamlSource);
  return generateScratchFixtureHtml(fixture, yamlSource);
}

// ─── Split-fleet renderer (qualifying / final series) ───────────────────────

const STAGE_ORDER: Record<StoredStage, number> = { qualifying: 0, final: 1, repechage: 2, medal: 3 };
const STAGE_PREFIX: Record<StoredStage, string> = { qualifying: 'Q', final: 'F', repechage: 'R', medal: 'M' };

/** Fleet-colour tints so the preview reads like a published split-fleet result. */
const FLEET_TINT: Record<string, string> = {
  Yellow: '#fff3bf', Blue: '#d0ebff', Red: '#ffd6d6', Green: '#d3f9d8',
  Gold: '#ffec99', Silver: '#e9ecef', Bronze: '#ffd8a8', Emerald: '#c3fae8',
  Medal: '#ffe066',
};

function generateSplitFleetFixtureHtml(fixture: SplitFleetFixture, yamlSource: string): string {
  const { data, rounds: resolvedRounds } = buildSplitFleet(fixture);
  const rows = splitFleetStandings(data);
  const fleetName = new Map(data.fleets.map((f) => [f.id, f.name]));

  // How each round's fleets were formed (seeding, reassignment, split, …).
  const assignmentsHtml = resolvedRounds.length
    ? `<h2>Fleet assignments</h2>
<table>
<thead><tr><th>Round</th><th>How assigned</th><th>Fleets</th></tr></thead>
<tbody>
${resolvedRounds.map((r) => {
      const stageLabel =
        r.stage === 'qualifying'
          ? `Qualifying (from ${STAGE_PREFIX.qualifying}${r.from})`
          : r.stage === 'final'
            ? 'Final split'
            : r.stage === 'repechage'
              ? 'Repêchage'
              : 'Medal';
      const fleetsCell = Object.entries(r.computed)
        .map(([name, sails]) => {
          const tint = FLEET_TINT[name] ?? '#fff';
          return `<span style="background:${tint};padding:0 4px;border-radius:3px;">${esc(name)}: ${esc(sails.join(', '))}</span>`;
        })
        .join('&nbsp; ');
      return `<tr><td>${esc(stageLabel)}</td><td>${esc(r.method)}</td><td>${fleetsCell}</td></tr>`;
    }).join('\n')}
</tbody>
</table>`
    : '';

  // Column set: one per logical race, ordered qualifying → final → medal.
  const colKeys = new Map<string, { stage: StoredStage; n: number }>();
  for (const r of rows) {
    for (const c of r.cells) colKeys.set(`${c.stage}:${c.stageRaceNumber}`, { stage: c.stage, n: c.stageRaceNumber });
  }
  const columns = [...colKeys.values()].sort(
    (a, b) => STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage] || a.n - b.n,
  );

  const cellHtml = (row: (typeof rows)[number], col: { stage: StoredStage; n: number }): string => {
    const c = row.cells.find((x) => x.stage === col.stage && x.stageRaceNumber === col.n);
    if (!c) return '<td></td>';
    const tint = FLEET_TINT[fleetName.get(c.fleetId) ?? ''] ?? '#fff';
    const text = `${c.points}${c.code ? ` ${c.code}` : ''}`;
    const inner = c.discarded ? `(${esc(text)})` : esc(text);
    const styles = [`background:${c.counts ? tint : '#f8f9fa'}`, 'text-align:center'];
    if (!c.counts) styles.push('color:#adb5bd');
    if (!c.discardable) styles.push('font-weight:bold'); // never excluded
    const into = c.stage === 'final' ? 'final series' : 'medal races';
    const title = c.counts
      ? c.carriedTransform
        ? ` title="score carried into the ${into}"`
        : ''
      : c.carriedTransform
        ? ` title="score carried into the ${into} — counts once one of its races is completed"`
        : c.superseded
          ? ' title="replaced by the carried score"'
          : ' title="does not yet count — race incomplete across fleets"';
    return `<td style="${styles.join(';')}"${title}>${inner}</td>`;
  };

  const table = (title: string, tableRows: typeof rows): string => {
    const head = columns.map((c) => `<th>${esc(stageRaceLabel(data.config, c.stage, c.n))}</th>`).join('');
    const body = tableRows.map((row) => {
      const name = row.competitor.names.join(' & ');
      const medalBadge = row.medal
        ? ` <span style="font-size:0.8em;color:#b8860b;border:1px solid #b8860b;border-radius:3px;padding:0 3px;">medal${
            row.promotedVia === 'repechage' ? ' · via repêchage' : row.promotedVia === 'cut-ranking' ? ' · promoted' : ''
          }</span>`
        : '';
      return `<tr>
  <td>${row.unranked ? '' : row.rank}</td>
  <td class="mono">${esc(row.competitor.sailNumber)}</td>
  <td>${esc(name)}${medalBadge}</td>
  ${columns.map((c) => cellHtml(row, c)).join('\n  ')}
  <td style="text-align:right">${row.unranked ? '' : row.total}</td>
  <td style="text-align:right;font-weight:bold">${row.unranked ? '' : row.net}</td>
</tr>`;
    }).join('\n');
    return `<h2>${esc(title)}</h2>
<table>
<thead><tr><th>Rank</th><th>Sail</th><th>Helm</th>${head}<th>Total</th><th>Nett</th></tr></thead>
<tbody>
${body}
</tbody>
</table>`;
  };

  // Tiered tables per final fleet (Gold, Silver…) if the split happened;
  // otherwise one combined qualifying table (the no-split case).
  const finalFleets = fixture.config.finalFleets ?? [];
  const splat = rows.some((r) => r.finalFleetId);
  const perFleet = rows.some((r) => r.rankedInFleetId);
  let tables: string;
  if (perFleet) {
    // Each fleet ranked on its own: the medal boats as a list of their own,
    // then one table per fleet.
    const medalRows = rows.filter((r) => r.medal);
    tables = [
      medalRows.length ? table('Medal fleet', medalRows) : '',
      ...fixture.config.qualifyingFleets.map((name) => {
        const fleetRows = rows.filter(
          (r) => !r.medal && r.rankedInFleetId && fleetName.get(r.rankedInFleetId) === name,
        );
        return fleetRows.length ? table(name, fleetRows) : '';
      }),
    ]
      .filter(Boolean)
      .join('\n');
  } else if (splat && finalFleets.length) {
    tables = finalFleets
      .map((name) => {
        const fleetRows = rows.filter((r) => r.finalFleetId && fleetName.get(r.finalFleetId) === name);
        return fleetRows.length ? table(`${name} fleet`, fleetRows) : '';
      })
      .filter(Boolean)
      .join('\n');
  } else {
    tables = table('Standings', rows);
  }

  // The repêchage: one table per repêchage fleet, over its own races alone.
  const repechageHtml = repechageStandings(data)
    .map((t) => {
      const cols = [...new Set(t.rows.flatMap((r) => r.cells.map((c) => c.stageRaceNumber)))].sort((a, b) => a - b);
      const body = t.rows
        .map((r) => {
          const cells = cols
            .map((n) => {
              const c = r.cells.find((x) => x.stageRaceNumber === n);
              return c ? `<td style="text-align:center">${esc(`${c.points}${c.code ? ` ${c.code}` : ''}`)}</td>` : '<td></td>';
            })
            .join('');
          const badge = r.promoted ? ' <span style="font-size:0.8em;color:#b8860b;">promoted</span>' : '';
          return `<tr><td>${r.rank}</td><td class="mono">${esc(r.competitor.sailNumber)}</td><td>${esc(r.competitor.names.join(' & '))}${badge}</td>${cells}<td style="text-align:right;font-weight:bold">${r.net}</td></tr>`;
        })
        .join('\n');
      return `<h2>${esc(fleetName.get(t.fleetId) ?? 'Repêchage')}</h2>
<table>
<thead><tr><th>Rank</th><th>Sail</th><th>Helm</th>${cols.map((n) => `<th>${STAGE_PREFIX.repechage}${n}</th>`).join('')}<th>Nett</th></tr></thead>
<tbody>
${body}
</tbody>
</table>`;
    })
    .join('\n');

  const p = fixture.provenance;
  const scenarios = p.scenarios?.length ? ` &middot; ${p.scenarios.join(', ')}` : '';
  const link = (label: string, target?: string) =>
    target ? (/^https?:/.test(target) ? `<a href="${esc(target)}">${label}</a>` : `${label} (<code>${esc(target)}</code>)`) : '';
  const provLinks = [link('SI', p.si), link('results', p.results)].filter(Boolean).join(' &middot; ');
  const medal = fixture.config.medal;
  const configSummary = [
    `${fixture.config.qualifyingFleets.length} qualifying fleets`,
    finalFleets.length ? `→ ${finalFleets.join('/')}` : 'no split',
    `discards: ${discardThresholdsSummary(fixture.config.discardThresholds.map((t) => ({ minRaces: t.minRaces, discardCount: t.discardCount })))}`,
    medal ? `medal race ×${medal.multiplier}` : null,
  ].filter(Boolean).join(' &middot; ');

  const notesHtml = fixture.notes
    ? `<pre style="margin:0.8em 0;padding:0.6em;background:#f8f9fa;border:1px solid #e0e0e0;white-space:pre-wrap;line-height:1.5;font-size:0.9em;">${esc(fixture.notes.trim())}</pre>`
    : '';
  const specBanner = fixture.runnable
    ? ''
    : `<p style="padding:0.6em 1em;background:#fff3cd;border:1px solid #ffe69c;"><strong>Specification (not yet implemented).</strong> ${esc(fixture.reason ?? '')}</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta name="viewport" content="width=device-width">
<title>${esc(fixture.description)} — Sail Scoring</title>
<style>
body { font: 100% arial, helvetica, sans-serif; max-width: 960px; margin: 40px auto; padding: 0 20px; color: #222; }
h1 { font-size: 1.4em; margin-bottom: 0.2em; }
h2 { font-size: 1.05em; margin: 1.6em 0 0.3em; }
p { line-height: 1.6; }
table { border-collapse: collapse; width: 100%; margin-top: 0.4em; font-size: 0.92em; }
td, th { padding: 5px 7px; border: 1px solid #ddd; }
th { background: #f5f5f0; }
.mono { font-family: monospace; }
code { background: #f1f3f5; padding: 0 3px; }
footer { margin-top: 3em; font-size: 0.9em; color: #999; border-top: 1px solid #eee; padding-top: 1em; }
</style>
</head>
<body>
<p><a href="../">&larr; All split-fleet examples</a></p>
<h1>${esc(fixture.description)}</h1>
<p style="color:#555;">${esc(p.class)} ${p.year} — ${esc(p.event)} &middot; <strong>${esc(p.code)}</strong>${scenarios}${provLinks ? ` &middot; ${provLinks}` : ''}</p>
${specBanner}
<div style="margin:0.6em 0;padding:0.5em 1em;background:#f5f5f0;border:1px solid #ccc;font-size:90%;">${configSummary}</div>
${notesHtml}
${assignmentsHtml}
${tables}${repechageHtml ? `\n${repechageHtml}` : ''}
<footer><a href="https://sailscoring.ie">sailscoring.ie</a></footer>
</body>
</html>
`;
}

// ─── Index generation ────────────────────────────────────────────────────────

const CATEGORY_META: Record<string, { title: string; intro: string }> = {
  'split-fleets': {
    title: 'Split-fleet series (qualifying / final)',
    intro: 'Championship scoring where a large entry races in qualifying fleets, then\n  splits into Gold/Silver/Bronze for a final series on one continuous points\n  line — the RRS Appendix LE Addendum C format. Each example is drawn from a\n  real ILCA/Optimist/… championship (see its provenance line) and shows the\n  combined, fleet-tinted standings a scorer would publish; medal-race points\n  are doubled and shown in bold. See docs/design/split-fleets/format-survey.md.',
  },
  scratch: {
    title: 'Scratch racing',
    intro: "Position-based scoring with no handicap. Each boat's score in a race equals\n  its finishing position. Series score is the sum of race scores; lowest wins.",
  },
  fleets: {
    title: 'Fleets',
    intro: 'Multi-fleet series where competitors are grouped into fleets and scored\n  independently. The penalty point base N is the fleet size, not the total\n  series entries — a DNC in a fleet of 3 scores 4, not the series total plus one.',
  },
  codes: {
    title: 'Result codes',
    intro: 'Scoring behaviour for result codes: position-replacing codes (DNS, DNF, DSQ,\n  OCS, UFD, BFD, RET, NSC, DNC, DNE) and non-discardable penalties. Point\n  values and discard eligibility are governed by RRS Appendix A5 and Rule 30.',
  },
  'high-point': {
    title: 'High-point scoring',
    intro: "Series scored high point rather than RRS Appendix A's low point: a boat\n  scores for the boats she beats, a race she misses scores 0, and the highest\n  total wins. Boats beaten scores n + 1 − place (plus 1 for coming to the start,\n  HalSail's HP scoring); CHIPS3 is ISORA's formula. n is the boats in the\n  fleet's race whose result counts toward the fleet size. Each example checks\n  numbers Bray Sailing Club or ISORA published.",
  },
  discards: {
    title: 'Discards',
    intro: "How many races each boat drops from its series score (RRS A2.1), stated\n  as the number of races that count. The allowance is worked out per fleet,\n  from the races that fleet sailed; among equal scores the earliest race is\n  discarded first.",
  },
  'tcc-handicap': {
    title: 'TCC handicap scoring (IRC / PY)',
    intro: 'Time-on-time corrected scoring using a Time Correction Factor (TCF).\n  IRC boats use TCC directly; PY boats derive TCF = 1000 ÷ PY number.\n  Boats rank by lowest corrected time (CT = ET × TCF); penalty codes are unchanged.',
  },
  nhc: {
    title: 'NHC progressive handicap',
    intro: 'Progressive handicap (NHC1): each boat’s TCF is updated after every race\n  based on its finish, so fast boats acquire higher TCFs and slow boats lower\n  ones. Race N+1 uses race N’s updated TCF. The blend factor α controls how\n  quickly the TCF responds to each race’s result.',
  },
  'race-options': {
    title: 'Per-race scoring options',
    intro: 'How much a particular race counts, as a NoR or SI may specify it: a race\n  marked "must count" is never discarded, a race marked "discard first" is\n  taken before any other when discards are selected, and a weighting makes a\n  race count for more or less than one (×2 for a trophy race, ×0.5 for a\n  lesser one). Weighting a race up does not protect it from discard — an SI\n  that wants both says both — and the weighted score is the one discard\n  selection and the RRS A8.1 tie-break compare.',
  },
  'sub-series': {
    title: 'Sub-series',
    intro: 'Named blocks of races inside one series, each scored independently — its\n  own standings, discards (the series discard rule applied to the block’s race\n  count), and entrants (a boat with no result other than DNC across a block\n  isn’t an entrant in it). Progressive handicaps chain across block boundaries\n  unchanged.',
  },
  entries: {
    title: 'Entries',
    intro: 'Which boats on the competitor list are entrants, and so are scored and\n  counted toward the RRS A5.2 entry total that DNC/DNF points are based on.\n  A boat excluded by the scorer is on the list but is not an entrant: it is\n  scored in no race (boats behind it move up a place), sits on no standings\n  table, and lowers every other boat’s DNC by one — exactly as Sailwave’s\n  Exclude flag behaves.',
  },
  echo: {
    title: 'ECHO progressive handicap',
    intro: 'ECHO (Echo Handicapping System): the Irish national progressive performance\n  handicap, used for cruiser racing across Ireland. Each boat’s handicap is\n  blended with its Performance Index (PI) after every race. Default α = 0.25\n  for club racing; 0.50 for regattas. Reference: Irish Sailing 2022 ECHO Guide\n  for Clubs.',
  },
};

const BASE_CSS = `body { font: 100% arial, helvetica, sans-serif; max-width: 700px; margin: 40px auto; padding: 0 20px; color: #222; }
h1 { font-size: 1.6em; margin-bottom: 0.2em; }
p { line-height: 1.6; color: #444; }
h2 { font-size: 1.1em; margin: 2em 0 0.4em; border-bottom: 1px solid #ccc; padding-bottom: 0.2em; }
ul { margin: 0; padding: 0 0 0 1.2em; }
li { margin: 0.4em 0; }
a { color: #336; }
footer { margin-top: 3em; font-size: 0.9em; color: #999; border-top: 1px solid #eee; padding-top: 1em; }`;

const TABLE_CSS = `table { border-collapse: collapse; width: 100%; margin-top: 0.5em; }
td, th { text-align: left; padding: 6px 8px; border: 1px solid #ddd; vertical-align: top; }
th { background: #f5f5f0; font-weight: bold; }
tr:nth-child(even) { background: #fafafa; }`;

function generateCategoryIndex(
  categoryDir: string,
  fixtures: Array<{ yamlPath: string; description: string }>,
): string {
  const dirName = basename(categoryDir);
  const meta = CATEGORY_META[dirName] ?? { title: dirName, intro: '' };

  const rows = fixtures
    .map((f, i) => {
      const htmlFile = basename(f.yamlPath).replace(/\.yaml$/, '.html');
      return `<tr>\n  <td>${i + 1}</td>\n  <td><a href="${htmlFile}">${esc(f.description)}</a></td>\n</tr>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta name="viewport" content="width=device-width">
<title>${esc(meta.title)} — Sail Scoring Worked Examples</title>
<style>
${BASE_CSS}
${TABLE_CSS}
</style>
</head>
<body>
<p><a href="../">&larr; All examples</a></p>
<h1>${esc(meta.title)}</h1>
<p>
  ${meta.intro}
</p>

<h2>Examples</h2>
<table>
<thead>
<tr><th>#</th><th>Scenario</th></tr>
</thead>
<tbody>
${rows}
</tbody>
</table>

<footer>
  <a href="https://sailscoring.ie">sailscoring.ie</a>
</footer>
</body>
</html>
`;
}

function generateRootIndex(categories: Array<{ dirName: string; title: string }>): string {
  const sections = categories
    .map(
      ({ dirName, title }) =>
        `<h2>${esc(title)}</h2>\n<ul>\n  <li><a href="${dirName}/">Browse all ${esc(title.toLowerCase())} examples</a></li>\n</ul>`,
    )
    .join('\n\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta name="viewport" content="width=device-width">
<title>Sail Scoring — Worked Examples</title>
<style>
${BASE_CSS}
</style>
</head>
<body>
<h1>Sail Scoring — Worked Examples</h1>
<p>
  Each example specifies a complete scoring scenario — fleet, races, finishes, and
  expected standings — and shows the arithmetic. They exist so that experienced
  scorers can verify that the scoring engine produces results consistent with
  the Racing Rules of Sailing.
</p>

${sections}

<footer>
  <a href="https://sailscoring.ie">sailscoring.ie</a>
</footer>
</body>
</html>
`;
}

// ─── Main ────────────────────────────────────────────────────────────────────

const fixtureDir = join(__dirname, '../tests/fixtures/scoring');
const yamlFiles = readdirSync(fixtureDir, { recursive: true, encoding: 'utf-8' })
  .filter((f) => f.endsWith('.yaml'))
  .map((f) => join(fixtureDir, f))
  .sort();

const byCategory = new Map<string, Array<{ yamlPath: string; description: string }>>();
let htmCount = 0;

for (const yamlPath of yamlFiles) {
  const yamlSource = readFileSync(yamlPath, 'utf-8');
  const parsed = parseYaml(yamlSource) as Record<string, unknown>;
  // Split-fleet fixtures carry `stages`; the unified scoring fixtures carry
  // top-level `races` and dispatch on fleet.scoringSystem.
  const html = 'stages' in parsed
    ? generateSplitFleetFixtureHtml(parsed as unknown as SplitFleetFixture, yamlSource)
    : generateFixtureHtml(parsed as unknown as Fixture, yamlSource);
  const outPath = yamlPath.replace(/\.yaml$/, '.html');
  writeFileSync(outPath, html, 'utf-8');
  console.log(`  ${basename(outPath)}`);
  htmCount++;

  const categoryDir = dirname(yamlPath);
  if (!byCategory.has(categoryDir)) byCategory.set(categoryDir, []);
  byCategory.get(categoryDir)!.push({ yamlPath, description: parsed.description as string });
}

const categories: Array<{ dirName: string; title: string }> = [];
for (const [categoryDir, fixtures] of [...byCategory.entries()].sort()) {
  const dirName = basename(categoryDir);
  const indexHtml = generateCategoryIndex(categoryDir, fixtures);
  writeFileSync(join(categoryDir, 'index.html'), indexHtml, 'utf-8');
  console.log(`  ${dirName}/index.html`);
  categories.push({ dirName, title: (CATEGORY_META[dirName] ?? { title: dirName }).title });
}

const rootIndexHtml = generateRootIndex(categories);
writeFileSync(join(fixtureDir, 'index.html'), rootIndexHtml, 'utf-8');
console.log(`  index.html`);

const indexCount = categories.length + 1;
console.log(`\nGenerated ${htmCount} fixture preview${htmCount !== 1 ? 's' : ''} and ${indexCount} index file${indexCount !== 1 ? 's' : ''}.`);
