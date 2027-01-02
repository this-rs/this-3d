//! What hangs. A sheet of flesh lies on what bears it, is held to it more or less from place to place, and weighs. While it is firm it stays where it was; as it slackens it comes
//! down between the places that hold it, and what comes down is not lost: it gathers above the next hold, where the sheet grows thick, and leaves the place it came from thin.
//! Nobody says where it bulges. That is where it is held.
//!
//! Three things balance at each point: its weight, the pull of the sheet around it, and the hold of what is under it. That is a linear system, three numbers to a point, whose
//! matrix is symmetric and positive: conjugate gradients. What the sheet then gains or loses in thickness is what its spread says, since flesh keeps its volume.
//!
//! But a skin is no spring. Its fibres are slack at first, then they are all drawn, and it gives no more; and flesh that is gathered fills, and gives no more either. So each stretch of it
//! pulls the harder the further it has gone (`gives`), and the system is solved again with what it was found to be: what one stretch cannot take, the next one does. However suddenly it
//! is held somewhere, it does not heap up there in one roll; it is a little too large over a long way.

use glam::{Mat3, Vec3};

/// What weighs and is held, point by point.
pub struct Hung<'a> {
    pub places: &'a [Vec3],
    pub triangles: &'a [[u32; 3]],
    /// Which way is out of what bears it, at each point (unit vectors): see `outwards`.
    pub out: &'a [Vec3],
    /// How thick the flesh is (metres).
    pub thick: &'a [f32],
    /// How firmly it is held where it is: along what bears it, then off it (newtons per cubic metre: per square metre, for a metre it moves).
    pub held: &'a [[f32; 2]],
    /// How hard the sheet pulls when it is stretched (newtons per metre), while it is stretched little.
    pub pulls: &'a [f32],
    /// By what part of its length it can be drawn out or gathered before it pulls twice as hard, and soon much harder (`f32::INFINITY`: it is a spring).
    pub gives: &'a [f32],
    /// What a cubic metre of it weighs, and which way that goes (newtons).
    pub weight: Vec3,
}

/// Which way each point of a surface faces, once what is finer than `over` steps of its points is forgotten: what bears a flesh is smoother than its skin.
pub fn outwards(places: &[Vec3], triangles: &[[u32; 3]], over: usize) -> Vec<Vec3> {
    let mut v = vec![Vec3::ZERO; places.len()];
    for t in triangles {
        let p = t.map(|i| places[i as usize]);
        let n = (p[1] - p[0]).cross(p[2] - p[0]);
        for i in t {
            v[*i as usize] += n;
        }
    }
    for x in &mut v {
        *x = x.normalize_or_zero();
    }
    for _ in 0..over {
        let mut sum = v.clone();
        for t in triangles {
            let [a, b, c] = t.map(|i| i as usize);
            let all = v[a] + v[b] + v[c];
            for i in [a, b, c] {
                sum[i] += all;
            }
        }
        for (x, s) in v.iter_mut().zip(sum) {
            *x = s.normalize_or_zero();
        }
    }
    v
}

/// How many times it is solved again at most, each time from where it was.
const TURNS: usize = 12;

/// Where each point goes under this weight, held so, joined to those around it by these edges: from where it is said to be.
fn balance(hold: &[Mat3], edges: &[(u32, u32, f32)], weighs: &[Vec3], x: &mut [Vec3]) {
    let n = x.len();
    let mut own = hold.to_vec();
    for (a, b, k) in edges {
        for i in [a, b] {
            own[*i as usize] += Mat3::IDENTITY * *k;
        }
    }
    let inverse: Vec<Mat3> = own
        .iter()
        .map(|m| {
            if m.determinant().abs() > 1e-30 {
                m.inverse()
            } else {
                Mat3::ZERO
            }
        })
        .collect();
    let times = |x: &[Vec3]| -> Vec<Vec3> {
        let mut y: Vec<Vec3> = x.iter().zip(&own).map(|(x, m)| *m * *x).collect();
        for (a, b, k) in edges {
            let (a, b) = (*a as usize, *b as usize);
            y[a] -= x[b] * *k;
            y[b] -= x[a] * *k;
        }
        y
    };
    let dot = |a: &[Vec3], b: &[Vec3]| -> f64 {
        a.iter().zip(b).map(|(a, b)| f64::from(a.dot(*b))).sum()
    };
    let ease = |r: &[Vec3]| -> Vec<Vec3> { r.iter().zip(&inverse).map(|(r, m)| *m * *r).collect() };
    let enough = dot(weighs, &ease(weighs)) * 1e-10;
    let mut rest: Vec<Vec3> = weighs.iter().zip(times(x)).map(|(w, y)| *w - y).collect();
    let mut eased = ease(&rest);
    let mut way = eased.clone();
    let mut left = dot(&rest, &eased);
    for _ in 0..3000 {
        if left <= enough || left <= 0.0 {
            break;
        }
        let to = times(&way);
        let by = (left / dot(&way, &to)) as f32;
        for i in 0..n {
            x[i] += way[i] * by;
            rest[i] -= to[i] * by;
            eased[i] = inverse[i] * rest[i];
        }
        let next = dot(&rest, &eased);
        let keep = (next / left) as f32;
        for i in 0..n {
            way[i] = eased[i] + way[i] * keep;
        }
        left = next;
    }
}

/// Where each point goes (metres), what it gains in thickness counted in.
pub fn hang(h: &Hung) -> Vec<Vec3> {
    let n = h.places.len();
    // What of the surface each point stands for, and how each edge pulls (by its two opposite angles).
    let mut area = vec![0.0f32; n];
    let mut edges: Vec<(u32, u32, f32)> = Vec::with_capacity(3 * h.triangles.len());
    // (One over how far each edge can go, in metres.)
    let mut ends: Vec<f32> = Vec::with_capacity(3 * h.triangles.len());
    for t in h.triangles {
        let p = t.map(|i| h.places[i as usize]);
        let up = (p[1] - p[0]).cross(p[2] - p[0]);
        let twice = up.length();
        if twice < 1e-14 {
            continue;
        }
        for k in 0..3 {
            area[t[k] as usize] += twice / 6.0;
            let (a, b) = (t[(k + 1) % 3], t[(k + 2) % 3]);
            let cot = (p[(k + 1) % 3] - p[k]).dot(p[(k + 2) % 3] - p[k]) / twice;
            let pull = 0.5 * (h.pulls[a as usize] + h.pulls[b as usize]);
            // (A flat angle would push: a sheet does not.)
            edges.push((a.min(b), a.max(b), 0.5 * cot.max(0.02) * pull));
            let gives = h.gives[a as usize].min(h.gives[b as usize]);
            let long = p[(k + 1) % 3].distance(p[(k + 2) % 3]);
            ends.push(1.0 / (gives * long).max(1e-12));
        }
    }
    let hold: Vec<Mat3> = (0..n)
        .map(|i| {
            let [along, off] = h.held[i].map(|k| k * area[i]);
            let v = h.out[i];
            let out = Mat3::from_cols(v * v.x, v * v.y, v * v.z);
            (Mat3::IDENTITY - out) * along + out * off
        })
        .collect();
    let weighs: Vec<Vec3> = (0..n).map(|i| h.weight * (h.thick[i] * area[i])).collect();
    let mut x = vec![Vec3::ZERO; n];
    let first: Vec<f32> = edges.iter().map(|e| e.2).collect();
    for turn in 0..TURNS {
        balance(&hold, &edges, &weighs, &mut x);
        // How hard each stretch pulls, as far as it has gone. (Halfway there each time, or what was too soft is then too hard, and back.)
        let mut most = 0.0f32;
        for ((e, own), end) in edges.iter_mut().zip(&first).zip(&ends) {
            let far = x[e.0 as usize].distance(x[e.1 as usize]) * end;
            let to = own * (1.0 + far.min(30.0).powi(3));
            most = most.max((to / e.2).ln().abs());
            e.2 = (e.2 * to).sqrt();
        }
        if most < 0.05 || turn + 1 == TURNS {
            break;
        }
    }

    // How much the sheet spreads at each point, along itself: so much thinner.
    let mut spreads = vec![0.0f32; n];
    for t in h.triangles {
        let p = t.map(|i| h.places[i as usize]);
        let up = (p[1] - p[0]).cross(p[2] - p[0]);
        let twice = up.length();
        if twice < 1e-14 {
            continue;
        }
        let v = up / twice;
        let mut wider = 0.0;
        for k in 0..3 {
            // (What a step of this corner opens: the edge across from it, turned a quarter.)
            let edge = p[(k + 2) % 3] - p[(k + 1) % 3];
            let u = x[t[k] as usize];
            wider += (u - v * u.dot(v)).dot(v.cross(edge)) / twice;
        }
        for i in t {
            spreads[*i as usize] += wider * twice / 6.0;
        }
    }
    let mut gains: Vec<f32> = (0..n)
        .map(|i| {
            let s = (spreads[i] / area[i].max(1e-12)).clamp(-0.42, 1.2);
            // (Its volume stays: so much wider, so much thinner.)
            h.thick[i] * (1.0 / (1.0 + s) - 1.0)
        })
        .collect();
    // (Flesh does not bulge over less than it is thick: what one point gains, those around it share, however close the points are.)
    let mut far = vec![(0.0f32, 0.0f32); n];
    for (a, b, _) in &edges {
        let (a, b) = (*a as usize, *b as usize);
        let d = h.places[a].distance_squared(h.places[b]);
        for i in [a, b] {
            far[i].0 += d;
            far[i].1 += 1.0;
        }
    }
    const ROUNDS: usize = 24;
    let share: Vec<f32> = (0..n)
        .map(|i| {
            let step = far[i].0 / far[i].1.max(1.0);
            (0.6 * h.thick[i] * h.thick[i] / (ROUNDS as f32 * step.max(1e-12))).min(0.5)
        })
        .collect();
    for _ in 0..ROUNDS {
        let mut sum = vec![0.0f32; n];
        for (a, b, _) in &edges {
            sum[*a as usize] += gains[*b as usize];
            sum[*b as usize] += gains[*a as usize];
        }
        for i in 0..n {
            if far[i].1 > 0.0 {
                gains[i] += share[i] * (sum[i] / far[i].1 - gains[i]);
            }
        }
    }
    x.iter()
        .zip(h.out)
        .zip(&gains)
        .map(|((u, v), g)| *u + *v * *g)
        .collect()
}
