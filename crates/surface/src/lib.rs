//! A surface made of layers, and what becomes of it when it is pressed or pulled. A skin, a bark, a coat of paint, a mud that dries: a layer that is stiffer than what is under
//! it folds when it is pressed, at a distance its own thickness sets, and tears when it is pulled. Under it lies another, and in it another still: it is the same law at each
//! thickness, and the same question to the same solver (`this_inert_generator::descent`), asked again of what the thicker folds have left.
//!
//! Nothing here knows what the surface is of. The host lays it flat (`sheet`), says what moved it and how much of that stays (`load`), and of which layers it is made
//! (`folds`); it reads back a height.
//!
//! See `docs/surface.md`.

pub mod folds;
pub mod load;
pub mod sheet;

pub use folds::{Ask, Fold, Folds, Layer, fold};
pub use load::{Load, Tensor, Way};
pub use sheet::Sheet;
