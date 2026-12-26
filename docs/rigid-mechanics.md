# Rigid mechanics: what the World does, against closed forms

Rigid bodies are Rapier's. This page says what the World gets from it at its
fixed 60 Hz tick, measured against laws worked out by hand, and where what
does not match comes from. Rolling, bouncing and wheels have their own page:
[rolling-and-wheels.md](rolling-and-wheels.md).

Hinges, stops, motors and braking with a work budget have their own page:
[world-hinge-motor.md](world-hinge-motor.md). Springs:
[world-point-spring.md](world-point-spring.md).

## Precision and damping

Set `document.simulation.solver = 'precision'` before creating a World.
Omitting the field keeps the standard profile. Both profiles run paths,
actors, host commands and receipts once per 60 Hz tick. The Rust and Web
adapters use the same rigid solver settings.

| Rapier parameter | standard | precision |
| --- | ---: | ---: |
| Substeps per tick | 4 | 12 |
| Internal PGS iterations | 1 | 2 |
| Dynamic contact natural frequency (Hz) | 30 | 120 |
| Static contact natural frequency (Hz) | 60 | 60 |

Measurements from `node web/scripts/rigid-precision.mjs` on an AMD EPYC
9V45 with Node 24.22.3 and the Web physics backend are below. Flight and
sliding errors use continuous motion from rest as the reference. The stack
has ten 50 cm cubes. Settlement and lateral drift refer to the top cube.

| Measurement | standard | precision |
| --- | ---: | ---: |
| Free fall error after 1 s | 20.45 mm | 6.83 mm |
| Slide error after 1 s (20°, μ = 0.2) | 6.84 mm | 1.71 mm |
| Settlement after 10 s | 23.90 mm | 2.23 mm |
| Lateral drift after 10 s | 9.58 mm | 0.17 mm |
| 96 awake cubes, median ms/tick | 0.239 | 0.564 |
| 96 awake cubes, p95 ms/tick | 0.350 | 0.764 |

Timings cover simulation alone on sixteen stacks of six cubes. Each
sample averages 30 steps. The script alternates the order, warms up for
eight blocks per profile and measures 32 more. Costs depend on hardware,
contact count and scene. More substeps can make rounding worse for slow
motion far from the origin. At 1 cm/s and x = 500 m a precision substep
can round a displacement to zero in f32. Use a [nearby origin](world-origin.md)
to keep that motion, e.g. `world.step([], {origin: [500, 0, 0]})`.

On a dynamic body, `spin` sets initial angular velocity about world axes
in rad/s (each component from −1000 to 1000). `linearDamping` and
`angularDamping` are separate rates in s⁻¹ from 0 to 1000. All default
to zero. In free motion each rate scales its velocity by
`1 / (1 + rate / 60)` per tick. This simple damping law does not model
aerodynamic drag. Rapier also limits large rotations within a step.

Use the [inspector](world-tools.md#rigid-energy) to follow changes in
mechanical energy. Checkpoints bind to the document and producer. Restore
with the same profile and use [explicit migration](checkpoint-producer.md)
for trusted state from an earlier build.

## Off-centre collision

`cd web && node --test test/rigid-energy.test.mjs` includes two spheres
of 4 and 12 kg at 3 and −2 m/s, with no gravity. At impact their centres
are 0.16 m apart horizontally and 0.12 m vertically. The normal speed is
4 m/s, the tangential speed 3 m/s, the reduced mass 3 kg. With zero
friction and restitution `e`, the expected loss is `24 (1 − e²)` J.
In both profiles the energy error was below 0.0002 J at `e = 0, 0.5, 1`.
Linear momentum drift stayed below 0.000002 kg·m/s over 60 ticks.

Angular momentum exposes a limitation. Without bounce, including a run
with friction 0.5 that transferred 2.76 J into spin, drift stayed below
0.00006 kg·m²/s. With a frictionless elastic bounce it reached
0.60012 kg·m²/s. Rapier applies the restitution impulse at the end of the
step. Here the tangential displacement during one tick is 0.05 m and the
additional normal impulse is `12e` N·s. This accounts for a discrepancy of
`0.6e` kg·m²/s. Extra internal solver passes leave the outer tick unchanged.
The [inspector](world-tools.md#rigid-energy) reports the drift directly.

## The integrator, and where it is valid

In the standard profile each tick has **four sub-steps**, velocity before position.
Under a constant acceleration `a`, after `n` ticks of `dt`, a body has moved

    a · h² · N(N + 1) / 2     with h = dt / 4 and N = 4n

which is the continuous `a·t²/2` plus `a·t·dt/8`. After one second of free
fall at 60 Hz that is 2.04 cm further than `g·t²/2`. The World follows this
law to rounding (20 µm after one second); it is first order in the step and
halves when the step does.

Valid for: free flight, forces applied by the host, a body sliding without
friction. Not a law for: friction, stacks, restitution at grazing angles,
anything with a contact that changes during a tick.

## Measured with the standard profile

`cd web && node --test test/world-rigid-battery.test.mjs` (6 tests).

**Slope**, 20°, a 30 cm block of 13.5 kg, ramp and block with the same
friction:

| Friction | Law | Measured after 1 s | Remainder |
| --- | --- | --- | --- |
| 0.6 (holds: tan 20° = 0.364) | no motion | 0.15 mm of creep while it settles, none after | — |
| 0 | `g sin θ`, stepped: 1.684599 m | 1.684598 m | 0.5 µm |
| 0.2 | `g (sin θ − μ cos θ)`, stepped: 0.75892 m | 0.76261 m | +3.7 mm (0.5 %): [the first sub-step](#what-a-start-lacks) |

The block sinks 60 to 90 µm into the ramp. Height lost, motion gained and
Coulomb work over the distance slid leave 0.2 % (with friction) and 0.4 %
(without) of the potential energy missing. That is the integrator's: a body
that has moved `a·h²·N(N+1)/2` at the speed `a·h·N` lacks one part in `N` of
its energy, `(1 − μ/tan θ)/N` with friction, `N` being 240 sub-steps in a
second. Measured 0.415 % and 0.209 % for 0.417 % and 0.188 %.

**Stack** of six 50 cm cubes of 50 kg on a fixed slab, ten seconds:
sideways drift 0.64 mm, deepest interface 2.5 mm, the top 8.1 mm lower than
built, every cube at rest, and the same numbers at five and at ten seconds.

**Fast body**: a ball shot at a wall 2 cm thick, in zero gravity.

| Speed | Wall thicknesses per tick | Restitution | Furthest centre (face at 2.940) | Leaves at |
| --- | --- | --- | --- | --- |
| 20 m/s | 16.7 | 0.5 | 2.940000 | −10.00 m/s |
| 80 m/s | 66.7 | 0.5 | 2.940000 | −40.00 m/s |
| 80 m/s (1 cm ball) | 66.7 | 1 | 2.980000 | −80.00 m/s |
| 200 m/s | 166.7 | 0.25 | 2.940000 | −50.00 m/s |
| 80 m/s | 66.7 | 0 | 2.940000 | 0 |

The same shot at a wall in a collision group the ball ignores ends more than
ten metres behind it: the measure sees tunnelling when there is some. What
holds the wall is the sweep ahead of a body that has become fast (soft CCD
prediction); with that removed the ball sinks 5.6 mm into the wall at
20 m/s even though Rapier's own CCD flag is still set.

**Forces from the host**: a constant force and torque for thirty ticks give
`F·n·dt/m` and `τ·n·dt/I` to 10⁻⁶; the body then coasts; the opposite wrench
brings it back to rest.

**Diagnostics**: reading poses, kinematics, references, rays and overlaps
every tick changes neither the journal nor the checkpoint, and a world
restored from the middle steps to the same end (slope, stack and shot).

**Refinement** (the physics layer at 60, 120 and 240 Hz):

| Step | Free fall, beyond `g t²/2` | Smooth slope, beyond the law | Slope with friction, beyond the law | Deepest interface of the stack |
| --- | --- | --- | --- | --- |
| 1/60 s | 20.45 mm | 6.99 mm | 6.84 mm | 2.51 mm |
| 1/120 s | 10.23 mm | 3.50 mm | 3.19 mm | 2.42 mm |
| 1/240 s | 5.10 mm | 1.75 mm | 1.47 mm | 2.36 mm |

Free fall and the smooth slope are the integrator's `a·t·dt/8` and halve
with the step. With friction the surplus of the first sub-step comes on top,
and it halves too. The depth of a stack does not depend on the step at all:
it is a spring under a load.

## A contact is a spring

`cd web && node --test test/rigid-remainders.test.mjs`. The solver lets a
contact give way like a spring of a set frequency `f`: under a load `F` it is

    F / (m · (2πf)²)     deep,

`m` being the mass that answers at the contact points: the cube's own on a
fixed body, half of it between two cubes. Between moving bodies `f` is 30 Hz,
against a fixed one 60 Hz. In a pile, with `k` cubes above an interface:

| Interface | Law | |
| --- | --- | --- |
| on the slab, the whole pile above | `N·g/(2π·60)²` | 0.069 mm a cube |
| between two cubes | `2k·g/(2π·30)²` | 0.55 mm a cube |

Neither the mass, nor the size, nor the step is in it. Kept awake, every
interface of piles of 1 to 10 cubes is on the law to 2.3 %, and the deepest of
six to 0.1 % (2.758 mm for 2.761); so it is with ten times the mass, twice the
size, twice the weight, half and twice the frequency, a quarter of the step.
Left alone, a pile falls asleep a little before it gets there and stays there,
up to 14 % short: 2.51 mm instead of 2.76.

A pile therefore sinks in proportion to its height squared: 8 mm for six
cubes, 25 mm for ten. It is a property of the solver's setting, not an error
that a smaller step removes.

## What a start lacks

All of the surplus of a slide is taken in its **first tick**. In the first of
its four sub-steps the block has not yet its weight on its foot, and friction
only has to stop the foot, not the body. That takes `g sin θ/κ`, where
`κ = 1 + m·height²/I` says how much easier a foot is to stop than a body; the
law owes `μ g cos θ`. What is lacking stays for ever as speed:

    (μ cos θ − sin θ/κ) · g · dt/4,   nothing if negative

A solver that repeats its sweeps lacks exactly that, over 27 cases: cube, long
box and slab, 10, 20 and 30°, friction at a fifth, a half and four fifths of
what would hold. The World's, with one sweep per sub-step, lacks more, and
**never as much as one whole sub-step of friction**, `μ g cos θ·dt/4`: 0.1 to
9.5 mm/s in these cases. After that tick the acceleration is the law's to
6 parts in 100 000 of the pull of the slope. Four times as many sub-steps
leave a quarter of it, ten times the mass changes nothing, and a block that
already slides lacks nothing.

## Sleep

A body slower than 0.1 m/s for half a second is put to sleep, whatever is
pulling at it. On a slope barely steeper than its friction, below 0.2 m/s² of
acceleration, a block never leaves; a ball that drifts at 8 cm/s in zero
gravity stops dead. `canSleep: false` on a dynamic body keeps it awake: the
same block then goes, however slowly.

## The native runner

`THIS_3D_NATIVE_RUNNER=… node --test test/native-rigid-battery.test.mjs`: the
same documents — slopes, stack, shot, free fall, forces, rolling and slipping
balls, bounces, two balls — in the Rust runner, against the same laws and
against the World at every tick. Announced before it ran: 0.1 mm at most.
Measured: **20 µm for a ball that has rolled 1.2 m, 13 µm for a block that has
slid 0.76 m, under 2 µm for all the others**, after 20 to 600 ticks. The runner
takes for this the forces a host applies (`wrenches`), `canSleep`, and fixed
boxes over 3 m, which it builds as the World does.

Six controlled defects are replayed by CI
(`node scripts/check-controlled-defects.mjs --issue 175`): friction not
given to the collider, restitution not given, a fast body not swept, gravity
reversed, a host force halved, a host torque reversed. Nine more with
`--issue 321`: softer springs, friction and restitution one part in a hundred
short, a body put to sleep though told not to, a ball that is slowed as it
turns, the friction of a pair multiplied, and three in the native runner.

Cost on the machine that ran this (an unnamed 2-core virtual machine, an
observation and not a claim): 0.06 to 0.18 ms per tick for these scenes.

## Limits

- A pile sinks by the laws above, and stops a little short of them when it
  falls asleep.
- Every world has its own ground plane at y = 0, with friction 0.95. A scene
  built across it is resting on it: these scenes stand above it on purpose.
- Spinning friction, rolling resistance and stacks under impact are not
  measured.
- The laws of a pile and of a start are worked out for boxes on a flat ground.
