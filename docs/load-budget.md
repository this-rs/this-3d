# Headless load budget: corpus, measurement and gate

`web/examples/load-budget` is a consumer-side harness for one profile only:
the **headless** world in Node. It gives a reproducible 1×/2×/4× corpus, a
measurement that separates start-up, first tick and steady state, a release
ledger, and a gate that compares a report with a budget written beforehand.
It is not an engine API and it qualifies no hardware by itself.

```sh
cd web && npm ci --ignore-scripts
node --expose-gc examples/load-budget/run.mjs            # report only: every gate is "unqualified"
node --expose-gc examples/load-budget/run.mjs budget.json # exit code 1 if a limit is exceeded
```

`budget.json` is either one budget or `{"1": {...}, "2": {...}, "4": {...}}`:

```json
{"profile": "Node 22.x, <CPU model>, <cores>, <RAM>, idle machine", "fixedAt": "2026-12-21",
 "startMs": 200, "p95Ms": 4, "p99Ms": 8, "maxMs": 20, "liveWorlds": 0, "heapGrowthPerCycle": 100000}
```

## Rules of the gate

- A limit that is exceeded gives `fail`, whoever wrote the budget.
- `pass` needs a named hardware profile, the date the thresholds were fixed,
  at least one limit, and a measurement for every limit. Anything less is
  `unqualified`: the numbers are printed, nothing is claimed.
- Heap growth is measured only when the host can force a collection
  (`--expose-gc`); otherwise it is reported as not measured.
- A world counts as released only once it refuses further use after
  `dispose()`.
- Durations come from a clock the caller supplies, so the gate is tested
  with deterministic time and measuring never changes a receipt.

## Corpus

| Scale | Bodies | Dynamic | Sensors | Actors |
| --- | --- | --- | --- | --- |
| 1× | 30 | 24 | 2 | 2 |
| 2× | 60 | 48 | 4 | 4 |
| 4× | 120 | 96 | 8 | 8 |

Fixed 4 m floor slabs, crates and balls dropped from seeded positions,
spherical sensor zones and actors walking circles. 4× is the largest scale
that fits the 256-node and 256-body document budgets with this layout.

## Verified

`cd web && node --test test/load-budget.test.mjs` (5 tests):

- with a scripted clock, a steady run gives p50 = p95 = p99 = max = 1 ms and
  passes; a 20 ms cost on every 12th tick moves p95 and p99 to 20 ms, lists
  17 spikes from tick 24 and fails; one 40 ms hiccup leaves p95 and p99 at
  1 ms and fails only the `maxMs` limit;
- the slowed run ends on the same tick with the same checkpoint size, and a
  measured world's journal equals an unmeasured world's;
- a factory in which every third world ignores `dispose` leaves 2 live worlds
  and fails; 50 kB retained per cycle fails; no forced collection means
  `unqualified`;
- unnamed, vague or undated budgets never qualify but still fail when
  exceeded.

Seven injected defects in the harness (overruns accepted, unnamed profile
qualified, releases counted without checking, warm-up mixed into samples,
mean used as a quantile, unmeasured limits accepted, heap growth ignored)
each make the test fail.

## One recorded run, not a qualification

Node 22.23, shared 2-core Xeon 2.3 GHz VM under other load, 600 steady
ticks after 60 of warm-up, `--expose-gc`. No threshold was fixed before this
run and the machine is not a named profile, so every gate printed
`unqualified`.

| Scale | Start | First tick | p50 | p95 | p99 | Max | Spikes | Live worlds | Heap per cycle | Checkpoint |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1× | 132 ms | 8.0 ms | 0.24 ms | 2.7 ms | 8.6 ms | 9.8 ms | 52 | 0 | 25 kB | 0.88 MB |
| 2× | 24 ms | 3.6 ms | 0.69 ms | 1.9 ms | 5.1 ms | 13.4 ms | 20 | 0 | 16 kB | 1.66 MB |
| 4× | 26 ms | 9.6 ms | 1.61 ms | 3.1 ms | 3.7 ms | 5.2 ms | 0 | 0 | 27 kB | 2.64 MB |

Two things in it deserve a look before any threshold is chosen: the 1× run
has 52 ticks above four times its median, with a p99 36 times its p50, and a
checkpoint of 30 bodies serialises to 0.88 MB of JSON. Neither was
investigated here. The first start includes loading the physics backend.

## Not covered

Desktop, Web and mobile profiles, GPU time, submission cost, rigs, terrain
cells, concurrent worlds, overload recovery, sleep/resume, context loss and
anything measured on named hardware.
