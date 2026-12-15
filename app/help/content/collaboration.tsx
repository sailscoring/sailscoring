'use client';

import { useFeatures } from '@/components/features-provider';
import { INVITATION_LIFETIME_DAYS } from '@/lib/auth/invitations';

import { HelpShot, Section } from '../ui';

/** The “Collaboration and accounts” chapter — rendered by the /help/collaboration route and,
 *  loaded on demand, by the help panel. */
export default function Collaboration() {
  const { has } = useFeatures();
  return (
    <>
      <Section id="collaboration" title="Working with co-scorers">
        <p>
          When a club scoring panel shares a workspace, several scorers work on
          the same series at once — typically split by fleet. Sail Scoring
          doesn’t lock anything; instead it keeps a clear record of what
          changed, when, and by whom — see the{' '}
          <strong className="text-foreground">History</strong> tab (below).
        </p>
        <p>
          The series list mirrors the most recent change under each series, so
          you can see at a glance which events your co-scorers have touched. And
          the competitor edit dialog shows who last edited that competitor. If
          two scorers happen to change the same result at the same moment, the
          second one sees a conflict prompt naming the other scorer rather than
          silently overwriting their work.
        </p>
        <p>
          To add a co-scorer, open{' '}
          <strong className="text-foreground">Workspace settings</strong> (from
          the workspace menu in the header) and use the{' '}
          <strong className="text-foreground">Members</strong> card to invite
          them by email. They get a link to accept; once they do, they appear in
          the members list and share the workspace. Owners and admins can change
          a member’s role or remove them there too — their own included, so an
          owner who has handed the workspace on can step down or leave. The one
          rule is that a workspace always keeps an owner: make someone else
          owner first, and the card will say so if you try to leave before you
          have.
        </p>
        <p>
          An invitation link works for {INVITATION_LIFETIME_DAYS} days. Until
          it’s accepted the invitation is listed as pending on the Members card,
          marked <em>expired</em> once the link has run out;{' '}
          <strong className="text-foreground">Resend</strong> emails a new link,
          and the old one stops working. The invitee has to be signed in with the
          address the invitation was sent to. If they open the link signed in as
          someone else — an owner inviting their own second address, say — the
          page says so and offers to sign them out first.
        </p>
        <p>
          This applies to a shared club or class workspace only.{' '}
          <em>My Workspace</em> is your own — it holds the series you score by
          yourself, has no members but you, and shows no Members card at all.
          If you want a panel, request a shared workspace as below and score
          there instead.
        </p>
        <p>
          The workspace menu in the header switches between the workspaces you
          belong to. A switch applies to your whole session — every open tab
          follows it. If that leaves a tab sitting on a series from another of
          your workspaces, the page says which workspace the series is in and
          offers to switch back, so nothing dead-ends.
        </p>
        <p>
          What someone can do is set by their{' '}
          <strong className="text-foreground">role</strong>.{' '}
          <strong className="text-foreground">Owners</strong> and{' '}
          <strong className="text-foreground">admins</strong> have full access:
          every series, its settings, and the workspace configuration. A plain{' '}
          <strong className="text-foreground">member</strong> is a viewer — they
          see every series, its standings, and its history, but can change
          nothing. That makes member the right role for committee members and
          class captains who want visibility without the risk of an accidental
          edit, and it’s the default for new invitations: promote people
          once they’re scoring.
          {has('fine-grained-roles') && (
            <>
              {' '}A <strong className="text-foreground">scorer</strong> sits in
              between, scoped to running a race day: they can add races, enter
              start times and finishes, and publish results, but can’t
              change competitors, handicaps, series settings, or workspace
              configuration — the role for a rostered duty scorer.
            </>
          )}
        </p>
        <p>
          Don’t have a shared workspace yet? Request one from your{' '}
          <strong className="text-foreground">Account</strong> page — give it a
          name and we’ll set it up and make you the owner, ready to invite
          the rest of your panel.
        </p>
      </Section>
      <Section id="workspace-activity" title="The workspace activity log">
        <HelpShot
          src="/help/shots/workspace-activity.webp"
          alt="The workspace Activity tab: a deleted series, an archive, and a race added to a league."
          caption="The workspace Activity tab: a deleted series, an archive, and a race added to a league."
        />
        <p>
          Every change anyone makes in a shared workspace is recorded: who did
          it, when, and to which series — and so is every time results go
          out, whether they were published to a Sail Scoring page, uploaded to
          your own club website, or taken down again. A series’{' '}
          <strong className="text-foreground">History</strong> tab shows that
          series’ own changes grouped under the versions that captured
          them. The <strong className="text-foreground">Activity</strong> tab
          on the workspace pages shows the whole workspace’s log in one
          list, newest first — every series, and the things that happen to
          the workspace itself rather than to any one series: a series
          deleted or permanently removed, or a support session joining and
          leaving. Entries link through to their series while it still exists.
        </p>
        <p>
          The log is what lets a panel keep each other honest about who
          changed what, and it is the record we point to if a question is
          ever raised about a result. Press{' '}
          <strong className="text-foreground">g</strong> then{' '}
          <strong className="text-foreground">a</strong> from any workspace
          page to open it.
        </p>
      </Section>
      {has('connected-apps') && (
        <Section id="connected-apps" title="Connecting an app">
          <HelpShot
            src="/help/shots/connected-apps.webp"
            alt="Connecting an app: what Course Plotter is asking to do in My Workspace, with Allow and Deny."
            caption="Connecting an app: what it asks to do, in the workspace you chose, before you allow it."
          />
          <p>
            An app built by someone else, such as a course-plotting page that sets each start’s
            course or a race-day app, can work in Sail Scoring as you once you connect it. Start
            from the app: it sends you to Sail Scoring, where you sign in if you aren’t already,
            choose which workspace it may work in, and see what it’s asking to do (read your series,
            set up races and their starts and courses, submit a race’s finishes for the scorer to
            review, publish results). Allow it, and you’re sent back to the app.
          </p>
          <p>
            An app reaches only the workspace you chose, and can never do more than your own role
            there allows: if you can only read a workspace, so can the app. What it changes is
            recorded in the activity log as yours, made through the app (“Aoife Ryan via
            Course Plotter”). To use an app in two workspaces, connect it to each.
          </p>
          <p>
            Your <strong className="text-foreground">account page</strong> lists every app you’ve
            connected, under <strong className="text-foreground">Connected apps</strong>.{' '}
            <strong className="text-foreground">Disconnect</strong> takes an app’s access back
            straight away; signing out in an app usually hands its access back too. Only
            workspaces with connected apps switched on can be chosen; to ask
            for yours, contact <a href="mailto:mark@hyc.ie" className="underline">mark@hyc.ie</a>.
          </p>
        </Section>
      )}
      <Section id="searching-help" title="Finding the right section">
        <HelpShot
          src="/help/shots/help-search.webp"
          alt="The help index with “discard” typed, narrowed to the sections that cover it."
          caption="The help index with “discard” typed, narrowed to the sections that cover it."
        />
        <p>
          Help is 62 sections across 10 chapters, so there is a{' '}
          <strong className="text-foreground">search box</strong> at the top of the
          help index and at the top of the help panel. Type a word and the list
          narrows to the sections that cover it. Press{' '}
          <strong className="text-foreground">/</strong> to jump to the box.
        </p>
        <p>
          It searches section titles and a list of keywords kept for each one, so the
          words a scorer actually reaches for find their section even when no title
          contains them — <em>DNC</em>, <em>OCS</em>, <em>RDG</em>, <em>TCF</em>,{' '}
          <em>nett</em>, <em>burgee</em>, <em>stopwatch</em>. Sailwave and HalSail
          names for the same thing are in there too, so <em>blw</em> finds the
          Sailwave import and <em>flight</em> finds split-fleet championships. Two
          words narrow rather than widen: <em>discard rule</em> finds the discards
          section, not everything mentioning a rule.
        </p>
        <p>
          It does not search the text inside a chapter — a word used only halfway
          through a section won’t be found. Sections gated to features your workspace
          doesn’t have aren’t listed and aren’t searched.
        </p>
      </Section>
      <Section id="reading-help" title="Reading help beside your work">
        <HelpShot
          src="/help/shots/help-panel.webp"
          alt="Help open in a panel beside the standings it describes."
          caption="Help open in a panel beside the standings it describes."
        />
        <p>
          You don’t have to leave what you’re doing to look something up.
          Clicking <strong className="text-foreground">Help</strong> in the page
          header — or pressing <strong className="text-foreground">h</strong> —
          opens help in a panel beside the screen you’re working on, so the
          advice and the thing it describes are in front of you at the same
          time.
        </p>
        <p>
          The panel opens on its index, with the section covering the screen
          you’re on pinned to the top under{' '}
          <strong className="text-foreground">For this page</strong>. Links
          between help sections move the panel rather than the page underneath
          it, so following a cross-reference never costs you your place.
        </p>
        <p>
          <strong className="text-foreground">Minimise</strong> (the arrows at
          the top of the panel, or <strong className="text-foreground">Esc</strong>)
          slides it out of the way and leaves a{' '}
          <strong className="text-foreground">Help</strong> button in the corner
          of the screen. Bringing it back returns you to the same chapter,
          section and scroll position, so you can flick between the problem and
          the answer as often as you need. Drag the panel’s left edge to give it
          more or less room; the width is remembered.
        </p>
        <p>
          Every chapter is also a page of its own, at{' '}
          <span className="font-mono">/help</span> —{' '}
          <strong className="text-foreground">Open as a page</strong> in the
          panel opens the section you’re reading in a new tab, which is what you
          want for printing a chapter or sending a co-scorer a link to it.
        </p>
      </Section>
      <Section id="sending-feedback" title="Sending feedback">
        <HelpShot
          src="/help/shots/send-feedback.webp"
          alt="Send feedback attaches the page and browser you were using, shown before you send."
          caption="Send feedback attaches the page and browser you were using, shown before you send."
        />
        <p>
          Found a bug, have a question, or want to suggest an improvement? Open the
          user menu in the top-right of the header (your email address) and click{' '}
          <strong className="text-foreground">Send feedback</strong>. Type your
          message and hit <strong className="text-foreground">Send</strong>.
        </p>
        <p>
          The form automatically attaches the page you were on, your signed-in
          email address, and the browser you’re using — they’re shown
          in the dialog before you submit. To keep abuse in check, each account
          can send up to five messages per hour.
        </p>
      </Section>
      <Section id="keyboard-shortcuts" title="Keyboard shortcuts">
        <HelpShot
          src="/help/shots/keyboard-shortcuts.webp"
          alt="The shortcut reference — press ? anywhere."
          caption="The shortcut reference — press ? anywhere."
        />
        <p>
          Press <strong className="text-foreground">?</strong> anywhere in the app (outside a text
          input) to open the keyboard shortcuts reference. Press{' '}
          <strong className="text-foreground">Shift+D</strong> to toggle dark mode.
        </p>
        <p>
          The race and competitor lists are a single stop in the Tab order rather than one per row,
          so Tab reaches what is below them without walking the whole list. Press{' '}
          <strong className="text-foreground">l</strong> to jump into the list — you land back on
          the row you left — then use the arrow keys within it. On a focused race row,{' '}
          <strong className="text-foreground">a</strong> opens that race’s actions menu
          (insert a race above or below, scoring options, the race record, delete),{' '}
          <strong className="text-foreground">d</strong> deletes the race, and{' '}
          <strong className="text-foreground">Alt+↑</strong> /{' '}
          <strong className="text-foreground">Alt+↓</strong> move it earlier or later in the
          series. Deleting or inserting leaves focus on the row that takes its place.
        </p>
      </Section>
    </>
  );
}
