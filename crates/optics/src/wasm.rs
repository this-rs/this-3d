//! One synchronous renderer per standalone, unshared WASM instance.
//! This feature stays disabled for Rust consumers such as the Leptos view.
use crate::Renderer;
use std::cell::RefCell;
use std::ptr::{null, null_mut};

#[derive(Default)]
struct State {
    renderer: Renderer,
    input: Vec<u8>,
    assets: Vec<u8>,
    output: Vec<u8>,
    error: String,
    unrendered: String,
}

thread_local! { static STATE:RefCell<State>=RefCell::default(); }

#[unsafe(no_mangle)]
pub extern "C" fn optics_abi() -> u32 {
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn optics_input(len: usize) -> *mut u8 {
    STATE.with_borrow_mut(|s| {
        s.input.clear();
        if !(1..=524288).contains(&len) {
            s.error = "expected 1..524288 input bytes".into();
            return null_mut();
        }
        s.input.resize(len, 0);
        s.input.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn optics_render(w: u32, h: u32, weight: f32, reset: u32) -> *const u8 {
    optics_render_samples_v1(w, h, weight, reset, 1)
}

/// Optional extension of ABI 1. The original entry point stays single-sample.
#[unsafe(no_mangle)]
pub extern "C" fn optics_render_samples_v1(
    w: u32,
    h: u32,
    weight: f32,
    reset: u32,
    samples: u32,
) -> *const u8 {
    picture(|renderer, source| {
        renderer.render_with_samples(source, w, h, weight, reset != 0, samples)
    })
}

/// Optional extension of ABI 1: a picture with the light that emitting surfaces
/// throw, as [`Renderer::render_with_direct_emissive`] draws it, or with `area`
/// as [`Renderer::render_with_direct_emissive_area`] does. It takes no history.
#[unsafe(no_mangle)]
pub extern "C" fn optics_render_emissive_v1(
    w: u32,
    h: u32,
    samples: u32,
    quality: u32,
    max_secondary_rays: u32,
    area: u32,
) -> *const u8 {
    picture(|renderer, source| {
        let rays = u64::from(max_secondary_rays);
        if area != 0 {
            renderer.render_with_direct_emissive_area(source, w, h, samples, quality, rays)
        } else {
            renderer.render_with_direct_emissive(source, w, h, samples, quality, rays)
        }
    })
}

/// What the scene that was written draws, kept until the next picture; null and why, where it is refused.
fn picture(draw: impl FnOnce(&mut Renderer, &str) -> Result<Vec<u8>, String>) -> *const u8 {
    STATE.with_borrow_mut(|s| {
        let result = std::str::from_utf8(&s.input)
            .map_err(|e| e.to_string())
            .and_then(|source| draw(&mut s.renderer, source));
        match result {
            Ok(pixels) => {
                s.unrendered = s.renderer.unrendered().join("\n");
                s.error.clear();
                s.output = pixels;
                s.output.as_ptr()
            }
            Err(why) => {
                s.error = why;
                null()
            }
        }
    })
}

/// Optional extension of ABI 1: the moment that the pictures to come are of, in
/// seconds. One that is not a number is left out.
#[unsafe(no_mangle)]
pub extern "C" fn optics_time(seconds: f64) {
    STATE.with_borrow_mut(|s| {
        let _ = s.renderer.set_time(seconds);
    });
}

/// What a catalogue may take at most: its GLBs, and what is said of each.
const CATALOGUE: usize = 32 * 1024 * 1024 + 128 * (8 + 32 + 63);

/// Optional extension of ABI 1: where a host writes the catalogue that the `asset` nodes of the scenes to come are looked up
/// in, as [`crate::PreparedStaticAssets::written`] reads it.
#[unsafe(no_mangle)]
pub extern "C" fn optics_assets_input(len: usize) -> *mut u8 {
    STATE.with_borrow_mut(|s| {
        s.assets.clear();
        if len > CATALOGUE {
            s.error = "catalogue byte budget exceeded".into();
            return null_mut();
        }
        s.assets.resize(len, 0);
        s.assets.as_mut_ptr()
    })
}

/// Prepares what was written there: 1, or 0 where it is refused, and the catalogue of before holds.
#[unsafe(no_mangle)]
pub extern "C" fn optics_assets_commit() -> u32 {
    STATE.with_borrow_mut(|s| {
        let written = std::mem::take(&mut s.assets);
        let before = s.renderer.assets().cloned().unwrap_or_default();
        match before.written(&written) {
            Ok(next) => {
                s.renderer.set_assets(next);
                s.error.clear();
                1
            }
            Err(why) => {
                s.error = why;
                0
            }
        }
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn optics_error() -> *const u8 {
    STATE.with_borrow(|s| s.error.as_ptr())
}
#[unsafe(no_mangle)]
pub extern "C" fn optics_error_len() -> usize {
    STATE.with_borrow(|s| s.error.len())
}
/// Optional extension of ABI 1: newline-separated `path: reason` lines for
/// the fields of the last rendered scene that the tracer did not draw.
#[unsafe(no_mangle)]
pub extern "C" fn optics_unrendered() -> *const u8 {
    STATE.with_borrow(|s| s.unrendered.as_ptr())
}
#[unsafe(no_mangle)]
pub extern "C" fn optics_unrendered_len() -> usize {
    STATE.with_borrow(|s| s.unrendered.len())
}
#[unsafe(no_mangle)]
pub extern "C" fn optics_clear() {
    STATE.with_borrow_mut(|s| *s = State::default());
}

macro_rules! buffer {
    ($name:ident, $field:ident, $t:ty) => {
        #[unsafe(no_mangle)]
        pub extern "C" fn $name() -> *const $t {
            STATE.with_borrow(|s| {
                s.renderer
                    .guides()
                    .map_or(null(), |f| f.$field.as_ptr().cast())
            })
        }
    };
}
buffer!(optics_color, color, f32);
buffer!(optics_ids, ids, u32);
buffer!(optics_depth, depth, f32);
buffer!(optics_previous_depth, previous_depth, f32);
buffer!(optics_motion, motion, f32);
