# Changelog

What somebody who uses the package or the crates has to know of a change. What was measured, and
how, is in the page of each capability ([docs/capabilities.md](docs/capabilities.md)) and in the
pull request that brought it. [docs/versioning.md](docs/versioning.md) says what a version
promises.

This file starts on 24 December 2026. What came before is told by the
[merged pull requests](https://github.com/this-rs/this-3d/pulls?q=is%3Apr+is%3Amerged).

## Unreleased

### Added

- **[Measured generation](docs/nadir-measured-generation.md)** connects bounded choices,
  source receipts and native terrain to the existing solver. Places can resolve a measured
  parcel, fitted room, explicit vault bays and door partitions. The native world accepts
  bounded convex cells for fixed and kinematic bodies.
- **[Static ground replay](docs/nadir-native-ground-material-witness.md)** compares the
  original Nadir district and terrain to native CLUS and PICS. The independent GI ledger,
  optical boundary records and metric chart planner are available in `this-3d-clusters`.
- [Observe a committed porous transfer](crates/monitor/README.md) with
  `porous::Patch::advance_observed`. The optional `this-3d-monitor` crate exports
  native readings and selects 3D records from a This monitor view.

- **[People](docs/people.md)** (`this-3d-people`): any number of persons, each with a face no one has, from a sheet (`design::Design`) that may say as little as nothing. Skin, ears,
  eyes, teeth, a tongue that articulates, hair, sixty expressions, eleven feelings; they speak a text in French or in English. A solver grants the traits that are asked, or says
  which ones pull against one another. The result is a GLB, and `gpu` holds the WGSL that makes it look alive in any engine.
  A body has the measures of people of its height, weight, age and strength (fitted on 6,068 of them), the muscles and bones that show under a skin, toes, and hands that hang;
  its cloth is drawn thread by thread (`living_thread`, `living_cloth_light`).
  With `"for": "scene"` it is light enough to stand in a SceneV2 of this-3d: about 100,000 triangles, 8 MB, eight expressions, core glTF only; three to a scene.
  With `"for": "lead"` it is the one that a scene is about: 170,000 triangles, 16 to 21 MB, and each of its hairs (`extras.this.meches`) for a reader that draws them.
  Breasts are solved, not drawn (a membrane that holds a weight), and set where they were measured on 156 women; the breadth of shoulders, waist and hips can be asked, and `beauty` says how
  near to what people find beautiful a face and a body are drawn. People stand as they do when nobody measures them. A sports top, a tank top, leggings and cycling shorts are cut to a pattern
  and drawn tight, with their band, their seams and their creases.
  Hair is as much as people have (a hundred thousand of them), and long hair settles under its weight, lock against lock. Clothes can be made apart, put on and taken off (`dressing`), and nobody
  with a fault is written: `inspect` looks at each from all around, standing, walking, with their arms up, and with every face they make.
  A joint is layers — bones, muscles that keep their volume, fat, and a skin that slides, is drawn or presses on itself — and what is worn changes nothing of the body under it. Veins, pores and the hair of
  a body are where anatomy has them, and its relief is that of bones and muscles that were measured on a man (BodyParts3D), not drawn.
  What each point of a mouth or of a shoe is made of is an attribute of its own (`_KIND`), never a part of its colour, and no triangle is of two matters.
- **[Surface](docs/surface.md)** (`this-3d-surface`, experimental): where any surface made of layers folds when it is pressed, or tears when it is pulled, by one law and one solver
  asked again at every thickness. The lines of a face are its first use: they come from what this person's face does and from their age, no longer from twenty-four lines that everyone
  shared, so a sheet gives another skin than before. Pores have their own places on everyone.
- **Age, place by place** in [people](docs/people.md) and [surface](docs/surface.md#what-hangs). `Place` tells a thing as places that hold places, each with what sets it apart;
  `hang` says where a flesh that slackens comes down to and where it gathers. A face of eighty now has jowls, bags, heavy lids and hollow temples that nobody drew, each person their
  own, and its lines are half as marked. Every person over twenty changes. A skin pulls the harder the further it
  has gone (`Hung::gives`, a part of its length for each place): what comes down spreads, and heaps up nowhere in one roll. `age::Aged` is gone: `age::come_down` gives where each point of a head goes.
- **Eyes that age** in [people](docs/people.md): `eyes::Life` (a yellower white, the ring of the cornea, a smaller pupil, a fading rim, fewer lashes), in the colours of the file for any
  reader and in `extras.this.oeil.vecu` for an engine, which draws it with the new `living_eye_seen`. `living_eye` draws an eye as new, as before. `Ball::colours` takes the `Life` and
  the side of the eye.
- **Hair that coils, is worn and ages** in [people](docs/people.md): `hair.style` (`"loose"`, `"afro"`, `"locks"`) and `hair.sun` in a sheet; waves, ringlets and tight coils from one
  spring under its own weight (`coil`); ropes parted by the solver, that fall and rest on one another (`ropes`); pigment, index and wear that change from root to tip (`fibre`); hairlines,
  partings, brows and greys that follow the years. `_FIBRE` is new beside each point of long hair, and `living_hair_lived` reads it. **Changed**: `locks::Long` holds as many points as its
  hair needs (`nodes` is a `Vec`; a way without turns still has `NODES`), its `colour` is the one it has at its root, and what it is further on is asked of who grew it (`fibre::Grown`, `Long::at`);
  `locks::grow` takes both grounds of a head and finds its ropes; curly hair is as long as its hairs are, and so looks shorter; dark curly heads are drawn worn in one of the three ways.
  A scene is told as many points of each hair as its turns ask for, three to a wave and four or five to a curl (`noeuds`, up to 72), of fewer hairs. `this_3d_surface::strew` is the question of
  what has room.
- **A hairdo is a cutting** in [people](docs/boutures.md#une-coiffure-sur-plusieurs-têtes) (`hairdo`): how hair is worn, coils and is cut, taken from one head, composed with others and with
  a wardrobe by the common solver. The same through the years, six heads of which no two are alike, or the proof that there are none. What no head can wear is refused by `Design::admitted_person`
  too, for a `Design` written in Rust; sheets are read as before.
- A person asked `"for": "scene"` is always within what the asset catalogue takes (8 MiB), or is refused with the reason: when much hair and a worn skin leave too little room for its
  pictures, their last bits go. Down left on a bare head is painted there, no longer drawn as tufts.
- **[Places](docs/places.md)** (`this-3d-places`, experimental): vaulted halls laid stone by stone and caves with landings, ramps, bridges, lakes and pits, from a document of a few
  lines. One shape for physics and for the picture; parts, lamps, daylight and water told in words that belong to no engine, and written as a GLB (`glb::write`) that the clusters
  of this repository read. Nothing of it enters a world unasked. Stone is worked out, from its beds to the
  strokes that dressed it, and each stone cut out of that quarry (`matter`): the GLB has its pictures, and nothing has to be asked for.
  Which stone goes where is solved (`bond`, by the solver of `this-inert-generator`: joints that cross, corners that hold, floors of slabs of many sizes), and so is what time does to it
  (`age`: water, damp, smoke and feet, each an equation on the surface itself). `Mesh::over` holds what they leave at each vertex; `Mason::new` no longer takes a `Patina`, and `course`
  neither the lengths nor the joints of the course before.
- **What lies over a surface** in [virtual geometry](docs/virtual-geometry.md): `COLOR_0` of a GLB (`Source::tints`) is how much is left at a vertex of its colour, and, where the extras of
  the material have `"alpha": "roughness"`, how much of its roughness: soot, dirt, a wet floor that shines. It was left out before, so that a file with colours at its vertices looks
  otherwise than it did. Files that were cooked before are read as they were.
- **A photograph** (`toneMapping: 'photograph'`, `Tone::Photograph`) in [virtual geometry](docs/virtual-geometry.md), in a page and natively: exposure, white and the light that a
  lens spills are told by what there is to be seen.
- A matter whose `emissive` is less than nothing is seen to shine and lights nothing: its light is told by lamps. In a GLB, `extras.lamp` of its material says so.
- **Sampled scalar surfaces** (`./scalar-surface`): extract a threshold of a finite, cubic, metre-spaced grid of centre samples with explicit value unit, inside sense and boundary policy. Grid-coordinate extraction checks representability and combinatorial closure of the exported geometry; normals follow the actual metric positions. Large origins can round geometry. This is not a continuous analytic field, exact volume conservation, or arbitrary crease preservation. Liquid surface extraction keeps its existing fraction interpolation and correction. The runtime changes regenerate the checkpoint producer; old producer checkpoints remain refused by default.
- **[Native primary-ray mipmaps](docs/bitmap-primary-mip.md)**. Opt into trilinear filtering with
  `PreparedStaticAssets::prepare_cpu_primary_mip`. Several meshes can share one opaque base-colour PNG.
  The caller sets separate limits for decoding the image and retaining its mip levels.
- **[Bounded native bitmap optics](docs/bitmap-optics-pbr.md)** supports approved opaque static GLBs with base-colour, metallic/roughness and certified tangent-normal PNGs, explicit repeat filtering and native atlas packing. A CPU-only high-detail texture envelope is explicit, never the default. General GLB materials, mipmaps in these two profiles, high-detail GPU/WASM and same-asset Three parity remain unqualified.

- **Direct light from emissive surfaces** on the native CPU. The Rust optics renderer
  can sample the hemisphere or individual rectangular panels within a caller-supplied
  ray budget. Existing calls keep their lighting. See the [limits and examples](docs/same-picture.md#direct-light-from-emissive-surfaces).
- **Measured static assets** (`./assets`) can opt into `MEASURED_STATIC_PROFILE` when calling
  `inspectLocalGlb` and `createAssetCatalog`. It admits up to 512 materials and unused declarations
  of `KHR_lights_punctual` and `KHR_materials_emissive_strength`. Extensions with payloads, required
  extensions, skins, morph targets and clips remain outside this profile. `assetCatalogProfile`
  reports the chosen profile. Existing catalogs retain their limits.
- **Native actor hosts** can use `ActorWalker`, `actor_is_supported` and `advance_actor` in
  `this_3d_native_world` to query support and obtain an `ActorMotion` for one 1/60 s tick.
  The host refreshes collision queries and steps the world once after scheduling the motion.
- **The card of an asset** (`./assets`): `metadata(id)` says how large it is at rest, how long each of
  its clips lasts and how many bones carry it. A record may declare a `collider` and a `lod`;
  `placeAsset` gives the node and the body of an asset by its ID, `assetLevels` its levels by distance.
  A [level pack](docs/level-pack.md) carries both under the digest of its level.
- **Whole scenes in Rust**: `this_3d_native_world::run_admitted` runs a world document whose scene has
  parts under parts, assets, matter and lamps, once whoever draws it has admitted it
  (`this_3d_optics::Renderer::admit`). `"refusals": "told"` in a fixture makes a run say which batch it
  refused, and go on.
- **Load budgets** (`web/examples/load-budget`): a server, a page and an application at one, two and
  four times a load, against limits that were fixed before the first run; worlds in threads of their own.
- **One scene, everywhere** ([docs/one-scene.md](docs/one-scene.md)): the same document through Node,
  Rust, Chrome, Firefox and WebKit, the same numbers to the bit and the same picture to a byte.
- **Fluid fields** (`./fluid3d`) expose velocities and a transported fraction to Three.js through a
  WebAssembly build of the native grid solver. Rust also provides shallow water and viscous channels.
- **Rigid diagnostics** (`./world-inspect`) report kinetic and potential energy and momentum. A world
  document can select `solver: "precision"` at the same tick rate. The new `./structures` entry
  computes static beam responses.
- **The inspector says more** (`./world-inspect`): `capture({bounds: true})` gives the box around each body and
  actor, `capture({joints: true})` where each joint holds, how far its two ends are from there, and how
  far it has turned or slid.
- **`boundMeshes`** (`./three`): meshes that bones carry, that take other shapes or that are turned inside
  something longer one way are drawn, shaded and found where they are. The nodes of a scene, the assets
  of a catalogue and the batches of `instanceScenery` have it by themselves.
- **[Fire studio](docs/combustion.md)** measures the mass and energy of six metered fuels with
  `./combustion` and `this_3d::combustion`. The Three.js view `./fire` renders the flame, sparks
  and rising gas at the computed power.
- **[Ocean studio](docs/ocean.md)** adds wind-driven waves, persistent foam and a motorboat
  wake to `./ocean` for Three.js. The `./swell` and `this_3d::swell` models follow the water
  displaced by the propeller and the waves that spread as the boat slows.
- **Figures that move are edited** ([docs/moving-figure.md](docs/moving-figure.md)): `./figure-asset` takes a GLB
  with bones, shapes and clips apart, gives its surface to the editor and makes the same figure of what comes
  back. The editor keeps `shapes`, makes what a new point carries by the rule that makes its place, and
  has `transfer` for a surface that was made again.
- **Revisions of figures that move**: `createAssetRevisions` takes `animators`, and
  `createAssetAnimator`, `createGraphAnimator` and `bindPose` have `prepare` and `moveTo`: each goes on at the same
  moment on another root. The levels that a catalogue declares for a figure that moves are to move as it does.
- **Surfaces of any number of triangles** ([docs/virtual-geometry.md](docs/virtual-geometry.md)): the crate
  `this-3d-clusters` and its command cut a GLB into clusters, `./virtual-geometry` draws them through WebGPU and the
  crate `this-3d-clusters-gpu` natively, with the same frame. What is drawn goes by the pixels: a billion triangles
  in place at 60 pictures a second on an Apple M1. The sun and each of hundreds of lamps cast a shadow as fine as
  the pixels, soft where what casts it is far. A picture that is told from many frames has smooth edges, and is as
  good with a quarter of its pixels drawn. Skies, fogs and tones are those of a scene. With `bounced`, what light
  falls on lights what is around it, with nothing worked out beforehand: a room is within 5 % of what following
  sixteen hundred ways from each place says. Pictures of any size lie on surfaces, colour, bumps, roughness, metal
  and shade: the command cuts those of a GLB into pages, and only those are read that somebody looks at, so that 64
  pictures of 8192 × 8192 texels take 154 MB of the graphics processor. Experimental: what bends, what has
  holes and what lets light through are not drawn this way.
- **Grains, and bodies on them** ([docs/granular.md](docs/granular.md)): `./granular` is sand that is poured, heaps
  up, slides and comes to rest; `./soft-ground` puts the bodies of a world on it, which sink, plough, roll and
  leave their mark; `./ground-skin` is its surface as numbers.
- `worldSide` (`./lattice-world`) takes `foretold`: what the host pushes a body with in a step is known from
  the start of it.
- **The matrix of capabilities** and this file, both held to the tree by CI.

### Changed

- **Rust source compatibility in Places.** When constructing `shapes::Mesh` by literal,
  add `material_chart: None` for uncharted meshes. Exhaustive matches on `dress::Surface`
  must handle `Plaster`, `Paper`, `BookCloth`, `BookLeather` and `BookBoard`.
  Halls validates explicit `vault_bays` when supplied. Omission retains automatic layout.

- **A view of virtual geometry that says nothing of its `environment` is a photograph.** It used to be light as it is: that is now `environment: {}`, and natively
  `Environment::AS_IT_IS`. What a scene says of its environment is shown as before.
- **The state of the physics has a seal.** A checkpoint of this build that was damaged, or that lost its
  `physics.seal`, is refused; it used to be taken, two times out of three. A host that stores one keeps every
  field of it, in any order.
- A catalogue refuses a clip that moves nothing, `PhysicsWorld` an actor without a size, and the editor
  commands that are in one another more than 32 times.
- Ticks are shorter, and not one bit of what they do is another: a zone asks only about what is within its
  reach, an actor does not ask twice about one place, and the small objects of the physics backend are
  given back by hand alone. 96 bodies, 2 zones and 8 walkers on an M1 under Node: 4.4 ms at the
  95th in a hundred before, 0.8 after.
- A document that is in itself more than 64 times is refused with words of ours, before it is copied.
- A body on ropes or cloth turns by sines that are the same in every engine: the last bits of a scene that has
  them are not those of the build before.
- A level pack whose assets declare nothing is byte for byte what it was. One whose assets declare a
  collider or levels is refused by a reader that does not know them.

### Fixed

- Opaque textured GLB materials with a base map and a normal or metallic map
  on the Three screen path use the same Schlick term and sRGB exponent as
  the native tracer. Metals also reflect a flat background when no environment
  map is active. The [comparison](docs/bitmap-optics-pbr.md#same-glb-in-rust-and-threejs)
  covers eight assets from three angles. Reflections of neighbouring geometry
  still require rays.
- A figure whose clip took it away from where it was first drawn vanished from the picture, from the
  shadows and from what a pointer finds, as soon as that first place was out of sight.
- A figure whose points are written in centimetres was framed a hundred times too far.
- The light that a clear body gathers fell, away from it, on the floor around it, whatever was there: on
  a floor 40 cm lower a page drew four and a half times what there is. Each floor has its own now,
  near and far, as the tracer has it.
- `buildSceneV2` and `mountSceneV2` went on reading the document of whoever called them: what was written
  in it afterwards changed the view. They have a copy, as those that wait for assets always had, and so
  has `createAssetRevisions`.
- `shadow.caustics` on a graphics processor that draws no half floats drew into a picture that was not
  there; it is refused by name.
- A journal, compositions, a story, a trial or an effect that is in itself without end, and a mesh or a figure
  with a face that is none, were refused in the words of the JavaScript engine. They are told what is wrong.
- `./scene-v2` declared `alphaMode` and did not give it.
- A world restored from a checkpoint left two kilobytes in the memory of the physics backend, and a box
  that changes size a vector.

## 0.1.0

The version that the package and the crates bear since they are there. It was never published on a
registry: whoever used it had a commit.
