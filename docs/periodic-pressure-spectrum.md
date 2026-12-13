# Bounded periodic pressure spectrum experiment

Run `cargo test --locked --release --test fluid3d_spectral_projection -- --nocapture`.
This witness compares the existing `Grid::project` conjugate gradient (CG)
with a test-only direct FFT projection for fully periodic 8³, 16³ and 32³ MAC
grids. It does not change any projection path or expose an FFT API.

For each nonzero discrete mode the positive pressure Laplacian has symbol
`4/h² Σ_a sin²(π k_a/N)`. The periodic mean/zero mode has no pressure
correction and the velocity mean is retained. The test manufactures a mix of
fundamental, mixed-axis, high and exact Nyquist modes, then verifies each
cell's divergence against the analytic discrete symbol. A separate broadband
case adds deterministic small-scale content to a known potential and a
divergence-free carrier, which supplies the independent per-face output oracle.
Using the continuum squared wavenumber instead would solve a different
operator on the high modes.

The FFT prototype performs a forward and inverse separable radix-2 transform,
each three passes over N² lines (together 3 N³ log₂N butterflies; twiddles not
cached across lines). It retains one complex cell workspace and one complex
line plus staged face copies. The candidate must satisfy an upper bound on
the actual rounded output faces before publishing. The same independent
six-term expansion-based RMS check evaluates the installed CG result;
neither an internal pressure residual nor a single exact Fourier identity
means the rounded faces satisfy the limit. Deliberate cancellation,
unreachable tolerance, and mismatched periodic twins are negative controls.
The existing masked-liquid certified postcondition (#125) is not involved
in this periodic solver and is not modified.

Two exploratory cloud release runs on one synthetic spectrum (one per prototype revision):

| Grid | CG iterations | CG divergence upper (1/s) | FFT divergence upper (1/s) | CG (ms) | FFT (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 8³ | 24 | 4.96e-15 | 3.05e-15 | 0.074–0.114 | 0.240–0.277 |
| 16³ | 54 | 6.88e-11 | 1.35e-14 | 0.919–1.173 | 1.685–1.793 |
| 32³ | 105 | 8.59e-11 | 5.52e-14 | 13.122–14.858 | 13.855–14.106 |

Both preserve velocity mean and agree with the manufactured projected
faces, reduce kinetic energy, and pass the same absolute divergence bound
of 1e-10/s. FFT is direct, so an iteration comparison does not imply a
speedup. These are exploratory wall-clock measurements, not a benchmark:
CG reuses preallocated scratch and its production certification, while FFT
allocates staged storage and includes its experimental certification; the
independent verification of CG is outside its reported time. No established timing win: the smaller grids favour CG and timings overlap at 32³. A reusable plan, memory reuse and
separate end-to-end profiling would be necessary before switching the
periodic path. Geometry-aware preconditioning is a different experiment for
larger or nonperiodic domains, with the same successful published-face gate.
No conclusions about walls, masks, free surfaces or continuum regularity.
