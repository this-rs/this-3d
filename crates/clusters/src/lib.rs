//! A surface of any number of triangles, cut into clusters and levels, so that a view draws what its pixels can show and nothing
//! else. See `docs/virtual-geometry.md`.

mod build;
mod cluster;
mod geometry;
pub mod gpu;
mod pack;
mod partition;
mod simplify;

pub use build::{Cluster, Clusters, Options, Refused, Source, Told};
pub use cluster::{MOST_TRIANGLES, MOST_VERTICES};
pub use geometry::{P, Sphere, nearest};
pub use pack::{CHILD, CLUSTER, DEEPEST, EDITION, HEAD, LEAF, MAGIC, Packed, Parts, WIDE, fold, unfold};
pub use partition::{Graph, split};
