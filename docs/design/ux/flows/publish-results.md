# Publishing scenarios

What scorers come to publishing to do. The Publishing tab and the Publish
dialog (#786) are reviewed against these scenarios, and a change made for
one of them is checked against the others.

Each scenario is one real job, with one goal. A rarely used feature appears
only in a scenario that is about it, because a review follows whatever its
goal mentions.

**The text under a scenario's heading is given to the `ux-critic` word for
word** (`scripts/ux/packets.ts` copies it into the packet's `task.md`). So it
says what the scorer wants and never how the app does it: no names of the
app's features or controls beyond the screen the scorer starts on. Notes for
us go under *Setting up and checking*, which the critic doesn't see.

The users are the ones [the principles](../principles.md) name. The same
text works as the task to give a real scorer, watching without helping.

---

## Race day

### 1. Publish tonight's results

**User:** the scorer under time pressure, in the clubhouse after a Tuesday
evening race.

**Situation:** the series has been running for five weeks and its results
have been published after each race. Three classes sailed tonight, each
scored on two handicaps. The scorer has just entered the last finish of
Race 6. Competitors are coming ashore and looking for the results on their
phones.

**Goal:** get tonight's results in front of the competitors, and be sure
they are out.

**Starts on:** the finish sheet for Race 6.

### 2. Correct one class and send the link

**User:** the scorer under time pressure, half an hour after the results
went out.

**Situation:** a Class 1 boat was recorded with the wrong finish time. The
scorer has just corrected it. Nothing else has changed.

**Goal:** put the corrected Class 1 results out, and send their address to
the boat's owner.

**Starts on:** the finish sheet for the race that was corrected.

### 3. Publish while one race can't be scored

**User:** the scorer under time pressure, twenty minutes before the
prize-giving.

**Situation:** one class's last race can't be scored until the race officer
sends the course it sailed. Every other class is complete.

**Goal:** get the complete results out now, without anyone taking the
unfinished class's results as final.

**Starts on:** the standings.

### 4. Say that a protest is pending

**User:** a new volunteer covering for the regular scorer.

**Situation:** the results are out. The protest committee will hear a
Class 2 protest tomorrow, and the race officer has asked for the results to
say so.

**Goal:** have the published Class 2 results tell readers that a protest is
pending.

**Starts on:** the standings.

### 5. One correction, on a phone

**User:** the scorer who normally works at a laptop, now away from it with
only a phone.

**Situation:** a competitor has rung to say their name is misspelt in the
published results.

**Goal:** correct the name, and have the published results show it.

**Starts on:** the competitor list, on a phone.

### 6. Are the published results up to date?

**User:** a new volunteer taking over from the regular scorer.

**Situation:** the regular scorer made some changes on Sunday, and can't be
reached. The volunteer doesn't know whether they were published.

**Goal:** find out whether what competitors are reading matches the scores
in the app and, if it doesn't, which results are behind.

**Starts on:** the standings.

---

## Setting up

### 7. First publish, one fleet

**User:** a new volunteer running a small one-design series. They have
never published from Sail Scoring before.

**Situation:** the first races are scored, and the standings look right.

**Goal:** put the results online, and get a link to send to the class's
message group.

**Starts on:** the standings.

### 8. First publish, six sets of results

**User:** the scorer at a laptop, a few days before the second race of a
club league.

**Situation:** the club runs several series a year and publishes them all.
This league has three classes, each scored on two handicaps. Its first race
is scored, and nothing from it has been published.

**Goal:** publish the league where the club's members will look for it,
alongside the season's other results, at addresses that won't need to
change.

**Starts on:** the standings.

### 9. One page with every class on it

**User:** the scorer at a laptop, somewhere quiet, the day after a race.

**Situation:** the series' results are published, with a separate page for
each class on each of its two handicaps. The sailing secretary has asked
for one more page, with the IRC standings of all three classes together, to
put up on the clubhouse screen. The separate pages are to stay as they are.

**Goal:** publish that page.

**Starts on:** the standings.

### 10. Publish the entries before racing

**User:** the scorer at a laptop, the week before a regatta.

**Situation:** the entries are in and the races are planned. No race has
been sailed.

**Goal:** let competitors check their own entry and see when they race.

**Starts on:** the competitor list.

### 11. Change what the results show

**User:** the scorer at a laptop, early in a series.

**Situation:** the results are published. The committee wants readers to
see how the ratings were worked out, and wants the sponsor on every page.

**Goal:** make both changes, and check them before competitors see them.

**Starts on:** the standings.

---

## Putting things right

### 12. The address is wrong

**User:** the scorer at a laptop.

**Situation:** the series was published with a mistake in its address, and
the link has already gone out to competitors.

**Goal:** correct the address without leaving anyone with a link that
doesn't work.

**Starts on:** the standings.

### 13. A page is up that shouldn't be

**User:** the scorer under time pressure.

**Situation:** one class withdrew from the series after its results were
published. The organisers want that class's results off the site now. The
other classes' results must stay.

**Goal:** remove that class's published results, and nothing else.

**Starts on:** the standings.

---

## Larger events

### 14. Final results and prizes

**User:** the scorer under time pressure, with the prize-giving about to
start.

**Situation:** the last race is scored and the protest time limit has
passed. The prizes are set up.

**Goal:** publish the results as final, with the prize winners.

**Starts on:** the standings.

### 15. A championship evening

**User:** the scorer under time pressure, on the third evening of a
championship sailed in split fleets.

**Situation:** the day's races are scored, and tomorrow's fleets have just
been assigned.

**Goal:** publish today's results, and tell competitors which fleet they
sail in tomorrow.

**Starts on:** the split-fleet assignments.

### 16. A club league with everything in use

**User:** the scorer at a laptop.

**Situation:** the league is scored in several blocks as well as overall,
has a page that combines classes, carries a note about a protest, and also
goes to the club's own website. It has been published for weeks.

**Goal:** check over everything the series publishes, and where, before
handing it to another scorer.

**Starts on:** the standings.

---

## Setting up and checking

`pnpm ux-packets publish-results <number>…` sets a scenario up against a local server,
walks through it at desktop and phone width, and writes the packet to
`.ux-review/`. The script's header says how to run it. Scenarios 1, 7 and 9
are captured so far, and are the first to be reviewed.

| Scenarios | What the series needs |
|---|---|
| 1, 2, 5, 6, 9, 11, 12, 13 | The sample Tuesday league: six fleets, published. In 1, Race 6 is entered after the last publish. 9 needs `combined-pages`. |
| 3 | The sample ORC series, with a race waiting for its course |
| 4 | The Tuesday league, with `page-notes` |
| 7 | The sample regatta cut down to one fleet, unpublished |
| 8 | The Tuesday league with only Race 1 sailed, beside another published series |
| 10 | The sample regatta before racing, with `entry-list` and `schedule-page` |
| 14 | The Tuesday league, with `prizes` and `results-status` |
| 15 | The sample championship, with `split-fleets` |
| 16 | The sample club league, with `combined-pages`, `page-notes` and `ftp-upload`. The only scenario with website paths, which few clubs use. |

Failures are a checklist rather than scenarios, since what matters is that
the message is there and right:

- two pages, or two series, wanting the same address
- an upload to the club's website that fails
- a publish refused because the series changed underneath it
- someone who can look at a series but not publish it
- an archived series, and one whose results are final
