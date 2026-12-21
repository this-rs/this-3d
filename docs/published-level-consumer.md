# A published level in an installed consumer

`scripts/fixtures/consumers/published-level-consumer.mts` takes one level
from source to checkpoint through public entry points only, from a package
installed out of the tarball into an empty directory and compiled with strict
TypeScript. It is run by `node scripts/check-consumers.mjs`, next to the
other standalone consumers.

It is the installed-consumer half of the cross-cutting milestone: an
assembly, a typed resource, commands, bodies, a checkpoint, restore and
replay, and two controlled faults. It runs on Node only.

## What the script does

**Source.** A composition library with one prefab (`crate@1`, a parameter, a
body reserved for the host, a module named by reference) is instantiated
twice into a world document that also has a floor, an actor and two GLB
assets embedding the same PNG. The document is cooked with the
shared-texture level-pack format. The publication is two pieces of plain
data: the pack text and a command script (one actor intent per tick, two
births, one push).

**Consumer.** Everything after that receives the pack text and the script,
nothing else:

| Step | Checked |
| --- | --- |
| Load | the level's texture table names one PNG used by both assets; the catalog holds the two approved GLBs |
| Before any command | a ray meets the floor where a crate will be: reserved bodies are not in the world |
| Path query | a route for the actor's capsule is found and re-validated |
| Play twice | 60 receipts, identical run to run, same final checkpoint |
| Cold replay | a new world fed the journal rows gives back each row and the same checkpoint |
| Restore | a world rebuilt from the tick-30 checkpoint finishes the script on the same receipts and checkpoint |
| Fault 1 | one force changed at tick 37, or removed: the first differing receipt is tick 37 |
| Fault 2 | a batch whose last command names an unknown body: the step throws; tick, journal and checkpoint are unchanged, and the next scripted step still gives the published receipt |
| Another texture | a different pack and resource identity, the same receipts |
| Module port | the logic the prefab names is supplied by the host, pushes once, and its push is in the journal |
| Input host | a command for the current tick is accepted, one too far ahead is refused |
| Level pack reader and GLB import | the reader a browser runs is the same function as Node's; a quad declared in centimetres and Z up is converted, gets another hash, and is refused a second time |
| UI anchors | a world point lands in the middle of the drawing area, focus and activation follow an input sample and a tap, an undersized target is refused |
| Session | over encoded bytes: greeting welcomed, command accepted, a command of another run refused, another wire version refused; a recorded fault trace replays the same fates and throws past its end |

The script also imports, with their types, the other entry points delivered
with these features (`pose-blend`, `pose-graph`, `pose-three`, `prediction`, `cell-residency`,
`thin-film`, `scene-primitives`, `entities`, `asset-revisions` types), so their
declarations are compiled by a consumer with `--strict
--noUncheckedIndexedAccess --skipLibCheck false`.

## Reproduce

```sh
node scripts/check-consumers.mjs
```

needs network access to the npm registry (TypeScript and the engine's
dependencies) and, for its last part, a Rust toolchain.

## Verified

Run by hand from a tarball installed in an empty directory: strict
compilation clean, script passes. Six defects injected in the engine each
make it fail, at the step one would expect: a journal that omits the
wrenches or the births it applied (cold replay), a restore or a checkpoint
that forgets which reserved bodies were born (restore at tick 30), a pack
loader that drops the level's texture table, and a pack that keeps one copy
of the texture per asset.

## Limits

- **Node only.** No browser, no native Rust runner: the features exercised
  here (compositions, host births, modules, shared-texture pack) exist on
  the web side only, so this is not a cross-backend qualification.
- One small level, 60 ticks, one actor, two dynamic bodies. Not a load test:
  no 1×/2×/4×, no memory or time measurement, no named device.
- The assets are loaded and their bytes verified, but nothing is rendered.
- The command script is replayed on the same build. Compatibility of a
  journal or a checkpoint across builds is not tested here.
- The faults are a changed or removed force and a refused batch. A component
  moved at a given tick, in the sense of a visual or collider edit, is not
  covered.
