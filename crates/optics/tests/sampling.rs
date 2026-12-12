use serde_json::{Value, json};
use this_3d_optics::{Renderer, rgba8};

fn edge() -> Value {
    // At 1x1, exactly two of the four subpixel rays hit the white foreground.
    // The centre ray just misses it and lands on the black screen.
    json!({
        "version":"2",
        "camera":{"position":[0,0,4], "target":[0,0,0], "fov":90},
        "lights":[],
        "materials":[{"id":"white","emissive":"#fff"}],
        "nodes":[
            {"id":"bar","material":"white","position":[2.1,0,0],
             "primitive":{"kind":"box","width":4,"height":10}},
            {"id":"screen","position":[0,0,-1],
             "primitive":{"kind":"box","width":10,"height":10}}
        ]
    })
}

#[test]
fn all_srgb_half_byte_boundaries_round_to_nearest() {
    // Probe the representable linear values just below and above each boundary.
    // This oracle uses the analytic inverse transfer in double precision.
    for i in 0..255u8 {
        let s = (f64::from(i) + 0.5) / 255.;
        let threshold = if s <= 0.04045 {
            s / 12.92
        } else {
            ((s + 0.055) / 1.055f64).powf(2.4)
        };
        let closest = threshold as f32;
        let upper = if f64::from(closest) < threshold {
            closest.next_up()
        } else {
            closest
        };
        assert_eq!(
            rgba8(&[[upper.next_down(), upper, upper.next_up()]]),
            [i, i + 1, i + 1, 255]
        );
    }
    assert_eq!(rgba8(&[[-1., 0.5, 2.]]), [0, 188, 255, 255]);
}

#[test]
fn softens_edges_in_linear_space_and_preserves_centre_guides() {
    let source = edge().to_string();
    let mut r = Renderer::default();
    let raw = r.render(&source, 1, 1, 0., false).unwrap();
    assert_eq!(raw, [0, 0, 0, 255]);
    let frame = r.guides().unwrap();
    assert_eq!(frame.ids, [2]);
    assert_eq!(frame.depth, [4.5]);
    assert_eq!(
        r.render_with_samples(&source, 1, 1, 0.9, false, 4).unwrap(),
        [188, 188, 188, 255]
    );
    let frame = r.guides().unwrap();
    assert_eq!(frame.color, [[0.5; 3]]);
    assert_eq!(frame.ids, [2]);
    assert_eq!(frame.depth, [4.5]);
    assert_eq!(frame.previous_depth, [0.]); // sampling pattern changed
    for invalid in [0, 2, 3, 5, u32::MAX] {
        assert!(
            r.render_with_samples(&source, 1, 1, 0.9, false, invalid)
                .is_err()
        );
    }
    assert_eq!(r.guides().unwrap().color, [[0.5; 3]]);
    r.render_with_samples(&source, 1, 1, 0.9, false, 4).unwrap();
    assert_eq!(r.guides().unwrap().previous_depth, [4.5]);
    assert_eq!(r.render(&source, 1, 1, 0.9, false).unwrap(), raw);
    assert_eq!(r.guides().unwrap().previous_depth, [0.]);
}

#[test]
fn coverage_extends_to_pixels_with_no_centre_hit() {
    let mut s = edge();
    s["nodes"].as_array_mut().unwrap().pop();
    let mut r = Renderer::default();
    r.render_with_samples(&s.to_string(), 1, 1, 0., false, 4)
        .unwrap();
    let frame = r.guides().unwrap();
    assert_eq!(frame.ids, [0]);
    assert_eq!(frame.depth, [0.]);
    for value in frame.color[0] {
        assert!((0.5..0.52).contains(&value));
    }
}

#[test]
fn stratified_sampling_matches_the_four_corresponding_rays_at_double_resolution() {
    let mut scene = edge();
    scene["nodes"][0]["primitive"] = json!({"kind":"sphere","radius":1.2});
    scene["nodes"][0]["position"] = json!([0.6, 0.2, 0]);
    let source = scene.to_string();
    let mut r = Renderer::default();
    let (w, h) = (7, 5);
    r.render(&source, w * 2, h * 2, 0., false).unwrap();
    let high = r.guides().unwrap().color.clone();
    r.render_with_samples(&source, w, h, 0., false, 4).unwrap();
    for (i, pixel) in r.guides().unwrap().color.iter().enumerate() {
        let stride = (2 * w) as usize;
        let top = (i / w as usize) * 2 * stride + (i % w as usize) * 2;
        for (c, &v) in pixel.iter().enumerate() {
            let expected = [top, top + 1, top + stride, top + stride + 1]
                .iter()
                .map(|&j| high[j][c])
                .sum::<f32>()
                * 0.25;
            assert!((v - expected).abs() < 1e-6);
        }
    }
}
