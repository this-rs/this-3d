//! A surface made of layers, and what becomes of it when it is pressed or pulled. A skin, a bark, a coat of paint, a mud that dries: a layer that is stiffer than what is under
//! it folds when it is pressed, at a distance its own thickness sets, and tears when it is pulled. Under it lies another, and in it another still: it is the same law at each
//! thickness, and the same question to the same solver (`this_inert_generator::descent`), asked again of what the thicker folds have left.
//!
//! Nothing here knows what the surface is of. The host lays it flat (`sheet`), says what moved it and how much of that stays (`load`), and of which layers it is made
//! (`folds`); it reads back a height.
//!
//! What a surface is of may also hang (`hang`): flesh that slackens comes down between what holds it. And no part of anything has the same lot as the next (`lots`): places hold places,
//! each with what sets it apart. What grows on it takes the places that have room (`strew`).
//!
//! See `docs/surface.md`.

pub mod folds;
pub mod hang;
pub mod load;
pub mod lots;
pub mod sheet;
pub mod strew;

pub use folds::{Ask, Fold, Folds, Layer, fold};
pub use hang::{Hung, hang, outwards};
pub use load::{Load, Tensor, Way};
pub use lots::{Drawn, Lot, Place};
pub use sheet::Sheet;
pub use strew::{Strewn, strew};
