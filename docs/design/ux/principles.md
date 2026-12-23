# UX principles

What a good Sail Scoring screen is, written down so that a design can be
judged against it, by us and by the `ux-critic` subagent. This is a first
draft and deliberately incomplete. It grows from use: when a judgement
about a screen isn't explained by a principle here, or a critique gets one
wrong, the principles, their anchors or their weights change.

## Who a screen is judged for

Every review names one of these users and a goal they have.

- **The scorer at a laptop, somewhere quiet.** Does a series' setup, knows
  the app in the most detail, and is happy to experiment. Setup screens are
  judged for them, so detail is acceptable there.
- **The scorer under time pressure,** in a noisy clubhouse before
  competitors come ashore or before a prize-giving. The series is already
  set up. They add races, set up starts, enter finishes, check standings
  and publish, and change the setup only when they find a problem.
- **The recorder on the committee boat,** who collects finishes and submits
  them. Their screens are judged on whether they collect what the scorer
  will need while the recorder still remembers it.
- **A new volunteer** doing one of those users' tasks: a competent scorer
  who is not yet an expert Sail Scoring user. They must be able to learn the
  basics without being overwhelmed.

Any one action must be possible on a phone, even where the phone isn't the
main device. Published pages, read by competitors, are judged separately
and aren't covered here yet.

## Principles

Each is scored 1 to 5. The weight says how much it counts.

### 1. A scorer can scan the screen and decide what to do (×3)

Too busy means more information and options than a competent scorer who is
new to Sail Scoring can take in quickly before deciding how to proceed. It
is measured by what the screen asks the user to read and weigh up, not by
the number of controls in itself.
Sentences count too: text that repeats what a title, list or button already
says is something to read past. A confirmation needs little more than what
will happen, what it will happen to, and the button.

A screen keeps its shape as the work moves on, so that a user who has read it
once needn't read it again. The same thing has the same name and place
before, during and after, and with one item or many. A list with one row is
fine when it is the list the user will see next week. Judge the screenshots
as a sequence for this, not one at a time.

- **1:** the user faces a wall of options and information and can't tell
  where to start, or which parts matter for what they came to do.
- **3:** the way forward can be found, but only after reading past things
  that don't matter for this goal.
- **5:** what to do next is obvious at a glance; everything else is quiet
  or out of the way.

### 2. The path fits the goal (×3)

The user arrives with a goal, not a screen in mind. The functions a goal
needs are together, where the user would look for them first, and the
route to them is short. Work done once (setup) is kept apart from work done
every race, so the every-race path stays short and the same.

- **1:** the user wouldn't think to look where the function is, or the
  goal needs pieces from several unrelated places.
- **3:** the functions can be found, but the user has to know the app to
  find them, or setup and every-race work are mixed together.
- **5:** the user goes straight to the right place, finds everything the
  goal needs there, and the every-race path is a step or two.

A different approach to the task is a fair recommendation here: grouping
functions in a new place, splitting a screen that does two jobs, or
changing the workflow.

### 3. A control only where real events differ (×2)

A setting gets a control only when real events need different answers.
Where every event agrees, it is how the app works, stated in words.

- **1:** most of the visible controls are ones this user rarely or never
  needs for this goal.
- **3:** a handful are.
- **5:** every visible control is needed now or often.

### 4. The simple case sees nothing of the complex one (×2)

Complexity arrives with the action that calls for it.

- **1:** every option for every case is shown at once.
- **3:** some grouping, but the simple case still wades through the
  complex one.
- **5:** the simplest real case sees only what it needs; options appear
  when chosen.

### 5. The words are the scorer's words (×1)

Labels and stated rules use the words of the Racing Rules of Sailing and of
sailing instructions, so a scorer can check the screen against their SIs.
No internal names, no clipped idioms.

A label names the action and the thing it acts on, in standard words, and
makes sense read on its own. "Exclude pages…" does; "Leave a page out…"
doesn't, because the reader has to ask "out of what?". An action has one
name everywhere: if the button says "publish", no message says "update".

- **1:** the user has to learn the app's vocabulary.
- **3:** the words are ordinary, but some labels only make sense once the
  user has worked out what they refer to.
- **5:** a scorer could read it aloud to the race committee.

### 6. Nothing is decided or hidden silently (×1)

The app may fill in anything a person looks over before it counts, and the
screen shows the true state of the work: saved or not, published or not,
what will be used. Failures here are usually bugs with small fixes rather
than design problems, so this is weighted low; report one as a finding.

- **1:** something that counts is invisible or misleading.
- **5:** a glance says what state the work is in.

### 7. It works on a phone (×1)

At 390px nothing scrolls sideways, dialogs fit and scroll inside
themselves, and nothing is reachable only by hover or a keyboard shortcut.

- **1:** the action can't be done on a phone.
- **5:** nothing to fix.

## Not to be marked down

- **Density the job needs.** Standings and working tables are dense because
  the data is. Judge each column, border and badge by whether it carries
  data, not by how sparse the page looks.
- **Detail on setup screens,** when it is the primary scorer's and kept off
  the every-race path.
- **Not mentioning that results are provisional.** They are until the
  scorer marks them final, so it is the normal state while a series is
  running. Announcing it makes it sound like a decision or a problem.
