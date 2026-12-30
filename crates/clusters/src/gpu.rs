//! What a graphics processor does with a surface that was cut into clusters, as text: the programs, and the order in which they
//! are given their work. A page carries it out through WebGPU, `crates/clusters-gpu` natively; neither adds anything to it.

/// The passes of a frame, what each is given, and what counts the work of each: JSON, written by
/// `web/scripts/virtual-geometry-frame.mjs`.
pub const FRAME: &str = include_str!("../gpu/frame.json");

/// The WGSL that the programs of the frame are made of, by name.
pub const MODULES: [(&str, &str); 54] = [
    ("gi_ledger.wgsl", include_str!("../gpu/gi_ledger.wgsl")),
    ("gi_path.wgsl", include_str!("../gpu/gi_path.wgsl")),
    ("gi_v2_frame.wgsl", include_str!("../gpu/gi_v2_frame.wgsl")),
    ("common.wgsl", include_str!("../gpu/common.wgsl")),
    ("down.wgsl", include_str!("../gpu/down.wgsl")),
    ("cull.wgsl", include_str!("../gpu/cull.wgsl")),
    ("triangles.wgsl", include_str!("../gpu/triangles.wgsl")),
    ("pyramid.wgsl", include_str!("../gpu/pyramid.wgsl")),
    ("borne.wgsl", include_str!("../gpu/borne.wgsl")),
    ("draw.wgsl", include_str!("../gpu/draw.wgsl")),
    ("matter.wgsl", include_str!("../gpu/matter.wgsl")),
    ("light.wgsl", include_str!("../gpu/light.wgsl")),
    ("stone.wgsl", include_str!("../gpu/stone.wgsl")),
    ("air.wgsl", include_str!("../gpu/air.wgsl")),
    ("sun.wgsl", include_str!("../gpu/sun.wgsl")),
    ("lamps.wgsl", include_str!("../gpu/lamps.wgsl")),
    ("share.wgsl", include_str!("../gpu/share.wgsl")),
    ("pages.wgsl", include_str!("../gpu/pages.wgsl")),
    ("cast.wgsl", include_str!("../gpu/cast.wgsl")),
    ("burn.wgsl", include_str!("../gpu/burn.wgsl")),
    ("pictures.wgsl", include_str!("../gpu/pictures.wgsl")),
    ("ask.wgsl", include_str!("../gpu/ask.wgsl")),
    ("open.wgsl", include_str!("../gpu/open.wgsl")),
    ("plain.wgsl", include_str!("../gpu/plain.wgsl")),
    ("press.wgsl", include_str!("../gpu/press.wgsl")),
    ("spread.wgsl", include_str!("../gpu/spread.wgsl")),
    ("dressed.wgsl", include_str!("../gpu/dressed.wgsl")),
    ("shade.wgsl", include_str!("../gpu/shade.wgsl")),
    ("sorts.wgsl", include_str!("../gpu/sorts.wgsl")),
    ("sort.wgsl", include_str!("../gpu/sort.wgsl")),
    ("near.wgsl", include_str!("../gpu/near.wgsl")),
    ("gather.wgsl", include_str!("../gpu/gather.wgsl")),
    ("unfold.wgsl", include_str!("../gpu/unfold.wgsl")),
    ("meet.wgsl", include_str!("../gpu/meet.wgsl")),
    ("glow.wgsl", include_str!("../gpu/glow.wgsl")),
    ("leave.wgsl", include_str!("../gpu/leave.wgsl")),
    ("guess.wgsl", include_str!("../gpu/guess.wgsl")),
    ("guide.wgsl", include_str!("../gpu/guide.wgsl")),
    ("walk.wgsl", include_str!("../gpu/walk.wgsl")),
    ("cells.wgsl", include_str!("../gpu/cells.wgsl")),
    ("follow.wgsl", include_str!("../gpu/follow.wgsl")),
    ("back.wgsl", include_str!("../gpu/back.wgsl")),
    ("corner.wgsl", include_str!("../gpu/corner.wgsl")),
    ("hit.wgsl", include_str!("../gpu/hit.wgsl")),
    ("glance.wgsl", include_str!("../gpu/glance.wgsl")),
    ("shine.wgsl", include_str!("../gpu/shine.wgsl")),
    ("forget.wgsl", include_str!("../gpu/forget.wgsl")),
    ("settle.wgsl", include_str!("../gpu/settle.wgsl")),
    ("nine.wgsl", include_str!("../gpu/nine.wgsl")),
    ("around.wgsl", include_str!("../gpu/around.wgsl")),
    ("steady.wgsl", include_str!("../gpu/steady.wgsl")),
    ("eye.wgsl", include_str!("../gpu/eye.wgsl")),
    ("look.wgsl", include_str!("../gpu/look.wgsl")),
    ("show.wgsl", include_str!("../gpu/show.wgsl")),
];

/// Explicit opt-in smooth dielectric helper. It is not in the ordinary
/// frame's `MODULES`: the existing first-opaque-hit passes cannot admit water.
/// A transport-capable pipeline must link it with its geometry provider.
pub const OPTICAL_BOUNDARY_V1: &str = include_str!("../gpu/optical_boundary_v1.wgsl");
