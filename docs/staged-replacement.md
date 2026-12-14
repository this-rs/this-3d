# Staged replacement of owned engine resources

Use `@this-rs/3d/staged-replacement` to prepare a complete detached scene,
terrain/render/physics pair, or other independently owned generation. The
terrain-union browser witness uses the same implementation.

- Pass a live generation with `tick()` and `dispose()`, and a trusted
  prepare callback which stages a fresh generation at the supplied tick.
- A successful stage remains hidden. Stage completion and commit both
  validate the live tick; a stale candidate is disposed, not published.
- Commit transfers the old generation to the caller for retirement after
  any external render references are removed. A failed stage never retires it.
- Rollback releases a pending candidate, and close releases the current
  generation and any pending one. Neither interrupts an in-flight prepare.
- Preparation owns resources it did not successfully return. Returned
  generations must own their resources independently or use external leases.
  Wrapper identity checking does not detect shared nested resources.

This is single-owner, in-process publication. Callbacks are trusted and
should not re-enter the coordinator. The tick must change when a concurrent
change invalidates prepared state. This API does not replay inputs, dedupe
GLBs, cancel decoding, or measure render memory.
