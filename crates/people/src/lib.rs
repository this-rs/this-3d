//! People: any number of them, each their own, on one topology that speaks and shows what it feels.
//!
//! A sheet says who is wanted (`design`), and leaves the rest to the draw (`genes`). Among all the faces there are, the solver picks the nearest one that is all that is
//! asked and is anatomically sound (`fit`). Then it is made: its skin (`surface`, `relief`, `skin`), its ears, a plate of cartilage bent through its folds (`ear`), its eyes, its
//! mouth with its teeth and a tongue that articulates (`mouth`, `tongue`), its hair (`hair`, `locks`). It speaks a text (`speech`) and feels (`mood`). `glb` writes it all in a
//! file, and `gpu` holds the programs a graphics card draws it with.
//!
//! See `docs/people.md`.

#[cfg(feature = "make")]
pub mod age;
#[cfg(feature = "make")]
pub mod attire;
#[cfg(feature = "make")]
pub mod body;
#[cfg(feature = "make")]
pub mod cut;
#[cfg(feature = "make")]
pub mod design;
#[cfg(feature = "make")]
pub mod drape;
#[cfg(feature = "make")]
pub mod ear;
#[cfg(feature = "make")]
pub mod eyes;
#[cfg(feature = "make")]
pub mod fabric;
#[cfg(feature = "make")]
pub mod fit;
pub mod folds;
#[cfg(feature = "make")]
pub mod frame;
#[cfg(feature = "make")]
pub mod genes;
#[cfg(feature = "make")]
pub mod glb;
pub mod gpu;
#[cfg(feature = "make")]
pub mod hair;
#[cfg(feature = "make")]
pub mod less;
#[cfg(feature = "make")]
pub mod limbs;
#[cfg(feature = "make")]
pub mod locks;
#[cfg(feature = "make")]
pub mod matched;
#[cfg(feature = "make")]
pub mod model;
#[cfg(feature = "make")]
pub mod mood;
#[cfg(feature = "make")]
pub mod mouth;
#[cfg(feature = "make")]
pub mod muscles;
#[cfg(feature = "make")]
pub mod neck;
#[cfg(feature = "make")]
pub mod noise;
#[cfg(feature = "make")]
pub mod person;
#[cfg(feature = "make")]
pub mod rays;
#[cfg(feature = "make")]
pub mod relief;
#[cfg(feature = "make")]
pub mod shoe;
#[cfg(feature = "make")]
pub mod skin;
#[cfg(feature = "make")]
pub mod speech;
#[cfg(feature = "make")]
pub mod stage;
#[cfg(feature = "make")]
pub mod surface;
#[cfg(feature = "make")]
pub mod tissue;
#[cfg(feature = "make")]
pub mod tongue;
#[cfg(feature = "make")]
pub mod zones;
