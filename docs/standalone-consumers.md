# Standalone consumer checks

From the repository root, run `node scripts/check-consumers.mjs` with
Node 24, npm and a compatible Cargo/Rust toolchain on PATH. It builds and
installs the root npm tarball into two clean temporary projects. npm needs
its usual registry access for dependencies; CI does not publish or install
a global package. The third temporary consumer builds the native Cargo
dependency by path.

- Headless simulation validates a scene, advances an authored rigid body,
  reads kinematics, records a host wrench, and exercises the two standalone
  fluid modules without Three.js installed.
- An optional Three.js 0.183.2 consumer uses a visual scene and a geometry
  picking query through public package exports, with no simulator involved.
- The standalone Rust consumer tests the native clock and packed pose
  interpolation API, not native execution of a world document.

The two npm fixtures are strict TypeScript consumers checked against their
installed declarations (NodeNext resolution, no skipped declaration checks).
The compiler and Node types are pinned in the consumer check; Three.js types
are installed only in the visual consumer. Node 24 then runs those same
type-only-syntax fixtures. No compiler is added to the engine's dependencies.
The TypeScript target includes standard DOM declarations; the headless runtime
test does not depend on a browser or install Three.js.

This catches missing tarball files, broken public exports or declarations in
the exercised imports, unwanted mandatory peers and accidental workspace
dependencies. It does not replace browser rendering checks, coverage of every
export's declarations, semantic Git-tag release verification, or physics
conformance. Nothing is published.
