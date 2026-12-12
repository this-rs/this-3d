use this_3d_optics::{Frame, temporal::History};

fn image(width: u32, values: &[f32]) -> Frame {
    let n = values.len();
    Frame {
        width,
        height: n as u32 / width,
        color: values.iter().map(|&v| [v; 3]).collect(),
        depth: vec![2.0; n],
        ids: vec![7; n],
        motion: vec![[0.0, 0.0]; n],
        previous_depth: vec![2.0; n],
    }
}

fn primed() -> History {
    let mut history = History::default();
    let first = image(3, &[0.0, 1.0, 0.0]);
    assert_eq!(history.resolve(&first, 1.0, None).unwrap(), first.color);
    history
}

#[test]
fn uses_predicted_previous_z_and_current_to_previous_motion() {
    let mut history = primed();
    // Hit moves one pixel right and toward the camera. Its historical depth
    // must be tested in the previous view, independently of current depth.
    let mut moved = image(3, &[0.0, 1.0, 0.0]);
    moved.depth.fill(1.0);
    moved.motion[2] = [-1.0, 0.0];
    moved.previous_depth[1] = 0.0;
    let resolved = history.resolve(&moved, 0.75, None).unwrap();
    assert_eq!(resolved, [[0.0; 3], [1.0; 3], [0.75; 3]]);
    moved.previous_depth.fill(1.0);
    moved.motion.fill([0.0; 2]);
    assert_eq!(history.resolve(&moved, 0.5, None).unwrap()[2], [0.375; 3]);
}

#[test]
fn bilinear_sampling_respects_pixel_centres_and_ignores_occluded_taps() {
    let mut previous = image(2, &[0.0; 4]);
    previous.color = vec![[0.0; 3], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    let mut current = image(2, &[0.0, 1.0, 1.0, 0.0]);
    current.motion[0] = [0.25, 0.75];
    let sample = |f: &Frame| {
        let mut h = History::default();
        h.resolve(f, 1.0, None).unwrap();
        h.resolve(&current, 1.0, None).unwrap()[0]
    };
    assert_eq!(sample(&previous), [1.0 / 16.0, 9.0 / 16.0, 3.0 / 16.0]);
    previous.ids[1] = 8;
    previous.depth[0] = 1.5;
    assert_eq!(sample(&previous), [0.0, 0.75, 0.25]);
    previous.ids[2] = 8; // nearest tap fails even though blue remains valid
    assert_eq!(sample(&previous), [0.0; 3]);
}

#[test]
fn cuts_disocclusion_offscreen_motion_and_resize_do_not_reuse_color() {
    let current = image(3, &[0.0, 0.25, 1.0]);
    let mut h = primed();
    h.reset();
    assert_eq!(h.resolve(&current, 1.0, None).unwrap(), current.color);
    let resized = image(1, &[0.0, 0.25, 1.0]);
    assert_eq!(
        primed().resolve(&resized, 1.0, None).unwrap(),
        resized.color
    );
    for (id, z, delta) in [
        (7, 0.0, [0.0, 0.0]),
        (7, 1.7, [0.0, 0.0]),
        (8, 2.0, [0.0, 0.0]),
        (7, 2.0, [f32::MAX, 0.0]),
        (7, 2.0, [0.0, -0.5]),
    ] {
        let mut f = image(3, &[0.0, 0.25, 1.0]);
        f.ids.fill(id);
        f.previous_depth.fill(z);
        f.motion[1] = delta;
        assert_eq!(primed().resolve(&f, 1.0, None).unwrap()[1], [0.25; 3]);
    }
    let mut sky = image(3, &[0.0, 0.25, 1.0]);
    sky.ids.fill(0);
    sky.depth.fill(0.0);
    assert_eq!(primed().resolve(&sky, 1.0, None).unwrap(), sky.color);
}

#[test]
fn per_channel_clamp_excludes_other_surfaces_and_retains_hdr() {
    let mut prev = image(5, &[0.0; 5]);
    prev.color[2] = [10.0, 0.0, f32::MAX];
    let mut current = image(5, &[50.0, 50.0, 0.0, 50.0, 50.0]);
    current.color[2] = [2.0, 3.0, f32::MAX];
    current.ids[1] = 8;
    current.depth[3] = 8.0;
    let mut h = History::default();
    h.resolve(&prev, 1.0, None).unwrap();
    assert_eq!(h.resolve(&current, 1.0, None).unwrap()[2], current.color[2]);
    current.ids[1] = 7;
    current.color[1] = [4.0, 1.0, 0.0];
    h.resolve(&prev, 0.0, None).unwrap();
    assert_eq!(
        h.resolve(&current, 1.0, None).unwrap()[2],
        [4.0, 1.0, f32::MAX]
    );
}

#[test]
fn mask_scales_blending_and_protects_excluded_pixels_across_frames() {
    let f = image(3, &[0.0, 0.0, 1.0]);
    let mut h = primed();
    let output = h.resolve(&f, 0.5, Some(&[0.0, 0.25, 0.0])).unwrap();
    assert_eq!(output, [[0.0; 3], [0.125; 3], [1.0; 3]]);
    let mut next = image(3, &[0.0, 0.5, 1.0]);
    next.motion[1] = [1.0, 0.0];
    assert_eq!(h.resolve(&next, 1.0, None).unwrap()[1], [0.5; 3]);
    assert_eq!(primed().resolve(&f, 0.0, None).unwrap(), f.color);
}

#[test]
fn invalid_inputs_are_atomic_even_on_the_first_frame() {
    let mut history = primed();
    let good = || image(3, &[0.0, 0.0, 1.0]);
    for weight in [f32::NAN, -0.01, 1.01] {
        assert!(history.resolve(&good(), weight, None).is_err());
        assert!(
            history
                .resolve(&good(), 0.5, Some(&[1.0, weight, 1.0]))
                .is_err()
        );
    }
    assert!(history.resolve(&good(), 0.5, Some(&[1.0])).is_err());
    let bad: [fn(&mut Frame); 16] = [
        |f| f.width = 0,
        |f| {
            f.width = u32::MAX;
            f.height = u32::MAX;
        },
        |f| f.width = 1_048_577,
        |f| f.color.clear(),
        |f| f.depth.clear(),
        |f| f.ids.clear(),
        |f| f.motion.clear(),
        |f| f.previous_depth.clear(),
        |f| f.color[1][0] = f32::NAN,
        |f| f.color[1][1] = -1.0,
        |f| f.motion[1][1] = f32::INFINITY,
        |f| f.depth[1] = f32::NAN,
        |f| f.previous_depth[1] = -1.0,
        |f| f.previous_depth[1] = f32::INFINITY,
        |f| f.depth[1] = 0.0,
        |f| f.ids[1] = 0,
    ];
    for corrupt in bad {
        let mut f = good();
        corrupt(&mut f);
        assert!(History::default().resolve(&f, 0.0, None).is_err());
        assert!(history.resolve(&f, 0.5, None).is_err());
    }
    assert_eq!(history.resolve(&good(), 1.0, None).unwrap()[1], [1.0; 3]);
}

#[test]
fn two_complementary_samples_cancel_a_known_subpixel_pattern() {
    // Synthetic stationary surface with exactly half coverage in each pixel.
    // The sample phases hit opposite subpixels. Current-only RMS error is 0.5.
    let first = image(2, &[0.0, 1.0, 1.0, 0.0]);
    let second = image(2, &[1.0, 0.0, 0.0, 1.0]);
    let mut history = History::default();
    history.resolve(&first, 0.5, None).unwrap();
    let result = history.resolve(&second, 0.5, None).unwrap();
    assert_eq!(result, [[0.5; 3]; 4]);
}
