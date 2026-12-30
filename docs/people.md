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
| `beauty` | 0 to 1: from anyone, as people are, to someone cast for a film; 0.8 when nothing is said |
| `height` | metres (1.45 to 2.05) |
| `build` | `weight` (−3.2, a model's, to 2.5) and `muscle` (−2 to 4), in deviations from what people of that height weigh and of that weight have; `shoulders`, `waist`, `hips` (−2.5 to 2.5), for that height and that weight: a pear, an apple, an hourglass; of a woman's breasts, `bust` (their size), `set` (how far apart) and `fall` |
| `wears` | `top` (`"t-shirt"`, `"loose t-shirt"`, `"long sleeves"`, `"sweater"`, `"sports top"`, `"tank top"`; on a man, `"none"`), `bottom` (`"jeans"`, `"loose jeans"`, `"trousers"`, `"shorts"`, `"leggings"`, `"cycling shorts"`, `"briefs"`), `shoes` (`"trainers"`, `"boots"`, `"none"`), and the colour of each |
| `for` | `"portrait"` (the default), `"lead"` or `"scene"`: see below |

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
- **a lid** rests on the ball, closes on it and never goes through it, on any face. At rest the upper one covers the top of the iris and the lower one touches it: white over or under
  an iris is a stare. A fold is carved over it, deep on some, hardly there on others;
- **its two halves** are less than a millimetre apart, as those of people are. The twelve ways of the model that are only of one side against the other (`genes::LOPSIDED`) are
  drawn at less than half of what the scans vary by, and the others at three quarters: what is far from everyone at once in many ways is an odd face, and a sheet can ask for it;
- **a skin** is painted from what lies under it: melanin, blood, the light that comes through, the fold that forty years of a smile leave, pores where a face has them;
- **a tongue** has five shapes of its own, of constant volume or nearly;
- **hair** grows on triangles: short, a strand each; long, locks that a field of distances keeps out of the head. A few hairs in a hundred leave their lock, fewer stand off the
  whole of it, and all are fairer towards their tip.

### A body

- **Its measures are those of people** (`survey`, `tailor`). How each of thirty-five measures — tapes, and the heights of bones — goes with height, weight, age and strength, and how what is left of them goes
  together, was fitted on the 6,068 bodies of the 2012 survey of the U.S. Army (public domain). A sheet draws the measures of someone; the shape is then solved for: of all the
  ways a body can differ, the likeliest whose measures are those (Gauss–Newton, forty-one unknowns: the ways of a body, the length of its thighs, shanks, upper arms, forearms and spine, and how big around
  its limbs are, place by place). A limb takes its own girth, because a calf says nothing of a chest: when the ways of the whole body had to give both, trunks were bent to suit ankles. And a trunk has no dent:
  its outline, tape after tape, may not turn more sharply than that of someone of its sex and weight. On six very unlike bodies, chest, waist, seat, thigh, calf and arm are within
  4.5 % of what was drawn. Fat comes from height and waist (relative fat mass, Woolcott and Bergman 2018) and is spread over the skin (Du Bois).
- **What is under its skin shows** (`atlas`): seventy muscles, tendons and ends of bones, each from where it holds to where it pulls, told once on the ordinary body. Fat fills the
  hollows between them, and the skin keeps nothing narrower than it is thick: lean or soft, they are the same muscles, more or less covered. Those that are sheets and not cords —
  the chest, the belly, the back — are told by their edges, and how gently each goes down (`Plate`); a breast is neither.
- **A breast is solved for, not drawn** (`breast`). It is a gland and its fat in a bag of skin, held to the chest all around its foot, with next to no stiffness: its weight gives it its shape. A sheet held at
  its edge that bears a liquid has an exact form on an ellipse, and that form has its tip 61 parts from the top for 39 from the fold; women measure 59 to 41 and 60 to 40, and nobody told it that. How wide its foot is, how
  far its tip stands out, how far apart the two are and how far under the notch of the breastbone are fitted on 156 women who were scanned, against how much there is of them. The chest that was solved for loses what it had of
  one; a tape around both says what was drawn for her. On four unlike women, tips are within 4 mm of where they were asked and the skin goes through them within the size of its triangles.
- **It stands as people do** (`stance`). Those who were measured for a shape stand to be measured. Hips go over the front of the feet, a trunk leans back under a head, ears are over the hips (X-rays of 136 people on
  a force plate, Hasegawa and others 2017), and a forearm hangs as near to a hip as a hand lets it.
- **Its outline can be asked for** (`tailor::Measures`). Shoulders, waist and hips are so many deviations from those of people as tall and as heavy; the other measures follow as they do in people, the likeliest rest given
  those. The ends of the shoulders are as big as such people have them (`Shape::caps`).
- **Beauty is a number** (`Genes::graced`). Soldiers were measured: a model of their height weighs fifteen kilograms less. And what people find beautiful in a face is known: near the mean of all faces, alike on both
  sides, of its sex a little more than most. A sheet that says nothing gets four fifths of the way there; `"beauty": 0` gives anyone.
- **Its feet have toes** (`feet`). The body that was measured ends in a wedge; its skin is let flow onto five chains of round cones, and keeps its picture.
- **Its neck is a body's.** Heads were scanned on their own, and their necks are cut short of the shoulders: brought onto one, a body lost the slope that goes from its neck to its arms. So it is the head
  that comes to the body (`Posed::bears`): its skin goes, from the jaw and the skull down, onto a neck as big around as those of people. The slope itself starts where the length of people's shoulders says
  (`sloped`): arms held out draw it up, and the shapes of bodies are known arms out. The line of the shoulders is asked to go there, and all the skin around it follows as a thin
  plate would, by the least bending there is (`sheet`, conjugate gradients on the triangles themselves): no step, no ridge, wherever the line had to go.
- **It is one skin.** Where the skin of the head ends, it lies on the body's within a quarter of a millimetre, looks the same way, and is of the same pigment, the same blood and the same grain.
- **Its joints are where those of people are, and its arms hang from them.** The end of a shoulder is as high as it is on people of that height. That is how a body is made and not a turn of its
  collarbones (`Shape::low`): the body that was measured has them at the lowest they go, and turned further its armpits caved in. An arm hangs as far out as the muscles under it push it, a forearm
  as near to the hip as a hand lets it. The skin goes with its bones as it was measured to; over a collarbone, where it slides, it passes from one to the next little by little (`Frame::eased`).
- **Its flesh answers to its joints** (`flesh`). Between two bones that turn, a skin that each carries for a part is their mean, and thinner than either: an armpit hollows, a knee loses its point, a wrist
  is wrung like a cloth — by 8 to 40 mm for one point in a hundred of those that move. How far the skin of people is from that mean was measured on a model learnt from scans, over three thousand
  poses, joint by joint; what is kept is two to thirteen shapes for each of nineteen joints, and how much of each there is for a turn: a polynomial of it, of the fourth degree. On the
  poses that were kept apart to judge, the same point is then off by 0.3 to 7 mm. A knee answers only to its own hinge; and a joint that is turned further than people do has the flesh of one that
  is bent as far as they do.
- **Its blood and its sun are not even.** Knees, elbows, knuckles, hands and feet are redder than a belly; arms, the top of a chest and lower legs are darker than what cloth covers; a net of small vessels
  shows through a fair skin (`limbs::paint`). Near the neck all this fades: the skin goes on with that of the head.
- **Its hands hang** as hands do: a palm to the thigh, fingers drawn in one more than the other, a thumb along the first of them. Fifty-three joints move it.

### What it wears

Shirts and trousers are cut in flat pieces to its measures, sewn on it, and fall (`cut`, `drape`). What is worn close (`close`) takes the least area there is over the skin.

`living_thread` draws a cloth as what it is made of. A knit is one thread that goes from loop to loop: its curve is followed, over and under the loops of the next rows; a denim and a
twill are threads that go over three, or two, and under one. How far the cloth is drawn out — the length worn against the length cut — opens the loops and thins what covers.
`living_cloth_light` lights the fibres, not a surface: each throws light back along a cone around it, and what goes in comes out dyed and spread (Sadeghi and others, 2013). Past the
distance where a pixel is wider than a loop, their mean is drawn.

### As it lives

A file holds a body in one pose. What it does out of it is told in `extras.this.live`, on 14,900 points of its skin (`live`): what its flesh does as each joint turns, and the ways it can go —
`heavier`, `lighter`, `stronger` — each solved as another body of the same person, with its own skeleton. Every other point, of its skin or of what it wears, says which three of those it goes with
(`_LIVE`). An engine asks `Live::moved` once an image; its graphics card does the rest (`gpu::MOVE`). Nothing is made again, and nothing of it is a film: any pose, any mix of the ways, at any time.

- What of a head no point of the body says — cheeks, the underside of a chin — is among its expressions, under the name of the way (`way heavier`).
- The light that a limb takes from another is not in the file (`attire::Apart`): a hand hangs by a thigh in the one pose that is written, and its shade would stay there when it leaves. A trunk
  is shaded by itself and the legs, an arm by itself, a leg by itself and the trunk; the rest is for the engine, image by image.

## What is worn close

A sports top, a tank top, leggings, cycling shorts and briefs do not fall: they are drawn tight (`close`). Each is cut on the ordinary body along the lines of a pattern — a scooped neck, armholes that go
round under the arm, a waist over the navel —, and carried by who wears it; its edges are then evened along the skin, so that they run smooth on any body. It goes to the mean of its neighbours and never
under the skin, which gives what cloth does: straight over a hollow, back to the breastbone between two breasts that it holds each on its own side. Its elastic sinks into what is soft, that comes up
beside it.

It is laid flat in the pieces it is sewn from (front and back; two for each leg) and painted there with its relief: a fine knit, a band of ribs 2.7 mm apart, a folded edge with two rows of stitches, flat
seams under a zigzag, and creases where cloth has too much of itself — the bend of the hip, behind a knee, at an ankle, at the waist. What a picture is too coarse to tell (a rib of less than three of its
points) is left out rather than told wrong.

- The creases are those of someone who stands: they are in the picture, and do not change as the body moves.
- Two of them can be worn one over the other (a tank top over leggings); a shirt that falls is not laid over a tank top.

## In a scene of this-3d

```json
{ "seed": 7, "sex": "woman", "age": 31, "for": "scene", "says": "Bonjour." }
```

`"for": "scene"` writes a person that the [asset catalogue](asset-catalog.md) of this-3d admits as it is, with the profile `three-position-morph`, and that a SceneV2 node
shows: the same face, body and clothes, made light.

| | close file | for a scene |
|---|---|---|
| Triangles | about 280,000 at its lightest | 60,000 to 80,000 |
| Weight | 21 MB at its lightest | 6 to 8 MB |
| Expressions | sixty, in whole steps (an extension) | eight, in reals; core glTF only |
| Hair | points that an engine grows into strands | ribbons of triangles, on the head |
| Pictures | JPEG | PNG, 512 points |

- Its triangles are folded away an edge at a time (`less`), the cheapest first; the vertices that stay are those that were there, with their own joints and expressions, and
  the bound of a surface does not move.
- The eight: `jaw-open`, `mouth-close`, `mouth-round`, `mouth-smile`, `mouth-frown`, `eye-blink`, `brow-up`, `brow-down`. Each clip is told again with them (`stage::GROUPS`).
- One hair in several is drawn, and wider; stubble is thinned and not widened; the down is left out. Long locks are led over the garment where they would be under it.
- `picture` and `strands` are refused: it has its own.

```js
const catalog = await createAssetCatalog([{id: 'someone', sha256, license, provenance, bytes}], {}, POSITION_MORPH_PROFILE);
const built = await buildSceneV2WithAssets({version: '2', nodes: [{id: 'one', asset: 'someone'}]}, {assetCatalog: catalog});
const {root, clips} = built.assets.get('one'); // play a clip with a three.js AnimationMixer
```

### The one a scene is about

`"for": "lead"` writes a person that the eye comes near: the same form (triangles, eight expressions, core glTF), with 170,000 triangles, pictures of 2,048 points in JPEG, what each point of an eye sees
(`_SEEN`), its brows and its lashes hair by hair, going with the face, and **each of the hairs of its head**. It weighs 16 to 21 MB and takes about a minute on two processor cores. It is over what the asset catalogue admits; an example such as Nadir reads it itself.

The hairs are in `extras.this.meches` of the mesh called `hair`, whose ribbons stay for a reader that does not know them. There is one set for long hair and one for short:

| key | what it is |
|---|---|
| `noeuds` | how many points a hair has: 20 when it is long, 5 when it is short |
| `points` | an accessor (`VEC4`, 16 bits): the points of each hair, from its root, as parts of a cube; then how much of the sky each sees through the others |
| `de`, `grand` | the corner and the side of that cube (metres, in the frame of the mesh) |
| `teintes` | an accessor (`VEC4`, 8 bits): the square root of its colour, and its width in parts of 0.3 mm |
| `vaut` | how many hairs of the head each stands for |

They are in no order: the first thousand are as fair a sample as all of them. So a reader draws as many as it can tell apart — from afar fewer and wider, so that they hide as much — and what they cost
goes with how large the head is on the screen. The skin under them is shaded by what they hide of the sky (its occlusion picture), and hair that meets a shoulder or a strap bends over it.

What it loses, and what is not there yet:

- **A scene holds three of them** (four with little hair): a SceneV2 admits 240,000 vertices of assets, and charges each node anew. A crowd is not made this way.
- The two sides move together (a wink closes both eyes a little), the inner and outer brows too, and the tongue does not move: speech reads less well on the lips.
- Hair is flat ribbons with no transparency: from near, its root and its ends are hard. It does not sway.
- It is drawn by the Three scene alone. The native renderer and the virtual geometry of this-3d take no expression, no hair and no skin yet.
- A lit skin is that of glTF: nothing of the light that goes through it, of its pores or of the wet of an eye.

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
papillae, enamel, how flesh, wet balls and hairs answer to a light — and `gpu::MOVE` the compute program that moves the skin and its hair: of a hair, which does not bend, it says only how it has moved (three rows of four numbers), and a vertex stage applies that to the points of the file. They belong to no engine: every name
begins with `living_`, and they ask for one function, that reads a noise. With `default-features = false` the crate is those three texts, the folds of a face
(`folds`) and what makes a body live (`live`), and depends on nothing.
`this-game` draws with them.

## What it does not do

- Its clothes are not right on everyone: a little skin still comes through some collars, trousers swell at the hips and pinch at the knees, and shirts have few folds.
- Cloth does not move by itself: it follows the joints. Its threads are lit, but no light goes through a cloth from behind.
- What its flesh does was learnt on one ordinary body, with no muscle that pulls: a strong arm that bends does not swell more than another, and fat does not sway.
- The ways of a body are straight lines from one to another: half of the way to `heavier` is halfway between two solved bodies, not a body solved there. Its colours, its pores and its veins do not
  change on the way, and there is none yet for age.
- A foot is the joint that is told worst: up to 6 mm off for one point in a hundred.
- Its legs part about a hundredth lower than on people, and its navel is up to four hundredths too high on the heaviest.
- The survey is of soldiers of 17 to 58: older, heavier or thinner people are what its lines say when they are carried on, not people who were measured. An arm that was measured
  bent and hard is taken for 7 % less when it hangs, by estimate.
- Bodies have no hair below the neck, and are shown in underwear at the least.
- A close file weighs 50 to 75 MB and takes about two minutes on two processor cores to make; one for a scene weighs 6 MB and takes about 45 seconds. Nothing yet makes one light
  enough for a crowd.
- In a reader that does not know `extras.this`, hair is flat lines one pixel wide, without the down, and an eye is painted: brows and lashes look harder than they should.
- Nobody under eighteen: the faces of the model are those of adults.
- Text is read by rules, for lips: a name, an abbreviation or a word that breaks them is read wrong. Two languages.
- The folds of an expression are those of its shape: the skin does not wrinkle more finely where it moves.
- On two processor cores: about 40 MB and a minute and a half for a face seen from a hand away (`picture` 4096), 19 to 24 MB and half a minute for a conversation (2048).

| Backend | Level |
|---|---|
| Native (Rust) | verified: `cargo test --release -p this-3d-people` |
| Asset catalogue and SceneV2 rules (Node) | a person for a scene: admitted, checked by CI (`scripts/check-person-in-scene.mjs`) |
| Drawn by a scene of this-3d | tried by hand in Chromium with a software renderer; no browser test in CI |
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


## Nadir lead face and hair

The Rust generator writes the self-contained lead GLB with `"for":"lead"`.
The embedded lead uses GLTFLoader, a dressed skeleton and authored facial
animations. Each eyelash root follows a triangle of the moving eyelid.
The five upper and three lower rows use the anatomical ranges reported by
[Aumond and Bitton](https://pmc.ncbi.nlm.nih.gov/articles/PMC6147748/).
The shafts rotate about these follicles, including at a partial blink.
The closed upper lid uses a local least-squares surface fit constrained
at its margin. The eye socket blocks illumination of the back of the lid.
The alae and other thin tissue still use their measured transport paths.

[Face refinement](../web/presentation/people-face-relief.js) interpolates
the surface and expression displacements on curved edges at load time.
Normals and lash attachments are resolved before packing two ranges into
a single index buffer. A 220 mm head switches to the coarse range below
82 pixels and returns to the fine range above 104 pixels. This does not
change the actor's pose or replace any skin texture.

[Facial folds](../web/presentation/people-folds.js) evaluate a height
in mm in the same rest chart for depth, colour and shadow. The fragment
gradient accounts for that height once. Fine pores use bind coordinates,
with smaller, less prominent openings at the eyelids. A second dielectric
lobe represents the oily film on the cheekbone, forehead and nose.
The optional fifth argument of `shade` is the tangent of the light's
angular radius (0 by default). For broad sources the penumbra depends
on the blocker distance measured in the existing head shadow map.

[createPeopleHair](../web/presentation/people-hair.js) reads
`extras.this.meches` from the mesh named `hair` before the first pose. Await
`ready`, then call `update(camera, viewportHeight, seconds, avatar)` after posing the bones.
Call `dispose()` before releasing the GLB. The mesh remains on the Head joint.
Tapered strips sample the original five- or twenty-point curves, colour, diameter
and sky exposure. The groom deposits length into a 64³ density volume
before animation. Its local gradient and transmittance shape the light
return of each lock as the head turns. One instanced draw per group widens a representative subset
as the head shrinks on screen. Under 64 projected pixels the original ribbons
take over, switching back to curves at 80 pixels. Only the directional shadow
camera should additionally enable `peopleHairShadowLayer` (30). It then sees
the ribbons as a shadow proxy while the colour camera draws individual fibres.

Head acceleration and angular velocity drive two damped bending modes
and a torsion mode. Guide length controls tip travel while the roots stay
fixed. Air drag uses world velocity relative to optional `avatar.wind`
in m/s. A stationary treadmill supplies its missing travel as
`avatar.inPlaceSpeed`. The neck and shoulder constraints approximate contact
with the runner's straps. Arbitrary clothes can still intersect a strand.
The shader uses directional, ambient and hemisphere lights. Test with
`node --test web/test/people-hair.test.mjs`.

### Walking a lead in the explorer

With the web dependencies installed and the planet kernel built, run this
from the repository root. Supply the trusted local GLB from the
[this-game profile](https://github.com/this-rs/this-game/tree/codex/nadir-water-game/tools/people-banc).
Generate the GLB and the viewer from the same revision. A lead made before
the introduction of `_DENTAL` remains readable.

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


### Tissue under motion

Lead exports now include the same `THISLIV1` buffer view in
`extras.this.live` as editable bodies. The compact Scene export omits it.
Each `_LIVE` is an unnormalised unsigned short VEC4. The first three
components identify a triangle on the continuous body. The last packs
the first two barycentric weights in the low and high byte respectively.
65535 in the first component means no support. The shoes retain the
original stance solver.

WebGL evaluates the sparse, bounded response to local joint rotations,
updates area-weighted normals and uploads two RGBA float texels per point.
The body, fitted clothing and shadow casters interpolate that field before
skinning. Wrist, elbow, hip and knee creases use bind geometry and current
flexion. Fine lines use local compression. The compact expression channels
combine with per-side facial actions. This approximates the visible response
of soft tissue without resolving each muscle or modelling tissue damage.
Old leads without the field still load. To require the new path, append
`--require-live` to the gait check above.

### Recruitment and secondary motion

New Lead files also carry a buffer view index in `extras.this.tissue`.
Every unsplit point in `THISLIV1` has 16 bytes in the same order.

| Bytes | Interpretation |
| --- | --- |
| 0 | Estimated subcutaneous depth in quarter millimetres |
| 1–2 | Firmness and mobility, UNORM8 |
| 3–7 | Quadriceps, hamstrings, calf, gluteal and upper arm coverage, UNORM8 |
| 8–11 | Bind skeleton joint indices |
| 12–15 | Joint weights, UNORM8, renormalized on read for mobile points |

The walker supplies sole contact, pressure, roll and joint velocities.
Left and right recruitment have distinct rise and release times. Each
group redistributes displacement over its own surface with an area-weighted
zero mean along the normal. Two damped modes follow acceleration at the
weighted centres of the moving regions. Superficial shear favours the tangent
plane. Deeper motion varies with regional cover, firmness and recruitment.
These parameters approximate visual response. They are not measurements of
fat mass, electromyography or a material calibration.

Call `lead.update(camera, height, seconds, avatar)` once per displayed
pose. If a fixed-step controller produces extra poses between draws, call
`lead.sampleMotion(seconds, avatar)` on just those intermediate poses in
chronological order. Only the displayed pose updates the GPU field.
Inspect the exported links and the response to actual gait with
`node web/scripts/check-lead-gait.mjs path/to/lead.glb --require-tissue`.

### Sprint and recovery

Hold **E** while moving on land to sprint. **Shift** still selects the
ordinary run. The optional URL values `fitness` and `power` range from
0 to 1 and default to 0.5. They are independent of body composition.
`createExertion` accounts for actual speed after collisions and for grade.
Oxygen uptake lags demand. Work beyond the aerobic supply consumes the
available reserve, and the oxygen deficit limits the next acceleration.
A stopped walker continues to ventilate and recover. The rate and depth
of breathing drive chest and abdominal expansion. These are gameplay
estimates in SI units, unsuitable for assessing an athlete.

The pelvis rolls towards the supporting side and the lumbar links
counter-rotate. Swing clearance uses the fitted leggings on each side.
The left and right hip, anterior and posterior thigh and two sides of
each calf use separate acceleration samples blended through the joint.
Bind-pose fibre directions control shortening along the surface. The two
calf bellies and medial and lateral quadriceps peak at different heights.
Torso responses follow `avatar.exertion`. A stationary portrait can pass
the recovery state as the sixth argument to `lead.update`.

At load time, one conforming subdivision pass splits edges longer than
17 mm on eligible Lead body and leggings primitives. Each inserted point
uses a cubic boundary between the two tangent planes and interpolates
both tissue links. Additional bone influences are shared across colour
and shadow passes. Very long edges can remain over 17 mm after one pass.
Hair follows moving neck and shoulder volumes fitted to each silhouette.
The volumes approximate the skin and do not resolve individual fibres
against the full skinned triangle mesh.

### Proportions and adult teeth

```json
{
  "for": "lead",
  "seed": 31,
  "age": 36,
  "build": {"chest": 0.3, "belly": 0.2, "thighs": 0.6, "calves": 0.2, "arms": 0.3, "leg_length": -0.5, "arm_length": -0.1},
  "mouth": {"jaw":"oval", "bite":-0.12, "spacing":0.03, "shade":0.34, "translucency":0.78, "care":0.9}
}
```

Three independent composition controls under `build` also accept −1 through 1.
`fat` varies the thickness of the subcutaneous cover. `fat_distribution`
transfers tissue from the hips and upper thighs towards the abdomen and
flanks as it increases. `muscle_distribution` moves volume from the legs
towards the upper trunk and arms. Transfers balance signed volume on the
fitted reference body before clothing and pose changes. The values are
relative controls and do not estimate individual tissue masses in kg.

All seven local build controls range from −1 to 1. Zero preserves the
previous solver result. The existing shoulder, waist, hip, weight and
muscle measures retain their original ranges. Fit the body before cutting
its clothes. See `design::KEYS` for the supported clothing and dimensions.

`mouth.jaw` accepts `oval`, `square` and `tapered`. Positive bite advances
the mandible. Positive spacing leaves gaps and negative spacing crowds
the teeth. Both range from −1 to 1. Shade, translucency and care range
from zero to one. Age and care influence wear and deposit at export.
The renderer does not model disease, tooth loss or primary dentition.

`_DENTAL` is a float VEC4 containing the FDI number, crown height from
neck to edge, local light transmission and surface alteration. All four
are zero outside enamel. The material carries its parameters in
`extras.this.dentition`. The lead mesh reserves a third of its mouth
triangle target for the twelve incisors and canines. Other profiles
keep their own reduction targets.

## Finger joints in close views

The [palm](https://commons.wikimedia.org/wiki/File:Palm%2C_fingers.jpg)
and [back of the same hand](https://commons.wikimedia.org/wiki/File:Hand%2C_fingers_-_back.jpg)
show different paths around each joint. On the palm the middle hinge
often has two diverging grooves, the last hinge one dominant groove.
The back has several interrupted arcs. These are visual references for
variation. Counting lines on one subject cannot establish a population rule.

Broad folds follow the joint frame and bend on the moving mesh in
colour, depth and distance passes. Finer creases contribute to the surface
gradient. The thumb has its own joint layout. The close mesh rounds the
strip between adjacent bones using the posed surface normals. The solver
and the nail support retain their original mesh. The contact signal uses
the nearby palm and other fingers and measures relative closure. It has
no pressure units. The close mesh carries the tissue motion to the ridges.

The first closing cycle of [Leap Motion's recording](https://github.com/leapmotion/leapjs-playback/blob/4ff4b5b3730fcf3c99e14129b76d65cac8ce2651/recorder/recordings/grab.json.lz)
provides relative timing. The two interphalangeal angles in the tracking
data are coupled. The [Ultraleap fist pose](https://github.com/ultraleap/UnityPlugin/blob/08ea531c78d70364ae13d3a02467bbcb6404d582/Packages/Tracking/Core/Runtime/Prefabs/Pose%20Detection/HandPoses/Fist.asset)
provides a separate bend reference. [Thumb motion on video](https://commons.wikimedia.org/wiki/File:Finger-counting_in_Dutch.webm)
shows the thenar contour shifting in projection. These references do
not measure tissue strain in three dimensions.

To inspect a set of exported People profiles and compare the raw
WebGL relief with ridge spacing in contact prints, run from the repo root

```sh
node web/test/people-finger-volume.metrics.mjs /path/to/exports > fingers.csv
THIS_3D_CHROMIUM=/usr/bin/chromium node web/scripts/people-pulp.mjs /tmp/fields
python3 web/scripts/people-ridges.py --check
python3 web/scripts/people-ridges.py --charts /tmp/fields
python3 web/scripts/people-ridges.py --archive CrossMatch_Sample_DB.zip
```

Volume is measured from the cut at digit coordinate 1.62 to the tip,
before GPU displacement. It still decreases on closure. The optional
[CrossMatch sample](https://www.neurotechnology.com/download/CrossMatch_Sample_DB.zip)
uses the first impression of each finger at 500 ppi. Compare in-plane
spacing and orientation only. A contact image cannot validate ridge height.

### From the metacarpals to the visible surface

A power grip rolls the proximal phalanges into a converging fan. The thumb
crosses after the fingers have gathered. Its pad and shaft are checked
against the curled index and middle fingers. In the live solver, relative
bone rotations raise the thenar and hypothenar eminences and the dorsal
extensor tracks in each wrist frame. The palm yields near the estimated
tips before triangle area and strain projection. This is a reduced model
of tissue motion. Individual muscles and their forces are not resolved.
The visible close mesh rounds the two adjacent rings at the hinges. The
nail fit rechecks the actual support after tilting a rigid plate, limiting
a second correction when a probe has crossed onto a steep flank.

Skin and keratin share a view-space approximation of the solid angle
blocked by the posed hand. It drives ambient visibility and a directional
estimate per light. Transmission uses the measured bind thickness with
a local compression correction, an effective skin IOR of 1.4 and a
two-term RGB attenuation. This slab approximation does not trace curved
paths or multiple scattering inside the hand.

Whorls turn around two offset cores. The phase accumulates one rotation
at each end of a bent finite axis, after the spacing perturbation. The
`--charts` check reports radial alignment before and under load. It searches
for a common centre across three full annuli from 0.77 to 3.54 mm and
flags a score above 0.8. This visual regression threshold separates the
synthetic circular controls from open loops. It is not a classification
rule for human fingerprints.
