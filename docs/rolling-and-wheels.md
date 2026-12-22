# Rolling, bouncing, and a wheel on the ground

What the World does with things that turn, against closed forms, at its fixed
60 Hz tick: `cd web && node --test test/rolling-bounce.test.mjs
test/wheel-contact.test.mjs`. This is what a vehicle would have to rest on; the
engine has none.

## Rolling

A ball let go on a slope rolls at `5/7·g sin θ` when friction can turn it
(`μ ≥ 2/7·tan θ`), and slips at `g (sin θ − μ cos θ)`, turning at
`5μg cos θ/2r`, when it cannot.

| Slope, friction | | After 1 s | Law |
| --- | --- | --- | --- |
| 10°, 0.6 | rolls | 0.6109 m | 0.6109 m |
| 20°, 0.6 | rolls | 1.2029 m | 1.2033 m |
| 30°, 0.6 | rolls | 1.7578 m | 1.7591 m |
| 20°, 0.05 | slips | 1.4537 m | 1.4532 m |
| 40°, 0.15 | slips | 2.6028 m | 2.6000 m |

On the level a ball should roll for ever. It does, within limits that come
from what is frozen during a tick:

- **It sinks as it turns.** The point of contact is fixed to the ball for the
  four sub-steps of a tick and lifts with it, by `r(1 − cos ¾ωdt)`: a ball of
  15 cm sinks 0.5 mm at 1 m/s and 2.1 mm at 2 m/s, on that law, and 4 to 8 mm
  above.
- **It loses little**: 0.2 % of its speed in two seconds at 2 m/s, 0.7 % at
  6 m/s.
- **No body turns more than π/4 in a tick**, 47 rad/s. A wheel of radius `r`
  cannot roll faster than `47·r` metres per second: 7 m/s for 15 cm, 14 m/s for
  30 cm. Set faster, it is braked down to that.

## Bouncing

Thrown at a fixed plate, a ball leaves it with exactly `e` times the speed it
came with, at any angle and any friction (2·10⁻⁵ m/s, 36 cases). Along the
plate, without friction, nothing changes. **With friction it lacks part of
Coulomb's law**: friction acts while the ball is stopped, not while it is sent
back. At 45° and `e = 1` it gives half of `μ(1+e)v`; at grazing angles a fifth.
It never gives more. The spin it leaves is that impulse times an arm which is
the one the tick started with: too long by what was left to fall.

Two balls that meet head on exchange their speeds by the law of their masses
to 10⁻⁶. Off centre, momentum holds to 10⁻⁶ and energy never grows, but the
direction of the shock is the one seen when the contact was foreseen, a tick or
two centimetres before they touch: up to 6.4 % of the closing speed off for
balls of 10 cm.

## A wheel

A ball and a **tyre** — a capsule lying along the axle — of 30 cm, on ground of
friction 0.8, kept upright by their axle:

| | Law | Measured |
| --- | --- | --- |
| Torque that passes | `T·m·R/(mR² + I)`, at most `μ·m·g` | speed within 2 % |
| Above it | the wheel spins, the ground gives `μ·m·g` | within 2 % |
| Locked | stops in `v²/2μg` | 0.9 % short at 3 m/s, 0.1 % at 15 |
| Pushed any way when locked | holds to `μ·m·g`, the same in every direction | to 1 mm/s |
| Side force while rolling | holds to `μ·m·g` | holds, and **creeps** at half a tick of the push: 3 to 6 cm/s |
| Drive and side force together | one circle: `√(d² + s²) < 1` | on the right side of it, eight times of eight |
| Kerb of 3 and 10 cm | climbed when `F(R−h) > mg√(2Rh−h²)` | held at 95 % of it, climbed at 105 % |

What does **not** hold, and rules a vehicle built on rolling bodies out unless
it is taken into account:

- **Joints between slabs.** Twelve slabs flush with one another cost a wheel at
  3 m/s a fifth of its speed in three seconds: it has sunk a millimetre or two
  and meets the side of the next one. One slab, or a mesh, costs nothing.
- **Speed**: `47·R` m/s, as above.
- **A tyre at a crawl** is pulled along by a line of contact kept from tick to
  tick: set at 0.1 m/s it goes at 0.19. From 0.5 m/s it is right, and a ball is
  right at any speed.
- **A cylinder on its side is not a wheel.** On a large ground it slows down,
  stops, or turns back: set at 1 m/s it is at −0.13 after two seconds.

So: a ball or a tyre, on one continuous ground, under `47·R` m/s. Anything
faster, or over a ground of many bodies, needs a wheel that is not a rolling
body — a ray to the ground and a force — which is not written.

## Limits

Balls, a capsule and a cylinder; one wheel at a time, without a suspension.
Rolling resistance and the friction of a body that spins on the spot are not
measured. The [native runner](rigid-mechanics.md#the-native-runner) runs the
rolling and bouncing scenes, not the wheel.
