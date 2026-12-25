//! What a graphics processor does with a surface that was cut into clusters, as text: the programs, and the order in which they
//! are given their work. A page carries it out through WebGPU, `crates/clusters-gpu` natively; neither adds anything to it.

/// The passes of a frame, what each is given, and what counts the work of each: JSON, written by
/// `web/scripts/virtual-geometry-frame.mjs`.
pub const FRAME: &str = include_str!("../gpu/frame.json");

/// The WGSL that the programs of the frame are made of, by name.
pub const MODULES: [(&str, &str); 18] = [
    ("common.wgsl", include_str!("../gpu/common.wgsl")),
    ("cull.wgsl", include_str!("../gpu/cull.wgsl")),
    ("triangles.wgsl", include_str!("../gpu/triangles.wgsl")),
    ("pyramid.wgsl", include_str!("../gpu/pyramid.wgsl")),
    ("draw.wgsl", include_str!("../gpu/draw.wgsl")),
    ("light.wgsl", include_str!("../gpu/light.wgsl")),
    ("air.wgsl", include_str!("../gpu/air.wgsl")),
    ("sun.wgsl", include_str!("../gpu/sun.wgsl")),
    ("lamps.wgsl", include_str!("../gpu/lamps.wgsl")),
    ("share.wgsl", include_str!("../gpu/share.wgsl")),
    ("pages.wgsl", include_str!("../gpu/pages.wgsl")),
    ("cast.wgsl", include_str!("../gpu/cast.wgsl")),
    ("burn.wgsl", include_str!("../gpu/burn.wgsl")),
    ("shade.wgsl", include_str!("../gpu/shade.wgsl")),
    ("nine.wgsl", include_str!("../gpu/nine.wgsl")),
    ("around.wgsl", include_str!("../gpu/around.wgsl")),
    ("steady.wgsl", include_str!("../gpu/steady.wgsl")),
    ("show.wgsl", include_str!("../gpu/show.wgsl")),
];
