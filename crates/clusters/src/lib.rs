//! A surface of any number of triangles, cut into clusters and levels, so that a view draws what its pixels can show and nothing
//! else. See `docs/virtual-geometry.md`.

mod cluster;
mod cook;
mod geometry;
#[cfg(feature = "glb")]
pub mod glb;
pub mod gpu;
#[cfg(all(feature = "glb", feature = "pictures"))]
mod images;
mod pack;
mod partition;
pub mod pictures;
mod simplify;
mod skin;
pub mod waves;
mod weld;

pub use cluster::{MOST_TRIANGLES, MOST_VERTICES};
pub use cook::{Options, Told, cook};
pub use geometry::{P, Sphere};
pub use pack::{
    CHILD, CLUSTER, DEEPEST, EDITION, EDITION_BENT, HEAD, LEAF, MAGIC, Packed, Parts, WIDE, fold,
    unfold,
};
pub use skin::{Bone, Skin};
pub use weld::{FACETS, Refused, Source};
