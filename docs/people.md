# People: any number of them, each their own, who speak and feel

`this-3d-people` makes a person from a sheet: a face that no one has, its skin, its ears, its eyes, its teeth and a tongue that articulates, its hair, sixty expressions, and
the performances the sheet asks for. Two sheets never give the same face; the same sheet always gives the same file, to the byte. The engine that draws it needs only that
file, and three texts of WGSL.

```rust
use this_3d_people::design::Design;

let sheet = r#"{ "seed": 3, "sex": "man", "age": 38, "skin": 0.18, "hair": { "top": 0.02, "beard": 0.0009 }, "eyes": "hazel",
                 "face": { "nose width": 1.2, "jaw width": -0.5 }, "feels": { "joy": 0.25 }, "says": "Bonjour ! La lune est pleine." }"#;
let glb: Vec<u8> = Design::read(sheet)?.file()?;
```

From a shell: `cargo run --release -p this-3d-people --example someone -- sheet.json person.glb` (or a number instead of the sheet: anyone).

## The sheet

Nothing in it is required: what it leaves out is drawn from `seed`. A key it does not know, a number out of its range, a feeling that has no name here are refused, and the
refusal says what would do — a model that writes sheets can mend them.

| Key | What it takes |
|---|---|
| `seed` | a whole number: who is drawn |
| `sex` | `"woman"`, `"man"`, or a number from −1 to 1 |
| `age` | 18 to 95 years: folds, spots, grey, lobes that lengthen |
| `skin`, `blood`, `freckles` | its pigment (0 to 1), how red it is (0.5 to 1.6), 0 to 1 |
| `hair` | `top`, `sides`, `beard` in metres; `curl`, `gone`, `grey`, `brown`, `red` from 0 to 1; `brows` |
| `eyes` | `"black"`, `"brown"`, `"hazel"`, `"green"`, `"blue"`, `"grey"` |
| `face` | twenty traits (`fit::TRAITS`: `"nose width"`, `"chin forward"`, `"between the eyes"`…), in deviations from the ordinary, −3 to 3 |
| `feels` | one of eleven feelings, or several, each from 0 to 1 (`mood::FEELINGS`) |
| `says`, `reads` | a text, and the language it is read in: `"french"` or `"english"` |
| `picture`, `strands` | the side of the picture of its face — 512, 2048, or 4096 to see it from a hand away; the part of its hair that is drawn |

`face` is granted by a solver, not by moving points. A face is a point in the space of the ways real faces differ; each trait asked for, and each thing a living face has —
lips that meet, eyes that are open and do not stare — is a half-space of it; `fit::settle` gives the nearest face that is in all of them, so that a wide nose comes with the
cheeks that go with it. When there is none, it says which traits pull against one another, and by how many millimetres.

`Genes::born_of` gives the child of two people.

## What it plays

`rest` (it blinks, looks about, breathes, its head is never quite still), `speak`, and each feeling held.

A text becomes sounds (`speech::sounds`), sounds take time (`speech::paced`), and time becomes curves (`speech::say`). Whoever has a voice, recorded or synthesized, gives
`say` the times of that voice instead. Lips and tongue are led apart, as they are in a mouth: while the lips close on a *p*, the tongue already goes to its vowel. What must
touch touches:

- on *p*, *b*, *m*, the lips meet — within 1.2 mm, whatever the face feels (`lips_meet_on_a_p_even_in_a_smile`);
- on *t*, *d*, *n*, *l*, the tip of the tongue reaches the ridge behind the teeth, however open the jaw (`its_tip_touches_the_ridge_and_never_goes_through`);
- on everything but the *th* of English, it stays behind the teeth (`whatever_it_says_a_tongue_stays_behind_the_teeth`).

## How it is made

The topology, the mean head, its hundred ways of differing and fifty-five of its expressions are those of ICT-FaceKit (MIT, USC Institute for Creative Technologies:
[`NOTICE.md`](../crates/people/data/NOTICE.md)); sixty-four of the hundred are kept, in 4.3 MB. What a mean of faces wears away is put back:

- **an ear** is a plate of cartilage, bent through its folds. Each fold — the groove under the rim, the inner fold and its fork, the three-cornered pit, the bowl and the root
  that crosses it, the bump, the notch, the lobe — is a line in space, drawn for this person; the plate that goes through them all and bends least is the solution of a
  linear system of 8,320 unknowns (conjugate gradients, a tenth of a second);
- **a lid** rests on the ball, closes on it and never goes through it, on any face;
- **a skin** is painted from what lies under it: melanin, blood, the light that comes through, the fold that forty years of a smile leave, pores where a face has them;
- **a tongue** has five shapes of its own, of constant volume or nearly;
- **hair** grows on triangles: short, a strand each; long, locks that a field of distances keeps out of the head.

## Drawing it

The file is a glTF 2.0 binary: a skin (three joints for a head alone, `"body": false`; fifty-three with its body, its clothes and its shoes), morph targets named as those of ARKit, animations. Its expressions are written in whole steps
(`KHR_mesh_quantization`, required). A reader that knows only glTF is given colours where it looks for them (`COLOR_0`): every hair also as a line (`mode` 1), an eye with its
white, its iris and its pupil. What only an engine that knows it shows is under `extras.this`: the points from which hair grows (`mode` 0, one index so that a plain reader
draws a single dot of each set), and, under `extras.this.oeil`, the colour of the iris and the attribute (`_SEEN`) that says what each point of an eye sees.

A mouth is of four matters (its lining, its gums, its tongue, its teeth: `mouth::Matter`), and shoes of several weaves (`fabric::Weave`). What each point is made of is
an attribute of its own, `_KIND`, a whole number: its colour stays a colour, from 0 to 1, whose opacity says how much the point sees of the outside. No triangle is of two
matters (where two meet, the points on the line are told once for each), so whoever reads `_KIND` between three corners finds what they all say, never a third matter
half-way from one to another.

`gpu::SURFACE` and `gpu::LIGHT` are the functions that make it look alive — the plates and pores of a skin from very near, a cornea that bends the gaze before it meets the iris,
papillae, enamel, how flesh, wet balls and hairs answer to a light — and `gpu::MOVE` the compute program that moves the skin and its hair. They belong to no engine: every name
begins with `living_`, and they ask for one function, that reads a noise. With `default-features = false` the crate is those three texts and nothing else.
`this-game` draws with them.

## What it does not do

- Its clothes are not right on everyone: a collar tears on some, trousers swell at the hips, a hem keeps a notch.
- A file weighs 50 to 75 MB and takes about two minutes on two processor cores to make: nothing yet makes a lighter one for a crowd.
- In a reader that does not know `extras.this`, hair is flat lines one pixel wide, without the down, and an eye is painted: brows and lashes look harder than they should.
- Nobody under eighteen: the faces of the model are those of adults.
- Text is read by rules, for lips: a name, an abbreviation or a word that breaks them is read wrong. Two languages.
- The folds of an expression are those of its shape: the skin does not wrinkle more finely where it moves.
- On two processor cores: about 40 MB and a minute and a half for a face seen from a hand away (`picture` 4096), 19 to 24 MB and half a minute for a conversation (2048).

| Backend | Level |
|---|---|
| Native (Rust) | verified: `cargo test --release -p this-3d-people` |
| Graphics processor | the three texts are validated by naga; drawn by `this-game` on Vulkan |
| Browser | Nadir walking head from a People sheet, or an optional pre-generated lead GLB |
| Node | Offline portrait packer and geometry/rig tests |

## Nadir walking portrait

The [hiker sheet](../web/examples/descent/prepare/hiker.json) is a reproducible adult identity.
The WebGL explorer uses the same fitted head at all three distances. The portrait variant
is selected after the camera sweep and shares the walking animation, wet surface,
reflections and breathing contact. Its lip seal is anchored to the mouth probe on joint 2.
The two eyelid shapes share one blink parameter. Corneal colours, skin, occlusion,
roughness, short hair and brow coverage are baked into the indexed mesh.
The original MakeHuman swim rig and kit remain separate. Speech, moving hair, the
53-joint dressed body and the full People WGSL shading are outside this compact portrait path.

From the repository root, with the web dependencies installed, regenerate and check it with

```sh
cargo run --locked --release -p this-3d-people --example portrait -- web/examples/descent/prepare/hiker.json /tmp/nadir-head.json
node web/examples/descent/prepare/pack-portrait.mjs /tmp/nadir-head.json
node --test web/test/descent-people.test.mjs web/test/descent-avatar.test.mjs
```

Only `portrait-mesh.js` ships in the player from this bake. It carries the
[ICT-FaceKit notice](../crates/people/data/NOTICE.md). Recheck the cap and collar fit
from the front, side and back when changing the sheet. Use an open and closed blink
and verify the resting lips against the breathing point in all three LODs.


## Nadir lead hair

A separate path accepts a self-contained lead GLB from the
[lead generator](https://github.com/this-rs/this-3d/pull/443). Its `for: lead`
export is newer than the Rust generator in this checkout. The embedded lead
uses GLTFLoader, a dressed skeleton and authored facial animations.

[createPeopleHair](../web/presentation/people-hair.js) reads
`extras.this.meches` from the mesh named `hair` before the first pose. Await
`ready`, then call `update(camera, viewportHeight)` after posing the bones.
Call `dispose()` before releasing the GLB. The mesh remains on the Head joint.
Tapered strips sample the original five- or twenty-point curves, colour, diameter
and sky exposure. One instanced draw per group widens a representative subset
as the head shrinks on screen. Under 64 projected pixels the original ribbons
take over, switching back to curves at 80 pixels. Only the directional shadow
camera should additionally enable `peopleHairShadowLayer` (30). It then sees
the ribbons as a shadow proxy while the colour camera draws individual fibres.

The lower lengths follow Spine3 and the upper arms with clearance tuned to
the runner's straps. This bend approximates contact during walking. It does
not simulate wind, inertia or collision with arbitrary clothing. The shader
uses directional, ambient and hemisphere lights. Test with
`node --test web/test/people-hair.test.mjs`.

### Walking a lead in the explorer

With the web dependencies installed and the planet kernel built, run this
from the repository root. Supply the trusted local GLB from the
[this-game profile](https://github.com/this-rs/this-game/tree/codex/nadir-water-game/tools/people-banc).
The optional profile expects the People format at commit
`2aeacfe68b78a3ca1fa54b57488520448ffa3ffb`.

```sh
node web/examples/descent/offline.mjs nadir.html --gpu-only --wasm --lead=/tmp/quartier/lead.glb
```

Open `nadir.html?meteo=0#jogging` for the shore or
`nadir.html?meteo=0#visage` for the shops. Hold Shift and W to run.
The player embeds the GLB and its notices at build time. Omitting the flag
keeps the light hiker. Each active view borrows the same lead and solves
the legs and arms in its own local frame after sampling the terrain.
The wetsuit retains the swimmer and its dedicated refraction pass.
The lead in street clothes does not yet support that pass.
Verify the parser, joint lengths, articulation and gait with
`node --test web/test/people-{lead,walker}.test.mjs`.

For the generated runner, run
`node web/scripts/check-lead-gait.mjs /tmp/quartier/lead.glb` from the root.
This measures the lowest weighted shoe vertex during flat-ground stance
at rest and at 1.3, 3.8 and 5.5 m/s. The 1 mm limit checks only that pose
and shoe profile. It is independent of rendering performance.
