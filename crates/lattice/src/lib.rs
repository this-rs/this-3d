//! Ropes, sheets, trusses and cloth as lattices of springs that bend, fold,
//! catch the wind, keep off themselves and tear; and networks that let several
//! solvers exchange what is conserved, and publish together or not at all.
//!
//! These are the native twins of `web/src/spring-lattice.js`,
//! `web/src/coupling-network.js` and `web/presentation/lattice-skin.js`: they
//! read the same documents, refuse the same ones with the same words, and find
//! the same bits. Nothing here calls a function whose last digits depend on the
//! platform: sums, products, quotients and square roots only.

mod lattice;
mod network;
pub mod read;
mod shapes;
mod sides;
mod skin;

pub use lattice::{
    Account, Air, Bend, Broken, Contact, Energy, FORMAT, Input, LIMIT, Lattice, Ledger, Link,
    MAX_BENDS, MAX_FACES, MAX_LINKS, MAX_NODES, MAX_TICK, Momentum, Node, Spec, State, stable_step,
};
pub use network::{
    Bank, Banks, Config, Figures, Law, LinkSpec, NETWORK_FORMAT, NETWORK_UNITS, Network, Quantity,
    Receipt, Scheme, Side, SideState, View,
};
pub use read::{Error, digest};
pub use shapes::{Common, Plane, cloth, rope, sheet, sheet_faces};
pub use sides::{LatticeSide, LatticeView, PointSide, PointView, Strut};
pub use skin::{Skin, SkinOptions, Surface};
