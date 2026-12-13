# Checkerboard pressure reduction witness

Run `cargo test --locked --release --test fluid3d_schur_reference -- --nocapture`.
This is a sparse **test-only** Schur–complement reference on a unit 8³
Cartesian MAC grid, not a new pressure path. It distinguishes periodic wraps,
impermeable homogeneous Neumann walls, and a prescribed zero-pressure gas
cell across a full liquid/gas face. It does not implement cut-cell or moving
interface geometry. Odd periodic wrap joins same-parity cells and is refused.

Write the positive pressure Laplacian as blocks `D_red, B, Bᵀ, D_black`.
For this face stencil there are no same-colour edges, so both colour blocks
are diagonal. The reduced matrix is `S = D_red − B D_black⁻¹ Bᵀ`; the
right-hand side is modified with the same elimination, and black pressures
are reconstructed from the eliminated equations after the sparse solve.
A connected fully wet basin pins one red pressure to select its constant
gauge. Liquid connected to zero-pressure gas is already anchored in the
chosen masked fixtures.

## Three local rows, one changed neighbour

At red (0,0,0), a wet periodic row has six black face neighbours, each
with degree six. Each contributes −1/6 to the Schur diagonal, and there
are two length-two paths to red (1,1,0). Replacing black (1,0,0) with gas
removes its paths but retains its liquid red face's diagonal weight. A
false-wall mutant drops that same weight. In all three rows multiply
coefficients by six:

| Neighbour semantics | Diagonal | To (1,1,0) | Row sum | Stored entries |
| --- | ---: | ---: | ---: | ---: |
| Wet | 30 | −2 | 0 | 19 |
| Zero-pressure gas | 31 | −1 | 6 | 18 |
| Incorrectly treated as wall | 25 | −1 | 0 | 18 |

The incorrect gas rule therefore changes a Dirichlet pressure anchor into
a Neumann nullspace. A real geometric wall genuinely omits an edge; the
separate test with two physical Y walls uses the engine's wall mode.

## Published rounded faces

The independent pressure oracle is a deterministic dyadic field (exactly
representable), zero in gas and zero at the pinned red cell. Add its gradient
to an independent constant through-flow compatible with each boundary. After
projection, compare reconstructed pressure with the oracle and each velocity
face with the through-flow. Gas-to-gas faces retain a separate nonzero exact
sentinel. A true divergence bound on actual rounded faces is computed
independently of either solve's internal residual, at the same 1e-10 /s gate.
The existing #125 masked postcondition and atomic rejection remain unchanged.

On the wet 8³ grid, 512 full unknowns become 256 stored red unknowns (255
free in the selected gauge), but the maximum stencil grows from seven to
19 entries and all black values still need reconstruction. On the two-gas
fixtures there are 510 wet cells and 255 red unknowns. A proof of reduction
is not a speed or memory claim. CG iterations are diagnostics only: the
reference stops at a separately chosen reduced algebraic residual and the
production solver uses its own stopping rule. No matched runtime benchmark,
no performance claim, no production replacement.
