//! Flesh whose fall is known without the solver.
use glam::Vec3;
use this_3d_surface::{Hung, Place, hang, outwards};

const MM: f32 = 0.001;
const HEAVY: Vec3 = Vec3::new(0.0, -10_000.0, 0.0);

/// A sheet that stands, `n` points on a side, `step` apart, looking at +z.
fn sheet(n: usize, step: f32) -> (Vec<Vec3>, Vec<[u32; 3]>) {
    let p = (0..n * n)
        .map(|i| Vec3::new((i % n) as f32, (i / n) as f32, 0.0) * step)
        .collect();
    let mut t = Vec::new();
    for y in 0..n - 1 {
        for x in 0..n - 1 {
            let i = (y * n + x) as u32;
            let n = n as u32;
            t.extend([[i, i + 1, i + n + 1], [i, i + n + 1, i + n]]);
        }
    }
    (p, t)
}

fn fallen(
    p: &[Vec3],
    t: &[[u32; 3]],
    thick: f32,
    held: &dyn Fn(Vec3) -> f32,
    pull: f32,
    gives: f32,
) -> Vec<Vec3> {
    let held: Vec<[f32; 2]> = p.iter().map(|q| [held(*q), 1e7]).collect();
    hang(&Hung {
        places: p,
        triangles: t,
        out: &outwards(p, t, 0),
        thick: &vec![thick; p.len()],
        held: &held,
        pulls: &vec![pull; p.len()],
        gives: &vec![gives; p.len()],
        weight: HEAVY,
    })
}

#[test]
fn held_the_same_everywhere_it_comes_down_the_same_everywhere() {
    let (p, t) = sheet(21, 4.0 * MM);
    let u = fallen(&p, &t, 10.0 * MM, &|_| 2.0e4, 50.0, f32::INFINITY);
    // Its weight over its hold: ten millimetres of flesh, a hundred newtons a square metre, five millimetres down.
    for u in &u {
        assert!(
            (u.y + 5.0 * MM).abs() < 0.02 * MM && u.x.abs() < 0.02 * MM,
            "{u}"
        );
        assert!(u.z.abs() < 0.05 * MM, "it gains nothing: {u}");
    }
}

#[test]
fn hung_by_its_top_it_stretches_as_a_cloth_does() {
    // Held by its upper edge alone: at a depth `y` from it, `w (L y - y^2 / 2) / T`.
    let n = 31;
    let (p, t) = sheet(n, 2.0 * MM);
    let top = 60.0 * MM;
    let pull = 400.0;
    let u = fallen(
        &p,
        &t,
        5.0 * MM,
        &|q| if q.y > top - 0.1 * MM { 1e9 } else { 0.0 },
        pull,
        f32::INFINITY,
    );
    for (q, u) in p.iter().zip(&u) {
        if q.x < 14.0 * MM || q.x > 46.0 * MM {
            continue;
        }
        let y = top - q.y;
        let known = 50.0 * (top * y - y * y / 2.0) / pull;
        assert!(
            (-u.y - known).abs() < 0.04 * known + 0.02 * MM,
            "{y}: {} {known}",
            -u.y
        );
    }
}

#[test]
fn it_gathers_above_what_holds_it_and_goes_from_what_does_not() {
    let (p, t) = sheet(41, 2.0 * MM);
    // (A ligament across, half-way down.)
    let hold = |q: Vec3| {
        if (q.y - 40.0 * MM).abs() < 3.0 * MM {
            2e6
        } else {
            1.2e4
        }
    };
    let u = fallen(&p, &t, 12.0 * MM, &hold, 12.0, f32::INFINITY);
    let at = |y: f32| {
        let of: Vec<f32> = p
            .iter()
            .zip(&u)
            .filter(|(q, _)| (q.y - y * MM).abs() < 1.1 * MM && (q.x - 40.0 * MM).abs() < 10.0 * MM)
            .map(|(_, u)| u.z)
            .collect();
        of.iter().sum::<f32>() / of.len() as f32
    };
    let (above, below) = (at(48.0), at(32.0));
    assert!(above > 0.8 * MM, "a bulge above: {above}");
    assert!(below < -0.5 * MM, "a hollow below: {below}");
    // What one has gained the other has lost.
    let all: f32 = u.iter().map(|u| u.z).sum::<f32>() / u.len() as f32;
    assert!(all.abs() < 0.25 * MM, "{all}");
}

#[test]
fn however_suddenly_it_is_held_it_does_not_heap_up_there() {
    // A skin that hangs over ten centimetres, and from one point to the next is held for good: what comes down stops there.
    let n = 61;
    let (p, t) = sheet(n, 2.0 * MM);
    let hold = |q: Vec3| if q.y < 20.0 * MM { 3e6 } else { 5.5e3 };
    let of = |gives: f32| {
        let u = fallen(&p, &t, 6.0 * MM, &hold, 1.0, gives);
        // Down the middle of it: how far it came, and by what part of its length each stretch is gathered.
        let down: Vec<f32> = (0..n).map(|y| -u[y * n + n / 2].y).collect();
        let most = down
            .windows(2)
            .map(|w| (w[1] - w[0]) / (2.0 * MM))
            .fold(0.0f32, f32::max);
        let bulge = (0..n).map(|y| u[y * n + n / 2].z).fold(0.0, f32::max);
        (most, bulge, down[n / 2 + 10])
    };
    let (spring, skin) = (of(f32::INFINITY), of(0.1));
    // A spring heaps up over what it is long, a centimetre and a half: in a roll that no neck has.
    assert!(spring.0 > 0.5 && spring.1 > 2.0 * MM, "{spring:?}");
    // A skin that gives a tenth gives little more anywhere, and hardly swells; but it has come down.
    assert!(skin.0 < 0.24 && skin.1 < 0.35 * spring.1, "{skin:?}");
    assert!(skin.2 > 0.3 * spring.2, "{skin:?} {spring:?}");
}

#[test]
fn firmer_it_comes_down_less() {
    let (p, t) = sheet(31, 3.0 * MM);
    let hold = |q: Vec3| if q.y > 80.0 * MM { 1e6 } else { 1.0e4 };
    let low = |k: f32| {
        fallen(&p, &t, 12.0 * MM, &|q| hold(q) * k, 30.0 * k, f32::INFINITY)
            .iter()
            .map(|u| -u.y)
            .fold(0.0f32, f32::max)
    };
    let (young, old) = (low(10.0), low(1.0));
    assert!((old / young - 10.0).abs() < 0.2, "{young} {old}");
}

#[test]
fn what_bears_a_flesh_is_smoother_than_its_skin() {
    // A sheet with a ripple finer than its flesh is thick: its skin tilts, what is under it hardly.
    let (mut p, t) = sheet(41, 1.0 * MM);
    for q in &mut p {
        q.z = 0.6 * MM * (q.x / MM * 1.3).sin();
    }
    let tilt = |over: usize| {
        let v = outwards(&p, &t, over);
        assert!(v.iter().all(|v| (v.length() - 1.0).abs() < 1e-4));
        // (Away from its edges, where there is less around to forget it in.)
        let inside = |i: &usize| (8..33).contains(&(i % 41)) && (8..33).contains(&(i / 41));
        (0..v.len())
            .filter(inside)
            .map(|i| 1.0 - v[i].z)
            .fold(0.0f32, f32::max)
    };
    assert!(
        tilt(0) > 0.12 && tilt(16) < 0.02,
        "{} {}",
        tilt(0),
        tilt(16)
    );
}

#[test]
fn a_place_has_from_the_one_around_it_all_that_it_does_not_say() {
    let ball = |c: Vec3, r: f32| move |p: Vec3| 1.0 - ((p.distance(c) - r) / 0.01).clamp(0.0, 1.0);
    let whole: Place<3> = Place::new("whole", 10.0, |_| 1.0)
        .says(&[(0, 1.0), (1, 2.0)])
        .varies(0.2)
        .holds([
            Place::new("left", 1.0, ball(Vec3::ZERO, 1.0))
                .says(&[(1, 5.0)])
                .varies(0.2)
                .holds([Place::new("spot", 0.05, ball(Vec3::ZERO, 0.05))
                    .says(&[(2, 9.0)])
                    .varies(0.2)]),
            Place::new("right", 1.0, ball(Vec3::X * 5.0, 1.0)).says(&[(0, 7.0)]),
        ]);
    assert_eq!(whole.count(), 4);
    let mut dice = [1.0, -1.0, 2.0, 0.5].into_iter();
    let d = whole.drawn(&mut || dice.next().unwrap());
    let from = [0.0, 0.0, 3.0];
    let at = |p: Vec3, fine: f32| d.at(p, from, fine);
    assert_eq!(at(Vec3::Y * 3.0, 0.0).has, [1.0, 2.0, 3.0]);
    assert_eq!(at(Vec3::X * 5.0, 0.0).has, [7.0, 2.0, 3.0]);
    assert_eq!(at(Vec3::X * 0.5, 0.0).has, [1.0, 5.0, 3.0]);
    assert_eq!(at(Vec3::ZERO, 0.0).has, [1.0, 5.0, 9.0]);
    // From far, a spot is not looked into.
    assert_eq!(at(Vec3::ZERO, 0.2).has, [1.0, 5.0, 3.0]);
    // Its chance is that of all the places it is in.
    let near = |a: f32, b: f32| assert!((a - b).abs() < 1e-5, "{a} {b}");
    near(at(Vec3::Y * 3.0, 0.0).own, 0.2f32.exp());
    near(at(Vec3::X * 0.5, 0.0).own, 0.0f32.exp());
    near(at(Vec3::ZERO, 0.0).own, 0.4f32.exp());
    // On the edge of a place, half of each.
    near(at(Vec3::X * 1.005, 0.0).has[1], 3.5);
}
