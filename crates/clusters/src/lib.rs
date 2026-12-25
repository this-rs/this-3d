//! A surface of any number of triangles, cut into clusters and levels, so that a view draws what its pixels can show and nothing
//! else. See `docs/virtual-geometry.md`.

mod cluster;
mod cook;
mod geometry;
#[cfg(feature = "glb")]
pub mod glb;
pub mod gpu;
mod pack;
mod partition;
mod simplify;
mod weld;

pub use cluster::{MOST_TRIANGLES, MOST_VERTICES};
pub use cook::{Options, Told, cook};
pub use geometry::{P, Sphere};
pub use pack::{
    CHILD, CLUSTER, DEEPEST, EDITION, HEAD, LEAF, MAGIC, Packed, Parts, WIDE, fold, unfold,
};
pub use weld::{Refused, Source};
