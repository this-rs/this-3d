//! The pictures of a hall that only glowing panels light, as the native tracer draws them: what the tracer in WebAssembly is
//! held to (`web/test/optics-emissive-wasm.test.mjs`). `UPDATE_PICTURES=1 cargo test -p this-3d-optics --test glowing_hall`
//! writes them again.

use this_3d_optics::Renderer;

const HALL: &str = include_str!("fixtures/glowing-hall.json");
const WIDTH: u32 = 96;
const HEIGHT: u32 = 54;

fn colours(rgba: &[u8]) -> Vec<u8> {
    (rgba.as_chunks::<4>().0.iter())
        .flat_map(|p| [p[0], p[1], p[2]])
        .collect()
}

#[test]
fn the_hall_of_glowing_panels_is_the_picture_that_is_stored() {
    let fixtures = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
    let rays = u64::from(WIDTH) * u64::from(HEIGHT) * 64;
    for (name, area) in [("panels", true), ("hemisphere", false)] {
        let mut renderer = Renderer::default();
        let drawn = if area {
            renderer.render_with_direct_emissive_area(HALL, WIDTH, HEIGHT, 1, 64, 4 * rays)
        } else {
            renderer.render_with_direct_emissive(HALL, WIDTH, HEIGHT, 1, 64, rays)
        };
        let seen = colours(&drawn.expect("within the budget"));
        let path = fixtures.join(format!("glowing-hall-{name}.rgb"));
        if std::env::var_os("UPDATE_PICTURES").is_some() {
            std::fs::write(&path, &seen).expect("written");
        }
        let stored = std::fs::read(&path).expect("stored");
        assert_eq!(seen.len(), stored.len(), "{name}");
        let apart = seen.iter().zip(&stored).filter(|(a, b)| a != b).count();
        let most = seen.iter().zip(&stored).map(|(a, b)| a.abs_diff(*b)).max();
        // Panels are counted without a sine or a cosine; the hemisphere has both, and libraries differ in their last bit.
        let (level, share) = if area { (0, 0) } else { (1, seen.len() / 1000) };
        assert!(
            most <= Some(level) && apart <= share,
            "{name}: {apart} values differ, by {most:?} at most"
        );
    }
    // Without the mode no light falls on anything: only the panels themselves are seen.
    let plain = colours(
        &Renderer::default()
            .render(HALL, WIDTH, HEIGHT, 0., true)
            .expect("drawn"),
    );
    let lower = &plain[plain.len() * 3 / 4..];
    assert!(
        lower.iter().all(|&c| c == 0),
        "a floor that no lamp lights is black"
    );
}
