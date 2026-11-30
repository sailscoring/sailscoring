'use client';

import { useRef, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useNotice } from '@/components/notice';
import { useGenerateRaces } from '@/hooks/use-races';
import { log } from '@/lib/debug';
import {
  adjustRaceDay,
  canAdjustRaceDay,
  checkGenerateInputs,
  generateRaceSchedule,
  MAX_GENERATED_RACES,
  MAX_RACES_PER_DAY,
  nextRaceDate,
  planGeneratedRaces,
  REPEAT_INTERVAL_DAYS,
  skipRaceDay,
  totalRaces,
  weekdayPlural,
  type GenerateField,
  type RaceDay,
  type RepeatInterval,
} from '@/lib/race-schedule';
import type { Race, Series } from '@/lib/types';
import { describeWriteFailure } from '@/lib/write-failure';

/**
 * "Add multiple races": a run of races on a fixed cadence, one or several
 * each day, previewed as a list of days the scorer can change or skip before
 * anything is created.
 *
 * The page remounts it (by `key`) each time it opens, so it always opens on
 * the defaults, dated the way a single added race would be.
 */
export function GenerateRacesDialog({
  seriesId,
  series,
  races,
  open,
  onOpenChange,
}: {
  seriesId: string;
  series: Series | null | undefined;
  races: Race[] | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { dismissError } = useNotice();
  const generateRaces = useGenerateRaces(seriesId);
  // Seeded the same way a single added race is dated, so a series with a
  // start date opens the dialog ready to generate from it.
  const [genStartDate, setGenStartDate] = useState(() => nextRaceDate(series, races ?? []));
  const [genInterval, setGenInterval] = useState<RepeatInterval>('weekly');
  const [genRacesPerDay, setGenRacesPerDay] = useState('1');
  // Per-day edits to the previewed schedule, tagged with the inputs they were
  // made against: once any of those inputs changes the schedule is generated
  // afresh and the edits no longer apply.
  const [genEdits, setGenEdits] = useState<{ key: string; days: RaceDay[] } | null>(null);
  const [genMode, setGenMode] = useState<'count' | 'until'>('count');
  const [genCount, setGenCount] = useState('8');
  const [genUntilDate, setGenUntilDate] = useState('');
  const [genName, setGenName] = useState('');
  const [genStartTime, setGenStartTime] = useState('');
  const [genError, setGenError] = useState('');
  // Which control the generator's error belongs to, so it can be marked and
  // brought back into view — the dialog body scrolls, and an error rendered
  // at the bottom of it is below the fold once a date preview is showing.
  const [genErrorField, setGenErrorField] = useState<GenerateField | null>(null);
  const genFieldRefs = useRef<Partial<Record<GenerateField, HTMLInputElement | null>>>({});

  const startSequence = series?.defaultStartSequence;
  const hasStartSequence = startSequence && startSequence.length > 0;
  // Whether the first-start-time field applies.
  const genUsesStartTime = Boolean(series?.scoringMode === 'handicap' && hasStartSequence);
  // More than one race a day turns the count into a count of days, and the
  // preview into one row per day; at one a day the dialog reads as it always
  // has. An unparseable entry is treated as one so the label doesn't flicker
  // while the field is being retyped.
  const genPerDay = Number(genRacesPerDay);
  const genMultiPerDay = Number.isFinite(genPerDay) && genPerDay > 1;
  const genSchedule = genStartDate
    ? generateRaceSchedule({
        startDate: genStartDate,
        intervalDays: REPEAT_INTERVAL_DAYS[genInterval],
        racesPerDay: genPerDay,
        count: genMode === 'count' ? Number(genCount) : undefined,
        untilDate: genMode === 'until' ? genUntilDate || undefined : undefined,
      })
    : [];
  const genInputsKey = JSON.stringify([
    genStartDate, genInterval, genRacesPerDay, genMode, genCount, genUntilDate,
  ]);
  const genEdited = genEdits !== null && genEdits.key === genInputsKey;
  // The days the dialog will create: the generated run, as edited.
  const genDays = genEdited ? genEdits.days : genSchedule;
  const genRaceTotal = totalRaces(genDays);
  const genSeveralADay = genMultiPerDay || genDays.some((day) => day.races > 1);
  const existingCount = races?.length ?? 0;
  // An edit to the previewed days, tagged with the inputs it was made against.
  const editGenDays = (days: RaceDay[]) => {
    setGenEdits({ key: genInputsKey, days });
    clearGenError();
  };
  // Race numbers run on across the days, so an edited day renumbers every
  // day after it.
  const genDayRows = genDays.map((day, i) => {
    const first = existingCount + 1 + totalRaces(genDays.slice(0, i));
    return { ...day, first, last: first + day.races - 1 };
  });
  const genCountLabel = genMultiPerDay ? 'Number of race days' : 'Number of races';
  // Racing every day falls on every weekday, so there's none to name.
  const genWeekday = genInterval === 'daily' ? null : weekdayPlural(genStartDate);

  // Fail the generator at a named control: the message renders above the
  // footer, outside the scroll region, and the control it belongs to is
  // marked invalid and focused — which scrolls it back into view.
  function failGen(message: string, field: GenerateField) {
    setGenError(message);
    setGenErrorField(field);
    genFieldRefs.current[field]?.focus();
  }

  function clearGenError() {
    setGenError('');
    setGenErrorField(null);
  }

  async function handleGenerate() {
    if (generateRaces.isPending) return;
    const checked = checkGenerateInputs({
      startDate: genStartDate,
      usesStartTime: genUsesStartTime,
      startTime: genStartTime,
      racesPerDay: genPerDay,
      mode: genMode,
      generatedDays: genSchedule.length,
      days: genDays.length,
    });
    if (!checked.ok) {
      failGen(checked.message, checked.field);
      return;
    }
    const { races: newRaces, starts } = planGeneratedRaces({
      days: genDays,
      seriesId,
      existingCount,
      name: genName.trim() || null,
      startSequence,
      startTime: checked.startTime,
    });
    log('races', 'generating', { count: newRaces.length, starts: starts.length });
    try {
      await generateRaces.mutateAsync({ races: newRaces, starts });
    } catch (err) {
      // Same as the New race dialog: the generator stays open, so its own
      // error line is the place to say why, not the banner behind it.
      dismissError(err);
      failGen(describeWriteFailure(err), 'date');
      return;
    }
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onOpenChange(false); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add multiple races</DialogTitle>
          <DialogDescription>
            Generate a run of races on a fixed cadence, one or several each
            day. Change any day’s races or skip it in the list before
            creating them; afterwards each is an ordinary race.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[60dvh] space-y-4 overflow-y-auto pr-1">
          <div className="space-y-1.5">
            <Label htmlFor="genStartDate">{genMultiPerDay ? 'First race day' : 'First race date'}</Label>
            <Input
              id="genStartDate"
              type="date"
              ref={(el) => { genFieldRefs.current.date = el; }}
              aria-invalid={genErrorField === 'date'}
              value={genStartDate}
              onChange={(e) => { setGenStartDate(e.target.value); clearGenError(); }}
              autoFocus
            />
            {genWeekday && (
              <p className="text-xs text-muted-foreground">Races fall on {genWeekday}.</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="genInterval">Repeat</Label>
            <select
              id="genInterval"
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={genInterval}
              onChange={(e) => setGenInterval(e.target.value as RepeatInterval)}
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="fortnightly">Fortnightly</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="genRacesPerDay">Races each day</Label>
            <Input
              id="genRacesPerDay"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_RACES_PER_DAY}
              className="w-24"
              value={genRacesPerDay}
              ref={(el) => { genFieldRefs.current.perDay = el; }}
              aria-invalid={genErrorField === 'perDay'}
              onChange={(e) => { setGenRacesPerDay(e.target.value); clearGenError(); }}
            />
          </div>
          <div className="space-y-2">
            <Label>How many</Label>
            {/* Radios and their inputs are siblings, not nested, so each
                control has a single unambiguous accessible name. */}
            <div className="flex items-center gap-2 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="genMode"
                  checked={genMode === 'count'}
                  onChange={() => { setGenMode('count'); clearGenError(); }}
                />
                <span>{genCountLabel}</span>
              </label>
              <Input
                type="number"
                aria-label={genCountLabel}
                min={1}
                max={MAX_GENERATED_RACES}
                className="h-8 w-24"
                value={genCount}
                ref={(el) => { genFieldRefs.current.count = el; }}
                aria-invalid={genErrorField === 'count'}
                onChange={(e) => { setGenCount(e.target.value); clearGenError(); }}
                onFocus={() => setGenMode('count')}
              />
            </div>
            <div className="flex items-center gap-2 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="genMode"
                  checked={genMode === 'until'}
                  onChange={() => { setGenMode('until'); clearGenError(); }}
                />
                <span>Until date</span>
              </label>
              <Input
                type="date"
                aria-label="Last race on or before"
                className="h-8 w-44"
                value={genUntilDate}
                ref={(el) => { genFieldRefs.current.until = el; }}
                aria-invalid={genErrorField === 'until'}
                onChange={(e) => { setGenUntilDate(e.target.value); clearGenError(); }}
                onFocus={() => setGenMode('until')}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="genName">Name (optional)</Label>
            <Input
              id="genName"
              value={genName}
              onChange={(e) => setGenName(e.target.value)}
              placeholder="e.g. Tuesday Race"
            />
            <p className="text-xs text-muted-foreground">
              Applied to every generated race. Leave blank to number them only.
            </p>
          </div>
          {genUsesStartTime && (
            <div className="space-y-1.5">
              <Label htmlFor="genStartTime">First start time</Label>
              <Input
                id="genStartTime"
                ref={(el) => { genFieldRefs.current.startTime = el; }}
                aria-invalid={genErrorField === 'startTime'}
                value={genStartTime}
                onChange={(e) => { setGenStartTime(e.target.value); clearGenError(); }}
                placeholder="e.g. 14:05"
              />
              <p className="text-xs text-muted-foreground">
                {genMultiPerDay
                  ? 'The default start sequence runs from this time in the first race of each day. Later races that day get the same starts with no gun time, to fill in on the day.'
                  : 'The default start sequence runs from this time in every race.'}
              </p>
            </div>
          )}
          {genSchedule.length > 0 && (
            <div className="space-y-1 rounded-md border p-2">
              <p className="text-xs font-medium text-muted-foreground">
                {genDays.length === 0
                  ? 'Every race day is skipped.'
                  : `${genRaceTotal} race${genRaceTotal === 1 ? '' : 's'}${
                      genSeveralADay ? ` on ${genDays.length} day${genDays.length === 1 ? '' : 's'}` : ''
                    } will be created:`}
              </p>
              <ul className="max-h-56 overflow-y-auto text-sm" data-testid="gen-preview">
                {genDayRows.map(({ first, last, ...day }) => (
                  <li key={day.date} className="flex items-center gap-1">
                    <span className="min-w-0 flex-1 font-mono text-xs">
                      {day.date} · {day.races === 1 ? `Race ${first}` : `Races ${first}–${last}`}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      aria-label={`One race fewer on ${day.date}`}
                      disabled={!canAdjustRaceDay(genDays, day.date, -1)}
                      onClick={() => editGenDays(adjustRaceDay(genDays, day.date, -1))}
                    >
                      <Minus className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      aria-label={`One more race on ${day.date}`}
                      disabled={!canAdjustRaceDay(genDays, day.date, 1)}
                      onClick={() => editGenDays(adjustRaceDay(genDays, day.date, 1))}
                    >
                      <Plus className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      aria-label={`Skip ${day.date}`}
                      onClick={() => editGenDays(skipRaceDay(genDays, day.date))}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
              {genMode === 'count' && Number(genCount) > genSchedule.length && (
                <p className="text-xs text-muted-foreground">
                  Capped at {MAX_GENERATED_RACES} races per generation.
                </p>
              )}
              {genEdited && (
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <p className="basis-full sm:basis-auto">
                    Changing the dates, repeat, races each day or how many starts this list again.
                  </p>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs"
                    onClick={() => { setGenEdits(null); clearGenError(); }}
                  >
                    Start again
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
        {/* Outside the scrolling body: with a run of dates previewed the body
            is already scrolled past its height, and an error rendered at the
            bottom of it lands below the fold — the button you pressed stays
            in view while the reason it did nothing does not. */}
        {genError && <p className="text-sm text-destructive pt-2">{genError}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleGenerate} disabled={generateRaces.isPending}>
            {genRaceTotal > 0
              ? `Create ${genRaceTotal} race${genRaceTotal === 1 ? '' : 's'}`
              : 'Create races'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
