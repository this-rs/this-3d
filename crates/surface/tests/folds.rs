//! Surfaces whose folds are known without the solver.
use glam::{Vec2, Vec3};
use this_3d_surface::{Ask, Folds, Layer, Load, Sheet, Way, fold};

/// Chance that has a place, for a test: a lattice of draws, blended.
fn chance(p: Vec3, size: f32, s: u32) -> f32 {
    let q = p / size;
    let c = q.floor();
    let f = q - c;
    let f = f * f * (Vec3::splat(3.0) - f * 2.0);
    let draw = |d: [i32; 3]| {
        let k = c.as_ivec3().to_array();
        let mut h = s.wrapping_mul(0x9e37_79b9);
        for (a, b) in k.iter().zip(d) {
            h = (h ^ (a + b) as u32).wrapping_mul(0x2c1b_3c6d);
            h ^= h >> 15;
        }
        h as f32 / u32::MAX as f32 * 2.0 - 1.0
    };
    (0..8)
        .map(|k| {
            let d = [k & 1, k >> 1 & 1, k >> 2];
            let w = |k: usize, f: f32| if d[k] == 1 { f } else { 1.0 - f };
            draw(d) * w(0, f.x) * w(1, f.y) * w(2, f.z)
        })
        .sum()
}

const MM: f32 = 0.001;

struct Made {
    sheet: Sheet,
    folds: Folds,
    seed: u64,
}

/// A plate laid flat by `lay` (from the picture, in cells, to the plate, in metres), moved by `go`.
fn made(
    side: usize,
    lay: &dyn Fn(Vec2) -> Option<Vec3>,
    go: &dyn Fn(Vec3) -> Vec3,
    layers: &[(f32, f32)],
    seed: u64,
) -> Made {
    let at: Vec<Option<Vec3>> = (0..side * side)
        .map(|i| lay(Vec2::new((i % side) as f32 + 0.5, (i / side) as f32 + 0.5)))
        .collect();
    let sheet = Sheet::new(side, &at, 0.02).unwrap();
    let mut load = Load::none(&sheet);
    let moved: Vec<Vec3> = at.iter().map(|p| go(p.unwrap_or_default())).collect();
    load.add(&sheet, &moved, Way::Pressed, 1.0);
    let layers: Vec<Layer> = layers
        .iter()
        .map(|(h, r)| Layer::folds(vec![*h; side * side], *r, 0.3))
        .collect();
    let folds = fold(&Ask {
        sheet: &sheet,
        load: &load,
        layers: &layers,
        uneven: 0.12,
        chance: &chance,
        seed,
        enough: 1.0,
    })
    .unwrap();
    Made { sheet, folds, seed }
}

/// Along a line of the plate, the distances from one fold of this scale to the next.
fn gaps(m: &Made, scale: usize, from: Vec2, to: Vec2, metres: f32) -> Vec<f32> {
    let mut met = Vec::new();
    for l in m.folds.lines.iter().filter(|l| l.scale == scale) {
        for w in l.points.windows(2) {
            let side = |p: Vec2| (to - from).perp_dot(p - from);
            let cross = |p: Vec2, a: Vec2, b: Vec2| (b - a).perp_dot(p - a);
            if (side(w[0]) > 0.0) != (side(w[1]) > 0.0)
                && (cross(from, w[0], w[1]) > 0.0) != (cross(to, w[0], w[1]) > 0.0)
            {
                met.push((w[0] - from).dot((to - from).normalize()) / from.distance(to) * metres);
            }
        }
    }
    met.sort_by(f32::total_cmp);
    met.windows(2).map(|w| w[1] - w[0]).collect()
}

fn law(h: f32, r: f32) -> f32 {
    std::f32::consts::TAU * h * (r / 3.0).cbrt()
}

/// A plate of ten centimetres.
fn plate(p: Vec2) -> Option<Vec3> {
    Some(Vec3::new(p.x, p.y, 0.0) * MM)
}

#[test]
fn a_plate_folds_across_what_presses_it_as_far_apart_as_its_thickness_says() {
    let squeeze = |p: Vec3| Vec3::new(p.x * 0.8, p.y, 0.0);
    let mut means = Vec::new();
    for h in [0.6 * MM, 1.2 * MM] {
        let mut all = Vec::new();
        for seed in 0..4 {
            let m = made(100, &plate, &squeeze, &[(h, 15.0)], seed);
            for y in [25.0, 40.0, 60.0, 75.0] {
                all.extend(gaps(&m, 0, Vec2::new(0.0, y), Vec2::new(100.0, y), 0.1));
            }
            for l in &m.folds.lines {
                let way = (l.points[l.points.len() - 1] - l.points[0]).normalize();
                // (But for the branches, that leave at a slant.)
                assert!(way.y.abs() > 0.7, "{way} seed {}", m.seed);
            }
        }
        let mean = all.iter().sum::<f32>() / all.len() as f32;
        let to = mean / law(h, 15.0);
        assert!((0.85..1.25).contains(&to), "{to} times what the law says");
        means.push(mean);
    }
    let twice = means[1] / means[0];
    assert!((1.7..2.4).contains(&twice), "twice as thick: {twice}");
}

#[test]
fn what_it_bears_does_not_fold_it() {
    // (It bears a shortening of 8.5 %, less an eighth for its unevenness.)
    for (much, some) in [(0.05, false), (0.15, true)] {
        let go = |p: Vec3| Vec3::new(p.x * (1.0 - much), p.y, 0.0);
        let m = made(100, &plate, &go, &[(MM, 15.0)], 1);
        assert_eq!(!m.folds.lines.is_empty(), some, "{much}");
    }
    // Pulled, it does not fold; and turned as a whole, it is not even pressed.
    for go in [
        &(|p: Vec3| Vec3::new(p.x * 1.3, p.y, 0.0)) as &dyn Fn(Vec3) -> Vec3,
        &|p: Vec3| Vec3::new(p.y, 0.6 * p.x, 0.8 * p.x),
    ] {
        assert!(
            made(100, &plate, go, &[(MM, 15.0)], 1)
                .folds
                .lines
                .is_empty()
        );
    }
}

#[test]
fn around_a_hole_that_closes_folds_are_rays() {
    // (The corner of an eye.)
    let c = Vec3::new(50.0, 50.0, 0.0) * MM;
    let ring = |p: Vec2| plate(p).filter(|q| q.distance(c) > 0.012);
    let close = |p: Vec3| {
        let d = p - c;
        c + d * (1.0 - 0.004 / d.length().max(0.001))
    };
    let m = made(100, &ring, &close, &[(0.4 * MM, 15.0)], 3);
    assert!(m.folds.lines.len() > 12);
    let (mut sum, mut n) = (0.0, 0);
    for w in m.folds.lines.iter().flat_map(|l| l.points.windows(2)) {
        let out = (w[0] - Vec2::splat(50.0)).normalize();
        sum += (w[1] - w[0]).normalize().dot(out).abs();
        n += 1;
    }
    assert!(sum / n as f32 > 0.93, "{}", sum / n as f32);
}

#[test]
fn no_two_folds_of_a_layer_are_nearer_than_it_can_bend() {
    let m = made(
        100,
        &plate,
        &|p| Vec3::new(p.x * 0.8, p.y * 0.97, 0.0),
        &[(MM, 15.0), (0.3 * MM, 20.0)],
        2,
    );
    let place = |p: &Vec2| m.sheet.place(*p).unwrap();
    for (scale, d) in [(0, law(MM, 15.0)), (1, law(0.3 * MM, 20.0))] {
        let of: Vec<_> = m.folds.lines.iter().filter(|l| l.scale == scale).collect();
        assert!(of.len() > 4);
        for (i, a) in of.iter().enumerate() {
            for b in &of[..i] {
                // How much of one is too near the other: a branch starts on its stem, no more.
                let near = |a: &[Vec2], b: &[Vec2]| {
                    a.iter()
                        .filter(|p| b.iter().any(|q| place(p).distance(place(q)) < 0.74 * d))
                        .count() as f32
                        / a.len() as f32
                };
                let k = near(&a.points, &b.points).min(near(&b.points, &a.points));
                assert!(k < 0.75, "{k} at {scale}");
            }
        }
    }
}

#[test]
fn a_thinner_layer_folds_where_the_thicker_one_left_something() {
    let squeeze = |p: Vec3| Vec3::new(p.x * 0.8, p.y, 0.0);
    let m = made(100, &plate, &squeeze, &[(MM, 15.0), (0.25 * MM, 20.0)], 5);
    let told = &m.folds.told;
    assert_eq!(told.scales.len(), 2);
    assert!(told.scales[1].parts > 4 * told.scales[0].parts, "{told:?}");
    // Between the deep ones, not on them.
    let place = |p: &Vec2| m.sheet.place(*p).unwrap();
    let deep: Vec<Vec3> = m
        .folds
        .lines
        .iter()
        .filter(|l| l.scale == 0)
        .flat_map(|l| l.points.iter().map(place))
        .collect();
    let (mut on, mut all) = (0, 0);
    for p in m
        .folds
        .lines
        .iter()
        .filter(|l| l.scale == 1)
        .flat_map(|l| &l.points)
    {
        all += 1;
        on += usize::from(deep.iter().any(|q| q.distance(place(p)) < 0.9 * MM));
    }
    assert!(
        all > 300 && (on as f32) < 0.03 * all as f32,
        "{on} of {all}"
    );
}

#[test]
fn a_picture_that_stretches_a_plate_does_not_change_its_folds() {
    let squeeze = |p: Vec3| Vec3::new(p.x * 0.8, p.y, 0.0);
    // Laid at a slant and twice as wide as high: the same plate.
    let slant = |p: Vec2| {
        let q = Vec3::new(1.2 * p.x + 0.4 * p.y - 20.0, 0.6 * p.y, 0.0) * MM;
        (q.cmpge(Vec3::ZERO).all() && q.x < 0.09 && q.y < 0.06).then_some(q)
    };
    let flat = |p: Vec2| plate(p).filter(|q| q.x < 0.09 && q.y < 0.06);
    let long = |m: &Made| {
        let place = |p: &Vec2| m.sheet.place(*p).unwrap();
        let mut across = 0.0;
        let mut sum = 0.0;
        for w in m.folds.lines.iter().flat_map(|l| l.points.windows(2)) {
            let d = place(&w[1]) - place(&w[0]);
            sum += d.length();
            across += d.x.abs();
        }
        (sum, across / sum)
    };
    let (mut a, mut b) = (0.0, 0.0);
    for seed in 0..6 {
        let (s, x) = long(&made(100, &flat, &squeeze, &[(0.6 * MM, 15.0)], seed));
        let (t, y) = long(&made(110, &slant, &squeeze, &[(0.6 * MM, 15.0)], seed));
        a += s;
        b += t;
        assert!(x < 0.35 && y < 0.35, "{x} {y}");
    }
    assert!((0.85..1.18).contains(&(a / b)), "{a} {b}");
}

#[test]
fn a_trunk_that_swells_tears_along_its_height() {
    // A sheet rolled on itself, laid flat: a quarter of a turn on its picture is a quarter of a turn around it.
    let side = 120;
    let around = |p: Vec2, r: f32| {
        let a = p.x / side as f32 * 4.0;
        Vec3::new(r * a.cos(), p.y * 0.005, r * a.sin())
    };
    let at: Vec<Option<Vec3>> = (0..side * side)
        .map(|i| {
            let p = Vec2::new((i % side) as f32 + 0.5, (i / side) as f32 + 0.5);
            Some(around(p, 0.15))
        })
        .collect();
    let sheet = Sheet::new(side, &at, 0.05).unwrap();
    let swells: Vec<Vec3> = at
        .iter()
        .map(|p| p.unwrap() * Vec3::new(1.2, 1.0, 1.2))
        .collect();
    let mut load = Load::none(&sheet);
    load.add(&sheet, &swells, Way::Pulled, 1.0);
    let layers = [Layer::tears(vec![0.012; side * side], 4.0, 0.06, 0.5)];
    let f = fold(&Ask {
        sheet: &sheet,
        load: &load,
        layers: &layers,
        uneven: 0.15,
        chance: &chance,
        seed: 4,
        enough: 1.0,
    })
    .unwrap();
    assert!(f.lines.len() > 10);
    let (mut up, mut all) = (0.0, 0.0);
    for w in f.lines.iter().flat_map(|l| l.points.windows(2)) {
        let d = sheet.place(w[1]).unwrap() - sheet.place(w[0]).unwrap();
        up += d.y.abs();
        all += d.length();
    }
    assert!(up / all > 0.93, "{}", up / all);
}

#[test]
fn pressed_both_ways_it_folds_both_ways() {
    let both = |p: Vec3| Vec3::new(p.x * 0.75, p.y * 0.8, 0.0);
    let one = |p: Vec3| Vec3::new(p.x * 0.75, p.y * 0.96, 0.0);
    let up = |m: &Made, crosses: bool| {
        let (mut up, mut all) = (0.0, 0.0);
        for l in m.folds.lines.iter().filter(|l| l.crosses == crosses) {
            for w in l.points.windows(2) {
                up += (w[1] - w[0]).y.abs();
                all += (w[1] - w[0]).length();
            }
        }
        (up / f32::max(all, 1e-6), all)
    };
    let m = made(100, &plate, &both, &[(0.6 * MM, 15.0)], 2);
    let ((a, long), (b, other)) = (up(&m, false), up(&m, true));
    assert!(a > 0.9 && b < 0.45, "{a} {b}");
    assert!(other > 0.4 * long, "{long} {other}");
    let m = made(100, &plate, &one, &[(0.6 * MM, 15.0)], 2);
    assert!(m.folds.lines.iter().all(|l| !l.crosses));
}

#[test]
fn the_bottom_of_a_fold_is_in_its_own_shade() {
    let squeeze = |p: Vec3| Vec3::new(p.x * 0.7, p.y, 0.0);
    let m = made(100, &plate, &squeeze, &[(MM, 15.0)], 6);
    let l = m.folds.lines.iter().max_by_key(|l| l.points.len()).unwrap();
    let k = l.points.len() / 2;
    let side = (l.points[k + 1] - l.points[k]).perp().normalize();
    let at = |x: f32| m.folds.carved(l.points[k] + side * l.wide[k] / MM * x, 0.0);
    // How steep its sides are, measured on what it makes of the surface.
    let steep = (at(1.0).0 - at(0.0).0) / l.wide[k];
    let (hides, plain) = (at(0.0).1, steep.atan().sin().powi(2));
    assert!((0.6..1.7).contains(&(hides / plain)), "{hides} {plain}");
    assert!(hides > 0.02 && at(3.0).1 < 0.1 * hides && at(6.0).1 < 0.01 * hides);
}

#[test]
fn a_fold_does_not_turn_a_corner() {
    // Pressed one way on the left, the other way on the right.
    let corner = |p: Vec3| {
        if p.x < 0.05 {
            Vec3::new(p.x, p.y * 0.8, 0.0)
        } else {
            Vec3::new(0.05 + (p.x - 0.05) * 0.8, p.y * 0.8 + 0.2 * p.y, 0.0)
        }
    };
    for seed in 0..4 {
        let m = made(100, &plate, &corner, &[(0.5 * MM, 15.0)], seed);
        assert!(m.folds.lines.len() > 20);
        let d = law(0.5 * MM, 15.0) / MM;
        for l in &m.folds.lines {
            // Between two stretches a tenth of the way apart, so much of a turn at the most: that of a bend as wide as the folds are apart.
            for w in l.points.windows(3) {
                let (a, b) = ((w[1] - w[0]).normalize(), (w[2] - w[1]).normalize());
                let turn = a.dot(b).clamp(-1.0, 1.0).acos();
                let long = w[2].distance(w[1]);
                assert!(turn < 1.6 * long / d + 0.12, "{turn} in {long} mm");
            }
        }
    }
}

#[test]
fn a_fold_is_a_groove_between_two_rims() {
    let squeeze = |p: Vec3| Vec3::new(p.x * 0.8, p.y, 0.0);
    let m = made(100, &plate, &squeeze, &[(MM, 15.0)], 6);
    let l = m.folds.lines.iter().max_by_key(|l| l.points.len()).unwrap();
    let k = l.points.len() / 2;
    let p = l.points[k];
    let on = m.folds.height(p, 0.0);
    assert!(on < -0.9 * l.deep[k] && on > -1.01 * l.deep[k] && l.deep[k] > 0.1 * MM);
    let side = (l.points[k + 1] - p).perp().normalize();
    // (Its crease, then its hollow, then its rim.)
    let at = |x: f32| m.folds.height(p + side * l.wide[k] / MM * x, 0.0) / l.deep[k];
    let (near, far, rim) = (at(1.0), at(3.0), at(5.8));
    assert!(on / l.deep[k] < near - 0.15 && near < far - 0.15 && far < rim && rim > 0.0);
    // Seen from further away it is wider, and no deeper than what it takes away.
    let far = m.folds.height(p, 4.0 * l.wide[k]);
    assert!(far < 0.0 && far > 0.5 * on);
    assert_eq!(m.folds.height(Vec2::splat(-3.0), 0.0), 0.0);
}

#[test]
fn the_same_seed_folds_it_the_same_and_another_otherwise() {
    let squeeze = |p: Vec3| Vec3::new(p.x * 0.8, p.y, 0.0);
    let of = |seed| made(60, &plate, &squeeze, &[(MM, 15.0), (0.3 * MM, 20.0)], seed);
    assert_eq!(of(1).folds.lines, of(1).folds.lines);
    assert_ne!(of(1).folds.lines, of(2).folds.lines);
}

#[test]
fn a_fold_ends_in_nothing() {
    // Two layers pressed one way, walked across by steps of four thousandths of a millimetre, with points finer and coarser than the folds are wide.
    let m = made(
        64,
        &plate,
        &|p| Vec3::new(p.x * 0.80, p.y, 0.0),
        &[(1.0 * MM, 15.0), (0.12 * MM, 24.0)],
        11,
    );
    for point in [0.05 * MM, 1.0 * MM] {
        for y in [20.3f32, 41.7] {
            let line: Vec<f32> = (0..12_000)
                .map(|k| m.folds.height(Vec2::new(8.0 + k as f32 * 0.004, y), point))
                .collect();
            let step = line
                .windows(2)
                .map(|w| (w[1] - w[0]).abs())
                .fold(0.0, f32::max);
            assert!(step < 0.0015 * MM, "a step of {step} m");
        }
    }
}
