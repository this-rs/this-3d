# People sewn cloth: retained native drape state

The render mesh of a garment is not its physical pattern. The same native
cloth point may have several render ranks at a UV seam; the five turned hem
rows include three inner strips at different offsets. Skin weights and normalized
texture coordinates alone cannot establish metric rest lengths, sewn edges,
friction, layer stiffness or the state that created a fold.

The existing native cut and drape path remains the producer. During the
existing static dressing, keep the original pins (previously consumed),
the sewn cloth state, exact Stuff material and deterministic hinge memory.
`Drape::history` captures the post-step speeds and each hinge identity and
memory; `Drape::resume` rebuilds derived constraints from the actual flat
pattern and refuses changed hinge identity or incompatible state. It is not
a solver based on inferred render rest lengths.

`fabric::finish_retained` is the same native finish calculation with an
additional render-point map in rank order: physical cloth point, panel,
flat and normalized UV coordinates, outer or one of five hem rows.
`fabric::finish` takes one more argument: what the garment falls over, which it
follows. `Record::surface_on` lays the three inner strips of a hem under the
cloth where that cloth is (`fabric::inside`, the one rule for both), on a new
set of native cloth points, refusing topology or flat-pattern changes. This does not mutate UVs,
indices, textures or skin bindings. It is not a second cloth solver.

The optional GLB Portrait primitive metadata `extras.this.cloth` reports
status and schema (`THISCLT2`) and a bufferView when retained. It is a
compressed, versioned record with exact native pattern, Stuff, dynamic
speeds, hinge memory, pins, panel and cut data, render correspondence and
the final exported bind positions/normals plus cloth-to-export translation.
(`THISCLT1` had four hem rows, and strips that went straight in: they came out
wherever a cloth goes round. It is refused, not read as the other.)
The final bind geometry is separate because the native neckline
accommodation and grounding occur after the physical garment is made.
Its difference is not a dynamic displacement law. The producer explicitly
refuses a rank/UV mismatch or a state outside the size bounds instead of
claiming it retained an inconsistent garment. The stage/scene decimated
variants retain their existing contract, without this optional state;
close-fitting garments and shoes follow their own native producers and
are not silently assigned sewn drape data.

An existing public generated adult test checks sewn top and trousers'
bufferViews, physical state identities, each exported POSITION/NORMAL/UV
rank and hem entries. A separate generated 247-vertex Jersey fixture uses
the existing native XPBD contact, stretch and hinge constraints. The same
cut and compressed anchors are used for a rigidly compressed control, a
native no-contact control and native contact redrape. The contact solve
creates measured fold geometry without replacing the mesh. The tests also
round-trip the state and check bit-exact continuation after retained hinge
memory, duplicate UV ranks, and explicit hem-row correspondence.

These are a generator/export retention contract and synthetic material
contact witness. They do not prove a rendered interactive garment, real
human pose contact, continuous cloth-body collision, physical calibration,
skin/cloth or cloth/cloth self-collision, dynamic fitting of the close
garment path, or a particular private character. The make feature hosts
the current native decoder; a render/runtime consumer must explicitly
use the same verified record and coordinate transforms without skinning
already-posed cloth a second time, update actual constraints and pins, and
qualify its own native scene. The contract is not permission to change
any scene or to overwrite an existing garment.
