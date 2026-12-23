//! Time budgets of traced triangle meshes, measured in release only:
//! `cargo test --locked --release -p this-3d-optics --test mesh_budget -- --nocapture`.
//! A debug run only checks that the image is the pinned one.
#[path = "support/mesh_reference.rs"]
mod reference;

use std::time::{Duration, Instant};
use this_3d_optics::{Renderer, render_json};

/// FNV-1a of the 320x180 RGBA frame. `web/scripts/optics-mesh-budget.mjs`
/// requires the same value from the WebAssembly build.
const DIGEST: u64 = 12_549_723_571_735_116_156;

/// Targets for the reference scene (about 38 000 traced triangles). The test
/// fails beyond four times each, so a loaded machine does not flake.
const FIRST_FRAME: Duration = Duration::from_millis(12);
const ADMISSION: Duration = Duration::from_millis(3);
const SMALL: Duration = Duration::from_millis(100);
const LARGE: Duration = Duration::from_millis(1400);

fn best_of<T>(runs: usize, mut work: impl FnMut() -> T) -> Duration {
    (0..runs)
        .map(|_| {
            let start = Instant::now();
            std::hint::black_box(work());
            start.elapsed()
        })
        .min()
        .unwrap()
}

#[test]
fn the_reference_mesh_scene_fits_its_time_budgets() {
    let source = reference::scene();
    let pixels = render_json(&source, 320, 180).unwrap();
    assert_eq!(
        reference::digest(&pixels),
        DIGEST,
        "reference image changed"
    );
    if cfg!(debug_assertions) {
        return;
    }

    // A new renderer parses the document and builds both hierarchies; a warm
    // one parses it again and finds them. One pixel isolates that admission.
    let first = best_of(5, || {
        Renderer::default()
            .render(&source, 1, 1, 0., false)
            .unwrap()
    });
    let mut warm = Renderer::default();
    let admission = best_of(9, || warm.render(&source, 1, 1, 0., false).unwrap());
    let small = best_of(9, || warm.render(&source, 320, 180, 0., true).unwrap());
    let large = best_of(3, || warm.render(&source, 1280, 720, 0., true).unwrap());

    // The same stage with a flat ground and spheres: 68 analytic solids.
    let twin = reference::twin();
    let mut plain = Renderer::default();
    let twin_small = best_of(9, || plain.render(&twin, 320, 180, 0., true).unwrap());
    let twin_large = best_of(3, || plain.render(&twin, 1280, 720, 0., true).unwrap());
    println!(
        "mesh budget: {} triangles, {} bytes of scene\n\
         first frame at 1x1 (parse + build) {first:?} (target {FIRST_FRAME:?})\n\
         later frame at 1x1 (parse, hierarchies reused) {admission:?} (target {ADMISSION:?})\n\
         hierarchy build {:?}\n\
         320x180 frame {small:?} (target {SMALL:?}), 1280x720 frame {large:?} (target {LARGE:?})\n\
         analytic twin (plane and spheres): 320x180 {twin_small:?}, 1280x720 {twin_large:?}",
        reference::TRIANGLES,
        source.len(),
        first.saturating_sub(admission),
    );
    assert!(first <= 4 * FIRST_FRAME, "first frame took {first:?}");
    assert!(admission <= 4 * ADMISSION, "admission took {admission:?}");
    assert!(small <= 4 * SMALL, "320x180 took {small:?}");
    assert!(large <= 4 * LARGE, "1280x720 took {large:?}");
}
