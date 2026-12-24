# One scene, everywhere

One document about nothing goes from end to end through every backend at once: read,
run, refused a batch, drawn, replayed, put under load, and given back what it lost.
[The capabilities](capabilities.md) are held up one at a time; this page is about whether
they hold up together. It compares this engine with nothing else, and stands for no game.

`web/examples/one-scene`:

| In it | What for |
| --- | --- |
| a floor in two parts, a wall, a rock (a convex hull and the same mesh), a box, a ball, a capsule, a cylinder | each shape, seen and touched |
| a post with three arrows, a rod and a ball each, the ball hung from the rod and the rod from the post | parts under parts, and which way X, Y and Z go |
| a head by the name of an [asset](mesh-authoring.md): 10 kB that the host approves by their digest | a typed resource; three balls touch for it |
| a board that hangs from a hook on the wall, let go at 40 degrees | a joint: a hinge |
| somebody who walks to the wall | an actor and its commands |
| tick 40: two are born and one leaves | a batch, taken whole |
| tick 100: one is born, and one that is there already | a batch, refused whole |
| ticks 120 to 139: a push that tips the drum over | what a journal has to remember |

```sh
cd web && node --test test/one-scene.test.mjs                  # Node
cargo test -p this-3d-native-world --test one_scene            # Rust
cargo build -p this-3d-native-world --example one-scene
THIS_3D_NATIVE_HOST=$PWD/../target/debug/examples/one-scene \
  node scripts/one-scene-browser.mjs blink gecko webkit        # all of them against one another
```

## What is the same, and to what

| | Node | Rust, native | Chrome, Firefox, WebKit |
| --- | --- | --- | --- |
| **Numbers**: where everything is at each of 240 ticks, who was born, who left, what three rays meet | the reference | the same bits | the same bits |
| **First divergence** | – | none in 240 ticks | none in 240 ticks |
| **Against paper**, the same for all | 2 µm for what falls, goes or is pushed; 2 mm for what lies on something | | |
| **Pictures** at ticks 12, 90 and 240, 48 × 36 | – | the reference, by the tracer | within a byte of it, by each way that a page has: worst 0.7 of 255 inside a surface, and none beyond the bounds of [the same picture](same-picture.md) where two meet. [Leptos](../crates/leptos/README.md) draws them from Rust: the tracer in WebAssembly, its shader, and Three |
| **The refused batch** | the tick, the journal and the checkpoint are what they were, to the byte | the frames are those of a run that never asked | as Node |
| **Replay** | from the journal (`exportWorldJournal`, `replayWorldJournal`), and from a checkpoint written as text | from the journal that Node wrote | from a checkpoint written as text |

On x64 under Linux (Node 22, Chrome 158, Firefox 162 and WebKitGTK, a software rasteriser)
and on an Apple M1 under macOS (Node 24, Chrome 159, Firefox 162 and Safari 27.2, its graphics
processor): the numbers are the same bits on both.

*To the bit* is measured here and is no promise: the backends share a solver, and
not its version. [native-world-conformance.md](native-world-conformance.md) says how far that
was tried; another scene may part one day, and `firstDivergence` says where. It is not
blind: a push of 300.3 N·m for one of 300 parts the runs at the tick that it is given,
on the body that it is given to.

**On paper** (`by-hand.mjs`): the post is turned by the angle whose cosine is 3/5 and whose
sine is -4/5, so that its arrows end at decimal numbers, and each has to be seen in its
own colour in the pixel where the camera has it; a ball at 12 m/s goes 20 cm a tick, falls
by quarters of a tick, and stops its radius short of the wall; what lies on the floor is
as high as its size says; the board swings as the pendulum that it is, back after 59 ticks,
and its edge stays on the hook to half a millimetre; the walker stands a centimetre short
of the wall; the rays meet a corner, a slope and a wall at distances that anyone can work
out.

## Under load, and once everything was lost

The pages run it a second time, by the frames of the browser:

- each frame is asked 60 ms more than it has, and two worlds of a hundred bodies tick
  beside it: 48 frames for 240 ticks, five in each, the most that the clock gives;
- at tick 90 the WebGL context is lost, the world goes on for six ticks, and it is given back;
- at tick 130 the view, the asset and the world are dropped. Without the bytes that were
  approved the scene is not opened again. With them it is, from a checkpoint written as text.

The numbers are the same bits, and the pictures of ticks 90 and 240 the same bytes, on a
software rasteriser and on the M1. Two steps of 255 are allowed on a graphics processor,
which does not always draw one picture twice the same. In Rust eight threads run it at once, and a renderer that lost
its assets draws the same picture once it has them again.

## A native host

`crates/native-world/examples/one-scene.rs`, 130 lines, is a program that has neither a
page nor a script. `run_admitted` reads a document whose scene says more than where its
bodies are: whoever draws the scene is asked first whether it can (`Renderer::admit`), and the
physics takes the roots of what it lets through. `refusals: "told"` makes a run say what it
refused, and go on; otherwise it ends there, as before.

## Limits

- Thirteen bodies, one joint, one actor, four seconds. [Load budgets](load-budget.md) have more of each.
- An asset that moves by itself, has pictures or has joints is drawn by Three alone.
- The document says where the feet of an actor are, and the world where its middle is.
- The native runner has neither checkpoints nor a journal: it is given one, and writes none.
