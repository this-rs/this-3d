# Source-room functional programme and static Nadir handoff

The opt-in programme uses the shared `this-3d-generation::choice` engine and existing measured parcel plan, not a catalog of finished scene candidates. Independent dimensions control the placement sides/rows, aisle, storage count/scale/position, suspended light positions/height/scale, and table edge/leg/rail cross sections. Only local constraint tuples are encoded. Native chair parts retain their separately verified continuous dimension model. The actual existing entrance assembly, masonry, material charts, crate boards/nails and chandelier ring/chains/wax are retained; the legacy service counter remains a measured panel assembly, not detailed kitchen cabinetry or plumbing.

Each native generated surface is checked against its actual reservation and source identity. The physical geometry is exported as labelled mesh parts. Legacy crate/chandelier primitive caps may carry mathematically zero-area triangles: admission records original, retired and retained counts and removes only exact zero-area faces, before native cooking. Already-admitted metric chart surfaces refuse rather than silently edit any zero-area face. The finest CLUS triangle count must equal the actual admitted GLB input, at a requested 0.00005 m grid. A measured ceiling is either the explicitly authored top cap or the real next source-level slab at its recorded elevation. Source role and access evidence is static (not a dynamic actor/collision/strength/optical compliance certificate).

Run the three actual measured source parcels with the same generic relation, and one independently requested dining/work role:

```sh
cargo test --locked -p this-3d-places --test rich_room_programme
base=nadir/1/front/15/16383/16384/13721/waterfront
cargo run --release --locked -p this-3d-places --example rich_room_capture -- /tmp/rich-warm "$base/1/2/1" cafe warm 4 1400 2 2
cargo run --release --locked -p this-3d-places --example rich_room_capture -- /tmp/rich-pale "$base/1/7/1" cafe pale 2 1500 2 1
cargo run --release --locked -p this-3d-places --example rich_room_capture -- /tmp/rich-dining "$base/1/2/2" dining-work pale 4 1600 3 2
```

These CPU exports use a 512-picture source bank; this is a geometry/cooker qualification, not evidence of final texture resolution or an actual rendered photograph. The second café is the measured ground storey including its actual upper slab only, not a complete multi-floor traversable building.

## Actual district connection

Use the native qualified source producer and ordinary shared cooker, on the same scene document. This fixed native world witness has the exact measured owner `.../1/2/1`; the other two parcels are independent programme tests, not automatically inserted in a city. No source district geometry is removed except the previous explicit owner slice. The historic `nadir_scene` invocation without `--rich` still demands its 109447-triangle original witness.

```sh
node web/test/nadir-native-source.mjs /tmp/nadir-source /tmp/rich-warm/source.json
node web/test/nadir-native-shop.mjs /tmp/nadir-source
cargo run --release --locked -p this-3d-clusters --example nadir_scene -- /tmp/nadir-source /tmp/rich-warm /tmp/nadir-rich --rich
```

The opt-in handoff verifies exact source-plan identity, the native part owner IDs and physical triangle counts from the GLB node/mesh/index records, actual source door assembly identity and part counts, real ceiling support, and source lamp positions. It uses the actual imported GLB material table, original source camera and daylight and the exact reflected millimetric chart. Native finest triangle gates for all three surfaces are unchanged. The resulting `scene.json` contains interior, district and terrain in the same native Drawing. See `web/examples/descent/nadir-native-world.md` for current static source scope and the separate native material witness. Rendering/vehicle/actor/production Game integration are distinct qualification steps.
