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
| `age` | 18 to 95 years, that do not pass at the same speed everywhere: flesh that comes down, folds, those of what this face does the most; stains where the sun was, grey, lobes that lengthen |
| `skin`, `blood`, `freckles` | its pigment (0 to 1), how red it is (0.5 to 1.6), 0 to 1 |
| `hair` | `top`, `sides`, `beard` in metres, as long as each hair is; `curl`, `gone`, `grey`, `brown`, `red`, `sun` (how much of it they have in a year) from 0 to 1; `brows`; `style`: `"loose"`, `"afro"` (`top` and `sides` are then how far it stands off the head) or `"locks"`, ropes that are never undone |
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

- on *p*, *b*, *m*, the lips aim to meet. The smile fixture reaches 1.2 mm tolerance (`lips_meet_on_a_p_even_in_a_smile`). Other expressions can miss contact, as measured below.
- on *t*, *d*, *n*, *l*, the tip of the tongue reaches the ridge behind the teeth, however open the jaw (`its_tip_touches_the_ridge_and_never_goes_through`);
- on everything but the *th* of English, it stays behind the teeth (`whatever_it_says_a_tongue_stays_behind_the_teeth`).

### Driving synthesis and playback from one sample cursor

The `make` feature exposes `timed_speech`. A producer supplies a full partition of the clip into `SampledSound` intervals, each
covering `[first, end)` in PCM frames. Include the rests. Keep the original phoneme labels separately because several phones
share a mouth shape. An existing recording can go directly to `SampledPlay::new`.

1. For a new clip, call `Articulation::new(rate, samples, &phones, &feelings, seed)`. It uses the same articulation engine
   as `speech::say` on the shipped model. During a bilabial, the native closure envelope reduces competing mood commands
   to the lips and jaw before speech controls are applied. The model's tongue already follows the jaw. `speech::say` and
   `SampledPlay::new` keep their original response. Use `bind` to retain the synthesis curves.
2. During synthesis, read `at_sample(s)` for each output frame. The eight dimensionless controls and two distances in metres
   are interpolated from the native 30 Hz keys. The signed central gap and horizontal width use the inner lips on
   `Model::shipped()` before skinning. Negative gaps expose overlap. A centre measurement alone cannot establish an airtight seal.
3. Verify the resulting PCM and annotation bytes on the producer side. Pass their digests, frame count and rate in
   `ClipClock` to `bind`. The bridge checks matching dimensions and rejects empty identifiers. Authentication of the pair
   and accuracy of phonetic labels remain producer responsibilities.
4. At the player's consumed PCM frame, read `sound_at_pcm_sample`, `weights_at_pcm_sample` for the full rig in
   `Model::shipped().expressions` order, and `at_pcm_sample` for the eight scene groups, gaze and head. Check the rig names
   before applying weights. Only the full rig carries independent tongue movement. Seeking uses the same absolute key pair.
   The end cursor has a pose and no phone. The release beyond the clip needs verified silent padding.

`cargo test --locked -p this-3d-people --test timed_speech -- --nocapture` compares the projection with directly displaced
landmarks, checks sample boundaries and reports lip contact misses. These checks cover geometric consistency. The native
key rate limits brief gestures, and neither acoustic intelligibility nor device latency is measured here.

### Bilabial contact probe

The original motion adds a held expression to the speech controls. Anger can press the lips through each other
(−5.497 mm at the centre), while surprise can leave them open (+2.189 mm). At the midpoint of each `Shut`, the tests
count one miss if any checked vertical separation reaches 1.2 mm in absolute value. They use the full rig at the
sample cursor. Both conditions use identical input intervals, seeds and feelings. No vertex edits are applied.

| Probe on the shipped model | Original | Bilabial priority |
|---|---:|---:|
| Centre, 48 kHz, seed 31, 11 feelings at full intensity, 40/75/120/190 ms, Rest/Open/Shut/Open | 20/44 | 0/44 |
| Three inner lip pairs, held-out 22,051 Hz, seed 907, two mood mixtures, four sets of neighbours, 33/89/154 ms | 24/24 | 2/24 |
| Worst absolute separation on the held-out cases | 4.023 mm | 1.565 mm |

Both residuals occur on Round/Shut/Thin at 33 ms per sound. Joy with surprise gives 1.565 mm and anger with tenderness
gives 1.556 mm. The held-out test limits regression at the observed error level. It does not certify closure.

```sh
cargo test --locked -p this-3d-people --lib speech
cargo test --locked -p this-3d-people --test timed_speech -- --nocapture
cargo clippy --locked -p this-3d-people --all-targets -- -D warnings
cargo check --locked -p this-3d-people --target wasm32-unknown-unknown
cargo check --locked -p this-3d-people --no-default-features --target wasm32-unknown-unknown
```

## How it is made

The topology, the mean head, its hundred ways of differing and fifty-five of its expressions are those of ICT-FaceKit (MIT, USC Institute for Creative Technologies:
[`NOTICE.md`](../crates/people/data/NOTICE.md)); sixty-four of the hundred are kept, in 4.3 MB. What a mean of faces wears away is put back:

- **an ear** is a plate of cartilage, bent through its folds. Each fold — the groove under the rim, the inner fold and its fork, the three-cornered pit, the bowl and the root
  that crosses it, the bump, the notch, the lobe — is a line in space, drawn for this person; the plate that goes through them all and bends least is the solution of a
  linear system of 8,320 unknowns (conjugate gradients, a tenth of a second);
- **a lid** rests on the ball, closes on it and never goes through it, on any face. At rest the upper one covers the top of the iris and the lower one touches it: white over or under
  an iris is a stare. A fold is carved over it, deep on some, hardly there on others;
- **an eye** has its own years (`years::eye`, `eyes::Life`): it ages where the lids leave it open. The white turns yellow, most by the nose where the cornea throws the light that comes
  from the side; its vessels show; lipids draw a pale thread in the edge of the cornea, less than a millimetre wide and that lets the iris through, above and below first, on most people of
  eighty and not on all; the iris loses its colour and its fibres their contrast, and its dark edge fades; the pupil opens less, and the lens gives back some of the light. The ball goes back in its orbit and its lids with it; the upper one comes down, the lower one away; half of the lashes
  go, and some of those left are grey. An engine draws it with `living_eye_seen`, from `extras.this.oeil.vecu`;
- **its two halves** are less than a millimetre apart, as those of people are. The twelve ways of the model that are only of one side against the other (`genes::LOPSIDED`) are
  drawn at less than half of what the scans vary by, and the others at three quarters: what is far from everyone at once in many ways is an odd face, and a sheet can ask for it;
- **a skin** is painted from what lies under it: melanin, blood, the light that comes through, pores where a face has them, whose places are this person's own;
- **its years** do not pass at the same speed everywhere. A body is told as places that hold places (`years`: head, cheek, over the jaw, the ligament that holds it; body, arm, forearm,
  hand), each with what it goes through that the one around it does not: sun, movement, how thick its skin and its flesh are, how firmly it is held. One law makes of it how old that very
  place is. So a nose is older than what is under its chin, a hand than a thigh, less so under a dark skin, and one side a little more than the other;
- **its flesh comes down** as it loses its tone, and no jowl or bag is drawn (`age`): it hangs under its own weight between the ligaments that sew a face to its bones
  ([what hangs](surface.md#what-hangs)). A cheek gathers over the line of the mouth, a jowl behind the ligament of the jaw, a bag over the rim of the orbit, a brow on its lid; a temple
  and what is under a cheekbone go hollow. Each place says too by how much its skin can still give (`years::GIVES`): that of a neck, one thin sheet from the jaw to the chest, a tenth. So it is
  a little too large all the way down, and has no roll at its foot;
- **its lines** are drawn by nobody. Each expression shortens the skin somewhere, which is read off the shapes the face moves by; a person makes some more than others, and more on one
  side (`wear::Habits`); the years of each place add them up, and a skin made of layers folds as any surface does ([surface](surface.md)). A forehead gets its lines, the corner of an eye its rays, a
  neck its rings, and no two people the same. And a skin goes with its flesh: where
  that has gathered it folds, where it was drawn out it folds along what draws it, and all around, by as much as it was worked, it is too large and crumples, finely and more and more. An
  old skin keeps the most of its finest folds: that is what makes it look worn, more than a few deep lines;
- **a tongue** has five shapes of its own, of constant volume or nearly;
- **hair** grows on triangles: short, a strand each; long, or curly, point by point, along locks that a field of distances keeps out of the head. A few hairs in a hundred leave their lock,
  fewer stand off the whole of it.
  - *How it coils* (`coil`) is one spring: bent as it grows, drawn out by what hangs under each of its points. The same law gives waves that are flat near the root and deep at the tip,
    ringlets, and coils so tight that their weight is nothing and that look a third as long as they are. A hair has five or six points to a turn, 9 to 132 in all; the more it has, the fewer
    and the wider they are, and each stands for several.
  - *How it is worn*: loose; combed out and cut round; or wound into ropes (`ropes`). How many ropes a head has room for is a question for the solver
    ([`strew`](surface.md#what-has-room)); as thick as the hair of their section makes them, they fall until they rest on the head, on the shoulders and on one another, and none goes
    through another. What no head can wear — hair that hangs straight combed out into a ball, ropes a finger long — is refused, or made to coil where a sheet asks for it. What would fall
    on the brow is combed back, no more than it takes, and what is beside it goes with it. Each way to wear it is a cutting
    ([`hairdo`](boutures.md#une-coiffure-sur-plusieurs-têtes)): the same one through the years, or a crowd where no two are alike.
  - *What it is along its length* (`fibre`): two pigments, brown and red, by what each takes of the light. The tip is years older than the root: the sun has taken more of its brown, which
    goes through copper to gold; its scales have lifted, so that it bends light less (from 1.55 down to about 1.48) and shines less and wider; and a hair that turned white two years ago is
    still dark further down. A white one has no pigment, and light goes through it.
  - *What the years do to it* (`hair::Crown`), root by root: temples turn first, the nape last. A man's hairline goes back and leaves down, not bare skin; a woman's keeps its line and thins
    from the parting; hairs are at their thickest at forty. The outer part of a brow goes, a few of a man's grow long.

![A woman of 80, a man of 84, a woman of 74, a man of 68](people-ages.jpg)

![Ringlets, an afro, locks; hair that the sun bleached; tight coils at 48; an afro at 70](people-hair.jpg)

Drawn on a processor with the light formulas of `gpu`, outside any engine.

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
| `noeuds` | how many points a hair has: 20 when it is long, up to 36 when it coils, 5 when it is short |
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
draws a single dot of each set), and, under `extras.this.oeil`, the colour of the iris, what the years did to it (`vecu`: `blanc`, `vaisseaux`, `anneau`, `bord`, `fane`, `pupille`,
`trouble`, `taches`, which are `white`, `vessels`, `ring`, `rim`, `faded`, `pupil`, `haze` and `stain` of `LivingSight`) and the attribute (`_SEEN`) that says what each point of an eye sees.

Long hair has as many points each (`extras.this.noeuds`), and at each of them, beside its colour and its width (`_COULEUR`), how it takes light (`_FIBRE`, four bytes from 0 to 1): how much
it bends it (1.4 to 1.6), how worn it is, how much goes through it, and the chance of that hair, the same all along. `living_hair_lived` reads them; `living_hair_deep` draws a new hair, as
before.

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
- The lines of a skin are those of a face at rest: they do not deepen while it smiles. (`living_folds` still draws those of an expression at the same places for everyone.)
- What each place of a body goes through (`years`), how much of each expression stays and how much later that shows under a dark skin are orders of size, from what anatomy says, set by
  eye beside photographs and not measured on people of each age.
- Hair does not know it is cut: every head is combed the same few ways, the ears go through what covers them, and there are no braids, no buns and no fringes. A scene gets ribbons that go
  the way of the locks, without their coils.
- How fast the sun takes a pigment, how much a worn scale changes the way light bends, and how many of a hundred turn grey at each place are orders of size, set by eye.
- An eye ages as most do: no cataract, no illness of any kind, and nothing of what glasses or a surgeon change.
- Only the flesh of a head comes down. That of a body thins and stains its skin with age, and does not hang; its breasts do, by another law.
- On two processor cores: about 40 MB and a minute and a half for a face seen from a hand away (`picture` 4096), 19 to 24 MB and half a minute for a conversation (2048).

| Backend | Level |
|---|---|
| Native (Rust) | verified: `cargo test --release -p this-3d-people` |
| Asset catalogue and SceneV2 rules (Node) | a person for a scene: admitted, checked by CI (`scripts/check-person-in-scene.mjs`) |
| Drawn by a scene of this-3d | tried by hand in Chromium with a software renderer; no browser test in CI |
| Graphics processor | the three texts are validated by naga; drawn by `this-game` on Vulkan |
| Making one in a browser or in Node | absent |

See [retained native sewn cloth state](people-cloth-state.md) for the optional Portrait physical record; its runtime consumer is not yet qualified.
