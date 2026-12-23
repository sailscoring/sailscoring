# UX taste: interview questions for principles.md

Twenty questions about how Sail Scoring's screens should be judged, written
before `docs/design/ux/principles.md` was drafted (#791). Each one is
grounded in a decision we've already made, or in two written statements that
pull against each other. The research behind them is in
[exemplars.md](exemplars.md). Where a candidate answer is given, it is there
to argue with.

Questions 1 and 2 are answered, and set who the principles name and how they
are weighted. The rest are open: useful when a review round runs into one of
them (`docs/design/ux/review-process.md`), and the answer then goes in the
principles. Some describe a screen as it was in December 2026; the Publishing
tab in 8, 12, 13 and 19 has been reworked since (#786).

## Who and what for

**1. Reference users.** Finish entry assumes a keyboard-first scorer who
"never needs to reach for the mouse". conventions.md says every action works
by touch. The voice caller never looks at the screen at all. Should
principles.md name a small set of users, with each review saying which one
it judges for? The set could be: a club scorer at a laptop in the evening, a
recorder or caller on the committee boat, a championship scorer under time
pressure, and a competitor reading results. Or should a screen be judged for
the least practised person who reaches it? For example, the Publishing tab
could be judged for the scorer who set it up, or for the relief scorer
publishing once.

**Answer (2026-12-06).** Three users inside the app, and one outside it:

1. **The scorer at a laptop, somewhere quiet: the primary user.** Knows the
   app in the most detail, is happy to experiment in order to learn, and
   does all of a series' initial setup.
2. **The scorer under time pressure,** in a noisy clubhouse: entering
   finishes, handling scoring inquiries, gathering and reconciling evidence
   from several sources. The deadline is competitors coming ashore to check
   results (less critical) or a prize-giving (critical). The series is
   already set up, and they change the setup only when they find a problem,
   such as a competitor missing from a fleet. Mostly they add races, set up
   starts, enter finishes, check standings and publish.
3. **The recorder on the committee boat,** who collects the finishing data
   and submits it: typing finishes, recording them by voice, photographing a
   written sheet. They make small corrections at most, such as fixing a sail
   number the app didn't recognise. The deeper work stays with the scorer,
   who has a laptop and a calmer place to work: analysis, spotting issues,
   reconciling sources, scoring inquiries. But the scorer may need to go
   back to the recorder, who may have forgotten or be hard to reach, so it
   is better to get the information up front.
4. **The competitor reading results.** Very important, but they see only
   published results, and the design of those is almost entirely a separate
   question.

Qualifications:

- **Keyboard-first** isn't to be taken literally. A small share of users
  work keyboard-first, but the app won't stay usable from the keyboard
  unless their needs get constant attention.
- **Every action works by touch**, because the laptop scorer may need to make
  one quick change and republish from a phone while on the move. It isn't
  heavy everyday use, but the change could be anything.
- **The voice caller** is niche and belongs to voice recording's own design,
  not to the principles at this stage.
- **The least practised person** matters too. New volunteers should be able
  to learn the basics without being overwhelmed or intimidated.

What follows for the critic (derived from the answer, agreed 2026-12-06):

- Each packet's `task.md` names one of the three users inside the app, or a
  new volunteer doing one of their tasks. Published pages are judged
  separately, later.
- Setup screens are judged for the primary scorer, so detail is acceptable
  there. The race-day path (add a race, set up starts, enter finishes, check
  standings, publish) is judged for the scorer under time pressure and the
  new volunteer, because both reach it. This bears on question 11: setup
  kept apart from race-day work.
- Recorder screens are judged on whether they collect what the scorer will
  need while the recorder still remembers it.
- On every screen, any one action has to be possible on a phone, even where
  the phone isn't its main device.

**2. Is busyness really the main failure?** #791 weights economy and
disclosure ×3. But several things scorers actually tripped on were failures
to tell the truth about state, not too many controls:

- a race management team lost to a hidden draft (#599)
- `3.24` read as a value already entered (#711)
- small print nobody saw (#743)
- a NOW button whose rules didn't show (#776)

Should there be a heavily weighted principle that the screen always shows
the true state of the scorer's work: saved or not, published or not, what
changed? If so, may the critic recommend *adding* something when that is
missing, against its "removals first" rule?

**Answer (2026-12-18).** Busyness is the main failure, but it means more
than too many controls. Picture a competent scorer who is not yet an expert
Sail Scoring user. A screen is too busy when it gives them more information
and options than they can scan and quickly decide how to proceed from.

The true-state examples are relatively minor bugs that need relatively
small changes. They don't need a heavily weighted principle.

The critic should think much more holistically and at a higher level about
how to make it easier for users to reach their goal efficiently. It may
recommend adding something, or go further and attack the problem from a
completely new angle. The Publishing tab (#786) is an example of that: a
scorer who wants to change what gets published wouldn't think to look deep
in Settings. The tab groups related functions in one place, and it changes
the workflow into setup for the series plus a race-day republish.

What follows for the critic (derived from the answer, not yet agreed):

- **The reference point for busyness** is the competent scorer who is new
  to Sail Scoring, scanning to decide what to do next. The critic judges
  how much the screen asks them to take in before they can act, not the
  number of controls in itself.
- **Judge the path to the goal, not only the screen.** Each packet's
  task.md states a goal. The critic asks where this user would look first,
  how many steps it takes to get there, and whether the related functions
  are together. So a packet may need the route to the goal in order, for
  example the series tabs and where the user would look first, and not
  just one screen. That brings part of the later walkthrough agent forward.
- **Drop "removals first" and the limit of three removals.** The critic
  may recommend removing, adding, regrouping or moving things, or a
  different approach to the task. At most three recommendations still
  applies, so it has to choose. A new approach counts as one
  recommendation, said in terms of what the user does, never how to build
  it.
- **The control inventory and dispositions become evidence, not the
  output's centre.** They show how much the screen asks of the user. They
  are not the whole answer.
- **True-state problems are bugs.** The critic can report one as a finding,
  but it doesn't need its own heavily weighted principle. Rules for them
  belong in `conventions.md`.

## Controls and settings

**3. The two-events rule, app-wide.** "A setting gets a control only when
two events we have scored need different answers." Does it apply beyond
split fleets? Would it apply to settings that exist today without that
evidence, such as the Publishing tab's *On every page* options (data file,
rating calculations, per-race ratings)? It has been bent twice:

- ILCA 7 and ILCA 6 numbered their races differently, yet race labels stayed
  a fixed rule. So a difference that doesn't change the result didn't count.
- `9c9bd7e9` added two carry answers no event used, so the two stage cards
  read the same.

Are both of those qualifiers part of the rule?

And what does economy count? In the heavy ILCA case, #636 cut the decisions
from 23 to 8, but the inputs only from 29 to 27, because naming and colouring
fleets is typing, not deciding. Should the critic count the decisions a
screen asks for, separately from the boxes it gives you to type in?

**4. Options added in case.** History shows options added in the same week
as their feature and gone within days or weeks:

- the version-history checkbox
- the Division filter
- the Sailwave wizard options
- the home-club setting
- the seeding importer

Should a new option need a named event or scorer who needs it, with the
critic treating one without as removable? Or is adding an option and then
cutting it an acceptable way to learn?

**5. Inferred or asked.** #347 wanted single-race presentation to be "an
explicit setting, not inferred from race count". Yet #651 and #715 hide the
Class and Fleet columns when they would show one value, and #225 drops the
time column when no row needs a time. When does the app read the answer from
the data, and when does it ask? Candidate: inference may hide what would be
empty or the same on every row; anything that changes what a result means
gets a setting.

## Showing and explaining

**6. Explanation or clutter.** On one side:

- #651 removed captions and keys so that "the layout carries the meaning".
- #728 declined a note for Delta as "a first encounter rather than a gap".

On the other:

- conventions.md wants "a line under the field" saying what it's for.
- The split-fleet cards state their rules in words.
- The Unpublish card explains itself in a sentence.

Where is the line? Candidate:

- Text that repeats what the layout shows goes.
- Text that states a rule the scorer checks against their sailing
  instructions stays.
- Text that teaches a first-time user goes to help.

**7. Hidden or disabled.** conventions.md lists this as not yet surveyed:
archived, final and as-published series, a role that can't edit, a feature
switched off. One possible rule: hide what this person can never do here,
and show disabled, with the reason, what they could do in another state.
Or should everything simply be hidden?

**8. Status words and colour.** Every Publishing tab row says *Changed*
(orange) or *Up to date* (grey). GOV.UK's guidance is to use as few statuses
as possible, keep the done state quiet, and use red only for errors.
conventions.md says amber against red hasn't been surveyed. Should a status
meaning "nothing to do" be shown at all? Can you say what amber means and
what red means in this app?

**9. Whose words.** The RRS's words appear as written on the Scoring card:
"Boats in the starting area (RRS A5.3)". Sailwave's word is avoided:
"flight", though the glossary still defines it. Sailwave's convention was
copied at a scorer's request: discard brackets (#619). goals.md says not to
reproduce older scoring tools. When the RRS word, the word scorers know from
other tools and the plain word differ, which wins, and when?

## Where things live

**10. Card, dialog, tab or Settings.** Four positions are written down:

- in its own dialog behind one line (results columns, scoring codes)
- on the card of the thing it governs (split-fleet stages)
- on its own tab (Publishing, #786)
- "Settings is where a scorer expects to see it" (the July split-fleets
  prototype review)

The research reads these as one idea, with a one-line summary where the
effect is seen and the detail behind it, differing only in the size of the
container. Is that right? What decides between them: how much detail there
is, how often it's used, or who uses it?

**11. What's done once against what's done every race.** #786 split the
Publish dialog because the first publish is setup and later ones are
race-day work. "Race day doesn't change" appears in several flow docs. Is
separating once-only setup from every-race work a principle in its own
right, ranked above economy? Does it mean a race-day screen never gains a
control because of a new feature?

**12. Actions on every row.** Each Publishing tab row has a tick, Preview,
the URL pencil, Copy and Take down. That makes 30 controls for six fleets in
the help capture. Finish entry moved penalty and redress into a row menu but
kept Tie inline, because a tie must be visible at a glance (#225). IBM's
Carbon puts three or more row actions in a menu; NN/g warns that menus hide
them. What's the rule? Candidate: a row shows its state and at most the one
action it most often needs. The rest go in a menu or on the row's own view.
State that must be seen at a glance stays inline.

## Trust

**13. A helpful default or a silent guess.**

- Voice: every suggested finish needs accepting, yet *Accept 6 suggested
  finishes* accepts them in one press.
- The race-day dialog ticks the changed pages for you; the tab's capture has
  every page ticked.
- Split-fleet assignments show a preview, then commit.

Where is the line? Candidate: the app may fill in anything a person looks
over before it counts. It never writes something nobody has seen.

**14. Blocking.** Against blocking:

- "Advisory, never authoritative" (split fleets)
- "warn, never block" (#362)

But the app does block in places:

- Settings lock once races have been sailed.
- Save with a row still to choose is refused by name (#783).
- Publishing refuses an unscorable race, softened by #579.

Candidate: block only when the result would be wrong or couldn't be undone,
and say why by name. Never block on the app's own reading of the sailing
instructions. Agree?

**15. Saving as you go, or committing.** The settings cards save as you go
(#599: "pick one approach and apply it to every card"). Split-fleet steps
and the scoring codes dialog commit explicitly, and so do submitting a
finish sheet and publishing. Candidate: editing a thing saves as you go; an
act that others will see or that moves other things is a separate, named
step. Is that it?

## Density

**16. Dense where the job needs it.** Standings are dense by necessity.
Gary Cullen's validation tables might get denser (#688). The research
suggests judging every column, border and badge by whether it carries data,
not by how sparse the page looks. Matthew Ström defines density as value per
unit of time and space. Should published pages and expert working tables
get their own anchors, so the critic doesn't mark down density the job
needs?

## The first two targets

**17. Voice: the screen while recording.** After the trial, "eyes stay on
the line" fell from first to fifth, behind "the recording comes first".
While recording, the screen shows:

- a status line, a level meter, the clock and counts
- a live transcript with talk dimmed, chips naming competitors, NOW lines
  and the newest row large
- Lock, NOW and Stop

For a caller holding the phone at arm's length, which of these earn their
place? Would you accept a live screen with almost nothing on it: NOW, the
newest line and a count? The transcript would then be for a second person,
or for afterwards.

**18. Voice: the timeline afterwards.** It has:

- the playhead's time and Finish here
- the strip and five transport buttons (−1 s, −0.1, play, +0.1, +1 s)
- a summary with Next to check, then the list
- an editor sheet with Competitor, calls made nearby, time choices and
  nudges

Who is it for first: the recorder on the boat with a phone, or the scorer
at a laptop with the recording? The answer decides whether this density is
fine or needs cutting on a phone.

**19. Publishing tab: what belongs on it.** It holds:

- the page list
- *On every page*
- extra pages
- *Your website* paths
- Unpublish

Preview and Publish are also in the header. Should the critic judge it as a
page visited rarely, for setup and housekeeping, where density is
acceptable? Or as where a relief scorer goes on race day? And do the
settings that shape every page belong on the same tab as the list of pages,
or is that a dialog doing two jobs again?

## Calibration

**20. The 5 and the worst.** Which screen in the app today would you hold
up as a 5, the one the critic must leave alone? The research suggests the
split-fleet setup's first screen, with its one question, or finish entry
after #225. And which screens do you know are too busy but have never filed?
The research could only suggest the race-start dialog and the
edit-competitor dialog (#528), since only three issues are open.
