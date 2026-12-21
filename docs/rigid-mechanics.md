# Rigid mechanics: what the World does, against closed forms

Rigid bodies are Rapier's. This page says what the World gets from it at its
fixed 60 Hz tick, measured against laws worked out by hand, and names what
does not match. A remainder that is not explained is reported as such; it is
not called dissipation.

Hinges, stops, motors and braking with a work budget have their own page:
[world-hinge-motor.md](world-hinge-motor.md). Springs:
[world-point-spring.md](world-point-spring.md).

## The integrator, and where it is valid

Each tick is integrated in **four sub-steps**, velocity before position.
Under a constant acceleration `a`, after `n` ticks of `dt`, a body has moved

    a · h² · N(N + 1) / 2     with h = dt / 4 and N = 4n

which is the continuous `a·t²/2` plus `a·t·dt/8`. After one second of free
fall at 60 Hz that is 2.04 cm further than `g·t²/2`. The World follows this
law to rounding (20 µm after one second); it is first order in the step and
halves when the step does.

Valid for: free flight, forces applied by the host, a body sliding without
friction. Not a law for: friction, stacks, restitution at grazing angles,
anything with a contact that changes during a tick.

## Measured

`cd web && node --test test/world-rigid-battery.test.mjs` (6 tests).

**Slope**, 20°, a 30 cm block of 13.5 kg, ramp and block with the same
friction:

| Friction | Law | Measured after 1 s | Remainder |
| --- | --- | --- | --- |
| 0.6 (holds: tan 20° = 0.364) | no motion | 0.15 mm of creep while it settles, none after | — |
| 0 | `g sin θ`, stepped: 1.684599 m | 1.684598 m | 0.5 µm |
| 0.2 | `g (sin θ − μ cos θ)`, stepped: 0.75892 m | 0.76261 m | **+3.7 mm (0.5 %), unexplained** |

The block sinks 60 to 90 µm into the ramp. Height lost, motion gained and
Coulomb work over the distance slid leave 0.2 % (with friction) and 0.4 %
(without) of the potential energy unaccounted for.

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
with the step. With friction the remainder shrinks faster than that and is
not that term. **The depth of a stack does not go away with the step**: it is
the solver's allowed overlap under load, not a discretisation error.

Six controlled defects are replayed by CI
(`node scripts/check-controlled-defects.mjs --issue 175`): friction not
given to the collider, restitution not given, a fast body not swept, gravity
reversed, a host force halved, a host torque reversed.

Cost on the machine that ran this (an unnamed 2-core virtual machine, an
observation and not a claim): 0.06 to 0.18 ms per tick for these scenes.

## Limits

- **Unknown terms, named**: +0.5 % of slide under friction, 0.2 to 0.4 % of
  energy on a slope, 2.5 mm of overlap in a stack of six. None is derived.
- Every world has its own ground plane at y = 0, with friction 0.95. A scene
  built across it is resting on it: these scenes stand above it on purpose.
- Rolling, spinning friction, rolling resistance, stacks under impact,
  restitution between two moving bodies and at an angle are not measured.
- Web/Node only. The native Rust runner was not measured against these laws.
- No vehicle port: wheel and ground contact are not qualified.
