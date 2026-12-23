//! Liquids that wet and soak: a film that runs down a tray, a porous coupon that
//! drinks it, the two joined so that every drop is somewhere, and the film
//! handed to a renderer.
//!
//! These are the native twins of `web/src/thin-film.js`,
//! `web/src/porous-coupon.js`, `web/src/coupling-sides.js` and
//! `web/presentation/film-scene.js`: they read the same documents, refuse the
//! same ones with the same words, and find the same bits. Nothing here calls a
//! function whose last digits depend on the platform.

pub mod coupon;
pub mod math;
pub mod scene;
pub mod sides;
pub mod thin_film;
pub mod tray;
