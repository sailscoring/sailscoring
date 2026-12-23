'use client';

import { useFeatures } from '@/components/features-provider';

import { HelpShot, Section } from '../ui';

/** The “Entering results” chapter — rendered by the /help/entering-results route and,
 *  loaded on demand, by the help panel. */
export default function EnteringResults() {
  const { has } = useFeatures();
  return (
    <>
      <Section id="entering-results" title="Entering results">
        <HelpShot
          src="/help/shots/finish-entry.webp"
          alt="The finishing order is the finish sheet: row order is crossing order."
          caption="The finishing order is the finish sheet: row order is crossing order."
        />
        <p>
          The result entry screen is a digital transcription of the handwritten finish sheet.
          Each row is a crossing of the finish line; row order is crossing order. Search for
          a competitor by sail number using the input at the top and they are added to the
          next slot in the list. Pressing <strong className="text-foreground">Enter</strong>{' '}
          adds the boat as soon as what you have typed can only mean one boat — you need not
          finish the whole number. For boats in a fleet with a recorded start, the app prompts
          for a finish time before adding the row.
        </p>
        <p>
          <strong className="text-foreground">Last in</strong> under the input names the boat
          you last recorded, with the place it took. Transcribing a paper sheet is a
          two-handed job — eyes on the sheet, fingers on the keys, the occasional glance up to
          confirm the last number landed where it was meant to — and once enough boats are
          entered the row just added is below the fold. The echo stays until the next entry
          rather than fading, and clicking it scrolls to that row and flashes it.{' '}
          <strong className="text-foreground">Undo</strong> beside it takes that boat back
          out — “that wasn’t 1234” — without making you find the row, which is what would
          cost you your place on the sheet. The echo then names the boat before it, so a
          second wrong entry can be undone straight after, and the caret goes back to the
          input so you can carry on typing.
        </p>
        <p>
          When a series has more than one race, a switcher at the top of the entry screen moves
          you straight to another race without going back to the Races tab — the arrows step to
          the previous or next race (or press <strong className="text-foreground">[</strong> and{' '}
          <strong className="text-foreground">]</strong>), and the dropdown jumps to any race in
          the series.
        </p>
        <p>
          Paper finish sheets sometimes record the same boat twice. If you type a number that
          is already in the finishing order, the suggestions show it as a muted{' '}
          <strong className="text-foreground">already entered</strong> row with its position,
          and pressing <strong className="text-foreground">Enter</strong> highlights the
          existing entry and tells you where the boat finished rather than adding it again —
          so you can compare the entry against the sheet and decide which of the recorded
          positions is the right one.
        </p>
        <p>
          If a sail number is not yet registered in the series, the app will offer to{' '}
          <strong className="text-foreground">Record as unknown</strong>. When the number you
          have typed is also the start of a registered boat’s sail number — an unknown{' '}
          <span className="font-mono">12</span> while <span className="font-mono">12345</span>{' '}
          is registered — press <strong className="text-foreground">Shift+Enter</strong> (or
          pick <strong className="text-foreground">Record as unknown</strong> from the
          suggestions) to file it as unknown rather than completing to the registered boat. The
          row is kept in crossing order; click <strong className="text-foreground">Resolve</strong>{' '}
          next to the entry to link it to a registered competitor once you know who it was. The
          resolve dialog opens with the cursor in a filter box — type any part of a sail number,
          boat name or person and the list of boats still to finish narrows as you go, then use
          the arrow keys and <strong className="text-foreground">Enter</strong> to pick one.
          Unresolved unknown finishes are excluded from standings until resolved.
        </p>
        <p>
          On a sheet that records times — some fleet in the race has a start and is scored on
          time — recording an unknown boat asks for her finish time as a known boat’s would,
          but the time is optional. Until she is resolved there is no telling whether she
          needed one: write the time for a boat you know sailed in a handicap fleet, and press{' '}
          <strong className="text-foreground">Enter</strong> on the empty box for one scored on
          position, an ILCA in a frostbite race say. A time places the row among the timed
          rows, and the time box on an unknown row can be filled in or cleared later. The time
          is kept when the row is resolved: the start it is measured from is the one her fleet
          sails in, so it doesn’t have to be known when she is recorded. Resolved to a boat
          scored on position, she keeps her place in the order, and the time is kept but
          not used.
        </p>
        <p>
          If you’ve enabled the <em>Bow number</em> competitor field, finish
          entry matches on the bow number as well as the sail number. This helps
          when a boat’s bow number differs from its registered sail number and
          the recorders wrote the bow number on the sheet. Sail numbers take
          precedence: a typed value that is one boat’s sail number always
          resolves to that boat, and only falls through to bow-number matching
          when no sail number matches. Because the row then shows the boat’s
          registered <em>sail</em> number — not the bow number you typed — a{' '}
          <strong className="text-foreground">matched on bow</strong> marker
          appears in the suggestion list, and the committed row is tagged{' '}
          <strong className="text-foreground">entered by bow</strong> so it’s
          clear why the displayed sail number differs from what was keyed.
        </p>
        <p>
          The <em>Alternative sail numbers</em> field works the same way, for
          the case where a boat sails under a different number rather than
          carrying a second identifier: a replacement sail, a borrowed one, or a
          charter picked up mid-event. List the numbers the boat may show
          against its entry (see{' '}
          <em>Alternative sail numbers</em> in <em>Running a series</em>) and
          finish entry matches any of them. The registered sail number still
          takes precedence over every alternative, and alternatives are tried
          before bow numbers.
        </p>
        <p>
          A row matched this way is tagged{' '}
          <strong className="text-foreground">sailed as</strong> with the number
          the boat actually showed. That tag is stored with the result, so the
          series keeps a record of which sail a boat raced under in each race
          even though results always display and publish the registered number.
          Resolving an unknown number by hand tags the row the same way, but the
          tag belongs to that one result — it does not change the boat’s entry.
          If the boat is on the borrowed sail for the rest of the event, tick{' '}
          <strong className="text-foreground">Also record … as an alternative
          sail number</strong> in the resolve dialog and later races match it
          without asking. Leave it unticked for a one-off: a number recorded
          against the entry is matched silently from then on, so a mis-called
          number would keep finding that boat.
        </p>
        <p>
          Rows for fleets without a start time (scratch scoring) show a{' '}
          <strong className="text-foreground">grip handle</strong> you can drag to reorder a
          boat in the list (or, with the keyboard, focus the handle, press Space, use the arrow
          keys, and press Space to drop). Rows for timed fleets have no handle — their position
          is determined automatically by the finish time. If you edit a time and it no longer
          matches the crossing order, the row slides to its correct slot.
        </p>
        <p>
          A time at or before the boat’s start — usually a digit mistyped — is marked{' '}
          <strong className="text-foreground">Before start</strong> on its row. It isn’t
          scored as a finish: the standings score the boat DNF, leave her out of the race’s
          ECHO or NHC calculation, and name her and the race until the time is corrected.
        </p>
        <p>
          When two boats cross together they share the points for the places they occupy —
          two boats tied for 3rd take 3.5 each, and the next boat is 5th (RRS A7). On a sheet
          that records times the app reads the tie off the times: write the same finish time
          against both boats and the second row is marked{' '}
          <strong className="text-foreground">tie</strong>, with nothing to tick. Correcting
          either time unmarks it.
        </p>
        <p>
          On an untimed sheet the row order is all there is, so tick{' '}
          <strong className="text-foreground">tie</strong> on the second row yourself to mark
          it as tied with the row above.
        </p>
        <p>
          For competitors who did not finish normally, use the result code dropdown next to their
          name. Boats that simply did not compete (an automatic{' '}
          <strong className="text-foreground">DNC</strong>) sink to a{' '}
          <strong className="text-foreground">Did not compete</strong> group at the foot of the
          panel, so the boats you have actually recorded a result for stay together at the top and
          it is easy to see who is still to account for. In a big fleet, the filter box at the top
          of the panel (shortcut <strong className="text-foreground">/</strong>) narrows the list
          by sail number, boat, helm or class;{' '}
          <strong className="text-foreground">Esc</strong> clears it. Codes are grouped by how
          they arise:
        </p>
        <p className="font-medium text-sm mt-2">Operational codes (assigned during or after the race)</p>
        <ul className="list-disc list-inside space-y-1 pl-2">
          <li><strong className="text-foreground">DNS</strong> — Did Not Start (came to start area but did not start)</li>
          <li><strong className="text-foreground">DNF</strong> — Did Not Finish</li>
          <li><strong className="text-foreground">OCS</strong> — On Course Side at start (premature starter)</li>
          <li><strong className="text-foreground">NSC</strong> — Did Not Sail the Course (finished but missed a mark)</li>
          <li><strong className="text-foreground">RET</strong> — Retired after starting</li>
          <li><strong className="text-foreground">DNC</strong> — Did Not Compete (did not come to the start area)</li>
        </ul>
        <p className="font-medium text-sm mt-2">Protest committee codes (entered after a hearing or RC decision)</p>
        <ul className="list-disc list-inside space-y-1 pl-2">
          <li><strong className="text-foreground">DSQ</strong> — Disqualified</li>
          <li><strong className="text-foreground">DNE</strong> — Disqualification Not Excludable (cannot be discarded)</li>
          <li><strong className="text-foreground">UFD</strong> — U Flag Disqualification, rule 30.3 (discardable)</li>
          <li><strong className="text-foreground">BFD</strong> — Black Flag Disqualification, rule 30.4 (discardable)</li>
        </ul>
        <p>
          By default (RRS A5.2), all penalty codes score{' '}
          <em>series entries + 1</em> points. If you enable{' '}
          <strong className="text-foreground">A5.3 starting-area scoring</strong> in
          Settings, most codes instead score{' '}
          <em>starting-area entries + 1</em> for that race — a smaller penalty when
          turnout is low. DNC still scores series entries + 1 regardless. A third
          option, <strong className="text-foreground">starting area including DNC</strong>{' '}
          (RRS A5.3 as changed by DBSC Sailing Instruction A13.2), scores DNC from the
          boats that came to the start + 1 as well.
        </p>
        <p>
          <strong className="text-foreground">DNE cannot be discarded.</strong>{' '}
          In the standings table it is shown in red. Even if a DNE is a
          competitor’s worst score, the discard falls on their next-worst result
          instead. A plain BFD, by contrast, is an ordinary disqualification and{' '}
          <em>can</em> be discarded like any other score.
        </p>
        <p>
          A boat in the finishing order can carry one of these codes too. Choose{' '}
          <strong className="text-foreground">Result code</strong> from the row’s actions
          menu to mark a finisher OCS, RET, DSQ and so on: she stays at her crossing position
          on the sheet, with the code on a red chip, and scores the code rather than the place.
          The same chip appears when a boat you coded earlier is later added to the order —
          say a RET the jury lifted — and clicking it offers{' '}
          <strong className="text-foreground">Finished — no code</strong>, which scores
          her place again. A note above the order lists every boat scored on a code this way, so
          none passes for an ordinary finisher.
        </p>
        <p id="penalty-codes" className="font-medium text-sm mt-2">Additive penalty codes (applied to finishers)</p>
        <p>
          A boat that finishes but is penalised by the protest committee may be assigned an
          additive penalty code from the{' '}
          <strong className="text-foreground">row actions menu</strong> (the{' '}
          <strong className="text-foreground">⋯</strong> button on its row in the finisher
          list). Open the menu and choose <em>Set scoring penalty</em>.
        </p>
        <ul className="list-disc list-inside space-y-1 pl-2">
          <li>
            <strong className="text-foreground">ZFP</strong> — Z Flag Penalty (rule 30.2):
            automatically applied (no hearing) to a boat in the triangle zone during the
            last minute before the start. Adds 20% of the DNF score, rounded to the
            nearest tenth of a point (formula per rule 44.3(c)).
          </li>
          <li>
            <strong className="text-foreground">SCP</strong> — Scoring Penalty (rule 44.3(c)):
            adds the number of points the notice of race or sailing instructions state —
            choose <em>Points</em> in the penalty editor and enter them — or, where they state
            a percentage or nothing at all, a percentage of the DNF score (default 20%; enter
            a different value to override). On a boat scored in more than one fleet, points
            can be set per fleet, as for a DPI.
          </li>
          <li>
            <strong className="text-foreground">DPI</strong> — Discretionary Points Increase:
            adds a stated number of points (enter the amount in the penalty editor).
          </li>
        </ul>
        <p>
          A <strong className="text-foreground">DPI</strong> can also carry a short note of{' '}
          <em>what it was for</em> — <em>TPO</em> for a missed tally, say, or whatever the
          sailing instructions call it. The published results then show that word in place of{' '}
          <em>DPI</em>, with a line beneath the table saying it is a discretionary points
          penalty, so a reader can tell one penalty from another instead of seeing three
          identical <em>DPI</em>s. Notes you have already used in the series are offered as you
          type, which keeps one reason from acquiring three spellings.
        </p>
        <p>
          The note changes nothing about the score: the points come from the amount you enter,
          and the penalty is discardable, and leaves other boats’ scores alone, either way.
        </p>
        <p>
          Per RRS 44.3(c), a penalty does not change other competitors’ scores —
          two boats may legitimately share the same score. The penalised score is capped at
          the DNF score for that race. Penalty codes are shown in amber in the standings table,
          e.g. <em>4 (ZFP)</em>.
        </p>
      </Section>
      <Section id="elapsed-times" title="Recording a race off a stopwatch">
        <HelpShot
          src="/help/shots/elapsed-times.webp"
          alt="A finish sheet kept on a stopwatch: a duration against each boat."
          caption="A finish sheet kept on a stopwatch: a duration against each boat."
        />
        <p>
          Some finish boats do not work off the ship’s clock at all. The recorder starts a
          stopwatch on the gun and writes down a duration per boat, so the sheet in front of
          you reads <em>10:32</em> rather than <em>14:10:32</em>. Set{' '}
          <strong className="text-foreground">Elapsed times</strong> in the dropdown above the
          finishing order and the time column takes durations instead — everything else about
          entry is unchanged.
        </p>
        <p>
          Type them the way they are written: <code className="text-foreground text-sm">10:32</code>{' '}
          for ten and a half minutes, <code className="text-foreground text-sm">1:04:32</code>{' '}
          when a race runs past the hour, or a plain number of seconds. A sheet of whole
          seconds is corrected to the whole second, rounded half up, which is what a
          stopwatch reading is worth: two boats inside the same second finished together as
          far as anyone aboard could tell, and they tie.
        </p>
        <p>
          Fractions are kept as you enter them, and a race with a fraction anywhere on its
          sheet is corrected to the millisecond instead. That is for the races timed
          electronically rather than by hand — a device that measured the gap between two
          boats crossing inside one second has recorded who was ahead, and scoring the race
          to the second would throw that away and tie them. ORC fleets are the exception:
          ORC’s rules score to the second, so an ORC fleet is scored on its elapsed times
          rounded to the second, and its results show the rounded times. The fraction
          stays on the sheet, and other fleets in the same race are still scored on it.
        </p>
        <p>
          Handicap scoring behaves identically either way — a boat’s elapsed time is a boat’s
          elapsed time, whether you wrote it down or the app subtracted the gun for you — and
          so does the protest time limit, which the app works back to a time of day from the
          start. Published results are unchanged apart from the finish-time column, which a
          stopwatch sheet has nothing to put in.
        </p>
        <p>
          The choice is per race, and it locks once the sheet has times on it. An elapsed time
          and a time of day are different measurements, so switching afterwards could not
          convert what you had already written down — it would only change what the column
          claimed the rows underneath it meant. Clear the times if you need to change your
          mind.
        </p>
      </Section>
      {has('mixed-laps') && (
      <Section id="mixed-laps" title="Boats sailing different numbers of laps">
        <HelpShot
          src="/help/shots/mixed-laps.webp"
          alt="A finish sheet with a Laps column: the first boat across sailed one lap of two."
          caption="The first boat across sailed one lap of two, and is scored on the full course."
        />
        <p>
          A fleet with a wide spread of handicaps in one start — dinghies on Portsmouth
          numbers from 940 to over 1400, say — leaves the fast boats waiting a long time for
          the slow ones. A common answer is to send the slowest boats round once while
          everyone else goes round twice, and scale their times up to the full course before
          they are corrected:
        </p>
        <p className="text-center font-mono text-sm text-foreground">
          corrected = elapsed × (full course ÷ laps sailed) × rating
        </p>
        <p>
          Once the first timed finisher is in, click{' '}
          <strong className="text-foreground">Laps</strong> above the finishing order and say
          how many laps the full course was. Every timed row gets that count, and a{' '}
          <strong className="text-foreground">Laps</strong> column appears beside the times;
          change the count on the boats that sailed fewer. Boats you enter afterwards start on
          the full course. <strong className="text-foreground">Laps → Remove lap counts</strong>{' '}
          takes the column away again.
        </p>
        <p>
          The full course is the most laps any boat in the fleet sailed, which is how Sailwave
          and HalSail work it out too. A boat that finishes a lap down has an ordinary finish,
          not a result code. Its elapsed time is published as it was sailed, next to the
          corrected time on the full course, and the published race table shows a Laps column
          wherever the counts differ.
        </p>
        <p>
          It works with any rating corrected time-on-time: PY, a fixed TCF, IRC, ECHO and NHC.
          The progressive systems work out each boat’s next handicap from the full-course
          time too, so a boat sent round once isn’t cut as though it were twice as fast as its
          handicap. A fleet ranked on finishing order has no time to scale, and ORC’s
          time-on-distance and performance-curve options correct over the course distance, so
          for those the standings warn that the lap counts are being ignored.
        </p>
        <p>
          An imported finish sheet can carry a <em>Laps</em> column, and a recorder’s
          submitted sheet carries the counts they wrote down. Re-importing a sheet without
          one keeps the counts you already have.
        </p>
      </Section>
      )}
      {has('csv-finish-import') && (
      <Section id="importing-finish-sheet" title="Importing a finish sheet from a spreadsheet">
        <HelpShot
          src="/help/shots/finish-sheet-import.webp"
          alt="The import confirms what will land before it replaces the race."
          caption="The import confirms what will land before it replaces the race."
        />
        <p>
          On a race’s result entry screen, click{' '}
          <strong className="text-foreground">Import sheet</strong> (or press{' '}
          <strong className="text-foreground">i</strong>) to import a whole finish
          sheet in one go — useful when results are captured on a tablet or in a
          spreadsheet on the RC boat and you want to transcribe the lot at once.
          Both CSV and Excel (.xlsx) files work; Excel time cells import as the
          time shown in the spreadsheet.
        </p>
        <p>The importer reads five columns:</p>
        <ul className="list-disc list-inside space-y-1 pl-2">
          <li>
            <strong className="text-foreground">Sail number</strong> — required; matched
            against registered competitors. Unregistered sail numbers import as unresolved
            crossings that you can resolve later.
          </li>
          <li>
            <strong className="text-foreground">Finish time</strong> — optional; accepts{' '}
            <code className="text-foreground text-sm">HH:MM:SS</code>,{' '}
            <code className="text-foreground text-sm">H:MM:SS</code>, dot-separated{' '}
            <code className="text-foreground text-sm">HH.MM.SS</code>, the same forms without
            seconds (<code className="text-foreground text-sm">14:32</code>), or bare digits
            like <code className="text-foreground text-sm">143210</code> and{' '}
            <code className="text-foreground text-sm">1432</code>. Seconds left off are
            read as <code className="text-foreground text-sm">00</code>. The same forms work
            wherever you type a time of day by hand — a gun time, a finish, the last
            finisher.
          </li>
          <li>
            <strong className="text-foreground">Elapsed time</strong> — optional; for a sheet
            kept on a stopwatch. Accepts{' '}
            <code className="text-foreground text-sm">M:SS</code>,{' '}
            <code className="text-foreground text-sm">H:MM:SS</code>, or a plain number of
            seconds. Use this <em>or</em> a finish time, not both — they are different
            measurements, and a row carrying both is reported as an error rather than guessed
            at.
          </li>
          <li>
            <strong className="text-foreground">Result code</strong> — optional; any standard
            RRS code (DNF, DSQ, OCS, RET, DNE, UFD, BFD, DNS, NSC, DNC). Rows with a code are
            recorded as non-finishers and the finish time is ignored.
          </li>
          <li>
            <strong className="text-foreground">Class</strong> — optional; only consulted when a
            sail number belongs to more than one boat in the race. Two one-design classes racing
            together often both number from 1, so the same number can be two boats — writing the
            class beside it says which. The match is forgiving:{' '}
            <em>Howth 17</em> on the sheet finds the boat entered in{' '}
            <em>Howth 17 (Scratch)</em> and <em>Howth 17 (HPH)</em>. A sheet with no shared
            numbers imports the same with or without the column.
          </li>
        </ul>
        <p>
          Row order in the sheet is the crossing order — the importer assigns finish positions
          in the order rows appear. Times are entirely optional: a sheet with nothing but sail
          numbers in finishing order imports as untimed finishes, which is all scratch scoring
          needs. A preview dialog shows how many finishers and coded entries will be imported
          and how many existing finishes will be replaced — including how many finishers have
          no time, and a warning if any of those are in a handicap fleet that needs times to
          score.
        </p>
        <p>
          The import is <strong className="text-foreground">replace-all</strong>: confirming
          replaces the race’s finishing order entirely. What the sheet can’t express —
          penalties, redress, tied-finish markers, start check-ins — is carried across from
          the race’s existing finishes wherever it still fits: a penalty or redress stays
          with a boat who is still a finisher, a tie stays while the pair of boats it marks
          is unchanged, a check-in stays as long as the boat appears on the sheet. The
          preview says what carries and, in red, what this import clears — re-enter anything
          from that list in the editor afterwards if it should survive. Click{' '}
          <strong className="text-foreground">Save results</strong> after importing to
          persist the change.
        </p>
      </Section>
      )}
      {has('racesense-import') && (
      <Section id="racesense-import" title="Importing from RaceSense">
        <p>
          <strong className="text-foreground">RaceSense</strong> is Vakaros’ race-committee
          app. It exports a regatta as one Excel workbook with a sheet per race, and the
          app reads that workbook straight into your races: on the{' '}
          <strong className="text-foreground">Races</strong> tab, click{' '}
          <strong className="text-foreground">Import from RaceSense</strong> (or press{' '}
          <strong className="text-foreground">i</strong>).
        </p>
        <p>
          RaceSense records which boats started, which were on the course side, which
          cleared, and how long each finisher took. It does not record retirements,
          disqualifications, redress or penalties — those reach you as notes from the race
          committee and you enter them yourself.
        </p>
        <p>
          You don’t have to wait for the export. If the regatta has a replay on the{' '}
          <strong className="text-foreground">RaceSense player</strong>{' '}
          (player.vakaros.com), the app can read the committee’s record straight from
          it: open the menu beside <strong className="text-foreground">Import from
          RaceSense</strong>, choose <strong className="text-foreground">Read from the
          RaceSense player…</strong> (or press{' '}
          <strong className="text-foreground">Shift+I</strong>), and paste the replay’s
          address. What comes back is the same record the export is written from — the
          same starts, OCS calls and finishes to the millisecond — read the same way, so a
          race read from the player as soon as it finishes comes back{' '}
          <strong className="text-foreground">Unchanged</strong> when the committee’s
          export arrives at the end of the day. A race still being sailed is left out and
          listed at the top of the dialog rather than half-imported. The address is
          remembered for the series, and the dialog has{' '}
          <strong className="text-foreground">Read again</strong>, so importing the next
          race is a couple of clicks. This reads the player’s own data rather than a
          published service, so if Vakaros ever closes it the app says so and the export
          is the way back.
        </p>
        <p>
          What the app takes from each finisher is her{' '}
          <strong className="text-foreground">elapsed time</strong>, not the time of day the
          export puts beside it. The export carries both, but the elapsed time is what the
          device measured and the timestamp is worked out from it — and exports have been
          seen writing an individual boat’s timestamp a whole hour out while her elapsed time
          stayed correct. If any timestamp in the file disagrees with its own elapsed time,
          the import says so against the boat by name; the race scores correctly either way,
          but it is worth knowing the device did it.
        </p>
        <p>
          How far a boat sailed is worth the same kind of attention. RaceSense sometimes
          takes a boat’s crossing on an earlier lap for her finish: she appears near the
          front of the results having sailed well short of the fleet and taken well less
          time than it, and every boat she wrongly beat drops a place. The import says so
          against her by name, with her distance and elapsed time beside the fleet’s, so
          you can check that finish against the committee’s record before importing the
          race. It is a warning rather than a verdict — a boat can be genuinely quick and
          sail a genuinely economical course — but the two together are what a lap crossed
          early looks like, and at the 2026 ILCA 6 Women’s Worlds it happened twice, once
          moving 42 boats in a fleet of 54.
        </p>
        <p>
          The export always contains the <em>whole</em> regatta, so the file you get on the
          last day still holds the first day’s races. That is why the import asks race by
          race rather than writing everything:
        </p>
        <ul className="list-disc list-inside space-y-1 pl-2">
          <li>
            <strong className="text-foreground">New</strong> — the race has no finishes yet.
            Ticked for you.
          </li>
          <li>
            <strong className="text-foreground">Unchanged</strong> — the race already holds
            exactly what the sheet says. Nothing to do, and a useful confirmation that the
            app and the committee’s device agree.
          </li>
          <li>
            <strong className="text-foreground">Differs</strong> — the race holds something
            else. Left unticked, with the boats it would change listed, so a correction you
            entered by hand is never overwritten by accident.
          </li>
          <li>
            <strong className="text-foreground">No race</strong> — there is nothing in this
            series for that sheet yet.
          </li>
        </ul>
        <p>
          Two things the workbook can’t tell the app sit at the top of the dialog. If the
          series has fleets, say which one this export belongs to. And if a race was
          abandoned and resailed, RaceSense’s numbering will have parted company with your
          series’ — <strong className="text-foreground">Shift by</strong> moves every sheet
          along together, or you can point a single sheet at a race yourself.
        </p>
        <p>
          You only need to say either once. Each race remembers which RaceSense race went
          into it, and from which regatta and division, so the next upload or player read
          picks the same fleet and puts every race already imported back where it went —
          marked <em>where it went last time</em> — and counts the new ones on from there.
          When a series takes races from more than one RaceSense regatta — a
          championship’s qualifying series and its finals, say — the second regatta’s race 1
          is the first race of the fleet the first regatta hasn’t already filled. If every
          race reads back unchanged and there is nothing to import, <strong className="text-foreground">Remember
          these races</strong> records the matches without writing any finishes.
        </p>
        <p>
          A boat who was over the line and never cleared appears in RaceSense’s finish list
          as a DNF; only her start status records what really happened. The import scores
          her <strong className="text-foreground">OCS</strong> — or UFD or BFD, following
          the race’s preparatory signal. If the signal isn’t one the app recognises it says
          so and leaves the code to you rather than guessing.
        </p>
        <p>
          Each race in the dialog says how its start went: how many boats came to the line,
          how many were over it and stayed over — as a count and a share of the fleet — and
          how many were over and got back. The cleared boats are worth a line of their own
          because nothing else records them: clearing costs a boat nothing, so she never
          reaches the finish sheet, and a start where a dozen were over and nine returned is
          a different start from one where three were over and stayed there.
        </p>
        <p>
          Every other boat who didn’t finish comes across as a{' '}
          <strong className="text-foreground">DNF</strong>, because that is the only code
          RaceSense writes: it has no way to tell a retirement from a boat who never left
          the beach. The one thing the export does record is whether her device checked in
          at the start and how far from the line it was at the gun, and a boat whose device
          did neither didn’t come to the starting area — so the import reads her{' '}
          <strong className="text-foreground">DNC</strong>. That reading matched the
          organising authority’s own results for every DNC of the 2026 ILCA 7 Worlds
          qualifying series, but it is still a reading. The import lists every boat whose
          code it chose this way against her race, and the codes land on the finish sheet
          where you correct them against the committee’s record.
        </p>
        <p>
          Anything else the workbook does that the app didn’t expect is listed before the
          races are — an unfamiliar column, a status it has never seen, a race whose
          Summary and race sheet disagree. Importing a ticked race{' '}
          <strong className="text-foreground">replaces</strong> that race’s finishes; other
          races are left alone. Penalties, redress, ties and start check-ins the workbook
          can’t express are carried across from what the race already holds wherever they
          still fit — a race whose only extra state carries cleanly still reads back{' '}
          <strong className="text-foreground">Unchanged</strong> — and anything that can’t
          carry (a penalty on a boat the sheet now codes DNF, say) puts the race in{' '}
          <strong className="text-foreground">Differs</strong> with the loss spelled out in
          its change list.
        </p>
        <p>
          The import also keeps what the export says about{' '}
          <strong className="text-foreground">how each boat sailed the race</strong>:
          distance sailed, max speed, and distance to the line at the starting signal.
          Together with the times it records anyway, that is everything the device
          measured. None of it touches scoring, and none of it is published
          until you switch on{' '}
          <strong className="text-foreground">Publish RaceSense track data</strong> in the
          series’ Publishing tab, under Settings for all pages — the boat’s finish and elapsed times included,
          because a time the device measured is its record too. (Times you recorded
          yourself are not, and publish either way.) Switch it on and the per-race tables
          carry the figures, with
          average speed derived from distance and elapsed time, as sortable columns:
          click any of them and the table ranks the fleet by that measure. A metric the
          export didn’t record (a race with no line has no distances to it) simply has no
          column. Re-uploading a workbook records the data for races imported before it
          was kept — they come back as Differs with the addition listed.
        </p>
        <p>
          You don’t have to publish it to look at it. The import dialog says how many
          boats a sheet captured before you commit anything; the{' '}
          <strong className="text-foreground">Races</strong> tab badges each race with the
          count, so a boat the device missed shows as a fraction; and on the finish sheet
          every boat carrying track data has a small marker beside her row — click it and
          her figures open underneath. Distance to the line reads there as words rather
          than a sign, because the device writes a negative distance for a boat over the
          line at the gun: <em>0.9 m over</em> against <em>2.2 m to line</em>. The
          published column keeps the signed number, which is what lets it sort.
        </p>
      </Section>
      )}
      {has('finish-submissions') && (
      <Section id="finish-submissions" title="Finishes recorded by someone else">
        <HelpShot
          src="/help/shots/finish-submissions.webp"
          alt="Reviewing a finish sheet the committee boat submitted: each boat's line now and as submitted."
          caption="A submitted sheet is reviewed boat by boat before anything goes on the finish sheet."
        />
        <p>
          The person who writes the finishes down is often not the scorer: a race officer on
          the committee boat, a volunteer in the finish hut, or a race-day app on someone’s
          phone. A <strong className="text-foreground">finish sheet submission</strong> lets
          them hand you a race’s finishes without being able to change the results
          themselves. It waits beside the race until you apply it to the finish sheet or
          dismiss it.
        </p>
        <p>
          Give whoever records finishes the{' '}
          <strong className="text-foreground">recorder</strong> role (Workspace settings →
          Members). A recorder sees the workspace as a member does and can submit finishes,
          but can’t enter them on the finish sheet, change races or series, or publish.
          On the workspace’s{' '}
          <a href="/workspace/record" className="underline">Record finishes</a> tab
          (<strong className="text-foreground">g f</strong>), which you have too, they pick the race (today’s are first) and take its finishes down on the same
          finishing order you enter them on, on a phone as well as at a desk. A sail number
          offers the boats it could be as it’s typed, a number on no entry goes in as an
          unknown boat for you to resolve, and a boat that didn’t finish gets her code from the
          non-finishers list. Where a fleet is timed, the time a boat goes in is filled in for
          them, and <strong className="text-foreground">Now</strong> stamps it again. They note
          the start times they took and press{' '}
          <strong className="text-foreground">Submit for review</strong>. A sheet kept in a
          spreadsheet can be imported instead, mapped column by column as the{' '}
          <a href="/help/entering-results#importing-finish-sheet" className="underline">finish sheet import</a> is.
          Ties, penalties and redress are yours to set once it’s applied. Submitting tells them
          how many boats matched an entry and how many sail numbers you’ll have to resolve.
          Until you apply it, they can correct it and submit again, and the correction
          replaces what they sent before.
        </p>
        <p>
          A race with a sheet waiting says so on the{' '}
          <strong className="text-foreground">Races</strong> tab, and above the race’s
          finishing order: who sent it, how many finishes, how long ago, and whether they’re
          still recording. <strong className="text-foreground">Review</strong> (or{' '}
          <strong className="text-foreground">v</strong>) shows what applying it would do,
          before anything is written: the same summary a spreadsheet import gives, any start
          times taken on the water, and a line for every boat comparing her place, time or
          code on the current sheet with the submitted one. Sail numbers match exactly as
          they do for an import, and a number that matches no entry becomes an unknown boat
          you resolve as usual.
        </p>
        <p>
          <strong className="text-foreground">Apply to the finish sheet</strong> replaces the
          race’s finishes with the submitted ones, keeping the penalties, redress, ties and
          check-ins a submitted sheet can’t express wherever they still apply, and sets the
          start times. <strong className="text-foreground">Dismiss</strong> leaves the sheet
          alone. Either way the recorder sees what you decided, and each step is in the{' '}
          <a href="/help/collaboration#workspace-activity" className="underline">activity log</a>.
          If they send a correction later, it waits for review again.
        </p>
        <p>
          Two people recording the same race (two phones, or the committee boat and the
          finish hut) each make their own submission, side by side; you choose which to
          apply. A race-day app does the same thing for its user through the{' '}
          <a href="/help/for-the-technical#rest-api" className="underline">public API</a>,
          once it’s{' '}
          <a href="/help/collaboration#connected-apps" className="underline">connected</a>{' '}
          with the submissions permission.
        </p>
      </Section>
      )}
      <Section id="redress" title="Redress (RDG)">
        <HelpShot
          src="/help/shots/redress.webp"
          alt="Granting redress: the three RRS A9 methods and the race pool."
          caption="Granting redress: the three RRS A9 methods and the race pool."
        />
        <p>
          When the protest committee grants a competitor redress under RRS Rule 62,
          their score for a race is replaced by an average calculated from their
          other scores. Assign redress from a competitor’s controls in the
          race entry screen — the exact control depends on whether they finished
          (see below).
        </p>
        <p>
          There are two entry paths depending on whether the competitor finished:
        </p>
        <ul className="list-disc list-inside space-y-1 pl-2">
          <li>
            <strong className="text-foreground">Finisher granted redress</strong> — the
            boat completed the course and recorded a position, but later received redress to
            improve their score. Open the row actions menu (the <strong className="text-foreground">⋯</strong>{' '}
            button) on its row in the finishing order list and choose <em>Set redress (RDG)</em>. The
            finish position is preserved in the record but replaced by the redress score
            for standings.
          </li>
          <li>
            <strong className="text-foreground">Non-finisher granted redress</strong> — the
            boat did not finish (e.g. retired, RET). Select{' '}
            <strong className="text-foreground">RDG (redress)</strong> from the code
            dropdown in the non-finisher list. A dialog will open to configure the
            redress details.
          </li>
        </ul>
        <p className="font-medium text-sm mt-2">Redress methods (RRS A9)</p>
        <ul className="list-disc list-inside space-y-1 pl-2">
          <li>
            <strong className="text-foreground">A9(a) — all races</strong>: average of
            the competitor’s scores in all other races in the series.
          </li>
          <li>
            <strong className="text-foreground">A9(b) — races before</strong>: average
            of scores in races sailed before the race in which redress is granted.
          </li>
          <li>
            <strong className="text-foreground">A9(c) — stated points</strong>: the PC
            assigns a specific points value directly.
          </li>
        </ul>
        <p className="font-medium text-sm mt-2">Pool restriction</p>
        <p>
          For A9(a) and A9(b) you can optionally restrict which races contribute
          to the average:
        </p>
        <ul className="list-disc list-inside space-y-1 pl-2">
          <li>
            <strong className="text-foreground">Exclude specific races</strong> — remove
            named races from the default pool (e.g. exclude a race the competitor did not
            start).
          </li>
          <li>
            <strong className="text-foreground">Include specific races</strong> — use
            only the listed races. Check{' '}
            <strong className="text-foreground">Include all later races</strong> to also
            include every race after the highest-numbered race in the list.
          </li>
        </ul>
        <p>
          The average is rounded to the nearest tenth (0.05 rounds up, per RRS A9).
          Redress scores are shown in amber with a superscript{' '}
          <em>r</em> in the standings table.
        </p>
        <p className="font-medium text-sm mt-2">Per-fleet stated points (multi-fleet boats)</p>
        <p>
          When a boat is scored in more than one fleet (e.g. the same start scored
          under IRC and ECHO), the redress dialog defaults to one stated value applied
          to every fleet. If the committee wants a different value per fleet — because
          the boat’s standing at the time of the incident differs by handicap system —
          click <strong className="text-foreground">Set points per fleet</strong> and
          enter each fleet’s value. The averaged methods (A9(a)/(b)) already average
          each fleet’s own scores, so they need no per-fleet entry.
        </p>
        <p>
          If you later add the boat to a new fleet, that fleet has no stated value yet:
          it is scored as the A9(a) average for that fleet, and an amber notice on the
          standings names the boat so you can enter a value. (A per-fleet{' '}
          <strong className="text-foreground">DPI</strong> penalty works the same way,
          except a fleet with no value simply has no penalty applied until you set one.)
        </p>
      </Section>
      <Section id="start-check-in" title="Start check-in">
        <HelpShot
          src="/help/shots/start-check-in.webp"
          alt="Ticking off boats in the starting area as they arrive."
          caption="Ticking off boats in the starting area as they arrive."
        />
        <p>
          The{' '}
          <strong className="text-foreground">Start check-in</strong> tab on the race
          entry screen lets you record which competitors came to the starting area before
          the race. It feeds A5.3 scoring: a boat counts as having come to the starting
          area if she is checked in, or if she finished or has any code but DNC — unless
          you untick her here. If you skip check-in, the finish records alone decide it.
        </p>
        <p>
          Open a race, switch to the{' '}
          <strong className="text-foreground">Start check-in</strong> tab (or press{' '}
          <strong className="text-foreground">c</strong>), then tap each boat that appears
          at the start. A running count shows how many are marked present.
        </p>
        <p>
          For fast keyboard entry, type a sail number into the search box and press{' '}
          <strong className="text-foreground">Enter</strong> or{' '}
          <strong className="text-foreground">Tab</strong> to toggle the first matching
          boat — the input clears so you can keep typing the next sail number.
        </p>
        <p>
          Check-in saves immediately — you do not need to click Save. Once boats start
          finishing, switch back to{' '}
          <strong className="text-foreground">Finish entry</strong> (press{' '}
          <strong className="text-foreground">c</strong> again) and enter the finishing
          order as normal. Boats that were checked in but have no finish recorded will
          appear in the non-finisher list as DNF rather than DNC.
        </p>
      </Section>
    </>
  );
}
