'use client';

import { useFeatures } from '@/components/features-provider';

import { HelpShot, Section } from '../ui';
import { SplitFleetBoatsSection, SplitFleetRepechageSection, SplitFleetsSection } from './split-fleets';

/** The “Running a series” chapter — rendered by the /help/running-a-series route and,
 *  loaded on demand, by the help panel. */
export default function RunningASeries() {
  const { has } = useFeatures();
  return (
    <>
      <Section id="creating-a-series" title="Creating a series">
        <p>
          A <strong className="text-foreground">series</strong> is the top-level container for a
          set of races and the competitors sailing in them. It corresponds to a trophy, a league, or
          a championship — whatever collection of races you are scoring together.
        </p>
        <p>
          From the home screen, click <strong className="text-foreground">New series</strong> and
          give it a name. Venue and date are optional but useful for keeping things organised if you
          manage several series on the same device. Names must be unique; the app prevents you from
          creating two series with the same name. You can rename a series later from the{' '}
          <strong className="text-foreground">Basic</strong> card on its{' '}
          <strong className="text-foreground">Settings</strong> tab.
        </p>
        <p>
          After saving, you land on the Competitors tab, ready for the next step.
        </p>
      </Section>
      <Section id="venue-position" title="Saying where the racing is">
        <HelpShot
          src="/help/shots/venue-position.webp"
          alt="A map of the coast with sailing clubs marked, and a pin at Howth."
          caption="Choosing a venue position on the map. The dots are clubs."
        />
        <p>
          A series can carry the position of its venue. Published pages give it to search
          engines as the event’s location, and course legs take their magnetic variation
          from it. The club’s own position is close enough for both.
        </p>
        <p>
          Set your club’s position once, on the{' '}
          <strong className="text-foreground">Venue position</strong> card in Workspace
          settings, and every new series starts with it. Choosing one of the built-in club
          logos as the workspace’s logo sets it for you, for the clubs we know the position of.
          The public directory also shows your club there on its map. Changing it later
          doesn’t change the series you already have.
        </p>
        <p>
          For a series sailed somewhere else, use the{' '}
          <strong className="text-foreground">Venue position</strong> card on the series’{' '}
          <strong className="text-foreground">Settings</strong> tab. Click{' '}
          <strong className="text-foreground">Edit</strong>, then do one of these:
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>type or paste the latitude and longitude, in degrees and minutes or as decimals;</li>
          <li>
            click <strong className="text-foreground">Choose on the map…</strong> and click the
            place, or one of the clubs marked on it;
          </li>
          <li>
            click <strong className="text-foreground">Use my location</strong> when you are
            standing at the club;
          </li>
          <li>
            click one of the places offered below: positions your other series have used, and
            the club named as the venue.
          </li>
        </ul>
        <p>
          The small map shows where the position is, so check it before you move on: leaving
          the minus sign off a longitude puts Howth in the Netherlands. The map shows only the
          coast and the larger lakes; for a closer look, follow the link to OpenStreetMap.
        </p>
      </Section>
      <Section id="organising-series" title="Organising the series list: categories, archive, and search">
        <HelpShot
          src="/help/shots/archive-trash.webp"
          alt="Archived series group by year at the foot of the list; deleted series wait in the Trash for 30 days."
          caption="Archived series group by year at the foot of the list; deleted series wait in the Trash for 30 days."
        />
        <p>
          As a club builds up seasons of results, the home list grows. Two tools keep it
          tidy: <strong className="text-foreground">categories</strong> for grouping, and{' '}
          <strong className="text-foreground">archive</strong> for putting finished events away.
        </p>
        <p>
          <strong className="text-foreground">Categories</strong> are your own labels — e.g.{' '}
          <em>Club racing</em>, <em>Open events</em>. Create and reorder them from{' '}
          <strong className="text-foreground">Series categories</strong> in Workspace settings,
          then assign a series with{' '}
          <strong className="text-foreground">Move to category</strong> on its{' '}
          <strong className="text-foreground">⋯</strong> menu. Once you have categories, you can
          also pick one up front — in the new-series wizard, or when importing a{' '}
          <span className="font-mono">.sailscoring</span> or Sailwave file. A series with no
          category sits under <strong className="text-foreground">Uncategorized</strong>. Deleting
          a category simply moves its series back to Uncategorized — nothing is lost.
        </p>
        <p>
          Within a category (or the flat list, if you don’t use categories) you can put
          series in whatever order you like: drag the{' '}
          <strong className="text-foreground">grip handle</strong> on the left of each row, or
          reorder by keyboard (focus the handle, press Space, use the arrow keys, press Space to
          drop). New series are added to the bottom. Archived series are grouped by year and
          aren’t reordered manually.
        </p>
        <p>
          <strong className="text-foreground">Archiving</strong> a series (from its{' '}
          <strong className="text-foreground">⋯</strong> menu, on the home list or in the series
          header) moves it into a
          collapsed <strong className="text-foreground">Archived</strong> section at the foot of
          the list, grouped by year, and makes it{' '}
          <strong className="text-foreground">read-only</strong>: a safeguard against a stray edit
          to a finished record months later. To change an archived series, either{' '}
          <strong className="text-foreground">Unarchive</strong> it or copy it to another
          workspace. You can still publish or re-publish an archived series’ results.
        </p>
        <p>
          Deleting a series requires archiving it first — a deliberate two-step so a finished
          season can’t be thrown away by accident. Deleting is a{' '}
          <strong className="text-foreground">soft delete</strong>: the series moves to a collapsed{' '}
          <strong className="text-foreground">Trash</strong> section at the foot of the list, where
          it stays recoverable for <strong className="text-foreground">30 days</strong> before it
          is removed for good. <strong className="text-foreground">Recover</strong> brings it back
          (archived, exactly as it was, with its history); a trashed series can’t be opened
          until you recover it. To remove one immediately you can{' '}
          <strong className="text-foreground">delete it forever</strong> from the Trash — guarded by
          typing the series name to confirm. If the series had a published results page, that page
          stays online but disconnected; recovering won’t reconnect it, so unpublish first if
          you don’t want it to remain public.
        </p>
        <HelpShot
          src="/help/shots/series-search.webp"
          alt="Searching the series list for a venue finds an active series and an archived one."
          caption="Searching for a venue finds the series held there, active and archived alike."
        />
        <p>
          To find a series without scrolling, type in the{' '}
          <strong className="text-foreground">Search series</strong> box beside the heading, or
          press <kbd className="px-1 border rounded text-xs">/</kbd> to jump to it. The search looks at each series’ name, venue, year,
          and category, and every word you type has to match somewhere — so{' '}
          <em>howth 2023</em> finds the series held at Howth in 2023. Archived series are searched
          too: matches show without opening the Archived section, with a count of how many
          matched. Press <kbd className="px-1 border rounded text-xs">Esc</kbd> to clear the search. Drag-reordering is paused while a
          search is narrowing the list, and the Trash isn’t searched.
        </p>
      </Section>
      <Section id="adding-competitors" title="Adding competitors">
        <HelpShot
          src="/help/shots/competitor-list.webp"
          alt="The Competitors tab of a keelboat series, with the class, club, and nationality fields enabled."
          caption="The Competitors tab of a keelboat series, with the class, club, and nationality fields enabled."
        />
        <p>
          On the <strong className="text-foreground">Competitors</strong> tab, add every boat that
          may start a race in the series — even those you expect to DNS every race. This ensures
          result codes are available for them.
        </p>
        <p>
          Each competitor requires a <strong className="text-foreground">sail number</strong> and a
          primary <strong className="text-foreground">name</strong> (labelled Helm, Owner,
          Competitor, or Entrant per the series’ primary-identifier setting). A sail number
          must be unique within each fleet it is entered in; boats in different fleets may
          share one. Other fields — boat name, class, owner, helm, crew,
          club, gender, age — are optional, and which of them appear in the form and tables is
          controlled by the <strong className="text-foreground">Competitor fields</strong> card on
          the <strong className="text-foreground">Settings</strong> tab. Enable{' '}
          <em>Class</em> for PY fleets with mixed classes (Laser, Firefly, Mirror) to show the boat
          class alongside each entry. Published results drop the column from any fleet whose
          boats are all one class, so a series that also races ILCA or Melges 15 fleets doesn’t
          repeat the class down their pages. Enable{' '}
          <em>Crew</em> for classes that sail with crew.
        </p>
        <p>
          A competitor can be affiliated to more than one{' '}
          <strong className="text-foreground">club</strong>, which is what Irish entry lists
          expect — the standard entry sheet has a Club column and an Other Club one.{' '}
          <em>Add club</em> in the competitor dialog adds a row, and importing an entry list
          collects every column mapped to Club rather than the last one winning, so both
          affiliations survive the import. List the club the entry is primarily sailing under
          first: that order is kept everywhere, and published results show every club, one per
          line, the way a syndicate’s owners are shown. A prize condition on a club reads
          membership, so <em>first HYC boat</em> finds a boat that also lists a visiting club.
        </p>
        {has('multi-person-fields') && (
          <>
            <p>
              Tick <em>Allow multiple</em> beside a person field in the{' '}
              <strong className="text-foreground">Competitor fields</strong> card and it takes any
              number of names: <em>Add name</em> (on the primary), <em>Add owner</em>,{' '}
              <em>Add helm</em>, or <em>Add crew</em> in the competitor dialog adds a row per
              person, so co-owned boats (“J. & M. Murphy” syndicates), offshore
              co-helms, and full keelboat crews are all first-class. A single owner-and-crew
              pairing keeps the classic one-line <em>Helm / Crew</em> in exported results; any
              more people stack one name per line. When a separate Helm column is shown, the
              crew get a column of their own beside it instead. One-line contexts such as finish entry join
              co-owners with an ampersand. The column header follows the setting, so a series
              that allows several owners is headed <em>Owners</em> rather than <em>Owner</em>,
              in the competitor list, the standings, and published results. Untick it and the
              field goes back to a single value —
              entries that already carry several names keep them and still show every row.
            </p>
            <p>
              <strong className="text-foreground">Gender</strong> and{' '}
              <strong className="text-foreground">age</strong> describe the primary person, and
              only when the primary is a single individual — add a second name and the dialog
              clears both (a syndicate entry has no single age). Nationality is different:
              national letters attach to the boat, so it stays whatever the entry declares.
            </p>
          </>
        )}
        <p>
          Enable <em>Bow number</em> when boats carry a bow number that can
          differ from the sail number they’re registered under — a competitor
          sailing a borrowed hull, say, whose bow number the finish recorders
          write down instead of the registered sail number. It’s an optional
          free-text field; when set, finish entry will also match on it (see{' '}
          <em>Entering results</em> below).
        </p>
        <HelpShot
          src="/help/shots/alternative-sail-numbers.webp"
          alt="The competitor dialog with two alternative sail numbers listed against an entry."
          caption="Alternative sail numbers listed against an entry — the numbers this boat may show, beyond the one it entered under."
        />
        <p>
          Enable <em>Alternative sail numbers</em> when boats may race under a
          number other than the one they entered with — a replacement sail after
          damage, a borrowed one, or a charter taken on mid-event. List them
          against the entry separated by commas (<em>IRL 99, 7</em>). Finish
          entry matches any of them, and a result entered under one is tagged
          with the number used, so the series records which sail the boat
          actually raced under. <em>Update handicaps</em> tries them too when a
          boat isn’t on a rating list under its registered number — list the
          number on its certificate here when the two differ. Standings and published results always show the
          registered sail number — the alternatives are there to be recognised,
          not displayed.
        </p>
        <p>
          Enable <em>Entry number</em> to record the number the organising
          authority gave an entry on its own entry list — the one on the entry
          form and the registration desk’s paperwork, which large championships
          use to refer to a boat before anyone has seen its sail. It’s free text,
          it sits in its own column, and the competitor filter matches it, so an
          entry list is enough to find the boat. Leave it unset where it would
          simply repeat the bow or sail number.
        </p>
        <p>
          Enable <em>Tally number</em> to record the safety tally a competitor
          is issued at registration and hands over when launching, so race
          management can tell who is still afloat. It’s free text and stored
          exactly as given — clubs often use a bare number, championships a
          padded one like <em>T0001</em> — and the competitor filter matches
          it, which is what you want when race management sends a note about a
          tally rather than a sail number. Sailwave has the same field, and a
          file imported from it brings its tally numbers with it.
        </p>
        <p>
          Nothing is scored from a tally number. Where the sailing instructions
          penalise a competitor for failing to tally in or out, race management
          decides the penalty and you enter it yourself, the same as any other
          discretionary penalty.
        </p>
        <p>
          Enable <em>Nationality</em> to record each entry’s 3-letter
          country code (RRS Appendix G / IOC, e.g. <em>IRL</em>, <em>GBR</em>,
          <em> FRA</em>). The input suggests codes as you type; common
          Sailwave spellings (<em>BVI</em>, <em>CKI</em>) resolve to their
          canonical form on blur. Exported HTML results show the code
          alongside a small country flag.
        </p>
        <p>
          Enable <em>Division</em> to record prize-giving subdivisions within a
          fleet — skill tiers like <em>Gold</em>/<em>Silver</em>/<em>Bronze</em>,
          or age categories such as <em>Apprentice Master</em>/<em>Grand Master</em>.
          A subdivision does not affect scoring: everyone in a fleet is still
          ranked together, and it only decides which sub-trophy an entry is
          eligible for. You can add more than one independent <em>axis</em> — a{' '}
          <em>Division</em> (Gold/Silver) and an <em>Age category</em>{' '}
          (Youth/Master), say — and rename each in the{' '}
          <strong className="text-foreground">Competitor fields</strong> card.
          Each axis shows as its own column in the competitors table, the
          standings, and exported results.
        </p>
        <p>
          Competitors are listed by sail number (see{' '}
          <em>Sorting the competitor list</em> below to order them another way).
          You can edit or delete a competitor at any time, though deleting one
          after races have been entered will also remove their finishes.
        </p>
        <p>
          To clean up several entries at once — say after a mis-import — use the{' '}
          <strong className="text-foreground">filter box</strong> above the table to narrow the
          list, then tick the competitors to remove (the header checkbox selects everything
          currently shown). The selection survives filter changes, so you can build it up across
          several filters before clicking{' '}
          <strong className="text-foreground">Delete selected</strong>. The confirmation warns you
          if any selected competitor has recorded race results, since those results are deleted
          with the entry.
        </p>
        <p>
          The same selection also drives{' '}
          <strong className="text-foreground">Set field…</strong>, which writes one value to
          every selected competitor — say, setting the Club of thirty entries to{' '}
          <em>HYC</em> in one go. The value box suggests the values already in use, so
          near-misses like <em>HYC</em> vs <em>Howth YC</em> are easy to spot and unify.
          Leaving the value empty clears the field instead. Only descriptive fields are
          offered (club, class, nationality, gender, and any division axes); handicap
          ratings have their own <strong className="text-foreground">Update handicaps</strong>{' '}
          dialog with rules for already-scored races. In a multi-fleet series the field
          list also offers <strong className="text-foreground">Fleet</strong>, which adds
          the selection to a fleet or removes it from one rather than writing a value.
          Boats a removal would leave with no fleet are kept, and removing a boat from a
          fleet drops it from that fleet’s standings and entry counts — its recorded
          finishes stay on the races.
        </p>
        <p>
          <strong className="text-foreground">Find duplicates</strong> automates the common case:
          it groups entries with the same sail number and fleet, keeps the copy with recorded
          results (or the most complete, oldest one) and selects the extras for you to review and
          delete. It never deletes anything itself — the same sail number in two different fleets
          is left alone, since class-scoped numbering can make those genuinely different boats.
        </p>
        <p>
          It also looks for <strong className="text-foreground">possible duplicates</strong>: the
          same boat or person in the same fleet under two different sail numbers, which is what a
          sail-number change between spreadsheet imports leaves behind. Those open in a review dialog
          with a <strong className="text-foreground">Merge</strong> button per group. Merging
          keeps a single entry holding all the recorded results and the newest details — including
          the newest sail number. When two of the entries both hold a finish in the same race the
          group is flagged instead of merged, since both results can’t stand; fix the finish
          sheet, then merge.
        </p>
      </Section>
      <Section id="excluded-competitors" title="Competitors that are not entered">
        <HelpShot
          src="/help/shots/excluded-competitors.webp"
          alt="The Competitors tab with one boat’s Excluded box ticked and the row shown muted; the header counts one excluded."
          caption="An excluded boat stays on the list, muted, and is counted in the header — but it is not an entrant."
        />
        <p>
          A competitor list is often longer than the entry: a class register, last season’s
          boats, a club roster most of which never turns up. Rather than delete the boats that
          haven’t entered, tick <strong className="text-foreground">Excluded</strong> on their
          row. An excluded boat stays on the list, editable and importable, but it is{' '}
          <strong className="text-foreground">not an entrant</strong>: it is scored in no race,
          sits on no standings or published page, and — this is the part that matters for
          everyone else — it does not count toward the number of boats entered, so DNC and DNF
          points (RRS A5.2, entries plus one) are based on the boats that are actually racing.
          Untick the box to enter the boat. This is Sailwave’s Exclude flag under the same name,
          and a Sailwave file imports its excluded competitors excluded rather than losing them.
        </p>
        <p>
          On the finish sheet, excluded boats are nobody’s non-finishers: they sit in a
          collapsed <strong className="text-foreground">Excluded</strong> group under the
          non-finishers, each with an <strong className="text-foreground">Include</strong>{' '}
          button. If one of them turns up on the water and you type its sail number, the sheet
          says the boat is excluded and offers to include it and record the finish in one step —
          check the entry list first. To exclude a whole roster at once, select the rows and use{' '}
          <strong className="text-foreground">Set field… → Excluded</strong>; a spreadsheet
          column headed <em>Excluded</em> imports the same way, reading 1, Y, yes, TRUE or an X
          as a mark.
        </p>
        <p>
          To exclude every boat that hasn’t sailed without ticking them one by one, turn on{' '}
          <strong className="text-foreground">Rank only boats that took part</strong> on the{' '}
          <strong className="text-foreground">Scoring</strong> card of the Settings tab. A boat with
          no result other than DNC in any race is then not an entrant — off the standings and out of
          the DNC entry count, exactly as if you had excluded it — and joins the moment it sails a
          race. The Competitors tab marks these boats <em>auto</em> beside the Excluded box; the finish
          sheet still offers them, since the sheet is where a boat stops being a no-show. This is
          Sailwave’s <em>Mark all un-sailed competitors as excluded</em> applied continuously, and a
          new sub-series starts from the same setting.
        </p>
        <p>
          Excluding a boat that already has results is allowed: its finishes stay on the sheet,
          but they no longer score, and the boats that crossed behind it move up a place — the
          same as a boat sailing the course without having entered. The Standings tab lists
          excluded boats under <strong className="text-foreground">Not shown</strong> beneath the
          tables, and the menu behind a boat’s sail number there offers{' '}
          <strong className="text-foreground">Exclude from the series</strong>; in a series with
          sub-series the same menu excludes from the sub-series on screen instead (see
          Sub-series).
        </p>
      </Section>
      <Section id="sorting-the-competitor-list" title="Sorting the competitor list">
        <HelpShot
          src="/help/shots/competitor-sorting.webp"
          alt="The competitors table sorted by club, then by sail number, each heading showing its arrow and its place in the sort."
          caption="Sorted by club first, then sail number — the small numbers beside each arrow show which column applies first."
        />
        <p>
          The list arrives ordered by sail number, counted as a number rather
          than as text — so <em>7</em> comes before <em>69</em> and{' '}
          <em>217236</em>, however many digits each carries. Entries with
          national letters group by country first.
        </p>
        <p>
          Click any column heading to sort by it instead. Click the same
          heading again to reverse the order, and a third time to return to the
          default. An arrow on the heading shows which way it is sorted.
        </p>
        <p>
          Hold <strong className="text-foreground">Shift</strong> while clicking
          to add a column to the sort rather than replacing it — so you can list
          the entries by nationality, then by gender within each nationality,
          then by sail number within that. A small number beside each arrow
          shows the order the columns apply in. Up to three columns can be
          stacked; adding a fourth drops the one you chose first. A plain click
          on any heading starts again with that column alone.
        </p>
        <p>
          Sorting only changes how the list is shown — it changes nothing about
          the entries, affects no results, and is not saved. Leaving the tab and
          coming back gives you the default sail-number order again. It also
          works alongside the filter box: filter to a club, then sort what’s
          left.
        </p>
      </Section>
      <Section id="fleets" title="Fleets">
        <HelpShot
          src="/help/shots/fleets.webp"
          alt="The Fleets card open for editing: each fleet with its own scoring system."
          caption="The Fleets card open for editing: each fleet with its own scoring system."
        />
        <p>
          A <strong className="text-foreground">fleet</strong> is a group of competitors
          scored independently. Each fleet produces its own standings — the penalty point
          base <em>N</em> is the number of competitors in that fleet, not the series total.
          A DNC in a fleet of 5 scores 6 points; a DNC in a fleet of 3 scores 4 points.
        </p>
        <p>
          Fleets are created automatically from your competitors. On the{' '}
          <strong className="text-foreground">Competitors</strong> tab, type a fleet name
          (e.g. <em>Junior</em> or <em>Senior</em>) in the{' '}
          <strong className="text-foreground">Fleet</strong> field when adding or editing a
          competitor. Leaving the field blank assigns the competitor to the{' '}
          <strong className="text-foreground">Default</strong> fleet. A fleet exists as long
          as at least one competitor belongs to it — removing the last competitor from a
          fleet removes the fleet.
        </p>
        <p>
          When only one fleet exists, the fleet concept is invisible: no fleet column appears
          in the competitors table, no fleet headings appear in the standings, and the results
          page is a single file exactly as before.
        </p>
        <p>
          For multi-fleet events,{' '}
          <strong className="text-foreground">Preview</strong> shows one fleet at a time, with a
          selector to switch between them. Each fleet downloads as its own file (e.g.{' '}
          <code className="text-foreground text-sm">my-series-junior.html</code>,{' '}
          <code className="text-foreground text-sm">my-series-senior.html</code>), containing that
          fleet’s standings and individual race results.
        </p>
        <p>
          The Settings cards save as you make changes, the way the rest of the app does —
          there is no Save button to press and nothing is lost by navigating away mid-edit.{' '}
          <strong className="text-foreground">Done</strong> just collapses the card back to its
          summary.
        </p>
        <p>
          To rename fleets or change their display order, open the{' '}
          <strong className="text-foreground">Settings</strong> tab and click{' '}
          <strong className="text-foreground">Edit ▸</strong> on the{' '}
          <strong className="text-foreground">Fleets</strong> card. You can reorder fleets
          by dragging the <strong className="text-foreground">grip handle</strong> at the start
          of each row (which determines the order they appear in standings and
          exports), and rename any fleet with the{' '}
          <strong className="text-foreground">Rename</strong> button.
        </p>
      </Section>
      <Section id="start-sequences" title="Start sequences">
        <HelpShot
          src="/help/shots/start-sequences.webp"
          alt="Three class starts at five-minute intervals in the default start sequence editor."
          caption="Three class starts at five-minute intervals in the default start sequence editor."
        />
        <p>
          For handicap series with multiple fleets starting at staggered times, the{' '}
          <strong className="text-foreground">Default start sequence</strong> editor (in{' '}
          <strong className="text-foreground">Settings ▸ Fleets</strong>, visible only in
          handicap mode) lets you describe how fleets are grouped at the start line and how
          long the gap is between consecutive starts. Once configured, creating a new race
          asks only for the first start time and generates the rest automatically.
        </p>
        <p>
          Each row is one starting signal. Add a row with{' '}
          <strong className="text-foreground">+ Add start group</strong>, drop one or more
          fleets into it from the dropdown, and — for every row after the first — set the
          interval, in minutes, between this start and the previous one. So a row labelled{' '}
          <em>+5 min after Start 2</em> means this fleet starts five minutes after Start 2,
          regardless of where Start 2 itself sits.
        </p>
        <p>
          A typical Saturday-afternoon club setup with three classes at 5-minute intervals
          looks like this:
        </p>
        <ul className="ml-6 list-disc space-y-1">
          <li>Start 1: <em>Class A</em></li>
          <li>Start 2: <em>Class B</em>, +5 min after Start 1</li>
          <li>Start 3: <em>Class C</em>, +5 min after Start 2</li>
        </ul>
        <p>
          With a first start of 14:05, that resolves to 14:05 / 14:10 / 14:15. The new-race
          dialog shows the resolved times as a preview before you confirm.
        </p>
      </Section>
      <Section id="race-fleets" title="Which fleets are in a race">
        <HelpShot
          src="/help/shots/race-starts.webp"
          alt="The Race starts editor names the fleets in a race — with gun times, or without for scratch racing."
          caption="The Race starts editor names the fleets in a race — with gun times, or without for scratch racing."
        />
        <p>
          Not every fleet sails every race — a big series can carry several
          sub-series, each made up of a different handful of boats. When you
          open a race for result entry, Sail Scoring scopes the boat list (the
          finish autocomplete, the start check-in, and the automatic{' '}
          <em>DNC</em> entries) to the boats actually in that race, so you are
          not wading through the whole entry list or clearing phantom DNCs for
          fleets that never started.
        </p>
        <p>
          The signal is the race’s starts. A boat is in the race when one
          of its fleets has a start there. <strong className="text-foreground">If
          a race has no starts recorded, every fleet is implied</strong> — the
          full series sails, exactly as before — so nothing changes for a simple
          single-fleet series.
        </p>
        <p>
          For scratch racing you usually have no gun time to record. In the{' '}
          <strong className="text-foreground">Race starts</strong> card (press{' '}
          <strong className="text-foreground">s</strong> or click{' '}
          <strong className="text-foreground">Add start</strong>), pick the
          fleets and <em>leave the gun time blank</em>. That fleets-only start
          declares which fleets are racing without affecting scoring — a race
          with no gun time is still scored on finishing order. Add a gun time
          later if the race turns out to need one.
        </p>
        <p>
          When a start carries most of the series — a club night where every
          class goes off together —{' '}
          <strong className="text-foreground">Select all</strong>, beside the
          fleet list, ticks every fleet on offer at once, stepping over any a
          different start group has already claimed.{' '}
          <strong className="text-foreground">Clear all</strong> unticks them
          again, so a start that includes all but one is two clicks.
        </p>
        <p>
          A fleet in <em>none</em> of a race’s starts is a different matter. It
          has no gun to measure elapsed time from, so a handicap fleet’s boats
          there are scored on the order they crossed the line — under the
          fleet’s rating system’s name, in a table that looks exactly like a
          corrected one. The{' '}
          <strong className="text-foreground">Standings</strong> tab says so
          above the fleet’s table, naming the races. This is what happens to a
          fleet added to a series whose races are already set up: adding one
          offers to put it in the starts a fleet already racing has, and taking
          that offer is the whole fix.
        </p>
      </Section>
      {has('race-fleet-membership') && (
        <Section id="race-by-race-fleets" title="Boats that race in a fleet for some races only">
          <HelpShot
            src="/help/shots/race-by-race-fleets.webp"
            alt="A race's Ratings & fleets tab: one boat's second fleet unticked for the race, and the fleet's count for it."
            caption="Out of one of its fleets for this race: it takes no place in that fleet's race."
          />
          <p>
            A boat’s fleets are set for the whole series, but some divisions are joined race by
            race. A two-handed class inside IRC takes the boats sailing two-handed that day; the
            same boat sails the next race fully crewed and is in the IRC fleets only. A boat
            re-classed mid-season moves class from the race its new certificate took effect.
          </p>
          <p>
            On the race, open <strong className="text-foreground">Ratings &amp; fleets</strong>{' '}
            (<strong className="text-foreground">Fleets</strong> in a scratch series). Under{' '}
            <strong className="text-foreground">Fleets in this race</strong> each boat has a box
            for each of its fleets: untick one for a boat that isn’t in that fleet this race, or use{' '}
            <strong className="text-foreground">+ fleet</strong> to put it in another fleet for this
            race only. On the finish sheet the same change is on a finished boat’s row menu —{' '}
            <strong className="text-foreground">Not in Two-Handed this race</strong> — and a fleet
            the boat is out of shows struck through beside its name. To re-class a boat, open it on
            the <strong className="text-foreground">Competitors</strong> tab and use{' '}
            <strong className="text-foreground">Changes by race…</strong> under its fleets: a grid of
            every race, and <strong className="text-foreground">From race … on</strong> to move it
            out of one fleet and into another for the rest of the series.
          </p>
          <p>
            The boat’s finish is entered once and scores in every fleet it was in. In a fleet it was
            out of for the race, it is not in that fleet’s race at all: it takes no place, the boats
            behind it move up, and it doesn’t count towards the fleet’s numbers — in high point, the
            boats in the race. It is still one of the fleet’s entries, and scores the race as a boat
            that didn’t come to the start does: no points in high point, entries + 1 in low point.
            Its cell shows the points with a dash, and a line under the table explains it. A boat
            that raced in a fleet for some races only has a marker by its sail number saying how many.
          </p>
          <p>
            Sailwave can only do this with a second competitor record, an alias, whose results are
            entered separately; here there is one boat and one finish, so the fleets can’t disagree.
          </p>
        </Section>
      )}
      <Section id="adding-races" title="Adding races">
        <HelpShot
          src="/help/shots/add-races-bulk.webp"
          alt="Add multiple races previews every race day before anything is created."
          caption="Add multiple races previews every race day before anything is created."
        />
        <p>
          On the <strong className="text-foreground">Races</strong> tab, create a race for each
          race sailed. A race number is assigned automatically; a date is optional. You can create
          all races upfront or add them one at a time as the series progresses.
        </p>
        <p>
          For a season of races on a fixed weekday — a weekly Tuesday series, a fortnightly
          league — use the chevron beside{' '}
          <strong className="text-foreground">Add race ▸ Add multiple races…</strong> (or press{' '}
          <kbd>m</kbd>). Pick the first race’s date, choose weekly or fortnightly, and set either a
          number of races or an end date; the dialog previews the dates before you commit. An
          optional name is applied to every race, and for handicap series with a start sequence the
          first start time runs that sequence in each one. The races are appended after any existing
          ones — postpone, rename, or drop any single date afterwards exactly like a hand-added race.
        </p>
        <p>
          Where several races are sailed each day — four Sundays of three races, or a regatta on
          consecutive days (choose <strong className="text-foreground">Daily</strong>) — set{' '}
          <strong className="text-foreground">Races each day</strong>. The count then counts race
          days, and the preview lists each day with its race numbers. In a handicap series only the
          first race of each day gets the first start time: the later ones get the same starts with
          no gun time, since they start once the race before is in — enter each gun time on the day.
        </p>
        <p>
          A calendar is rarely that even. In the preview, <strong className="text-foreground">−</strong>{' '}
          and <strong className="text-foreground">+</strong> change one day’s races and{' '}
          <strong className="text-foreground">×</strong> skips the day — a bank holiday, a club
          event — and the race numbers follow. Those changes belong to the list as generated:
          changing the dates, the repeat, the races each day or how many starts it again.
        </p>
        <p>
          The Races tab lists races under the day they are sailed on, so a day of three races
          sits under one heading, and each race shows how many finishers have been recorded —{' '}
          <em>No results yet</em> until anything is. Click
          a race to open the result entry screen for it. The race date is shown beneath the
          heading there —
          click it to change it (handy after an import that guessed the date, or if a race is
          re-sailed on another day).
        </p>
        <p>
          A race can also carry a <strong className="text-foreground">name</strong> alongside its
          number — “New Year’s Day Race”, “Round the Island”, “Race 3 (re-sail)”. Open the race and
          click <strong className="text-foreground">Add name</strong> beneath the heading; the name
          appears on the Races tab and in the published results (the column stays{' '}
          <em>R1</em>, <em>R2</em>… so tables stay compact). Clear the field to drop the name.
        </p>
        <p>
          Races can be <strong className="text-foreground">reordered</strong> by dragging the{' '}
          <strong className="text-foreground">grip handle</strong> at the start of each row, or by
          focusing a row and pressing <kbd>Alt</kbd>+<kbd>↑</kbd> / <kbd>Alt</kbd>+<kbd>↓</kbd> to
          move it one place earlier or later. To slot a race in mid-series — a postponed race
          re-sailed between two others, or a make-up race — use a row’s{' '}
          <strong className="text-foreground">⋮ menu ▸ Insert race above / below</strong>. Races
          renumber automatically to stay in order; existing redress (RDG) pools follow their races,
          so reordering or inserting never disturbs a previously scored redress.{' '}
          <strong className="text-foreground">⋮ menu ▸ Delete race…</strong> removes a race and
          every result recorded for it, after asking first.
        </p>
      </Section>
      {has('schedule-import') && (
        <Section id="importing-a-schedule" title="Importing a race schedule">
          <HelpShot
            src="/help/shots/schedule-import.webp"
            alt="Import schedule previews every race with its starts before anything is created."
            caption="Import schedule previews every race with its starts before anything is created."
          />
          <p>
            When the club has already written the season down — irregular race days, guns that
            differ race to race, fleets that don’t sail every race — import it rather than typing it
            in. Use the chevron beside{' '}
            <strong className="text-foreground">Add race ▸ Import schedule…</strong> (or press{' '}
            <kbd>t</kbd>) and pick a .csv or .xlsx with one row per race.
          </p>
          <p>
            Each row needs a <strong className="text-foreground">date</strong>; a typed date is read
            day first, so <em>8/11/2025</em> is the 8th of November, and a row with no date is left
            out and named. A <strong className="text-foreground">name</strong> column labels the race,
            and a <strong className="text-foreground">race number</strong> column orders the rows —
            the races are added after any already in the series and numbered from there. Give the
            guns in one of two ways:
          </p>
          <ul className="list-disc space-y-1 pl-6">
            <li>
              <strong className="text-foreground">One Start column</strong> — the first gun of each
              race, run through the series’ default start sequence, the same as Add multiple races.
            </li>
            <li>
              <strong className="text-foreground">A column for each fleet</strong>, headed with the
              fleet’s name (<em>ILCA &amp; 420</em>, or <em>Start: ILCA &amp; 420</em>). Fleets on the
              same time share a start; a blank or a dash means that fleet doesn’t sail the race.
            </li>
          </ul>
          <p>
            Write <em>ASAP</em> or <em>TBC</em> where a gun isn’t fixed — the second race of a day
            usually goes as soon as possible after the first. That race gets its starts with no gun
            time, to enter on the day; fleets the default start sequence sends off together share
            one. Anything else that isn’t a time is reported against its row
            rather than guessed at.
          </p>
          <p>
            The columns are matched to fields and fleets for you; any the import doesn’t recognise
            can be pointed at the right one, or ignored. The preview lists every race with its starts
            before anything is created.
          </p>
        </Section>
      )}
      {has('race-management-metadata') && (
        <Section id="race-management-metadata" title="Race conditions and the management team">
          <HelpShot
            src="/help/shots/race-management.webp"
            alt="The race record: wind range and direction, course notes, and the management team."
            caption="The race record: wind range and direction, course notes, and the management team."
          />
          <p>
            A race is more than its finishing order. What it was sailed in, and who ran it, belong
            on the record too — and in the case of wind, they are a scoring input in waiting. Open
            a race and click the record line in its header (or{' '}
            <strong className="text-foreground">Race record…</strong> from its row on the{' '}
            <strong className="text-foreground">Races</strong> tab, or press{' '}
            <kbd className="px-1 border rounded text-xs">r</kbd>).
          </p>
          <p>
            <strong className="text-foreground">Wind</strong> is recorded as a range — a minimum
            and a maximum in knots — plus a direction from the sixteen points of the compass. A
            range rather than one figure because that is what a race officer stipulates, and
            because handicap systems that select a rating from the conditions use the average of
            the two. Record just one of the two if that is all you have. The{' '}
            <strong className="text-foreground">Course and notes</strong> field is free text: the
            course sailed, the tide, or anything else worth keeping.
          </p>
          <p>
            The <strong className="text-foreground">race management team</strong> is a list of
            names, each with a role. The roles are World Sailing’s, from its Race Management
            Manual, rather than club usage — so what a club calls the{' '}
            <strong className="text-foreground">OOD</strong> or Officer of the Day is a{' '}
            <strong className="text-foreground">Race Officer</strong> here, and the person
            recording finishes is a <strong className="text-foreground">Recorder</strong>. Offering
            one fixed list keeps two names for the same job from both appearing in your results.
          </p>
          <p>
            The manual covers race management and stops there, so the last option in the list is{' '}
            <strong className="text-foreground">Other…</strong>, which opens a box for you to write
            the role yourself — a beach master, a rescue coordinator, a jury secretary, anyone
            whose part in the day belongs on the record. It then reads exactly as you typed it,
            everywhere the team appears. Leave the box empty and that person is simply listed by
            name. Reach for it for the jobs the list doesn’t have rather than for the ones it
            does: typing “OOD” beside someone else’s “Race Officer” is the one thing the fixed
            list is there to prevent.
          </p>
          <p>
            The order is yours: rows stay exactly as you arrange them rather than being sorted by
            seniority, all the way through to the published page, so a club series can lead with
            the week’s duty officer. Drag a row by the handle on its left to move it — or, from
            the keyboard, focus the handle, press{' '}
            <kbd className="px-1 border rounded text-xs">Space</kbd> to pick the row up, move it
            with the arrow keys, and press{' '}
            <kbd className="px-1 border rounded text-xs">Space</kbd> again to drop it.
          </p>
          <p>
            There are two places to record a team, and they are kept separate on purpose.{' '}
            <strong className="text-foreground">Series Settings</strong> holds the{' '}
            <em>standing</em> team for the event — what a regatta with the same people all week
            wants. Each race holds its <em>own</em> team — what a club series with a rotating duty
            wants. Neither one inherits from or overrides the other: fill in both and both appear.
          </p>
          <p>
            <strong className="text-foreground">Officials are not published unless you say so.</strong>{' '}
            These are the names of people who are not competitors, so the{' '}
            <strong className="text-foreground">Publish the race management team</strong> switch on
            Series Settings is off by default. While it is off, no team — the standing one or any
            race’s — appears on a published page or in the data export attached to it. Conditions
            are always published; they describe the racing rather than a person. Once published,
            the standing team sits folded away at the foot of each results page, under{' '}
            <strong className="text-foreground">Race management team</strong>; a race’s own team
            is shown with that race.
          </p>
        </Section>
      )}
      {has('sub-series') && (
        <Section id="sub-series" title="Sub-series">
          <HelpShot
            src="/help/shots/sub-series.webp"
            alt="A season kept in one series: Overall, Spring, and Summer blocks over the same races."
            caption="A season kept in one series: Overall, Spring, and Summer blocks over the same races."
          />
          <p>
            A season often scores as several series that share one entry list and fleet structure —
            a Winter block and a Spring block sailed back-to-back, or a Tuesday series and a
            Saturday series running in parallel — each with its own standings, discards, and prizes.
            Sub-series let you keep that whole season in a single series. On the{' '}
            <strong className="text-foreground">Races</strong> tab, click{' '}
            <strong className="text-foreground">New sub-series</strong>, give it a name, and tick the
            races it includes. A race can belong to several sub-series (a season “Tuesday Overall”
            alongside per-series Tuesday tables), and a one-off feature race can be its own
            one-race sub-series.
          </p>
          <p>
            Turning this feature on drops a worked example —{' '}
            <strong className="text-foreground">Sample Club League 2026</strong> — into your series
            list, with an overall table, Spring and Summer blocks, a fleet-scoped championship, and a
            continued handicap chain already set up to explore. Delete it whenever you like.
          </p>
          <p>
            Each sub-series is scored on its own. By default a boat that entered the series but never started this sub-series
            is still scored DNC in it, just like a plain series. To rank only the boats that actually
            took part — leaving the no-shows off this sub-series’ table and out of its DNC entry
            count — tick{' '}
            <strong className="text-foreground">Rank only boats that took part</strong> in the
            editor. Removing a sub-series leaves the races themselves untouched.
          </p>
          <p>
            A sub-series takes the series’ discard rule and applies it to its own races, so a
            five-race block in a series that discards one from five discards one. When the sailing
            instructions give a block a rule of its own, choose it under{' '}
            <strong className="text-foreground">Discards</strong> in the sub-series editor:{' '}
            <strong className="text-foreground">No discards</strong>, for a points trophy that
            counts every race; <strong className="text-foreground">Count the best</strong> so many
            races, for a coastal series counting its best 3 inside a season counting its best 5; or{' '}
            <strong className="text-foreground">Its own rule</strong>, set out by step as on the
            Scoring card. The sub-series line on the Races tab, its standings caption and its
            published pages all state the rule it uses.
          </p>
          <p>
            Either way, the boats a sub-series leaves off its table are listed beneath it under{' '}
            <strong className="text-foreground">Not shown</strong>, each with the reason, so
            nothing goes missing silently. Two per-boat answers override the rule for one
            sub-series only: <strong className="text-foreground">Include</strong> on a boat in
            that list keeps it on the table although it never sailed the block — it entered, so
            it scores DNC in every race and counts toward everyone else’s DNC points — and{' '}
            <strong className="text-foreground">Exclude from this sub-series</strong>, on the
            menu behind a boat’s sail number in the table, drops it from this block while it is
            scored normally everywhere else. The sub-series editor lists these overrides for
            review and lets you remove one.
          </p>
          <p>
            For progressive handicaps (NHC, ECHO), each sub-series computes its own ratings over its
            own races — the correct behaviour when different boats sail different days, since a
            handicap rates a boat against whoever actually raced. To continue one sub-series’ ratings
            into the next (a Series 1 → Series 2 carry, or a single chain across a season), set{' '}
            <strong className="text-foreground">Continue handicaps from</strong> in the sub-series
            editor.
          </p>
          <p>
            By default a sub-series scores every fleet. In a multi-fleet series you can narrow it
            under <strong className="text-foreground">Fleets</strong> in the editor — a
            Cruisers-only championship that leaves the Whitesails fleet out of its tables, for
            instance. Only the chosen fleets are scored and published for that view.
          </p>
          <p>
            To strike a single race for one fleet only — a single-competitor heat that doesn’t
            count, or a race abandoned for one class but not another — open{' '}
            <strong className="text-foreground">Per-fleet race exclusions</strong> in the editor and
            tick the fleet to exclude for that race. The race still counts for the other fleets; for
            the excluded one it scores nothing, earns no discard, and (for NHC/ECHO) doesn’t move
            the handicap.
          </p>
        </Section>
      )}
      <Section id="creating-a-follow-on-series" title="Creating a follow-on series">
        <HelpShot
          src="/help/shots/follow-on-series.webp"
          alt="Creating a follow-on series: pick the name and start date; competitors and handicaps carry over."
          caption="Creating a follow-on series: pick the name and start date; competitors and handicaps carry over."
        />
        <p>
          To set up the next series of a season —{' '}
          <em>Spring Series 1</em> into <em>Spring Series 2</em> — or this year’s series again for
          next year, pick{' '}
          <strong className="text-foreground">Create follow-on series…</strong> from the series’
          row menu on the home page, or from the{' '}
          <strong className="text-foreground">Actions</strong> menu in the series header. The new
          series starts with the same settings, fleets, and competitors; none of the old series’
          races or results come along, so there is nothing to clear out. It works from an archived
          series too.
        </p>
        <p>
          For progressive-handicap fleets (NHC, ECHO), each competitor’s starting handicap in the
          new series is its handicap after the old series’ last scored race, so the ratings pick up
          exactly where they left off. Competitors that never raced keep the starting handicap they
          had. Static ratings (IRC, PY, VPRS) and ORC certificates carry over unchanged.
        </p>
        <p>
          For a new year, check the ratings before the first race: last year’s certificates and
          numbers may have been replaced, and your club may start its NHC or ECHO fleets from fresh
          figures.{' '}
          <strong className="text-foreground">Update handicaps</strong> on the Competitors tab sets
          them. Use it as well if handicaps in the old series change later (a reinstated
          competitor, a corrected finish). The Competitors tab of the new series notes which series
          it was carried forward from.
        </p>
        <p>
          The new series keeps its predecessor’s category but starts unpublished, with its own
          name and start date — both asked for when you create it.
        </p>
      </Section>
      {has('split-fleets') && <SplitFleetsSection />}
      {has('split-fleets') && <SplitFleetBoatsSection />}
      {has('split-fleets') && <SplitFleetRepechageSection />}
      {has('world-sailing-id') && (
      <Section id="world-sailing-id" title="World Sailing Sailor IDs and seeding">
        <HelpShot
          src="/help/shots/world-sailing-id.webp"
          alt="A competitor's World Sailing ID, recorded for the primary sailor."
          caption="A competitor's World Sailing ID, recorded for the primary sailor."
        />
        <p>
          A <strong className="text-foreground">World Sailing Sailor ID</strong> is the
          free, unique identifier tied to a sailor’s World Sailing profile —{' '}
          <code className="font-mono text-xs">IRLMM1</code>, a nation code, initials, and
          a number. Most international notices of race require one to enter. Switch on the{' '}
          <strong className="text-foreground">World Sailing ID</strong> field in{' '}
          <strong className="text-foreground">Competitor fields</strong> on the series
          Settings tab, and a spreadsheet import picks the column up automatically —
          “World Sailing ID”, “Sailor ID”, or Sailwave’s
          “HelmID”. Published results show the ID as a link to the
          sailor’s World Sailing biography.
        </p>
        <p>
          The ID belongs to a person, and Sail Scoring records it for the{' '}
          <em>primary sailor</em> on each entry. There is nowhere to put a crew’s ID.
        </p>
        <h3 className="text-foreground font-medium mt-4">Seeding ranks</h3>
        <p>
          Championships that split into qualifying fleets assign the first day’s
          fleets from a ranking the organising authority supplies — a World Sailing
          ranking table for an Olympic class, or a class association’s own list. That
          ranking lands in Sail Scoring as a{' '}
          <strong className="text-foreground">Seeding rank</strong> column on the entry
          list you import: add the column to your entry spreadsheet, import it again,
          and the ranks attach to the competitors already there. Headers reading
          “Seed”, “Seeding” or “Rank” are picked up automatically, and any column can
          be mapped by hand.
        </p>
        <p>
          Write the rank the ranking states — a global rank of 3, 17 or 240, not
          renumbered from one. Only the order matters to the{' '}
          <strong className="text-foreground">Split Fleets</strong> initial assignment,
          and keeping the published numbers lets you check the entry list against the
          document it came from. Sailors the ranking doesn’t cover are left with no
          rank and sort below those it does; the assignment dialog lets you choose
          whether that tail goes in sail-number order or spread by nation.
        </p>
        <h3 className="text-foreground font-medium mt-4">Checking the IDs</h3>
        <p>
          <strong className="text-foreground">Check Sailor IDs</strong> looks every ID up
          in World Sailing’s own datafeed and reports each one as valid, unknown to
          World Sailing, not in the ID format at all, or a mismatch — the ID resolves, but
          to a different name or nation than you have. A mismatch is what catches two
          digits transposed on an entry form.
        </p>
        <p>
          Nothing is corrected for you: World Sailing’s record can be years out of
          date and your entry list is what the event runs on. The one exception is a
          nationality you don’t hold at all, which the dialog offers to fill in.
        </p>
      </Section>
      )}
    </>
  );
}
