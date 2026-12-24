//! Each field of `post`, held to its formula where there is one, on pictures
//! that are simple enough to say what comes out of it.
use serde_json::{Value, json};
use this_3d_optics::{ColorRenderer, Renderer, unrendered};

const WIDE: u32 = 60;
const TALL: u32 = 40;

fn transfer(v: f64) -> f64 {
    let v = v.clamp(0., 1.);
    if v <= 0.0031308 {
        v * 12.92
    } else {
        1.055 * v.powf(1. / 2.4) - 0.055
    }
}
fn luma([r, g, b]: [f64; 3]) -> f64 {
    0.2126 * r + 0.7152 * g + 0.0722 * b
}
fn smooth(low: f64, high: f64, x: f64) -> f64 {
    let t = ((x - low) / (high - low)).clamp(0., 1.);
    t * t * (3. - 2. * t)
}

/// Its light, its middle, its size and how far it is.
type Sheet = ([f64; 3], [f64; 2], [f64; 2], f64);
/// Sheets that glow and nothing else, before an eye that sees a metre as ten pixels.
fn sheets(list: &[Sheet], post: Value) -> Value {
    let id = |k: usize| format!("s{k}");
    let materials: Vec<_> = list
        .iter()
        .enumerate()
        .map(|(k, (light, ..))| json!({"id":id(k),"baseColor":[0,0,0],"roughness":1,"ior":1,"emissive":light.map(|v| v / 8.),"emissiveIntensity":8}))
        .collect();
    let nodes: Vec<_> = list
        .iter()
        .enumerate()
        .map(|(k, (_, [x, y], [w, h], far))| json!({"id":id(k),"material":id(k),"position":[x, y, -far],"primitive":{"kind":"quad","width":w,"height":h}}))
        .collect();
    json!({"version":"2","camera":{"kind":"orthographic","left":-3,"right":3,"bottom":-2,"top":2,"near":0.1,"far":50,"position":[0,0,0],"target":[0,0,-1]},
        "lights":[{"kind":"ambient","intensity":0}],"materials":materials,"nodes":nodes,"post":post})
}
fn shown(renderer: &mut Renderer, scene: &Value, reset: bool) -> Vec<[f64; 3]> {
    let source = scene.to_string();
    assert_eq!(unrendered(&source).unwrap(), [""; 0]);
    renderer.render(&source, WIDE, TALL, 0., reset).unwrap();
    renderer.shown()
}
fn once(scene: &Value) -> Vec<[f64; 3]> {
    shown(&mut Renderer::default(), scene, true)
}
fn at(x: u32, y: u32) -> usize {
    (y * WIDE + x) as usize
}
fn near(seen: [f64; 3], told: [f64; 3], far: f64, what: &str) {
    let off = (0..3).map(|k| (seen[k] - told[k]).abs()).fold(0., f64::max);
    assert!(off <= far, "{what}: {seen:?} for {told:?}");
}

const ALL: ([f64; 2], [f64; 2]) = ([0., 0.], [20., 20.]);
const GREY: [f64; 3] = [0.3, 0.2, 0.12];

#[test]
fn the_colours_of_the_screen_are_graded_and_dimmed_by_their_formula() {
    let post = json!({"grading":{"saturation":0.4,"contrast":1.3,"brightness":0.05,"temperature":0.5,"tint":-0.4},"vignette":{"strength":0.8}});
    let seen = once(&sheets(&[(GREY, ALL.0, ALL.1, 5.)], post));
    let shift = [0.05 + 0.05, -0.02 + 0.05, -0.05 + 0.05];
    let hard: [f64; 3] = std::array::from_fn(|k| (transfer(GREY[k]) + shift[k] - 0.5) * 1.3 + 0.5);
    for y in 0..TALL {
        for x in 0..WIDE {
            let place = [
                (f64::from(x) + 0.5) / 60. - 0.5,
                0.5 - (f64::from(y) + 0.5) / 40.,
            ];
            let dim = 1. - 0.8 * smooth(0.25, 0.85, place[0].hypot(place[1]) * 1.2);
            let told = hard.map(|v| ((luma(hard) + (v - luma(hard)) * 0.4) * dim).clamp(0., 1.));
            near(seen[at(x, y)], told, 1e-6, "a graded pixel");
        }
    }
}

#[test]
fn a_contour_is_where_the_brightness_of_the_screen_steps() {
    // Two halves whose steps are that of the formula, half drawn, then twice as wide.
    let (dark, bright) = ([0.1; 3], [0.15; 3]);
    let halves = [
        (dark, [-10., 0.], [20., 20.], 5.),
        (bright, [10., 0.], [20., 20.], 5.),
    ];
    let step = 4. * (transfer(0.15) - transfer(0.1));
    let share = smooth(0.15, 0.45, step);
    assert!(share > 0.1 && share < 0.9, "{share}");
    for (width, reach) in [(1., 1), (2., 2)] {
        let post = json!({"outline":{"width":width,"color":"#3080a0"}});
        let seen = once(&sheets(&halves, post));
        let line = [48. / 255., 128. / 255., 160. / 255.];
        for x in 4..WIDE - 4 {
            let own = transfer(if x < 30 { 0.1 } else { 0.15 });
            let drawn = x >= 30 - reach && x < 30 + reach;
            let told = line.map(|v| if drawn { own + (v - own) * share } else { own });
            near(
                seen[at(x, 20)],
                told,
                1e-4,
                &format!("{width} wide, at {x}"),
            );
        }
    }
}

#[test]
fn a_grain_is_even_and_of_its_moment() {
    let scene = |strength: f64| {
        sheets(
            &[([0.2; 3], ALL.0, ALL.1, 5.)],
            json!({"grain":{"strength":strength}}),
        )
    };
    let plain = transfer(0.2);
    let mut renderer = Renderer::default();
    let mut grain = |time: f64| {
        renderer.set_time(time).unwrap();
        let seen = shown(&mut renderer, &scene(0.2), true);
        seen.iter().map(|c| c[0] - plain).collect::<Vec<_>>()
    };
    let seen = grain(0.5);
    let many = seen.len() as f64;
    let mean = seen.iter().sum::<f64>() / many;
    let spread = (seen.iter().map(|v| v * v).sum::<f64>() / many).sqrt();
    // Evenly from a tenth less to a tenth more.
    assert!(mean.abs() < 0.004, "{mean}");
    assert!((spread - 0.2 / 12f64.sqrt()).abs() < 0.002, "{spread}");
    assert!(seen.iter().all(|v| v.abs() <= 0.1));
    assert_eq!(seen, grain(0.5));
    assert_eq!(seen, grain(7.5));
    assert_ne!(seen, grain(0.51));
    // No two rows or columns are alike.
    let row = |y: u32| &seen[at(0, y)..at(0, y + 1)];
    assert!((1..TALL).all(|y| row(y) != row(0)));
}

#[test]
fn a_bloom_adds_what_its_bells_gather() {
    // All of it is bright: each spreading keeps what its bell has within its reach.
    let (strength, radius) = (0.2, 0.3);
    let light = [0.5, 0.4, 0.3];
    let post = json!({"bloom":{"strength":strength,"radius":radius,"threshold":0.2}});
    let seen = once(&sheets(&[(light, ALL.0, ALL.1, 5.)], post.clone()));
    let mut kept = 1.;
    let mut sum = 0.;
    for (k, reach) in [6, 10, 14, 18, 22].into_iter().enumerate() {
        let sigma = f64::from(reach) / 3.;
        let bell = |x: i32| 0.39894 * (-0.5 * (f64::from(x) / sigma).powi(2)).exp() / sigma;
        kept *= (1 - reach..reach).map(bell).sum::<f64>().powi(2);
        let share = 1. - 0.2 * k as f64;
        sum += kept * (share + (1.2 - 2. * share) * radius);
    }
    let told = light.map(|v| transfer(v * (1. + 3. * strength * sum)));
    for pixel in &seen {
        near(*pixel, told, 1e-5, "an even picture");
    }
    // What is not bright adds nothing.
    let dim = once(&sheets(&[([0.1; 3], ALL.0, ALL.1, 5.)], post));
    near(dim[at(9, 9)], [transfer(0.1); 3], 1e-6, "a dim picture");
}

#[test]
fn what_is_out_of_focus_spreads_and_loses_nothing() {
    let spot = [
        ([1., 0.8, 0.6], [0.05, 0.05], [0.1, 0.1], 5.),
        ([0.; 3], ALL.0, ALL.1, 5.),
    ];
    let light = |post: Value| {
        // Light as it is, before the transfer of the screen, that a picture of its own goes back through.
        let back = |v: f64| {
            if v <= 0.04045 {
                v / 12.92
            } else {
                ((v + 0.055) / 1.055).powf(2.4)
            }
        };
        let seen = once(&sheets(&spot, post));
        seen.iter().map(|c| back(c[0])).collect::<Vec<_>>()
    };
    let sharp = light(json!({"dof":{"focus":5,"aperture":0.01,"maxBlur":0.05}}));
    assert!((sharp[at(30, 19)] - 1.).abs() < 1e-6);
    assert!((sharp.iter().sum::<f64>() - 1.).abs() < 1e-6);
    // Five metres from what is sharp, a hundredth of the width for each: held at a twentieth, two fifths of that on each side.
    let soft = light(json!({"dof":{"focus":10,"aperture":0.01,"maxBlur":0.05}}));
    assert!((soft.iter().sum::<f64>() - 1.).abs() < 2e-3);
    let wide = 0.4 * 0.05 * 60.;
    for y in 0..TALL {
        for x in 0..WIDE {
            let far = f64::from(x) - 30.;
            let up = f64::from(y) - 19.;
            if far.hypot(up) > wide + 1.5 {
                assert!(soft[at(x, y)] < 1e-9, "nothing at {x}, {y}");
            }
        }
    }
    // The pixel itself is one of the forty-one places, and shares some of those around it.
    assert!(soft[at(30, 19)] > 1. / 41. && soft[at(30, 19)] < 0.5);
}

#[test]
fn a_trail_is_what_was_there_fading() {
    let scene = |x: f64| {
        let list = [
            ([0.8, 0.5, 0.05], [x, 0.], [1., 1.], 4.),
            ([0.02; 3], ALL.0, ALL.1, 5.),
        ];
        sheets(&list, json!({"motionBlur":{"strength":0.6}}))
    };
    let mut renderer = Renderer::default();
    let first = shown(&mut renderer, &scene(-1.5), true);
    near(
        first[at(15, 20)],
        [0.8, 0.5, 0.05].map(transfer),
        1e-6,
        "the first picture has no trail",
    );
    let next = shown(&mut renderer, &scene(1.5), false);
    // A tenth and less leaves nothing.
    let left = [0.8 * 0.54, 0.5 * 0.54, 0.02].map(transfer);
    near(next[at(15, 20)], left, 1e-6, "where it was");
    near(
        next[at(45, 20)],
        [0.8, 0.5, 0.05].map(transfer),
        1e-6,
        "where it is",
    );
    let later = shown(&mut renderer, &scene(1.5), false);
    let left = [0.8 * 0.54 * 0.54, 0.5 * 0.54 * 0.54, 0.02].map(transfer);
    near(later[at(15, 20)], left, 1e-6, "where it was before");
    let again = shown(&mut renderer, &scene(1.5), true);
    near(again[at(15, 20)], [transfer(0.02); 3], 1e-6, "forgotten");
}

#[test]
fn a_corner_is_shaded_and_what_is_open_is_not() {
    // A white floor, and a wall across it that stands on it, lit evenly. What the wall really hides of the sky over the floor,
    // seen under an angle h, is (1 - cos h) / 2: what counts for less the further it is hides less than that.
    let scene = |wall: f64, post: Value| {
        json!({"version":"2","camera":{"kind":"orthographic","left":-1.5,"right":1.5,"bottom":-1,"top":1,"near":0.1,"far":20,"position":[0,5,5],"target":[0,0,0]},
            "lights":[{"kind":"ambient","intensity":std::f64::consts::PI}],"materials":[{"id":"m","baseColor":[0.5,0.5,0.5],"roughness":1,"ior":1}],
            "nodes":[{"id":"floor","material":"m","primitive":{"kind":"plane","width":30,"depth":30}},
                {"id":"wall","material":"m","position":[0,wall / 2.,-0.5],"primitive":{"kind":"box","width":30,"height":wall,"depth":0.2}}],"post":post})
    };
    let post = json!({"ssao":{"radius":0.6,"samples":48}});
    let back = |c: [f64; 3]| ((c[0] + 0.055) / 1.055).powf(2.4);
    let (plain, seen) = (
        once(&scene(0.3, json!({"vignette":{"strength":0}}))),
        once(&scene(0.3, post.clone())),
    );
    let share = |x, y| back(seen[at(x, y)]) / back(plain[at(x, y)]);
    // The picture is two metres tall over a floor that is seen at 45 degrees: a row is 0.0707 metre of it.
    let row = |far: f64| ((1. - (0.4 - far) * 0.5f64.sqrt()) * 20.) as u32;
    for (far, most) in [(0.1, 0.9), (0.2, 0.98), (1.2, 1.)] {
        let y = row(far);
        let hidden = (1. - far / f64::hypot(far, 0.3)) / 2.;
        for x in 10..50 {
            let v = share(x, y);
            assert!(
                v > 1. - hidden - 0.01 && v <= most + 1e-6,
                "{far} from the wall: {v}"
            );
        }
        assert!(far < 1. || share(30, y) > 0.999, "what is open");
    }
    // The further from it the lighter, and as light along it: the grain of the lines that are looked along is gone.
    let line = |far: f64| (10..50).map(|x| share(x, row(far))).collect::<Vec<_>>();
    let middle = |far: f64| line(far).iter().sum::<f64>() / 40.;
    assert!(middle(0.1) < middle(0.2) && middle(0.2) < middle(0.4) && middle(0.4) <= middle(0.8));
    let even = line(0.25);
    let most = even.iter().copied().fold(0., f64::max) - even.iter().copied().fold(1., f64::min);
    assert!(most < 0.02, "{most}");
    // Twice as strong, twice as dark.
    let strong = once(&scene(
        0.3,
        json!({"ssao":{"radius":0.6,"samples":48,"intensity":2}}),
    ));
    let (one, two) = (
        share(30, row(0.25)),
        back(strong[at(30, row(0.25))]) / back(plain[at(30, row(0.25))]),
    );
    assert!((1. - two - 2. * (1. - one)).abs() < 1e-6, "{one} and {two}");
}

#[test]
fn a_view_that_is_kept_finishes_as_one_that_is_drawn_anew() {
    let ball = |x: f64, post: &Value| {
        json!({"version":"2","camera":{"position":[0,1,5],"target":[0,0,0]},"lights":[{"kind":"ambient"},{"kind":"directional","direction":[-1,-2,-1],"intensity":2}],
            "nodes":[{"id":"ball","position":[x,0,0],"primitive":{"kind":"sphere"}},{"id":"floor","position":[0,-0.5,0],"primitive":{"kind":"plane","width":6,"depth":6}}],"post":post}).to_string()
    };
    let all = json!({"ssao":{},"dof":{"focus":4,"aperture":0.01},"bloom":{"threshold":0.5},"grading":{"contrast":1.2},"grain":{}});
    let mut kept = ColorRenderer::default();
    let anew = |source: &str, time: f64, samples: u32| {
        let mut one = Renderer::default();
        one.set_time(time).unwrap();
        one.render_with_samples(source, WIDE, TALL, 0., true, samples)
            .unwrap()
    };
    let plain = json!({});
    for (k, (x, post, time, samples)) in [
        (0., &all, 0., 1),
        (0.3, &all, 0., 1),
        (0.3, &all, 0.5, 1),
        (0.3, &all, 0.5, 4),
        (0.4, &plain, 0.5, 4),
        (0.4, &all, 0.5, 4),
    ]
    .into_iter()
    .enumerate()
    {
        let source = ball(x, post);
        kept.set_time(time).unwrap();
        let seen = kept
            .render_with_samples(&source, WIDE, TALL, samples)
            .unwrap();
        assert!(seen == anew(&source, time, samples), "picture {k}");
        // Only what has moved is looked at again, before the finishes.
        let looked = kept.traced_pixels();
        assert!(
            if k == 2 { looked == 0 } else { looked > 0 },
            "picture {k}: {looked}"
        );
    }
    // It fades by itself.
    let trail = json!({"motionBlur":{"strength":1}});
    let there = kept
        .render(&ball(-1.5, &trail), WIDE, TALL)
        .unwrap()
        .to_vec();
    let first = kept
        .render(&ball(1.5, &trail), WIDE, TALL)
        .unwrap()
        .to_vec();
    let next = kept
        .render(&ball(1.5, &trail), WIDE, TALL)
        .unwrap()
        .to_vec();
    assert!(there != first && first != next);
    assert_eq!(kept.traced_pixels(), 0);
    assert!(
        kept.set_time(f64::NAN).is_err() && Renderer::default().set_time(f64::INFINITY).is_err()
    );
}
