//! Liquids that wet and soak: a film that runs down a tray, a porous coupon that
//! drinks it, the two joined so that every drop is somewhere, and the film
//! handed to a renderer.
//!
//! These are the native twins of `web/src/thin-film.js`,
//! `web/src/porous-coupon.js`, `web/src/coupling-sides.js` and
//! `web/presentation/film-scene.js`: they read the same documents, refuse the
//! same ones with the same words, and find the same bits.
//!
//! [`water`] and [`channel`] provide typed inputs for shallow water and
//! fully developed viscous flow. The water parity corpus compares the fields,
//! forces, volumes and refusals after every requested step.

// Several lists are walked side by side, by the index that they share in the twin.
#![allow(clippy::needless_range_loop)]

pub mod channel;
pub mod closures;
pub mod coupon;
pub mod film;
pub mod liquids;
pub mod math;
pub mod medium;
pub mod scene;
pub mod shapes;
pub mod sides;
pub mod thin_film;
pub mod tray;
pub mod water;
