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
- **`held`**: heap, WebAssembly memory, worlds, and the buffers, textures, programs and
  vertex arrays that the page asked for and has not given back. Each is known by itself and
  belongs to one context: what is given back twice does not make up for what is kept. The
  bytes are those that the page put in its buffers. What a driver makes of all that, and what
  goes with a context that is lost, are not known. `resident` is what the system counts for
  all the processes of the browser.

## Asked too much, asleep, without a context

On the bodies at 2×, one after the other, while the load goes on:

- **Overload.** Every frame is asked 60 ms more than it has, 45 times. The clock of the
  engine (`fixedFrame`) gives five ticks to a frame at the most and lets the rest go: the
  world is late and does not run after its time. Once that is over, how many frames until
  they come as before, and whether any runs more ticks than its time (`rush`).
- **Sleep.** No frame for 4 s, then one: five ticks, no more. Three times: what that one frame
  takes is the middle one, how many ticks it has the most of them.
- **Away.** Another tab hides the page for 4 s, in the browsers that tell their page so.
- **A lost context**, for 0.6 s: the world goes on, everything comes back, and the
  graphics processor is given the same bytes as before.
- **The world** that went through all this is, to the last bit of its checkpoint, one that
  was stepped as many times with nobody looking.
- **Ten cycles**: opened, run, closed on the same canvas. Of the WebGL objects and their
  bytes nothing is left, no world is, and WebAssembly memory does not grow.

## Worlds in threads

The axis of the worlds has them one after the other in one thread. A server that has several
processors gives each world a thread of its own (`parallel.mjs`: a `worker_threads` worker, its
own WebAssembly instance, the bodies at 4×), and a `headless` profile holds that to five things:

- **Each is what it is alone**: the checkpoint after 1,200 ticks of a world among two or four has the
  same bytes as that of the world by itself (`differs`: 0).
- **It is worth it**: what a tick of one world takes of the clock with two and with four
  beside one another, against one alone (`share`). A half and a quarter, had each a processor.
- **They wait for nothing that is shared**: how much more of the clock that is than the same worlds
  take in processes of their own, which can have nothing in common (`beyond`). What a machine
  really gives four of them is not the number of its processors: four hosted ones are two cores,
  and their caches and memory are shared by all. Held to threads that only count, as this was at
  first, worlds that waited for nothing were 1.75 and 1.87 beyond on two of the machines that
  GitHub lends. The limit is 1.5; what a machine does not give is not held against them.
- **Who falls falls alone**: of four worlds one is stopped from outside in the middle of a tick and
  one throws what nobody catches. The two others end with the bytes that they have alone
  (`others`: 0), and the host is told what happened to each.
- **Nothing is kept**: twenty-four worlds, one after the other, opened and stopped without having
  been disposed of. The most that the process holds in the second half of them, against the
  first (`swell`).

## Rules of the gate

- A limit that is exceeded fails, on any machine. So does a figure that cannot be: a tick
  that took less than nothing, a count that is not a number. Only a slope may go down.
- `pass` needs a measurement for every limit, and the machine that the profile names: its
  processor, its cores, its memory, its Node, the browser and what draws there, as the report has
  them, and not as they were asked for. Anything less is `unqualified`: the figures are
  printed and nothing is claimed.
- The report that is kept (`--out`) has every figure as it was measured: held to the same limits again,
  it is judged the same. What is printed is rounded, for reading. The profile of a server was judged on
  rounded figures until 24 December 2026: a tick of 1.5004 ms would have passed for 1.5.
- A command that is given a profile ends with 0 once it passes, 1 when it fails, 2 when it is
  not qualified: a job is not green for having measured something else. `--elsewhere` takes any
  machine, to look for a failure alone.
- Limits are in `profiles.mjs` with the day that they were fixed. Those of the M1 were
  committed before the first run there (`2714481`). One that was exceeded is looked into:
  [what became of each](#what-the-first-runs-found).
- `--fault=slow` waits 25 ms in one tick out of twelve, `--fault=kept` does not close one
  opening in three (one in two on a page), and `--fault=waiting` has the worlds of a server
  take turns, which no machine makes faster than one of them. The gate fails on each, and CI
  checks that it does (`--expect=fail`): on a tick, on what is left, on what two and four of
  them take of the clock. A failure of something else is not it.
- The first gate, a budget in a file for the bodies alone, is still there: `node
  --expose-gc examples/load-budget/run.mjs budget.json`. It can fail and qualifies nothing.

## What came out

24 December 2026, tree `7585bf0`, on the M1 that GitHub lends: 3 cores and 7 GB of a virtual
machine, macOS 26, Node 24.24, Chrome 159, Firefox 162, Safari 27.2. **All five profiles
pass** ([run](https://github.com/this-rs/this-3d/actions/runs/51586205916), whose
`load-budgets` has every figure). Milliseconds.

The gate and the ledger were made stricter after that run. All five pass again as they are
now, on the same machine and the same day, with nothing left behind either
([run](https://github.com/this-rs/this-3d/actions/runs/51598557952), tree `fcb1366`). The
figures below are those of the first.

**A tick on a server**

| Load | First ten seconds, p50 / p95 / p99 | Steady, p50 / p95 / p99 |
| --- | --- | --- |
| bodies 1× | 0.17 / 1.18 / 6.45 | 0.12 / 0.30 / 0.79 |
| bodies 2× | 0.22 / 0.48 / 2.73 | 0.19 / 0.29 / 0.48 |
| bodies 4× | 0.50 / 1.28 / 2.77 | 0.40 / 0.81 / 1.62 |
| rigs 1× | 0.14 / 0.27 / 1.08 | 0.13 / 0.17 / 0.27 |
| rigs 2× | 0.29 / 0.48 / 0.68 | 0.26 / 0.36 / 0.47 |
| rigs 4× | 0.58 / 1.00 / 1.42 | 0.53 / 0.65 / 0.96 |
| cells 1× | 0.07 / 0.30 / 1.35 | 0.05 / 0.12 / 0.35 |
| cells 2× | 0.09 / 0.20 / 0.81 | 0.06 / 0.11 / 0.60 |
| cells 4× | 0.15 / 0.41 / 1.36 | 0.13 / 0.32 / 1.03 |
| worlds 1× | 0.14 / 0.26 / 0.39 | 0.11 / 0.20 / 0.25 |
| worlds 2× | 0.34 / 0.77 / 1.99 | 0.24 / 0.45 / 0.76 |
| worlds 4× | 0.53 / 1.10 / 1.81 | 0.43 / 0.80 / 1.36 |

Four times as much costs 3.3 times the tick for the bodies, 4.1 for the rigs, 2.6 for the
cells and 3.9 for the worlds. A world opens in 1 to 4 ms, a country in 12 to 44.

**A frame on a page**: a tick, telling the frame, and both, 95th in a hundred; then, in
bold, the graphics processor, middle one, where the page may ask

| Load | Chrome | Firefox | Safari | Application |
| --- | --- | --- | --- | --- |
| bodies 1× | 0.93 · 0.67 · 1.50 · **2.38** | 1.66 · 1.14 · 2.88 | 1.34 · 1.12 · 2.44 | 1.34 · 1.20 · 2.50 |
| bodies 2× | 1.26 · 1.09 · 2.35 · **2.36** | 1.86 · 1.86 · 3.58 | 1.80 · 1.48 · 3.22 | 1.82 · 1.80 · 3.50 |
| bodies 4× | 1.79 · 1.78 · 3.42 · **2.66** | 2.62 · 2.76 · 5.02 | 2.20 · 1.90 · 4.60 | 2.26 · 1.94 · 4.14 |
| instances 1× | 0.01 · 0.51 · 0.51 · **4.71** | 0.02 · 1.02 · 1.02 | 0.02 · 0.84 · 0.84 | 0.02 · 0.86 · 0.86 |
| instances 2× | 0.01 · 0.49 · 0.50 · **6.75** | 0.02 · 1.04 · 1.06 | 0.01 · 0.76 · 0.76 | 0.02 · 1.10 · 1.12 |
| instances 4× | 0.01 · 0.51 · 0.52 · **8.73** | 0.02 · 0.92 · 0.94 | 0.01 · 0.86 · 0.86 | 0.01 · 1.06 · 1.06 |
| rigs 1× | 0.62 · 0.84 · 1.40 · **4.80** | 0.70 · 1.66 · 2.30 | 0.65 · 1.34 · 2.64 | 0.64 · 1.70 · 2.58 |
| rigs 2× | 1.08 · 1.46 · 2.71 · **5.89** | 1.04 · 1.70 · 2.50 | 1.13 · 1.84 · 4.08 | 1.18 · 2.08 · 4.32 |
| rigs 4× | 1.91 · 1.91 · 3.79 · **7.81** | 1.62 · 2.32 · 3.68 | 2.11 · 3.58 · 7.60 | 2.27 · 3.40 · 7.74 |
| cells 1× | 0.66 · 0.45 · 1.16 · **1.52** | 1.14 · 0.92 · 1.94 | 0.86 · 0.82 · 2.26 | 0.89 · 0.74 · 1.78 |
| cells 2× | 0.72 · 0.47 · 1.35 · **1.51** | 1.42 · 0.82 · 2.08 | 1.11 · 0.78 · 2.98 | 1.28 · 0.76 · 2.54 |
| cells 4× | 1.14 · 0.48 · 1.48 · **1.50** | 1.65 · 0.74 · 2.20 | 1.63 · 0.82 · 4.32 | 1.85 · 0.72 · 4.14 |
| worlds 1× | 0.92 · 0.90 · 1.90 · **1.98** | 1.66 · 1.48 · 3.38 | 1.14 · 1.00 · 2.24 | 1.40 · 1.30 · 2.74 |
| worlds 2× | 1.38 · 1.35 · 2.71 | 2.02 · 1.84 · 3.70 | 1.78 · 1.52 · 3.14 | 1.46 · 1.72 · 3.14 |
| worlds 4× | 1.80 · 2.15 · 3.81 | 2.42 · 1.94 · 3.82 | 2.00 · 2.30 · 4.50 | 2.82 · 3.04 · 5.84 |

**Opened, asked too much, put to sleep, and closed**

| | Chrome | Firefox | Safari | Application |
| --- | --- | --- | --- | --- |
| The browser's own first context | 231 | 3,315 | 641 | 400 |
| The engine after it, its first picture included | 690 | 454 | 751 | 1,132 |
| Every opening after that one | 94–279 | 98–235 | 84–253 | 128–393 |
| Overload: ticks in a frame at most, frames until calm | 5, 1 | 4, 1 | 5, 1 | 4, 1 |
| The first frame after a sleep: ticks, ms | 5, 2.0 | 5, 27.4 | 5, 6.3 | 5, 7.7 |
| A lost context: ticks that went by, ms until a picture | 37, 51 | 36, 41 | 38, 72 | 37, 99 |
| The world after all that: ticks, bits that differ | 901, 0 | 898, 0 | 912, 0 | 908, 0 |
| Ten cycles: WebGL objects, their bytes, worlds and WebAssembly memory that are left | 0 | 0 | 0 | 0 |
| All the processes of the browser at most, MB | 985 | 2,280 | 921 | 650 |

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
  | after | 0.40 / 0.81 | 0.80 / 1.79 | 1.68 / 2.62 | 1.52 / 2.20 |

  A crowd of 128 walkers costs half of what it did. In passing: a world restored from a
  checkpoint left two kilobytes in the memory of the backend, and a box that changes size a
  vector; both are given back (`web/test/backend-objects.test.mjs` counts them).
- **Four worlds in four threads** took 0.65 of the clock of one after the other, for a limit of 0.5, where
  two took 0.63: this Mac has three processors, and gave these threads about one and a half.
  Whether worlds wait for one another could not be told from that. Threads that only count now
  run before and after them, and the worlds are held to those; and both numbers to 0.8, for which
  a thread is still worth having.
- **The first opening of Firefox**, 5.2 s for a limit of 1.5: the browser itself takes 3.3 to 5.5 s
  for the first WebGL context that it gives, whatever the page, and the engine 0.5 s after it.
  The limit is on the engine; the other is told, and there is nothing to be done about it here.
- **The graphics processor at 1× and 2×**, 3.9 ms for the bodies where 3 were allowed, and
  2.3 at 2×: more work took less time. A frame has as many pixels whatever is in it, and
  a processor with little to do goes slower. The limit is now that of 4× at every scale,
  as it was fixed.
- **The instances** were cubes at 1×, and balls were added at 2×: the axis did not
  multiply one thing. They are now the same mix at every scale.
- **The first frame after a sleep** takes 23 ms in Firefox, before as after the ticks were
  made shorter: five ticks at once, on a machine that has just been woken. It was allowed a
  sixtieth of a second and is allowed two. A run of the same commit twice then had 31.3 ms and
  33.52, for a limit of 33.4: a tick takes there four times what it does while nothing sleeps, and
  one frame was all that was looked at. The limit stays, and the page is put to sleep three times.
- **A load that opened slowly after another one**, 1.0 s for a limit of 1.0 in the application:
  it waited for what the one before had left to draw. That is drawn and told now (`queued`)
  before a load is closed. What it shows: at 1920 × 1080 in `high` quality, 2,048 and 4,096
  instances are more than this processor draws in time. 0.2 and 0.8 s of drawing were left
  after five seconds, and from there on the view handed out thirty frames a second. It does
  not tell the time of its graphics processor, no limit holds that, and that load is **not
  qualified** there.
- **One round in which the machine did something else**: 19 ms for three frames of a load
  that had taken 7 in the run before. Hence the three rounds.

The 0.88 MB that a checkpoint of 30 bodies was said to weigh in an earlier version of this page
were an array of bytes written as text. It weighs 101 kB, 20 once its physics is compressed;
285 at 4×, and 63.

## Limits

- One chip that draws, in a virtual machine that shares it, and nobody else's page beside.
- What an engine that hides its graphics processor's time makes of a frame is not known.
- Five axes, one at a time: a game has all of them at once. The document budgets are those
  of a scene: 256 nodes, 4,096 instances, 32 assets.
- The application is one web view in one window. It has no installer, no signature and no
  updates, and stands for no store.
