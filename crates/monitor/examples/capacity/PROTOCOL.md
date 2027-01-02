# Held horizontal coupons, protocol v1

Freeze [these imposed stimuli](cases.json) on top of This-3D `6ac89e2` before any
engine or oracle evaluation. No random draws, substitutions or exclusions.
Zero-based rows 0–5 are donors. Rows 6–17 are blind targets. These synthetic
cellulose, ceramic and textile families vary the pore structure, viscosity,
exposure and initial wetting. They provide distinct test conditions for one
homogeneous incompressible horizontal model. Family names are descriptive,
without empirical calibration or separate constitutive laws.

Each call starts a fresh coupon. Keep all parameters fixed within a row
except the supplied volume. Use one backward Euler step of `porous::Patch`
via the optional monitor bridge. Round volumes to the nearest nL, halves
away from zero. Require a nonnegative debit equal to both reservoir loss
and patch gain in nL, nonnegative final supply and uptake within capacity.
A failed invariant must be reported, never dropped or counted as a zero.

| Probe | Supply in nL | Single observable |
|---|---:|---|
| 0–3 | 400, 800, 1 600, 3 200 | Entire supply transferred, 1 or 0 |
| 4 | 250 000 | Volume transferred in nL |
| 5 | `[200, 600, 1200, 2400, 4800][index % 5]` | Entire supply transferred, 1 or 0 |

An entire transfer means that the committed amount equals the imposed
supply and none remains at instrument resolution. The novel supply cycles
independently of outcomes. Probe 4 exceeds the entire pore volume on every
coupon. It measures the asymptote under excess supply for this time step.
It does not imply the front traversed the entire thickness.

The host can purchase probes 0–3 in any order at unit reading cost. The
five candidate classes count the cuts fully transferred, from zero to
four. Class j predicts success exactly at cuts with index below j. The
bounds for the asymptote are inclusive at the highest successful cut
(or zero), exclusive at the lowest failed cut (or open above). The
numeric audit and the novel binary have separate contexts and are withheld
until commitment. The true class alone need not settle the novel binary
inside its interval. The host must keep references and raw parameters out
of its selection policy. Never derive challenge observations from the
numeric audit.

For every requested supply L independently compute the nonnegative root
of V(V+B) = A² k S t / (1000 p μ), with B initially absorbed nL,
p fractional porosity, A void area in mm², k permeability in nm², S
suction in Pa, t elapsed ms and μ viscosity in µPa·s. Limit V by L and
the free pore volume A h − B, for thickness h in µm. Round once to nL,
then apply the requested observation. Keep the reference separate from
the measured value. Require exact agreement on all 108 individual
measurements in the producer check. Report every disagreement with
its index and probe, without revising this split. This checks the
discrete step only. It cannot establish physical validity or the
accuracy of the continuous-time approximation.
