# Standalone consumer checks

From the repository root, run `node scripts/check-consumers.mjs` with Node,
npm and a compatible Cargo/Rust toolchain on PATH. It builds and installs the
root npm tarball into two clean temporary projects. npm needs its usual
registry access for dependencies; CI does not publish or install a global
package. The third temporary consumer builds the native Cargo dependency by path.

- Headless simulation validates a scene, advances an authored rigid body and
  checks prescribed buoyancy without Three.js installed.
- An optional Three.js consumer uses a visual scene and a geometry picking
  query through the same public package exports, with no simulator involved.
- The standalone Rust consumer tests the native clock and packed pose
  interpolation API, not native execution of a world document.

This catches missing tarball files, broken public exports, unwanted mandatory
peers and accidental workspace dependencies. It does not replace browser
rendering checks, TS declaration checks, semantic Git-tag release verification,
or physics/model conformance. Nothing is published.
