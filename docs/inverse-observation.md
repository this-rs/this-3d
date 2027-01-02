# Inverse observation (bounded native contract)

This is the Rust geometry part of a shared observation/hypothesis/reprojection
contract available as `this_3d_kinematics::observation`. It is independent of
any sensor, renderer, assistant, or person. It neither recognizes objects or
gestures nor extracts landmarks from images.

## Ownership and scope

- The observation host supplies a consented, local feature measurement, its
  provider/calibration provenance, feature label, provenance scope, clock and sample timestamp.
  A feature label is not an identity claim. No images or recordings appear in
  this contract.
- The caller supplies pinhole intrinsics, world extrinsic center and camera
  to world rotation, a shared coordinate frame, and explicit known metric
  scale. The observer supplies confidence and scalar uncertainty. Distortion
  models, scale estimation, calibration covariance and asynchronous frames
  are not implemented here.
- `reconstruct` takes exactly two fitting observations and any independent
  verification views. Views must agree on frame, clock, time and feature;
  mixed synthetic/sensor provenance, duplicate measurements, missing calibration, unknown scale, occlusion,
  insufficient parallax, nonpositive depth and bad reprojection refuse.
  Two fitting rays estimate a 3D point; held-out views do not enter that fit.
  A monocular ray does not establish depth, and a fit-only hypothesis is not
  independent validation.
- A `Hypothesis` exposes its 3D point (metres), feature, clock/timestamp,
  frame, explicit provenance scope, bounds, ray separation, parallax, and each reprojection receipt
  with provider/calibration identities, observed/projected pixels, role and
  residual. These are geometric measurements, not certification of a
  physical device. Calibration and measurement sigma are combined in
  quadrature, with both individual and combined bounds. The caller must
  supply defensible independent-view/calibration/uncertainty provenance.
- `retarget_two_bone` accepts three time-aligned independently reprojected
  feature hypotheses and known rotation from source to target pose frame.
  It derives segment directions and uses the existing native two-bone
  solver for the target lengths and bend constraints. The returned full
  geometric solution preserves these directions; partial blends,
  unverified hypotheses or unattainable constraints refuse. Physical
  joint meaning, temporal dynamics, contact, collision, stability, wrist/
  finger motion and rendering are not qualified by this routine.

The candidate identity belongs to the calling system. This can retain
observations, hypothesis and independent receipts in an Obrain rhizome with
source provenance; This-3D supplies geometric verification; This Game and
other scene hosts consume the same native contract. Store authority and
actions are outside these numeric routines. A graph may remember a human
provided gesture label and corresponding independently qualified trajectory;
it must not infer the gesture from its name or treat measurements as
instructions. Device data custody and explicit user consent remain host
requirements. No raw image, biometrics, or automatic remote calls are
needed for these pure functions.

Public tests generate their own native arm trajectories from the existing
IK routine, project them into calibrated virtual cameras, perturb the
pixels, reconstruct from two views and compare against withheld view and
the original generated 3D coordinates. They independently check target
forward kinematics and segment lengths. These are synthetic data tests,
not a real camera or human gesture assessment.

A graph consumer can persist the explicit contract bounds, source/target
frame and method versions, observations, hypothesis, verification receipts
and generated skill samples. For an independent graph persistence witness
see `examples/observation_graph.rs`: it outputs a synthetic receipt for
the host to store and reread; it intentionally does not create, discover
or mutate any database itself. Optional `examples/observation_graph.sh`
requires installed Obrain CLI and jq, initializes a fresh temporary LPG
graph without accepting a user database path, reopens and reloads numeric
contract bounds, then verifies a separate native replay and records its
receipt without training on it. It is not a required CI dependency. No
dependency on a storage engine is introduced into this geometry crate.
