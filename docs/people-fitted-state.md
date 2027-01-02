# Retained fitted garments (diagnostic)
The native `close::put` fitted garment is not `cut::wear` with a sewn rest
metric. Its stationary geometric fit relaxes edge ranks against the support
skin (90 iterations), smooths normals (24), and finds constrained normal
offsets (160). The new state retains the real ranks and actual final three
point projections. The same native calculations are replayed and used for
a static refit on an independently posed support. Neither a constitutive
tension law nor persistent dynamic fold state is represented here.

What was fitted is then worn with the rest: under a belt it goes in by up to a
centimetre, over a limb that works it is let out by less, and what goes into
trousers is not drawn. `close_fit::Settled` keeps that for each render rank (place,
normal, what it follows) and for each triangle; the writer refuses a garment that
is worn more than 18 mm (`SETTLES`) from where it was fitted. What is worn presses
nothing of a body any more: `pressure` is nought everywhere. (`THISFIT2` bound the
fit itself to the mesh, and had none of this. It is refused.)

A Portrait with a fitted garment emits an optional `extras.this.fittedCloth`
receipt, separate from `THISCLT2`. Its status is retained or refused. The
raw canonical `THISFIT3` bytes are transported as `THISFIT3-PACK1`: one
`THISFS01` compressed support block per exactly equal support within the GLB,
and a separate `THISFG01` garment block. Both have a magic and original
length; the garment also names the raw support digest and insertion byte offset.
The reader limits packed and unpacked blocks to 64 MiB, checks total stream
consumption, output size and zlib checksum, checks independently expected
packed and raw SHA256 digests, and binds exact positions, normals, UVs,
indices, weights and lift. The embedded hashes do not themselves
authenticate a mutable GLB; an independent trusted expected digest is
required. Sharing does not cross a document or use only a hash to decide
byte equality. The original source support remains retained before pressure
and hiding. Existing texture creases remain deterministic native texture
fields; they are not newly claimed to be dynamic wrinkles.

The examples `fitted_witness` and `fitted_pose` generate their own public
synthetic design sheet using the actual People producer. The former
replays the native state, tests invalid inputs, packs each garment and
validates that all original render resources of that SAME generated Person
remain unchanged when retention is enabled. The latter uses actual
`flesh::links`, `live::moved`, `frame::posed` and `frame::carried` on
the generated full skin support, then applies explicit static stress poses.
It counts strict triangle crossings with an independent sampled exhaustive
reference. This is diagnostic only: a full raise can regress and remains
refused. The refit is not applied on the default render/animation path.
There is no claim of photorealism, true tension, continuous contact or
motion, or a historical character identity. Cross-generation source
nondeterminism is a separate issue (not corrected by this patch).
