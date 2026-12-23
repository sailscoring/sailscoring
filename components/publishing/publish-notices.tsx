'use client';

import type { FtpPublishOutcome, UnscoredRaceNote } from '@/lib/types';
import { describeHeldRaces, formatNameList } from './publish-format';
import type { Publication } from './use-publication';

/** The races holding the ticked pages, and the one decision that gets past
 *  them: the refusal, before the button rather than after it. */
export function HeldRacesNotice({ pub }: { pub: Publication }) {
  const { allowUnscored, heldNow, setAllowUnscored, series } = pub;
  if (heldNow.length === 0) return null;
  return (
    <div className="space-y-2 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2">
      <p className="text-sm text-destructive">
        {describeHeldRaces(heldNow, series.orcScoringOptions).join(' ')} Enter the course, change the
        race&apos;s scoring option, or publish the races that are scored.
      </p>
      <label className="flex items-start gap-2 text-sm text-destructive">
        <input
          type="checkbox"
          checked={allowUnscored}
          onChange={(e) => setAllowUnscored(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0"
        />
        <span>
          Publish without {formatNameList([...new Set(heldNow.map((u) => u.raceLabel))])}. The pages
          say the race is waiting for its course.
        </span>
      </label>
    </div>
  );
}

/** Said plainly where there is nothing to decide: these races are not in the
 *  results yet. */
export function NotScoredYet({ held, className }: { held: UnscoredRaceNote[]; className?: string }) {
  const races = [...new Set(held.map((race) => race.raceLabel))];
  if (races.length === 0) return null;
  return (
    <p className={`text-destructive ${className ?? ''}`}>
      {formatNameList(races)} {races.length === 1 ? 'isn’t' : 'aren’t'} scored yet: waiting for the course.
    </p>
  );
}

/** Which pages also go to the club's own site, and how the last publish
 *  fared there. */
export function FtpPublishNote({ pub }: { pub: Publication }) {
  const { ftpHostLabel, ftpOutcome, ftpPageNames, ftpServerMissing, outcomeLabel } = pub;
  if (ftpOutcome) return <FtpOutcomeNote outcome={ftpOutcome} label={outcomeLabel} />;
  if (ftpPageNames.length === 0) return null;
  return (
    <p
      className={`text-xs ${ftpServerMissing ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}
      data-testid="ftp-publish-hint"
    >
      {ftpServerMissing
        ? `${formatNameList(ftpPageNames)} ${ftpPageNames.length === 1 ? 'has' : 'have'} a path on your website, but no FTP server is chosen. Pick one under Your website on the Publishing tab.`
        : `Publishing ${formatNameList(ftpPageNames)} also uploads ${ftpPageNames.length === 1 ? 'it' : 'them'} to ${ftpHostLabel}.`}
    </p>
  );
}

/**
 * How a publish fared on the club's own site. The publication itself stands
 * whatever this says — so a failure reads as what's missing from the club's
 * site, and publishing again is the retry.
 */
function FtpOutcomeNote({
  outcome,
  label,
}: {
  outcome: FtpPublishOutcome;
  label: (p: { fleetName: string; subSeriesName?: string }) => string;
}) {
  const names = (ps: { fleetName: string; subSeriesName?: string }[]) => formatNameList(ps.map(label));
  const missing = [...(outcome.failed ? [outcome.failed] : []), ...outcome.notAttempted];
  return (
    <div className="space-y-1 text-sm" data-testid="ftp-outcome">
      {outcome.uploaded.length > 0 && (
        <p className="text-green-700 dark:text-green-400">
          Uploaded {names(outcome.uploaded)} to {outcome.host}.
        </p>
      )}
      {outcome.host === null && missing.length > 0 && (
        <p className="text-destructive">
          Not uploaded to your website: no FTP server is chosen for this series. Pick one
          under Your website on the Publishing tab, then publish again.
        </p>
      )}
      {outcome.failed && (
        <p className="text-destructive">
          Couldn&apos;t upload {label(outcome.failed)} to {outcome.host}: {outcome.failed.error}.{' '}
          {missing.length === 1
            ? 'It is published here but not on your website.'
            : `${names(missing)} are published here but not on your website.`}{' '}
          To retry, publish {missing.length === 1 ? 'it' : 'them'} again from the Publishing tab.
        </p>
      )}
      {outcome.unmapped.length > 0 && (
        <p className="text-xs text-muted-foreground">
          No path on your website for {names(outcome.unmapped)}, so{' '}
          {outcome.unmapped.length === 1 ? 'it stays' : 'they stay'} here only.
        </p>
      )}
    </div>
  );
}
