# Install this-3d from a tested Git commit

The examples below pin `560d728885afafb2b9afdd9274ac57ace039e2d3` for both stacks. This is a tested
example, not a release, a recommendation to track the latest commit, or
a compatibility guarantee. The older `v0.1.0` tag contains the core Rust
crate but predates both the root npm package and `crates/world`.

## npm: editor, level cooker and world

In a fresh directory:

```sh
npm init -y
npm install --ignore-scripts --no-audit --no-fund --save-exact \
  'git+https://github.com/this-rs/this-3d.git#560d728885afafb2b9afdd9274ac57ace039e2d3' 'three@0.187.0'
node --input-type=module -e '
  import { createSceneEditor } from "@this-rs/3d/scene-editor";
  import { cookLevelPack, loadPackedLevel } from "@this-rs/3d/level-pack";
  import { createWorld } from "@this-rs/3d/world";
  const editor = createSceneEditor({version:"2",nodes:[
    {id:"ball",primitive:{kind:"sphere",radius:.3},position:[0,2,0]}
  ]});
  editor.apply(0,[{id:"ball",position:[1,2,0]}]);
  const document = {format:"this.world/1", scene:editor.snapshot(),
    simulation:{bodies:[{id:"ball",mode:"dynamic",shape:{kind:"sphere",radius:.3}}]}};
  const level = await loadPackedLevel(await cookLevelPack([{id:"drop",document}]),"drop");
  const world = await createWorld(level.document,{assetCatalog:level.assetCatalog});
  try { world.step(); console.log(world.pose("ball")); } finally { world.dispose(); }
'
```

Keep `package.json` and `package-lock.json`. To reinstall the locked graph,
use `npm ci --ignore-scripts --no-audit --no-fund`. The package declares Node
22 or newer and is marked private on npm; it is not an npm registry release.
Three is optional for headless use; the installation witness included
Three 0.187.0 and Rapier 0.21.0.

Tested on Node 24.24.0 with npm 11.21.3. npm recorded the Git dependency in
the lockfile as `git+ssh://git@github.com/this-rs/this-3d.git#<same full SHA>`
even though the requested dependency used HTTPS. With a fresh cache,
credentials unavailable and SSH disabled, a locked reinstall downloaded
the same commit from `codeload.github.com` over public HTTPS. npm warned
that its usual integrity verification is skipped for Git dependencies.
The observed transport applies to that client and host, not every npm
version or network policy. The level cooker is Node-only.

## Cargo: Rust world and terrain

In a fresh directory:

```sh
cargo new --edition 2024 terrain-consumer
cd terrain-consumer
cat >> Cargo.toml <<'TOML'
this-3d-world = { git = "https://github.com/this-rs/this-3d.git", rev = "560d728885afafb2b9afdd9274ac57ace039e2d3" }
TOML
cat > src/main.rs <<'RUST'
use this_3d_world::chunks::{GridSpec, TerrainChunks, TerrainWindow};
fn main() {
    let grid = GridSpec::new(2, 1.0, 7, 1).unwrap();
    let mut terrain = TerrainChunks::new(grid, 12).unwrap();
    let a = TerrainWindow { x: -0.25, z: 0.25, radius: 1 };
    let b = TerrainWindow { x: 0.25, z: 0.25, radius: 1 };
    let diff = terrain.update_windows(&[a, b], &|x: f64, z: f64| x - z).unwrap();
    assert_eq!(diff.added.len(), 12);
    drop(terrain.clear());
    assert_eq!(terrain.resident_bytes(), 0);
}
RUST
cargo generate-lockfile
cargo run --locked
```

Keep `Cargo.lock` with the application. The installed witness used Rust and
Cargo 1.100.1 on Linux x86_64; both `this-3d-world` and `this-3d` resolve to
the same full Git revision. No crates.io publication is configured. This
example is headless and does not qualify browser rendering or other Rust
toolchains.
