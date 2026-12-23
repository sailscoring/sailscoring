---
name: ux-round
description: Start or continue a UX improvement round on one area of the app - scenarios, ux-critic review, mock-ups to choose between, then the build. Use only when the person asks to work on the UX of an area this way, or to carry on with a round.
argument-hint: "[area, or issue number of a round under way]"
---

Read `docs/design/ux/review-process.md` and follow it. It is the process;
this file only says how to take part in it.

**Find where the round is.** Read the round's issue and its comments, the
scenarios in `docs/design/ux/flows/`, and what is in `.ux-review/`. Say which
step comes next and why, then do it. For a new round, start at step 1.

**Stop for the reviewer** at these points, with a link to the page to look at
and one clear question:

- the scenario list, and which of them to review (steps 2 and 3)
- the packets, before the critic runs (step 4). Never run the critic without
  being asked to: agreeing to a round is not agreeing to a run.
- the findings (step 5) and what they say is wrong (step 6)
- each set of mock-ups (steps 8 and 9)
- the final changes (step 11), before any of the build

**While they review**, take in what they say and answer questions. Don't
redraw until they say they have finished.

**Run the critic** with the `ux-critic` agent, one run per packet, all at
once. Give it the packet's directory and nothing else: no history, no hint of
what changed. Save each reply unedited as the packet's `critique.md`.

**Record decisions** on the issue at the end of each step: what was kept, what
was dropped and why, and what is still undecided.
