'use client';

import { useFeatures } from '@/components/features-provider';

import { HelpShot, Section } from '../ui';

/** The “Data in and out” chapter — rendered by the /help/data-in-and-out route and,
 *  loaded on demand, by the help panel. */
export default function DataInAndOut() {
  const { has } = useFeatures();
  return (
    <>
      <Section id="importing-competitors" title="Importing competitors from a spreadsheet">
        <HelpShot
          src="/help/shots/fleet-planning-import.webp"
          alt="The Fleets step: the fleets an entry list implies, before the columns are mapped."
          caption="The Fleets step: the fleets an entry list implies, before the columns are mapped."
        />
        <p>
          If your entry list is already in a spreadsheet, you can import it directly rather than
          typing each competitor by hand. On the{' '}
          <strong className="text-foreground">Competitors</strong> tab, click{' '}
          <strong className="text-foreground">Import spreadsheet</strong> (or press{' '}
          <strong className="text-foreground">i</strong>) and select a CSV or Excel (.xlsx)
          file. If an Excel workbook has several sheets with data, you pick which sheet to
          import first. Old-format .xls files are not supported — save them as .xlsx or CSV.
        </p>
        <p>
          Excel cells import as they are displayed. One caveat comes from Excel itself: a
          sail number with leading zeros (like <code className="text-foreground text-sm">007</code>)
          is silently turned into the number 7 <em>as you type it into the spreadsheet</em>{' '}
          unless the column is formatted as Text — no importer can restore what the
          spreadsheet already dropped.
        </p>
        <p>
          The import has two steps. <strong className="text-foreground">Fleets</strong> comes
          first — it decides what the import creates — and then{' '}
          <strong className="text-foreground">map columns</strong> handles the rest of the
          spreadsheet.
        </p>
        <HelpShot
          src="/help/shots/competitor-import.webp"
          alt="Column mapping, with a sample of what each column holds."
          caption="Column mapping, with a sample of what each column holds."
        />
        <p>
          The mapping step shows each column in the file alongside a sample of its values. Use the
          dropdown next to each column to map it to a competitor field — sail number, helm name,
          boat name, class, crew name, club, gender, age, or a subdivision axis. Columns you
          do not need can be left as <strong className="text-foreground">(ignore)</strong>. Sail
          number is the only required mapping; all other fields are optional. A{' '}
          <em>Division</em> or <em>Category</em> column maps to a
          subdivision axis: it lands on the matching axis if you already have one, or you can pick{' '}
          <strong className="text-foreground">New subdivision axis</strong> to create one from the
          column heading (so a sheet with both a Division and an Age-category column brings in both).
          The grouping and rating columns are not in this dropdown — they belong to the Fleets step,
          and are listed there so you can go back and change them.
        </p>
        {has('multi-person-fields') && (
        <p>
          Person fields (owners, helms, crew, or the primary itself) take several names two ways,
          and both can be combined. Sheets with one column per person (<em>Owner 1</em>,{' '}
          <em>Owner 2</em>, or <em>Crew 1</em>…<em>Crew 3</em>) map every column to the same
          field; the names are kept in column order. Mapping a second column to a field is
          taken as asking for it — the mapping step says which fields it is opening to several
          names, and ticks <em>Allow multiple</em> for them on the series when you import, so a
          new series does not have to be set up for it first. Or several names can share one cell
          separated by semicolons (Sailwave’s{' '}
          <code className="text-foreground text-sm">{'<br>'}</code> convention and line breaks
          also work) — the sample column previews how a cell will split before you import.
          Commas and <em>&</em> are never treated as separators, so surname-first names
          (“MOUSE, Micky”), shared-surname pairs (“Alice & Bob Byrne”), and “J & M
          Murphy” co-owners come through intact as one entry each. Rows that arrive with more
          than one primary name carry no gender or age, whatever those cells say.
        </p>
        )}
        <p>
          A competitor can be assigned to more than one fleet by separating fleet names with a
          pipe character in the grouping column — for example,{' '}
          <code className="text-foreground text-sm">PY|M15</code> enters a Melges 15 in both the
          PY handicap fleet and the M15 scratch fleet. This matches the convention used by
          Sailwave exports.
        </p>
        <p>
          The <strong className="text-foreground">Fleets</strong> step asks two things about the
          file — which column splits the boats into fleets, and which columns hold ratings — and
          shows you the fleets that follow. A column named <em>Fleet</em> is used for grouping
          automatically. If there isn’t one, everybody lands in a single fleet and you are offered
          the columns that could split them: pick <em>Class</em>, or leave it, since single-fleet
          series are perfectly normal.
        </p>
        <p>
          Each fleet’s scoring system comes from the rating columns. If every boat in a group
          carries one rating system (say IRC), one fleet is created and configured for IRC. If the
          group has a mix — IRC for some boats, ECHO for others — it splits into{' '}
          <code className="text-foreground text-sm">CR 0 (IRC)</code> and{' '}
          <code className="text-foreground text-sm">CR 0 (ECHO)</code>, and each boat joins the
          fleet matching its ratings.
        </p>
        <p>
          That is a starting point, not the answer. You can rename any proposed fleet, change who
          is in it (<strong className="text-foreground">All boats</strong> or just the ones with a
          rating), remove it, or add a fleet the spreadsheet says nothing about with{' '}
          <strong className="text-foreground">Also score on</strong> — scratch alongside a handicap
          fleet for line-honours awards, or an IRC fleet when the certificates haven’t arrived yet.
          An added rating fleet takes the whole group, because the entry list can’t say who holds a
          certificate; the import’s last step offers to fetch the ratings, which is what trims the
          fleet to the boats the rating list actually rates.
        </p>
        <p>
          When the grouping column is doing double duty as a class label — a <em>Fleet</em> column
          reading “Cruisers 2” with no separate <em>Class</em> column — the first import into a
          series also proposes mapping it to{' '}
          <strong className="text-foreground">Class</strong>, so the grouping isn’t lost when boats
          are split across rating fleets. It shows up in the mapping step like any other column, so
          you can drop it if the fleet names aren’t classes.
        </p>
        <p>
          Clicking <strong className="text-foreground">Import</strong> adds any new competitors and
          updates existing ones matched by sail number. When an existing competitor’s fields are
          unchanged by the import, they are counted as{' '}
          <strong className="text-foreground">unchanged</strong> rather than updated. Any rows
          missing a sail number are skipped and listed in the summary.
        </p>
        <p>
          When the import leaves a fleet scored on a system nobody has a rating for — an IRC or
          ORC fleet added to an entry list that carried no certificates — the summary ends with{' '}
          <strong className="text-foreground">Ratings</strong>: it names how many boats in which
          fleet are missing which rating, and offers to fetch them. That runs the same{' '}
          <strong className="text-foreground">Update handicaps</strong> source you would reach from
          the Competitors tab, so the rating list both fills in the ratings it has and offers the
          boats it doesn’t rate for removal from the fleet — the import finishes with nobody left
          carrying a missing-rating warning. Skipping it changes nothing: the same source is there
          whenever the certificates are.
        </p>
        <p>
          Because matching is by sail number, a boat that changed its number between imports
          would normally come in as a duplicate. The importer watches for this: when a row’s
          sail number is new to the series, the old number is missing from the spreadsheet, and the boat
          or person matches an existing competitor in the same fleet, it pauses to ask{' '}
          <strong className="text-foreground">Sail number changes?</strong> before importing.
          Accepted rows update the existing competitor under the new number — keeping its
          recorded results — instead of creating a second entry.
        </p>
      </Section>
      {has('rrs-import') && (
      <Section id="rrs-org-push" title="Pushing the competitor list to rrs.org">
        <HelpShot
          src="/help/shots/rrs-push.webp"
          alt="Pushing the entry list to an rrs.org event."
          caption="Pushing the entry list to an rrs.org event."
        />
        <p>
          racingrulesofsailing.org (RRS.org) runs the protest and jury side of many
          events — protest filing, hearing schedules, the online notice board — and
          needs the same competitor list you score. The{' '}
          <strong className="text-foreground">Import</strong> button on the
          Competitors tab can push your list to an rrs.org event: tick{' '}
          <strong className="text-foreground">Import to rrs.org</strong> and paste the
          event’s <strong className="text-foreground">UUID</strong>, found in the
          event details at the top of the rrs.org Event Panel. Sail Scoring remembers
          the UUID for the series, so a re-push after the entry list changes is just a
          couple of clicks.
        </p>
        <p>
          You can push on its own, or combine it with a spreadsheet import in one step
          by ticking both options. Combining is how contact details reach rrs.org: Sail
          Scoring deliberately does not store emails, phone numbers, or MNA membership
          numbers, but when your spreadsheet has those columns the importer relays them to
          rrs.org alongside the import and then discards them. Phone numbers are
          converted to international format (e.g.{' '}
          <code className="text-foreground text-sm">+353861234567</code>) using each
          competitor’s nationality; numbers that can’t be converted are sent
          blank and listed in the summary. A push without a spreadsheet sends those fields
          blank.
        </p>
        <p>
          Most fields map automatically — sail number, nationality (also used as the
          World Sailing MNA code), names, boat name, class, and club. rrs.org has a
          single <em>division</em> slot; choose whether it gets the fleet name, one of
          your subdivision axes, or nothing. Owner and crew names are not sent —
          rrs.org has no fields for them.
        </p>
        <p>
          Each push <strong className="text-foreground">replaces</strong> all
          competitors previously imported into the rrs.org event via its API,
          including any edits made to them on rrs.org since — so push the full,
          corrected list rather than editing on both sides. Competitors entered
          manually on rrs.org are never affected. After a push, rrs.org records any
          per-record problems on its Event Panel; review the imported entries there.
        </p>
      </Section>
      )}
      <Section id="saving-and-sharing" title="Saving and sharing a series">
        <HelpShot
          src="/help/shots/series-actions.webp"
          alt="Save to File, Update from File, Create follow-on series, Duplicate, and Copy to workspace all live on the series actions menu."
          caption="Save to File, Update from File, Create follow-on series, Duplicate, and Copy to workspace all live on the series actions menu."
        />
        <p>
          All changes are saved automatically to your account as you score — there is no Save
          button. The series is reachable from any device you sign in on, and panel members in
          a shared org workspace see edits in close to real time.
        </p>
        <p>
          To back up a series or share it with someone outside your workspace, open the{' '}
          <strong className="text-foreground">⋯</strong> menu in the series header and click{' '}
          <strong className="text-foreground">Save to File</strong>. This downloads a{' '}
          <code className="text-foreground text-sm">.sailscoring</code> file containing the
          complete series — all competitors, races, and results. You can save the file to Google
          Drive, Dropbox, or email it to a co-scorer.
        </p>
        <p>
          To open a series from a file, click{' '}
          <strong className="text-foreground">Import Series</strong> on the home screen and choose{' '}
          <strong className="text-foreground">Sail Scoring file</strong>. Select the{' '}
          <code className="text-foreground text-sm">.sailscoring</code> file. If the series is
          already in your workspace, you will be asked whether to update the existing copy or open
          it as a separate one.
        </p>
        <p>
          To bring a series someone else is scoring into your workspace, open the{' '}
          <strong className="text-foreground">⋯</strong> menu on the existing series and
          click <strong className="text-foreground">Update from File…</strong>. The app checks
          whether the incoming file is a clean continuation of the workspace copy and warns you
          if both copies have diverged.
        </p>
        <p>
          If you used Sail Scoring before sign-in was required and have series saved in this
          browser, the home page shows a banner offering to{' '}
          <strong className="text-foreground">Move to my account</strong>. The migration runs
          one series at a time and is safe to re-run — the banner only counts series that
          haven’t already been moved.
        </p>
      </Section>
      {has('sailwave-import') && (
        <Section id="sailwave-import" title="Importing from Sailwave">
          <HelpShot
            src="/help/shots/sailwave-import.webp"
            alt="The Sailwave import wizard previewing a .blw file"
            caption="The Sailwave import wizard previews the detected fleets, competitors, and races before anything is created."
          />
          <>
            <p>
              To bring a season across from Sailwave, click{' '}
              <strong className="text-foreground">Import Series</strong> on the home screen,
              choose <strong className="text-foreground">Sailwave file</strong>, and
              pick the <code className="text-foreground text-sm">.blw</code> series file from
              Sailwave. The wizard previews the fleets, competitors, and races, then creates the series
              with ratings and any results Sailwave already had — fill in the per-fleet scoring system
              if it auto-detects wrongly, and adjust any race dates Sailwave didn’t carry across.
            </p>
            <p>
              If the file has prize-giving subdivisions — Sailwave’s Division field, and/or the helm
              age group (often retitled to something like <em>Category</em>) — the wizard detects each
              as its own column and shows the headings it found. The values are imported exactly as
              Sailwave stored them (e.g. age-band codes like <em>GGM</em>); you can rename the first
              column heading before importing, and rename, add, or remove columns afterwards from{' '}
              <strong className="text-foreground">Settings</strong> and the{' '}
              <strong className="text-foreground">Competitors</strong> tab.
            </p>
            <p>
              If you keep scoring a series in Sailwave and treat Sail Scoring as the publishing
              front end, open the series’ <strong className="text-foreground">⋯</strong> menu
              and click <strong className="text-foreground">Update from Sailwave file…</strong>{' '}
              (shown only for series that were imported from Sailwave). Pick a fresh{' '}
              <code className="text-foreground text-sm">.blw</code> export and the wizard replaces the
              competitors, fleets, races and results from the file while keeping the series name,
              venue, competitor-field setup and publishing destination. Your published results
              don’t change until you publish again.
            </p>
          </>
        </Section>
      )}
      {has('sailwave-export') && (
        <Section id="sailwave-export" title="Exporting to Sailwave">
          <HelpShot
            src="/help/shots/sailwave-export.webp"
            alt="The Export to Sailwave dialog listing what the Sailwave copy will not carry"
            caption="Before the download, the export says what Sailwave cannot carry from this series."
          />
          <>
            <p>
              What if Sail Scoring is down, or breaks, on the day it matters? You can carry any
              series across to Sailwave and finish the scoring there. Open the series&rsquo;{' '}
              <strong className="text-foreground">⋯</strong> menu and click{' '}
              <strong className="text-foreground">Export to Sailwave…</strong> (or press{' '}
              <strong className="text-foreground">Shift+S</strong> on any tab of the series).
              This downloads a <code className="text-foreground text-sm">.blw</code> file that
              opens in Sailwave 2.38; run <em>Score series</em> there and the standings are yours
              again. (Sailwave’s NHC wants a race to put the adjusted handicaps into, so on
              a one-race series it asks you to add a second, empty race first.) If you want a warm
              standby, export at the end of each race day — the{' '}
              <code className="text-foreground text-sm">.sailscoring</code> file from{' '}
              <strong className="text-foreground">Save to File</strong> remains the complete
              copy of the series.
            </p>
            <p>
              The file carries the scoring inputs, laid out the way Sailwave expects them: each
              fleet with its scoring system and ratings (a boat scored in two fleets becomes a
              primary record plus an alias, as Sailwave models dual scoring), the entry list, each
              race&rsquo;s starts, and every finish with its time, place or code, redress included,
              plus the discard profile and whether DNF scores from series entries or from the
              starting area. Sail Scoring&rsquo;s own results do not travel &mdash; Sailwave
              re-scores from the inputs, which is what makes the copy a fallback rather than a
              frozen snapshot.
            </p>
            <p>
              Sailwave cannot express everything a series can hold. Sub-series, split-fleet
              rounds, races that must count or are discarded first, points multipliers, custom
              NHC parameters, ORC ratings, the progressive side of ECHO, and subdivision columns
              stay behind, as do a discretionary penalty other than one point and a scoring
              penalty other than 20%. When any of these apply, the export lists them before the
              download so you know what the Sailwave copy is missing.
            </p>
          </>
        </Section>
      )}
      {has('spreadsheet-export') && (
        <Section id="spreadsheet-export" title="Exporting to a spreadsheet">
          <HelpShot
            src="/help/shots/spreadsheet-export.webp"
            alt="The Results sheet of an exported workbook: one row per boat per race, with ratings, elapsed and corrected times, points and discards"
            caption="The Results sheet: one row per boat per race, ready to filter, sort or pivot."
          />
          <>
            <p>
              To work on a series in Excel, Google Sheets or Numbers, open the series&rsquo;{' '}
              <strong className="text-foreground">Actions</strong> menu and click{' '}
              <strong className="text-foreground">Export to spreadsheet</strong> (or press{' '}
              <strong className="text-foreground">Shift+X</strong> on any tab of the series).
              This downloads an Excel workbook (<code className="text-foreground text-sm">.xlsx</code>)
              with everything the series holds and everything it scores. Use it for pivot
              tables and charts, a handicap committee&rsquo;s review of how boats sailed
              against their ratings, a club&rsquo;s own trophy sheet, or a cross-check against
              another scoring program.
            </p>
            <p>The workbook has a sheet for each part of the series:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>
                <strong className="text-foreground">About</strong>: the series and how it is
                scored: points, discards, and any scoring codes of its own.
              </li>
              <li>
                <strong className="text-foreground">Fleets</strong>,{' '}
                <strong className="text-foreground">Competitors</strong> and{' '}
                <strong className="text-foreground">Races</strong>: the setup, with every
                competitor field, rating and certificate, and each start&rsquo;s gun, course
                and conditions.
              </li>
              <li>
                <strong className="text-foreground">Finishes</strong>: the finish sheets as
                entered, in crossing order, unknown sail numbers included.
              </li>
              <li>
                <strong className="text-foreground">Results</strong>: one row for each
                competitor in each race in each fleet, as scored: place, code, points, whether
                the score is discarded, the rating applied, elapsed and corrected times, and
                time to win. For NHC and ECHO it also has the next rating and the working
                behind it.
              </li>
              <li>
                <strong className="text-foreground">Standings</strong>: the familiar table,
                with rank, total, net and a points column for each race. Discarded scores
                are grey.
              </li>
            </ul>
            <p>
              Results is laid out for analysis, so it can be filtered, sorted or pivoted
              directly. Times are real spreadsheet times, so they add up and average, and
              each time has a column in seconds beside it. Points are always numbers: a
              code such as DNF has its own column, and discarded is true or false. Sail
              numbers are kept as text, so leading zeros survive.
            </p>
            <p>
              The workbook shows the series as currently scored, which may differ from what
              was last published. Its columns don&rsquo;t follow the results columns chosen
              for publishing: every column the series has data for is included. The export
              is one-way, so Sail Scoring can&rsquo;t open a workbook. To keep a copy of the
              series or move it, use{' '}
              <strong className="text-foreground">Save to File</strong>.
            </p>
          </>
        </Section>
      )}
      <Section id="json-export" title="Open in Sail Scoring, and the data behind published results">
        <HelpShot
          src="/help/shots/open-in-sailscoring.webp"
          alt="Every published page footer carries an Open in Sail Scoring link."
          caption="Every published page footer carries an Open in Sail Scoring link."
        />
        <p>
          Every HTML results page — whether downloaded from{' '}
          <strong className="text-foreground">Preview</strong> or pushed via FTP or
          Publish — includes an{' '}
          <strong className="text-foreground">Open in Sail Scoring</strong> link in the footer.
          Anyone can click it, signed in or not, and land in a read-only view of the series
          behind the page: the entry list, the racing — down to each race’s finish sheet and
          its times — the standings, and how the series is scored. Nothing there can be
          changed, and nothing is stored — it’s the results data you published, shown in the
          app that produced it.
        </p>
        <HelpShot
          src="/help/shots/spectator-view.webp"
          alt="A published results file opened read-only in the app, with a banner offering to save a copy."
          caption="Readers can open published results in the app without an account — read-only, with one door out."
        />
        <p>
          To do anything with it, a reader chooses{' '}
          <strong className="text-foreground">Save to my workspace</strong>, which signs them in
          if they aren’t already and imports it as a new series of their own — competitors,
          races, finishes and standings all arrive with it. From there it’s an ordinary series:
          they can re-score it, change the handicaps, or try out “what if” finish times without
          touching your results. If they already have a series with that name, the import gets a{' '}
          <code className="text-foreground text-sm">(2)</code> suffix so the two are easy to
          tell apart.
        </p>
        <p>
          If you’re signed in and belong to more than one workspace — for example a personal
          workspace and a shared panel — the confirmation dialog includes a{' '}
          <strong className="text-foreground">Workspace</strong> picker so you can choose where
          the series lands. It defaults to the workspace you’re currently in.
        </p>
        <p>
          Publishing also puts the underlying data itself beside the pages, as a{' '}
          <code className="text-foreground text-sm">.sailscoring.json</code> file, the{' '}
          <strong className="text-foreground">JSON</strong> link in every page footer — a machine-readable snapshot of the series as it stood when you
          last published, for clubs or third parties who want to consume the data
          programmatically. It is rebuilt whenever you publish anything, even just the entry
          list, so a race you are halfway through entering goes into the file as it stands,
          and the file can be newer than a page you left unticked. The suffix
          marks it as the public, sanitized view: it contains only the published results —
          hidden competitor columns, unresolved finish entries, and scorer-private information
          (file history, FTP credentials, and publishing tokens) are never included. Pages you
          download or push over FTP without publishing embed the same snapshot in the page
          source instead, so they stay self-contained. The file is described in{' '}
          <a
            href="https://github.com/sailscoring/sailscoring/blob/main/docs/public-export-format.md"
            className="underline"
          >
            the data format reference
          </a>
          , but it is not a stable API: it changes as Sail Scoring does, and a new version can
          stop an app written against an older one from reading it.
        </p>
        <p>
          To disable the data export for a series, open the{' '}
          <strong className="text-foreground">Publishing</strong> tab and untick{' '}
          <strong className="text-foreground">Publish a data export</strong>{' '}
          under <strong className="text-foreground">Settings for all pages</strong>. The data
          file is unpublished with the next publish and the footer reverts to a plain link with no
          Open in Sail Scoring option.
        </p>
        <p>
          To find those files without being handed each link, an app can read your
          workspace’s index:{' '}
          <code className="text-foreground text-sm">/p/{'{workspace}'}/index.json</code> lists
          every published series — its season and folder, its pages, its data file, its
          fleets, its first and last race, and when it was last published — and{' '}
          <code className="text-foreground text-sm">/p/{'{workspace}'}/{'{season}'}/index.json</code>{' '}
          narrows it to one season. Like the data files, the index is open to any site or
          script, and it lists only what is already published: unpublish a series and it
          drops out. The format is described in{' '}
          <a
            href="https://github.com/sailscoring/sailscoring/blob/main/docs/public-index-format.md"
            className="underline"
          >
            the index format reference
          </a>
          .
        </p>
      </Section>

      <Section id="results-api" title="Results for apps">
        <p>
          Apps that show your results — a club’s race-day app, a screen in the clubhouse, a
          results panel on the club website — read them through Sail Scoring’s published
          results API. It serves what your published pages show, shaped as they show it:
          each fleet’s standings, each race’s results, and the entry list. Each series’ entry
          in the workspace index links it, so an app can find every series you publish.
        </p>
        <p>
          <strong className="text-foreground">What an app shows follows the pages you
          tick.</strong> Publishing a fleet’s page updates that fleet’s standings and race
          results for apps too; publishing only the entry list updates only the entry list.
          So you can push a late entry without sending half-entered results to every phone
          in the clubhouse, and an app never shows a result the page it links to doesn’t.
          Unpublishing a page takes what only it showed out of the API.
        </p>
        <p>
          The API carries the same competitor details your pages do and nothing more: a
          column you have switched off for the series is left out for apps as well. App
          builders will find the details in{' '}
          <a
            href="https://github.com/sailscoring/sailscoring/blob/main/docs/public-api.md"
            className="underline"
          >
            the published results API reference
          </a>
          .
        </p>
      </Section>
    </>
  );
}
