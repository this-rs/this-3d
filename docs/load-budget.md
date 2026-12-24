# Load budgets: what a load costs, on which machine, and a gate

`web/examples/load-budget` multiplies one thing at a time, by one, two and four, and says
what that costs a server, a page and an application of its own; then it asks too much of
the page, puts it to sleep, takes its context away, and opens and closes it until nothing
should grow. A profile names a machine and has limits that were written before that
machine ran anything. The gate fails on one of them, and claims nothing of what was not
measured.

It is run by a consumer: the package is packed, installed in an empty project, and run
from there.

```sh
cd web && npm ci --ignore-scripts
node scripts/load-profiles.mjs headless --profile=headless-m1
node scripts/load-profiles.mjs web blink --gpu --profile=web-m1-chrome        # gecko, webkit
node scripts/load-profiles.mjs desktop --profile=desktop-m1                   # on a Mac, with swiftc
node scripts/load-profiles.mjs headless --profile=headless-ci --fault=slow --expect=fail
node scripts/load-profiles.mjs web --serve                                    # the page, to look at
```

## Three kinds of profile

| | What runs | Asked of it |
| --- | --- | --- |
| **headless** | Node, no picture | ticks |
| **web** | a page of 1280 × 720, `standard` quality, in Chrome, Firefox or Safari | ticks, the frame that it tells, the graphics processor, memory |
| **desktop** | an application that owns the screen: 1920 × 1080, `high` quality, in the web view of the system (`shell/main.swift`, forty lines of AppKit) | the same |

Phones, consoles, discrete cards and other shells were not run: they are **not
qualified**, and nothing here says anything of them.

## Five axes

| At 1× | 2× | 4× | What stays |
| --- | --- | --- | --- |
| **bodies**: 24 crates and balls that fall on slabs, 2 zones, 2 walkers | 48, 4, 4 | 96, 8, 8 | the density of the yard |
| **instances**: 1,024 solids of four kinds that cast shadows, on a page | 2,048 | 4,096, the most that a scene may have | their mix, their size, the lamp |
| **rigs**: 8 characters of 64 bones in a blend of two clips; on a page also 8 skinned cloths of 6,144 triangles | 16 | 32, the most assets that a scene may have | the graph, the clips |
| **cells**: the 25 cells of 32 × 32 around a traveller at 32 m/s, streamed as they come | 50, two travellers | 100, four | the cells of each |
| **worlds**: one world of the first line | 2 | 4, on a page each on a canvas of its own | each world |

Everything is authored or seeded: the same run twice ends in the same state.

## What is told apart

- **Three rounds**, of which each figure is the middle one. A machine that was busy with
  something else spoils one round; `rounds` has the three.
- **`cold`**: the first opening in a browser that has just started, and beside it what
  that browser takes for a WebGL context of its own (`context`), before anything of the
  engine is there. **`start`** is that of an opening, its first `picture` included.
- **`early`**: the first ten seconds of a server and the first four of a page. A runtime
  compiles what it runs often: this is why 52 ticks out of 600 took more than four times
  the middle one when this corpus was first run.
- **`tick`**, steady: what a sixtieth of a second of the world takes.
- **`submit`**: what it takes the page to tell the graphics processor a frame, and
  **`work`**, both.
- **`graphics`**: what the graphics processor says that a frame took. Only Chrome lets a
  page ask. It is `unsupported` elsewhere, and not worked out from anything else.
- **`interval`**, from a frame to the next, is told and **held to nothing**: a browser
  that hands out thirty frames a second says nothing of the graphics processor.
- **`queued`**: what the graphics processor still had to draw when a load was closed, in
  milliseconds. It is drawn before the next one is opened, which would wait for it.
- **`held`**: heap, WebAssembly memory, worlds, and every WebGL object with its bytes.
  `resident` is what the system counts for all the processes of the browser.

## Asked too much, asleep, without a context

On the bodies at 2×, one after the other, while the load goes on:

- **Overload.** Every frame is asked 60 ms more than it has, 45 times. The clock of the
  engine (`fixedFrame`) gives five ticks to a frame at the most and lets the rest go: the
  world is late and does not run after its time. Once that is over, how many frames until
  they come as before, and whether any runs more ticks than its time (`rush`).
- **Sleep.** No frame for 4 s, then one: five ticks, no more.
- **Away.** Another tab hides the page for 4 s, in the browsers that tell their page so.
- **A lost context**, for 0.6 s: the world goes on, everything comes back, and the
  graphics processor is given the same bytes as before.
- **The world** that went through all this is, to the last bit of its checkpoint, one that
  was stepped as many times with nobody looking.
- **Ten cycles**: opened, run, closed on the same canvas. Of the WebGL objects and their
  bytes nothing is left, no world is, and WebAssembly memory does not grow.

## Rules of the gate

- A limit that is exceeded fails, on any machine.
- `pass` needs the machine that the profile names, and a measurement for every limit.
  Anything less is `unqualified`: the figures are printed and nothing is claimed.
- Limits are in `profiles.mjs` with the day that they were fixed. Those of the M1 were
  committed before the first run there (`2714481`). One that was exceeded is looked into:
  [what became of each](#what-the-first-runs-found).
- `--fault=slow` waits 25 ms in one tick out of twelve and `--fault=kept` does not close
  one opening in three (one in two on a page): the gate fails on both, and CI checks that
  it does (`--expect=fail`).
- The first gate, a budget in a file for the bodies alone, is still there: `node
  --expose-gc examples/load-budget/run.mjs budget.json`.

RESULTS

## What the first runs found

The limits were not met at first. Where the time went:

- **The ticks of the engine.** 8.4 ms at the 95th in a hundred for the bodies at 4× in
  Firefox, for a limit of 6, and over it at 1× and 2× as well. Three things, none of
  which changes a bit of what a world does:
  - Every [zone](world-sensors.md) asked the physics backend about every body, at every tick: 768
    questions at 4×. It asks now about those that are within reach, some thirty.
  - An [actor](actor-locomotion.md) that looks for its way asked about the same place several times: three
    questions out of five. It remembers now, for that tick.
  - The glue of the backend told the garbage collector of each vector that went by, four
    hundred at each tick of the smallest load, though all were given back by hand. The
    four small kinds are not watched any more (`web/src/unwatched.js`); what holds a world is.

  | p50 / p95 of a tick, 96 bodies, M1 | Node 24 | Chrome 159 | Firefox 162 | Safari 27.2 |
  | --- | --- | --- | --- | --- |
  | before | 1.86 / 4.42 | 2.75 / 4.71 | 3.22 / 8.40 | 1.52 / 3.54 |
  | after | 0.41 / 1.42 | 0.87 / 1.73 | 1.52 / 3.42 | 1.08 / 1.96 |

  A crowd of 128 walkers costs half of what it did. In passing: a world restored from a
  checkpoint left two kilobytes in the memory of the backend, and a box that changes size a
  vector; both are given back (`web/test/backend-objects.test.mjs` counts them).
- **The first opening of Firefox**, 5.2 s for a limit of 1.5: CONTEXT
- **The graphics processor at 1× and 2×**, 3.9 ms for the bodies where 3 were allowed, and
  2.3 at 2×: more work took less time. A frame has as many pixels whatever is in it, and
  a processor with little to do goes slower. The limit is now that of 4× at every scale,
  as it was fixed.
- **The instances** were cubes at 1×, and balls were added at 2×: the axis did not
  multiply one thing. They are now the same mix at every scale.
- **The first frame after a sleep** takes 23 ms in Firefox, before as after the ticks were
  made shorter: five ticks at once, on a machine that has just been woken. It was allowed a
  sixtieth of a second and is allowed two.
- **One round in which the machine did something else**: 19 ms for three frames of a load
  that had taken 7 in the run before. Hence the three rounds.

The 0.88 MB that a checkpoint of 30 bodies was said to weigh in an earlier version of this page
were an array of bytes written as text. It weighs 90 kB, 21 once compressed; 244 at 4×.

## Limits

- One chip that draws, in a virtual machine that shares it, and nobody else's page beside.
- What an engine that hides its graphics processor's time makes of a frame is not known.
- Five axes, one at a time: a game has all of them at once. The document budgets are those
  of a scene: 256 nodes, 4,096 instances, 32 assets.
- The application is one web view in one window. It has no installer, no signature and no
  updates, and stands for no store.
