'use client';

import { useFeatures } from '@/components/features-provider';

import { HelpShot, Section } from '../ui';

/** The “Publishing” chapter — rendered by the /help/publishing route and,
 *  loaded on demand, by the help panel. */
export default function Publishing() {
  const { has } = useFeatures();
  return (
    <>
      <Section id="publishing-results" title="Publishing results">
        <HelpShot
          src="/help/shots/publishing-tab.webp"
          alt="The Publishing tab: the public address, then each page with a tick, its state and a menu of actions, and Publish."
          caption="The Publishing tab: every page of the series, and whether publishing would change it."
        />
        <p>
          Everything about a series’ published pages is on its{' '}
          <strong className="text-foreground">Publishing</strong> tab (press{' '}
          <strong className="text-foreground">g u</strong>): the public address, every page with its state, the
          settings for all pages{has('ftp-upload') ? ', your club’s own website' : ''}, and Unpublish.
          Published pages are read-only and need no sign-in to view.
        </p>
        <p>
          <strong className="text-foreground">The first publish:</strong> the Publishing tab lists
          the pages your series will have, all ticked, under the address they will go to. Click{' '}
          <strong className="text-foreground">Publish</strong>. Sail Scoring renders the current standings and
          puts them at a public URL like{' '}
          <code className="text-foreground text-sm">app.sailscoring.ie/p/hyc/2026/autumn-league/standings</code>,
          ready to copy and send out. A series scored as multiple fleets has one page per fleet (e.g.{' '}
          <code className="text-foreground text-sm">…/autumn-league/irc-1</code>). To put
          the pages somewhere else, click <strong className="text-foreground">Change…</strong> beside the
          address first and choose the <strong className="text-foreground">Season</strong> and{' '}
          <strong className="text-foreground">Folder</strong>. <strong className="text-foreground">Publish…</strong>{' '}
          in the series header (or <strong className="text-foreground">p</strong>) does the same from any other
          tab.
        </p>
        <HelpShot
          src="/help/shots/publish-dialog.webp"
          alt="The Publish dialog: the pages, the changed one ticked, the others marked Up to date, and Publish."
          caption="Publishing on race day: the dialog ticks the pages that have changed."
        />
        <p>
          <strong className="text-foreground">Publishing on race day:</strong> once a series is
          published, <strong className="text-foreground">Publish…</strong> in the series header
          opens a short dialog from every other tab, so you can publish from the race you have just
          finished entering without leaving it. It ticks the pages that have changed and marks the
          others <strong className="text-foreground">Up to date</strong>: a page whose results haven’t moved
          keeps its “provisional as of” time. Once they are published it puts a check mark beside each page
          that was, and shows the link, ready to copy. A page you unticked says{' '}
          <strong className="text-foreground">Changes not published</strong> if it is still online with its
          older results. <strong className="text-foreground">Add or change pages…</strong> goes to the Publishing tab.
          Publishing is an explicit, point-in-time action — editing the series afterwards does not
          change the published page until you publish again.
        </p>
        <HelpShot
          src="/help/shots/publish-line.webp"
          alt="A race’s finish sheet, with Changes not published beside the Publish… button in the series header."
          caption="The series header says when there are changes to publish, here on a race’s finish sheet."
        />
        <p>
          <strong className="text-foreground">Is there anything to publish?</strong> Once a series is
          published, every other tab says so beside{' '}
          <strong className="text-foreground">Publish…</strong>.{' '}
          <strong className="text-foreground">Changes not published</strong> means that publishing would
          change at least one page. <strong className="text-foreground">Up to date</strong>, after the time
          you last published, means that it would change none. Sail Scoring checks a few seconds after you
          stop entering results, or up to half a minute if it has just checked. Until it knows, it shows the
          time alone.
        </p>
        <p>
          <strong className="text-foreground">Is a page up to date?</strong> Each page on the
          tab says where it stands:{' '}
          <strong className="text-foreground">Changed</strong> (publishing would change it),{' '}
          <strong className="text-foreground">Up to date</strong>,{' '}
          <strong className="text-foreground">Not published</strong>, or{' '}
          <strong className="text-foreground">Published</strong> for a page published before
          Sail Scoring kept track, which reads as up to date once you publish it again. Only a
          change that shows on a page changes it: a result in Class 1’s race changes Class 1’s
          page and any page you added that carries Class 1, and leaves Class 2’s alone.
        </p>
        <p>
          <strong className="text-foreground">Before the first race:</strong> you can publish as
          soon as the entrants are in, so the results link can go in the sailing instructions or
          on the noticeboard before racing starts. Until a race is sailed each fleet page is a
          placeholder: its entrants in sail-number order, with no ranks or totals and a line
          saying no races have been sailed yet. Re-publish after the first race and the same URL
          carries the standings.
        </p>
        <p>
          <strong className="text-foreground">Choosing which pages to publish:</strong> only the
          ticked pages are published. Untick a fleet you’re still working on to leave it out: if it
          was already published, its current page stays live and simply isn’t updated until you tick
          it again. A page that has never been published stays unticked next time if you left it out,
          so publishing doesn’t put it up unasked. A page that is new since the last publish (a new
          fleet, a page you added) comes up ticked, reading{' '}
          <strong className="text-foreground">Not published</strong>. A page that is{' '}
          <strong className="text-foreground">Up to date</strong> starts unticked because there is
          nothing new to publish. It is still online.
        </p>
        <p>
          Published pages form a tree: every series publishes as{' '}
          <strong className="text-foreground">Season + Folder</strong> (e.g.{' '}
          <code className="text-foreground text-sm">…/2026/spring-regatta/standings</code>,
          the season derived from the series date, and the folder suggested from the series
          name less the season it sits under — <em>Autumn League 2026</em> suggests{' '}
          <code className="text-foreground text-sm">autumn-league</code> under 2026), each season and folder gets its own index
          page, and your workspace has a public index at{' '}
          <code className="text-foreground text-sm">app.sailscoring.ie/p/hyc</code> listing
          every event by season — each season collapsible, the current one open, with each
          event’s results tables linked right on its row. All of it updates automatically as
          you publish. Every public page carries the same navigation menus showing where the
          visitor is — season, event, results page — so getting from <em>Class 1</em> to{' '}
          <em>Class 2</em>, or from this season’s series to last season’s, is one link away.
          The workspace index adds filter dropdowns — season, category, event — that narrow
          the listing to the table a visitor is after instead of scrolling. Manage seasons
          (and pick the current one) from the{' '}
          <strong className="text-foreground">Seasons</strong> card on Workspace settings.
          The <code className="text-foreground text-sm">hyc</code> in all of these addresses is
          your workspace’s own slug, which every page you publish sits under. Workspace settings
          shows it beneath the heading, with the index itself linked once you have published
          something.
        </p>
        <p>
          <strong className="text-foreground">Sorting a published table:</strong> visitors can
          click any column heading on a published results table to sort by it — by nationality,
          by sail number, by a single race’s score. Clicking again reverses the sort, and a
          third click restores the ranking order. This is view-only, in the visitor’s
          browser: the page itself, and anything printed or saved as PDF from it, stays in rank
          order.
        </p>
        <p>
          <strong className="text-foreground">Times on a race table:</strong> where you
          recorded when the boats crossed, the per-race table carries it. A handicap
          fleet has always shown finish and elapsed time, because they are the working
          behind a corrected time; a fleet scored on the order alone now shows them too,
          which is what competitors want to read back off a scratch race. You need do
          nothing to turn this on — times publish wherever they were recorded, and a
          race entered as places with no times has no columns to show. If the fleet’s
          start records a gun, elapsed time is worked out from it; if it does not, the
          crossing time is published on its own. A race where only some boats were timed
          publishes those boats and leaves the rest of the column blank. Beside the corrected
          time, a <strong className="text-foreground">Delta</strong> column gives each boat’s
          corrected time behind the race winner, measured within the fleet the table ranks;
          a boat scored with a code such as DNF or DSQ is left blank.
        </p>
        <p>
          <strong className="text-foreground">Races that have not been sailed:</strong> a race
          no boat has a row in — no finisher, no code, not even a start-area check-in — is a
          slot in the schedule, not a result, and never becomes a column on a published page. It
          would otherwise show a DNC against every boat, adding up to nothing, which reads as a
          scoring error for a race that has not happened. A start time on its own does not count:
          it may be the scheduled gun typed in ahead of the day, or, on a two-race day, race
          two’s real start while race one is still being entered. The race stays on the Races
          tab, and its column appears the moment one boat has a result, a code, or a check-in
          recorded in it.
        </p>
        <p>
          <strong className="text-foreground">Single-race events:</strong> some events are one
          race — a trophy race, a one-off open. Published as a series, such an event comes out
          as a standings table with a single race column, a total equal to that race’s
          score, and discard columns that mean nothing. On the Publishing tab, click{' '}
          <strong className="text-foreground">Edit settings…</strong> under{' '}
          <strong className="text-foreground">Settings for all pages</strong>, choose{' '}
          <strong className="text-foreground">Race results only</strong>, and the page becomes
          just the race table: finish times, corrected times and places, with no series summary
          above it. The page is called <em>Results</em> rather than <em>Standings</em>, and a
          new one is published at{' '}
          <code className="text-foreground text-sm">…/2026/lambay-race/results</code>.
        </p>
        <p>
          This is a deliberate choice, never guessed from the number of races — a league in its
          first week has one race and is still a league, so leave the setting alone there. It
          applies to every page the series publishes, including the ones you added. If you set it
          on a series that is already published, the pages keep the URLs they announced; only
          what is on them changes.
        </p>
        <p>
          <strong className="text-foreground">Co-publishing several series to one URL:</strong>{' '}
          a folder is shared, so more than one series can publish into the same one —
          handy when an event is scored as separate series, e.g. publishing both{' '}
          <em>Lambay Races Cruisers</em> and <em>Lambay Races One Designs</em> to{' '}
          <code className="text-foreground text-sm">…/2026-lambay-races</code>. Type the existing
          folder for the second series, under <strong className="text-foreground">Change…</strong>{' '}
          beside the address; Sail Scoring asks you to confirm joining the
          existing folder, then the listing page lists every series under it, each with its own
          fleets. Each series keeps publishing and unpublishing independently — unpublishing one
          removes only its fleets and leaves the others live. Every fleet URL must be distinct
          across the series sharing a folder; if two clash, change one of them with{' '}
          <strong className="text-foreground">Change URL…</strong> on that page’s menu.
        </p>
        <p>
          <strong className="text-foreground">Changing a page’s URL:</strong> open the page’s
          menu (…) on the Publishing tab and choose{' '}
          <strong className="text-foreground">Change URL…</strong>. Only the last part of the address changes —
          handy when a fleet called <em>Puppeteers HPH</em> should live at{' '}
          <code className="text-foreground text-sm">…/puppeteers</code>. A page that is
          already published moves straight away, with the results it has now, and the old link stops
          working: people bookmark these pages and clubs link to them, so do it early in a season
          rather than months in. The series’ other pages stay where they are.
        </p>
        <p>
          <strong className="text-foreground">Unpublishing one page:</strong> choose{' '}
          <strong className="text-foreground">Unpublish page…</strong> from the page’s menu. The page
          goes offline straight away and drops out of the links on the series’ other pages, which
          stay live. If the series still has the page it goes back to{' '}
          <strong className="text-foreground">Not published</strong>, unticked, so it stays unpublished until
          you tick it again. <strong className="text-foreground">Unpublish series…</strong> below the
          list of pages takes every page of the series offline at once.
        </p>
        <p>
          <strong className="text-foreground">Pages the series no longer has:</strong>{' '}
          renaming or deleting a fleet doesn’t unpublish the page it had. The page stays live as it
          was last published, and the Publishing tab lists it below the others as{' '}
          <strong className="text-foreground">No longer updated</strong>, with{' '}
          <strong className="text-foreground">Unpublish page…</strong> on its menu.
        </p>
        <p>
          <strong className="text-foreground">Managing published pages:</strong>{' '}
          the <strong className="text-foreground">Published</strong> tab on the workspace pages
          lists every page your workspace has published, with its public URL (for a series
          published into a season, the URL of its event folder), when it was last
          published, how many edits have landed since, and whether it shares that URL with
          another series published into the same folder. Pages are grouped for the scorer — active series
          by category, archived ones under Past results by year — and you can search by name
          or URL and filter to active series’ pages with edits since publish (archiving a
          series or moving it between categories isn’t an edit — neither changes its
          page).{' '}
          <strong className="text-foreground">Unpublish</strong> takes a page down: the public URL
          stops working and the slug frees up for reuse (or, if the URL is shared, only that
          series’ fleets are removed and the page stays live for the rest).
          If you delete a series whose results were published,
          the page stays live as an orphaned snapshot, listed on the Published tab under{' '}
          <strong className="text-foreground">Series deleted</strong> — that’s where you remove
          it.
        </p>
        {has('ftp-upload') && (
          <>
            <HelpShot
              src="/help/shots/ftp-upload.webp"
              alt="The Publishing tab's Your website card: the server, and a remote path for each page."
              caption="Where each page goes on your own web server: set once, used by every publish."
            />
            <p>
              <strong className="text-foreground">Your own website (FTP):</strong>{' '}
              if your club has a web hosting account, the pages you publish can go onto it too,
              without downloading and uploading files by hand. Publishing a page on Sail Scoring
              also uploads it to your website, over FTP, so the two always carry the same results.
            </p>
            <p>
              <strong className="text-foreground">FTP one-time setup:</strong> open the workspace
              switcher in the page header and choose{' '}
              <strong className="text-foreground">Workspace settings</strong>, then click{' '}
              <strong className="text-foreground">Add server</strong>. Enter the FTP hostname, port
              (default 21), username, and password. Tick{' '}
              <strong className="text-foreground">FTPS (TLS)</strong> if your host requires an
              encrypted connection. Credentials are stored encrypted, scoped to your workspace, and
              are never included in series file exports.
            </p>
            <p>
              <strong className="text-foreground">Where each page goes:</strong> on the
              Publishing tab, pick the server under{' '}
              <strong className="text-foreground">Your website</strong>, and give each page there
              the remote path it should go to (e.g.{' '}
              <code className="text-foreground text-sm">/public_html/results/fleet-a.html</code>).
              A page with no path stays off your website. Paths save as you type them and are
              remembered per series, so this is done once, not every week. Setting them needs a
              workspace manager, since it uses the server’s credentials; once they are set,
              anyone who can publish sends the pages there, and is told so before publishing.
            </p>
            <p>
              <strong className="text-foreground">Publishing:</strong> publish as usual, from the
              tab or the dialog. Each page you publish that has a path goes to your website as
              well, and Sail Scoring says which pages went. A page on your website is the page published here, with its links to
              the series’ other pages pointing at their copies on your website where they
              have one. Unpublishing a page here leaves the copy on your website alone.
            </p>
            <p>
              If an upload fails, Sail Scoring tries it again a couple of times before giving up.
              The results stay published here either way, and you are shown the raw FTP error
              from the server — usually enough to diagnose a wrong path, bad credentials, or a
              permission problem. To retry, publish the page again from the Publishing tab.
            </p>
          </>
        )}
      </Section>
      <Section id="category-pages" title="A page for each category">
        <HelpShot
          src="/help/shots/category-pages.webp"
          alt="A category's public page: Cork Week listed under each season it was sailed in, each year's classes linked."
          caption="One event across the years: every Cork Week on one page, newest first."
        />
        <p>
          A category you file series under (see{' '}
          <a href="/help/running-a-series#organising-series" className="underline">
            organising the series list
          </a>
          ) gets a public page of its own once something in it is published, at{' '}
          <code className="text-foreground text-sm">app.sailscoring.ie/p/hyc/-/open-events</code>.
          It lists every published event in the category, newest season first, each with its
          results pages linked — so the Cork Week from every year, or every Open Event the club
          has run, is one address you can put in a Notice of Race or on the club website.
        </p>
        <p>
          You don’t need to type it. The category’s heading on your workspace index
          links to it, so does the index’s category filter once a category is chosen, and an
          event in a category with more than one published series carries an{' '}
          <strong className="text-foreground">All … results</strong> link to it. In the app,
          the <strong className="text-foreground">Series categories</strong> card on Workspace
          settings links each published category’s page, as does its row in{' '}
          <strong className="text-foreground">Manage categories</strong>.
        </p>
        <p>
          The address follows the category’s name. Rename the category and its page moves
          to the new name; the old address keeps working and forwards to the new one. A category
          with nothing published has no page.
        </p>
      </Section>
      <Section id="public-directory" title="The public directory">
        <HelpShot
          src="/help/shots/public-directory.webp"
          alt="The public directory: recently published results over a card for each club."
          caption="The directory: the most recent results, then a card for each club."
        />
        <p>
          {/* A route handler, not a page: <Link> would try a client-side render. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/p" className="underline">The directory</a> is a public page listing
          the clubs, classes and events publishing their results with Sail Scoring. Each
          club workspace gets a card: its logo and name, a line describing it, when it
          last published and its latest event, how much it has published, and the kinds
          of racing it scores. A strip across the top shows the most recent results from
          every club, so a sailor curious about another club — or a scorer weighing up a
          switch — can browse it all from one place. A map shows where the clubs are: click a
          pin for the clubs there.
        </p>
        <p>
          A club workspace is listed once it has published something. To change that, an
          owner or admin opens{' '}
          <strong className="text-foreground">Workspace settings</strong> and uses the{' '}
          <strong className="text-foreground">Public directory</strong> card: switch the
          listing off, or set the one line shown under your name. Search engines are given
          the same line to show with a link to your results. Taking a workspace out of
          the directory only stops it being advertised there — every published page stays
          live at its own address. Personal workspaces are never listed. To put your club on
          the map, set its{' '}
          <a href="/help/running-a-series#venue-position" className="underline">
            venue position
          </a>{' '}
          in Workspace settings.
        </p>
        <p>
          Published results are open to search engines, and to AI assistants that read the
          web, so a sailor searching for an event can land on its results. Listed
          workspaces are named in the sitemaps search engines are given; an unlisted
          workspace is left out of them, though its pages can still turn up in search if
          they are linked from elsewhere. The competitor index and timelines are kept out
          of search.
        </p>
        <p>
          The directory is also available as data, at{' '}
          <code className="text-foreground text-sm">/p/index.json</code>, linking each
          club’s own index of its publications — see{' '}
          <a href="/help/data-in-and-out#json-export" className="underline">
            the data behind published results
          </a>
          .
        </p>
      </Section>
      {has('combined-pages') && (
        <Section id="combined-pages" title="Adding pages of your own">
          <HelpShot
            src="/help/shots/combined-pages.webp"
            alt="A combined Overall page carrying every fleet."
            caption="A combined Overall page carrying every fleet."
          />
          <p>
            Besides the pages a series has for its fleets, you can add pages that put several fleets
            together. Three common uses: an <strong className="text-foreground">Overall</strong> page
            carrying every fleet’s standings, so a multi-class event has a single link to
            hand out; a single class page covering all the ways that class is scored — say
            one <em>Puppeteer</em> page with its Scratch and HPH fleets — instead of a page for
            each; and a{' '}
            <strong className="text-foreground">page of divisions</strong>, one table per
            Gold / Silver / Bronze, beside the overall standings.
          </p>
          <p>
            Click <strong className="text-foreground">+ Add page</strong> on the series’{' '}
            <strong className="text-foreground">Publishing</strong> tab. Give the page a name, which becomes its
            title and the last part of its URL, tick the fleets on it, and choose between{' '}
            <strong className="text-foreground">Standings</strong>, each fleet’s summary table alone (the usual
            choice for an Overall page), and{' '}
            <strong className="text-foreground">Standings and race results</strong>, everything a fleet’s own
            page shows. On a computer the page itself appears below the choices and follows them as
            you make them. With every fleet ticked, a fleet you add to the series later goes on the
            page too.
          </p>
          <HelpShot
            src="/help/shots/add-page.webp"
            alt="The Add page dialog: a page name, the fleets ticked, standings chosen, and the page itself below."
            caption="Adding a page: the page shows below as you choose what goes on it."
          />
          <p>
            The page joins the others on the tab, ticked for the next publish. Its menu (…) has{' '}
            <strong className="text-foreground">Edit page…</strong>,{' '}
            <strong className="text-foreground">Move up</strong> and{' '}
            <strong className="text-foreground">Move down</strong> to order the pages you added, and{' '}
            <strong className="text-foreground">Delete page…</strong> while it isn’t published. Fleets appear on it in the
            order they have in the <strong className="text-foreground">Fleets</strong> card on the{' '}
            <strong className="text-foreground">Settings</strong> tab — drag them there to change the order on
            every page at once. A page with race results reads standings first: each fleet’s summary
            table one after another, then each fleet’s race results in its own section, headed{' '}
            <em>fleet name — race results</em>. Clicking a race column in a summary table jumps
            to that race below.
          </p>
          <p>
            A page with race results can{' '}
            <strong className="text-foreground">show only the last few races’ results</strong>: tick{' '}
            <strong className="text-foreground">Only the last</strong> and say how many. By the
            end of a long series the race tables are most of the page, and this keeps it to the
            standings and the latest racing: a page for a club’s home page or a clubhouse screen,
            say. The standings always cover the whole series, so only the per-race tables are trimmed;
            the page says which races it is showing, and race columns without a table below stop
            being links.
          </p>
          <HelpShot
            src="/help/shots/race-grid.webp"
            alt="A grid of fleets and races above a page's standings."
            caption="A grid of fleets and races above a page's standings."
          />
          <p>
            <strong className="text-foreground">Show a race grid.</strong> By the end of a
            league a page of race results for several fleets is a long scroll — every fleet’s
            standings, then every fleet’s race tables. Tick{' '}
            <strong className="text-foreground">Show a race grid</strong> and the page gains a
            grid at the top: a row per fleet, a{' '}
            <strong className="text-foreground">Standings</strong> cell, then a cell per race.
            The page opens on the standings, as before; clicking a cell swaps in that one
            fleet’s result for that one race, and <em>All standings</em> brings them back.
          </p>
          <p>
            Nothing is left out — every table is still on the page, so printing gives you the
            whole series and a browser that can’t do the swapping simply shows the long page.
            A cell is an ordinary link, so you can copy one and send it to a class captain and
            it opens on that race. A fleet that didn’t sail a race gets a dot rather than a
            link. Each fleet numbers its own races, so when the fleets on a page count them
            differently the grid’s columns are headed by date instead. The grid needs more than
            one fleet and race results to show, so the option appears only where there are both.
          </p>
          <HelpShot
            src="/help/shots/per-division-pages.webp"
            alt="A published page with a standings table per division."
            caption="A published page with a standings table per division."
          />
          <p>
            <strong className="text-foreground">One table per division.</strong> Where a class
            races as one fleet but is split into divisions — Gold, Silver and Bronze, or an age
            category — set the page’s{' '}
            <strong className="text-foreground">Tables</strong> to{' '}
            <strong className="text-foreground">One per Division</strong> instead of{' '}
            <strong className="text-foreground">One per fleet</strong>. The page then carries a
            table per division: the same racing and the same scores as the overall standings,
            with each division ranked 1, 2, 3 among its own boats, so a sailor can see where
            they came against their peers as well as against the whole entry. It is the way a
            division prize-giving reads, and it is what a class will ask you for.
          </p>
          <p>
            Divisions come from the <strong className="text-foreground">Division</strong>{' '}
            competitor field (rename it under{' '}
            <strong className="text-foreground">Competitor fields</strong> if your event calls
            it something else — a Category page works the same way). The division with the
            leading boat comes first, and boats tied in the series stay tied in their division.
            Anyone with no division set appears on no table, so the dialog tells you how many
            that is. These pages carry standings only: the race results stay
            on the fleet’s own page, since every division sailed the same races.
          </p>
          <p>
            Every fleet still has its own page beside the ones you add. To publish <em>only</em> the
            pages you added, untick{' '}
            <strong className="text-foreground">Publish a page for each fleet</strong> under{' '}
            <strong className="text-foreground">Settings for all pages</strong>. Fleet pages already published
            are unpublished at the next publish, and the Publishing tab says which page each fleet is
            on; a fleet on none of them isn’t published at all. On a series with sub-series, each
            sub-series gets its own copy of a page
            (e.g. <code className="text-foreground text-sm">…/winter/overall</code>)
            covering the fleets it scores — a page always shows one set of races.
          </p>
        </Section>
      )}
      {has('results-status') && (
        <Section id="results-status" title="Provisional and final results">
          <HelpShot
            src="/help/shots/results-status-final.webp"
            alt="The Mark as final checklist."
            caption="The Mark as final checklist."
          />
          <p>
            Results are <strong className="text-foreground">provisional</strong> while they can
            still change — a protest decision, a redress request, or a scoring correction can all
            move a score. Once the event is settled, mark the series{' '}
            <strong className="text-foreground">final</strong>: on the{' '}
            <strong className="text-foreground">Standings</strong> tab, click{' '}
            <strong className="text-foreground">Mark as final</strong>. The dialog asks you to
            confirm the three things that make “final” mean something: the protest and
            request-for-redress time limit for the last race has passed (under RRS 60.3(b) the
            default is two hours after the last boat finishes, unless your sailing instructions
            say otherwise), nothing is pending with the protest committee, and the results team
            and organiser know of no other outstanding issues. A final series is read-only and
            shows a green <strong className="text-foreground">Final</strong> badge; published
            pages carry a <strong className="text-foreground">Final results</strong> stamp in
            place of the provisional-as-of line once you publish again. If something does come
            up, <strong className="text-foreground">Reopen as provisional</strong> from the
            banner — reopening is recorded in the series activity, so the trail stays honest.
          </p>
          <p>
            The protest window is anchored on the{' '}
            <strong className="text-foreground">last finisher</strong>. Where finish times are
            recorded, each race knows its last finisher automatically; for untimed racing, record
            it by hand on the race page (<strong className="text-foreground">Record last
            finisher</strong> under the race title). Set your SIs’ limit under{' '}
            <strong className="text-foreground">Settings ▸ Protest time limit</strong> — a number
            of minutes measured from each race’s last finisher, or from the last finisher
            of the whole race day — and the <strong className="text-foreground">Races</strong>{' '}
            tab shows a live line on race day: when the last boat finished, and when the protest
            time limit ends.
          </p>
        </Section>
      )}
      {has('page-notes') && (
        <Section id="page-notes" title="A note on a published page">
          <HelpShot
            src="/help/shots/page-notes.webp"
            alt="The preview dialog with a note strip above the page: the note text, an Edit button and a Remove button."
            caption="The note strip in Preview: what this page will say, above the page it will say it on."
          />
          <p>
            Sometimes a results page has to say something the figures cannot say for themselves.
            Tuesday’s fleet assignment was worked out from Q1 as posted, before a retirement was
            applied to it, so re-deriving the split from today’s standings gives a different
            answer — and that is correct, because the sailors raced to the posted assignment.
            Q4 was abandoned and resailed. The finish order was corrected at 16:40. A reconstructed
            archive differs from the club’s originals in a stated way, and here is the link to them.
          </p>
          <p>
            A <strong className="text-foreground">note</strong> is free text that prints above the
            results, styled as an editorial aside rather than as data. There are two kinds, and
            both can be on a page at once:
          </p>
          <ul className="ml-5 list-disc space-y-1">
            <li>
              A <strong className="text-foreground">note on this page</strong> — it appears on that
              page and nowhere else. A note about the fleet split has no business on the entry list.
            </li>
            <li>
              A <strong className="text-foreground">note on all pages</strong> — the standing
              sentence for the whole publication, printed above the page’s own note.
            </li>
          </ul>
          <p>
            Write one in <strong className="text-foreground">Preview</strong>, where the page is in
            front of you: pick the page in the dropdown, use{' '}
            <strong className="text-foreground">Add a note</strong> in the strip above it, and the
            preview rebuilds so you can read the note in place before anyone else does. You can
            also write one on the <strong className="text-foreground">Publishing</strong> tab, with{' '}
            <strong className="text-foreground">Edit page…</strong> on the page’s menu. The note
            on all pages is there too, under{' '}
            <strong className="text-foreground">Settings for all pages</strong>, whose summary line
            quotes it, so a note written three days ago gets noticed before it goes out again.
          </p>
          <p>
            Notes are plain text. Blank lines and line breaks start new paragraphs, a bare web
            address becomes a link, and <code>[the originals](https://…)</code> becomes a link with
            your own wording — which is most of the point of a delta note. Nothing else is
            interpreted, so nothing you type can break the page.
          </p>
          <p>
            A note is part of the series, not of the publication: it survives a re-publish without
            being retyped, travels in the saved <code>.sailscoring</code> file and in the published
            data file, and — because it shows on the page — the page it is on reads{' '}
            <strong className="text-foreground">Changed</strong> as soon as it is saved, ready to
            publish. Clear a note by emptying it and
            saving. Renaming a fleet leaves its note behind, because the page it was written for no
            longer exists; Settings for all pages lists any such note, so you can remove it. Renaming a
            page you added takes its note with it.
          </p>
        </Section>
      )}
      {has('custom-columns') && (
        <Section id="custom-results-columns" title="Choosing your own results columns">
          <HelpShot
            src="/help/shots/custom-results-columns.webp"
            alt="The Results columns dialog: the competitor columns in order, each ticked for the standings, race results and entry list, then the scoring columns."
            caption="The Results columns dialog: the series’ own columns, in order, and the tables each is on."
          />
          <p>
            Sail Scoring chooses a series’ columns from the competitor fields switched on in its
            settings, and leaves out a column no boat has a value in. Most series never need more.
            When the organisers expect a particular layout — Class before Rank, the sail number
            headed “Bib Number”, the crew only on the standings — the series can set its own.
          </p>
          <p>
            On the <strong className="text-foreground">Settings</strong> tab, open the{' '}
            <strong className="text-foreground">Competitor fields</strong> card and choose{' '}
            <strong className="text-foreground">Change results columns…</strong> at the end. The
            dialog says what it costs first: from then on the columns change only when you change
            them. Past it, the list starts from the columns you have now.
          </p>
          <ul className="ml-5 list-disc space-y-1">
            <li>
              <strong className="text-foreground">Competitor columns</strong> are one list for every
              table. Move one by dragging it, with its arrows, or by focusing it and pressing{' '}
              <kbd>Alt</kbd>+<kbd>↑</kbd> / <kbd>Alt</kbd>+<kbd>↓</kbd>. The ticks say which tables
              it is on: the standings, race results and the entry list. Rank moves too.
            </li>
            <li>
              Open a column to give it a <strong className="text-foreground">title</strong> of its
              own — press Enter for a second line, for a title in two languages — to print it even
              when no boat has a value, or to remove it. Sail number and the primary name stay: every
              row has to say whose it is.
            </li>
            <li>
              The <strong className="text-foreground">crew</strong> can have a column of their own
              or follow the primary name (“Helm / Crew”), and a field that takes several names shows
              them one per line or on one line, joined with an ampersand.
            </li>
            <li>
              <strong className="text-foreground">Add a column</strong> offers every field switched
              on that isn’t in the list, the series’ custom fields, and{' '}
              <strong className="text-foreground">Country</strong> — the nationality as the
              country’s name.
            </li>
            <li>
              The <strong className="text-foreground">scoring columns</strong> — each boat’s rating, Total and Nett, and
              in race results the finish, elapsed, rating and corrected times, Points and the rest —
              keep their places, so the arithmetic still reads left to right. Each can be hidden or
              retitled, except Points. While a series has its own columns, the rating-calculation and
              per-race-rating settings live here rather than under Settings for all pages on the Publishing
              tab.
            </li>
            <li>
              Three race-results columns are off until you tick them, for handicap fleets:{' '}
              <strong className="text-foreground">Time to win</strong>, how much less elapsed time a
              boat needed to tie the winner on corrected time;{' '}
              <strong className="text-foreground">Rating to win</strong>, the rating that would have
              tied the winner on the boat’s elapsed time; and{' '}
              <strong className="text-foreground">Speed</strong>, the course length over the elapsed
              time. They are Sailwave’s BCE, BCR and speed columns; retitle them that way if your
              readers know them by those names. A boat that sailed fewer laps is worked from its
              time scaled to the full course, so its speed is over the laps it sailed. Speed needs the
              start’s <strong className="text-foreground">Course length</strong>, which the start
              dialog asks for once the column is shown. Time and rating to win are left off an ORC
              race scored time-on-distance or on performance curves, which correct by subtraction
              rather than by a multiplier.
            </li>
          </ul>
          <HelpShot
            src="/help/shots/race-time-to-win.webp"
            alt="An IRC race table in Preview with Time to win, Rating to win and Speed columns after Delta."
            caption="Time to win, Rating to win and Speed on an IRC race table: the winner’s time to win is blank and its rating to win is its own TCC."
          />
          <p>
            A <strong className="text-foreground">custom field</strong> is a text field you add to a
            series and name — a WASZP rig size, a sponsor. Add one under{' '}
            <strong className="text-foreground">Custom fields</strong> on the Competitor fields card;
            the competitor dialog gets an input for it, and a CSV import can create one from a column
            it can’t otherwise map. Custom fields aren’t used for scoring, prizes or grouping (a
            Division or Category is a subdivision), and are published only as columns.
          </p>
          <p>
            The in-app Standings tab shows the series’ own columns, so you see what will be published.
            Switching a field on while the series has its own columns adds its column to the end of
            the competitor columns; a column added to Sail Scoring later doesn’t appear by itself, but
            is offered under Add a column. <strong className="text-foreground">Use automatic
            columns</strong> goes back to the app’s choice. Importing a Sailwave file brings its
            published columns, their order and titles across, and its other published fields as
            custom fields — never personal details such as email or phone.
          </p>
        </Section>
      )}
      {has('entry-list') && (
        <Section id="competitor-list" title="Publishing the competitor list">
          <p>
            The <strong className="text-foreground">Entries</strong> page publishes your entry
            list — who is coming, and nothing derived from racing. It appears as one more row on
            the Publishing tab, alongside the fleet pages, and lands at{' '}
            <code>/entries</code> under the event folder.
          </p>
          <p>
            It is the one page you can publish before a single race has been sailed, which is the
            window an event most wants one: competitors and their families are checking whether an
            entry has been accepted long before there is a result to read. Publish it as soon as
            the roster settles, and republish it as entries come and go.
          </p>
          <p>
            Because of that, <strong className="text-foreground">Publish</strong> is on the{' '}
            <strong className="text-foreground">Competitors</strong> tab as well as on Standings —
            it is the page the entry list is made of, and the one you are on when the entries
            settle. Press <strong className="text-foreground">p</strong> there to open the publish
            dialog.
          </p>
          <p>
            The columns are whichever competitor fields your series has enabled — nationality,
            club, tally number, division, and the rest — and any field no entry fills is left out
            rather than published as an empty column. Class is left out too when every entry is
            the same class.
          </p>
          <HelpShot
            src="/help/shots/published-competitor-list.webp"
            alt="A published entry list with a table per class, each carrying an IRC and an ECHO rating column."
            caption="A league whose classes are scored under IRC and ECHO at once: a table per class, a rating column per fleet."
          />
          <p>
            Where a class is scored under more than one system at once — an IRC fleet and a club
            handicap fleet holding much the same boats — the page is{' '}
            <strong className="text-foreground">tabled by class</strong>, and each table carries a
            rating column per fleet the class is scored under, headed by whatever tells the fleets
            apart: <em>IRC</em> and <em>ECHO</em>, say. A boat stays on one row, and which fleets
            it is in is said by which ratings it carries. A boat not entered in a column&rsquo;s
            fleet is dashed; one that is entered but whose certificate has not arrived is left
            blank, so you can see at a glance who you are still chasing. Each table leads with the
            boats entered under every one of its fleets.
          </p>
          <p>
            Sail Scoring works the classes out from the fleets themselves, so nothing needs setting
            up — it groups fleets that hold much the same boats and whose names share a word, and
            it trusts the grouping your spreadsheet import recorded where there is one. On a series
            where that finds nothing — a championship dealing Yellow and Blue fleets, a one-design
            regatta — the page stays a single table with a Fleet column, grouped by fleet in
            display order.
          </p>
        </Section>
      )}
      {has('entry-list') && (
        <Section id="starters-checklist" title="The starters checklist">
          <HelpShot
            src="/help/shots/starters-checklist.webp"
            alt="A printed starters checklist: class tables with a tick box down the left, large sail numbers, and blank space to write in."
            caption="The starters checklist as it prints: one table per start, a box to tick down the left, sail numbers set large and room to write."
          />
          <p>
            The published competitor list carries a{' '}
            <strong className="text-foreground">starters checklist</strong> — the sheet the
            recorder takes onto the committee boat to tick off each boat as it arrives in the
            starting area. Open the Entries page and follow{' '}
            <strong className="text-foreground">Starters checklist</strong> in the footer. The sheet is a view of the page with an address of its own, so you see it
            before you print it, and printing it is your browser’s ordinary Print — the share
            sheet on a phone included. <strong className="text-foreground">Back to the entry
            list</strong> returns. Anyone with the link can print it; the race team needs no
            account.
          </p>
          <p>
            Each row is a box to tick, the sail number, the boat name if your series records one,
            the helm’s name in smaller grey type — race committees know their sailors, and often
            recognise one before they can read the number — and blank ruled space to write in.
            The helm is the person your series names first, unless it records owners and helms
            separately, in which case it is the helm where one is given. If your series records each boat’s class, a table
            of mixed boats — a PY or handicap fleet — shows it beside the number, since the class
            is what the recorder can see long before the number can be read; a one-design table
            leaves it off, as its heading already says it. The boxes stand in one column down the left edge to
            tick down, and the number is set against the boat’s name rather than against the box,
            so the two read as one thing. There is one table per <em>start</em>,
            not per fleet: a class scored under IRC and ECHO at once is one table, with every boat
            on it once. The starts come from your default start sequence (Settings → Fleets) when
            you have set one up; otherwise fleets that share a boat are taken to share a start.
            Sail numbers are set large for a moving boat, and the tables run in two columns to a
            page. A class that runs from one column into the next carries its name over, so a
            column never starts with boats you cannot place.
          </p>
          <p>
            The sheet is laid out to fit the paper, as you would lay it out by hand. A list a
            few rows too long for one A4 page is set a little tighter — one spare row per start
            rather than two first, then smaller rows — rather than printing a second page for
            the last few boats. A list that needs two pages whatever is done prints at full
            size, and breaks between starts: a class is never split across a page, so the
            recorder never turns over in the middle of one.
          </p>
          <p>
            It is a working sheet, so most of it is space to write on. A boat that turns up under
            a number other than the one it entered under gets that number written on its row —
            which is what makes the results add up afterwards. Each start’s table ends in{' '}
            <strong className="text-foreground">spare rows</strong>, ruled and boxed like the
            rest, for a boat that entered too late to be printed on the sheet or that you are told
            about on the water. The sheet then ends in a ruled{' '}
            <strong className="text-foreground">Notes</strong> block for anything that belongs to
            the day rather than to one boat.
          </p>
          <p>
            That space is paid for by what the sheet leaves out. As a checklist it drops
            the club logos, the page title and the series heading — about a sixth of the page —
            and heads itself with a single line: the series name, then{' '}
            <strong className="text-foreground">Date</strong>,{' '}
            <strong className="text-foreground">Race(s)</strong> and{' '}
            <strong className="text-foreground">Recorder</strong> left blank to fill in. The entry
            list cannot know which race day you are printing it for, and a sheet that gets filed
            and read back when the results are scored needs to say.
          </p>
          <p>
            To print one without publishing, open{' '}
            <strong className="text-foreground">Preview</strong> in the series header, pick
            Entries, and follow the same link there. On a split-fleet championship the sheet
            lists the latest round’s fleets, so republish after the morning’s assignment before
            printing.
          </p>
        </Section>
      )}
      {has('entry-list') && (
        <Section id="sign-in-out-sheet" title="The sign in/out sheet">
          <HelpShot
            src="/help/shots/sign-in-out-sheet.webp"
            alt="A printed sign in/out sheet: Out and In boxes beside the date at the top, then one table of sail number, class, helm and a signature column, with a heading row for each fleet."
            caption="The sign in/out sheet as it prints: the column headings across the top, a heading for each fleet, and room for each helm to sign."
          />
          <p>
            Many clubs require each helm to sign out before launching, and some to sign back in
            afterwards, and print a fresh register every race day. The published competitor list
            carries that register as the{' '}
            <strong className="text-foreground">sign in/out sheet</strong>: open the Entries page
            and follow <strong className="text-foreground">Sign in/out sheet</strong> in the
            footer. Like the starters checklist it is a view of the page with an address of its
            own, printed with your browser’s ordinary Print, and anyone with the link can print
            it — the club office needs no account.
          </p>
          <p>
            Each row is the sail number, the boat’s class, who is to sign, and a wide column for
            the signature. The column headings run across the top of the page, and each fleet has
            a heading of its own above its boats, in fleet order with sail numbers in number order
            within each. A boat scored in two fleets at once is listed once, under the fleets
            together. The class column appears when your series records classes (Settings →
            Competitor fields); the person column lists helms where the series records them, and
            otherwise the competitor’s name.
          </p>
          <p>
            The same sheet serves both halves of the register. Its top line has an{' '}
            <strong className="text-foreground">Out</strong> box and an{' '}
            <strong className="text-foreground">In</strong> box beside a blank for the{' '}
            <strong className="text-foreground">Date</strong>: print it twice and tick one on
            each, so the two copies can be told apart on the desk and in the file. To print one
            without publishing, open <strong className="text-foreground">Preview</strong>, pick
            Entries, and follow the same link there.
          </p>
        </Section>
      )}
      {has('schedule-page') && (
        <Section id="race-schedule" title="Publishing the race schedule">
          <p>
            The <strong className="text-foreground">Schedule</strong> page publishes the series’
            races by date, grouped by month: each race’s number and name, and each start’s gun
            time and the fleets on it. It appears as one more row on the Publishing tab and lands
            at <code>/schedule</code> under the event folder. Unlike the results pages it lists
            every race, sailed or not, and a race that has been sailed links to its results.
          </p>
          <HelpShot
            src="/help/shots/race-schedule.webp"
            alt="A published race schedule: the races by date under month headings, each with its start times and fleets, and a Results link on the races already sailed."
            caption="The schedule lists every race the series scores; the ones already sailed link to their results."
          />
          <p>
            It is made from what you have already entered to score the series — the races the{' '}
            <strong className="text-foreground">Races</strong> tab generated for the season, their
            dates, and the guns of their start sequences — so there is nothing extra to keep up.
            It is not a club calendar: a social night or a prize-giving that nobody scores has no
            place on it.
          </p>
          <p>
            You can publish it before the season starts, before a single entry is in: generate
            the season’s races, then publish just the Schedule. Republish it when a date or a gun
            time moves.
          </p>
          <p>
            <strong className="text-foreground">It says what it said when you published
            it.</strong> Like every page, it changes only when you tick it. A race sailed since you
            last published the schedule still reads as to come there, and in the{' '}
            <a href="/help/data-in-and-out#results-api" className="underline">
              results apps read
            </a>
            , until you publish the Schedule again — so tick it along with the results when a race
            day is done.
          </p>
        </Section>
      )}
      {has('prizes') && (
        <Section id="prizes" title="Prizes">
          <HelpShot
            src="/help/shots/prizes.webp"
            alt="The Prizes tab: a class's IRC and ECHO podiums, the ECHO prize skipping the IRC prize-winners."
            caption="A class scored under IRC and ECHO: the ECHO prize passes over the IRC prize-winners."
          />
          <p>
            The <strong className="text-foreground">Prizes</strong> tab turns the Notice of Race’s
            prize list into named awards allocated live from the series standings. A prize is a
            name (“Gold Fleet 1st, 2nd, 3rd”), the number of places it covers, and{' '}
            <strong className="text-foreground">conditions</strong> on who is eligible — a
            subdivision value (a Division or age category recorded on the competitors), a fleet, a
            maximum series rank for “Overall” podiums, helm gender (“Lady 1st, 2nd, 3rd”),
            nationality (“first IRL boat”), club, or class (“first ILCA 4” in a handicap fleet of
            several classes). A club condition reads membership, so a home-club trophy still finds
            a boat that lists a visiting club as well; a class condition ignores capitals, so
            “ilca 4” and “ILCA 4” are the same class. The condition
            picker offers the fields your competitors actually carry values for. The top-ranked eligible competitors are the
            recipients, updating as results come in. Press{' '}
            <strong className="text-foreground">a</strong> to add a prize; drag to reorder the
            prize-giving sheet.
          </p>
          <p>
            Many Notices of Race stop a boat winning twice — a boat winning a prize under IRC isn’t
            eligible for the ECHO prize, or no boat takes more than one prize. Add a{' '}
            <strong className="text-foreground">Not a prize-winner in</strong> condition and choose
            the prize it names (add one condition per prize for “IRC or Scratch”), or{' '}
            <strong className="text-foreground">Any prize above</strong> for one prize per boat, and
            whether any place rules a boat out or only <strong className="text-foreground">1st</strong>.
            A boat it rules out is skipped and the places below move up; each prize lists the boats
            it skipped and why, so you can check them before the prize-giving. A prize that names
            another is always worked out after it, so you can order the list the way the prize-giving
            runs — only “any prize above” depends on where a prize sits. Use the number of places,
            not a series-rank condition, when places should move up: a rank condition still reads
            the boat’s place in the standings.
          </p>
          <p>
            Importing a Sailwave file that defines prizes brings them in automatically — fleet,
            rank, Division/category, class, helm-gender, nationality and club conditions map onto
            the fields above. A prize
            the model can’t express is skipped, and the import wizard lists it with the reason so
            you can recreate it here.
          </p>
          <p>
            The tab warns when something needs attention — a condition on a field no competitor
            carries a value for, fewer eligible boats than places, or an unbroken scoring tie
            straddling the last awarded place (the tie-break between those boats is yours to make,
            per the sailing instructions).
          </p>
          <p>
            When you publish, the prize sheet appears as its own{' '}
            <strong className="text-foreground">Prizes</strong> page alongside the fleet pages —
            tick or untick it on the Publishing tab or in the Publish dialog, and change its URL on
            the tab until it is first published. It’s
            linked from the series’ published index, ready for the prize-giving.
          </p>
        </Section>
      )}
      {has('prizes') && (
        <Section id="prize-giving-sheet" title="The prize-giving sheet">
          <HelpShot
            src="/help/shots/prize-giving-sheet.webp"
            alt="The prize-giving sheet: each prize's places with a box to tick, and a boat passed over named under its prize."
            caption="The running order the compere reads from: places as published, a box to tick as each is presented."
          />
          <p>
            The published Prizes page carries a{' '}
            <strong className="text-foreground">prize-giving sheet</strong> to print for the
            people running the ceremony. Follow{' '}
            <strong className="text-foreground">Prize-giving sheet</strong> in the page’s footer,
            or open the Prizes page in <strong className="text-foreground">Preview</strong> to get
            it before you publish. Like the starters checklist it is a view of the page with an
            address of its own, so you see it before you print it, and printing it — or saving it
            as a PDF — is your browser’s ordinary Print.{' '}
            <strong className="text-foreground">Back to the prizes</strong> returns.
          </p>
          <p>
            The <strong className="text-foreground">running order</strong> is for the compere:
            each prize in the order of your prize list — drag the prizes on the Prizes tab into
            the order the ceremony runs — with its places as published, a box to tick as each
            is presented, and who to call up, their sail number and club. The crew, a boat name
            and a club appear when your results publish those columns — the crew beside the
            helm, as “Helm / Crew”, so they come up together. A prize no boat is eligible for says
            so, and a boat passed over because it already holds another prize is named under it,
            which is the question the compere will be asked.
          </p>
          <p>
            The <strong className="text-foreground">by-boat</strong> list starts on a page of its
            own, for whoever lays out the prize table: every boat that won something, once, with
            all its prizes together, so the trophies can be grouped and the skipper comes up
            once. The sheet heads itself with the series name and whether the results are final
            — print it again if a protest changes the standings.
          </p>
        </Section>
      )}
      <Section id="sponsors" title="Sponsors and trophy donors">
        <HelpShot
          src="/help/shots/series-sponsors.webp"
          alt="A published results page naming its sponsors and trophy donor under the title."
          caption="Sponsors under the title, and the trophy donor on a line of its own."
        />
        <p>
          A series can name the people who back it. Open{' '}
          <strong className="text-foreground">Settings → Sponsors</strong>, click{' '}
          <strong className="text-foreground">Add sponsor</strong>, and type the name as it should
          appear. Every published page of the series names it under the title: &ldquo;Sponsored by
          O&rsquo;Leary Life&rdquo;, or with several, &ldquo;Sponsored by A, B and C&rdquo;.
        </p>
        <p>
          Change an entry&rsquo;s kind to <strong className="text-foreground">Trophy donor</strong>{' '}
          for whoever gave the cup the series is sailed for. Donors are named on a line of their
          own after the sponsors, &ldquo;Trophy presented by the Draper Family&rdquo;, since a
          family that gave a trophy isn&rsquo;t a sponsor.
        </p>
        <p>
          Each entry can have a <strong className="text-foreground">logo</strong>, set the way the
          venue and event logos are: paste a URL, or pick one from the logo library. A line where
          an entry has a logo shows a row of logos instead of a sentence, and an entry without one
          stands in by name. Give an entry a <strong className="text-foreground">website</strong>{' '}
          and its logo or name links to it. Picking a built-in logo fills the website in for you
          if it is empty.
        </p>
        <p>
          Drag the entries into the order you want them named. A follow-on series starts with the
          same sponsors, which is usually right for next season and easy to change when it isn&rsquo;t.
        </p>
      </Section>
      {has('logo-library') && (
      <Section id="logo-library" title="The logo library">
        <HelpShot
          src="/help/shots/logo-library.webp"
          alt="Picking a logo from the built-in collection."
          caption="Picking a logo from the built-in collection."
        />
        <p>
          Your workspace has a shared <strong className="text-foreground">logo library</strong> —
          a place to keep the venue, club, class, sponsor, and governing-body logos you reach for
          when branding results. Manage it from{' '}
          <strong className="text-foreground">Workspace settings → Logo library</strong>: upload a
          PNG, JPEG, GIF, WebP, or SVG (a transparent background looks best in results headers),
          give it a name and a type, and optionally note where it came from.
        </p>
        <p>
          The workspace can also have a <strong className="text-foreground">logo of its own</strong>
          {' '}— set it at the top of the card (from your logos or a built-in one). It shows beside
          the workspace name in the switcher and becomes the default venue logo for new series
          unless you set a specific default below. A built-in club logo also sets the
          workspace’s venue position, if it doesn’t have one.
        </p>
        <p>
          Logos are shared with everyone in the workspace, so a logo one scorer cleans up is there
          for the whole team. When you set a series’ <strong className="text-foreground">venue</strong>{' '}
          or <strong className="text-foreground">event logo</strong> in{' '}
          <strong className="text-foreground">Basic</strong> settings, click{' '}
          <strong className="text-foreground">Library</strong> to pick one — from your workspace’s
          own logos or the <strong className="text-foreground">built-in</strong> set of official
          club, class, governing-body, and sponsor marks — or paste a URL as before.
          Picking from the library links the published results to the logo rather than a copy, so
          updating the logo in the library updates results that use it without re-publishing.
        </p>
        <p>
          You can also set <strong className="text-foreground">defaults for new series</strong> — a
          default venue and event logo the workspace reaches for automatically, chosen from the same
          picker (your own logos or a built-in one). Every new series starts with those logos
          already in place (you can still change them per series). Existing series keep their own
          logos, but any that leave the venue or event slot empty fall back to these defaults when
          published.
        </p>
        <p>
          If you belong to more than one workspace, <strong className="text-foreground">Copy from
          workspace…</strong> pulls a logo another of your workspaces has already cleaned up into
          this one. It’s a copy, not a link — the logo keeps working here even if the original
          is later changed or removed.
        </p>
      </Section>
      )}
    </>
  );
}
