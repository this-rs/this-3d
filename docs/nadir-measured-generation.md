# Measured generation and native doors

This extraction uses [#476 at 45babd87](https://github.com/this-rs/this-3d/commit/45babd877bfb75e78e9b24eb3e2cb50882bf20fd)
as a source for the following paths on `56bf92d885cdf1403578147af89f531887d28e35`.
The historical heads below are ancestors of that source. Their CI results apply
only to those heads. Qualification must use the combined tree.

| Source PRs and commit prefixes | Capability and evidence |
| --- | --- |
| #465 `b70b74c6`, #466 `bb4ad62d` | `generation` verifies finite choices, continuous measurements, terrain tiles and optional native cooking. `measured-asset` checks immutable receipts. Places re-exports the single choice implementation. |
| #449 `e72c92ea`, #451 `2140f8ae` | `parcel_plan` checks measured waterfront footprints and proposed front apertures. `furnish` checks real café fixtures, obstructions and reserved clearances. The JSON fixture and reconstruction script pin the independent source checkout. |
| #458 `81a6e305`, #461 `5d416e45`, #463 `af23b491` | `chair`, `furnish` and the rich programme tests connect constrained furniture to measured room topology. The unit tests reject invalid designs and compare geometry across finishes. |
| #455 `3d93a69e`, #460 `4643ea18` | One wood finish, mineral plaster and explicit metric UVs in the existing Places GLB writer. The mesh-edit and Places tests check chart scale, real tangents and picture decoding. |
| #470 `68286e8e`, #473 `24da1fc5` | `opening` generates measured door assemblies with convex partitions. The two-door replay below checks the native adapter, owner and child identity, contacts and traversal. It needs the host actor API from #452. |
| #459 `bc45cbaf` | `experimental/resolver-stair` exercises measured steps, guard geometry and physical ascent and return. Its isolated workspace keeps the harness out of the Places runtime. |

The workspace and the stair harness use the same `this-inert-generator`
revision as the integrated base, `0b4055e74e9425b2e986f4c369c59912f26b5b73`.
Code constructing a Places `Mesh` by literal needs `material_chart: None` for a
legacy primitive. Exhaustive matches over `dress::Surface` need the new
plaster, paper, book cloth, leather and board cases. Verify downstream Rust
consumers before publication.

## Replay on the combined checkout

```sh
cargo test --locked -p this-3d-generation --features terrain,native-cook
cargo test --locked -p this-3d-measured-asset
cargo test --locked -p this-3d-mesh-edit --lib metric_uv
cargo test --locked -p this-3d-places --release
cargo test --locked --manifest-path experimental/resolver-stair/Cargo.toml
```

The four large door tests require real fixtures and are skipped by the default
native-world run. Generate both from the same checkout and execute all six
tests in the module, including the two admission checks.

```sh
set -eu
mkdir -p target
export THIS_NATIVE_DOOR_CELLS="$PWD/target/opening-first.json"
export THIS_NATIVE_SECOND_DOOR_CELLS="$PWD/target/opening-second.json"
cargo run --quiet --locked --release -p this-3d-places --example opening_compound_fixture > "$THIS_NATIVE_DOOR_CELLS"
cargo run --quiet --locked --release -p this-3d-places --example opening_second_compound_fixture > "$THIS_NATIVE_SECOND_DOOR_CELLS"
cargo test --locked --release -p this-3d-native-world --lib convex_cells_tests -- --include-ignored
```

## Boundaries of this extraction

- #456 `5b31dd09` supplies historical city ownership and preview evidence.
  The measured fixture tests alone cannot establish runtime ownership or a
  browser preview of the procedural city. The [rich room handoff](../crates/places/examples/rich_room_capture.md)
  describes the historical scene workflow.
- #467 `a6f62f14` changes the default People admission path. The #476 gate
  reads extra composition, proportion and mouth fields. Qualify those
  domains against the current design sheet before changing `Design::person`.
  #468 `7867d9e2` isolates eye-corner and shoe topology. #472 `4a426bd8`
  needs the original skin triangles, their pose and their mapping to masked
  render slots retained during construction. Confirm those identities with
  the hairline, scalp and paired GLB witnesses before accepting attachments.
- #462 `aecd784e`, #471 `3c0421a1`, #474 `f0c0b5a0` and #475 `06b4f47c`
  have separate evidence for the native district, GI surface filtering,
  terrain material transfer and independent light accounting. The CPU
  generation checks make no claim about their rendering or GPU behaviour.
- The optional atelier cook in #476 needs original assets and a fresh output
  directory. The manual capture, lighting, visibility and optical comparisons
  require separate inputs and hardware. A successful static room or CPU
  masonry test leaves those comparisons open.
