# Improving a screen, in rounds

How we rework one area of the app: look at it as the scorer meets it, draw
alternatives, choose between them together, and only then build. First done
for the Publishing tab (#786).

Two people's worth of judgement goes in. The **reviewer** is whoever asked for
the round: they decide what is kept, and nothing below replaces their view.
The `ux-critic` subagent looks at screenshots with no knowledge of the code or
of how a screen was meant to work, and judges them against
[the principles](principles.md). Its findings are something to talk about.

## The round

1. **Choose the area**, and an issue to keep the round on. Decisions are
   recorded there as they are made, because a round lasts days and packets,
   mock-ups and critiques are thrown away.
2. **Write the scenarios** in `flows/<area>.md`: every real job a scorer comes
   to this area to do. The whole list is worth writing even though few are
   reviewed, because a design is checked against all of them. The critic is
   given a scenario's text word for word, so it says what the scorer wants and
   never names the feature that does it.
3. **Pick two to four** to review: the one done most often, a first-time one,
   and one that is awkward today.
4. **Capture them** with `pnpm ux-packets <area>`. The reviewer looks at each
   `task.md` and its screens before the critic does (`pnpm ux-gallery`), as a
   critique is only as good as its task. Then run the critic, once per packet,
   and save each reply as it is to the packet's `critique.md`.
5. **Review it together** on the gallery page, which puts each finding under
   the screen it is about. The reviewer's own impression comes first; the
   findings then help say what is behind it.
6. **Agree what is wrong**, in a sentence or two, before drawing anything. For
   Publishing it was "the rows are overloaded".
7. **Draw it** with `pnpm ux-mockup <name>`: two or three versions that differ
   in approach while the approach is open, one version once it is settled.
8. **The reviewer goes through them** and says what helps and what hurts,
   usually taking parts of several. Wait until they say they are done before
   answering with a plan.
9. **Repeat** 7 and 8 until there is one design the reviewer likes. The last
   round draws everything the build will need: first use, while it works, when
   it fails, the next visit, one item and many, and a table of wording, now
   and proposed.
10. **Run the critic on the mock-ups.** Screens with a `step` become packets.
11. **Agree the final changes.** Sort the findings into worth fixing, not
    worth fixing and why, and choices for the reviewer.
12. **Build it.** Post the plan to the issue first. Build in separate commits,
    with the whole feature checklist.
13. **Capture the same scenarios again** from what was built, and compare them
    with the mock-ups. Another critic run is the reviewer's call.

### The principles change during the round

When the reviewer disagrees with the critic, or objects to something it would
have let through, propose the edit to [principles.md](principles.md) that
would have predicted their view. Do it when it comes up and not at the end:
the critic reads that file, so the run at step 10 is only useful if it has
the edits from steps 5 and 8. At the end, look once more for anything general.

Only what holds for other screens goes in. A decision about this one goes on
the issue. Each edit is a commit of its own that says why, and the maintainer
decides what goes in. Nothing about running reviews belongs in that file.

The questions still open about our own taste, and the past redesigns worth
learning from, are in `docs/notes/ux-principles/`.

## What we have learned about running one

- A scenario's details steer the critique. One that mentioned a feature almost
  nobody uses came back mostly about that feature.
- Show screens in the order they are met. Several problems were in the change
  from one to the next, where a card took a different shape after publishing,
  and can't be seen in any one picture.
- Draw over the real app with real data. Long names, six fleets and the
  buttons already on the page decide whether an idea fits.
- Always both widths. A layout is not chosen until it has been seen on a phone.
- Mock-ups show wording as much as layout. Write labels as they would ship.
- Before building, check the design against the scenarios that weren't drawn,
  and list in the final report anything built that no mock-up showed.

## The commands

All three write to `.ux-review/`, which is gitignored. The first two need the
local server: `pnpm db:up && pnpm db:migrate:test`, then
`E2E_DISABLE_RATE_LIMIT=1 pnpm start:test` in another terminal.

| Command | What it does |
|---|---|
| `pnpm ux-packets <area> [number…]` | Walks through the scenarios of `flows/<area>.md` in the running app, at desktop and phone width, and writes a packet for each |
| `pnpm ux-mockup <name>` | Draws the screens of `.ux-review/<name>/mock.ts` over the running app, and lays them out on `.ux-review/<name>/index.html` |
| `pnpm ux-gallery <packet>…` | Lays packets out on `.ux-review/index.html`, with the findings from any `critique.md` |

A new area needs its scenarios doc, and a file of the same name in
`scripts/ux/flows/` that sets each scenario up and walks through it. The
header of each script says what it reads.

To compare two versions with the critic, make a packet by hand with the two in
`A/` and `B/`, labelled at random, and a `task.md` that lists both.
