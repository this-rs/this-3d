# Off-grid moving-sphere source witness

`cargo test --locked --test fluid3d_moving_sphere_oracle -- --nocapture`
uses only the public Rust `this_3d::fluid3d` entry points. It tests the
binary MAC-face penalty, not a continuum sphere-drag law.

A 10×12×14 triply periodic grid at spacing 0.125 m and sphere radius
0.269 m start from uniform fluid velocity. The oracle enumerates
**every unique face** of each staggered lattice, rather than clipping
to the production search box. Mask membership uses an independent
squared-distance calculation. With relaxation time equal to the step,
each active predictor becomes the mean of the input velocity and rigid
surface-target velocity. Each opposite impulse is the face control
volume mass times the resulting velocity difference; the oracle
computes its torque by the vector cross product about the old centre.
A final standalone public projection supplies the field comparison.
It is not an independent pressure-solver test.

The five placements include a translation by 1/8 cell, mixed offsets
of 1/4 and −1/8 cell, and positive 1/16-cell clearance on a low and a
high side of the rectangular box. Sampled face counts vary across
phases (39–44 per component). All six prescribed source components and
the dynamic body's actual linear/angular recoil agree with the
exhaustive oracle. The maximum projected field difference is below
3×10⁻¹⁷ m/s in the reference run. Only unique faces are used to verify
the equal-and-opposite **total linear** fluid momentum change. The
torque claim concerns the local penalty source; post-projection
global angular momentum in a periodic box is cut-dependent.

An exactly translated copy at (1,−1,2) cells preserves the reaction
and produces the same field up to periodic indexing and roundoff.
Changing phase by a fraction of a cell need not preserve force or
torque on this binary raster. Off-grid translation can generate
a small torque, and rotation a linear reaction: the test verifies the
transpose relation of their discrete cross response, not continuum
isotropy. A throwaway mutant snapping the old centre to the nearest
cell fails both the impulse comparison and the cross-channel witness.

Existing symmetric tangency/overlap and atomic late-rejection tests
remain the boundary contract. This test does not qualify support
for seam-crossing bodies, smooth geometry, resolution convergence,
light-body integration, added mass, rotational drag in unbounded
flow, or real-world dynamic trajectory accuracy.
