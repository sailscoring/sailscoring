'use client';

import { HelpShot, Section } from '../ui';

/** The “For the technical” chapter — rendered by the /help/for-the-technical route and,
 *  loaded on demand, by the help panel. */
export default function ForTheTechnical() {
  return (
    <>
      <Section id="rest-api" title="The REST API">
        <p>
          Sail Scoring’s public API, under{' '}
          <code className="text-foreground text-sm">/api/public/v1</code>, has two parts. An app
          can act in a workspace for someone who has connected it: read the series, set up races,
          starts and courses, submit a race’s finishes for the scorer to review, and publish. Those calls take an OAuth access token the app gets when
          its user connects it (see{' '}
          <a href="/help/collaboration#connected-apps" className="underline">Connecting an app</a>).
          Beside them, the published results need no sign-in: standings, race results, entry lists
          and schedules, as the published pages show them, for a club website or a clubhouse
          screen.
        </p>
        <p>
          The API is described in OpenAPI at{' '}
          <code className="text-foreground text-sm">/api/public/v1/openapi.json</code>, and in{' '}
          <code className="text-foreground text-sm">docs/public-api.md</code> with the application
          source. Within version 1 it changes only by adding. To register an app, get in touch at{' '}
          <a href="mailto:mark@hyc.ie" className="underline">mark@hyc.ie</a>.
        </p>
      </Section>
      <Section id="results-on-your-website" title="Showing results on your club’s website">
        <HelpShot
          src="/help/shots/embed-results.webp"
          alt="A sailing league's web page with its own header and menu, and a class's results shown inside it."
          caption="Results in a page of a league’s own website, under its header and menu."
        />
        <p>
          Published results are public, so a website can link to them or show them inside a page
          of its own. A link is the simplest: the results page works on a phone, carries your
          logo, and needs no looking after. Showing results inside your page keeps visitors under
          your own header and menu, and is a job for whoever builds the website.
        </p>
        <p>
          To show a page in a frame, add{' '}
          <code className="text-foreground text-sm">?embed=1</code> to its address. It is then
          served without the season and event menus, since your site has its own, and its links open
          outside the frame. It works for a class’s results, an event, a season or the whole
          workspace. A short script on your page makes the frame as tall as the results, so nothing
          is cut off and there is no gap below.
        </p>
        <p>
          The script to paste, and how to list your events from the workspace’s index, are in{' '}
          <a
            href="https://github.com/sailscoring/sailscoring/blob/main/docs/embedding-results.md"
            className="underline"
          >
            the guide for website builders
          </a>
          . Send them that link.
        </p>
      </Section>
      <Section id="cli" title="The sailscoring CLI">
        <p>
          The <code className="text-foreground text-sm">sailscoring</code> command-line tool imports
          and exports series, publishes results, and reads standings from the terminal: no
          database access, nothing the app itself couldn’t do. It’s the right tool for scripted
          season automation, such as re-importing a weekly export from another system.
        </p>
        <p>
          <code className="text-foreground text-sm">sailscoring auth login</code> signs it in as
          you: it prints a page and a code, you approve the code in your browser, and the tool
          then works in every workspace you belong to. It appears under Connected apps on your
          account page, where you can sign it out. Automation with nobody there to approve a code
          uses an API key instead; ask at{' '}
          <a href="mailto:mark@hyc.ie" className="underline">mark@hyc.ie</a>. The CLI ships with
          the application source, which is MIT-licensed.
        </p>
      </Section>
    </>
  );
}
